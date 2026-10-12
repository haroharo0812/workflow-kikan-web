using System;
using System.Collections.Generic;
using System.Data.SqlClient;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net.NetworkInformation;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using Microsoft.Win32;

namespace WorkflowKikanWeb.Setup;

internal enum SetupOutcome { Succeeded, Partial, Failed, Canceled }

/// <summary>インストールの指定 (画面またはコマンドラインから)。</summary>
internal sealed class SetupOptions
{
    public string InstallDir = SetupEngine.DefaultInstallDir;
    public string Server = @".\SQLEXPRESS";
    public bool DesktopShortcut = true;
    public bool StartMenuShortcut = true;
    public bool InstallOdbc = true;
    public bool Silent;
    public bool LaunchAfter;

    public bool IsDefaultServer =>
        string.Equals(Server.Trim(), @".\SQLEXPRESS", StringComparison.OrdinalIgnoreCase)
        || string.Equals(Server.Trim(), @"(local)\SQLEXPRESS", StringComparison.OrdinalIgnoreCase)
        || string.Equals(Server.Trim(), @"localhost\SQLEXPRESS", StringComparison.OrdinalIgnoreCase);

    public static SetupOptions Parse(string[] args)
    {
        var o = new SetupOptions();
        for (var i = 0; i < args.Length; i++)
        {
            var a = args[i];
            string Value()
            {
                if (i + 1 >= args.Length) throw new ArgumentException(a + " の後に値を指定してください。");
                return args[++i];
            }
            switch (a.ToLowerInvariant())
            {
                case "/s": case "/silent": case "--silent": o.Silent = true; break;
                case "--dir": o.InstallDir = Value(); break;
                case "--server": o.Server = Value(); break;
                case "--no-shortcut": o.DesktopShortcut = false; o.StartMenuShortcut = false; break;
                case "--no-desktop": o.DesktopShortcut = false; break;
                case "--no-odbc": o.InstallOdbc = false; break;
                case "--launch": o.LaunchAfter = true; break;
                default: throw new ArgumentException("知らない指定です : " + a);
            }
        }
        return o;
    }

    public string? Validate()
    {
        if (string.IsNullOrWhiteSpace(InstallDir)) return "インストール先を指定してください。";
        if (string.IsNullOrWhiteSpace(Server)) return "SQL Server のインスタンスを指定してください。";
        try
        {
            var full = Path.GetFullPath(InstallDir);
            if (Path.GetPathRoot(full)!.TrimEnd('\\').Length == full.TrimEnd('\\').Length)
                return "ドライブの直下にはインストールできません。フォルダを指定してください。";
        }
        catch (Exception ex)
        {
            return "インストール先が正しくありません : " + ex.Message;
        }
        return null;
    }
}

/// <summary>
/// インストールの本体 (画面を持たない)。
///   1. インストール先から起動中のサーバー (同梱の node.exe) を止める
///   2. 前の版のファイルを片付ける (設定 config.json・証憑・出力は残す)
///   3. 配布物 (サーバー・組み立て済みの画面・部品・Node.js) を展開する
///   4. 接続先が既定以外なら config.json を書く
///   5. ODBC Driver を確認する (無ければ winget で導入。指定時のみ)
///   6. ショートカット・アンインストーラー・「インストールされているアプリ」への登録
/// データベースは C# 版・Java 版と共有するため、ここでは作らない (C# 版のセットアップが作る)。
/// 置き方 (start.cmd / server / web\dist) は従来の install.cmd と同じなので、上書きで更新できる。
/// </summary>
internal sealed class SetupEngine
{
    public const string AppName = "ワークフロー型基幹システム (ブラウザ版)";
    public const string Publisher = "ワークフロー型基幹システム";
    public const string UninstallKeyName = "WorkflowKikanWeb";
    public const string LinkName = AppName + ".lnk";
    public const string StartCmd = "start.cmd";
    public const string ConfigRelative = @"server\config.json";
    public const string Url = "http://localhost:5180/";
    public const int Port = 5180;

    /// <summary>更新しても残すもの (server フォルダの中)。接続先などの設定・証憑・出力。</summary>
    public static readonly string[] PreservedInServer = { "config.json", "receipts", "export" };

    public static string DefaultInstallDir =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "WorkflowKikanWeb");

    public static string Version
    {
        get
        {
            var v = Assembly.GetExecutingAssembly().GetName().Version;
            return v is null ? "1.0.0" : $"{v.Major}.{v.Minor}.{v.Build}";
        }
    }

    public static Stream? OpenEmbeddedPayload() =>
        Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip");

    public static bool HasEmbeddedPayload
    {
        get
        {
            using var s = OpenEmbeddedPayload();
            return s is not null;
        }
    }

    private readonly SetupOptions _o;
    private bool _partial;
    public event Action<int, string>? Progress;
    public event Action<string>? Log;

    public SetupEngine(SetupOptions options) => _o = options;

    private void Report(int percent, string step)
    {
        Progress?.Invoke(percent, step);
        Write("== " + step);
    }

    private void Write(string line) => Log?.Invoke(line);

    public SetupOutcome Run(CancellationToken cancel)
    {
        try
        {
            var dir = Path.GetFullPath(_o.InstallDir);
            Write("インストール先 : " + dir);

            Report(3, "起動中のサーバーを確認しています");
            StopRunningServer(dir);

            Report(6, "前の版のファイルを片付けています");
            CleanPrevious(dir);

            Report(10, "ファイルを展開しています");
            ExtractPayload(dir, cancel, (done, total) =>
            {
                if (done % 200 == 0 || done == total)
                    Progress?.Invoke(10 + (int)(70.0 * done / Math.Max(1, total)), $"ファイルを展開しています ({done:N0} / {total:N0})");
            });
            foreach (var sub in new[] { "receipts", "export" })
                Directory.CreateDirectory(Path.Combine(dir, "server", sub));
            if (EnsureConfig(dir, _o.Server)) Write("接続先を書きました : " + ConfigRelative + " (" + _o.Server + ")");
            cancel.ThrowIfCancellationRequested();

            Report(82, "ODBC Driver を確認しています");
            PrepareOdbc();
            cancel.ThrowIfCancellationRequested();

            Report(92, "ショートカットを作成しています");
            CreateShortcuts(dir);

            Report(96, "アンインストールの登録をしています");
            WriteUninstaller(dir);
            RegisterUninstall(dir);

            Report(100, _partial ? "一部の手順が完了していません" : "完了しました");
            return _partial ? SetupOutcome.Partial : SetupOutcome.Succeeded;
        }
        catch (OperationCanceledException)
        {
            Write("取り消しました。");
            return SetupOutcome.Canceled;
        }
        catch (Exception ex)
        {
            Write("[エラー] " + ex.Message);
            return SetupOutcome.Failed;
        }
    }

    /*================================================================
     * 1. 起動中のサーバー
     *==============================================================*/

    private static List<(Process Process, string Path)> RunningFromInstallDir(string installDir)
    {
        var dir = Path.GetFullPath(installDir).TrimEnd('\\') + "\\";
        var found = new List<(Process, string)>();
        foreach (var p in Process.GetProcessesByName("node"))
        {
            string path;
            try { path = p.MainModule?.FileName ?? ""; }
            catch { p.Dispose(); continue; }   // 権限の無いプロセスは無視

            if (path.StartsWith(dir, StringComparison.OrdinalIgnoreCase)) found.Add((p, path));
            else p.Dispose();
        }
        return found;
    }

    public static bool IsServerRunning(string installDir)
    {
        var list = RunningFromInstallDir(installDir);
        foreach (var p in list) p.Process.Dispose();
        return list.Count > 0;
    }

    private void StopRunningServer(string dir)
    {
        foreach (var p in RunningFromInstallDir(dir))
        {
            try
            {
                Write("起動中のため終了します : " + p.Path);
                p.Process.Kill();
                p.Process.WaitForExit(5000);
            }
            catch { /* 終了できなくても展開で分かる */ }
            finally { p.Process.Dispose(); }
        }
    }

    /// <summary>ポート 5180 を、インストール先以外のもの (開発用に起動したサーバーなど) が使っているか。</summary>
    public static bool IsPortInUse()
    {
        try
        {
            return IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners().Any(e => e.Port == Port);
        }
        catch
        {
            return false;
        }
    }

    /*================================================================
     * 2. 前の版の片付け
     *==============================================================*/

    /// <summary>
    /// 部品 (node_modules) や画面 (web\dist) は版で中身が変わるため、上書きでなく入れ替える。
    /// server フォルダの設定・証憑・出力 (<see cref="PreservedInServer"/>) だけは残す。
    /// 従来の install.cmd で入れたもの (同じ置き方) も同じように更新する。
    /// </summary>
    private void CleanPrevious(string dir)
    {
        if (!Directory.Exists(dir)) return;
        if (!File.Exists(Path.Combine(dir, StartCmd)) || !Directory.Exists(Path.Combine(dir, "server")))
        {
            if (Directory.EnumerateFileSystemEntries(dir).Any())
                Write("インストール先にほかのファイルがあります。上書きします (消しはしません)。");
            return;
        }

        foreach (var entry in Directory.EnumerateFileSystemEntries(dir))
        {
            if (Path.GetFileName(entry).Equals("server", StringComparison.OrdinalIgnoreCase)) continue;
            Delete(entry);
        }

        var server = Path.Combine(dir, "server");
        foreach (var entry in Directory.EnumerateFileSystemEntries(server))
        {
            var name = Path.GetFileName(entry);
            if (PreservedInServer.Contains(name, StringComparer.OrdinalIgnoreCase))
            {
                Write("引き継ぎます : server\\" + name);
                continue;
            }
            Delete(entry);
        }
    }

    private static void Delete(string path)
    {
        if (Directory.Exists(path))
        {
            foreach (var f in Directory.EnumerateFiles(path, "*", SearchOption.AllDirectories))
                File.SetAttributes(f, FileAttributes.Normal);
            Directory.Delete(path, true);
        }
        else if (File.Exists(path))
        {
            File.SetAttributes(path, FileAttributes.Normal);
            File.Delete(path);
        }
    }

    /*================================================================
     * 3. 展開と設定
     *==============================================================*/

    public void ExtractPayload(string dir, CancellationToken cancel, Action<int, int>? onEntry = null)
    {
        using var stream = OpenEmbeddedPayload()
            ?? throw new InvalidOperationException("インストーラーに配布物が含まれていません。installer\\build-setup.ps1 で作り直してください。");
        using var zip = new ZipArchive(stream, ZipArchiveMode.Read);

        Directory.CreateDirectory(dir);
        var root = Path.GetFullPath(dir).TrimEnd('\\') + "\\";
        var files = zip.Entries.Where(e => !string.IsNullOrEmpty(e.Name)).ToList();
        var done = 0;
        foreach (var entry in files)
        {
            cancel.ThrowIfCancellationRequested();
            var relative = entry.FullName.Replace('/', '\\');
            var target = Path.GetFullPath(Path.Combine(dir, relative));
            if (!target.StartsWith(root, StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("配布物に不正なパスが含まれています : " + entry.FullName);

            // 引き継いだ設定は上書きしない (配布物には入れていないが念のため)
            if (relative.Equals(ConfigRelative, StringComparison.OrdinalIgnoreCase) && File.Exists(target)) continue;

            Directory.CreateDirectory(Path.GetDirectoryName(target)!);
            if (File.Exists(target)) File.SetAttributes(target, FileAttributes.Normal);
            entry.ExtractToFile(target, overwrite: true);
            done++;
            onEntry?.Invoke(done, files.Count);
        }
        Write($"{done:N0} 個のファイルを展開しました。");
    }

    /// <summary>
    /// 接続先が既定 (.\SQLEXPRESS) 以外なら server\config.json に書く。
    /// 既存の config.json があるときと、既定のとき (サーバーの既定値で動く) は書かない。
    /// </summary>
    public static bool EnsureConfig(string dir, string server)
    {
        var path = Path.Combine(dir, ConfigRelative);
        if (File.Exists(path)) return false;
        if (new SetupOptions { Server = server }.IsDefaultServer) return false;
        File.WriteAllText(path, "{\r\n  \"sqlServer\": \"" + server.Trim().Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"\r\n}\r\n",
            new UTF8Encoding(false));
        return true;
    }

    /// <summary>既存の config.json から接続先 (sqlServer・controlDatabase) を読む。無ければ null。</summary>
    public static (string? Server, string? Control) ReadConfig(string dir)
    {
        try
        {
            var path = Path.Combine(dir, ConfigRelative);
            if (!File.Exists(path)) return (null, null);
            var json = File.ReadAllText(path);
            string? Value(string key)
            {
                var m = Regex.Match(json, "\"" + key + "\"\\s*:\\s*\"((?:[^\"\\\\]|\\\\.)*)\"", RegexOptions.IgnoreCase);
                return m.Success && m.Groups[1].Value.Length > 0 ? Regex.Unescape(m.Groups[1].Value) : null;
            }
            return (Value("sqlServer"), Value("controlDatabase"));
        }
        catch
        {
            return (null, null);
        }
    }

    /*================================================================
     * 4. ODBC Driver (サーバーの odbc 部品が使う)
     *==============================================================*/

    /// <summary>使える ODBC Driver for SQL Server (17 以上) の名前。無ければ null。</summary>
    public static string? FindOdbcDriver()
    {
        foreach (var keyPath in new[] { @"SOFTWARE\ODBC\ODBCINST.INI\ODBC Drivers", @"SOFTWARE\WOW6432Node\ODBC\ODBCINST.INI\ODBC Drivers" })
        {
            try
            {
                using var key = Registry.LocalMachine.OpenSubKey(keyPath);
                var name = key?.GetValueNames()
                    .Where(n => Regex.Match(n, @"^ODBC Driver (\d+) for SQL Server$") is { Success: true } m && int.Parse(m.Groups[1].Value) >= 17)
                    .OrderByDescending(n => n, StringComparer.Ordinal)
                    .FirstOrDefault();
                if (name is not null) return name;
            }
            catch
            {
                // 読めなければ次を見る
            }
        }
        return null;
    }

    private void PrepareOdbc()
    {
        var found = FindOdbcDriver();
        if (found is not null)
        {
            Write("ODBC : " + found);
            return;
        }

        Write("ODBC Driver for SQL Server が見つかりません (サーバーがデータベースに繋ぐのに使います)。");
        if (!_o.InstallOdbc)
        {
            Write("導入は指定されていません。Microsoft の配布ページから「ODBC Driver 18 for SQL Server」(x64) を入れてください。");
            _partial = true;
            return;
        }

        // 使用許諾への同意が要るため、配布元からの直接取得はせず winget に任せる (C# 版のセットアップと同じ)
        Write("winget で ODBC Driver 18 for SQL Server を導入します。管理者の確認が出ます。");
        try
        {
            var psi = new ProcessStartInfo("winget.exe",
                "install --id Microsoft.msodbcsql.18 --exact --silent --accept-package-agreements --accept-source-agreements")
            {
                UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardOutput = true, RedirectStandardError = true, StandardOutputEncoding = Encoding.UTF8,
            };
            using var p = Process.Start(psi)!;
            var output = p.StandardOutput.ReadToEnd();
            p.WaitForExit();
            foreach (var line in output.Split('\n').Select(l => l.Trim())
                         .Where(l => l.Length > 0 && !l.All(c => c == '-' || c == '\\' || c == '|' || c == '/')).Take(20))
                Write("  " + line);
        }
        catch (Exception ex)
        {
            Write("winget を実行できませんでした : " + ex.Message);
        }

        found = FindOdbcDriver();
        if (found is not null)
        {
            Write("ODBC : " + found + " を導入しました。");
            return;
        }
        Write("ODBC Driver を導入できませんでした。次のページから x64 版を入れてください。");
        Write("https://learn.microsoft.com/sql/connect/odbc/download-odbc-driver-for-sql-server");
        _partial = true;
    }

    /*================================================================
     * 5. ショートカット
     *==============================================================*/

    public static string DesktopLinkPath =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), LinkName);

    public static string StartMenuLinkPath =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), LinkName);

    private void CreateShortcuts(string dir)
    {
        var target = Path.Combine(dir, StartCmd);
        var icon = Path.Combine(dir, "app.ico");
        var description = "ブラウザ版のサーバーを起動し、ブラウザで " + Url + " を開きます (C# 版と同じデータベースを使う)";
        if (_o.DesktopShortcut)
        {
            CreateShortcut(DesktopLinkPath, target, dir, description, File.Exists(icon) ? icon + ",0" : null);
            Write("デスクトップ : " + DesktopLinkPath);
        }
        if (_o.StartMenuShortcut)
        {
            CreateShortcut(StartMenuLinkPath, target, dir, description, File.Exists(icon) ? icon + ",0" : null);
            Write("スタートメニュー : " + StartMenuLinkPath);
        }
    }

    /// <summary>WScript.Shell でショートカットを作る (参照を足さないよう遅延バインドで呼ぶ)。</summary>
    private static void CreateShortcut(string path, string target, string workDir, string description, string? icon)
    {
        var type = Type.GetTypeFromProgID("WScript.Shell") ?? throw new InvalidOperationException("WScript.Shell が使えません。");
        var shell = Activator.CreateInstance(type)!;
        try
        {
            var link = type.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { path })!;
            var lt = link.GetType();
            lt.InvokeMember("TargetPath", BindingFlags.SetProperty, null, link, new object[] { target });
            lt.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, link, new object[] { workDir });
            lt.InvokeMember("Description", BindingFlags.SetProperty, null, link, new object[] { description });
            if (icon is not null) lt.InvokeMember("IconLocation", BindingFlags.SetProperty, null, link, new object[] { icon });
            lt.InvokeMember("Save", BindingFlags.InvokeMethod, null, link, null);
            System.Runtime.InteropServices.Marshal.FinalReleaseComObject(link);
        }
        finally
        {
            System.Runtime.InteropServices.Marshal.FinalReleaseComObject(shell);
        }
    }

    /*================================================================
     * 6. アンインストーラーと「インストールされているアプリ」
     *==============================================================*/

    private static void WriteUninstaller(string dir)
    {
        File.WriteAllText(Path.Combine(dir, "uninstall.ps1"), BuildUninstallScript(), new UTF8Encoding(true));
        // uninstall.ps1 はこのフォルダごと消すため、cmd が終わるのを待たずに別に起動する
        // (cmd の実行中にバッチファイルが消えると「指定されたパスが見つかりません」が出る)
        File.WriteAllText(Path.Combine(dir, "uninstall.cmd"),
            "@start \"\" powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"%~dp0uninstall.ps1\" %*\r\n", Encoding.ASCII);
    }

    private static string UninstallCommand(string dir, bool silent) =>
        "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + Path.Combine(dir, "uninstall.ps1") + "\""
        + (silent ? " -Silent" : "");

    /// <summary>
    /// アンインストールの処理。データベースは C# 版・Java 版と共有のため消さない。
    /// 設定・証憑を残したいときは確認で「いいえ」を選ぶ (-Silent のときはすべて消す)。
    /// </summary>
    public static string BuildUninstallScript() => @"# ワークフロー型基幹システム (ブラウザ版) のアンインストール
# データベースは C# 版・Java 版と共有しているため消しません。
param([switch]$Silent)
$ErrorActionPreference = 'Continue'
$dir = $PSScriptRoot
Start-Sleep -Seconds 1   # uninstall.cmd から呼ばれたとき、cmd が終わるのを待つ
$name = '" + AppName + @"'
if (-not $Silent) {
    Add-Type -AssemblyName System.Windows.Forms
    $r = [System.Windows.Forms.MessageBox]::Show(""$name を削除します。`n`nデータベース (C# 版と共有) は削除しません。`n設定ファイル (server\config.json) と証憑フォルダも削除しますか?`n`n[はい] すべて削除 / [いいえ] 設定と証憑は残す / [キャンセル] 中止"", $name, 'YesNoCancel', 'Question')
    if ($r -eq 'Cancel') { exit 1 }
    $keepData = ($r -eq 'No')
} else { $keepData = $false }

Get-Process node -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -and $_.Path.StartsWith($dir, [StringComparison]::OrdinalIgnoreCase) } |
    Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 500

foreach ($l in @([IO.Path]::Combine([Environment]::GetFolderPath('DesktopDirectory'), '" + LinkName + @"'),
                 [IO.Path]::Combine([Environment]::GetFolderPath('Programs'), '" + LinkName + @"'))) {
    $sh = New-Object -ComObject WScript.Shell
    if ((Test-Path -LiteralPath $l) -and ($sh.CreateShortcut($l).TargetPath -like ""$dir\*"")) { Remove-Item -LiteralPath $l -Force }
}
Remove-Item 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\" + UninstallKeyName + @"' -Recurse -ErrorAction SilentlyContinue

Set-Location $env:TEMP
if ($keepData) {
    Get-ChildItem -LiteralPath $dir -Force | Where-Object { $_.Name -ne 'server' } | Remove-Item -Recurse -Force
    Get-ChildItem -LiteralPath (Join-Path $dir 'server') -Force |
        Where-Object { @('config.json', 'receipts', 'export') -notcontains $_.Name } | Remove-Item -Recurse -Force
    $msg = ""削除しました。設定と証憑は次のフォルダに残しています。`n$dir\server""
} else {
    Remove-Item -LiteralPath $dir -Recurse -Force
    $msg = '削除しました。'
}
if (-not $Silent) { [System.Windows.Forms.MessageBox]::Show($msg, $name) | Out-Null }
";

    private void RegisterUninstall(string dir)
    {
        long kb = 0;
        try { kb = new DirectoryInfo(dir).EnumerateFiles("*", SearchOption.AllDirectories).Sum(f => f.Length) / 1024; }
        catch { /* 目安なので取れなくてもよい */ }

        var icon = Path.Combine(dir, "app.ico");
        using var key = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\" + UninstallKeyName);
        key.SetValue("DisplayName", AppName);
        key.SetValue("DisplayVersion", Version);
        key.SetValue("Publisher", Publisher);
        key.SetValue("InstallLocation", dir);
        if (File.Exists(icon)) key.SetValue("DisplayIcon", icon);
        key.SetValue("UninstallString", UninstallCommand(dir, false));
        key.SetValue("QuietUninstallString", UninstallCommand(dir, true));
        key.SetValue("InstallDate", DateTime.Today.ToString("yyyyMMdd"));
        key.SetValue("EstimatedSize", (int)Math.Min(int.MaxValue, kb), RegistryValueKind.DWord);
        key.SetValue("NoModify", 1, RegistryValueKind.DWord);
        key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
        Write("登録しました (設定 → アプリ → インストールされているアプリ から削除できます)。");
    }

    /*================================================================
     * 環境の確認 (画面用)
     *==============================================================*/

    public static string DescribeWindows()
    {
        try
        {
            using var key = Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Microsoft\Windows NT\CurrentVersion");
            var build = int.TryParse(key?.GetValue("CurrentBuildNumber") as string, out var b) ? b : 0;
            var edition = key?.GetValue("EditionID") as string ?? "";
            var name = build >= 22000 ? "Windows 11" : build >= 10240 ? "Windows 10" : "Windows";
            return (name + " " + edition).Trim() + (build > 0 ? " (ビルド " + build + ")" : "");
        }
        catch
        {
            return "Windows";
        }
    }

    public static long GetFreeBytes(string dir)
    {
        try
        {
            var root = Path.GetPathRoot(Path.GetFullPath(dir));
            return string.IsNullOrEmpty(root) ? -1 : new DriveInfo(root).AvailableFreeSpace;
        }
        catch
        {
            return -1;
        }
    }

    public static string FormatBytes(long b) =>
        b >= 1L << 30 ? $"{b / (double)(1L << 30):0.0} GB" : $"{b / (double)(1L << 20):0} MB";

    public static long PayloadExpandedBytes()
    {
        try
        {
            using var s = OpenEmbeddedPayload();
            if (s is null) return 0;
            using var zip = new ZipArchive(s, ZipArchiveMode.Read);
            return zip.Entries.Sum(e => e.Length);
        }
        catch
        {
            return 0;
        }
    }

    /// <summary>配布物に入っている Node.js の版 (payload の node\VERSION.txt)。</summary>
    public static string? PayloadNodeVersion()
    {
        try
        {
            using var s = OpenEmbeddedPayload();
            if (s is null) return null;
            using var zip = new ZipArchive(s, ZipArchiveMode.Read);
            var e = zip.GetEntry("node/VERSION.txt");
            if (e is null) return null;
            using var r = new StreamReader(e.Open());
            return r.ReadToEnd().Trim();
        }
        catch
        {
            return null;
        }
    }

    /// <summary>
    /// 共有するデータベース (統制 DB と親会社の DB) があるか。戻り値は (あったか, 説明)。
    /// ブラウザ版はデータベースを作らないので、無ければ C# 版のセットアップで作るよう案内する。
    /// </summary>
    public static (bool Ok, string Text) CheckDatabase(string server, string control)
    {
        try
        {
            var b = new SqlConnectionStringBuilder
            {
                DataSource = server, InitialCatalog = "master", IntegratedSecurity = true,
                ConnectTimeout = 5, Encrypt = false, TrustServerCertificate = true,
            };
            using var cn = new SqlConnection(b.ConnectionString);
            cn.Open();
            using var cmd = new SqlCommand("SELECT DB_ID(@c);", cn);
            cmd.Parameters.AddWithValue("@c", control);
            var ok = cmd.ExecuteScalar() is not (null or DBNull);
            return ok
                ? (true, server + " の " + control + " (C# 版・Java 版と共有) を使います。")
                : (false, server + " に " + control + " がありません。"
                          + "先に C# 版のセットアップでデータベースを作成してください (アプリは入れられます)。");
        }
        catch (Exception ex)
        {
            return (false, "SQL Server に接続できませんでした (" + ex.Message.Split('\n')[0].Trim()
                           + ")。アプリは入れられます。使う前に SQL Server と C# 版のデータベースを用意してください。");
        }
    }

    /// <summary>start.cmd を起動する (サーバーを起動し、ブラウザを開く)。</summary>
    public static void Launch(string installDir)
    {
        var dir = Path.GetFullPath(installDir);
        var cmd = Path.Combine(dir, StartCmd);
        if (!File.Exists(cmd)) return;
        Process.Start(new ProcessStartInfo(cmd) { UseShellExecute = true, WorkingDirectory = dir });
    }
}
