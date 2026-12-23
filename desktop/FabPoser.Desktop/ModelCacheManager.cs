using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace FabPoser.Desktop;

public sealed class ModelCacheException : Exception
{
    public string Code { get; }
    public ModelCacheException(string code, string message) : base(message) => Code = code;
}

public sealed class ModelDownloadProgress
{
    public long Loaded { get; init; }
    public long Total { get; init; }
}

public sealed class ModelFileSpec
{
    public string File { get; set; } = string.Empty;
    public string Sha256 { get; set; } = string.Empty;
    public long Bytes { get; set; }
}

public sealed class InstalledModelRecord
{
    public string ModelId { get; init; } = string.Empty;
    public string Revision { get; init; } = string.Empty;
    public string InstalledAt { get; init; } = string.Empty;
    public string? License { get; init; }
    public List<ModelFileSpec> Files { get; init; } = new();
}

public sealed class ModelDownloadResult
{
    public string FileName { get; init; } = string.Empty;
    public long Bytes { get; init; }
    public string Sha256 { get; init; } = string.Empty;
    public string Path { get; init; } = string.Empty;
    public long ResumedFromBytes { get; init; }
}

public sealed class ModelDeleteResult
{
    public string ModelId { get; init; } = string.Empty;
    public List<string> RemovedFiles { get; init; } = new();
}

public sealed class InstalledModelFileInfo
{
    public string File { get; init; } = string.Empty;
    public string Path { get; init; } = string.Empty;
    public long ExpectedBytes { get; init; }
    public long ActualBytes { get; init; }
    public bool Exists { get; init; }
    public string Sha256 { get; init; } = string.Empty;
}

public sealed class InstalledModelInfo
{
    public string ModelId { get; init; } = string.Empty;
    public string Revision { get; init; } = string.Empty;
    public string InstalledAt { get; init; } = string.Empty;
    public string License { get; init; } = string.Empty;
    public long TotalInstalledBytes { get; init; }
    public List<InstalledModelFileInfo> Files { get; init; } = new();
}

public sealed class PartialModelInfo
{
    public string File { get; init; } = string.Empty;
    public string Path { get; init; } = string.Empty;
    public long Bytes { get; init; }
    public bool HasVerifiedSidecar { get; init; }
    public long VerifiedBytes { get; init; }
}

public sealed class ModelLibraryInfo
{
    public string ModelsRoot { get; init; } = string.Empty;
    public string InstalledManifestPath { get; init; } = string.Empty;
    public long FreeDiskBytes { get; init; }
    public long TotalInstalledBytes { get; init; }
    public List<InstalledModelInfo> Models { get; init; } = new();
    public List<PartialModelInfo> Partials { get; init; } = new();
    public List<string> MetadataErrors { get; init; } = new();
}

public sealed class ModelVerificationFile
{
    public string File { get; init; } = string.Empty;
    public string Path { get; init; } = string.Empty;
    public string ExpectedSha256 { get; init; } = string.Empty;
    public string ActualSha256 { get; init; } = string.Empty;
    public long ExpectedBytes { get; init; }
    public long ActualBytes { get; init; }
    public bool Ok { get; init; }
    public string Error { get; init; } = string.Empty;
}

public sealed class ModelVerificationResult
{
    public string ModelId { get; init; } = string.Empty;
    public bool Ok { get; init; }
    public string VerifiedAt { get; init; } = string.Empty;
    public List<ModelVerificationFile> Files { get; init; } = new();
    public List<string> Errors { get; init; } = new();
}

public sealed class PartialDownloadMeta
{
    public string ExpectedSha256 { get; set; } = string.Empty;
    public long ExpectedBytes { get; set; }
    public long VerifiedBytes { get; set; }
    public string PrefixSha256 { get; set; } = string.Empty;
}

/// <summary>
/// Bounded, resumable, hash-verified user model cache. Production downloads accept
/// only pinned HTTPS hosts and strict flat filenames; loopback HTTP is exposed only
/// through the explicit test constructor flag. Nothing here can execute a shell or
/// access arbitrary paths.
/// </summary>
public sealed class ModelCacheManager
{
    public const long MaxModelFileBytes = 512L * 1024 * 1024;
    private const int MaxRedirects = 5;
    private static readonly Regex FileNameRegex = new("^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$", RegexOptions.Compiled);
    private static readonly Regex Sha256Regex = new("^[0-9a-f]{64}$", RegexOptions.Compiled);
    private static readonly Regex ModelIdRegex = new("^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$", RegexOptions.Compiled);
    private static readonly HashSet<string> AllowedHosts = new(StringComparer.OrdinalIgnoreCase)
    {
        "raw.githubusercontent.com",
        "github.com",
        "huggingface.co",
        "objects.githubusercontent.com",
        "release-assets.githubusercontent.com",
        "cdn-lfs.huggingface.co",
        "cdn-lfs-us-1.huggingface.co",
        "cdn-lfs-eu-1.huggingface.co",
        "cdn-lfs.hf.co",
        "cdn-lfs-us-1.hf.co",
        "cdn-lfs-eu-1.hf.co",
        "cas-bridge.xethub.hf.co",
        "us.aws.cdn.hf.co",
        "eu.aws.cdn.hf.co",
        "ap.aws.cdn.hf.co",
    };
    private static readonly Regex UrlPinRegex = new("[0-9a-f]{40}", RegexOptions.Compiled);

    private sealed class PinnedCatalogFile
    {
        public string File { get; set; } = string.Empty;
        public string Url { get; set; } = string.Empty;
        public long Bytes { get; set; }
        public string Sha256 { get; set; } = string.Empty;
    }

    private sealed class PinnedCatalogModel
    {
        public string Revision { get; set; } = string.Empty;
        public string ModelName { get; set; } = string.Empty;
        public string License { get; set; } = string.Empty;
        public List<PinnedCatalogFile> Files { get; set; } = new();
    }

    private sealed class PinnedCatalogRoot
    {
        public Dictionary<string, PinnedCatalogModel> Models { get; set; } = new(StringComparer.Ordinal);
    }

    private static readonly Lazy<PinnedCatalogRoot> PinnedCatalog = new(LoadPinnedCatalog);

    private static PinnedCatalogRoot LoadPinnedCatalog()
    {
        var assembly = typeof(ModelCacheManager).Assembly;
        using var stream = assembly.GetManifestResourceStream("FabPoser.Desktop.model-catalog.json")
            ?? assembly.GetManifestResourceNames().Select(n => assembly.GetManifestResourceStream(n))
                .FirstOrDefault(s => s is not null)
            ?? throw new ModelCacheException("catalog-missing", "Pinned model catalog resource is missing from the desktop host.");
        var root = JsonSerializer.Deserialize<PinnedCatalogRoot>(stream, new JsonSerializerOptions(JsonSerializerDefaults.Web))
            ?? throw new ModelCacheException("catalog-missing", "Pinned model catalog is invalid.");
        return root;
    }

    public static void ValidatePinnedDownload(string? modelId, string url, string fileName, long expectedBytes, string expectedSha256)
    {
        if (string.IsNullOrWhiteSpace(modelId) || !ModelIdRegex.IsMatch(modelId))
            throw new ModelCacheException("invalid-request", "A pinned model id is required for desktop downloads.");
        if (!PinnedCatalog.Value.Models.TryGetValue(modelId, out var model))
            throw new ModelCacheException("invalid-request", "Model id is not in the pinned catalog.");
        if (!UrlPinRegex.IsMatch(url))
            throw new ModelCacheException("invalid-url", "Model download URL must reference a pinned revision.");
        var match = model.Files.FirstOrDefault(f =>
            string.Equals(f.Url, url, StringComparison.Ordinal) &&
            string.Equals(f.File, fileName, StringComparison.Ordinal) &&
            f.Bytes == expectedBytes &&
            string.Equals(f.Sha256, expectedSha256, StringComparison.OrdinalIgnoreCase));
        if (match is null)
            throw new ModelCacheException("invalid-request", "Download request does not match the pinned catalog entry for this model.");
    }

    public static string ValidatePinnedCompletion(string? modelId, string revision, IReadOnlyList<ModelFileSpec> files)
    {
        if (string.IsNullOrWhiteSpace(modelId) || !ModelIdRegex.IsMatch(modelId) ||
            !PinnedCatalog.Value.Models.TryGetValue(modelId, out var model))
            throw new ModelCacheException("invalid-request", "Model id is not in the pinned catalog.");
        if (!string.Equals(model.Revision, revision, StringComparison.Ordinal))
            throw new ModelCacheException("invalid-request", "Model revision does not match the pinned catalog.");
        if (files.Count != model.Files.Count)
            throw new ModelCacheException("invalid-request", "Model file list does not match the pinned catalog.");
        foreach (var pinned in model.Files)
        {
            if (!files.Any(f =>
                string.Equals(f.File, pinned.File, StringComparison.Ordinal) &&
                f.Bytes == pinned.Bytes &&
                string.Equals(f.Sha256, pinned.Sha256, StringComparison.OrdinalIgnoreCase)))
                throw new ModelCacheException("invalid-request", "Model file metadata does not match the pinned catalog.");
        }
        return model.License;
    }
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web) { WriteIndented = true };

    public string ModelsRoot { get; }
    public bool AllowLoopbackHttpForTests { get; }
    private readonly bool _enforcePinnedCatalog;
    private readonly SemaphoreSlim _mutationGate = new(1, 1);
    private readonly object _activeDownloadsLock = new();
    private readonly HashSet<string> _activeDownloads = new(StringComparer.Ordinal);
    private static readonly JsonSerializerOptions MetaJsonOptions = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = true,
    };

    private string PartialMetaPath(string partPath) => partPath + ".meta";

    private static string PartialHashPrefix(string path, long length, out string hex)
    {
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        using (var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read, 262144, FileOptions.SequentialScan))
        {
            var buf = new byte[262144];
            long left = length;
            while (left > 0)
            {
                var n = fs.Read(buf, 0, (int)Math.Min(buf.Length, left));
                if (n <= 0) break;
                hash.AppendData(buf, 0, n);
                left -= n;
            }
            if (left != 0)
            {
                hex = string.Empty;
                return string.Empty;
            }
        }
        hex = Convert.ToHexString(hash.GetHashAndReset()).ToLowerInvariant();
        return hex;
    }

    private static void AppendPrefixToHash(IncrementalHash hash, string path, long length)
    {
        using var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read, 262144, FileOptions.SequentialScan);
        var buf = new byte[262144];
        long left = length;
        while (left > 0)
        {
            var n = fs.Read(buf, 0, (int)Math.Min(buf.Length, left));
            if (n <= 0) break;
            hash.AppendData(buf, 0, n);
            left -= n;
        }
    }

    private static void WritePartialMeta(string metaPath, PartialDownloadMeta meta)
    {
        var tmp = metaPath + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            File.WriteAllText(tmp, JsonSerializer.Serialize(meta, MetaJsonOptions));
            File.Move(tmp, metaPath, overwrite: true);
        }
        finally
        {
            TryDelete(tmp);
        }
    }

    private static void SealPartial(string partPath, string metaPath, string expectedSha, long expectedBytes)
    {
        try
        {
            if (!File.Exists(partPath)) return;
            var info = new FileInfo(partPath);
            if (info.Length <= 0 || info.Length > expectedBytes) return;
            PartialHashPrefix(partPath, info.Length, out var prefixSha);
            if (prefixSha.Length != 64) return;
            WritePartialMeta(metaPath, new PartialDownloadMeta
            {
                ExpectedSha256 = expectedSha.ToLowerInvariant(),
                ExpectedBytes = expectedBytes,
                VerifiedBytes = info.Length,
                PrefixSha256 = prefixSha,
            });
        }
        catch
        {
            // sidecar is an optimization for safe resume; missing sidecar causes a clean restart
        }
    }

    private long RestoreVerifiedPartial(string partPath, string metaPath, string expectedSha, long expectedBytes)
    {
        if (!File.Exists(partPath)) return 0;
        try
        {
            if (File.Exists(metaPath))
            {
                var meta = JsonSerializer.Deserialize<PartialDownloadMeta>(File.ReadAllText(metaPath), MetaJsonOptions);
                if (
                    meta is not null &&
                    string.Equals(meta.ExpectedSha256, expectedSha, StringComparison.OrdinalIgnoreCase) &&
                    meta.ExpectedBytes == expectedBytes &&
                    meta.VerifiedBytes > 0 &&
                    meta.VerifiedBytes <= expectedBytes &&
                    meta.VerifiedBytes <= new FileInfo(partPath).Length &&
                    meta.PrefixSha256.Length == 64
                )
                {
                    PartialHashPrefix(partPath, meta.VerifiedBytes, out var actualPrefixSha);
                    if (string.Equals(actualPrefixSha, meta.PrefixSha256, StringComparison.OrdinalIgnoreCase))
                    {
                        if (new FileInfo(partPath).Length > meta.VerifiedBytes)
                        {
                            using var truncate = new FileStream(partPath, FileMode.Open, FileAccess.Write, FileShare.None);
                            truncate.SetLength(meta.VerifiedBytes);
                        }
                        return meta.VerifiedBytes;
                    }
                }
            }
        }
        catch
        {
            // fall through to discard untrusted partial
        }
        TryDelete(partPath);
        TryDelete(metaPath);
        return 0;
    }

    private static bool IsPermanentHttpFailure(int status) => status >= 400 && status < 500 && status != 408 && status != 429;

    public ModelCacheManager(string modelsRoot, bool allowLoopbackHttpForTests = false, bool enforcePinnedCatalog = true)
    {
        if (string.IsNullOrWhiteSpace(modelsRoot)) throw new ModelCacheException("invalid-request", "Models directory is missing.");
        ModelsRoot = NativePathSafety.NormalizeRoot(modelsRoot);
        AllowLoopbackHttpForTests = allowLoopbackHttpForTests;
        _enforcePinnedCatalog = enforcePinnedCatalog;
        try
        {
            WindowsAcl.EnsurePrivateDirectory(ModelsRoot);
        }
        catch (Exception ex)
        {
            throw new ModelCacheException("cache-security", ex.Message);
        }
    }

    private string InstalledPath => ResolveFilePath("installed.json");

    private string ResolveFilePath(string fileName)
    {
        if (string.IsNullOrWhiteSpace(fileName) || !FileNameRegex.IsMatch(fileName) || fileName.Contains("..", StringComparison.Ordinal))
            throw new ModelCacheException("invalid-request", "Model file name is invalid.");
        try
        {
            return NativePathSafety.ResolveContainedFile(ModelsRoot, fileName, flatName: true);
        }
        catch (Exception ex) when (ex is InvalidOperationException or IOException or UnauthorizedAccessException)
        {
            throw new ModelCacheException("invalid-request", ex.Message);
        }
    }

    private string ResolveSidecarPath(string basePath, string suffix)
    {
        try
        {
            var path = NativePathSafety.NormalizeFullPath(basePath + suffix);
            NativePathSafety.EnsureNoReparsePoint(ModelsRoot, path);
            return path;
        }
        catch (Exception ex) when (ex is InvalidOperationException or IOException or UnauthorizedAccessException)
        {
            throw new ModelCacheException("invalid-request", ex.Message);
        }
    }

    private static void ValidateHash(string sha256)
    {
        if (string.IsNullOrWhiteSpace(sha256) || !Sha256Regex.IsMatch(sha256))
            throw new ModelCacheException("invalid-request", "Model SHA-256 must be 64 lowercase hexadecimal characters.");
    }

    private bool IsAllowedUri(Uri uri)
    {
        if (!string.IsNullOrEmpty(uri.UserInfo) || uri.Fragment.Length > 0) return false;
        if (uri.Scheme.Equals(Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase))
        {
            if (!uri.IsDefaultPort && uri.Port != 443) return false;
            var host = uri.Host.ToLowerInvariant();
            return AllowedHosts.Contains(host);
        }
        return AllowLoopbackHttpForTests &&
            uri.Scheme.Equals(Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase) &&
            (uri.IsLoopback || uri.Host is "127.0.0.1" or "localhost" or "::1");
    }

    private static string ComputeSha256(string path)
    {
        using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read, 262144, FileOptions.SequentialScan);
        return Convert.ToHexString(SHA256.HashData(stream)).ToLowerInvariant();
    }

    public async Task<ModelDownloadResult> DownloadAsync(
        string url,
        string fileName,
        string expectedSha256,
        long expectedBytes,
        string? modelId = null,
        Action<ModelDownloadProgress>? progress = null,
        CancellationToken cancellationToken = default)
    {
        var targetPath = ResolveFilePath(fileName);
        ValidateHash(expectedSha256);
        if (expectedBytes <= 0 || expectedBytes > MaxModelFileBytes)
            throw new ModelCacheException("invalid-request", "Model file size is outside the supported range.");
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || !IsAllowedUri(uri))
            throw new ModelCacheException("invalid-url", "Model download URL must be an allowlisted HTTPS source.");
        if (!string.IsNullOrWhiteSpace(modelId) && !ModelIdRegex.IsMatch(modelId))
            throw new ModelCacheException("invalid-request", "Model id is invalid.");

        var partPath = ResolveSidecarPath(targetPath, ".part");
        var metaPath = ResolveSidecarPath(partPath, ".meta");
        var activeKey = string.IsNullOrWhiteSpace(modelId) ? null : modelId!;
        var activeRegistered = false;
        long existing;
        // Coordinate partial inspection/registration with DeleteModel and
        // CompleteModel mutations; the gate is released before network I/O.
        await _mutationGate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (activeKey is not null)
            {
                lock (_activeDownloadsLock)
                {
                    if (!_activeDownloads.Add(activeKey))
                        throw new ModelCacheException("busy", "A download for this model is already active.");
                }
                activeRegistered = true;
            }
            existing = File.Exists(partPath) ? new FileInfo(partPath).Length : 0;
            if (existing >= expectedBytes)
            {
                if (
                    existing == expectedBytes &&
                    string.Equals(ComputeSha256(partPath), expectedSha256, StringComparison.OrdinalIgnoreCase)
                )
                {
                    File.Move(partPath, targetPath, overwrite: true);
                    TryDelete(metaPath);
                    if (activeRegistered)
                    {
                        lock (_activeDownloadsLock) _activeDownloads.Remove(activeKey!);
                        activeRegistered = false;
                    }
                    progress?.Invoke(new ModelDownloadProgress { Loaded = existing, Total = expectedBytes });
                    return new ModelDownloadResult
                    {
                        FileName = fileName,
                        Bytes = existing,
                        Sha256 = expectedSha256,
                        Path = targetPath,
                        ResumedFromBytes = existing,
                    };
                }
                TryDelete(partPath);
                TryDelete(metaPath);
                existing = 0;
            }
            else if (existing > 0)
            {
                // Only resume bytes backed by a verified sidecar hash of the prefix;
                // corrupted or unknown partial files restart cleanly from zero.
                existing = RestoreVerifiedPartial(partPath, metaPath, expectedSha256, expectedBytes);
            }
        }
        catch
        {
            if (activeRegistered)
            {
                lock (_activeDownloadsLock) _activeDownloads.Remove(activeKey!);
            }
            throw;
        }
        finally
        {
            _mutationGate.Release();
        }

        using var linked = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        linked.CancelAfter(TimeSpan.FromMinutes(45));
        using var handler = new SocketsHttpHandler
        {
            AllowAutoRedirect = false,
            UseCookies = false,
            AutomaticDecompression = DecompressionMethods.None,
            ConnectTimeout = TimeSpan.FromSeconds(15),
            PooledConnectionLifetime = TimeSpan.FromMinutes(2),
        };
        using var client = new HttpClient(handler) { Timeout = Timeout.InfiniteTimeSpan };
        var resumedFrom = existing;
        var current = uri;
        HttpResponseMessage? response = null;
        try
        {
            for (var redirects = 0; ; redirects++)
            {
                using var request = new HttpRequestMessage(HttpMethod.Get, current);
                request.Headers.UserAgent.ParseAdd("FabPoser/0.9.1 model-manager");
                if (existing > 0) request.Headers.Range = new RangeHeaderValue(existing, null);
                response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, linked.Token).ConfigureAwait(false);
                if ((int)response.StatusCode is 301 or 302 or 303 or 307 or 308)
                {
                    var location = response.Headers.Location;
                    if (redirects >= MaxRedirects || location is null)
                        throw new ModelCacheException("http-error", "Model download redirected too many times or without a location.");
                    var next = location.IsAbsoluteUri ? location : new Uri(current, location);
                    if (!IsAllowedUri(next))
                        throw new ModelCacheException("invalid-url", "Model download redirected outside allowlisted HTTPS hosts.");
                    response.Dispose();
                    response = null;
                    current = next;
                    continue;
                }
                break;
            }

            if (response.StatusCode == HttpStatusCode.RequestedRangeNotSatisfiable && existing > 0)
            {
                TryDelete(partPath);
                TryDelete(metaPath);
                existing = 0;
                throw new ModelCacheException("http-error", "Model download range was rejected; retry to restart from zero.");
            }
            if (response.StatusCode == HttpStatusCode.PartialContent && existing > 0)
            {
                var range = response.Content.Headers.ContentRange;
                if (
                    range is null ||
                    range.From != existing ||
                    range.To != expectedBytes - 1 ||
                    (range.Length is long totalLength && totalLength != expectedBytes)
                )
                {
                    TryDelete(partPath);
                    TryDelete(metaPath);
                    throw new ModelCacheException("http-error", "Model download returned an unexpected partial range.");
                }
            }
            else if (response.StatusCode == HttpStatusCode.PartialContent)
            {
                throw new ModelCacheException("http-error", "Model download returned partial content without a resume offset.");
            }
            else if (response.StatusCode != HttpStatusCode.OK)
            {
                // Permanent client errors remove the partial; transient server/rate
                // limit failures preserve verified partial data for resume.
                if (IsPermanentHttpFailure((int)response.StatusCode))
                {
                    TryDelete(partPath);
                    TryDelete(metaPath);
                }
                throw new ModelCacheException("http-error", $"Model download failed with HTTP {(int)response.StatusCode}.");
            }
            else
            {
                // Server ignored Range (or fresh request): restart the partial cleanly.
                existing = 0;
                TryDelete(metaPath);
            }

            var declared = response.Content.Headers.ContentLength;
            if (declared is long remaining && remaining > expectedBytes - existing)
            {
                TryDelete(partPath);
                TryDelete(metaPath);
                throw new ModelCacheException("too-large", "Model download exceeds the expected pinned byte size.");
            }

            using var incremental = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            if (existing > 0) AppendPrefixToHash(incremental, partPath, existing);
            await using var input = await response.Content.ReadAsStreamAsync(linked.Token).ConfigureAwait(false);
            await using var output = new FileStream(
                partPath,
                existing > 0 ? FileMode.Append : FileMode.Create,
                FileAccess.Write,
                FileShare.None,
                262144,
                FileOptions.SequentialScan);
            var buffer = new byte[262144];
            var total = existing;
            var lastReported = total;
            progress?.Invoke(new ModelDownloadProgress { Loaded = total, Total = expectedBytes });
            int read;
            while ((read = await input.ReadAsync(buffer.AsMemory(0, buffer.Length), linked.Token).ConfigureAwait(false)) > 0)
            {
                total += read;
                if (total > expectedBytes)
                {
                    output.Dispose();
                    TryDelete(partPath);
                    TryDelete(metaPath);
                    throw new ModelCacheException("too-large", "Model download exceeds the expected pinned byte size.");
                }
                await output.WriteAsync(buffer.AsMemory(0, read), linked.Token).ConfigureAwait(false);
                incremental.AppendData(buffer, 0, read);
                if (total - lastReported >= 1024 * 1024 || total == expectedBytes)
                {
                    lastReported = total;
                    await output.FlushAsync(linked.Token).ConfigureAwait(false);
                    var checkpointHash = Convert.ToHexString(incremental.GetCurrentHash()).ToLowerInvariant();
                    WritePartialMeta(metaPath, new PartialDownloadMeta
                    {
                        ExpectedSha256 = expectedSha256.ToLowerInvariant(),
                        ExpectedBytes = expectedBytes,
                        VerifiedBytes = total,
                        PrefixSha256 = checkpointHash,
                    });
                    progress?.Invoke(new ModelDownloadProgress { Loaded = total, Total = expectedBytes });
                }
            }
            await output.FlushAsync(linked.Token).ConfigureAwait(false);
            output.Dispose();

            if (total != expectedBytes)
            {
                SealPartial(partPath, metaPath, expectedSha256, expectedBytes);
                throw new ModelCacheException("http-error", $"Model download ended early ({total} of {expectedBytes} bytes); partial kept for resume.");
            }
            var actualSha = Convert.ToHexString(incremental.GetCurrentHash()).ToLowerInvariant();
            if (!string.Equals(actualSha, expectedSha256, StringComparison.OrdinalIgnoreCase))
            {
                TryDelete(partPath);
                TryDelete(metaPath);
                throw new ModelCacheException("hash-mismatch", "Downloaded model failed SHA-256 verification; partial removed.");
            }
            File.Move(partPath, targetPath, overwrite: true);
            TryDelete(metaPath);
            progress?.Invoke(new ModelDownloadProgress { Loaded = total, Total = expectedBytes });
            return new ModelDownloadResult
            {
                FileName = fileName,
                Bytes = total,
                Sha256 = expectedSha256,
                Path = targetPath,
                ResumedFromBytes = resumedFrom,
            };
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            SealPartial(partPath, metaPath, expectedSha256, expectedBytes);
            throw new ModelCacheException("cancelled", "Model download was cancelled; partial kept for resume.");
        }
        catch (OperationCanceledException)
        {
            SealPartial(partPath, metaPath, expectedSha256, expectedBytes);
            throw new ModelCacheException("timeout", "Model download timed out; partial kept for resume.");
        }
        catch (HttpRequestException ex)
        {
            SealPartial(partPath, metaPath, expectedSha256, expectedBytes);
            throw new ModelCacheException("network-error", $"Model download failed: {ex.Message}");
        }
        catch (IOException ex)
        {
            SealPartial(partPath, metaPath, expectedSha256, expectedBytes);
            throw new ModelCacheException("network-error", $"Model download failed: {ex.Message}");
        }
        finally
        {
            response?.Dispose();
            if (activeRegistered)
            {
                lock (_activeDownloadsLock) _activeDownloads.Remove(activeKey!);
            }
        }
    }

    private JsonObject ReadInstalledRoot()
    {
        if (!File.Exists(InstalledPath)) return new JsonObject { ["generatedAt"] = DateTime.UtcNow.ToString("O"), ["models"] = new JsonObject() };
        try
        {
            var parsed = JsonNode.Parse(File.ReadAllText(InstalledPath)) as JsonObject;
            if (parsed is null) return new JsonObject { ["generatedAt"] = DateTime.UtcNow.ToString("O"), ["models"] = new JsonObject() };
            if (parsed["models"] is not JsonObject) parsed["models"] = new JsonObject();
            return parsed;
        }
        catch
        {
            return new JsonObject { ["generatedAt"] = DateTime.UtcNow.ToString("O"), ["models"] = new JsonObject() };
        }
    }

    private void WriteInstalledRoot(JsonObject root)
    {
        root["generatedAt"] = DateTime.UtcNow.ToString("O");
        var temp = Path.Combine(ModelsRoot, $".installed.{Guid.NewGuid():N}.tmp");
        try
        {
            using (var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            using (var writer = new StreamWriter(stream))
            {
                writer.Write(root.ToJsonString(JsonOptions));
                writer.Flush();
                stream.Flush(true);
            }
            File.Move(temp, InstalledPath, overwrite: true);
        }
        finally
        {
            TryDelete(temp);
        }
    }

    public async Task<InstalledModelRecord> CompleteModelAsync(
        string modelId,
        string revision,
        IReadOnlyList<ModelFileSpec> files,
        string? license = null,
        CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(modelId) || !ModelIdRegex.IsMatch(modelId))
            throw new ModelCacheException("invalid-request", "Model id is invalid.");
        if (string.IsNullOrWhiteSpace(revision) || revision.Length > 160 || revision.Any(char.IsControl))
            throw new ModelCacheException("invalid-request", "Model revision is invalid.");
        if (files is null || files.Count == 0 || files.Count > 16)
            throw new ModelCacheException("invalid-request", "Model file list is missing or too large.");
        if (_enforcePinnedCatalog) ValidatePinnedCompletion(modelId, revision, files);
        await _mutationGate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            lock (_activeDownloadsLock)
            {
                if (_activeDownloads.Contains(modelId))
                    throw new ModelCacheException("busy", "Model download is active; cancel it before completing installation.");
            }
            var verified = new List<ModelFileSpec>();
            foreach (var spec in files)
            {
                ValidateHash(spec.Sha256);
                if (spec.Bytes <= 0 || spec.Bytes > MaxModelFileBytes)
                    throw new ModelCacheException("invalid-request", "Model file size is invalid.");
                var path = ResolveFilePath(spec.File);
                if (!File.Exists(path))
                    throw new ModelCacheException("not-found", $"Model file {spec.File} is not present in the cache.");
                var info = new FileInfo(path);
                if (info.Length != spec.Bytes)
                    throw new ModelCacheException("size-mismatch", $"Model file {spec.File} size does not match metadata.");
                var hash = ComputeSha256(path);
                if (!string.Equals(hash, spec.Sha256, StringComparison.OrdinalIgnoreCase))
                    throw new ModelCacheException("hash-mismatch", $"Model file {spec.File} failed SHA-256 verification.");
                verified.Add(new ModelFileSpec { File = spec.File, Sha256 = hash, Bytes = spec.Bytes });
                cancellationToken.ThrowIfCancellationRequested();
            }
            var installedAt = DateTime.UtcNow.ToString("O");
            var root = ReadInstalledRoot();
            var models = (JsonObject)root["models"]!;
            var entry = JsonSerializer.SerializeToNode(new { revision, installedAt, license, files = verified }, JsonOptions) as JsonObject
                ?? throw new ModelCacheException("invalid-request", "Could not encode model metadata.");
            models[modelId] = entry;
            WriteInstalledRoot(root);
            return new InstalledModelRecord { ModelId = modelId, Revision = revision, InstalledAt = installedAt, License = license, Files = verified };
        }
        finally
        {
            _mutationGate.Release();
        }
    }

    private static (string Revision, List<ModelFileSpec> Specs) ParsePinnedEntry(string modelId, JsonObject entry)
    {
        var revision = entry["revision"]?.GetValue<string>() ?? string.Empty;
        var specs = new List<ModelFileSpec>();
        if (entry["files"] is JsonArray fileArray)
        {
            foreach (var node in fileArray)
            {
                var file = node?["file"]?.GetValue<string>();
                var sha256 = node?["sha256"]?.GetValue<string>();
                var bytes = node?["bytes"]?.GetValue<long>() ?? 0;
                if (string.IsNullOrWhiteSpace(file) || string.IsNullOrWhiteSpace(sha256) || bytes <= 0)
                    throw new ModelCacheException("invalid-request", "Installed model metadata contains an invalid file entry.");
                specs.Add(new ModelFileSpec { File = file, Sha256 = sha256, Bytes = bytes });
            }
        }
        if (specs.Count == 0)
            throw new ModelCacheException("invalid-request", "Installed model metadata is missing file entries.");
        ModelCacheManager.ValidatePinnedCompletion(modelId, revision, specs);
        return (revision, specs);
    }

    private static bool TryValidatePartialSidecar(string path, FileInfo info, out long verifiedBytes)
    {
        verifiedBytes = 0;
        try
        {
            var directory = Path.GetDirectoryName(path) ?? string.Empty;
            NativePathSafety.EnsureNoReparsePoint(directory, path, includeRoot: false);
            var metaPath = path + ".meta";
            NativePathSafety.EnsureNoReparsePoint(directory, metaPath, includeRoot: false);
            if (!File.Exists(metaPath)) return false;
            var metaInfo = new FileInfo(metaPath);
            if (metaInfo.Length <= 0 || metaInfo.Length > 16 * 1024) return false;
            var meta = JsonSerializer.Deserialize<PartialDownloadMeta>(File.ReadAllText(metaPath), MetaJsonOptions);
            if (meta is null || meta.VerifiedBytes <= 0 || meta.VerifiedBytes > info.Length || meta.ExpectedBytes <= 0 ||
                meta.VerifiedBytes > meta.ExpectedBytes || meta.PrefixSha256.Length != 64 || meta.ExpectedSha256.Length != 64)
                return false;
            var stem = Path.GetFileName(path);
            if (stem.EndsWith(".part", StringComparison.OrdinalIgnoreCase)) stem = stem[..^5];
            var pinned = PinnedCatalog.Value.Models.Values
                .SelectMany(model => model.Files)
                .Any(file =>
                    string.Equals(file.File, stem, StringComparison.Ordinal) &&
                    file.Bytes == meta.ExpectedBytes &&
                    string.Equals(file.Sha256, meta.ExpectedSha256, StringComparison.OrdinalIgnoreCase));
            if (!pinned) return false;
            PartialHashPrefix(path, meta.VerifiedBytes, out var actualPrefix);
            if (actualPrefix.Length != 64 || !string.Equals(actualPrefix, meta.PrefixSha256, StringComparison.OrdinalIgnoreCase))
                return false;
            verifiedBytes = meta.VerifiedBytes;
            return true;
        }
        catch
        {
            return false;
        }
    }

    public ModelLibraryInfo GetLibraryInfo()
    {
        _mutationGate.Wait();
        try
        {
            var root = ReadInstalledRoot();
            var models = root["models"] as JsonObject ?? new JsonObject();
            var entries = new List<InstalledModelInfo>();
            var errors = new List<string>();
            long totalBytes = 0;
            foreach (var pair in models)
            {
                var modelId = pair.Key;
                if (pair.Value is not JsonObject entry)
                {
                    errors.Add($"{modelId}: installed metadata entry is invalid.");
                    continue;
                }
                try
                {
                    var (revision, specs) = ParsePinnedEntry(modelId, entry);
                    var files = new List<InstalledModelFileInfo>();
                    long modelBytes = 0;
                    foreach (var spec in specs)
                    {
                        var path = ResolveFilePath(spec.File);
                        var exists = File.Exists(path);
                        var actualBytes = exists ? new FileInfo(path).Length : 0;
                        if (exists) modelBytes += actualBytes;
                        files.Add(new InstalledModelFileInfo
                        {
                            File = spec.File,
                            Path = path,
                            ExpectedBytes = spec.Bytes,
                            ActualBytes = actualBytes,
                            Exists = exists,
                            Sha256 = spec.Sha256,
                        });
                    }
                    totalBytes += modelBytes;
                    var pinnedLicense = PinnedCatalog.Value.Models.TryGetValue(modelId, out var pinned) ? pinned.License : string.Empty;
                    entries.Add(new InstalledModelInfo
                    {
                        ModelId = modelId,
                        Revision = revision,
                        InstalledAt = entry["installedAt"]?.GetValue<string>() ?? string.Empty,
                        License = entry["license"]?.GetValue<string>() ?? pinnedLicense,
                        TotalInstalledBytes = modelBytes,
                        Files = files,
                    });
                }
                catch (ModelCacheException ex)
                {
                    errors.Add($"{modelId}: {ex.Message}");
                }
                catch (Exception ex) when (ex is InvalidOperationException or FormatException)
                {
                    errors.Add($"{modelId}: installed metadata is invalid.");
                }
            }
            var partials = new List<PartialModelInfo>();
            foreach (var path in Directory.EnumerateFiles(ModelsRoot, "*.part", SearchOption.TopDirectoryOnly))
            {
                var file = Path.GetFileName(path);
                if (!FileNameRegex.IsMatch(file) || file.Contains("..", StringComparison.Ordinal)) continue;
                try
                {
                    NativePathSafety.EnsureNoReparsePoint(ModelsRoot, path);
                }
                catch
                {
                    continue;
                }
                var info = new FileInfo(path);
                var hasSidecar = TryValidatePartialSidecar(path, info, out var verified);
                partials.Add(new PartialModelInfo
                {
                    File = file,
                    Path = path,
                    Bytes = info.Length,
                    HasVerifiedSidecar = hasSidecar,
                    VerifiedBytes = hasSidecar ? verified : 0,
                });
            }
            long freeBytes = 0;
            try
            {
                var volumeRoot = Path.GetPathRoot(ModelsRoot);
                if (!string.IsNullOrWhiteSpace(volumeRoot)) freeBytes = new DriveInfo(volumeRoot).AvailableFreeSpace;
            }
            catch
            {
                // free-space reporting is best effort
            }
            return new ModelLibraryInfo
            {
                ModelsRoot = ModelsRoot,
                InstalledManifestPath = InstalledPath,
                FreeDiskBytes = freeBytes,
                TotalInstalledBytes = totalBytes,
                Models = entries,
                Partials = partials,
                MetadataErrors = errors,
            };
        }
        finally
        {
            _mutationGate.Release();
        }
    }

    public ModelVerificationResult VerifyModelInstall(string modelId)
    {
        if (string.IsNullOrWhiteSpace(modelId) || !ModelIdRegex.IsMatch(modelId))
            throw new ModelCacheException("invalid-request", "Model id is invalid.");
        _mutationGate.Wait();
        try
        {
            var root = ReadInstalledRoot();
            var models = root["models"] as JsonObject ?? new JsonObject();
            if (models[modelId] is not JsonObject entry)
                throw new ModelCacheException("not-found", "Model is not installed in this cache.");
            var (_, specs) = ParsePinnedEntry(modelId, entry);
            var files = new List<ModelVerificationFile>();
            var errors = new List<string>();
            foreach (var spec in specs)
            {
                var path = ResolveFilePath(spec.File);
                var exists = File.Exists(path);
                var actualBytes = exists ? new FileInfo(path).Length : 0;
                var actualSha = string.Empty;
                var error = string.Empty;
                if (!exists)
                {
                    error = "Installed file is missing.";
                }
                else if (actualBytes != spec.Bytes)
                {
                    error = $"File size mismatch ({actualBytes} bytes, expected {spec.Bytes}).";
                }
                else
                {
                    actualSha = ComputeSha256(path);
                    if (!string.Equals(actualSha, spec.Sha256, StringComparison.OrdinalIgnoreCase))
                        error = "SHA-256 mismatch; installed file is corrupt or modified.";
                }
                var ok = string.IsNullOrEmpty(error);
                if (!ok) errors.Add($"{spec.File}: {error}");
                files.Add(new ModelVerificationFile
                {
                    File = spec.File,
                    Path = path,
                    ExpectedSha256 = spec.Sha256,
                    ActualSha256 = actualSha,
                    ExpectedBytes = spec.Bytes,
                    ActualBytes = actualBytes,
                    Ok = ok,
                    Error = error,
                });
            }
            return new ModelVerificationResult
            {
                ModelId = modelId,
                Ok = errors.Count == 0,
                VerifiedAt = DateTime.UtcNow.ToString("O"),
                Files = files,
                Errors = errors,
            };
        }
        finally
        {
            _mutationGate.Release();
        }
    }

    public ModelDeleteResult DeleteModel(string modelId)
    {
        if (string.IsNullOrWhiteSpace(modelId) || !ModelIdRegex.IsMatch(modelId))
            throw new ModelCacheException("invalid-request", "Model id is invalid.");
        _mutationGate.Wait();
        try
        {
            lock (_activeDownloadsLock)
            {
                if (_activeDownloads.Contains(modelId))
                    throw new ModelCacheException("busy", "Model download is active; cancel it before deleting.");
            }
            var root = ReadInstalledRoot();
            var models = (JsonObject)root["models"]!;
            if (models[modelId] is not JsonObject entry)
                throw new ModelCacheException("not-found", "Model is not installed in this cache.");
            var files = new List<string>();
            List<ModelFileSpec> specs;
            try
            {
                (_, specs) = ParsePinnedEntry(modelId, entry);
                foreach (var spec in specs) ResolveFilePath(spec.File);
            }
            catch (ModelCacheException)
            {
                throw;
            }
            catch (Exception ex) when (ex is InvalidOperationException or FormatException)
            {
                throw new ModelCacheException("invalid-request", "Installed model metadata is invalid.");
            }
            files.AddRange(specs.Select(spec => spec.File));
            var referencedByOthers = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var pair in models)
            {
                if (pair.Key == modelId || pair.Value is not JsonObject other || other["files"] is not JsonArray otherFiles) continue;
                foreach (var node in otherFiles)
                {
                    var otherFile = node?["file"]?.GetValue<string>();
                    if (!string.IsNullOrWhiteSpace(otherFile)) referencedByOthers.Add(otherFile);
                }
            }
            var removed = new List<string>();
            foreach (var file in files)
            {
                if (referencedByOthers.Contains(file)) continue;
                var path = ResolveFilePath(file);
                if (File.Exists(path))
                {
                    File.Delete(path);
                    removed.Add(file);
                }
                TryDelete(ResolveSidecarPath(path, ".part"));
                TryDelete(ResolveSidecarPath(path, ".part.meta"));
            }
            models.Remove(modelId);
            WriteInstalledRoot(root);
            return new ModelDeleteResult { ModelId = modelId, RemovedFiles = removed };
        }
        finally
        {
            _mutationGate.Release();
        }
    }

    public List<string> CleanupStalePartials(TimeSpan maxAge)
    {
        if (maxAge < TimeSpan.Zero) throw new ModelCacheException("invalid-request", "Partial cleanup age is invalid.");
        var cutoff = DateTime.UtcNow - maxAge;
        _mutationGate.Wait();
        try
        {
            var removed = new List<string>();
            foreach (var path in Directory.EnumerateFiles(ModelsRoot, "*.part", SearchOption.TopDirectoryOnly))
            {
                try
                {
                    NativePathSafety.EnsureNoReparsePoint(ModelsRoot, path);
                    if (File.GetLastWriteTimeUtc(path) < cutoff)
                    {
                        File.Delete(path);
                        TryDelete(ResolveSidecarPath(path, ".meta"));
                        removed.Add(System.IO.Path.GetFileName(path));
                    }
                }
                catch
                {
                    // best effort cleanup; unsafe reparse paths are never followed
                }
            }
            foreach (var metaPath in Directory.EnumerateFiles(ModelsRoot, "*.part.meta", SearchOption.TopDirectoryOnly))
            {
                try
                {
                    NativePathSafety.EnsureNoReparsePoint(ModelsRoot, metaPath);
                    if (File.GetLastWriteTimeUtc(metaPath) < cutoff && !File.Exists(metaPath[..^5]))
                    {
                        File.Delete(metaPath);
                    }
                }
                catch
                {
                    // best effort cleanup; unsafe reparse paths are never followed
                }
            }
            return removed;
        }
        finally
        {
            _mutationGate.Release();
        }
    }

    private static void TryDelete(string path)
    {
        try { if (File.Exists(path)) File.Delete(path); } catch { /* best effort */ }
    }
}
