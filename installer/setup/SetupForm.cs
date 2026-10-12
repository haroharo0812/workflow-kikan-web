using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace WorkflowKikanWeb.Setup;

/// <summary>
/// インストールのウィザード (C# 版・Java 版のセットアップと同じ見た目)。
///   ようこそ → 設定 → 環境の確認 → インストール → 完了
/// 実際の処理は <see cref="SetupEngine"/> がバックグラウンドで行い、この画面は進み具合を出すだけ。
/// </summary>
internal sealed class SetupForm : Form
{
    /*--- 色 (アプリ本体と同じ紺系。ブラウザ版はアクセントを青緑にして見分ける) ---*/
    private static readonly Color Navy = Color.FromArgb(16, 37, 61);
    private static readonly Color NavyLight = Color.FromArgb(23, 78, 128);
    private static readonly Color Accent = Color.FromArgb(0, 150, 170);
    private static readonly Color TextMain = Color.FromArgb(32, 38, 46);
    private static readonly Color TextSub = Color.FromArgb(104, 112, 122);
    private static readonly Color Danger = Color.FromArgb(178, 40, 40);
    private static readonly Color Warn = Color.FromArgb(184, 118, 0);
    private static readonly Color Ok = Color.FromArgb(0, 128, 96);
    private static readonly Color Line = Color.FromArgb(222, 227, 234);

    private static readonly Font FontBase = new Font("Yu Gothic UI", 9.5f);
    private static readonly Font FontBold = new Font("Yu Gothic UI", 9.5f, FontStyle.Bold);
    private static readonly Font FontTitle = new Font("Yu Gothic UI", 15f, FontStyle.Bold);
    private static readonly Font FontSub = new Font("Yu Gothic UI", 9f);

    private static readonly string[] StepNames = { "ようこそ", "設定", "環境の確認", "インストール", "完了" };
    private const int PageWelcome = 0, PageSettings = 1, PageChecks = 2, PageInstall = 3, PageFinish = 4;

    private readonly SetupOptions _options;
    private readonly Panel[] _pages = new Panel[5];
    private readonly Panel _side = new Panel { Dock = DockStyle.Left, Width = 220 };
    private readonly Label _title = new Label { AutoSize = false, Font = FontTitle, ForeColor = NavyLight, Height = 34, Dock = DockStyle.Top };
    private readonly Label _subtitle = new Label { AutoSize = false, Font = FontBase, ForeColor = TextSub, Height = 40, Dock = DockStyle.Top };
    private readonly Button _back = MakeButton("< 戻る", false);
    private readonly Button _next = MakeButton("次へ >", true);
    private readonly Button _cancel = MakeButton("キャンセル", false);
    private int _page;

    private readonly TextBox _dir = new TextBox { Font = FontBase };
    private readonly TextBox _server = new TextBox { Font = FontBase };
    private readonly CheckBox _odbc = MakeCheck("ODBC Driver for SQL Server が無ければ導入する (winget・管理者の確認あり)");
    private readonly CheckBox _desktop = MakeCheck("デスクトップにショートカットを作る");
    private readonly CheckBox _startMenu = MakeCheck("スタートメニューに登録する");

    private readonly TableLayoutPanel _checks = new TableLayoutPanel { Dock = DockStyle.Top, AutoSize = true, ColumnCount = 3 };
    private bool _checksBlocking;

    private readonly ProgressBar _bar = new ProgressBar { Dock = DockStyle.Top, Height = 18, Maximum = 100 };
    private readonly Label _step = new Label { Dock = DockStyle.Top, Height = 30, Font = FontBold, ForeColor = TextMain, TextAlign = ContentAlignment.MiddleLeft };
    private readonly TextBox _log = new TextBox
    {
        Dock = DockStyle.Fill, Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical,
        Font = new Font("Consolas", 9f), BackColor = Color.FromArgb(248, 249, 251), BorderStyle = BorderStyle.FixedSingle,
    };
    private CancellationTokenSource? _cts;
    private bool _running;
    private SetupOutcome _outcome;

    private readonly Label _resultTitle = new Label { Dock = DockStyle.Top, Height = 34, Font = new Font("Yu Gothic UI", 13f, FontStyle.Bold) };
    private readonly Label _resultBody = new Label { Dock = DockStyle.Top, Height = 250, Font = FontBase, ForeColor = TextMain };
    private readonly CheckBox _launch = MakeCheck("今すぐ起動する");

    public SetupForm(SetupOptions options)
    {
        _options = options;

        Text = SetupEngine.AppName + " セットアップ";
        Font = FontBase;
        BackColor = Color.White;
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleMode = AutoScaleMode.Dpi;
        AutoScaleDimensions = new SizeF(96f, 96f);
        ClientSize = new Size(820, 560);
        try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { /* 既定のまま */ }

        BuildSide();
        var body = new Panel { Dock = DockStyle.Fill, Padding = new Padding(28, 22, 28, 0), BackColor = Color.White };
        var content = new Panel { Dock = DockStyle.Fill, Padding = new Padding(0, 6, 0, 0) };

        _pages[PageWelcome] = BuildWelcome();
        _pages[PageSettings] = BuildSettings();
        _pages[PageChecks] = BuildChecks();
        _pages[PageInstall] = BuildProgress();
        _pages[PageFinish] = BuildFinish();
        foreach (var p in _pages)
        {
            p.Dock = DockStyle.Fill;
            p.Visible = false;
            content.Controls.Add(p);
        }

        body.Controls.Add(content);
        body.Controls.Add(_subtitle);
        body.Controls.Add(_title);

        Controls.Add(body);
        Controls.Add(BuildButtons());
        Controls.Add(_side);

        _back.Click += (_, _) => ShowPage(_page - 1);
        _next.Click += (_, _) => Next();
        _cancel.Click += (_, _) => Close();
        AcceptButton = _next;

        ShowPage(PageWelcome);
    }

    /*================================================================
     * 部品
     *==============================================================*/

    private static Button MakeButton(string text, bool primary)
    {
        var b = new Button
        {
            Text = text, Width = 112, Height = 34, FlatStyle = FlatStyle.Flat, Font = FontBase,
            BackColor = primary ? NavyLight : Color.White, ForeColor = primary ? Color.White : TextMain,
            Cursor = Cursors.Hand, UseVisualStyleBackColor = false,
        };
        b.FlatAppearance.BorderColor = primary ? NavyLight : Color.FromArgb(200, 206, 214);
        return b;
    }

    private static CheckBox MakeCheck(string text) => new CheckBox
    {
        Text = text, AutoSize = true, Font = FontBase, ForeColor = TextMain, Margin = new Padding(0, 4, 0, 4),
    };

    private static Label Para(string text, int height, Color? color = null, Font? font = null) => new Label
    {
        Text = text, Dock = DockStyle.Top, Height = height, Font = font ?? FontBase, ForeColor = color ?? TextMain,
    };

    private void BuildSide()
    {
        _side.Paint += (_, e) =>
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;
            var r = _side.ClientRectangle;
            using (var bg = new LinearGradientBrush(r, Navy, NavyLight, LinearGradientMode.Vertical))
                g.FillRectangle(bg, r);

            var logo = new Rectangle(24, 28, 40, 40);
            using (var lp = RoundRect(logo, 12))
            using (var lb = new SolidBrush(Accent))
                g.FillPath(lb, lp);
            using (var check = new Pen(Color.White, 3.2f) { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round })
                g.DrawLines(check, new[] { new Point(34, 48), new Point(41, 55), new Point(55, 40) });

            using (var tf = new Font("Yu Gothic UI", 11.5f, FontStyle.Bold))
                g.DrawString("ワークフロー型\n基幹システム", tf, Brushes.White, 22, 80);
            using (var vb = new SolidBrush(Color.FromArgb(170, 195, 222)))
                g.DrawString("ブラウザ版 セットアップ  v" + SetupEngine.Version, FontSub, vb, 24, 128);

            var y = 186;
            for (var i = 0; i < StepNames.Length; i++)
            {
                var done = i < _page;
                var current = i == _page;
                var circle = new Rectangle(26, y, 24, 24);
                using (var cb = new SolidBrush(current ? Color.White : done ? Accent : Color.FromArgb(60, 255, 255, 255)))
                    g.FillEllipse(cb, circle);
                using (var nf = new Font("Segoe UI", 8.5f, FontStyle.Bold))
                using (var nb = new SolidBrush(current ? NavyLight : Color.White))
                using (var fmt = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
                    g.DrawString(done ? "✓" : (i + 1).ToString(), nf, nb, circle, fmt);

                using (var tb = new SolidBrush(current ? Color.White : Color.FromArgb(done ? 210 : 150, 220, 232, 245)))
                    g.DrawString(StepNames[i], current ? FontBold : FontBase, tb, 60, y + 2);

                if (i < StepNames.Length - 1)
                {
                    using var lp = new Pen(Color.FromArgb(70, 255, 255, 255), 2);
                    g.DrawLine(lp, 38, y + 28, 38, y + 44);
                }
                y += 48;
            }
        };
    }

    private Control BuildButtons()
    {
        var bar = new Panel { Dock = DockStyle.Bottom, Height = 62, BackColor = Color.White };
        bar.Paint += (_, e) =>
        {
            using var pen = new Pen(Line);
            e.Graphics.DrawLine(pen, 0, 0, bar.Width, 0);
        };
        bar.Controls.Add(_back);
        bar.Controls.Add(_next);
        bar.Controls.Add(_cancel);
        bar.Resize += (_, _) =>
        {
            _cancel.Location = new Point(bar.Width - _cancel.Width - 24, 14);
            _next.Location = new Point(_cancel.Left - _next.Width - 12, 14);
            _back.Location = new Point(_next.Left - _back.Width - 8, 14);
        };
        return bar;
    }

    private static GraphicsPath RoundRect(Rectangle r, int d)
    {
        var p = new GraphicsPath();
        p.AddArc(r.X, r.Y, d, d, 180, 90);
        p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
        p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        p.CloseFigure();
        return p;
    }

    /*================================================================
     * 各ページ
     *==============================================================*/

    private Panel BuildWelcome()
    {
        var p = new Panel();
        var items = new[]
        {
            ("ブラウザ版 (React + Node.js)", "C# 版と同じ機能をブラウザで使う版です。ショートカットからサーバーを起動すると、"
                + "\nブラウザで " + SetupEngine.Url + " が開きます。Node.js・部品・画面は組み立て済みで同梱しています。"),
            ("データベースは C# 版と共有", "C# 版のセットアップで作成した SQL Server のデータベースをそのまま使います。"
                + "\nこのセットアップではデータベースを作成・変更しません。"),
            ("ODBC Driver", "サーバーは ODBC Driver for SQL Server でデータベースに繋ぎます。"
                + "\nこのPCに無ければ winget で導入します (このときだけ管理者の確認が出ます)。"),
            ("ショートカット", "デスクトップとスタートメニューに登録し、「インストールされているアプリ」から削除できるようにします。"
                + "\n更新するときは、設定 (config.json) と証憑のフォルダを残したまま入れ替えます。"),
        };

        var list = new TableLayoutPanel { Dock = DockStyle.Top, AutoSize = true, ColumnCount = 2, Padding = new Padding(0, 4, 0, 0) };
        list.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 30));
        list.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        foreach (var (head, text) in items)
        {
            list.Controls.Add(new Label { Text = "●", ForeColor = Accent, Font = FontSub, AutoSize = true, Margin = new Padding(6, 4, 0, 0) });
            list.Controls.Add(new Label { Text = head + "\n" + text, AutoSize = true, MaximumSize = new Size(500, 0), Font = FontBase, ForeColor = TextMain, Margin = new Padding(0, 2, 0, 12) });
        }

        p.Controls.Add(Para("インストール先は利用者のフォルダ (%LOCALAPPDATA%) のため、管理者権限は要りません。", 40, TextSub, FontSub));
        p.Controls.Add(list);
        p.Controls.Add(Para("このセットアップは、次の作業をまとめて行います。", 30, TextMain, FontBold));
        return p;
    }

    private Panel BuildSettings()
    {
        var p = new Panel();
        var grid = new TableLayoutPanel { Dock = DockStyle.Top, AutoSize = true, ColumnCount = 1 };

        grid.Controls.Add(new Label { Text = "インストール先", Font = FontBold, AutoSize = true, Margin = new Padding(0, 0, 0, 4) });
        var dirRow = new Panel { Height = 32, Width = 520, Margin = new Padding(0, 0, 0, 4) };
        _dir.SetBounds(0, 3, 420, 26);
        var browse = MakeButton("参照...", false);
        browse.SetBounds(428, 0, 92, 30);
        browse.Click += (_, _) =>
        {
            using var dlg = new FolderBrowserDialog { Description = "インストール先のフォルダを選んでください", SelectedPath = _dir.Text };
            if (dlg.ShowDialog(this) == DialogResult.OK) _dir.Text = Path.Combine(dlg.SelectedPath, "WorkflowKikanWeb");
        };
        dirRow.Controls.Add(_dir);
        dirRow.Controls.Add(browse);
        grid.Controls.Add(dirRow);
        grid.Controls.Add(new Label
        {
            Text = "通常はこのまま。既に入っているブラウザ版 (install.cmd で入れたものを含む) と同じ場所なら、設定を残して更新します。",
            Font = FontSub, ForeColor = TextSub, AutoSize = true, MaximumSize = new Size(530, 0), Margin = new Padding(0, 0, 0, 14),
        });

        grid.Controls.Add(new Label { Text = "SQL Server のインスタンス", Font = FontBold, AutoSize = true, Margin = new Padding(0, 0, 0, 4) });
        _server.Width = 260;
        _server.Margin = new Padding(0, 0, 0, 2);
        grid.Controls.Add(_server);
        grid.Controls.Add(new Label
        {
            Text = @"通常は .\SQLEXPRESS のまま (C# 版がデータベースを作った SQL Server)。既に設定 (config.json) があればそちらを使います。",
            Font = FontSub, ForeColor = TextSub, AutoSize = true, MaximumSize = new Size(530, 0), Margin = new Padding(0, 0, 0, 14),
        });

        grid.Controls.Add(new Label { Text = "オプション", Font = FontBold, AutoSize = true, Margin = new Padding(0, 0, 0, 2) });
        grid.Controls.Add(_odbc);
        grid.Controls.Add(_desktop);
        grid.Controls.Add(_startMenu);

        p.Controls.Add(grid);
        _dir.Text = _options.InstallDir;
        _server.Text = _options.Server;
        _odbc.Checked = _options.InstallOdbc;
        _desktop.Checked = _options.DesktopShortcut;
        _startMenu.Checked = _options.StartMenuShortcut;
        return p;
    }

    private Panel BuildChecks()
    {
        var p = new Panel();
        _checks.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 28));
        _checks.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 150));
        _checks.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        p.Controls.Add(_checks);
        return p;
    }

    private Panel BuildProgress()
    {
        var p = new Panel();
        p.Controls.Add(_log);
        p.Controls.Add(new Panel { Dock = DockStyle.Top, Height = 12 });
        p.Controls.Add(_bar);
        p.Controls.Add(_step);
        return p;
    }

    private Panel BuildFinish()
    {
        var p = new Panel();
        _launch.Dock = DockStyle.Top;
        _launch.Checked = true;
        p.Controls.Add(_launch);
        p.Controls.Add(_resultBody);
        p.Controls.Add(_resultTitle);
        return p;
    }

    /*================================================================
     * ページの移動
     *==============================================================*/

    private void ShowPage(int index)
    {
        if (index < 0 || index >= _pages.Length) return;
        _page = index;
        for (var i = 0; i < _pages.Length; i++) _pages[i].Visible = i == index;

        switch (index)
        {
            case PageWelcome:
                _title.Text = SetupEngine.AppName + " のセットアップへようこそ";
                _subtitle.Text = "C# 版と同じデータベースを使うブラウザ版を、このPCに導入します。";
                break;
            case PageSettings:
                _title.Text = "インストールの設定";
                _subtitle.Text = "インストール先と接続先、ショートカットを選んでください。";
                break;
            case PageChecks:
                _title.Text = "環境の確認";
                _subtitle.Text = "このPCの状態を確認しました。問題が無ければ [インストール] を押してください。";
                RunChecks();
                break;
            case PageInstall:
                _title.Text = "インストールしています";
                _subtitle.Text = "完了するまでお待ちください (1 分ほどかかります)。";
                break;
            case PageFinish:
                _title.Text = "セットアップの完了";
                _subtitle.Text = "";
                break;
        }

        _back.Visible = index is PageSettings or PageChecks;
        _next.Text = index switch { PageChecks => "インストール", PageFinish => "完了", _ => "次へ >" };
        _next.Enabled = !(index == PageChecks && _checksBlocking) && index != PageInstall;
        _cancel.Visible = index != PageFinish;
        _cancel.Enabled = index != PageInstall;
        _side.Invalidate();
    }

    private void Next()
    {
        switch (_page)
        {
            case PageSettings:
                _options.InstallDir = _dir.Text.Trim();
                _options.Server = _server.Text.Trim();
                _options.InstallOdbc = _odbc.Checked;
                _options.DesktopShortcut = _desktop.Checked;
                _options.StartMenuShortcut = _startMenu.Checked;
                var error = _options.Validate();
                if (error is not null)
                {
                    MessageBox.Show(this, error, Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    return;
                }
                ShowPage(PageChecks);
                return;

            case PageChecks:
                if (SetupEngine.IsServerRunning(_options.InstallDir) &&
                    MessageBox.Show(this, "インストール先のブラウザ版のサーバーが起動しています。終了してから更新します。よろしいですか?",
                        Text, MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK)
                    return;
                ShowPage(PageInstall);
                StartInstall();
                return;

            case PageFinish:
                if (_launch.Visible && _launch.Checked) SetupEngine.Launch(_options.InstallDir);
                Close();
                return;

            default:
                ShowPage(_page + 1);
                return;
        }
    }

    /*================================================================
     * 環境の確認
     *==============================================================*/

    private void RunChecks()
    {
        _checks.SuspendLayout();
        _checks.Controls.Clear();
        _checksBlocking = false;

        void Row(Color color, string mark, string head, string text)
        {
            _checks.Controls.Add(new Label { Text = mark, ForeColor = color, Font = FontBold, AutoSize = true, Margin = new Padding(2, 6, 0, 6) });
            _checks.Controls.Add(new Label { Text = head, Font = FontBold, ForeColor = TextMain, AutoSize = true, Margin = new Padding(0, 6, 0, 6) });
            _checks.Controls.Add(new Label { Text = text, Font = FontBase, ForeColor = TextMain, AutoSize = true, MaximumSize = new Size(360, 0), Margin = new Padding(0, 6, 0, 6) });
        }

        Cursor = Cursors.WaitCursor;
        try
        {
            var dir = Path.GetFullPath(_options.InstallDir);

            if (!SetupEngine.HasEmbeddedPayload)
            {
                Row(Danger, "×", "配布物", "このセットアップには配布物が含まれていません。installer\\build-setup.ps1 で作り直してください。");
                _checksBlocking = true;
            }

            if (Environment.Is64BitOperatingSystem)
                Row(Ok, "✓", "Windows", SetupEngine.DescribeWindows() + " (64 ビット)");
            else
            {
                Row(Danger, "×", "Windows", "64 ビット版の Windows が必要です。");
                _checksBlocking = true;
            }

            var node = SetupEngine.PayloadNodeVersion();
            Row(Ok, "✓", "Node.js", "同梱しています" + (node is null ? "" : " (" + node + ")") + "。このPCの Node.js は使いません。");

            // ODBC Driver
            var odbc = SetupEngine.FindOdbcDriver();
            if (odbc is not null)
                Row(Ok, "✓", "ODBC Driver", odbc);
            else if (_options.InstallOdbc)
                Row(Warn, "!", "ODBC Driver", "見つかりません。winget で ODBC Driver 18 for SQL Server を導入します (管理者の確認・使用許諾への同意を含みます)。");
            else
                Row(Warn, "!", "ODBC Driver", "見つかりません。このままではデータベースに繋げません (後から入れられます)。");

            // 設定と共有データベース
            var (cfgServer, cfgControl) = SetupEngine.ReadConfig(dir);
            if (File.Exists(Path.Combine(dir, SetupEngine.ConfigRelative)))
                Row(Ok, "i", "設定", "既存の設定 (server\\config.json) を引き継ぎます"
                                     + (cfgServer is null ? "。" : " (接続先 " + cfgServer + ")。"));
            else if (_options.IsDefaultServer)
                Row(Ok, "✓", "設定", "既定 (" + @".\SQLEXPRESS" + ") で動かします (config.json は作りません)。");
            else
                Row(Ok, "✓", "設定", "接続先 " + _options.Server + " を server\\config.json に書きます。");

            var (dbOk, dbText) = SetupEngine.CheckDatabase(cfgServer ?? _options.Server, cfgControl ?? "ExpenseAccountingCtlDb");
            Row(dbOk ? Ok : Warn, dbOk ? "✓" : "!", "データベース", dbText);

            // ポート (開発用に起動したサーバーなどが使っていると、ショートカットはそちらを開く)
            if (SetupEngine.IsPortInUse() && !SetupEngine.IsServerRunning(dir))
                Row(Warn, "!", "ポート " + SetupEngine.Port, "ほかのサーバー (開発用に起動したブラウザ版など) が使っています。"
                                                           + "起動するときは、先にそちらを止めてください。");

            var free = SetupEngine.GetFreeBytes(dir);
            var need = Math.Max(SetupEngine.PayloadExpandedBytes(), 200L << 20);
            if (free < 0)
                Row(Warn, "!", "空き容量", "確認できませんでした。");
            else if (free >= need)
                Row(Ok, "✓", "空き容量", SetupEngine.FormatBytes(free) + " (必要 : 約 " + SetupEngine.FormatBytes(need) + ")");
            else
            {
                Row(Danger, "×", "空き容量", SetupEngine.FormatBytes(free) + " しかありません (必要 : 約 " + SetupEngine.FormatBytes(need) + ")");
                _checksBlocking = true;
            }

            if (File.Exists(Path.Combine(dir, SetupEngine.StartCmd)))
                Row(Ok, "i", "既存のインストール", "更新します。設定 (config.json)・証憑・出力のフォルダは残します。");
            else
                Row(Ok, "✓", "インストール先", dir);
        }
        finally
        {
            Cursor = Cursors.Default;
            _checks.ResumeLayout();
        }
    }

    /*================================================================
     * インストール
     *==============================================================*/

    private void StartInstall()
    {
        _running = true;
        _cts = new CancellationTokenSource();
        var engine = new SetupEngine(_options);
        engine.Progress += (pct, step) => BeginInvoke(new Action(() =>
        {
            _bar.Value = Math.Max(0, Math.Min(100, pct));
            _step.Text = step;
        }));
        engine.Log += line => BeginInvoke(new Action(() => _log.AppendText(line + Environment.NewLine)));

        Task.Run(() => engine.Run(_cts.Token)).ContinueWith(t =>
        {
            _running = false;
            _outcome = t.Status == TaskStatus.RanToCompletion ? t.Result : SetupOutcome.Failed;
            ShowResult();
            _title.Text = _outcome is SetupOutcome.Succeeded or SetupOutcome.Partial ? "インストールが終わりました" : "インストールを終了しました";
            _subtitle.Text = "ログを確認したら [次へ] を押してください。";
            // 結果を見てもらうため、ログの画面から自動では進めない
            _next.Enabled = true;
            _next.Text = "次へ >";   // [次へ] で完了の画面へ (Next の既定の動き)
        }, TaskScheduler.FromCurrentSynchronizationContext());
    }

    private void ShowResult()
    {
        string head, body;
        Color color;
        switch (_outcome)
        {
            case SetupOutcome.Succeeded:
                head = "インストールが完了しました";
                color = Ok;
                body = "デスクトップまたはスタートメニューの「" + SetupEngine.AppName + "」から起動します。\n"
                     + "サーバーの画面 (黒い画面) が開き、ブラウザで " + SetupEngine.Url + " が開きます。\n"
                     + "使い終わったら、サーバーの画面を閉じてください。\n\n"
                     + "データベースは C# 版と共有しています。ログインの ID とパスワードも C# 版と同じです。\n"
                     + "    admin   / Admin#2026   システム管理者 (デモデータの場合)\n"
                     + "    keiri   / Pass#2026    経理\n\n"
                     + "削除するときは、設定 → アプリ → インストールされているアプリ から\n"
                     + "「" + SetupEngine.AppName + "」を選んでください (データベースは消しません)。";
                break;
            case SetupOutcome.Partial:
                head = "インストールしましたが、ODBC Driver がありません";
                color = Warn;
                body = "ブラウザ版は入りましたが、データベースに繋ぐための ODBC Driver for SQL Server が入っていません。\n"
                     + "次のページから「ODBC Driver 18 for SQL Server」(x64) を入れてから起動してください。\n"
                     + "https://learn.microsoft.com/sql/connect/odbc/download-odbc-driver-for-sql-server";
                break;
            case SetupOutcome.Canceled:
                head = "インストールを取り消しました";
                color = Warn;
                body = "途中まで展開したファイルは残っています。もう一度実行すると入れ直します。";
                break;
            default:
                head = "インストールに失敗しました";
                color = Danger;
                body = "前の画面のログに原因が出ています。内容を確認してから、もう一度実行してください。";
                break;
        }

        _resultTitle.Text = head;
        _resultTitle.ForeColor = color;
        _resultBody.Text = body;
        _launch.Visible = _outcome == SetupOutcome.Succeeded;
        _launch.Text = "今すぐサーバーを起動してブラウザで開く";
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (_running)
        {
            if (MessageBox.Show(this, "インストールを中止しますか?", Text, MessageBoxButtons.YesNo, MessageBoxIcon.Question) == DialogResult.Yes)
                _cts?.Cancel();
            e.Cancel = true;
            return;
        }

        if (_page < PageInstall && e.CloseReason == CloseReason.UserClosing &&
            MessageBox.Show(this, "セットアップを終了しますか?", Text, MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes)
        {
            e.Cancel = true;
            return;
        }

        base.OnFormClosing(e);
    }
}
