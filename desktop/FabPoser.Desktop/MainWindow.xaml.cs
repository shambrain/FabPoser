using System.IO;
using System.Text;
using System.Text.Json;
using System.Windows;
using Microsoft.Web.WebView2.Core;

namespace FabPoser.Desktop;

/// <summary>
/// Thin Windows desktop host for the FabPoser web editor.
/// Owns native window chrome, a scoped local-file virtual host, native Save
/// dialogs with atomic file replacement for project/PNG writes, and a startup
/// diagnostic log. It exposes no shell execution and only loads local content.
/// </summary>
public partial class MainWindow : Window
{
    private const string LocalHostName = "fabposer.local";
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    private readonly string? _logPath;
    private readonly string? _screenshotPath;
    private readonly bool _exitAfterScreenshot;
    private readonly string? _smokeSavePath;
    private readonly string? _remoteDebuggingPort;
    private string? _webRoot;
    private bool _allowNavigationToDevUrl;
    private string? _devUrl;

    public MainWindow()
    {
        InitializeComponent();
        var args = Environment.GetCommandLineArgs();
        _logPath = GetArg(args, "--log=");
        _screenshotPath = GetArg(args, "--screenshot=");
        _exitAfterScreenshot = args.Any(a => string.Equals(a, "--exit-after-screenshot", StringComparison.OrdinalIgnoreCase));
        _smokeSavePath = GetArg(args, "--smoke-save-path=");
        var remotePort = GetArg(args, "--remote-debugging-port=");
        _remoteDebuggingPort = int.TryParse(remotePort, out var parsedPort) && parsedPort >= 1024 && parsedPort <= 65535
            ? parsedPort.ToString()
            : null;
        _webRoot = GetArg(args, "--web-root=");
        _devUrl = GetArg(args, "--url=");
        _allowNavigationToDevUrl = !string.IsNullOrWhiteSpace(_devUrl);
        Log($"window-created baseDir={AppContext.BaseDirectory}");
        Loaded += OnLoaded;
    }

    private static string? GetArg(string[] args, string prefix)
    {
        foreach (var a in args)
        {
            if (a.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                return a[prefix.Length..].Trim('"');
        }
        return null;
    }

    private void Log(string message)
    {
        if (string.IsNullOrWhiteSpace(_logPath)) return;
        try
        {
            File.AppendAllText(_logPath, $"{DateTime.UtcNow:O} {message}{Environment.NewLine}");
        }
        catch
        {
            // diagnostics must never crash the app
        }
    }

    private string? ResolveWebRoot()
    {
        if (!string.IsNullOrWhiteSpace(_webRoot) && File.Exists(Path.Combine(_webRoot, "index.html")))
            return Path.GetFullPath(_webRoot);
        var candidates = new List<string>();
        var baseDir = AppContext.BaseDirectory;
        candidates.Add(Path.Combine(baseDir, "web"));
        var dir = new DirectoryInfo(baseDir);
        for (var i = 0; i < 8 && dir != null; i++, dir = dir.Parent)
        {
            candidates.Add(Path.Combine(dir.FullName, "dist"));
            candidates.Add(Path.Combine(dir.FullName, "web"));
        }
        foreach (var c in candidates)
        {
            if (File.Exists(Path.Combine(c, "index.html"))) return c;
        }
        return null;
    }

    private void ShowError(string title, string detail)
    {
        StatusOverlay.Visibility = Visibility.Visible;
        WebView.Visibility = Visibility.Collapsed;
        StatusTitle.Text = title;
        StatusDetail.Text = detail;
        Log($"error title={title} detail={detail}");
    }

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        Loaded -= OnLoaded;
        try
        {
            // Fit the default window inside smaller / high-DPI displays.
            Width = Math.Min(Width, SystemParameters.WorkArea.Width);
            Height = Math.Min(Height, SystemParameters.WorkArea.Height);
            Left = SystemParameters.WorkArea.Left + (SystemParameters.WorkArea.Width - Width) / 2;
            Top = SystemParameters.WorkArea.Top + (SystemParameters.WorkArea.Height - Height) / 2;
            Log($"window=${Width}x${Height} workarea={SystemParameters.WorkArea.Width}x{SystemParameters.WorkArea.Height}");
            var userData = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "FabPoser", "WebView2");
            Directory.CreateDirectory(userData);
            // Explicit diagnostics flag (used by automated desktop validation); the
            // WebView2 runtime does not reliably inherit additional browser args from
            // the environment on this machine. Binds loopback only like Chromium CDP.
            var options = string.IsNullOrWhiteSpace(_remoteDebuggingPort)
                ? null
                : new CoreWebView2EnvironmentOptions(
                    $"--remote-debugging-port={_remoteDebuggingPort} --remote-allow-origins=*");
            if (options != null) Log($"remote-debugging-port={_remoteDebuggingPort}");
            var env = await CoreWebView2Environment.CreateAsync(null, userData, options);
            var runtimeVersion = CoreWebView2Environment.GetAvailableBrowserVersionString();
            Log($"webview2-runtime={runtimeVersion}");
            await WebView.EnsureCoreWebView2Async(env);

            var core = WebView.CoreWebView2;
            core.Settings.IsWebMessageEnabled = true;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            // The picture zooms, never the application interface: disable WebView2
            // Ctrl+wheel / Ctrl++/- page zoom and pinch page scaling. The web app
            // handles Ctrl+wheel / Ctrl+0 +/- itself inside the active viewport.
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.IsPinchZoomEnabled = false;
            core.Settings.AreDevToolsEnabled = string.Equals(Environment.GetEnvironmentVariable("FABPOSER_DEVTOOLS"), "1", StringComparison.Ordinal);
            core.WebMessageReceived += OnWebMessageReceived;
            core.NavigationStarting += OnNavigationStarting;
            core.NewWindowRequested += (_, args) => { args.Handled = true; };

            WebView.NavigationCompleted += async (_, args) =>
            {
                if (args.IsSuccess)
                {
                    WebView.Visibility = Visibility.Visible;
                    StatusOverlay.Visibility = Visibility.Collapsed;
                    Log("navigation-completed-success");
                    if (!string.IsNullOrWhiteSpace(_screenshotPath))
                    {
                        try
                        {
                            await Task.Delay(2500);
                            var full = Path.GetFullPath(_screenshotPath);
                            Directory.CreateDirectory(Path.GetDirectoryName(full)!);
                            await using (var fs = File.Create(full))
                            {
                                await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, fs);
                            }
                            var probe = await core.ExecuteScriptAsync(
                                "JSON.stringify({title: document.title, ready: !!document.querySelector('[data-testid=app]'), hostBridge: !!(window.chrome && window.chrome.webview), dropzone: !!document.querySelector('[data-testid=empty-dropzone]')})");
                            Log($"screenshot-saved path={full} dom={probe}");
                        }
                        catch (Exception ex)
                        {
                            Log($"screenshot-error={ex.Message}");
                        }
                    }
                    if (!string.IsNullOrWhiteSpace(_smokeSavePath))
                    {
                        try
                        {
                            // Automated bridge smoke test: send a tiny PNG save request
                            // through the same web message path the editor uses. The host
                            // writes it to the supplied path instead of opening a dialog.
                            await Task.Delay(300);
                            await core.ExecuteScriptAsync(
                                "window.chrome.webview.postMessage({id:'host-smoke',command:'saveFile',suggestedName:'host-smoke.png',mime:'image/png',base64:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lk3Q6wAAAABJRU5ErkJggg=='});");
                            await Task.Delay(800);
                        }
                        catch (Exception ex)
                        {
                            Log($"smoke-save-error={ex.Message}");
                        }
                    }
                    if (_exitAfterScreenshot)
                    {
                        await Task.Delay(400);
                        Close();
                    }
                }
                else
                {
                    ShowError("Could not load the editor", $"Navigation failed: {args.WebErrorStatus}");
                }
            };

            if (_allowNavigationToDevUrl && !string.IsNullOrWhiteSpace(_devUrl))
            {
                Log($"navigate dev url={_devUrl}");
                core.Navigate(_devUrl);
            }
            else
            {
                _webRoot = ResolveWebRoot();
                if (_webRoot == null)
                {
                    ShowError("FabPoser web build not found",
                        "Build the frontend with `npm run build` (dist/) or pass --web-root=<dir> to the desktop host.");
                    return;
                }
                core.SetVirtualHostNameToFolderMapping(LocalHostName, _webRoot, CoreWebView2HostResourceAccessKind.DenyCors);
                var url = $"https://{LocalHostName}/index.html";
                Log($"web-root={_webRoot} navigate={url}");
                core.Navigate(url);
            }

        }
        catch (WebView2RuntimeNotFoundException)
        {
            ShowError("Microsoft Edge WebView2 Runtime is required",
                "Install the Evergreen WebView2 Runtime, then reopen FabPoser. The web editor can also run in a browser.");
        }
        catch (Exception ex)
        {
            ShowError("Desktop host failed to start", ex.Message);
        }
    }

    private void OnNavigationStarting(object? sender, CoreWebView2NavigationStartingEventArgs e)
    {
        var uri = e.Uri;
        var isLocal = uri.StartsWith($"https://{LocalHostName}/", StringComparison.OrdinalIgnoreCase);
        var isDev = _allowNavigationToDevUrl && _devUrl != null && uri.StartsWith(_devUrl.TrimEnd('/'), StringComparison.OrdinalIgnoreCase);
        if (!isLocal && !isDev)
        {
            e.Cancel = true;
            Log($"blocked-navigation={uri}");
        }
    }

    private sealed class SaveRequest
    {
        public string? Id { get; set; }
        public string? Command { get; set; }
        public string? SuggestedName { get; set; }
        public string? Mime { get; set; }
        public string? Base64 { get; set; }
    }

    private sealed class HostResponse
    {
        public string? Id { get; set; }
        public bool Ok { get; set; }
        public bool Cancelled { get; set; }
        public string? Path { get; set; }
        public string? Error { get; set; }
    }

    private void Reply(HostResponse response)
    {
        var json = JsonSerializer.Serialize(response, JsonOptions);
        WebView.CoreWebView2.PostWebMessageAsJson(json);
    }

    private void OnWebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        SaveRequest? request;
        try
        {
            request = JsonSerializer.Deserialize<SaveRequest>(e.WebMessageAsJson, JsonOptions);
        }
        catch (Exception ex)
        {
            Log($"bad-message={ex.Message}");
            return;
        }
        if (request == null || string.IsNullOrWhiteSpace(request.Id)) return;
        if (!string.Equals(request.Command, "saveFile", StringComparison.Ordinal))
        {
            Reply(new HostResponse { Id = request.Id, Ok = false, Error = "Unsupported host command." });
            return;
        }
        try
        {
            // Bounded payload (project files with embedded PNG + depth can reach tens of MB).
            const int maxBytes = 256 * 1024 * 1024;
            if (string.IsNullOrEmpty(request.Base64)) throw new InvalidOperationException("Empty payload.");
            var bytes = Convert.FromBase64String(request.Base64);
            if (bytes.Length == 0 || bytes.Length > maxBytes) throw new InvalidOperationException("Payload size is out of bounds.");

            var suggested = SanitizeFileName(request.SuggestedName);
            string path;
            if (!string.IsNullOrWhiteSpace(_smokeSavePath))
            {
                path = Path.GetFullPath(_smokeSavePath);
            }
            else
            {
                var isProjectSave = (request.Mime ?? string.Empty).Contains("json", StringComparison.OrdinalIgnoreCase) || suggested.EndsWith(".fposer", StringComparison.OrdinalIgnoreCase) || suggested.EndsWith(".fabposer", StringComparison.OrdinalIgnoreCase);
                var dialog = new Microsoft.Win32.SaveFileDialog
                {
                    Title = "Save from FabPoser",
                    FileName = suggested,
                    DefaultExt = isProjectSave ? ".fposer" : string.Empty,
                    AddExtension = true,
                    OverwritePrompt = true,
                    Filter = BuildFilter(request.Mime, suggested),
                };
                var shown = dialog.ShowDialog(this);
                if (shown != true)
                {
                    Reply(new HostResponse { Id = request.Id, Ok = false, Cancelled = true });
                    Log("save-cancelled");
                    return;
                }
                path = Path.GetFullPath(dialog.FileName);
            }
            var dir = Path.GetDirectoryName(path) ?? throw new InvalidOperationException("Invalid destination folder.");
            if (!Directory.Exists(dir)) throw new IOException("Destination folder does not exist.");
            // Atomic write: write a sibling temp file, flush to disk, then replace.
            var tmp = Path.Combine(dir, $".{Path.GetFileName(path)}.{Guid.NewGuid():N}.tmp");
            try
            {
                using (var fs = new FileStream(tmp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                {
                    fs.Write(bytes, 0, bytes.Length);
                    fs.Flush(true);
                }
                File.Move(tmp, path, overwrite: true);
            }
            finally
            {
                if (File.Exists(tmp))
                {
                    try { File.Delete(tmp); } catch { /* best effort */ }
                }
            }
            Reply(new HostResponse { Id = request.Id, Ok = true, Path = path });
            Log($"save-ok bytes={bytes.Length} path={path}");
        }
        catch (Exception ex)
        {
            Reply(new HostResponse { Id = request.Id, Ok = false, Error = ex.Message });
            Log($"save-error={ex.Message}");
        }
    }

    private static string SanitizeFileName(string? suggested)
    {
        var name = Path.GetFileName(string.IsNullOrWhiteSpace(suggested) ? "fabposer-export" : suggested);
        var invalid = Path.GetInvalidFileNameChars();
        var sb = new StringBuilder(name.Length);
        foreach (var ch in name)
            sb.Append(Array.IndexOf(invalid, ch) >= 0 ? '_' : ch);
        var clean = sb.ToString().Trim();
        if (clean.Length == 0 || clean == "." || clean == "..") clean = "fabposer-export";
        return clean.Length > 120 ? clean[..120] : clean;
    }

    private static string BuildFilter(string? mime, string suggested)
    {
        if ((mime ?? string.Empty).Contains("json", StringComparison.OrdinalIgnoreCase) || suggested.EndsWith(".fposer", StringComparison.OrdinalIgnoreCase) || suggested.EndsWith(".fabposer", StringComparison.OrdinalIgnoreCase))
            return "Fposer project (*.fposer)|*.fposer|Legacy FabPoser project (*.fabposer)|*.fabposer|JSON file (*.json)|*.json|All files (*.*)|*.*";
        return "PNG image (*.png)|*.png|All files (*.*)|*.*";
    }
}
