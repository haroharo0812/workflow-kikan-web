using System;
using System.IO;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace WorkflowKikanWeb.Setup;

internal static class Program
{
    /// <summary>
    /// 引数なし : ウィザードを出す。
    /// /S       : 画面を出さずにインストールし、ログを %TEMP%\WorkflowKikanWeb_Setup.log に書く。
    ///            終了コード 0=完了 / 2=一部未完了 (ODBC Driver が無い等) / 1=失敗・取消 / 9=引数の誤り
    /// </summary>
    [STAThread]
    private static int Main(string[] args)
    {
        SetupOptions options;
        try
        {
            options = SetupOptions.Parse(args);
        }
        catch (ArgumentException ex)
        {
            MessageBox.Show(ex.Message + "\n\n" + Usage, SetupEngine.AppName + " セットアップ", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return 9;
        }

        if (options.Silent) return RunSilent(options);

        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new SetupForm(options));
        return 0;
    }

    private const string Usage =
        "使い方 : WorkflowKikanWeb_Setup.exe [/S] [--dir パス] [--server インスタンス]\n"
        + "          [--no-shortcut | --no-desktop] [--no-odbc] [--launch]";

    private static int RunSilent(SetupOptions options)
    {
        var logPath = Path.Combine(Path.GetTempPath(), "WorkflowKikanWeb_Setup.log");
        using var log = new StreamWriter(logPath, false, new UTF8Encoding(true));
        log.WriteLine($"==== {DateTime.Now:yyyy/MM/dd HH:mm:ss} {SetupEngine.AppName} セットアップ v{SetupEngine.Version} (サイレント) ====");

        var error = options.Validate();
        if (error is not null)
        {
            log.WriteLine("[エラー] " + error);
            return 9;
        }

        var engine = new SetupEngine(options);
        engine.Log += line => { lock (log) log.WriteLine(line); };
        var outcome = engine.Run(CancellationToken.None);
        log.WriteLine($"==== 結果 : {outcome} ====");

        if (options.LaunchAfter && outcome is SetupOutcome.Succeeded or SetupOutcome.Partial) SetupEngine.Launch(options.InstallDir);
        return outcome switch { SetupOutcome.Succeeded => 0, SetupOutcome.Partial => 2, _ => 1 };
    }
}
