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
    private string? _webRoot;
    private readonly Dictionary<string, PendingNativeTls> _pendingTls = new(StringComparer.Ordinal);
    private readonly object _pendingTlsLock = new();
    private const int MaxPendingTlsRequests = 32;
    private const long MaxPendingTlsBufferedBytes = 256L * 1024 * 1024;
    private const int MaxTlsBodyChunkBase64Chars = ((512 * 1024 + 2) / 3) * 4;
    private long _pendingTlsBufferedBytes;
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
        _smokeProjectSavePath = GetArg(args, "--smoke-project-save-path=");
        var remotePort = GetArg(args, "--remote-debugging-port=");
        _remoteDebuggingPort = int.TryParse(remotePort, out var parsedPort) && parsedPort >= 1024 && parsedPort <= 65535
            ? parsedPort.ToString()
            : null;
        _webRoot = GetArg(args, "--web-root=");
        _tlsTestRootPath = GetArg(args, "--tls-test-root=");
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
            // Bounded streaming local save endpoint. JS POSTs the binary project
            // container here; WebView2 hands the request body to native code as a
            // stream, avoiding base64/giant JSON messages. The host writes a temp
            // file and atomically replaces the destination after a full flush.
            core.AddWebResourceRequestedFilter($"https://{NativeHostName}/__fabposer/save*", CoreWebView2WebResourceContext.All);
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
        public string? Method { get; set; }
        public string? Url { get; set; }
        public Dictionary<string, string>? Headers { get; set; }
        public string? PinSha256 { get; set; }
        public int TimeoutMs { get; set; }
        public int MaxResponseBytes { get; set; }
        public string? ChunkBase64 { get; set; }
    }

    private sealed class PendingNativeTls
    {
        public required NativeTlsRequest Request { get; init; }
        public required MemoryStream Body { get; init; }
        public required CancellationTokenSource Cts { get; init; }
        public bool BodyComplete { get; set; }
        public bool Sent { get; set; }
        public long ReservedBytes { get; set; }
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
        if (request.Command is "nativeTlsRequest" or "nativeTlsBodyChunk" or "nativeTlsBodyEnd" or "nativeTlsCancel")
        {
            HandleNativeTlsMessage(request);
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
        if (!string.Equals(uri.Host, NativeHostName, StringComparison.OrdinalIgnoreCase) ||
            !uri.AbsolutePath.StartsWith("/__fabposer/save", StringComparison.OrdinalIgnoreCase))
            return;
        Log($"stream-save-request method={e.Request.Method} path={uri.AbsolutePath}");
        var deferral = e.GetDeferral();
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
            var query = ParseQuery(uri.Query);
            query.TryGetValue("name", out var requestedName);
            query.TryGetValue("mime", out var requestedMime);
            query.TryGetValue("size", out var requestedSize);
            long declaredSize = -1;
            if (!long.TryParse(requestedSize, out declaredSize) || declaredSize <= 0 || declaredSize > ProjectFileWriter.MaxBytes)
                throw new InvalidOperationException("Streaming save requires a valid declared size.");
            var suggested = SanitizeFileName(requestedName);
            var mime = string.IsNullOrWhiteSpace(requestedMime) ? "application/octet-stream" : requestedMime!;
            string path;
            if (!string.IsNullOrWhiteSpace(_smokeProjectSavePath))
            {
                path = Path.GetFullPath(_smokeProjectSavePath);
            }
            else
            {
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
                if (dialog.ShowDialog(this) != true)
                {
                    RespondJson(e, 200, "OK", new HostResponse { Ok = false, Cancelled = true });
                    Log("stream-save-cancelled");
                    return;
                }
                path = Path.GetFullPath(dialog.FileName);
            }
            long expectedLength = -1;
            try
            {
                if (e.Request.Headers.Contains("Content-Length"))
                    long.TryParse(e.Request.Headers.GetHeader("Content-Length"), out expectedLength);
            }
            catch { /* header may be absent */ }
            using var content = e.Request.Content ?? throw new InvalidOperationException("Empty save payload.");
            // Read/copy on a background task so the WebView2 UI thread stays free to
            // deliver the remaining request stream bytes while the deferral is open.
            var written = await ProjectFileWriter.WriteAtomicAsync(content, path, CancellationToken.None, declaredSize);
            if (expectedLength > 0 && expectedLength != declaredSize)
                throw new IOException("Declared save size does not match Content-Length; previous file was preserved.");
            if (written != declaredSize)
                throw new IOException($"Save stream ended early ({written} of {declaredSize} bytes); previous file was preserved.");
            RespondJson(e, 200, "OK", new HostResponse { Ok = true, Path = path });
            Log($"stream-save-ok bytes={written} path={path}");
        }
        catch (IOException ex)
        {
            var diskFull = (ex.HResult & 0xFFFF) == 0x70 || (ex.HResult & 0xFFFF) == 0x27;
            RespondJson(e, diskFull ? 507 : 500, diskFull ? "Insufficient Storage" : "IO Error",
                new HostResponse { Ok = false, Error = diskFull ? "Insufficient disk space; previous project file was preserved." : ex.Message });
            Log($"stream-save-error={ex.Message}");
        }
        catch (Exception ex)
        {
            RespondJson(e, 500, "Internal Server Error", new HostResponse { Ok = false, Error = ex.Message });
            Log($"stream-save-error={ex.Message}");
        }
        finally
        {
            deferral.Complete();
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
                lock (_pendingTlsLock)
                {
                    if (_pendingTls.ContainsKey(id)) throw new InvalidOperationException("Duplicate native TLS request id.");
                    if (_pendingTls.Count >= MaxPendingTlsRequests || _pendingTlsBufferedBytes >= MaxPendingTlsBufferedBytes)
                        throw new InvalidOperationException("Too many pending native TLS requests.");
                    var req = new NativeTlsRequest
                    {
                        Method = request.Method ?? "GET",
                        Url = request.Url ?? string.Empty,
                        Headers = request.Headers ?? new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase),
                        PinSha256 = request.PinSha256,
                        TimeoutMs = request.TimeoutMs <= 0 ? 30000 : request.TimeoutMs,
                        MaxResponseBytes = request.MaxResponseBytes <= 0 ? 2 * 1024 * 1024 : request.MaxResponseBytes,
                    };
                    _pendingTls[id] = new PendingNativeTls { Request = req, Body = new MemoryStream(), Cts = new CancellationTokenSource() };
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
                    if (chunk.Length > 512 * 1024 || pending.Body.Length + chunk.Length > NativeTlsTransport.MaxRequestBytes ||
                        _pendingTlsBufferedBytes + chunk.Length > MaxPendingTlsBufferedBytes)
                        throw new InvalidOperationException("Native TLS request body exceeds the upload limit.");
                    pending.Body.Write(chunk, 0, chunk.Length);
                    pending.ReservedBytes += chunk.Length;
                    _pendingTlsBufferedBytes += chunk.Length;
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
                lock (_pendingTlsLock)
                {
                    if (pending.BodyComplete || pending.Sent) throw new InvalidOperationException("Native TLS request body was already completed.");
                    pending.BodyComplete = true;
                    pending.Sent = true;
                    pending.Request.Body = pending.Body.Length > 0 ? pending.Body.ToArray() : null;
                    pending.Body.Dispose();
                    cts = pending.Cts;
                }
                var req = pending.Request;
                _ = Task.Run(async () =>
                {
                    try
                    {
                        var response = await NativeTlsTransport.SendAsync(req, LoadTlsTestRoots(req.Url), cts.Token);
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
                        lock (_pendingTlsLock) RemovePendingLocked(id, pending);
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
            _pendingTlsBufferedBytes = Math.Max(0, _pendingTlsBufferedBytes - pending.ReservedBytes);
            pending.ReservedBytes = 0;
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
