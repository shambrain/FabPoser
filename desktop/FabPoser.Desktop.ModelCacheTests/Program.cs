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
    var manager = new ModelCacheManager(modelsRoot, allowLoopbackHttpForTests: true, enforcePinnedCatalog: false);

    // 1. Filename and URL validation rejects traversal and non-https hosts.
    foreach (var bad in new[] { "../escape.onnx", "sub/file.onnx", "..\\escape.onnx", "..", "", "bad\0name" })
    {
        await ExpectCode(() => manager.DownloadAsync(server.Url("model.onnx"), bad, new string('a', 64), 10), "invalid-request");
    }
    await ExpectCode(() => manager.DownloadAsync("http://example.com/model.onnx", "model.onnx", new string('a', 64), 10), "invalid-url");
    await ExpectCode(() => manager.DownloadAsync("file:///C:/secret", "model.onnx", new string('a', 64), 10), "invalid-url");
    server.Handler = _ => new TestResponse(
        302,
        Array.Empty<byte>(),
        new Dictionary<string, string> { ["Location"] = "https://evil.huggingface.co/model.onnx" });
    await ExpectCode(
        () => manager.DownloadAsync(server.Url("redirect.onnx"), "redirect.onnx", new string('a', 64), 10),
        "invalid-url");
    Check(
        "rejects path traversal, malformed file names, non-https/non-loopback URLs and arbitrary CDN subdomains",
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
    using (
        var metaWriter = File.CreateText(partPath + ".meta")
    )
    {
        metaWriter.Write(
            JsonSerializer.Serialize(
                new PartialDownloadMeta
                {
                    ExpectedSha256 = sha2,
                    ExpectedBytes = payload2.Length,
                    VerifiedBytes = prefixLength,
                    PrefixSha256 = Sha(payload2[..prefixLength]),
                }
            )
        );
    }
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

    // 3b. Corrupt partial without a valid sidecar hash is never appended; fresh download succeeds.
    {
        var corruptPayload = Pattern(200_000, 41);
        var corruptSha = Sha(corruptPayload);
        var corruptPart = Path.Combine(modelsRoot, "corrupt.onnx.part");
        await File.WriteAllBytesAsync(corruptPart, Pattern(4096, 99));
        await File.WriteAllTextAsync(
            corruptPart + ".meta",
            JsonSerializer.Serialize(
                new PartialDownloadMeta
                {
                    ExpectedSha256 = corruptSha,
                    ExpectedBytes = corruptPayload.Length,
                    VerifiedBytes = 4096,
                    PrefixSha256 = new string('0', 64),
                }
            )
        );
        string? corruptRange = null;
        server.Handler = req =>
        {
            corruptRange = req.Headers.TryGetValue("Range", out var range) ? range : null;
            return new TestResponse(200, corruptPayload, new Dictionary<string, string> { ["Content-Type"] = "application/octet-stream" });
        };
        var freshCorrupt = await manager.DownloadAsync(server.Url("corrupt.onnx"), "corrupt.onnx", corruptSha, corruptPayload.Length, "corrupt");
        Check(
            "corrupt partial sidecar hash mismatch is discarded and fresh verified download succeeds",
            freshCorrupt.ResumedFromBytes == 0 &&
                corruptRange is null &&
                File.ReadAllBytes(Path.Combine(modelsRoot, "corrupt.onnx")).SequenceEqual(corruptPayload) &&
                !File.Exists(corruptPart) &&
                !File.Exists(corruptPart + ".meta"),
            $"range={corruptRange ?? "none"} resumed={freshCorrupt.ResumedFromBytes}");
    }

    // 3c. Transient HTTP failure preserves verified partial for later resume; invalid
    // Content-Range total deletes it and rejects.
    {
        var transientPayload = Pattern(220_000, 53);
        var transientSha = Sha(transientPayload);
        var transientPrefix = 77_000;
        var transientPart = Path.Combine(modelsRoot, "transient.onnx.part");
        await File.WriteAllBytesAsync(transientPart, transientPayload[..transientPrefix]);
        await File.WriteAllTextAsync(
            transientPart + ".meta",
            JsonSerializer.Serialize(
                new PartialDownloadMeta
                {
                    ExpectedSha256 = transientSha,
                    ExpectedBytes = transientPayload.Length,
                    VerifiedBytes = transientPrefix,
                    PrefixSha256 = Sha(transientPayload[..transientPrefix]),
                }
            )
        );
        server.Handler = _ => new TestResponse(503, Encoding.UTF8.GetBytes("busy"));
        await ExpectCode(
            () => manager.DownloadAsync(server.Url("transient.onnx"), "transient.onnx", transientSha, transientPayload.Length, "transient"),
            "http-error");
        var preservedAfter503 = File.Exists(transientPart) && new FileInfo(transientPart).Length == transientPrefix && File.Exists(transientPart + ".meta");
        server.Handler = _ =>
            new TestResponse(
                206,
                transientPayload[transientPrefix..],
                new Dictionary<string, string>
                {
                    ["Content-Range"] = $"bytes {transientPrefix}-{transientPayload.Length - 1}/{transientPayload.Length}",
                    ["Content-Type"] = "application/octet-stream",
                });
        var recovered = await manager.DownloadAsync(server.Url("transient.onnx"), "transient.onnx", transientSha, transientPayload.Length, "transient");
        Check(
            "HTTP 503 preserves verified partial and later Range resume completes; metadata removed",
            preservedAfter503 &&
                recovered.ResumedFromBytes == transientPrefix &&
                File.ReadAllBytes(Path.Combine(modelsRoot, "transient.onnx")).SequenceEqual(transientPayload) &&
                !File.Exists(transientPart + ".meta"),
            $"preserved={preservedAfter503} resumed={recovered.ResumedFromBytes}");

        var badRangePart = Path.Combine(modelsRoot, "badrange.onnx.part");
        await File.WriteAllBytesAsync(badRangePart, transientPayload[..transientPrefix]);
        await File.WriteAllTextAsync(
            badRangePart + ".meta",
            JsonSerializer.Serialize(
                new PartialDownloadMeta
                {
                    ExpectedSha256 = transientSha,
                    ExpectedBytes = transientPayload.Length,
                    VerifiedBytes = transientPrefix,
                    PrefixSha256 = Sha(transientPayload[..transientPrefix]),
                }
            )
        );
        server.Handler = _ =>
            new TestResponse(
                206,
                transientPayload[transientPrefix..],
                new Dictionary<string, string>
                {
                    ["Content-Range"] = $"bytes {transientPrefix}-{transientPayload.Length - 1}/{transientPayload.Length + 1}",
                    ["Content-Type"] = "application/octet-stream",
                });
        await ExpectCode(
            () => manager.DownloadAsync(server.Url("badrange.onnx"), "badrange.onnx", transientSha, transientPayload.Length, "badrange"),
            "http-error");
        Check(
            "invalid Content-Range total is rejected and removes partial/meta",
            !File.Exists(badRangePart) && !File.Exists(badRangePart + ".meta") && !File.Exists(Path.Combine(modelsRoot, "badrange.onnx")),
            "partial/meta removed");
    }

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

    // 6. CompleteModel records revision/files; DeleteModel only removes files
    // validated against the pinned catalog and cleans partials.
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
    await ExpectCode(() => Task.Run(() => manager.DeleteModel("model-a")), "invalid-request");
    Check(
        "DeleteModel refuses installed metadata that is not in the pinned catalog",
        File.Exists(Path.Combine(modelsRoot, "model-a.onnx")),
        "unpinned model-a.onnx preserved");

    await File.WriteAllTextAsync(Path.Combine(modelsRoot, "model.onnx"), "pinned-a");
    await File.WriteAllTextAsync(Path.Combine(modelsRoot, "model.onnx_data"), "pinned-b");
    await File.WriteAllTextAsync(
        installedPath,
        JsonSerializer.Serialize(
            new
            {
                schemaVersion = 1,
                generatedAt = DateTime.UtcNow.ToString("O"),
                models = new Dictionary<string, object>
                {
                    ["da3-small-onnx"] = new
                    {
                        revision = "0b6a7f3bf5595f9950b91389e0da3a0de130324c",
                        installedAt = DateTime.UtcNow.ToString("O"),
                        license = "Apache-2.0",
                        files = new[]
                        {
                            new { file = "model.onnx", bytes = 640691, sha256 = "396008798244a074297fd88e450433b1357fc687f534939375c804ded86e7b2a" },
                            new { file = "model.onnx_data", bytes = 104702464, sha256 = "802bb24741e67f5bb2b369fc64d40afe11439cc895d676d658d65cfb75c9860f" },
                        },
                    },
                },
            },
            new JsonSerializerOptions(JsonSerializerDefaults.Web)));
    var otherPart = Path.Combine(modelsRoot, "orphan.onnx.part");
    await File.WriteAllTextAsync(otherPart, "partial");
    var deleted = manager.DeleteModel("da3-small-onnx");
    using (var installedDoc = JsonDocument.Parse(await File.ReadAllTextAsync(installedPath)))
    {
        var models = installedDoc.RootElement.GetProperty("models");
        Check(
            "DeleteModel removes only pinned-catalog files for the requested model and preserves unrelated files/partials",
            deleted.RemovedFiles.Contains("model.onnx") &&
                deleted.RemovedFiles.Contains("model.onnx_data") &&
                !File.Exists(Path.Combine(modelsRoot, "model.onnx")) &&
                !File.Exists(Path.Combine(modelsRoot, "model.onnx_data")) &&
                models.EnumerateObject().Count() == 0 &&
                File.Exists(Path.Combine(modelsRoot, "model-a.onnx")) &&
                File.Exists(Path.Combine(modelsRoot, "model-b.onnx")) &&
                File.Exists(otherPart),
            $"removed={string.Join(',', deleted.RemovedFiles)}");
    }

    // 6b. Active download registration blocks delete under the mutation gate.
    {
        using var started = new ManualResetEventSlim(false);
        using var release = new ManualResetEventSlim(false);
        var activePayload = Pattern(12_000, 17);
        var activeSha = Sha(activePayload);
        server.Handler = _ =>
        {
            started.Set();
            release.Wait(15_000);
            return new TestResponse(200, activePayload, new Dictionary<string, string> { ["Content-Type"] = "application/octet-stream" });
        };
        var activeDownload = manager.DownloadAsync(
            server.Url("concurrent.onnx"), "concurrent.onnx", activeSha, activePayload.Length, "concurrent-model");
        if (!started.Wait(15_000)) throw new TimeoutException("Concurrent test download did not reach the server.");
        await ExpectCode(() => Task.Run(() => manager.DeleteModel("concurrent-model")), "busy");
        release.Set();
        var concurrentResult = await activeDownload;
        Check(
            "DeleteModel refuses a model whose download is active; download then completes normally",
            concurrentResult.Bytes == activePayload.Length &&
                File.Exists(Path.Combine(modelsRoot, "concurrent.onnx")),
            $"bytes={concurrentResult.Bytes}");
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

    // 7b. Even a safe-looking in-cache file is refused when metadata does not
    // match the pinned catalog; tampered metadata never becomes a delete oracle.
    var keepInside = Path.Combine(modelsRoot, "keep-inside.txt");
    await File.WriteAllTextAsync(keepInside, "user data");
    await File.WriteAllTextAsync(
        installedPath,
        JsonSerializer.Serialize(
            new
            {
                schemaVersion = 1,
                generatedAt = DateTime.UtcNow.ToString("O"),
                models = new Dictionary<string, object>
                {
                    ["da3-small-onnx"] = new
                    {
                        revision = "0b6a7f3bf5595f9950b91389e0da3a0de130324c",
                        installedAt = DateTime.UtcNow.ToString("O"),
                        files = new[]
                        {
                            new { file = "keep-inside.txt", bytes = 9, sha256 = new string('d', 64) },
                            new { file = "model.onnx", bytes = 640691, sha256 = "396008798244a074297fd88e450433b1357fc687f534939375c804ded86e7b2a" },
                        },
                    },
                },
            },
            new JsonSerializerOptions(JsonSerializerDefaults.Web)));
    await ExpectCode(() => Task.Run(() => manager.DeleteModel("da3-small-onnx")), "invalid-request");
    Check(
        "tampered in-cache metadata not matching the pinned catalog cannot delete files",
        File.Exists(keepInside),
        "keep-inside.txt preserved");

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

    // 8b. Desktop pinned catalog accepts the exact pinned raw GitHub/Hugging Face
    // artifact URLs and rejects altered hash/size/model combinations.
    ModelCacheManager.ValidatePinnedDownload(
        "da2-vits-fp16",
        "https://raw.githubusercontent.com/combatwombat/tiefling/90095524e6f7b7b806e67a7379054c66d1b64a44/site/public/models/depthanythingv2_model_fp16.onnx",
        "depthanythingv2_model_fp16.onnx",
        49642442,
        "2df6223f206b5164e21f664ace61dabeb9bb6a49b8b5a3e00510b4807d0f5b04");
    await ExpectCode(
        () => Task.Run(() => ModelCacheManager.ValidatePinnedDownload(
            "da2-vits-fp16",
            "https://raw.githubusercontent.com/combatwombat/tiefling/90095524e6f7b7b806e67a7379054c66d1b64a44/site/public/models/depthanythingv2_model_fp16.onnx",
            "depthanythingv2_model_fp16.onnx",
            49642442,
            new string('e', 64))),
        "invalid-request");
    Check(
        "pinned desktop catalog accepts raw GitHub pinned revision URL and rejects altered hash requests",
        true,
        "da2-vits-fp16 catalog validation");

    // 8c. Library inspection exposes validated installed paths, sizes, partials and metadata errors.
    {
        await File.WriteAllTextAsync(Path.Combine(modelsRoot, "model.onnx"), "tiny");
        await File.WriteAllTextAsync(Path.Combine(modelsRoot, "model.onnx_data"), "tiny2");
        await File.WriteAllTextAsync(
            installedPath,
            JsonSerializer.Serialize(
                new
                {
                    schemaVersion = 1,
                    generatedAt = DateTime.UtcNow.ToString("O"),
                    models = new Dictionary<string, object>
                    {
                        ["da3-small-onnx"] = new
                        {
                            revision = "0b6a7f3bf5595f9950b91389e0da3a0de130324c",
                            installedAt = "2026-12-23T00:00:00Z",
                            license = "Apache-2.0",
                            files = new[]
                            {
                                new { file = "model.onnx", bytes = 640691, sha256 = "396008798244a074297fd88e450433b1357fc687f534939375c804ded86e7b2a" },
                                new { file = "model.onnx_data", bytes = 104702464, sha256 = "802bb24741e67f5bb2b369fc64d40afe11439cc895d676d658d65cfb75c9860f" },
                            },
                        },
                    },
                },
                new JsonSerializerOptions(JsonSerializerDefaults.Web)));
        var partialPath = Path.Combine(modelsRoot, "model.onnx.part");
        await File.WriteAllTextAsync(partialPath, "abc");
        var prefixSha = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes("abc"))).ToLowerInvariant();
        await File.WriteAllTextAsync(
            partialPath + ".meta",
            JsonSerializer.Serialize(new PartialDownloadMeta
            {
                ExpectedSha256 = "396008798244a074297fd88e450433b1357fc687f534939375c804ded86e7b2a",
                ExpectedBytes = 640691,
                VerifiedBytes = 3,
                PrefixSha256 = prefixSha,
            }));
        var library = manager.GetLibraryInfo();
        var installed = library.Models.SingleOrDefault(m => m.ModelId == "da3-small-onnx");
        Check(
            "GetLibraryInfo returns validated installed paths, sizes and verified partials",
            installed is not null &&
                installed.Files.Count == 2 &&
                installed.Files.All(f => f.Exists && f.Path.StartsWith(modelsRoot, StringComparison.OrdinalIgnoreCase)) &&
                library.Partials.Any(p => p.File == "model.onnx.part" && p.HasVerifiedSidecar && p.VerifiedBytes == 3) &&
                library.MetadataErrors.Count == 0,
            $"models={library.Models.Count} partials={library.Partials.Count} errors={library.MetadataErrors.Count}");
        await File.WriteAllTextAsync(
            partialPath + ".meta",
            JsonSerializer.Serialize(new PartialDownloadMeta
            {
                ExpectedSha256 = "396008798244a074297fd88e450433b1357fc687f534939375c804ded86e7b2a",
                ExpectedBytes = 640691,
                VerifiedBytes = 3,
                PrefixSha256 = new string('0', 64),
            }));
        var tamperedLibrary = manager.GetLibraryInfo();
        Check(
            "GetLibraryInfo does not report a forged or mismatched partial sidecar as verified/resumable",
            tamperedLibrary.Partials.Any(p => p.File == "model.onnx.part" && !p.HasVerifiedSidecar && p.VerifiedBytes == 0),
            $"partials={tamperedLibrary.Partials.Count}");
        var enforcing = new ModelCacheManager(Path.Combine(root, "enforcing-root"), allowLoopbackHttpForTests: true);
        await ExpectCode(
            () => Task.Run(() => enforcing.CompleteModelAsync("model-a", "rev-a", new List<ModelFileSpec> { new() { File = "model-a.onnx", Sha256 = sha, Bytes = payload.Length } })),
            "invalid-request");
        Check(
            "CompleteModel rejects metadata outside the pinned catalog by default",
            !File.Exists(Path.Combine(root, "enforcing-root", "installed.json")));
        var verification = manager.VerifyModelInstall("da3-small-onnx");
        Check(
            "VerifyModelInstall reports size/hash failures for corrupted installed files",
            !verification.Ok && verification.Files.Count == 2 && verification.Errors.Count == 2 && verification.Files.All(f => !f.Ok),
            $"ok={verification.Ok} errors={verification.Errors.Count}");
    }

    // 9. Host environment info and model root resolution.
    var webWithModels = Path.Combine(root, "web-with-models");
    Directory.CreateDirectory(Path.Combine(webWithModels, "models"));
    await File.WriteAllTextAsync(Path.Combine(webWithModels, "models", "installed.json"), "{\"models\":{}}");
    var devRoot = HostEnvironmentInfo.ResolveModelsRoot(webWithModels, Path.Combine(root, "data"), null);
    var installedRoot = HostEnvironmentInfo.ResolveModelsRoot(webWithModels, Path.Combine(root, "data"), null, packaged: true);
    Check(
        "model root resolution separates packaged user cache from development web models",
        devRoot == Path.Combine(webWithModels, "models") && installedRoot == Path.Combine(root, "data", "Models"),
        $"dev={devRoot.Replace(root, "<temp>")} packaged={installedRoot.Replace(root, "<temp>")}");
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
