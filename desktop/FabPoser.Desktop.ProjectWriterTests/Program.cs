using System.Diagnostics;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using FabPoser.Desktop;

// Child mode used by the process-termination and active-save tests.
if (args.Length >= 4 && args[0] == "--slow-child")
{
    var dest = args[1];
    var expected = long.Parse(args[2]);
    var delayMs = int.Parse(args[3]);
    var input = new SlowStream(expected, 64 * 1024, delayMs);
    try
    {
        await ProjectFileWriter.WriteAtomicAsync(input, dest, default, expectedBytes: expected);
        return 0;
    }
    catch (Exception ex)
    {
        Console.Error.WriteLine(ex.Message);
        return 2;
    }
}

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

static string[] Temps(string dir) => Directory.GetFiles(dir, ".*.tmp");

var root = Path.Combine(Path.GetTempPath(), "fabposer-writer-recovery-" + Guid.NewGuid().ToString("N"));
Directory.CreateDirectory(root);
try
{
    var previous = Encoding.UTF8.GetBytes("previous-valid-project-bytes");
    var previousSha = Sha(previous);
    var newBytes = Encoding.UTF8.GetBytes("new-complete-project-bytes");

    // 1. Controlled failure injection at each writer stage: previous destination
    // must remain byte-identical and temp files must be removed.
    foreach (var stage in new[] { "temp-create", "mid-stream", "length-validate", "flush", "replace" })
    {
        var dest = Path.Combine(root, $"stage-{stage}.fabposer");
        await File.WriteAllBytesAsync(dest, previous);
        var threw = false;
        try
        {
            await ProjectFileWriter.WriteAtomicAsync(
                new MemoryStream(newBytes),
                dest,
                default,
                expectedBytes: newBytes.Length,
                onStage: s => { if (s == stage) throw new IOException($"Injected failure at stage {s}"); });
        }
        catch (IOException)
        {
            threw = true;
        }
        var after = await File.ReadAllBytesAsync(dest);
        Check(
            $"writer failure at {stage} preserves previous destination and removes temp",
            threw && Sha(after) == previousSha && Temps(root).Length == 0,
            $"threw={threw} temp={Temps(root).Length}");
    }

    // 2. Mid-stream read failure from the input stream.
    {
        var dest = Path.Combine(root, "read-failure.fabposer");
        await File.WriteAllBytesAsync(dest, previous);
        var threw = false;
        try
        {
            await ProjectFileWriter.WriteAtomicAsync(new FailingStream(Encoding.UTF8.GetBytes("partial-new-data")), dest);
        }
        catch (IOException)
        {
            threw = true;
        }
        var after = await File.ReadAllBytesAsync(dest);
        Check(
            "writer mid-stream read failure preserves previous destination and removes temp",
            threw && Sha(after) == previousSha && Temps(root).Length == 0,
            $"threw={threw} temp={Temps(root).Length}");
    }

    // 3. Truncated stream vs declared expected length is rejected before replacement.
    {
        var dest = Path.Combine(root, "length.fabposer");
        await File.WriteAllBytesAsync(dest, previous);
        var threw = false;
        try
        {
            await ProjectFileWriter.WriteAtomicAsync(new MemoryStream(newBytes), dest, default, expectedBytes: newBytes.Length + 7);
        }
        catch (IOException)
        {
            threw = true;
        }
        var after = await File.ReadAllBytesAsync(dest);
        Check(
            "writer final length validation rejects truncation and preserves previous destination",
            threw && Sha(after) == previousSha && Temps(root).Length == 0,
            $"threw={threw} temp={Temps(root).Length}");
    }

    // 4. Orphan temp identification/cleanup only removes strict temp pattern and
    // never deletes valid projects or unrelated temp-looking files.
    {
        var dir = Path.Combine(root, "cleanup");
        Directory.CreateDirectory(dir);
        var valid = Path.Combine(dir, "valid.fabposer");
        await File.WriteAllBytesAsync(valid, previous);
        var orphan = Path.Combine(dir, $".valid.fabposer.{Guid.NewGuid():N}.tmp");
        await File.WriteAllBytesAsync(orphan, Encoding.UTF8.GetBytes("orphan"));
        var unrelated = Path.Combine(dir, ".other.tmp");
        await File.WriteAllBytesAsync(unrelated, Encoding.UTF8.GetBytes("unrelated"));
        var keptYoung = ProjectFileWriter.CleanupOrphanedTemps(dir, ProjectFileWriter.AutoCleanupMinAge);
        var youngPreserved = keptYoung == 0 && File.Exists(orphan);
        var removed = ProjectFileWriter.CleanupOrphanedTemps(dir);
        Check(
            "orphan cleanup removes only crashed-writer temp files and age guard protects recent temps",
            youngPreserved && removed == 1 && !File.Exists(orphan) && File.Exists(valid) && File.Exists(unrelated) && Sha(await File.ReadAllBytesAsync(valid)) == previousSha,
            $"youngPreserved={youngPreserved} removed={removed} orphan={File.Exists(orphan)} valid={File.Exists(valid)} unrelated={File.Exists(unrelated)}");
    }

    // Helper to launch this harness as a child writer.
    static Process StartChild(string dest, long bytes, int delayMs)
    {
        var exe = Environment.ProcessPath ?? throw new InvalidOperationException("No process path");
        var psi = new ProcessStartInfo
        {
            UseShellExecute = false,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            CreateNoWindow = true,
        };
        if (exe.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
        {
            psi.FileName = exe;
        }
        else
        {
            psi.FileName = exe;
            psi.ArgumentList.Add(Assembly.GetExecutingAssembly().Location);
        }
        psi.ArgumentList.Add("--slow-child");
        psi.ArgumentList.Add(dest);
        psi.ArgumentList.Add(bytes.ToString());
        psi.ArgumentList.Add(delayMs.ToString());
        return Process.Start(psi) ?? throw new InvalidOperationException("Child writer did not start");
    }

    static async Task WaitForTemp(string dir, int timeoutMs)
    {
        var start = Environment.TickCount64;
        while (Environment.TickCount64 - start < timeoutMs)
        {
            if (Temps(dir).Length > 0) return;
            await Task.Delay(25);
        }
        throw new TimeoutException("Child writer did not create a temp file in time.");
    }

    // 5. Application/process termination during an active save: previous valid
    // destination remains intact; orphaned temp is identified and cleaned up.
    {
        var dir = Path.Combine(root, "kill");
        Directory.CreateDirectory(dir);
        var dest = Path.Combine(dir, "project.fabposer");
        await File.WriteAllBytesAsync(dest, previous);
        var childBytes = 8L * 1024 * 1024;
        using var child = StartChild(dest, childBytes, 120);
        await WaitForTemp(dir, 10000);
        await Task.Delay(250);
        child.Kill(entireProcessTree: true);
        await child.WaitForExitAsync();
        var afterKill = await File.ReadAllBytesAsync(dest);
        var tempAfterKill = Temps(dir);
        var removed = ProjectFileWriter.CleanupOrphanedTemps(dir);
        var afterCleanup = await File.ReadAllBytesAsync(dest);
        Check(
            "terminated writer process leaves previous project intact and orphan temp is cleaned",
            Sha(afterKill) == previousSha && tempAfterKill.Length == 1 && removed == 1 && Temps(dir).Length == 0 && Sha(afterCleanup) == previousSha,
            $"tempBeforeCleanup={tempAfterKill.Length} removed={removed} tempAfter={Temps(dir).Length}");
    }

    // 6. Cleanup must not delete an active writer's temp or valid destination.
    {
        var dir = Path.Combine(root, "active");
        Directory.CreateDirectory(dir);
        var dest = Path.Combine(dir, "project.fabposer");
        await File.WriteAllBytesAsync(dest, previous);
        var childBytes = 1024 * 1024;
        using var child = StartChild(dest, childBytes, 120);
        await WaitForTemp(dir, 10000);
        await Task.Delay(150);
        var removedDuring = ProjectFileWriter.CleanupOrphanedTemps(dir);
        var tempStillThere = Temps(dir).Length == 1;
        var destStillPrevious = Sha(await File.ReadAllBytesAsync(dest)) == previousSha;
        await child.WaitForExitAsync();
        var exit = child.ExitCode;
        var finalBytes = await File.ReadAllBytesAsync(dest);
        Check(
            "cleanup preserves active save and active writer completes atomically",
            removedDuring == 0 && tempStillThere && destStillPrevious && exit == 0 && finalBytes.Length == childBytes && Temps(dir).Length == 0,
            $"removedDuring={removedDuring} tempStill={tempStillThere} exit={exit} finalBytes={finalBytes.Length}");
    }

    // 7. Real File.Move replacement failure (destination held open with FileShare.None):
    // temp must be cleaned and the locked destination remains untouched.
    {
        var dest = Path.Combine(root, "replace-failure.fabposer");
        await File.WriteAllBytesAsync(dest, previous);
        var threw = false;
        using (var held = new FileStream(dest, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
        {
            try
            {
                await ProjectFileWriter.WriteAtomicAsync(new MemoryStream(newBytes), dest, default, expectedBytes: newBytes.Length);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                threw = true;
            }
        }
        var after = await File.ReadAllBytesAsync(dest);
        Check(
            "real destination replacement failure preserves previous project and removes temp",
            threw && Sha(after) == previousSha && Temps(root).Length == 0,
            $"threw={threw} temp={Temps(root).Length}");
    }

    // 8. Simulated disk-full fault injected on the input stream (IOException
    // ERROR_DISK_FULL) preserves the previous project; a restarted writer process
    // can then atomically replace it. This is input-side fault injection, not a
    // literal full-volume test or an output FileStream write failure.
    {
        var dest = Path.Combine(root, "disk-full.fabposer");
        await File.WriteAllBytesAsync(dest, previous);
        const int diskFullHResult = unchecked((int)0x80070070);
        var threw = false;
        var sawDiskFull = false;
        try
        {
            await ProjectFileWriter.WriteAtomicAsync(
                new FailingStream(Encoding.UTF8.GetBytes("new-data-before-disk-full"), diskFullHResult),
                dest);
        }
        catch (IOException ex)
        {
            threw = true;
            sawDiskFull = (ex.HResult & 0xFFFF) == 0x70;
        }
        var afterFailure = await File.ReadAllBytesAsync(dest);
        var tempAfterFailure = Temps(root).Length;
        var childBytes = 512 * 1024;
        using var child = StartChild(dest, childBytes, 5);
        await child.WaitForExitAsync();
        var afterRecovery = await File.ReadAllBytesAsync(dest);
        var tempAfterRecovery = Temps(root).Length;
        Check(
            "simulated input-stream disk-full fault preserves previous project; restarted writer recovers atomically",
            threw && sawDiskFull && Sha(afterFailure) == previousSha && tempAfterFailure == 0 &&
                child.ExitCode == 0 && afterRecovery.Length == childBytes && Sha(afterRecovery) != previousSha && tempAfterRecovery == 0,
            $"threw={threw} diskFull={sawDiskFull} tempBefore={tempAfterFailure} childExit={child.ExitCode} finalBytes={afterRecovery.Length} tempAfter={tempAfterRecovery}");
    }

    // 10. Fixed, bounded, ACL-hardened autosave recovery slot.
    {
        var dataRoot = Path.Combine(root, "data");
        var store = new ProjectRecoveryStore(dataRoot);
        var otherDestination = Path.Combine(root, "user-destination.fabposer");
        await File.WriteAllBytesAsync(otherDestination, previous);
        var initial = store.GetInfo();
        var recoveryBytes = Encoding.UTF8.GetBytes("recovery-project-v1");
        await ProjectFileWriter.WriteAtomicAsync(new MemoryStream(recoveryBytes), store.RecoveryPath, default, expectedBytes: recoveryBytes.Length);
        store.RecordSaved("User's work", recoveryBytes.Length, DateTime.UtcNow);
        var info = store.GetInfo();
        Check(
            "recovery store exposes fixed versioned bounded path with private ACL and metadata",
            !initial.Exists &&
                info.Exists &&
                info.Bytes == recoveryBytes.Length &&
                info.MetadataVersion == ProjectRecoveryStore.CurrentSchemaVersion &&
                info.ProjectName == "User's work" &&
                store.RecoveryPath.StartsWith(store.RecoveryDirectory, StringComparison.OrdinalIgnoreCase) &&
                WindowsAcl.HasPrivateAcl(store.RecoveryDirectory) &&
                File.ReadAllBytes(store.RecoveryPath).SequenceEqual(recoveryBytes) &&
                File.ReadAllBytes(otherDestination).SequenceEqual(previous),
            $"bytes={info.Bytes} metadata={info.MetadataVersion} acl={WindowsAcl.HasPrivateAcl(store.RecoveryDirectory)}");
        var failedReplace = false;
        try
        {
            await ProjectFileWriter.WriteAtomicAsync(new MemoryStream(newBytes), store.RecoveryPath, default, expectedBytes: newBytes.Length + 5);
        }
        catch (IOException)
        {
            failedReplace = true;
        }
        Check(
            "failed recovery write preserves previous recovery file and user destination",
            failedReplace &&
                File.ReadAllBytes(store.RecoveryPath).SequenceEqual(recoveryBytes) &&
                File.ReadAllBytes(otherDestination).SequenceEqual(previous) &&
                Temps(store.RecoveryDirectory).Length == 0,
            $"failed={failedReplace} temp={Temps(store.RecoveryDirectory).Length}");
        await File.WriteAllTextAsync(store.MetadataPath, "{corrupt");
        var corruptMeta = store.GetInfo();
        Check(
            "corrupt recovery metadata is not trusted and does not hide recovery file",
            corruptMeta.Exists && corruptMeta.MetadataVersion is null && corruptMeta.Bytes == recoveryBytes.Length);
        store.Clear();
        Check("clear recovery removes both recovery file and metadata", !File.Exists(store.RecoveryPath) && !File.Exists(store.MetadataPath) && !store.GetInfo().Exists);
        store.Clear();
    }

    // 9. Multiple consecutive failed saves preserve the last completed project;
    // a subsequent successful save atomically replaces it and leaves no temps.
    {
        var dest = Path.Combine(root, "consecutive-failures.fabposer");
        await File.WriteAllBytesAsync(dest, previous);
        var failures = 0;
        var previousIntact = true;
        for (var attempt = 0; attempt < 3; attempt++)
        {
            try
            {
                if (attempt == 0)
                {
                    await ProjectFileWriter.WriteAtomicAsync(
                        new FailingStream(Encoding.UTF8.GetBytes("partial-consecutive"), unchecked((int)0x80070070)),
                        dest);
                }
                else if (attempt == 1)
                {
                    await ProjectFileWriter.WriteAtomicAsync(new MemoryStream(newBytes), dest, default, expectedBytes: newBytes.Length + 11);
                }
                else
                {
                    using var held = new FileStream(dest, FileMode.Open, FileAccess.ReadWrite, FileShare.None);
                    await ProjectFileWriter.WriteAtomicAsync(new MemoryStream(newBytes), dest, default, expectedBytes: newBytes.Length);
                }
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                failures++;
            }
            var readBack = await File.ReadAllBytesAsync(dest);
            if (Sha(readBack) != previousSha || Temps(root).Length != 0) previousIntact = false;
        }
        await ProjectFileWriter.WriteAtomicAsync(new MemoryStream(newBytes), dest, default, expectedBytes: newBytes.Length);
        var final = await File.ReadAllBytesAsync(dest);
        Check(
            "three consecutive failed saves preserve last completed project; next save succeeds atomically",
            failures == 3 && previousIntact && Sha(final) == Sha(newBytes) && Temps(root).Length == 0,
            $"failures={failures} previousIntact={previousIntact} finalMatch={Sha(final) == Sha(newBytes)} temp={Temps(root).Length}");
    }
}
finally
{
    try { Directory.Delete(root, true); } catch { /* best effort */ }
}

var result = new { generatedAt = DateTime.UtcNow.ToString("O"), passed = checks.Count, failed = 0, checks };
if (!string.IsNullOrWhiteSpace(outputPath))
{
    Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(outputPath))!);
    await File.WriteAllTextAsync(outputPath, JsonSerializer.Serialize(result, new JsonSerializerOptions { WriteIndented = true }) + "\n");
}
Console.WriteLine($"PROJECT_WRITER_CHECKS_PASSED {checks.Count}");
return 0;

sealed class SlowStream : Stream
{
    private readonly long _length;
    private readonly int _chunk;
    private readonly int _delayMs;
    private long _pos;
    public SlowStream(long length, int chunk, int delayMs) { _length = length; _chunk = chunk; _delayMs = delayMs; }
    public override bool CanRead => true;
    public override bool CanSeek => false;
    public override bool CanWrite => false;
    public override long Length => _length;
    public override long Position { get => _pos; set => throw new NotSupportedException(); }
    public override void Flush() { }
    public override int Read(byte[] buffer, int offset, int count)
    {
        if (_pos >= _length) return 0;
        if (_delayMs > 0) Thread.Sleep(_delayMs);
        var n = (int)Math.Min(Math.Min(count, _chunk), _length - _pos);
        for (var i = 0; i < n; i++) buffer[offset + i] = (byte)((_pos + i) % 251);
        _pos += n;
        return n;
    }
    public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
    {
        if (_pos >= _length) return ValueTask.FromResult(0);
        if (_delayMs > 0) Thread.Sleep(_delayMs);
        var n = (int)Math.Min(Math.Min(buffer.Length, _chunk), _length - _pos);
        for (var i = 0; i < n; i++) buffer.Span[i] = (byte)((_pos + i) % 251);
        _pos += n;
        return ValueTask.FromResult(n);
    }
    public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
    public override void SetLength(long value) => throw new NotSupportedException();
    public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
}

sealed class FailingStream : Stream
{
    private readonly byte[] _data;
    private readonly int _hresult;
    private int _pos;
    public FailingStream(byte[] data, int? hresult = null)
    {
        _data = data;
        _hresult = hresult ?? unchecked((int)0x8007001F); // generic I/O failure unless a specific failure is injected
    }
    public override bool CanRead => true;
    public override bool CanSeek => false;
    public override bool CanWrite => false;
    public override long Length => throw new NotSupportedException();
    public override long Position { get => _pos; set => throw new NotSupportedException(); }
    public override void Flush() { }
    public override int Read(byte[] buffer, int offset, int count)
    {
        if (_pos >= _data.Length) throw new IOException("Simulated mid-stream disk/source failure.", _hresult);
        var n = Math.Min(count, _data.Length - _pos);
        Array.Copy(_data, _pos, buffer, offset, n);
        _pos += n;
        return n;
    }
    public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
    {
        if (_pos >= _data.Length) throw new IOException("Simulated mid-stream disk/source failure.", _hresult);
        var n = Math.Min(buffer.Length, _data.Length - _pos);
        _data.AsSpan(_pos, n).CopyTo(buffer.Span);
        _pos += n;
        return ValueTask.FromResult(n);
    }
    public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
    public override void SetLength(long value) => throw new NotSupportedException();
    public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
}
