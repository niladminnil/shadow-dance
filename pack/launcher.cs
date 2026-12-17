using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

static class Program
{
    static string appDir;
    static string logPath;
    static int port;
    static Process service;
    static WebView2 browser;

    static string language = "zh-CN";

    static string LocalText(string chinese, string english, string japanese, string russian, string german)
    {
        switch (language)
        {
            case "en": return english;
            case "ja": return japanese;
            case "ru": return russian;
            case "de": return german;
            default: return chinese;
        }
    }

    static string AppName()
    {
        return LocalText("影舞", "Shadow Dance", "影の舞", "Танец теней", "Schattentanz");
    }

    static string SavedLanguage()
    {
        // Use the desktop cache even when package extraction fails before Prepare returns.
        var configured = Environment.GetEnvironmentVariable("OSSA_RUNTIME_DIR");
        var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        if (String.IsNullOrEmpty(configured) && String.IsNullOrEmpty(local)) return null;
        if (!String.IsNullOrEmpty(configured) && !Path.IsPathRooted(configured)) return null;
        var cache = String.IsNullOrEmpty(configured) ? Path.Combine(local, "OSSA") : configured;
        return DesktopPreferences.ReadLanguage(Path.Combine(cache, "Desktop"));
    }

    static string WindowTitle()
    {
        var version = typeof(Program).Assembly.GetName().Version.ToString(3);
        return AppName() + " v" + version + " · " + LocalText(
            "2D 骨骼动画编辑器", "2D Skeletal Animation Editor", "2D ボーンアニメーションエディター",
            "Редактор 2D-скелетной анимации", "2D-Skelettanimationseditor");
    }

    static string StartupDetail(Exception failure)
    {
        // Keep the underlying system details, translating package diagnostics we control.
        var detail = failure.Message;
        switch (detail)
        {
            case "Invalid package identity":
                return LocalText("安装包校验标识无效。", "The package verification ID is invalid.",
                    "パッケージの検証 ID が無効です。", "Недопустимый идентификатор проверки пакета.", "Die Prüfkennung des Pakets ist ungültig.");
            case "Local application data directory is unavailable":
                return LocalText("本地应用数据目录不可用。", detail,
                    "ローカル アプリ データ フォルダーを使用できません。", "Локальная папка данных приложения недоступна.",
                    "Der Ordner für lokale Anwendungsdaten ist nicht verfügbar.");
            case "OSSA_RUNTIME_DIR must be absolute":
                return LocalText("OSSA_RUNTIME_DIR 必须为绝对路径。", "OSSA_RUNTIME_DIR must be an absolute path.",
                    "OSSA_RUNTIME_DIR には絶対パスを指定してください。", "В OSSA_RUNTIME_DIR нужно указать абсолютный путь.",
                    "OSSA_RUNTIME_DIR muss ein absoluter Pfad sein.");
            case "Package runtime is incomplete":
                return LocalText("安装包的运行环境不完整。", detail,
                    "パッケージの実行環境が不完全です。", "Среда выполнения в пакете неполная.", "Die Laufzeitumgebung des Pakets ist unvollständig.");
        }
        const string missing = "Missing package resource: ";
        if (detail.StartsWith(missing, StringComparison.Ordinal))
            return LocalText("缺少安装包资源：", missing, "パッケージにリソースがありません：", "В пакете нет ресурса: ",
                "Paketressource fehlt: ") + detail.Substring(missing.Length);
        const string invalidEntry = "Invalid package archive entry: ";
        if (detail.StartsWith(invalidEntry, StringComparison.Ordinal))
            return LocalText("安装包中有无效的存档条目：", invalidEntry, "パッケージ内のアーカイブ項目が無効です：", "Недопустимая запись в архиве пакета: ",
                "Ungültiger Eintrag im Paketarchiv: ") + detail.Substring(invalidEntry.Length);
        const string outside = "Package entry is outside the runtime: ";
        if (detail.StartsWith(outside, StringComparison.Ordinal))
            return LocalText("安装包条目位于运行目录之外：", outside, "パッケージ内の項目が実行環境の外を指しています：", "Запись в пакете указывает за пределы среды выполнения: ",
                "Paketeintrag liegt außerhalb des Laufzeitordners: ") + detail.Substring(outside.Length);
        return detail;
    }

    [DllImport("dwmapi.dll")]
    static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    static void Log(string message)
    {
        if (logPath == null) return;
        try { File.AppendAllText(logPath, DateTime.Now.ToString("HH:mm:ss.fff") + "  " + message + Environment.NewLine); }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    [STAThread]
    static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try
        {
            language = SavedLanguage() ?? language;
            appDir = PackageRuntime.Prepare("Desktop", "serve.mjs");
            logPath = Path.Combine(Path.GetDirectoryName(appDir), "OSSA-launcher.log");
            StartServer();
            using (var window = CreateWindow()) Application.Run(window);
        }
        catch (Exception failure)
        {
            Log(failure.ToString());
            var prefix = LocalText("启动失败：", "Could not start: ", "起動できませんでした：", "Не удалось запустить приложение: ",
                "Start fehlgeschlagen: ");
            var logLabel = LocalText("日志：", "Log: ", "ログ：", "Журнал: ", "Protokoll: ");
            MessageBox.Show(prefix + StartupDetail(failure) + (logPath == null ? "" : "\r\n\r\n" + logLabel + logPath),
                AppName(), MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        finally
        {
            StopServer();
        }
    }

    static void StartServer()
    {
        var start = new ProcessStartInfo(Path.Combine(appDir, "node.exe"), "serve.mjs . 0 --desktop")
        {
            WorkingDirectory = appDir,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8,
        };
        service = Process.Start(start);
        service.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs args)
        {
            if (args.Data != null) Log("node: " + args.Data);
        };
        service.BeginErrorReadLine();
        var ready = service.StandardOutput.ReadLineAsync();
        if (!ready.Wait(TimeSpan.FromSeconds(15)) || ready.Result == null)
            throw new IOException(LocalText("本地服务未启动，请检查日志。", "The local service did not start. Check the log.",
                "ローカルサービスが起動しませんでした。ログを確認してください。", "Локальная служба не запустилась. Проверьте журнал.",
                "Der lokale Dienst wurde nicht gestartet. Prüfen Sie das Protokoll."));
        var address = Regex.Match(ready.Result, @"http://127\.0\.0\.1:(\d+)/$");
        if (!address.Success || !Int32.TryParse(address.Groups[1].Value, out port) || port < 1 || port > 65535)
            throw new IOException(LocalText("本地服务没有返回有效端口。", "The local service did not return a valid port.",
                "ローカルサービスから有効なポート番号が返されませんでした。", "Локальная служба не вернула допустимый номер порта.",
                "Der lokale Dienst hat keinen gültigen Port zurückgegeben."));
        Log("server port=" + port + " pid=" + service.Id);
    }

    static Form CreateWindow()
    {
        var window = new Form
        {
            Text = WindowTitle(),
            StartPosition = FormStartPosition.Manual,
            Bounds = Screen.PrimaryScreen.WorkingArea,
            MinimumSize = new Size(800, 560),
            WindowState = FormWindowState.Maximized,
            BackColor = Color.FromArgb(19, 23, 34),
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath),
        };
        window.HandleCreated += delegate
        {
            int dark = 1;
            try
            {
                if (DwmSetWindowAttribute(window.Handle, 20, ref dark, sizeof(int)) != 0)
                    DwmSetWindowAttribute(window.Handle, 19, ref dark, sizeof(int));
            }
            catch (DllNotFoundException) { }
            catch (EntryPointNotFoundException) { }
        };
        browser = new WebView2
        {
            Dock = DockStyle.Fill,
            DefaultBackgroundColor = Color.FromArgb(19, 23, 34),
        };
        window.Controls.Add(browser);
        window.Shown += delegate { InitializeWebView(window); };
        bool closeApproved = false;
        bool checkingClose = false;
        window.FormClosing += async delegate(object sender, FormClosingEventArgs args)
        {
            var view = browser.CoreWebView2;
            if (closeApproved || view == null || args.CloseReason == CloseReason.WindowsShutDown) return;
            args.Cancel = true;
            if (checkingClose) return;
            checkingClose = true;
            try
            {
                var check = view.ExecuteScriptAsync("window.__ossaHasUnsavedChanges?.() ?? false");
                if (await Task.WhenAny(check, Task.Delay(3000)) != check) throw new TimeoutException("WebView save-state check timed out.");
                string dirty = await check;
                if (dirty == "true" && MessageBox.Show(window,
                    LocalText("当前工程或切片有未保存的修改。放弃修改并退出？", "The project or slice has unsaved changes. Discard them and exit?",
                        "プロジェクトまたはスライスに未保存の変更があります。変更を破棄して終了しますか？", "В проекте или фрагменте есть несохранённые изменения. Отменить их и выйти?",
                        "Das aktuelle Projekt oder der Ausschnitt enthält ungespeicherte Änderungen. Änderungen verwerfen und beenden?"), AppName(),
                    MessageBoxButtons.OKCancel, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.OK)
                    return;
                closeApproved = true;
                window.Close();
            }
            catch (Exception failure)
            {
                Log("close: " + failure.Message);
                if (MessageBox.Show(window, LocalText("无法检查保存状态。仍要退出？", "Could not check for unsaved changes. Exit anyway?",
                    "未保存の変更があるか確認できませんでした。それでも終了しますか？", "Не удалось проверить наличие несохранённых изменений. Всё равно выйти?",
                    "Der Speicherstatus konnte nicht geprüft werden. Trotzdem beenden?"), AppName(),
                    MessageBoxButtons.OKCancel, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) == DialogResult.OK)
                {
                    closeApproved = true;
                    window.Close();
                }
            }
            finally { checkingClose = false; }
        };
        return window;
    }

    // The viewer shares the editor's origin and profile, with no preference or file bridge.
    static async void OpenMonitor(Form owner, CoreWebView2Environment environment, string address)
    {
        var viewer = new Form { Text = "Shadow Dance", ClientSize = new Size(900, 680),
            MinimumSize = new Size(320, 240), BackColor = Color.FromArgb(15, 18, 26) };
        var display = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = viewer.BackColor };
        viewer.Controls.Add(display);
        try
        {
            viewer.Show(owner);
            await display.EnsureCoreWebView2Async(environment);
            if (viewer.IsDisposed) return;
            var core = display.CoreWebView2;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.NavigationStarting += delegate(object sender, CoreWebView2NavigationStartingEventArgs args)
            {
                args.Cancel = args.Uri != address;
            };
            core.NewWindowRequested += delegate(object sender, CoreWebView2NewWindowRequestedEventArgs args) { args.Handled = true; };
            core.WindowCloseRequested += delegate { if (!viewer.IsDisposed) viewer.Close(); };
            core.Navigate(address);
        }
        catch (Exception e)
        {
            if (!viewer.IsDisposed) viewer.Dispose();
            Log(e.ToString());
        }
    }

    static async void InitializeWebView(Form window)
    {
        var address = "http://127.0.0.1:" + port + "/";
        try
        {
            var profile = Path.Combine(Path.GetDirectoryName(appDir), "webview-profile");
            Directory.CreateDirectory(profile);
            var environment = await CoreWebView2Environment.CreateAsync(null, profile, null);
            await browser.EnsureCoreWebView2Async(environment);
            var view = browser.CoreWebView2;
            view.Settings.AreDefaultContextMenusEnabled = false;
            view.Settings.IsStatusBarEnabled = false;
            view.Settings.AreDevToolsEnabled = false;
            view.Settings.IsZoomControlEnabled = true;
            browser.ZoomFactor = 1.0;
            view.NavigationStarting += delegate(object sender, CoreWebView2NavigationStartingEventArgs args)
            {
                Uri destination;
                args.Cancel = !Uri.TryCreate(args.Uri, UriKind.Absolute, out destination) ||
                    destination.Scheme != "http" || destination.Host != "127.0.0.1" || destination.Port != port;
            };
            view.NewWindowRequested += delegate(object sender, CoreWebView2NewWindowRequestedEventArgs args)
            {
                args.Handled = true;
                Uri destination;
                if (!args.IsUserInitiated || !Uri.TryCreate(args.Uri, UriKind.Absolute, out destination)) return;
                if (destination.Scheme == "http" && destination.Host == "127.0.0.1" && destination.Port == port &&
                    destination.AbsolutePath == "/src/ui/monitor.html" && Regex.IsMatch(destination.Fragment, "^#[a-f0-9-]{36}$"))
                {
                    OpenMonitor(window, environment, destination.AbsoluteUri);
                    return;
                }
                if (destination.Scheme == "https" || destination.Scheme == "http") OpenBrowser(destination.AbsoluteUri);
            };
            DesktopPreferences.Attach(view, port, Path.GetDirectoryName(appDir), delegate(string savedLanguage)
            {
                language = savedLanguage;
                if (!window.IsDisposed) window.Text = WindowTitle();
            });
            view.NavigationCompleted += delegate(object sender, CoreWebView2NavigationCompletedEventArgs args)
            {
                Log(args.IsSuccess ? "webview ready" : "webview load failed: " + args.WebErrorStatus);
            };
            view.Navigate(address);
        }
        catch (Exception failure)
        {
            if (browser.IsDisposed) return;
            Log(failure.ToString());
            var reason = LocalText("内嵌界面不可用：", "The embedded interface is unavailable: ",
                "組み込み画面を利用できません：", "Встроенный интерфейс недоступен: ", "Die eingebettete Oberfläche ist nicht verfügbar: ");
            var fallback = LocalText("将改用系统浏览器打开。", "Opening in the default browser.",
                "既定のブラウザーで開きます。", "Приложение откроется в браузере по умолчанию.", "Die Anwendung wird im Standardbrowser geöffnet.");
            MessageBox.Show(window, reason + failure.Message + "\r\n\r\n" + fallback,
                AppName(), MessageBoxButtons.OK, MessageBoxIcon.Warning);
            OpenBrowser(address + "?locale=" + language);
        }
    }

    static void OpenBrowser(string address)
    {
        try { Process.Start(new ProcessStartInfo(address) { UseShellExecute = true }); }
        catch (Exception failure) { Log("browser: " + failure.Message); }
    }

    static void StopServer()
    {
        if (service == null) return;
        try
        {
            if (service.HasExited) return;
            var stop = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "taskkill.exe"),
                "/PID " + service.Id + " /T /F") { UseShellExecute = false, CreateNoWindow = true };
            using (var cleanup = Process.Start(stop)) cleanup.WaitForExit(2000);
        }
        catch (Exception failure) { Log("cleanup: " + failure.Message); }
        finally { service.Dispose(); }
    }
}
