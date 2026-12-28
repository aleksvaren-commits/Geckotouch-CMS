using System.Diagnostics;
using System.Drawing;
using System.Net.Sockets;
using System.Text.Json;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace GeckotouchDesktop;

internal static class Program
{
    private const string MutexName = "Local\\GeckotouchCMS.Desktop.Singleton";
    private const string SignalName = "Local\\GeckotouchCMS.Desktop.Show";

    [STAThread]
    private static void Main(string[] args)
    {
        using var mutex = new Mutex(true, MutexName, out bool first);
        using var showSignal = new EventWaitHandle(false, EventResetMode.AutoReset, SignalName);
        if (!first)
        {
            try { showSignal.Set(); } catch { }
            return;
        }

        ApplicationConfiguration.Initialize();
        bool forceTray = args.Any(a => a.Equals("--tray", StringComparison.OrdinalIgnoreCase));
        bool openAtStart = !forceTray || args.Any(a => a.Equals("open", StringComparison.OrdinalIgnoreCase) || a.Equals("--open", StringComparison.OrdinalIgnoreCase));
        using var form = new MainForm(openAtStart, showSignal);
        Application.Run(form);
    }
}

internal sealed class MainForm : Form
{
    private readonly string appDir = AppContext.BaseDirectory;
    private readonly string dataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "Geckotouch");
    private readonly WebView2 browser = new() { Dock = DockStyle.Fill };
    private readonly NotifyIcon tray = new();
    private readonly System.Windows.Forms.Timer signalTimer = new() { Interval = 350 };
    private readonly System.Windows.Forms.Timer serverWatchdog = new() { Interval = 30000 };
    private readonly EventWaitHandle showSignal;
    private readonly bool openAtStart;
    private Process? ownedServer;
    private bool allowExit;
    private bool browserReady;
    private int port = 3000;

    public MainForm(bool showOnStart, EventWaitHandle signal)
    {
        openAtStart = showOnStart;
        showSignal = signal;
        Text = "Geckotouch CMS";
        StartPosition = FormStartPosition.CenterScreen;
        MinimumSize = new Size(900, 620);
        Size = new Size(1440, 920);
        Icon = LoadAppIcon();
        ShowInTaskbar = showOnStart;
        Controls.Add(browser);
        BuildTray();
        LoadPort();
        StartServerIfNeeded();

        signalTimer.Tick += (_, _) => { if (showSignal.WaitOne(0)) ShowWindow(); };
        signalTimer.Start();
        serverWatchdog.Tick += (_, _) => { if (!allowExit && !ServerIsReady()) StartServerIfNeeded(); };
        serverWatchdog.Start();
        Shown += async (_, _) =>
        {
            if (!openAtStart) Hide();
            await InitializeBrowserAsync();
        };
        FormClosing += (_, e) =>
        {
            if (!allowExit)
            {
                e.Cancel = true;
                HideToTray();
            }
        };
        FormClosed += (_, _) => Cleanup();
    }

    private Icon LoadAppIcon()
    {
        string path = Path.Combine(appDir, "icon.ico");
        try { if (File.Exists(path)) return new Icon(path); } catch { }
        return SystemIcons.Application;
    }

    private void BuildTray()
    {
        tray.Icon = LoadAppIcon();
        tray.Text = "Geckotouch CMS";
        tray.Visible = true;
        tray.DoubleClick += (_, _) => ShowWindow();

        var menu = new ContextMenuStrip();
        var open = new ToolStripMenuItem("Открыть Geckotouch CMS") { Font = new Font(SystemFonts.MenuFont, FontStyle.Bold) };
        open.Click += (_, _) => ShowWindow();
        menu.Items.Add(open);
        menu.Items.Add("Скопировать адрес плеера для панелей", null, (_, _) => CopyPlayerUrl());
        menu.Items.Add("Журнал сервера", null, (_, _) => OpenLog());
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Перезапустить сервер", null, async (_, _) => await RestartServerAsync());
        menu.Items.Add("Сбросить пароль администратора…", null, (_, _) => ResetAdminPassword());
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Выход (остановить сервер)", null, (_, _) => ExitApplication());
        tray.ContextMenuStrip = menu;
    }

    private void LoadPort()
    {
        try
        {
            string file = Path.Combine(dataDir, "config.json");
            if (File.Exists(file))
            {
                using var doc = JsonDocument.Parse(File.ReadAllText(file));
                if (doc.RootElement.TryGetProperty("port", out var p) && p.TryGetInt32(out int value) && value is > 0 and < 65536) port = value;
            }
        }
        catch { }
    }

    private bool ServerIsReady()
    {
        try
        {
            using var client = new TcpClient();
            var task = client.ConnectAsync("127.0.0.1", port);
            return task.Wait(450) && client.Connected;
        }
        catch { return false; }
    }

    private void StartServerIfNeeded()
    {
        if (ServerIsReady()) return;
        string server = Path.Combine(appDir, "GeckotouchCMS.exe");
        if (!File.Exists(server))
        {
            MessageBox.Show("Не найден сервер GeckotouchCMS.exe в папке программы.", "Geckotouch CMS", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return;
        }
        try
        {
            ownedServer = Process.Start(new ProcessStartInfo(server)
            {
                WorkingDirectory = appDir,
                UseShellExecute = false,
                CreateNoWindow = true,
                WindowStyle = ProcessWindowStyle.Hidden
            });
        }
        catch (Exception ex)
        {
            MessageBox.Show("Не удалось запустить сервер CMS:\n" + ex.Message, "Geckotouch CMS", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    private async Task<bool> WaitForServerAsync(int seconds = 15)
    {
        for (int i = 0; i < seconds * 4; i++)
        {
            if (ServerIsReady()) return true;
            await Task.Delay(250);
        }
        return ServerIsReady();
    }

    private async Task InitializeBrowserAsync()
    {
        try
        {
            if (!await WaitForServerAsync())
            {
                tray.ShowBalloonTip(4500, "Geckotouch CMS", "Сервер не запустился. Проверьте журнал в меню значка.", ToolTipIcon.Error);
                return;
            }
            string profile = Path.Combine(dataDir, "webview-profile");
            Directory.CreateDirectory(profile);
            var environment = await CoreWebView2Environment.CreateAsync(null, profile);
            await browser.EnsureCoreWebView2Async(environment);
            browser.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
            browser.CoreWebView2.Settings.IsZoomControlEnabled = false;
            browser.ZoomFactor = 1.0;
            browser.CoreWebView2.Settings.IsStatusBarEnabled = false;
            browser.CoreWebView2.Settings.AreDevToolsEnabled = true;
            browser.CoreWebView2.Navigate($"http://127.0.0.1:{port}/");
            browserReady = true;
            tray.ShowBalloonTip(2500, "Geckotouch CMS", "Сервер запущен. Закрытие окна сворачивает программу в трей.", ToolTipIcon.Info);
        }
        catch (Exception ex)
        {
            var answer = MessageBox.Show("Не удалось открыть встроенное окно Geckotouch CMS.\n\n" +
                "Для работы требуется Microsoft Edge WebView2 Runtime. Открыть страницу его установки?\n\n" + ex.Message,
                "Geckotouch CMS", MessageBoxButtons.YesNo, MessageBoxIcon.Error);
            if (answer == DialogResult.Yes)
                Process.Start(new ProcessStartInfo("https://developer.microsoft.com/microsoft-edge/webview2/") { UseShellExecute = true });
        }
    }

    private void ShowWindow()
    {
        if (IsDisposed) return;
        if (!ServerIsReady()) StartServerIfNeeded();
        if (InvokeRequired) { BeginInvoke(ShowWindow); return; }
        ShowInTaskbar = true;
        Show();
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Activate();
        BringToFront();
    }

    private void HideToTray()
    {
        Hide();
        ShowInTaskbar = false;
        tray.ShowBalloonTip(1500, "Geckotouch CMS", "Программа продолжает работать в системном трее.", ToolTipIcon.Info);
    }

    private void CopyPlayerUrl()
    {
        try
        {
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(3) };
            var json = http.GetStringAsync($"http://127.0.0.1:{port}/api/local/info").GetAwaiter().GetResult();
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.TryGetProperty("urls", out var urls) && urls.GetArrayLength() > 0)
            {
                string? url = urls[0].GetProperty("url").GetString();
                if (!string.IsNullOrWhiteSpace(url)) { Clipboard.SetText(url); tray.ShowBalloonTip(2500, "Geckotouch CMS", "Адрес плеера скопирован: " + url, ToolTipIcon.Info); return; }
            }
            tray.ShowBalloonTip(2500, "Geckotouch CMS", "Адрес плеера пока недоступен.", ToolTipIcon.Warning);
        }
        catch { tray.ShowBalloonTip(2500, "Geckotouch CMS", "Не удалось получить адрес. Сервер запущен?", ToolTipIcon.Warning); }
    }

    private void OpenLog()
    {
        string log = Path.Combine(dataDir, "server.log");
        if (!File.Exists(log)) File.WriteAllText(log, "Журнал пока пуст.");
        Process.Start(new ProcessStartInfo("notepad.exe", $"\"{log}\"") { UseShellExecute = true });
    }

    private async Task RestartServerAsync()
    {
        StopServerProcesses();
        ownedServer = null;
        await Task.Delay(700);
        StartServerIfNeeded();
        if (await WaitForServerAsync())
        {
            tray.ShowBalloonTip(2500, "Geckotouch CMS", "Сервер перезапущен.", ToolTipIcon.Info);
            if (browserReady) browser.CoreWebView2?.Reload();
        }
        else tray.ShowBalloonTip(3500, "Geckotouch CMS", "Сервер не запустился. Проверьте журнал.", ToolTipIcon.Error);
    }

    private void ResetAdminPassword()
    {
        if (MessageBox.Show("Сбросить пароль администратора? Будет создан новый временный пароль, все текущие входы в CMS будут закрыты.",
            "Geckotouch CMS", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return;
        try
        {
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(5) };
            var response = http.PostAsync($"http://127.0.0.1:{port}/api/local/reset-admin", new StringContent("{}", System.Text.Encoding.UTF8, "application/json")).GetAwaiter().GetResult();
            response.EnsureSuccessStatusCode();
            using var doc = JsonDocument.Parse(response.Content.ReadAsStringAsync().GetAwaiter().GetResult());
            string name = doc.RootElement.GetProperty("name").GetString() ?? "admin";
            string password = doc.RootElement.GetProperty("password").GetString() ?? "";
            MessageBox.Show($"Логин: {name}\nНовый пароль: {password}\n\nЗапишите пароль и смените его в CMS.", "Geckotouch CMS");
        }
        catch (Exception ex) { MessageBox.Show("Не удалось сбросить пароль: " + ex.Message, "Geckotouch CMS"); }
    }

    private void StopServerProcesses()
    {
        foreach (var process in Process.GetProcessesByName("GeckotouchCMS"))
        {
            try { process.Kill(true); process.WaitForExit(3000); } catch { }
            finally { process.Dispose(); }
        }
    }

    private void ExitApplication()
    {
        if (allowExit) return;
        allowExit = true;
        signalTimer.Stop();
        serverWatchdog.Stop();
        tray.Visible = false;
        tray.Dispose();
        StopServerProcesses();
        if (!IsDisposed) Close();
        Application.Exit();
    }

    private void Cleanup()
    {
        signalTimer.Stop();
        serverWatchdog.Stop();
        tray.Visible = false;
        tray.Dispose();
        if (!allowExit) StopServerProcesses();
    }
}
