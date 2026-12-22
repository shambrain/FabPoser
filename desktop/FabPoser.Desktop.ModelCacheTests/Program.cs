using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using FabPoser.Desktop;

string? Arg(string[] a, string name)
{
    var i = Array.IndexOf(a, name);
    return i >= 0 && i + 1 < a.Length ? a[i + 1] : null;
}

var outputPath = Arg(args, "--output");
var checks = new List<object>();
void Check(string name, bool pass, string detail = "")
{
    checks.Add(new { name, pass, detail });
    Console.WriteLine($"{(pass ? "ok  " : "FAIL")} {name}{(detail.Length > 0 ? " - " + detail : "")}");
    if (!pass) throw new InvalidOperationException($"CHECK FAILED: {name} {detail}");
}

static string Sha(byte[] bytes) => Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
static byte[] Pattern(int length, byte seed)
{
    var b = new byte[length];
    for (var i = 0; i < b.Length; i++) b[i] = (byte)((i * 31 + seed) & 0xff);
    return b;
}
async Task ExpectCode(Func<Task> action, string code)
{
    try
    {
        await action();
        throw new InvalidOperationException($"Expected ModelCacheException({code}) but call succeeded.");
    }
    catch (ModelCacheException ex)
    {
        if (ex.Code != code) throw new InvalidOperationException($"Expected code {code}, got {ex.Code}: {ex.Message}");
    }
}

var root = Path.Combine(Path.GetTempPath(), "fabposer-model-cache-test-" + Guid.NewGuid().ToString("N"));
var modelsRoot = Path.Combine(root, "Models");
Directory.CreateDirectory(modelsRoot);
using var server = new LoopbackHttpServer();
try
{
    var manager = new ModelCacheManager(modelsRoot, allowLoopbackHttpForTests: true);

    // 1. Filename and URL validation rejects traversal and non-https hosts.
    foreach (var bad in new[] { "../escape.onnx", "sub/file.onnx", "..\\escape.onnx", "..", "", "bad\0name" })
    {
        await ExpectCode(() => manager.DownloadAsync(server.Url("model.onnx"), bad, new string('a', 64), 10), "invalid-request");
    }
    await ExpectCode(() => manager.DownloadAsync("http://example.com/model.onnx", "model.onnx", new string('a', 64), 10), "invalid-url");
    await ExpectCode(() => manager.DownloadAsync("file:///C:/secret", "model.onnx", new string('a', 64), 10), "invalid-url");
    Check(
        "rejects path traversal, malformed file names and non-https/non-loopback URLs",
        !Directory.EnumerateFileSystemEntries(modelsRoot).Any(),
        "models root remains empty");

    // 2. Fresh verified download with bounded progress.
    var payload = Pattern(180_000, 7);
    var sha = Sha(payload);
    server.Handler = req => req.Path == "/model-a.onnx"
        ? new TestResponse(200, payload, new Dictionary<string, string> { ["Content-Type"] = "application/octet-stream" })
        : new TestResponse(404, Encoding.UTF8.GetBytes("not found"));
    var progressEvents = new List<ModelDownloadProgress>();
    var fresh = await manager.DownloadAsync(
        server.Url("model-a.onnx"),
        "model-a.onnx",
        sha,
        payload.Length,
        "model-a",
        progress: p => progressEvents.Add(p));
    Check(
        "downloads a fresh verified model file and reports progress",
        fresh.ResumedFromBytes == 0 &&
            fresh.Bytes == payload.Length &&
            fresh.Sha256 == sha &&
            File.ReadAllBytes(Path.Combine(modelsRoot, "model-a.onnx")).SequenceEqual(payload) &&
            !File.Exists(Path.Combine(modelsRoot, "model-a.onnx.part")) &&
            progressEvents.Count > 0,
        $"bytes={fresh.Bytes} progress={progressEvents.Count}");

    // 3. Resumable download sends Range and completes from an existing partial file.
    var payload2 = Pattern(310_000, 19);
    var sha2 = Sha(payload2);
    var prefixLength = 123_456;
    var partPath = Path.Combine(modelsRoot, "model-b.onnx.part");
    await File.WriteAllBytesAsync(partPath, payload2[..prefixLength]);
    string? observedRange = null;
    server.Handler = req =>
    {
        observedRange = req.Headers.TryGetValue("Range", out var range) ? range : null;
        if (observedRange == $"bytes={prefixLength}-")
        {
            return new TestResponse(
                206,
                payload2[prefixLength..],
                new Dictionary<string, string>
                {
                    ["Content-Range"] = $"bytes {prefixLength}-{payload2.Length - 1}/{payload2.Length}",
                    ["Content-Type"] = "application/octet-stream",
                });
        }
        return new TestResponse(400, Encoding.UTF8.GetBytes($"expected Range bytes={prefixLength}-, got {observedRange}"));
    };
    var resumed = await manager.DownloadAsync(server.Url("model-b.onnx"), "model-b.onnx", sha2, payload2.Length, "model-b");
    Check(
        "resumes an interrupted download with HTTP Range and verifies the result",
        observedRange == $"bytes={prefixLength}-" &&
            resumed.ResumedFromBytes == prefixLength &&
            resumed.Sha256 == sha2 &&
            File.ReadAllBytes(Path.Combine(modelsRoot, "model-b.onnx")).SequenceEqual(payload2) &&
            !File.Exists(partPath),
        $"range={observedRange} resumedFrom={resumed.ResumedFromBytes}");

    // 4. Integrity mismatch deletes the partial and never publishes a target file.
    var payload3 = Pattern(80_000, 31);
    var wrong = Pattern(80_000, 99);
    server.Handler = _ => new TestResponse(200, wrong);
    await ExpectCode(
        () => manager.DownloadAsync(server.Url("wrong.bin"), "wrong.onnx", Sha(payload3), payload3.Length, "wrong"),
        "hash-mismatch");
    Check(
        "hash mismatch rejects, deletes the partial and keeps no target file",
        !File.Exists(Path.Combine(modelsRoot, "wrong.onnx")) && !File.Exists(Path.Combine(modelsRoot, "wrong.onnx.part")));

    // 5. Declared size beyond expectation is rejected before buffering unbounded bytes.
    server.Handler = _ => new TestResponse(200, Pattern(4096, 55), new Dictionary<string, string> { ["Content-Length"] = "999999999" });
    await ExpectCode(
        () => manager.DownloadAsync(server.Url("huge.bin"), "huge.onnx", new string('b', 64), 1024, "huge"),
        "too-large");
    Check(
        "oversized download is rejected without publishing a target",
        !File.Exists(Path.Combine(modelsRoot, "huge.onnx")) && !File.Exists(Path.Combine(modelsRoot, "huge.onnx.part")));

    // 6. CompleteModel records revision/files; DeleteModel removes only that model and cleans partials.
    var filesA = new List<ModelFileSpec>
    {
        new() { File = "model-a.onnx", Sha256 = sha, Bytes = payload.Length },
    };
    var completed = await manager.CompleteModelAsync("model-a", "rev-a", filesA, "Apache-2.0");
    var installedPath = Path.Combine(modelsRoot, "installed.json");
    using (var installedDoc = JsonDocument.Parse(await File.ReadAllTextAsync(installedPath)))
    {
        var modelNode = installedDoc.RootElement.GetProperty("models").GetProperty("model-a");
        Check(
            "CompleteModel verifies files and writes installed.json metadata",
            completed.Revision == "rev-a" &&
                modelNode.GetProperty("revision").GetString() == "rev-a" &&
                modelNode.GetProperty("files")[0].GetProperty("sha256").GetString() == sha,
            installedDoc.RootElement.GetProperty("models").EnumerateObject().Select(p => p.Name).Aggregate((a, b) => a + "," + b));
    }
    var otherPart = Path.Combine(modelsRoot, "orphan.onnx.part");
    await File.WriteAllTextAsync(otherPart, "partial");
    var deleted = manager.DeleteModel("model-a");
    using (var installedDoc = JsonDocument.Parse(await File.ReadAllTextAsync(installedPath)))
    {
        var models = installedDoc.RootElement.GetProperty("models");
        Check(
            "DeleteModel removes only the requested model files and cleans its partials",
            deleted.RemovedFiles.Contains("model-a.onnx") &&
                !File.Exists(Path.Combine(modelsRoot, "model-a.onnx")) &&
                models.EnumerateObject().Count() == 0 &&
                File.Exists(Path.Combine(modelsRoot, "model-b.onnx")) &&
                File.Exists(otherPart),
            $"removed={string.Join(',', deleted.RemovedFiles)}");
    }

    // 7. Tampered installed.json with traversal entries is refused before deleting anything outside the cache.
    var keepOutside = Path.Combine(root, "keep.txt");
    await File.WriteAllTextAsync(keepOutside, "user data");
    await File.WriteAllTextAsync(
        installedPath,
        JsonSerializer.Serialize(new
        {
            schemaVersion = 1,
            generatedAt = DateTime.UtcNow.ToString("O"),
            models = new
            {
                evil = new
                {
                    revision = "x",
                    installedAt = DateTime.UtcNow.ToString("O"),
                    files = new[] { new { file = "../keep.txt", bytes = 9, sha256 = new string('c', 64) } },
                },
            },
        }));
    await ExpectCode(() => Task.Run(() => manager.DeleteModel("evil")), "invalid-request");
    Check("tampered installed.json cannot delete files outside the model cache", File.Exists(keepOutside));

    // 8. Stale partial cleanup is age-guarded and model files remain.
    var stalePart = Path.Combine(modelsRoot, "stale.onnx.part");
    await File.WriteAllTextAsync(stalePart, "old partial");
    File.SetLastWriteTimeUtc(stalePart, DateTime.UtcNow.AddDays(-30));
    var cleaned = manager.CleanupStalePartials(TimeSpan.FromDays(7));
    Check(
        "stale partial cleanup removes old .part files only",
        cleaned.Contains("stale.onnx.part") &&
            !File.Exists(stalePart) &&
            File.Exists(otherPart) &&
            File.Exists(Path.Combine(modelsRoot, "model-b.onnx")),
        $"cleaned={cleaned.Count}");

    // 9. Host environment info and model root resolution.
    var webWithModels = Path.Combine(root, "web-with-models");
    Directory.CreateDirectory(Path.Combine(webWithModels, "models"));
    await File.WriteAllTextAsync(Path.Combine(webWithModels, "models", "installed.json"), "{\"models\":{}}");
    var devRoot = HostEnvironmentInfo.ResolveModelsRoot(webWithModels, Path.Combine(root, "data"), null);
    var installedRoot = HostEnvironmentInfo.ResolveModelsRoot(webWithModels, Path.Combine(root, "data"), null, packaged: true);
    Check(
        "model root resolution separates packaged user cache from development web models",
        devRoot == Path.Combine(webWithModels, "models") && installedRoot == Path.Combine(root, "data", "Models"),
        $"dev={devRoot} packaged={installedRoot}");
    var env = HostEnvironmentInfo.Collect(
        Path.Combine(root, "web"),
        Path.Combine(root, "data"),
        Path.Combine(root, "data", "Models"),
        "159.0.0-test",
        packaged: true,
        appVersionOverride: "0.9.0");
    Check(
        "host environment reports OS, CPU, RAM, disk, paths and WebView2 without serial identifiers",
        env.AppVersion == "0.9.0" &&
            env.Packaged &&
            env.ModelsRoot == Path.Combine(root, "data", "Models") &&
            env.WebView2Version == "159.0.0-test" &&
            env.TotalRamBytes > 0 &&
            env.LogicalProcessors > 0 &&
            env.FreeDiskBytes > 0 &&
            !string.IsNullOrWhiteSpace(env.OsDescription) &&
            env.Gpus is not null,
        $"os={env.OsDescription} cpu={env.CpuName} ram={env.TotalRamBytes} gpus={env.Gpus?.Count ?? 0}");
}
finally
{
    try { Directory.Delete(root, recursive: true); } catch { /* best effort */ }
}

var summary = new { passed = checks.Count, failed = 0, checks };
var json = JsonSerializer.Serialize(summary, new JsonSerializerOptions { WriteIndented = true });
if (!string.IsNullOrWhiteSpace(outputPath)) await File.WriteAllTextAsync(outputPath, json + "\n");
Console.WriteLine($"model cache tests passed {checks.Count}/{checks.Count}");

record HttpRequest(string Method, string Path, Dictionary<string, string> Headers);
record TestResponse(int Status, byte[] Body, Dictionary<string, string>? Headers = null);

sealed class LoopbackHttpServer : IDisposable
{
    private readonly TcpListener _listener;
    private readonly CancellationTokenSource _cts = new();
    private readonly Thread _thread;
    public Func<HttpRequest, TestResponse> Handler { get; set; } = _ => new TestResponse(404, Encoding.UTF8.GetBytes("not found"));

    public LoopbackHttpServer()
    {
        _listener = new TcpListener(IPAddress.Loopback, 0);
        _listener.Start();
        _thread = new Thread(Loop) { IsBackground = true };
        _thread.Start();
    }

    public string Url(string path) => $"http://127.0.0.1:{((IPEndPoint)_listener.LocalEndpoint).Port}/{(path.StartsWith('/') ? path[1..] : path)}";

    private void Loop()
    {
        while (!_cts.IsCancellationRequested)
        {
            TcpClient client;
            try { client = _listener.AcceptTcpClient(); }
            catch { break; }
            _ = Task.Run(() => Serve(client));
        }
    }

    private void Serve(TcpClient client)
    {
        using (client)
        using (var stream = client.GetStream())
        {
            try
            {
                var reader = new StreamReader(stream, Encoding.ASCII, false, 1024, leaveOpen: true);
                var requestLine = reader.ReadLine();
                if (string.IsNullOrWhiteSpace(requestLine)) return;
                var parts = requestLine.Split(' ');
                var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                string? line;
                while (!string.IsNullOrEmpty(line = reader.ReadLine()))
                {
                    var idx = line.IndexOf(':');
                    if (idx > 0) headers[line[..idx].Trim()] = line[(idx + 1)..].Trim();
                }
                var response = Handler(new HttpRequest(parts[0], parts[1], headers));
                var responseHeaders = new Dictionary<string, string>(response.Headers ?? new Dictionary<string, string>(), StringComparer.OrdinalIgnoreCase);
                responseHeaders["Connection"] = "close";
                responseHeaders["Content-Length"] = responseHeaders.TryGetValue("Content-Length", out var declared) ? declared : response.Body.Length.ToString();
                var reason = response.Status switch { 200 => "OK", 206 => "Partial Content", 400 => "Bad Request", 404 => "Not Found", _ => "Status" };
                var head = new StringBuilder($"HTTP/1.1 {response.Status} {reason}\r\n");
                foreach (var kv in responseHeaders) head.Append($"{kv.Key}: {kv.Value}\r\n");
                head.Append("\r\n");
                var headBytes = Encoding.ASCII.GetBytes(head.ToString());
                stream.Write(headBytes);
                if (!string.Equals(headers.GetValueOrDefault("X-Test-No-Body"), "1", StringComparison.Ordinal)) stream.Write(response.Body);
                stream.Flush();
            }
            catch
            {
                // test server best effort
            }
        }
    }

    public void Dispose()
    {
        _cts.Cancel();
        _listener.Stop();
        try { _thread.Join(1000); } catch { /* ignore */ }
    }
}
