using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.AccessControl;
using System.Security.Authentication;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Security.Principal;
using System.Text;
using System.Text.Json;
using FabPoser.Desktop;

static string? Arg(string[] args, string name)
{
    var i = Array.IndexOf(args, name);
    return i >= 0 && i + 1 < args.Length ? args[i + 1] : null;
}

var outputPath = Arg(args, "--output");
var checks = new List<object>();
void Check(string name, bool pass, string detail = "")
{
    checks.Add(new { name, pass, detail });
    Console.WriteLine($"{(pass ? "ok  " : "FAIL")} {name}{(detail.Length > 0 ? " - " + detail : "")}");
    if (!pass) throw new InvalidOperationException($"CHECK FAILED: {name} {detail}");
}
static bool Throws<T>(Action action) where T : Exception
{
    try
    {
        action();
        return false;
    }
    catch (T)
    {
        return true;
    }
}

// 1. Aggregate TLS memory budget controls reservation, release and overflow.
{
    var budget = new NativeTlsMemoryBudget(100);
    Check(
        "TLS budget reserves within limit and rejects overflow",
        budget.TryReserve(60) && !budget.TryReserve(50) && budget.ReservedBytes == 60 && budget.TryReserve(40) && budget.ReservedBytes == 100,
        $"reserved={budget.ReservedBytes}");
    budget.Release(20);
    Check("TLS budget releases exact bytes", budget.ReservedBytes == 80 && budget.TryReserve(20), $"reserved={budget.ReservedBytes}");
    budget.Release(100);
    Check("TLS budget release cannot underflow / double release", budget.ReservedBytes == 0 && Throws<InvalidOperationException>(() => budget.Release(1)));
    Check("TLS budget rejects negative reservations/releases", Throws<ArgumentOutOfRangeException>(() => budget.TryReserve(-1)) && Throws<ArgumentOutOfRangeException>(() => budget.Release(-1)));
}

// 2. Concurrent reservations stay exact and leave no leaked bytes.
{
    var budget = new NativeTlsMemoryBudget(5000);
    var tasks = Enumerable.Range(0, 20).Select(_ => Task.Run(() => budget.TryReserve(500))).ToArray();
    var results = await Task.WhenAll(tasks);
    var successes = results.Count(x => x);
    Check("TLS budget concurrency admits exactly the bounded number of requests", successes == 10 && budget.ReservedBytes == 5000, $"success={successes} reserved={budget.ReservedBytes}");
    foreach (var result in results) if (result) budget.Release(500);
    Check("TLS budget concurrent releases return to zero", budget.ReservedBytes == 0, $"reserved={budget.ReservedBytes}");
}

// 2b. Real loopback TLS SendAsync reservations cover response growth/encoding and release cleanly.
{
    using var rsa = RSA.Create(2048);
    var request = new CertificateRequest("CN=127.0.0.1", rsa, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
    var sanBuilder = new SubjectAlternativeNameBuilder();
    sanBuilder.AddIpAddress(IPAddress.Loopback);
    request.CertificateExtensions.Add(sanBuilder.Build());
    request.CertificateExtensions.Add(new X509BasicConstraintsExtension(true, false, 0, true));
    using var ephemeralCert = request.CreateSelfSigned(DateTimeOffset.UtcNow.AddMinutes(-5), DateTimeOffset.UtcNow.AddMinutes(10));
    using var cert = X509CertificateLoader.LoadPkcs12(ephemeralCert.Export(X509ContentType.Pfx), null);
    var responseBody = new byte[180_000];
    new Random(42).NextBytes(responseBody);
    var listener = new TcpListener(IPAddress.Loopback, 0);
    listener.Start();
    var port = ((IPEndPoint)listener.LocalEndpoint).Port;
    var server = Task.Run(async () =>
    {
        for (var i = 0; i < 2; i++)
        {
            try
            {
                using var client = await listener.AcceptTcpClientAsync();
                using var ssl = new SslStream(client.GetStream(), false);
                await ssl.AuthenticateAsServerAsync(new SslServerAuthenticationOptions
                {
                    ServerCertificate = cert,
                    EnabledSslProtocols = SslProtocols.Tls12 | SslProtocols.Tls13,
                });
                var headers = new byte[4096];
                var headerBytes = await ssl.ReadAsync(headers);
                if (headerBytes <= 0) continue;
                var head = Encoding.ASCII.GetBytes($"HTTP/1.1 200 OK\r\nContent-Length: {responseBody.Length}\r\nConnection: close\r\n\r\n");
                await ssl.WriteAsync(head);
                await ssl.WriteAsync(responseBody);
                await ssl.FlushAsync();
            }
            catch
            {
                // Client may cancel a rejected response mid-stream.
            }
        }
    });
    try
    {
        var roots = new X509Certificate2Collection(cert);
        var okBudget = new NativeTlsMemoryBudget(2 * 1024 * 1024);
        var response = await NativeTlsTransport.SendAsync(
            new NativeTlsRequest { Method = "GET", Url = $"https://127.0.0.1:{port}/v1/budget-check", MaxResponseBytes = 512 * 1024 },
            roots,
            default,
            okBudget);
        var reserved = response.MemoryReservedBytes;
        var accountedPeak = reserved > response.Body.Length && okBudget.ReservedBytes == reserved;
        okBudget.Release(reserved);
        Check(
            "native TLS SendAsync reserves actual response growth + encoding and releases to zero",
            response.StatusCode == 200 && response.Body.AsSpan().SequenceEqual(responseBody) && accountedPeak && okBudget.ReservedBytes == 0,
            $"reserved={reserved} body={response.Body.Length} remaining={okBudget.ReservedBytes}");
        var tightBudget = new NativeTlsMemoryBudget(64 * 1024);
        var rejected = false;
        try
        {
            await NativeTlsTransport.SendAsync(
                new NativeTlsRequest { Method = "GET", Url = $"https://127.0.0.1:{port}/v1/budget-check", MaxResponseBytes = 512 * 1024 },
                roots,
                default,
                tightBudget);
        }
        catch (NativeTlsException ex)
        {
            rejected = ex.Code == "response-too-large";
        }
        Check(
            "native TLS SendAsync rejects responses exceeding aggregate budget and leaks no reservation",
            rejected && tightBudget.ReservedBytes == 0,
            $"rejected={rejected} remaining={tightBudget.ReservedBytes}");
    }
    finally
    {
        listener.Stop();
        await server;
    }
}

var root = Path.Combine(Path.GetTempPath(), "fabposer-security-test-" + Guid.NewGuid().ToString("N"));
Directory.CreateDirectory(root);
try
{
    // 3. Windows ACL enforcement: explicit least-privilege DACL and effective access.
    var privateDir = Path.Combine(root, "private");
    Directory.CreateDirectory(privateDir);
    var before = WindowsAcl.HasPrivateAcl(privateDir);
    WindowsAcl.EnsurePrivateDirectory(privateDir);
    var after = WindowsAcl.HasPrivateAcl(privateDir);
    var probe = Path.Combine(privateDir, "probe.txt");
    await File.WriteAllTextAsync(probe, "acl-probe");
    var probeText = await File.ReadAllTextAsync(probe);
    var acl = new DirectoryInfo(privateDir).GetAccessControl(AccessControlSections.Access);
    var rules = acl.GetAccessRules(true, true, typeof(SecurityIdentifier)).Cast<FileSystemAccessRule>().ToList();
    var broad = rules.Where(r =>
        r.AccessControlType == AccessControlType.Allow &&
        (r.IdentityReference.Equals(new SecurityIdentifier(WellKnownSidType.BuiltinUsersSid, null)) ||
         r.IdentityReference.Equals(new SecurityIdentifier(WellKnownSidType.WorldSid, null)))).ToList();
    Check(
        "Windows private directory ACL removes inherited broad access and remains usable",
        !before && after && acl.AreAccessRulesProtected && broad.Count == 0 && probeText == "acl-probe",
        $"protected={acl.AreAccessRulesProtected} rules={rules.Count} broad={broad.Count}");
    var fileInPrivate = Path.Combine(root, "not-a-directory.txt");
    await File.WriteAllTextAsync(fileInPrivate, "file");
    Check("Windows private directory fails closed when path is a file", Throws<IOException>(() => WindowsAcl.EnsurePrivateDirectory(fileInPrivate)));

    // 4. Native path safety: canonical containment, ADS, reserved names, directory target.
    var safeFile = NativePathSafety.ResolveContainedFile(root, "model.onnx", flatName: true);
    Check("path safety resolves flat contained file names", safeFile.StartsWith(root, StringComparison.OrdinalIgnoreCase) && Path.GetFileName(safeFile) == "model.onnx");
    var badNames = new[] { "../escape.onnx", "sub/model.onnx", "model.onnx:stream", "C:\\Windows\\model.onnx", "..\\escape.onnx", "model.onnx\0", "", "CON", "NUL.txt", "COM1", "LPT9.log", "aux.model" };
    Check(
        "path safety rejects traversal, absolute paths, ADS and invalid names",
        badNames.All(name => Throws<Exception>(() => NativePathSafety.ResolveContainedFile(root, name, flatName: true))),
        $"cases={badNames.Length}");
    Directory.CreateDirectory(Path.Combine(root, "blocked.onnx"));
    Check(
        "path safety rejects a directory where a managed file is expected",
        Throws<InvalidOperationException>(() => NativePathSafety.ResolveContainedFile(root, "blocked.onnx", flatName: true)));
    Check(
        "user-selected destination rejects ADS and existing directories",
        Throws<InvalidOperationException>(() => NativePathSafety.NormalizeUserSelectedFile(Path.Combine(root, "project.fabposer:ads"))) &&
            Throws<IOException>(() => NativePathSafety.NormalizeUserSelectedFile(privateDir)));

    // Reparse-point/junction rejection when the OS permits creating a directory junction.
    var target = Path.Combine(root, "target-dir");
    var junction = Path.Combine(root, "junction-dir");
    Directory.CreateDirectory(target);
    var mklink = Process.Start(new ProcessStartInfo
    {
        FileName = "cmd.exe",
        UseShellExecute = false,
        RedirectStandardOutput = true,
        RedirectStandardError = true,
        CreateNoWindow = true,
        ArgumentList = { "/c", "mklink", "/J", junction, target },
    });
    mklink?.WaitForExit(10000);
    var junctionCreated = Directory.Exists(junction) && (File.GetAttributes(junction) & FileAttributes.ReparsePoint) != 0;
    if (junctionCreated)
    {
        Check(
            "path safety refuses paths through a reparse-point junction",
            Throws<InvalidOperationException>(() =>
                NativePathSafety.ResolveContainedFile(junction, "inside.onnx", flatName: true)) &&
                Throws<InvalidOperationException>(() =>
                    NativePathSafety.EnsureNoReparsePoint(root, Path.Combine(junction, "inside.onnx"))));
        try { Directory.Delete(junction); } catch { /* best effort */ }
    }
    else
    {
        checks.Add(new { name = "path safety junction test unavailable on this host", pass = true, detail = "skipped: junction creation unavailable" });
        Console.WriteLine("skip path safety junction test unavailable on this host");
    }
}
finally
{
    try { Directory.Delete(root, recursive: true); } catch { /* best effort */ }
}

var summary = new { passed = checks.Count, failed = 0, checks };
var json = JsonSerializer.Serialize(summary, new JsonSerializerOptions { WriteIndented = true });
if (!string.IsNullOrWhiteSpace(outputPath)) await File.WriteAllTextAsync(outputPath, json + "\n");
Console.WriteLine($"security tests passed {checks.Count}/{checks.Count}");
