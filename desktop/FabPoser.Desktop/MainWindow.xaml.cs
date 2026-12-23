using System.ComponentModel;
using System.Diagnostics;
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
    private const string NativeHostName = "fabposer-native.local";
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    private readonly string? _logPath;
    private readonly string? _screenshotPath;
    private readonly bool _exitAfterScreenshot;
    private readonly string? _smokeSavePath;
    private readonly string? _smokeProjectSavePath;
    private readonly string? _remoteDebuggingPort;
    private readonly string? _tlsTestRootPath;
    private readonly string? _explicitModelsDir;
    private readonly string? _launchProjectPath;
    private readonly string _dataRoot;
    private readonly bool _packaged;
    private string? _webRoot;
    private string? _modelsRoot;
    private HostEnvironmentInfo? _hostInfo;
    private ModelCacheManager? _modelCache;
    private ProjectRecoveryStore? _recoveryStore;
    private bool _documentDirty;
    private bool _allowClose;
    private string _webView2Version = string.Empty;
    private readonly Dictionary<string, CancellationTokenSource> _modelDownloads = new(StringComparer.Ordinal);
    private readonly object _modelDownloadsLock = new();
    private const int MaxActiveModelDownloads = 4;
    private readonly Dictionary<string, PendingNativeTls> _pendingTls = new(StringComparer.Ordinal);
    private readonly object _pendingTlsLock = new();
    private const int MaxPendingTlsRequests = 32;
    private const long MaxPendingTlsMemoryBytes = 320L * 1024 * 1024;
    private const int MaxTlsBodyChunkBase64Chars = ((512 * 1024 + 2) / 3) * 4;
    private readonly NativeTlsMemoryBudget _tlsMemoryBudget = new(MaxPendingTlsMemoryBytes);
    private System.Windows.Threading.DispatcherTimer? _pendingTlsTimer;
    private System.Windows.Threading.DispatcherTimer? _projectUploadTimer;
    private bool _allowNavigationToDevUrl;
    private string? _devUrl;
    private readonly bool _testDiagnostics;
    private Uri? _devOrigin;

    public MainWindow()
    {
        InitializeComponent();
        var args = Environment.GetCommandLineArgs();
        _packaged = args.Any(a => string.Equals(a, "--packaged", StringComparison.OrdinalIgnoreCase));
        _testDiagnostics = args.Any(a => string.Equals(a, "--test-diagnostics", StringComparison.OrdinalIgnoreCase));
        _logPath = GetArg(args, "--log=");
        _screenshotPath = GetArg(args, "--screenshot=");
        _exitAfterScreenshot = args.Any(a => string.Equals(a, "--exit-after-screenshot", StringComparison.OrdinalIgnoreCase));
        _smokeSavePath = GetArg(args, "--smoke-save-path=");
        _smokeProjectSavePath = GetArg(args, "--smoke-project-save-path=");
        var remotePort = GetArg(args, "--remote-debugging-port=");
        _remoteDebuggingPort = (!_packaged || _testDiagnostics) &&
            int.TryParse(remotePort, out var parsedPort) && parsedPort >= 1024 && parsedPort <= 65535
            ? parsedPort.ToString()
            : null;
        _webRoot = GetArg(args, "--web-root=");
        _tlsTestRootPath = GetArg(args, "--tls-test-root=");
        var rawDevUrl = GetArg(args, "--url=");
        if (!string.IsNullOrWhiteSpace(rawDevUrl) && (!_packaged || _testDiagnostics) &&
            Uri.TryCreate(rawDevUrl, UriKind.Absolute, out var parsedDev) && parsedDev.IsLoopback &&
            (parsedDev.Scheme == Uri.UriSchemeHttp || parsedDev.Scheme == Uri.UriSchemeHttps))
        {
            _devUrl = parsedDev.GetLeftPart(UriPartial.Authority);
            _devOrigin = new Uri(_devUrl);
        }
        else if (!string.IsNullOrWhiteSpace(rawDevUrl))
        {
            Log($"rejected-dev-url={rawDevUrl}");
        }
        _allowNavigationToDevUrl = _devOrigin is not null;
        _explicitModelsDir = GetArg(args, "--models-dir=");
        _launchProjectPath = GetArg(args, "--project-file=");
        _dataRoot = HostEnvironmentInfo.ResolveDataRoot(GetArg(args, "--data-root="));
        Log($"window-created baseDir={AppContext.BaseDirectory}");
        Loaded += OnLoaded;
        Closing += OnWindowClosing;
        Closed += (_, _) =>
        {
            _pendingTlsTimer?.Stop();
            _projectUploadTimer?.Stop();
            CleanupProjectUploads();
            CleanupPendingTls();
            CleanupModelDownloads();
        };
    }

    private bool IsAllowedOriginUri(string? candidate)
    {
        if (string.IsNullOrWhiteSpace(candidate)) return false;
        if (!Uri.TryCreate(candidate, UriKind.Absolute, out var uri)) return false;
        if (!string.IsNullOrEmpty(uri.UserInfo)) return false;
        if (string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase) &&
            string.Equals(uri.Host, LocalHostName, StringComparison.OrdinalIgnoreCase) &&
            uri.Port == 443)
            return true;
        if (_devOrigin is not null &&
            string.Equals(uri.Scheme, _devOrigin.Scheme, StringComparison.OrdinalIgnoreCase) &&
            string.Equals(uri.Host, _devOrigin.Host, StringComparison.OrdinalIgnoreCase) &&
            uri.Port == _devOrigin.Port)
            return true;
        return false;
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
            _recoveryStore = new ProjectRecoveryStore(_dataRoot);
            var userData = Path.Combine(_dataRoot, "WebView2");
            Directory.CreateDirectory(userData);
            WindowsAcl.EnsurePrivateDirectory(userData);
            // Explicit diagnostics flag (used by automated desktop validation); the
            // WebView2 runtime does not reliably inherit additional browser args from
            // the environment on this machine. Binds loopback only like Chromium CDP.
            var options = string.IsNullOrWhiteSpace(_remoteDebuggingPort)
                ? null
                : new CoreWebView2EnvironmentOptions(
                    $"--remote-debugging-port={_remoteDebuggingPort} --remote-allow-origins=http://127.0.0.1:{_remoteDebuggingPort},http://localhost:{_remoteDebuggingPort}");
            if (options != null) Log($"remote-debugging-port={_remoteDebuggingPort}");
            var env = await CoreWebView2Environment.CreateAsync(null, userData, options);
            var runtimeVersion = CoreWebView2Environment.GetAvailableBrowserVersionString();
            _webView2Version = runtimeVersion;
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
            core.FrameNavigationStarting += (_, args) =>
            {
                if (!string.Equals(args.Uri, "about:blank", StringComparison.OrdinalIgnoreCase) && !IsAllowedOriginUri(args.Uri))
                {
                    args.Cancel = true;
                    Log($"blocked-frame-navigation={args.Uri}");
                }
            };
            core.NewWindowRequested += (_, args) => { args.Handled = true; };
            core.WindowCloseRequested += (_, _) => Close();
            _pendingTlsTimer = new System.Windows.Threading.DispatcherTimer { Interval = TimeSpan.FromSeconds(5) };
            _pendingTlsTimer.Tick += (_, _) => ReapExpiredPendingTls();
            _pendingTlsTimer.Start();
            _projectUploadTimer = new System.Windows.Threading.DispatcherTimer { Interval = TimeSpan.FromSeconds(30) };
            _projectUploadTimer.Tick += (_, _) => ReapStaleProjectUploads();
            _projectUploadTimer.Start();
            // Bounded streaming local save endpoint. JS POSTs the binary project
            // container here; WebView2 hands the request body to native code as a
            // stream, avoiding base64/giant JSON messages. The host writes a temp
            // file and atomically replaces the destination after a full flush.
            core.AddWebResourceRequestedFilter($"https://{NativeHostName}/__fabposer/save*", CoreWebView2WebResourceContext.All);
            core.AddWebResourceRequestedFilter($"https://{NativeHostName}/__fabposer/launch-project", CoreWebView2WebResourceContext.All);
            core.AddWebResourceRequestedFilter($"https://{NativeHostName}/__fabposer/recovery", CoreWebView2WebResourceContext.All);
            core.WebResourceRequested += OnWebResourceRequested;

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
                _modelsRoot = HostEnvironmentInfo.ResolveModelsRoot(_webRoot, _dataRoot, _explicitModelsDir, _packaged);
                Directory.CreateDirectory(_modelsRoot);
                _modelCache = new ModelCacheManager(_modelsRoot);
                try { _modelCache.CleanupStalePartials(TimeSpan.FromDays(7)); } catch { /* best effort cleanup */ }
                _hostInfo = HostEnvironmentInfo.Collect(_webRoot, _dataRoot, _modelsRoot, _webView2Version, _packaged, launchProjectPath: _launchProjectPath);
                Log($"data-root={_dataRoot} models-root={_modelsRoot} packaged={_packaged}");
                core.SetVirtualHostNameToFolderMapping(LocalHostName, _webRoot, CoreWebView2HostResourceAccessKind.DenyCors);
                core.SetVirtualHostNameToFolderMapping(HostEnvironmentInfo.ModelsHostName, _modelsRoot, CoreWebView2HostResourceAccessKind.Allow);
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

    private void OnWindowClosing(object? sender, CancelEventArgs e)
    {
        if (_allowClose) return;
        if (WebView.CoreWebView2 is null) return;
        // Always defer to the renderer's authoritative dirty state. Relying on
        // the asynchronous setDocumentDirty IPC could let a just-edited project
        // close before the host learned it was dirty.
        Log($"window-close-requested dirty-hint={_documentDirty}");
        e.Cancel = true;
        try
        {
            _ = Dispatcher.BeginInvoke(new Action(() =>
            {
                try
                {
                    _ = WebView.CoreWebView2.ExecuteScriptAsync("window.dispatchEvent(new CustomEvent('fabposer-close-request'))");
                }
                catch (Exception ex)
                {
                    Log($"close-request-dispatch-error={ex.Message}");
                }
            }));
        }
        catch (Exception ex)
        {
            Log($"close-request-error={ex.Message}");
        }
    }

    private void OnNavigationStarting(object? sender, CoreWebView2NavigationStartingEventArgs e)
    {
        // A navigation/reload drops any in-flight page-initiated native TLS requests
        // and abandons any unfinished chunked project upload temp stream.
        CleanupPendingTls();
        CleanupModelDownloads();
        CleanupProjectUploads();
        var uri = e.Uri;
        if (!IsAllowedOriginUri(uri))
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
        public string? Method { get; set; }
        public string? Url { get; set; }
        public Dictionary<string, string>? Headers { get; set; }
        public string? PinSha256 { get; set; }
        public int TimeoutMs { get; set; }
        public int MaxResponseBytes { get; set; }
        public int? BodySize { get; set; }
        public string? ChunkBase64 { get; set; }
        public string? FileName { get; set; }
        public string? Sha256 { get; set; }
        public long? ExpectedBytes { get; set; }
        public string? ModelId { get; set; }
        public string? Revision { get; set; }
        public string? License { get; set; }
        public List<ModelFileSpec>? ModelFiles { get; set; }
        public string? TargetId { get; set; }
        public bool? Dirty { get; set; }
        public bool? Confirm { get; set; }
    }

    private sealed class PendingNativeTls
    {
        public required NativeTlsRequest Request { get; init; }
        public required MemoryStream Body { get; init; }
        public required CancellationTokenSource Cts { get; init; }
        public DateTime CreatedAtUtc { get; init; } = DateTime.UtcNow;
        public int? DeclaredBodySize { get; init; }
        public bool BodyComplete { get; set; }
        public bool Sent { get; set; }
        public long ReservedBytes { get; set; }
    }

    private sealed class PendingProjectUpload
    {
        public required string UploadId { get; init; }
        public required string TempPath { get; init; }
        public required string DestinationPath { get; init; }
        public required long DeclaredSize { get; init; }
        public required FileStream Output { get; init; }
        public bool IsRecovery { get; init; }
        public SemaphoreSlim Gate { get; } = new(1, 1);
        public long Written { get; set; }
        public DateTime LastActivityUtc { get; set; } = DateTime.UtcNow;
        public bool Finished { get; set; }
    }

    private readonly Dictionary<string, PendingProjectUpload> _projectUploads = new(StringComparer.Ordinal);
    private readonly object _projectUploadsLock = new();
    private const int MaxActiveProjectUploads = 4;
    private const long MaxSaveChunkBytes = 64L * 1024 * 1024;

    private sealed class HostResponse
    {
        public string? Id { get; set; }
        public bool Ok { get; set; }
        public bool Cancelled { get; set; }
        public string? Path { get; set; }
        public string? Error { get; set; }
        public string? Code { get; set; }
        public long? Bytes { get; set; }
        public long? ResumedFromBytes { get; set; }
        public HostEnvironmentInfo? Info { get; set; }
        public ModelLibraryInfo? Library { get; set; }
        public ModelVerificationResult? Verification { get; set; }
        public ProjectRecoveryInfo? Recovery { get; set; }
    }

    private void PostJson(object payload)
    {
        var json = JsonSerializer.Serialize(payload, JsonOptions);
        WebView.CoreWebView2.PostWebMessageAsJson(json);
    }

    private void Reply(HostResponse response)
    {
        var json = JsonSerializer.Serialize(response, JsonOptions);
        WebView.CoreWebView2.PostWebMessageAsJson(json);
    }

    private async Task HandleModelCommandAsync(SaveRequest request)
    {
        var id = request.Id!;
        try
        {
            if (_modelCache is null)
            {
                Reply(new HostResponse { Id = id, Ok = false, Code = "host-not-ready", Error = "Desktop model cache is not ready." });
                return;
            }
            if (request.Command == "modelCancel")
            {
                var target = request.TargetId ?? string.Empty;
                CancellationTokenSource? cts;
                lock (_modelDownloadsLock) _modelDownloads.TryGetValue(target, out cts);
                if (cts is null)
                {
                    Reply(new HostResponse { Id = id, Ok = false, Code = "not-found", Error = "Model download was not active." });
                    return;
                }
                cts.Cancel();
                Reply(new HostResponse { Id = id, Ok = true });
                return;
            }
            if (request.Command == "modelLibraryInfo")
            {
                var library = await Task.Run(() => _modelCache!.GetLibraryInfo());
                Reply(new HostResponse { Id = id, Ok = true, Library = library });
                return;
            }
            if (request.Command == "modelVerify")
            {
                var verification = await Task.Run(() => _modelCache!.VerifyModelInstall(request.ModelId ?? string.Empty));
                Log($"model-verified id={verification.ModelId} ok={verification.Ok} files={verification.Files.Count}");
                Reply(new HostResponse { Id = id, Ok = true, Verification = verification });
                return;
            }
            if (request.Command == "modelOpenDirectory")
            {
                var root = _modelCache!.ModelsRoot;
                if (!Directory.Exists(root)) throw new ModelCacheException("not-found", "The model cache directory does not exist.");
                var start = new ProcessStartInfo { FileName = "explorer.exe", UseShellExecute = false };
                start.ArgumentList.Add(root);
                Process.Start(start);
                Reply(new HostResponse { Id = id, Ok = true });
                return;
            }
            if (request.Command == "modelDelete")
            {
                var deleted = await Task.Run(() => _modelCache!.DeleteModel(request.ModelId ?? string.Empty));
                Log($"model-deleted id={deleted.ModelId} files={deleted.RemovedFiles.Count}");
                Reply(new HostResponse { Id = id, Ok = true, Code = deleted.ModelId });
                return;
            }
            if (request.Command == "modelComplete")
            {
                var files = request.ModelFiles ?? new List<ModelFileSpec>();
                var pinnedLicense = ModelCacheManager.ValidatePinnedCompletion(request.ModelId, request.Revision ?? string.Empty, files);
                using var completeCts = new CancellationTokenSource(TimeSpan.FromMinutes(2));
                var record = await Task.Run(() => _modelCache.CompleteModelAsync(
                    request.ModelId ?? string.Empty,
                    request.Revision ?? string.Empty,
                    files,
                    pinnedLicense ?? request.License,
                    completeCts.Token), completeCts.Token);
                Log($"model-installed id={record.ModelId} revision={record.Revision} files={record.Files.Count}");
                Reply(new HostResponse { Id = id, Ok = true, Code = record.ModelId });
                return;
            }
            if (request.Command == "modelDownload")
            {
                if (string.IsNullOrWhiteSpace(request.Url) || string.IsNullOrWhiteSpace(request.FileName) ||
                    string.IsNullOrWhiteSpace(request.Sha256) || request.ExpectedBytes is not > 0)
                {
                    Reply(new HostResponse { Id = id, Ok = false, Code = "invalid-request", Error = "Model download request is incomplete." });
                    return;
                }
                ModelCacheManager.ValidatePinnedDownload(
                    request.ModelId, request.Url, request.FileName, request.ExpectedBytes.Value, request.Sha256);
                var cts = new CancellationTokenSource();
                lock (_modelDownloadsLock)
                {
                    if (_modelDownloads.Count >= MaxActiveModelDownloads)
                    {
                        cts.Dispose();
                        Reply(new HostResponse { Id = id, Ok = false, Code = "busy", Error = "Too many active model downloads." });
                        return;
                    }
                    _modelDownloads[id] = cts;
                }
                var terminal = 0;
                var cancelToken = cts.Token;
                try
                {
                    var lastReport = Environment.TickCount64;
                    var result = await _modelCache.DownloadAsync(
                        request.Url,
                        request.FileName,
                        request.Sha256,
                        request.ExpectedBytes.Value,
                        request.ModelId,
                        progress =>
                        {
                            if (Volatile.Read(ref terminal) != 0 || cancelToken.IsCancellationRequested) return;
                            var now = Environment.TickCount64;
                            if (now - lastReport < 250 && progress.Loaded < progress.Total) return;
                            lastReport = now;
                            // DownloadAsync continuations run on a worker thread; WebView2
                            // posting must happen on the WPF UI dispatcher or progress
                            // messages are silently dropped. Skip queued progress after the
                            // terminal reply/cancel so stale notifications cannot appear.
                            var loaded = progress.Loaded;
                            var total = progress.Total;
                            Dispatcher.BeginInvoke(new Action(() =>
                            {
                                if (Volatile.Read(ref terminal) != 0 || cancelToken.IsCancellationRequested) return;
                                try
                                {
                                    PostJson(new { id, @event = "progress", loaded, total });
                                }
                                catch
                                {
                                    // page may have navigated/closed; cancellation is handled by cleanup
                                }
                            }));
                        },
                        cancelToken);
                    Interlocked.Exchange(ref terminal, 1);
                    Log($"model-downloaded file={result.FileName} bytes={result.Bytes} resumedFrom={result.ResumedFromBytes}");
                    Reply(new HostResponse
                    {
                        Id = id,
                        Ok = true,
                        Path = result.FileName,
                        Bytes = result.Bytes,
                        ResumedFromBytes = result.ResumedFromBytes,
                    });
                }
                finally
                {
                    Interlocked.Exchange(ref terminal, 1);
                    lock (_modelDownloadsLock) _modelDownloads.Remove(id);
                    cts.Dispose();
                }
                return;
            }
            Reply(new HostResponse { Id = id, Ok = false, Error = "Unsupported model command." });
        }
        catch (ModelCacheException ex)
        {
            Log($"model-command-error command={request.Command} code={ex.Code} message={ex.Message}");
            Reply(new HostResponse { Id = id, Ok = false, Code = ex.Code, Error = ex.Message });
        }
        catch (Exception ex)
        {
            Log($"model-command-error command={request.Command} message={ex.Message}");
            Reply(new HostResponse { Id = id, Ok = false, Code = "internal-error", Error = "Desktop model command failed." });
        }
    }

    private void CleanupModelDownloads()
    {
        List<CancellationTokenSource> items;
        lock (_modelDownloadsLock)
        {
            items = _modelDownloads.Values.ToList();
            _modelDownloads.Clear();
        }
        foreach (var cts in items)
        {
            try { cts.Cancel(); } catch { /* ignore */ }
        }
    }

    private async void OnWebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!IsAllowedOriginUri(e.Source))
        {
            Log($"blocked-message-source={e.Source}");
            return;
        }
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
        if (request.Command is "nativeTlsRequest" or "nativeTlsBodyChunk" or "nativeTlsBodyEnd" or "nativeTlsCancel")
        {
            HandleNativeTlsMessage(request);
            return;
        }
        if (request.Command == "getHostInfo")
        {
            if (_hostInfo is null)
                Reply(new HostResponse { Id = request.Id, Ok = false, Code = "host-not-ready", Error = "Desktop host environment is not ready." });
            else
                Reply(new HostResponse { Id = request.Id, Ok = true, Info = _hostInfo });
            return;
        }
        if (request.Command == "getRecoveryInfo")
        {
            try
            {
                if (_recoveryStore is null) throw new InvalidOperationException("Recovery store is not ready.");
                Reply(new HostResponse { Id = request.Id, Ok = true, Recovery = _recoveryStore.GetInfo() });
            }
            catch (Exception ex)
            {
                Reply(new HostResponse { Id = request.Id, Ok = false, Code = "recovery-error", Error = ex.Message });
                Log($"recovery-info-error={ex.Message}");
            }
            return;
        }
        if (request.Command == "clearRecovery")
        {
            try
            {
                if (_recoveryStore is null) throw new InvalidOperationException("Recovery store is not ready.");
                _recoveryStore.Clear();
                Reply(new HostResponse { Id = request.Id, Ok = true });
                Log("recovery-cleared");
            }
            catch (Exception ex)
            {
                Reply(new HostResponse { Id = request.Id, Ok = false, Code = "recovery-error", Error = ex.Message });
                Log($"recovery-clear-error={ex.Message}");
            }
            return;
        }
        if (request.Command == "setDocumentDirty")
        {
            _documentDirty = request.Dirty == true;
            Reply(new HostResponse { Id = request.Id, Ok = true });
            return;
        }
        if (request.Command == "closeDecision")
        {
            if (request.Confirm == true)
            {
                _allowClose = true;
                _ = Dispatcher.BeginInvoke(new Action(Close));
            }
            Reply(new HostResponse { Id = request.Id, Ok = true });
            return;
        }
        if (request.Command is "modelDownload" or "modelComplete" or "modelDelete" or "modelCancel" or "modelLibraryInfo" or "modelVerify" or "modelOpenDirectory")
        {
            await HandleModelCommandAsync(request);
            return;
        }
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
            if (request.Base64.Length > ((maxBytes + 2L) / 3) * 4) throw new InvalidOperationException("Payload size is out of bounds.");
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

    private async void OnWebResourceRequested(object? sender, CoreWebView2WebResourceRequestedEventArgs e)
    {
        Uri? uri;
        try { uri = new Uri(e.Request.Uri); }
        catch { return; }
        if (!string.Equals(uri.Host, NativeHostName, StringComparison.OrdinalIgnoreCase))
            return;
        var originHeader = e.Request.Headers.Contains("Origin") ? e.Request.Headers.GetHeader("Origin") : null;
        if (!IsAllowedOriginUri(originHeader))
        {
            e.Response = WebView.CoreWebView2.Environment.CreateWebResourceResponse(
                null, 403, "Forbidden", "Cache-Control: no-store\r\n");
            Log($"blocked-native-request origin={originHeader}");
            return;
        }
        if (string.Equals(uri.AbsolutePath, "/__fabposer/launch-project", StringComparison.OrdinalIgnoreCase))
        {
            RespondLaunchProject(e);
            return;
        }
        if (string.Equals(uri.AbsolutePath, "/__fabposer/recovery", StringComparison.OrdinalIgnoreCase))
        {
            RespondRecoveryProject(e);
            return;
        }
        if (!uri.AbsolutePath.StartsWith("/__fabposer/save", StringComparison.OrdinalIgnoreCase))
            return;
        Log($"stream-save-request method={e.Request.Method} path={uri.AbsolutePath}");
        var deferral = e.GetDeferral();
        var query = ParseQuery(uri.Query);
        var isRecovery = query.TryGetValue("recovery", out var recoveryFlag) && recoveryFlag == "1";
        string? activeUploadId = null;
        try
        {
            if (string.Equals(e.Request.Method, "OPTIONS", StringComparison.OrdinalIgnoreCase))
            {
                e.Response = WebView.CoreWebView2.Environment.CreateWebResourceResponse(
                    null, 204, "No Content",
                    $"Access-Control-Allow-Origin: https://{LocalHostName}\r\nAccess-Control-Allow-Methods: POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nAccess-Control-Max-Age: 600\r\n");
                return;
            }
            if (!string.Equals(e.Request.Method, "POST", StringComparison.OrdinalIgnoreCase))
            {
                RespondJson(e, 405, "Method Not Allowed", new HostResponse { Ok = false, Error = "Only POST is supported." });
                return;
            }
            if (query.TryGetValue("cancel", out var cancelFlag) && cancelFlag == "1")
            {
                query.TryGetValue("uploadId", out var cancelUploadId);
                AbortProjectUpload(cancelUploadId);
                RespondJson(e, 200, "OK", new HostResponse { Ok = true });
                return;
            }
            query.TryGetValue("name", out var requestedName);
            query.TryGetValue("mime", out var requestedMime);
            query.TryGetValue("size", out var requestedSize);
            long declaredSize = -1;
            if (!long.TryParse(requestedSize, out declaredSize) || declaredSize <= 0 || declaredSize > ProjectFileWriter.MaxBytes)
                throw new InvalidOperationException("Streaming save requires a valid declared size.");
            var suggested = SanitizeFileName(requestedName);
            var mime = string.IsNullOrWhiteSpace(requestedMime) ? "application/octet-stream" : requestedMime!;
            long expectedLength = -1;
            try
            {
                if (e.Request.Headers.Contains("Content-Length"))
                    long.TryParse(e.Request.Headers.GetHeader("Content-Length"), out expectedLength);
            }
            catch { /* header may be absent */ }

            if (query.TryGetValue("uploadId", out var uploadId) && !string.IsNullOrWhiteSpace(uploadId))
            {
                // Chunked streaming save for large projects: each request carries a bounded
                // chunk (<= 64 MiB), so WebView2 never has to buffer a multi-hundred-MB
                // request body in the renderer. The native temp file is opened with
                // FileShare.None for the whole upload and replaced atomically on the final chunk.
                activeUploadId = uploadId;
                if (!System.Text.RegularExpressions.Regex.IsMatch(uploadId, "^[0-9a-f]{32}$"))
                    throw new InvalidOperationException("Invalid upload id.");
                if (!query.TryGetValue("offset", out var offsetRaw) || !long.TryParse(offsetRaw, out var offset) || offset < 0)
                    throw new InvalidOperationException("Chunk offset is invalid.");
                var isFinal = query.TryGetValue("final", out var finalRaw) && (finalRaw == "1" || string.Equals(finalRaw, "true", StringComparison.OrdinalIgnoreCase));
                if (!query.TryGetValue("chunkSize", out var chunkSizeRaw) || !long.TryParse(chunkSizeRaw, out var chunkSize) || chunkSize <= 0 || chunkSize > MaxSaveChunkBytes)
                    throw new InvalidOperationException("Chunk size is missing or exceeds the chunk limit.");
                if (expectedLength > 0 && expectedLength != chunkSize)
                    throw new InvalidOperationException("Chunk Content-Length does not match declared chunk size.");
                if (offset + chunkSize > declaredSize)
                    throw new IOException("Chunk exceeds the declared project size.");
                ReapStaleProjectUploads();
                PendingProjectUpload? upload;
                lock (_projectUploadsLock) _projectUploads.TryGetValue(uploadId, out upload);
                if (upload is null)
                {
                    if (offset != 0) throw new IOException("Chunked upload does not start at offset zero.");
                    var path = isRecovery
                        ? (_recoveryStore?.RecoveryPath ?? throw new InvalidOperationException("Recovery store is not ready."))
                        : ResolveSavePath(suggested, mime);
                    if (path is null)
                    {
                        RespondJson(e, 200, "OK", new HostResponse { Ok = false, Cancelled = true });
                        Log("stream-save-cancelled");
                        return;
                    }
                    var dir = Path.GetDirectoryName(path) ?? throw new InvalidOperationException("Invalid destination folder.");
                    if (!Directory.Exists(dir)) throw new IOException("Destination folder does not exist.");
                    // Reclaim stale crash-orphan temps from earlier large saves (age-guarded so a
                    // concurrent active writer or just-finalizing save cannot be deleted).
                    ProjectFileWriter.CleanupOrphanedTemps(dir, ProjectFileWriter.AutoCleanupMinAge);
                    lock (_projectUploadsLock)
                    {
                        if (_projectUploads.TryGetValue(uploadId, out var racedUpload))
                        {
                            upload = racedUpload;
                        }
                        else
                        {
                            if (_projectUploads.Count >= MaxActiveProjectUploads)
                                throw new IOException("Too many concurrent project uploads.");
                            var tempPath = Path.Combine(dir, $".{Path.GetFileName(path)}.{uploadId}.tmp");
                            var output = new FileStream(tempPath, FileMode.CreateNew, FileAccess.Write, FileShare.None, 262144, FileOptions.SequentialScan);
                            upload = new PendingProjectUpload
                            {
                                UploadId = uploadId,
                                TempPath = tempPath,
                                DestinationPath = path,
                                DeclaredSize = declaredSize,
                                Output = output,
                                IsRecovery = isRecovery,
                            };
                            _projectUploads[uploadId] = upload;
                        }
                    }
                }
                await upload.Gate.WaitAsync();
                try
                {
                    if (upload.Finished) throw new IOException("Chunked upload was cancelled or expired.");
                    if (upload.IsRecovery != isRecovery) throw new IOException("Chunked upload target changed while saving.");
                    upload.LastActivityUtc = DateTime.UtcNow;
                    if (upload.DeclaredSize != declaredSize)
                        throw new IOException("Chunked upload declared size changed.");
                    if (offset != upload.Written)
                        throw new IOException($"Chunked upload offset mismatch ({offset} != {upload.Written}).");
                    using var chunkContent = e.Request.Content ?? throw new InvalidOperationException("Empty save chunk.");
                    var chunkWritten = await Task.Run(() => CopySaveChunk(chunkContent, upload.Output, chunkSize, declaredSize - upload.Written));
                    upload.Written += chunkWritten;
                    upload.LastActivityUtc = DateTime.UtcNow;
                    if (isFinal)
                    {
                        if (upload.Written != declaredSize)
                            throw new IOException($"Save stream ended early ({upload.Written} of {declaredSize} bytes); previous file was preserved.");
                        upload.Output.Flush(true);
                        upload.Output.Dispose();
                        File.Move(upload.TempPath, upload.DestinationPath, overwrite: true);
                        if (upload.IsRecovery) RecordRecoverySaved(suggested, upload.Written);
                        lock (_projectUploadsLock)
                        {
                            upload.Finished = true;
                            _projectUploads.Remove(uploadId);
                        }
                        activeUploadId = null;
                        RespondJson(e, 200, "OK", new HostResponse { Ok = true, Path = upload.DestinationPath });
                        Log($"chunked-save-ok bytes={upload.Written} path={upload.DestinationPath}");
                    }
                    else
                    {
                        RespondJson(e, 200, "OK", new HostResponse { Ok = true });
                    }
                }
                finally
                {
                    upload.Gate.Release();
                }
                return;
            }

            string? destination;
            if (isRecovery)
            {
                destination = _recoveryStore?.RecoveryPath ?? throw new InvalidOperationException("Recovery store is not ready.");
            }
            else if (!string.IsNullOrWhiteSpace(_smokeProjectSavePath))
            {
                destination = Path.GetFullPath(_smokeProjectSavePath);
            }
            else
            {
                destination = ResolveSavePath(suggested, mime);
                if (destination is null)
                {
                    RespondJson(e, 200, "OK", new HostResponse { Ok = false, Cancelled = true });
                    Log("stream-save-cancelled");
                    return;
                }
            }
            using var content = e.Request.Content ?? throw new InvalidOperationException("Empty save payload.");
            // Validate Content-Length before touching the destination: WriteAtomicAsync
            // replaces the destination once the full declared byte count is flushed.
            if (expectedLength > 0 && expectedLength != declaredSize)
                throw new IOException("Declared save size does not match Content-Length; no file was written.");
            // Read/copy on a background task so the WebView2 UI thread stays free to
            // deliver the remaining request stream bytes while the deferral is open.
            var written = await ProjectFileWriter.WriteAtomicAsync(content, destination, CancellationToken.None, declaredSize);
            if (written != declaredSize)
                throw new IOException($"Save stream ended early ({written} of {declaredSize} bytes); previous file was preserved.");
            if (isRecovery) RecordRecoverySaved(suggested, written);
            RespondJson(e, 200, "OK", new HostResponse { Ok = true, Path = destination });
            Log($"stream-save-ok bytes={written} path={destination}");
        }
        catch (IOException ex)
        {
            if (activeUploadId is not null) AbortProjectUpload(activeUploadId);
            var diskFull = (ex.HResult & 0xFFFF) == 0x70 || (ex.HResult & 0xFFFF) == 0x27;
            RespondJson(e, diskFull ? 507 : 500, diskFull ? "Insufficient Storage" : "IO Error",
                new HostResponse { Ok = false, Error = diskFull ? "Insufficient disk space; previous project file was preserved." : ex.Message });
            Log($"stream-save-error={ex.Message}");
        }
        catch (Exception ex)
        {
            if (activeUploadId is not null) AbortProjectUpload(activeUploadId);
            RespondJson(e, 500, "Internal Server Error", new HostResponse { Ok = false, Error = ex.Message });
            Log($"stream-save-error={ex.Message}");
        }
        finally
        {
            deferral.Complete();
        }
    }

    private string? ResolveSavePath(string suggested, string mime)
    {
        if (!string.IsNullOrWhiteSpace(_smokeProjectSavePath))
            return Path.GetFullPath(_smokeProjectSavePath);
        var isProjectSave = mime.Contains("octet-stream", StringComparison.OrdinalIgnoreCase) ||
            mime.Contains("json", StringComparison.OrdinalIgnoreCase) ||
            suggested.EndsWith(".fposer", StringComparison.OrdinalIgnoreCase) ||
            suggested.EndsWith(".fabposer", StringComparison.OrdinalIgnoreCase);
        var dialog = new Microsoft.Win32.SaveFileDialog
        {
            Title = "Save from FabPoser",
            FileName = suggested,
            DefaultExt = isProjectSave ? ".fabposer" : string.Empty,
            AddExtension = true,
            OverwritePrompt = true,
            Filter = BuildFilter(mime, suggested),
        };
        if (dialog.ShowDialog(this) != true) return null;
        return Path.GetFullPath(dialog.FileName);
    }

    private static long CopySaveChunk(Stream input, FileStream output, long expectedLength, long remaining)
    {
        var buffer = new byte[262144];
        long total = 0;
        int read;
        while ((read = input.Read(buffer, 0, buffer.Length)) > 0)
        {
            total += read;
            if (total > expectedLength || total > remaining)
                throw new IOException("Save chunk exceeds the declared project size.");
            output.Write(buffer, 0, read);
        }
        if (total != expectedLength)
            throw new IOException($"Save chunk ended early ({total} of {expectedLength} bytes); previous file was preserved.");
        return total;
    }

    private void AbortProjectUpload(string? uploadId)
    {
        if (string.IsNullOrWhiteSpace(uploadId)) return;
        PendingProjectUpload? upload = null;
        lock (_projectUploadsLock)
        {
            if (_projectUploads.TryGetValue(uploadId, out upload))
            {
                upload.Finished = true;
                _projectUploads.Remove(uploadId);
            }
        }
        if (upload is null) return;
        // Coordinate with any in-flight chunk copy before disposing the stream so
        // navigation/close/cancel cannot race an active Task.Run write. Waiting
        // requests that acquire the gate after Finished=true throw without writing.
        try { upload.Gate.Wait(); } catch { /* gate should remain usable */ }
        try
        {
            try { upload.Output.Dispose(); } catch { /* already disposed */ }
            try { if (File.Exists(upload.TempPath)) File.Delete(upload.TempPath); } catch { /* best effort */ }
        }
        finally
        {
            try { upload.Gate.Release(); } catch { /* already released */ }
        }
    }

    private void ReapStaleProjectUploads()
    {
        var cutoff = DateTime.UtcNow.AddMinutes(-15);
        List<string> stale;
        lock (_projectUploadsLock)
        {
            stale = _projectUploads.Where(kv => kv.Value.LastActivityUtc < cutoff).Select(kv => kv.Key).ToList();
        }
        foreach (var id in stale)
        {
            Log($"project-upload-expired={id}");
            AbortProjectUpload(id);
        }
    }

    private void CleanupProjectUploads()
    {
        List<string> ids;
        lock (_projectUploadsLock) ids = _projectUploads.Keys.ToList();
        foreach (var id in ids) AbortProjectUpload(id);
    }

    private void RecordRecoverySaved(string? suggested, long bytes)
    {
        if (_recoveryStore is null) return;
        try
        {
            _recoveryStore.RecordSaved(suggested ?? string.Empty, bytes, DateTime.UtcNow);
        }
        catch (Exception ex)
        {
            // The recovery project container itself was atomically committed;
            // metadata is an auxiliary timestamp/name hint and is read defensively.
            Log($"recovery-metadata-error={ex.Message}");
        }
    }

    private void RespondRecoveryProject(CoreWebView2WebResourceRequestedEventArgs e)
    {
        try
        {
            var path = _recoveryStore?.RecoveryPath;
            if (string.IsNullOrWhiteSpace(path) || !File.Exists(path))
            {
                e.Response = WebView.CoreWebView2.Environment.CreateWebResourceResponse(
                    null, 404, "Not Found", $"Cache-Control: no-store\r\nAccess-Control-Allow-Origin: https://{LocalHostName}\r\n");
                return;
            }
            var full = NativePathSafety.NormalizeFullPath(path);
            var info = new FileInfo(full);
            if (info.Length <= 0 || info.Length > ProjectFileWriter.MaxBytes)
            {
                e.Response = WebView.CoreWebView2.Environment.CreateWebResourceResponse(
                    null, 413, "Payload Too Large", $"Cache-Control: no-store\r\nAccess-Control-Allow-Origin: https://{LocalHostName}\r\n");
                return;
            }
            // Share delete so a completed or abandoned recovery read can never prevent
            // clearing the fixed recovery slot after an explicit save/discard.
            var stream = new FileStream(full, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 262144, FileOptions.SequentialScan);
            e.Response = WebView.CoreWebView2.Environment.CreateWebResourceResponse(
                stream,
                200,
                "OK",
                $"Content-Type: application/octet-stream\r\nContent-Length: {info.Length}\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: https://{LocalHostName}\r\n");
        }
        catch (Exception ex)
        {
            Log($"recovery-read-error={ex.Message}");
            try
            {
                e.Response = WebView.CoreWebView2.Environment.CreateWebResourceResponse(
                    null, 500, "Internal Server Error", $"Cache-Control: no-store\r\nAccess-Control-Allow-Origin: https://{LocalHostName}\r\n");
            }
            catch
            {
                // WebView may be closing.
            }
        }
    }

    private void RespondLaunchProject(CoreWebView2WebResourceRequestedEventArgs e)
    {
        try
        {
            if (string.IsNullOrWhiteSpace(_launchProjectPath) || !File.Exists(_launchProjectPath))
            {
                e.Response = WebView.CoreWebView2.Environment.CreateWebResourceResponse(
                    null, 404, "Not Found", $"Cache-Control: no-store\r\nAccess-Control-Allow-Origin: https://{LocalHostName}\r\n");
                return;
            }
            var full = Path.GetFullPath(_launchProjectPath);
            var info = new FileInfo(full);
            if (info.Length <= 0 || info.Length > ProjectFileWriter.MaxBytes)
            {
                e.Response = WebView.CoreWebView2.Environment.CreateWebResourceResponse(
                    null, 413, "Payload Too Large", $"Cache-Control: no-store\r\nAccess-Control-Allow-Origin: https://{LocalHostName}\r\n");
                return;
            }
            var stream = new FileStream(full, FileMode.Open, FileAccess.Read, FileShare.Read, 262144, FileOptions.SequentialScan);
            e.Response = WebView.CoreWebView2.Environment.CreateWebResourceResponse(
                stream,
                200,
                "OK",
                $"Content-Type: application/octet-stream\r\nContent-Length: {info.Length}\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: https://{LocalHostName}\r\n");
        }
        catch
        {
            try
            {
                e.Response = WebView.CoreWebView2.Environment.CreateWebResourceResponse(null, 500, "Internal Server Error", "Cache-Control: no-store\r\n");
            }
            catch
            {
                // WebView may be closing
            }
        }
    }

    private void RespondJson(CoreWebView2WebResourceRequestedEventArgs e, int status, string reason, object payload)
    {
        var bytes = JsonSerializer.SerializeToUtf8Bytes(payload, JsonOptions);
        var headers = $"Content-Type: application/json\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: https://{LocalHostName}\r\n";
        e.Response = WebView.CoreWebView2.Environment.CreateWebResourceResponse(new MemoryStream(bytes), status, reason, headers);
    }

    private static Dictionary<string, string> ParseQuery(string query)
    {
        var result = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var trimmed = query.StartsWith("?", StringComparison.Ordinal) ? query[1..] : query;
        foreach (var part in trimmed.Split('&', StringSplitOptions.RemoveEmptyEntries))
        {
            var idx = part.IndexOf('=');
            var key = idx >= 0 ? part[..idx] : part;
            var value = idx >= 0 ? part[(idx + 1)..] : string.Empty;
            try { result[Uri.UnescapeDataString(key.Replace('+', ' '))] = Uri.UnescapeDataString(value.Replace('+', ' ')); }
            catch { /* ignore malformed query entry */ }
        }
        return result;
    }

    private void HandleNativeTlsMessage(SaveRequest request)
    {
        var id = request.Id!;
        try
        {
            if (request.Command == "nativeTlsRequest")
            {
                var declaredBody = request.BodySize;
                if (declaredBody is < 0 || declaredBody > NativeTlsTransport.MaxRequestBytes)
                    throw new InvalidOperationException("Native TLS request body size is invalid or exceeds the upload limit.");
                var reserve = declaredBody ?? 0;
                lock (_pendingTlsLock)
                {
                    if (_pendingTls.ContainsKey(id)) throw new InvalidOperationException("Duplicate native TLS request id.");
                    if (_pendingTls.Count >= MaxPendingTlsRequests || !_tlsMemoryBudget.TryReserve(reserve))
                        throw new InvalidOperationException("Too many pending native TLS requests or aggregate memory limit exceeded.");
                    try
                    {
                        var req = new NativeTlsRequest
                        {
                            Method = request.Method ?? "GET",
                            Url = request.Url ?? string.Empty,
                            Headers = request.Headers ?? new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase),
                            PinSha256 = request.PinSha256,
                            TimeoutMs = request.TimeoutMs <= 0 ? 30000 : request.TimeoutMs,
                            MaxResponseBytes = request.MaxResponseBytes <= 0 ? 2 * 1024 * 1024 : request.MaxResponseBytes,
                        };
                        var bodyStream = declaredBody is > 0 ? new MemoryStream(declaredBody.Value) : new MemoryStream();
                        _pendingTls[id] = new PendingNativeTls
                        {
                            Request = req,
                            Body = bodyStream,
                            Cts = new CancellationTokenSource(),
                            DeclaredBodySize = declaredBody,
                            ReservedBytes = reserve,
                        };
                    }
                    catch
                    {
                        _tlsMemoryBudget.Release(reserve);
                        throw;
                    }
                }
                return;
            }
            PendingNativeTls? pending;
            lock (_pendingTlsLock) _pendingTls.TryGetValue(id, out pending);
            if (pending is null)
            {
                ReplyTlsEvent(id, new { id, @event = "error", code = "invalid-request", error = "Unknown or completed native TLS request id." });
                return;
            }
            if (request.Command == "nativeTlsBodyChunk")
            {
                lock (_pendingTlsLock)
                {
                    if (pending.BodyComplete || pending.Sent) throw new InvalidOperationException("Native TLS request body is already complete.");
                    if (string.IsNullOrEmpty(request.ChunkBase64)) return;
                    if (request.ChunkBase64.Length > MaxTlsBodyChunkBase64Chars)
                        throw new InvalidOperationException("Native TLS request chunk exceeds the upload limit.");
                    var chunk = Convert.FromBase64String(request.ChunkBase64);
                    if (chunk.Length > 512 * 1024) throw new InvalidOperationException("Native TLS request chunk exceeds the upload limit.");
                    var neededLong = pending.Body.Length + chunk.Length;
                    if (neededLong > NativeTlsTransport.MaxRequestBytes)
                        throw new InvalidOperationException("Native TLS request body exceeds the aggregate upload limit.");
                    var needed = (int)neededLong;
                    if (pending.DeclaredBodySize is int declaredExact)
                    {
                        if (needed > declaredExact)
                            throw new InvalidOperationException("Native TLS request body exceeds the declared body size.");
                    }
                    else
                    {
                        if (pending.Body.Capacity < needed)
                        {
                            var grown = pending.Body.Capacity == 0 ? 256 : pending.Body.Capacity;
                            while (grown < needed) grown = (int)Math.Min(NativeTlsTransport.MaxRequestBytes, (long)grown * 2);
                            if (grown < needed) grown = needed;
                            var growth = grown - pending.Body.Capacity;
                            if (!_tlsMemoryBudget.TryReserve(growth))
                                throw new InvalidOperationException("Native TLS request body exceeds the aggregate upload limit.");
                            pending.ReservedBytes += growth;
                            pending.Body.Capacity = grown;
                        }
                    }
                    pending.Body.Write(chunk, 0, chunk.Length);
                }
                return;
            }
            if (request.Command == "nativeTlsCancel")
            {
                lock (_pendingTlsLock)
                {
                    try { pending.Cts.Cancel(); } catch (ObjectDisposedException) { }
                    if (!pending.Sent)
                    {
                        RemovePendingLocked(id, pending);
                        pending.Cts.Dispose();
                        pending.Body.Dispose();
                    }
                }
                return;
            }
            if (request.Command == "nativeTlsBodyEnd")
            {
                CancellationTokenSource cts;
                MemoryStream bodyStream;
                lock (_pendingTlsLock)
                {
                    if (pending.BodyComplete || pending.Sent) throw new InvalidOperationException("Native TLS request body was already completed.");
                    if (pending.DeclaredBodySize is int declaredExact && pending.Body.Length != declaredExact)
                        throw new InvalidOperationException("Native TLS request body length does not match the declared size.");
                    pending.BodyComplete = true;
                    pending.Sent = true;
                    bodyStream = pending.Body;
                    cts = pending.Cts;
                }
                var req = pending.Request;
                _ = Task.Run(async () =>
                {
                    long responseReserved = 0;
                    try
                    {
                        if (bodyStream.Length > 0)
                        {
                            if (bodyStream.TryGetBuffer(out var segment) && segment.Offset == 0 && segment.Array is not null)
                            {
                                req.Body = segment.Array;
                                req.BodyLength = (int)bodyStream.Length;
                            }
                            else
                            {
                                req.Body = bodyStream.ToArray();
                                req.BodyLength = req.Body.Length;
                            }
                        }
                        else
                        {
                            req.Body = null;
                            req.BodyLength = 0;
                        }
                        var response = await NativeTlsTransport.SendAsync(req, LoadTlsTestRoots(req.Url), cts.Token, _tlsMemoryBudget);
                        responseReserved = response.MemoryReservedBytes;
                        const int chunkSize = 192 * 1024;
                        for (var offset = 0; offset < response.Body.Length; offset += chunkSize)
                        {
                            var len = Math.Min(chunkSize, response.Body.Length - offset);
                            var b64 = Convert.ToBase64String(response.Body, offset, len);
                            await Dispatcher.InvokeAsync(() => ReplyTlsEvent(id, new { id, @event = "chunk", base64 = b64 }));
                        }
                        await Dispatcher.InvokeAsync(() => ReplyTlsEvent(id, new
                        {
                            id, @event = "complete", status = response.StatusCode, headers = response.Headers, pinSha256 = response.CertificatePinSha256,
                        }));
                    }
                    catch (NativeTlsException ex)
                    {
                        await Dispatcher.InvokeAsync(() => ReplyTlsEvent(id, new { id, @event = "error", code = ex.Code, error = ex.Message, status = ex.Status }));
                    }
                    catch (Exception ex)
                    {
                        await Dispatcher.InvokeAsync(() => ReplyTlsEvent(id, new { id, @event = "error", code = "network-error", error = ex.Message }));
                    }
                    finally
                    {
                        try { bodyStream.Dispose(); } catch { }
                        if (responseReserved > 0)
                        {
                            try { _tlsMemoryBudget.Release(responseReserved); } catch { }
                            responseReserved = 0;
                        }
                        lock (_pendingTlsLock)
                        {
                            RemovePendingLocked(id, pending);
                        }
                        cts.Dispose();
                    }
                });
            }
        }
        catch (Exception ex)
        {
            lock (_pendingTlsLock)
            {
                if (_pendingTls.TryGetValue(id, out var current) && !current.Sent)
                {
                    RemovePendingLocked(id, current);
                    try { current.Cts.Dispose(); } catch { }
                    try { current.Body.Dispose(); } catch { }
                }
            }
            ReplyTlsEvent(id, new { id, @event = "error", code = "invalid-request", error = ex.Message });
        }
    }

    private void RemovePendingLocked(string id, PendingNativeTls pending)
    {
        if (_pendingTls.TryGetValue(id, out var current) && ReferenceEquals(current, pending))
        {
            _pendingTls.Remove(id);
            if (pending.ReservedBytes > 0)
            {
                _tlsMemoryBudget.Release(pending.ReservedBytes);
                pending.ReservedBytes = 0;
            }
        }
    }

    private void ReapExpiredPendingTls()
    {
        var now = DateTime.UtcNow;
        var expiredUnsent = new List<PendingNativeTls>();
        var cancelSent = new List<PendingNativeTls>();
        lock (_pendingTlsLock)
        {
            foreach (var (id, pending) in _pendingTls.ToList())
            {
                var age = now - pending.CreatedAtUtc;
                if (!pending.Sent)
                {
                    if (age <= TimeSpan.FromSeconds(60)) continue;
                    _pendingTls.Remove(id);
                    if (pending.ReservedBytes > 0)
                    {
                        _tlsMemoryBudget.Release(pending.ReservedBytes);
                        pending.ReservedBytes = 0;
                    }
                    expiredUnsent.Add(pending);
                }
                else if (age > TimeSpan.FromMinutes(15))
                {
                    // Sent requests stay registered until the worker actually
                    // exits and releases its own reservations in its finally.
                    cancelSent.Add(pending);
                }
            }
        }
        foreach (var pending in expiredUnsent)
        {
            try { pending.Cts.Cancel(); } catch { /* ignore */ }
            try { pending.Cts.Dispose(); } catch { /* ignore */ }
            try { pending.Body.Dispose(); } catch { /* ignore */ }
        }
        foreach (var pending in cancelSent)
        {
            try { pending.Cts.Cancel(); } catch { /* ignore */ }
        }
    }

    private void CleanupPendingTls()
    {
        List<(string Id, PendingNativeTls Pending)> items;
        var cancelSent = new List<PendingNativeTls>();
        lock (_pendingTlsLock)
        {
            items = _pendingTls.Where(entry => !entry.Value.Sent).Select(entry => (entry.Key, entry.Value)).ToList();
            foreach (var (itemId, pending) in items)
            {
                _pendingTls.Remove(itemId);
                if (pending.ReservedBytes > 0)
                {
                    _tlsMemoryBudget.Release(pending.ReservedBytes);
                    pending.ReservedBytes = 0;
                }
            }
            cancelSent.AddRange(_pendingTls.Values.Where(pending => pending.Sent));
        }
        foreach (var (_, pending) in items)
        {
            try { pending.Cts.Cancel(); } catch { /* ignore */ }
            try { pending.Cts.Dispose(); } catch { /* ignore */ }
            try { pending.Body.Dispose(); } catch { /* ignore */ }
        }
        foreach (var pending in cancelSent)
        {
            // The worker task owns the body stream/reservations until its
            // finally removes the entry and releases the aggregate budget.
            try { pending.Cts.Cancel(); } catch { /* ignore */ }
        }
    }

    private System.Security.Cryptography.X509Certificates.X509Certificate2Collection? LoadTlsTestRoots(string url)
    {
        if (string.IsNullOrWhiteSpace(_tlsTestRootPath) || !File.Exists(_tlsTestRootPath)) return null;
        // Diagnostic trust roots are restricted to loopback test servers; remote compute
        // endpoints always use OS trust even if launch arguments are influenced.
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || !uri.IsLoopback) return null;
        var roots = new System.Security.Cryptography.X509Certificates.X509Certificate2Collection();
        roots.ImportFromPem(File.ReadAllText(_tlsTestRootPath));
        return roots;
    }

    private void ReplyTlsEvent(string id, object payload)
    {
        try
        {
            var json = JsonSerializer.Serialize(payload, JsonOptions);
            WebView.CoreWebView2.PostWebMessageAsJson(json);
        }
        catch (Exception ex)
        {
            Log($"native-tls-reply-error={ex.Message}");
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
