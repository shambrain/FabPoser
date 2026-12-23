using System.Buffers;
using System.IO;
using System.Text.RegularExpressions;

namespace FabPoser.Desktop;

/// <summary>
/// Bounded streaming atomic file writer used by the WebView2 streaming save
/// endpoint. Data is copied to a sibling temporary file, flushed to disk and
/// moved into place only after the entire stream succeeds; failures remove the
/// temporary file and never touch the previous destination file. Orphaned
/// temporary files left by a terminated process are identifiable by name and
/// only removed when they are not locked by an active writer.
/// </summary>
public static class ProjectFileWriter
{
    // Matches parser maximum: 1 GiB assets + 4 MiB manifest + 24-byte header.
    public const long MaxBytes = 1024L * 1024 * 1024 + 4L * 1024 * 1024 + 24;
    /// <summary>Age guard for automatic orphan-temp cleanup to avoid racing a just-finalized temp.</summary>
    public static readonly TimeSpan AutoCleanupMinAge = TimeSpan.FromMinutes(10);
    private static readonly Regex TempNamePattern = new(@"^\..+\.[0-9a-f]{32}\.tmp$", RegexOptions.CultureInvariant);

    public static Task<long> WriteAtomicAsync(Stream input, string destinationPath, CancellationToken cancellationToken = default, long expectedBytes = -1, Action<string>? onStage = null)
        => Task.Run(() => WriteAtomic(input, destinationPath, cancellationToken, expectedBytes, onStage), cancellationToken);

    public static long WriteAtomic(Stream input, string destinationPath, CancellationToken cancellationToken = default, long expectedBytes = -1, Action<string>? onStage = null)
    {
        if (string.IsNullOrWhiteSpace(destinationPath)) throw new InvalidOperationException("Invalid destination path.");
        var fullPath = NativePathSafety.NormalizeUserSelectedFile(destinationPath);
        var directory = Path.GetDirectoryName(fullPath) ?? throw new InvalidOperationException("Invalid destination folder.");
        if (!Directory.Exists(directory)) throw new DirectoryNotFoundException("Destination folder does not exist.");
        if (expectedBytes > MaxBytes) throw new IOException("Project file exceeds the supported size limit.");
        // Best-effort cleanup of stale temp files from earlier crashed saves. Age-guarded
        // and lock-checked so active writers or just-finalized temps are never deleted.
        CleanupOrphanedTemps(directory, AutoCleanupMinAge);
        onStage?.Invoke("temp-create");
        var tempPath = Path.Combine(directory, $".{Path.GetFileName(fullPath)}.{Guid.NewGuid():N}.tmp");
        var buffer = ArrayPool<byte>.Shared.Rent(262144);
        long total = 0;
        var wroteFirstChunk = false;
        try
        {
            using (var output = new FileStream(
                tempPath,
                FileMode.CreateNew,
                FileAccess.Write,
                FileShare.None,
                262144,
                FileOptions.SequentialScan))
            {
                int read;
                while ((read = input.Read(buffer, 0, buffer.Length)) > 0)
                {
                    cancellationToken.ThrowIfCancellationRequested();
                    total += read;
                    if (total > MaxBytes)
                        throw new IOException("Project file exceeds the supported size limit.");
                    output.Write(buffer, 0, read);
                    if (!wroteFirstChunk)
                    {
                        wroteFirstChunk = true;
                        onStage?.Invoke("mid-stream");
                    }
                }
                onStage?.Invoke("length-validate");
                // Verify the complete stream length before replacing the destination.
                if (expectedBytes >= 0 && total != expectedBytes)
                    throw new IOException($"Save stream ended early ({total} of {expectedBytes} bytes); previous file was preserved.");
                onStage?.Invoke("flush");
                output.Flush(true);
            }
            onStage?.Invoke("replace");
            File.Move(tempPath, fullPath, overwrite: true);
            return total;
        }
        finally
        {
            ArrayPool<byte>.Shared.Return(buffer);
            if (File.Exists(tempPath))
            {
                try { File.Delete(tempPath); } catch { /* best effort cleanup */ }
            }
        }
    }

    /// <summary>
    /// Removes incomplete temp files matching this writer's strict name pattern.
    /// Files that are currently locked by an active writer, are newer than
    /// minAge, or do not match the temp pattern are left untouched.
    /// </summary>
    public static int CleanupOrphanedTemps(string directory, TimeSpan? minAge = null)
    {
        if (string.IsNullOrWhiteSpace(directory) || !Directory.Exists(directory)) return 0;
        var cutoff = minAge is { } age && age > TimeSpan.Zero ? DateTime.UtcNow - age : DateTime.MinValue;
        var removed = 0;
        foreach (var path in Directory.EnumerateFiles(directory, ".*.tmp"))
        {
            var name = Path.GetFileName(path);
            if (!TempNamePattern.IsMatch(name)) continue;
            // Never follow a reparse-point temp name to an arbitrary target.
            if (NativePathSafety.IsReparsePoint(path)) continue;
            try
            {
                if (cutoff != DateTime.MinValue && File.GetLastWriteTimeUtc(path) > cutoff) continue;
                // If another writer has this temp file open with FileShare.None,
                // this open fails and the active save is preserved.
                using (new FileStream(path, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
                {
                }
                File.Delete(path);
                removed++;
            }
            catch (IOException)
            {
                // Locked by an active writer or transient IO failure: skip safely.
            }
            catch (UnauthorizedAccessException)
            {
                // Skip files we cannot safely inspect/delete.
            }
        }
        return removed;
    }
}
