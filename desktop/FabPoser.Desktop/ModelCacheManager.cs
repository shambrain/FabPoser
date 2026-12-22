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
    };
    private static readonly Regex UrlPinRegex = new("/resolve/[0-9a-f]{40}/", RegexOptions.Compiled);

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
    private readonly SemaphoreSlim _mutationGate = new(1, 1);

    public ModelCacheManager(string modelsRoot, bool allowLoopbackHttpForTests = false)
    {
        if (string.IsNullOrWhiteSpace(modelsRoot)) throw new ModelCacheException("invalid-request", "Models directory is missing.");
        ModelsRoot = Path.GetFullPath(modelsRoot);
        AllowLoopbackHttpForTests = allowLoopbackHttpForTests;
        Directory.CreateDirectory(ModelsRoot);
    }

    private string InstalledPath => Path.Combine(ModelsRoot, "installed.json");

    private string ResolveFilePath(string fileName)
    {
        if (string.IsNullOrWhiteSpace(fileName) || !FileNameRegex.IsMatch(fileName) || fileName.Contains("..", StringComparison.Ordinal))
            throw new ModelCacheException("invalid-request", "Model file name is invalid.");
        var full = Path.GetFullPath(Path.Combine(ModelsRoot, fileName));
        var prefix = ModelsRoot.EndsWith(Path.DirectorySeparatorChar) ? ModelsRoot : ModelsRoot + Path.DirectorySeparatorChar;
        if (!full.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
            throw new ModelCacheException("invalid-request", "Model file path escapes the model cache.");
        return full;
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
            return AllowedHosts.Contains(host) ||
                host.EndsWith(".huggingface.co", StringComparison.Ordinal) ||
                host.EndsWith(".hf.co", StringComparison.Ordinal);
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

        var partPath = targetPath + ".part";
        var existing = File.Exists(partPath) ? new FileInfo(partPath).Length : 0;
        if (existing > expectedBytes)
        {
            TryDelete(partPath);
            existing = 0;
        }
        if (existing == expectedBytes && existing > 0)
        {
            if (string.Equals(ComputeSha256(partPath), expectedSha256, StringComparison.OrdinalIgnoreCase))
            {
                File.Move(partPath, targetPath, overwrite: true);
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
            existing = 0;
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
                request.Headers.UserAgent.ParseAdd("FabPoser/0.9 model-manager");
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
                existing = 0;
                throw new ModelCacheException("http-error", "Model download range was rejected; retry to restart from zero.");
            }
            if (response.StatusCode == HttpStatusCode.PartialContent && existing > 0)
            {
                var range = response.Content.Headers.ContentRange;
                if (range is null || range.From != existing)
                    throw new ModelCacheException("http-error", "Model download returned an unexpected partial range.");
            }
            else if (response.StatusCode == HttpStatusCode.PartialContent)
            {
                throw new ModelCacheException("http-error", "Model download returned partial content without a resume offset.");
            }
            else if (response.StatusCode != HttpStatusCode.OK)
            {
                TryDelete(partPath);
                throw new ModelCacheException("http-error", $"Model download failed with HTTP {(int)response.StatusCode}.");
            }
            else
            {
                // Server ignored Range (or fresh request): restart the partial cleanly.
                existing = 0;
            }

            var declared = response.Content.Headers.ContentLength;
            if (declared is long remaining && remaining > expectedBytes - existing)
            {
                TryDelete(partPath);
                throw new ModelCacheException("too-large", "Model download exceeds the expected pinned byte size.");
            }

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
                    throw new ModelCacheException("too-large", "Model download exceeds the expected pinned byte size.");
                }
                await output.WriteAsync(buffer.AsMemory(0, read), linked.Token).ConfigureAwait(false);
                if (total - lastReported >= 1024 * 1024 || total == expectedBytes)
                {
                    lastReported = total;
                    progress?.Invoke(new ModelDownloadProgress { Loaded = total, Total = expectedBytes });
                }
            }
            await output.FlushAsync(linked.Token).ConfigureAwait(false);
            output.Dispose();

            if (total != expectedBytes)
                throw new ModelCacheException("http-error", $"Model download ended early ({total} of {expectedBytes} bytes); partial kept for resume.");
            if (!string.Equals(ComputeSha256(partPath), expectedSha256, StringComparison.OrdinalIgnoreCase))
            {
                TryDelete(partPath);
                throw new ModelCacheException("hash-mismatch", "Downloaded model failed SHA-256 verification; partial removed.");
            }
            File.Move(partPath, targetPath, overwrite: true);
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
            throw new ModelCacheException("cancelled", "Model download was cancelled; partial kept for resume.");
        }
        catch (OperationCanceledException)
        {
            throw new ModelCacheException("timeout", "Model download timed out; partial kept for resume.");
        }
        catch (HttpRequestException ex)
        {
            throw new ModelCacheException("network-error", $"Model download failed: {ex.Message}");
        }
        finally
        {
            response?.Dispose();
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
        await _mutationGate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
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

    public ModelDeleteResult DeleteModel(string modelId)
    {
        if (string.IsNullOrWhiteSpace(modelId) || !ModelIdRegex.IsMatch(modelId))
            throw new ModelCacheException("invalid-request", "Model id is invalid.");
        _mutationGate.Wait();
        try
        {
            var root = ReadInstalledRoot();
            var models = (JsonObject)root["models"]!;
            if (models[modelId] is not JsonObject entry)
                throw new ModelCacheException("not-found", "Model is not installed in this cache.");
            var files = new List<string>();
            if (entry["files"] is JsonArray fileArray)
            {
                foreach (var node in fileArray)
                {
                    var file = node?["file"]?.GetValue<string>();
                    if (string.IsNullOrWhiteSpace(file)) throw new ModelCacheException("invalid-request", "Installed model metadata contains an invalid file entry.");
                    // Validate every path before removing anything.
                    ResolveFilePath(file);
                    files.Add(file);
                }
            }
            var removed = new List<string>();
            foreach (var file in files)
            {
                var path = ResolveFilePath(file);
                if (File.Exists(path))
                {
                    File.Delete(path);
                    removed.Add(file);
                }
                TryDelete(path + ".part");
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
        var removed = new List<string>();
        if (maxAge < TimeSpan.Zero) throw new ModelCacheException("invalid-request", "Partial cleanup age is invalid.");
        var cutoff = DateTime.UtcNow - maxAge;
        foreach (var path in Directory.EnumerateFiles(ModelsRoot, "*.part", SearchOption.TopDirectoryOnly))
        {
            try
            {
                if (File.GetLastWriteTimeUtc(path) < cutoff)
                {
                    File.Delete(path);
                    removed.Add(System.IO.Path.GetFileName(path));
                }
            }
            catch
            {
                // best effort cleanup
            }
        }
        return removed;
    }

    private static void TryDelete(string path)
    {
        try { if (File.Exists(path)) File.Delete(path); } catch { /* best effort */ }
    }
}
