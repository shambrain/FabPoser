using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Security;
using System.Security.Authentication;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;

namespace FabPoser.Desktop;

public sealed class NativeTlsRequest
{
    public string Method { get; set; } = "GET";
    public string Url { get; set; } = string.Empty;
    public Dictionary<string, string> Headers { get; set; } = new(StringComparer.OrdinalIgnoreCase);
    public byte[]? Body { get; set; }
    /// <summary>Optional explicit body length when Body reuses a larger pooled/stream buffer.</summary>
    public int BodyLength { get; set; } = -1;
    public string? PinSha256 { get; set; }
    public int TimeoutMs { get; set; } = 30_000;
    public int MaxResponseBytes { get; set; } = 8 * 1024 * 1024;
}

public sealed class NativeTlsResponse
{
    public int StatusCode { get; set; }
    public Dictionary<string, string> Headers { get; set; } = new(StringComparer.OrdinalIgnoreCase);
    public byte[] Body { get; set; } = Array.Empty<byte>();
    public string? CertificatePinSha256 { get; set; }
    /// <summary>Response bytes reserved from the supplied aggregate memory budget; caller must release.</summary>
    public long MemoryReservedBytes { get; set; }
}

/// <summary>
/// Thread-safe aggregate memory reservation for concurrent native TLS request
/// and response bodies. Every successful reserve must be released exactly once;
/// releasing more than was reserved fails loudly instead of leaking silently.
/// </summary>
public sealed class NativeTlsMemoryBudget
{
    private readonly object _lock = new();
    private readonly long _limitBytes;
    private long _reservedBytes;

    public NativeTlsMemoryBudget(long limitBytes)
    {
        if (limitBytes <= 0) throw new ArgumentOutOfRangeException(nameof(limitBytes), "Memory budget must be positive.");
        _limitBytes = limitBytes;
    }

    public long LimitBytes => _limitBytes;
    public long ReservedBytes
    {
        get
        {
            lock (_lock) return _reservedBytes;
        }
    }

    public bool TryReserve(long bytes)
    {
        if (bytes < 0) throw new ArgumentOutOfRangeException(nameof(bytes), "Reservation cannot be negative.");
        if (bytes == 0) return true;
        lock (_lock)
        {
            if (bytes > _limitBytes - _reservedBytes) return false;
            _reservedBytes += bytes;
            return true;
        }
    }

    public void Release(long bytes)
    {
        if (bytes < 0) throw new ArgumentOutOfRangeException(nameof(bytes), "Release cannot be negative.");
        if (bytes == 0) return;
        lock (_lock)
        {
            if (bytes > _reservedBytes)
                throw new InvalidOperationException("Native TLS memory budget release exceeds the reserved amount.");
            _reservedBytes -= bytes;
        }
    }
}

public sealed class NativeTlsException : Exception
{
    public string Code { get; }
    public int? Status { get; }

    public NativeTlsException(string code, string message, int? status = null, Exception? inner = null)
        : base(message, inner)
    {
        Code = code;
        Status = status;
    }
}

/// <summary>
/// Native HTTPS transport used by the desktop host for paired private compute.
/// Standard certificate-chain and hostname validation stays enabled; a configured
/// leaf certificate DER SHA-256 pin is enforced inside the TLS validation callback
/// (never in JavaScript). Redirects, cookies, auto-decompression and unbounded
/// bodies are disabled. Test-only custom trust roots are restricted to loopback
/// test servers; remote compute endpoints always use OS trust.
/// </summary>
public static class NativeTlsTransport
{
    public const int MaxRequestBytes = 128 * 1024 * 1024;
    public const int MaxResponseBytesLimit = 32 * 1024 * 1024;
    private static readonly HashSet<string> AllowedHeaders = new(StringComparer.OrdinalIgnoreCase)
    {
        "Authorization", "Accept", "Content-Type", "X-FabPoser-Profile", "X-FabPoser-After-Event",
        "X-FabPoser-Endpoint-Id", "X-FabPoser-Job-Id", "X-FabPoser-Request-Id", "X-FabPoser-Timestamp",
    };

    public static async Task<NativeTlsResponse> SendAsync(
        NativeTlsRequest request,
        X509Certificate2Collection? testTrustRoots = null,
        CancellationToken cancellationToken = default,
        NativeTlsMemoryBudget? memoryBudget = null)
    {
        if (request is null) throw new NativeTlsException("invalid-request", "Request is missing.");
        if (!Uri.TryCreate(request.Url, UriKind.Absolute, out var uri) || uri.Scheme != Uri.UriSchemeHttps)
            throw new NativeTlsException("invalid-request", "Native TLS transport requires an absolute HTTPS URL.");
        if (!string.IsNullOrEmpty(uri.UserInfo) || uri.Fragment.Length > 0)
            throw new NativeTlsException("invalid-request", "Native TLS URL must not contain credentials or fragments.");
        if (uri.AbsoluteUri.Length > 1024 || uri.AbsolutePath.Length > 512 || uri.AbsolutePath.Contains("..", StringComparison.Ordinal) ||
            uri.AbsolutePath.Contains('\\') || uri.Query.Length > 256)
            throw new NativeTlsException("invalid-request", "Native TLS URL path is not part of the bounded private-compute contract.");
        if (!uri.AbsolutePath.StartsWith("/v1/", StringComparison.Ordinal))
            throw new NativeTlsException("invalid-request", "Native TLS transport only permits /v1/ private-compute paths.");
        var method = (request.Method ?? string.Empty).ToUpperInvariant();
        if (method != "GET" && method != "POST" && method != "DELETE")
            throw new NativeTlsException("invalid-request", "Native TLS HTTP method is not allowed.");
        var bodyLength = request.Body is null ? 0 : request.BodyLength >= 0 ? request.BodyLength : request.Body.Length;
        if (request.Body is { } requestBody && (bodyLength < 0 || bodyLength > requestBody.Length || bodyLength > MaxRequestBytes))
            throw new NativeTlsException("invalid-request", "Native TLS request body length is invalid or exceeds the upload limit.");
        var maxResponse = request.MaxResponseBytes <= 0 ? 2 * 1024 * 1024 : Math.Min(request.MaxResponseBytes, MaxResponseBytesLimit);
        var timeoutMs = Math.Clamp(request.TimeoutMs <= 0 ? 30_000 : request.TimeoutMs, 250, 300_000);
        string? pin = null;
        if (!string.IsNullOrWhiteSpace(request.PinSha256))
        {
            var normalized = request.PinSha256.Trim().ToLowerInvariant();
            if (normalized.Length != 64 || !normalized.All(c => (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f')))
                throw new NativeTlsException("invalid-request", "Certificate pin must be a lowercase 64-hex SHA-256.");
            pin = normalized;
        }
        var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        if (request.Headers is not null)
        {
            if (request.Headers.Count > 16) throw new NativeTlsException("invalid-request", "Too many request headers.");
            foreach (var (key, value) in request.Headers)
            {
                if (!AllowedHeaders.Contains(key) || value.Length > 4096 || value.Contains('\r') || value.Contains('\n'))
                    throw new NativeTlsException("invalid-request", "Request header is not permitted by the native transport.");
                headers[key] = value;
            }
        }

        string? validationReason = null;
        string? observedPin = null;
        var handler = new SocketsHttpHandler
        {
            AllowAutoRedirect = false,
            UseCookies = false,
            UseProxy = false,
            AutomaticDecompression = DecompressionMethods.None,
            ConnectTimeout = TimeSpan.FromSeconds(10),
            PooledConnectionLifetime = TimeSpan.FromMinutes(2),
            MaxResponseHeadersLength = 64,
            MaxConnectionsPerServer = 4,
        };
        handler.SslOptions.RemoteCertificateValidationCallback = (_, cert, chain, errors) =>
        {
            if (cert is null || chain is null)
            {
                validationReason = "missing-certificate";
                return false;
            }
            var leaf = cert as X509Certificate2 ?? new X509Certificate2(cert);
            if (errors.HasFlag(SslPolicyErrors.RemoteCertificateNotAvailable) || errors.HasFlag(SslPolicyErrors.RemoteCertificateNameMismatch))
            {
                validationReason = errors.HasFlag(SslPolicyErrors.RemoteCertificateNameMismatch) ? "hostname-mismatch" : "missing-certificate";
                return false;
            }
            if (testTrustRoots is { Count: > 0 } && uri.IsLoopback)
            {
                using var customChain = new X509Chain();
                customChain.ChainPolicy.TrustMode = X509ChainTrustMode.CustomRootTrust;
                customChain.ChainPolicy.CustomTrustStore.AddRange(testTrustRoots);
                customChain.ChainPolicy.RevocationMode = X509RevocationMode.NoCheck;
                customChain.ChainPolicy.VerificationFlags = X509VerificationFlags.NoFlag;
                foreach (var element in chain.ChainElements)
                {
                    try { customChain.ChainPolicy.ExtraStore.Add(element.Certificate); } catch { /* ignore duplicates */ }
                }
                if (!customChain.Build(leaf))
                {
                    validationReason = customChain.ChainStatus.Any(s => s.Status == X509ChainStatusFlags.NotTimeValid) ? "expired-or-not-yet-valid" : "untrusted-issuer";
                    return false;
                }
            }
            else if (errors != SslPolicyErrors.None)
            {
                validationReason = errors.HasFlag(SslPolicyErrors.RemoteCertificateChainErrors) ? "untrusted-issuer-or-expired" : "tls-validation-failed";
                return false;
            }
            observedPin = Convert.ToHexString(SHA256.HashData(leaf.RawData)).ToLowerInvariant();
            if (pin is not null)
            {
                var expected = Convert.FromHexString(pin);
                var actual = SHA256.HashData(leaf.RawData);
                if (!CryptographicOperations.FixedTimeEquals(expected, actual))
                {
                    validationReason = "pin-mismatch";
                    return false;
                }
            }
            return true;
        };

        using var client = new HttpClient(handler) { Timeout = Timeout.InfiniteTimeSpan };
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        linked.CancelAfter(timeoutMs);
        using var message = new HttpRequestMessage(new HttpMethod(method), uri);
        foreach (var (key, value) in headers)
        {
            if (string.Equals(key, "Content-Type", StringComparison.OrdinalIgnoreCase)) continue;
            message.Headers.TryAddWithoutValidation(key, value);
        }
        if (request.Body is not null)
        {
            var content = new ByteArrayContent(request.Body, 0, bodyLength);
            if (headers.TryGetValue("Content-Type", out var contentType))
                content.Headers.TryAddWithoutValidation("Content-Type", contentType);
            message.Content = content;
        }
        long responseReserved = 0;
        try
        {
            using var response = await client.SendAsync(message, HttpCompletionOption.ResponseHeadersRead, linked.Token);
            var responseHeaders = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (var header in response.Headers)
                responseHeaders[header.Key] = string.Join(",", header.Value);
            foreach (var header in response.Content.Headers)
                responseHeaders[header.Key] = string.Join(",", header.Value);
            var declared = response.Content.Headers.ContentLength;
            if (declared is > 0 && declared > maxResponse)
                throw new NativeTlsException("response-too-large", "Native TLS response exceeds the configured byte limit.");
            await using var stream = await response.Content.ReadAsStreamAsync(linked.Token);
            const int responseChunkSize = 65536;
            if (memoryBudget is not null && !memoryBudget.TryReserve(responseChunkSize))
                throw new NativeTlsException("response-too-large", "Native TLS concurrent response memory exceeds the configured aggregate limit.");
            responseReserved += responseChunkSize;
            using var buffer = new MemoryStream();
            var chunk = new byte[responseChunkSize];
            long total = 0;
            int read;
            while ((read = await stream.ReadAsync(chunk.AsMemory(0, chunk.Length), linked.Token)) > 0)
            {
                if (total + read > maxResponse)
                    throw new NativeTlsException("response-too-large", "Native TLS response exceeds the configured byte limit.");
                var needed = (int)Math.Min(maxResponse, Math.Max(total + read, buffer.Capacity == 0 ? responseChunkSize : (long)buffer.Capacity * 2));
                var growth = needed - buffer.Capacity;
                if (growth > 0)
                {
                    // Account the actual growing backing array before allocating it;
                    // MemoryStream doubling and ToArray copies are both reserved.
                    if (memoryBudget is not null && !memoryBudget.TryReserve(growth))
                        throw new NativeTlsException("response-too-large", "Native TLS concurrent response memory exceeds the configured aggregate limit.");
                    responseReserved += growth;
                    buffer.Capacity = needed;
                }
                buffer.Write(chunk, 0, read);
                total += read;
            }
            if (memoryBudget is not null && !memoryBudget.TryReserve(total))
                throw new NativeTlsException("response-too-large", "Native TLS concurrent response memory exceeds the configured aggregate limit.");
            responseReserved += total;
            var body = buffer.ToArray();
            // Bounded base64/JSON chunk transfer overhead while the response is
            // marshalled through WebView2; callers release it after final reply.
            var encodingOverhead = ((total + 2) / 3) * 4 + 4096;
            if (memoryBudget is not null && !memoryBudget.TryReserve(encodingOverhead))
                throw new NativeTlsException("response-too-large", "Native TLS concurrent response memory exceeds the configured aggregate limit.");
            responseReserved += encodingOverhead;
            return new NativeTlsResponse
            {
                StatusCode = (int)response.StatusCode,
                Headers = responseHeaders,
                Body = body,
                CertificatePinSha256 = observedPin,
                MemoryReservedBytes = responseReserved,
            };
        }
        catch (NativeTlsException)
        {
            if (responseReserved > 0) memoryBudget?.Release(responseReserved);
            throw;
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            if (responseReserved > 0) memoryBudget?.Release(responseReserved);
            throw new NativeTlsException("cancelled", "Native TLS request was cancelled.");
        }
        catch (OperationCanceledException ex)
        {
            if (responseReserved > 0) memoryBudget?.Release(responseReserved);
            throw new NativeTlsException("timeout", "Native TLS request timed out.", null, ex);
        }
        catch (HttpRequestException ex)
        {
            if (responseReserved > 0) memoryBudget?.Release(responseReserved);
            var reason = validationReason ?? "network-error";
            if (validationReason is not null || ex.InnerException is AuthenticationException)
            {
                var code = validationReason == "pin-mismatch" ? "certificate-mismatch" : "certificate-mismatch";
                throw new NativeTlsException(code, $"Native TLS certificate validation failed ({reason}).", null, ex);
            }
            throw new NativeTlsException("network-error", "Native TLS request failed before a response.", null, ex);
        }
        catch
        {
            if (responseReserved > 0) memoryBudget?.Release(responseReserved);
            throw;
        }
    }
}
