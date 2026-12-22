using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.Json;
using FabPoser.Desktop;

static string? Arg(string[] args, string name)
{
    var i = Array.IndexOf(args, name);
    return i >= 0 && i + 1 < args.Length ? args[i + 1] : null;
}

var baseUrl = Arg(args, "--base-url") ?? throw new InvalidOperationException("--base-url required");
var wrongHostUrl = Arg(args, "--wrong-host-url") ?? throw new InvalidOperationException("--wrong-host-url required");
var expiredUrl = Arg(args, "--expired-url") ?? throw new InvalidOperationException("--expired-url required");
var untrustedUrl = Arg(args, "--untrusted-url") ?? throw new InvalidOperationException("--untrusted-url required");
var caPem = Arg(args, "--ca-pem") ?? throw new InvalidOperationException("--ca-pem required");
var pin = Arg(args, "--pin") ?? throw new InvalidOperationException("--pin required");
var outputPath = Arg(args, "--output");
var ca = X509Certificate2.CreateFromPem(File.Exists(caPem) ? File.ReadAllText(caPem) : caPem);
var roots = new X509Certificate2Collection { ca };
var checks = new List<object>();
void Check(string name, bool pass, string detail = "")
{
    checks.Add(new { name, pass, detail });
    Console.WriteLine($"{(pass ? "ok  " : "FAIL")} {name}{(detail.Length > 0 ? " - " + detail : "")}");
    if (!pass) throw new InvalidOperationException($"CHECK FAILED: {name} {detail}");
}
string Describe(Exception? ex) => ex is null ? "none" : ex is NativeTlsException n ? $"{n.Code}:{n.Message}" : ex.GetType().Name + ":" + ex.Message;
async Task<NativeTlsException?> ExpectFailure(Func<Task> action)
{
    try { await action(); return null; }
    catch (NativeTlsException ex) { return ex; }
    catch (Exception ex) { throw new InvalidOperationException("Unexpected exception type: " + ex); }
}

// 1. Correct pin + standard chain validation against controlled CA.
var ok = await NativeTlsTransport.SendAsync(new NativeTlsRequest { Url = baseUrl + "/v1/health", Method = "GET", PinSha256 = pin, TimeoutMs = 10000 }, roots);
Check("native TLS accepts matching leaf pin and controlled chain", ok.StatusCode == 200 && Encoding.UTF8.GetString(ok.Body).Contains("\"ok\":true") && ok.CertificatePinSha256 == pin, $"status={ok.StatusCode} pin={ok.CertificatePinSha256?[..12]}");

// 2. POST body + auth header forwarding; secrets are not logged/returned.
var body = Encoding.UTF8.GetBytes("native-tls-upload-body-" + new string('x', 2048));
var echo = await NativeTlsTransport.SendAsync(new NativeTlsRequest
{
    Url = baseUrl + "/v1/echo",
    Method = "POST",
    Body = body,
    PinSha256 = pin,
    Headers = new Dictionary<string, string>
    {
        ["Authorization"] = "Bearer test-secret-token",
        ["Content-Type"] = "application/octet-stream",
        ["X-FabPoser-Profile"] = "low",
        ["X-FabPoser-Endpoint-Id"] = "test-worker",
        ["X-FabPoser-Job-Id"] = "job-test-001",
        ["X-FabPoser-Request-Id"] = "req-test-0001",
        ["X-FabPoser-Timestamp"] = "1700000000000",
    },
    TimeoutMs = 10000,
}, roots);
var echoText = Encoding.UTF8.GetString(echo.Body);
Check(
    "native TLS streams request body and allowlisted private-compute headers",
    echo.StatusCode == 200 &&
        echoText.Contains($"\"bytes\":{body.Length}") &&
        echoText.Contains("\"authorized\":true") &&
        echoText.Contains("\"profile\":\"low\"") &&
        echoText.Contains("\"endpointId\":\"test-worker\"") &&
        echoText.Contains("\"jobId\":\"job-test-001\"") &&
        echoText.Contains("\"requestId\":\"req-test-0001\"") &&
        echoText.Contains("\"timestamp\":\"1700000000000\""),
    echoText[..Math.Min(220, echoText.Length)]);

// 3. Wrong pin must fail in the TLS callback.
var wrongPin = (pin[0] == 'f' ? '0' : 'f') + pin[1..];
var wrongPinErr = await ExpectFailure(() => NativeTlsTransport.SendAsync(new NativeTlsRequest { Url = baseUrl + "/v1/health", PinSha256 = wrongPin, TimeoutMs = 10000 }, roots));
Check("native TLS rejects changed certificate pin", wrongPinErr?.Code == "certificate-mismatch" && wrongPinErr.Message.Contains("pin-mismatch"), Describe(wrongPinErr));

// 4. Wrong hostname certificate signed by trusted CA.
var hostErr = await ExpectFailure(() => NativeTlsTransport.SendAsync(new NativeTlsRequest { Url = wrongHostUrl + "/v1/health", PinSha256 = pin, TimeoutMs = 10000 }, roots));
Check("native TLS rejects certificate hostname mismatch", hostErr?.Code == "certificate-mismatch" && hostErr.Message.Contains("hostname-mismatch"), Describe(hostErr));

// 5. Expired certificate signed by trusted CA.
var expErr = await ExpectFailure(() => NativeTlsTransport.SendAsync(new NativeTlsRequest { Url = expiredUrl + "/v1/health", TimeoutMs = 10000 }, roots));
Check("native TLS rejects expired certificate", expErr?.Code == "certificate-mismatch" && (expErr.Message.Contains("expired") || expErr.Message.Contains("untrusted")), Describe(expErr));

// 6. Untrusted self-signed issuer.
var untrustedErr = await ExpectFailure(() => NativeTlsTransport.SendAsync(new NativeTlsRequest { Url = untrustedUrl + "/v1/health", TimeoutMs = 10000 }, roots));
Check("native TLS rejects untrusted issuer", untrustedErr?.Code == "certificate-mismatch", Describe(untrustedErr));

// 7. Auth failure status preserved for caller mapping.
var auth = await NativeTlsTransport.SendAsync(new NativeTlsRequest { Url = baseUrl + "/v1/auth-check", PinSha256 = pin, TimeoutMs = 10000 }, roots);
Check("native TLS returns 401 for invalid credentials without requiring body read", auth.StatusCode == 401, $"status={auth.StatusCode}");

// 8. Cancellation.
using var cts = new CancellationTokenSource(250);
var cancelErr = await ExpectFailure(() => NativeTlsTransport.SendAsync(new NativeTlsRequest { Url = baseUrl + "/v1/slow", PinSha256 = pin, TimeoutMs = 10000 }, roots, cts.Token));
Check("native TLS cancellation aborts an in-flight request", cancelErr?.Code == "cancelled", Describe(cancelErr));

// 9. Explicit timeout.
var timeoutErr = await ExpectFailure(() => NativeTlsTransport.SendAsync(new NativeTlsRequest { Url = baseUrl + "/v1/slow", PinSha256 = pin, TimeoutMs = 300 }, roots));
Check("native TLS timeout aborts an in-flight request", timeoutErr?.Code == "timeout", Describe(timeoutErr));

// 10. Response size cap.
var largeErr = await ExpectFailure(() => NativeTlsTransport.SendAsync(new NativeTlsRequest { Url = baseUrl + "/v1/large", PinSha256 = pin, MaxResponseBytes = 1024, TimeoutMs = 10000 }, roots));
Check("native TLS bounds response bytes", largeErr?.Code == "response-too-large", Describe(largeErr));

// 11. Redirects are not followed.
var redirect = await NativeTlsTransport.SendAsync(new NativeTlsRequest { Url = baseUrl + "/v1/redirect", PinSha256 = pin, TimeoutMs = 10000 }, roots);
Check("native TLS refuses to follow redirects", redirect.StatusCode == 302 && !redirect.Headers.ContainsKey("Location-Followed"), $"status={redirect.StatusCode}");

// 12. Plain HTTP rejected.
var httpErr = await ExpectFailure(() => NativeTlsTransport.SendAsync(new NativeTlsRequest { Url = "http://127.0.0.1:1/v1/health" }));
Check("native TLS refuses non-HTTPS URL", httpErr?.Code == "invalid-request", Describe(httpErr));

// 13. Atomic ProjectFileWriter: failed stream preserves previous file and removes temp.
var tmpDir = Path.Combine(Path.GetTempPath(), "fabposer-native-tls-test-" + Guid.NewGuid().ToString("N"));
Directory.CreateDirectory(tmpDir);
var destination = Path.Combine(tmpDir, "project.fabposer");
var previous = Encoding.UTF8.GetBytes("previous-valid-project");
await File.WriteAllBytesAsync(destination, previous);
var failing = new FailingStream(Encoding.UTF8.GetBytes("new-partial-data"));
var writeErr = await ExpectFailure(async () =>
{
    try { await ProjectFileWriter.WriteAtomicAsync(failing, destination); }
    catch (IOException ex) { throw new NativeTlsException("io-error", ex.Message, null, ex); }
});
var preserved = await File.ReadAllBytesAsync(destination);
var tempFiles = Directory.GetFiles(tmpDir, ".*.tmp");
Check("atomic writer failure preserves previous project and removes temp file", writeErr is not null && preserved.AsSpan().SequenceEqual(previous) && tempFiles.Length == 0, $"temp={tempFiles.Length}");
var newBytes = Encoding.UTF8.GetBytes("new-valid-project");
var written = await ProjectFileWriter.WriteAtomicAsync(new MemoryStream(newBytes), destination);
Check("atomic writer replaces destination only after complete stream", written == newBytes.Length && (await File.ReadAllBytesAsync(destination)).AsSpan().SequenceEqual(newBytes), $"written={written}");
var truncated = Encoding.UTF8.GetBytes("short");
var truncErr = await ExpectFailure(async () =>
{
    try { await ProjectFileWriter.WriteAtomicAsync(new MemoryStream(truncated), destination, default, expectedBytes: newBytes.Length + 10); }
    catch (IOException ex) { throw new NativeTlsException("io-error", ex.Message, null, ex); }
});
var afterTrunc = await File.ReadAllBytesAsync(destination);
var tempFilesAfterTrunc = Directory.GetFiles(tmpDir, ".*.tmp");
Check("atomic writer rejects truncated stream before replacing previous project", truncErr is not null && afterTrunc.AsSpan().SequenceEqual(newBytes) && tempFilesAfterTrunc.Length == 0, $"temp={tempFilesAfterTrunc.Length}");
Directory.Delete(tmpDir, true);

var result = new { generatedAt = DateTime.UtcNow.ToString("O"), passed = checks.Count, failed = 0, checks };
var json = JsonSerializer.Serialize(result, new JsonSerializerOptions { WriteIndented = true });
if (!string.IsNullOrWhiteSpace(outputPath))
{
    Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(outputPath))!);
    await File.WriteAllTextAsync(outputPath, json + "\n");
}
Console.WriteLine($"NATIVE_TLS_CHECKS_PASSED {checks.Count}");

sealed class FailingStream : Stream
{
    private readonly byte[] _data;
    private int _pos;
    public FailingStream(byte[] data) => _data = data;
    public override bool CanRead => true;
    public override bool CanSeek => false;
    public override bool CanWrite => false;
    public override long Length => throw new NotSupportedException();
    public override long Position { get => _pos; set => throw new NotSupportedException(); }
    public override void Flush() { }
    public override int Read(byte[] buffer, int offset, int count)
    {
        if (_pos >= _data.Length) throw new IOException("Simulated mid-stream disk/source failure.");
        var n = Math.Min(count, _data.Length - _pos);
        Array.Copy(_data, _pos, buffer, offset, n);
        _pos += n;
        return n;
    }
    public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
    {
        if (_pos >= _data.Length) throw new IOException("Simulated mid-stream disk/source failure.");
        var n = Math.Min(buffer.Length, _data.Length - _pos);
        _data.AsSpan(_pos, n).CopyTo(buffer.Span);
        _pos += n;
        return ValueTask.FromResult(n);
    }
    public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
    public override void SetLength(long value) => throw new NotSupportedException();
    public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
}
