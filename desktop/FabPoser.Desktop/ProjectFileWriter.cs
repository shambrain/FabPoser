using System.Buffers;
using System.IO;

namespace FabPoser.Desktop;

/// <summary>
/// Bounded streaming atomic file writer used by the WebView2 streaming save
/// endpoint. Data is copied to a sibling temporary file, flushed to disk and
/// moved into place only after the entire stream succeeds; failures remove the
/// temporary file and never touch the previous destination file.
/// </summary>
public static class ProjectFileWriter
{
    public const long MaxBytes = 1088L * 1024 * 1024;

    public static Task<long> WriteAtomicAsync(Stream input, string destinationPath, CancellationToken cancellationToken = default)
        => Task.Run(() => WriteAtomic(input, destinationPath, cancellationToken), cancellationToken);

    public static long WriteAtomic(Stream input, string destinationPath, CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(destinationPath)) throw new InvalidOperationException("Invalid destination path.");
        var fullPath = Path.GetFullPath(destinationPath);
        var directory = Path.GetDirectoryName(fullPath) ?? throw new InvalidOperationException("Invalid destination folder.");
        if (!Directory.Exists(directory)) throw new DirectoryNotFoundException("Destination folder does not exist.");
        var tempPath = Path.Combine(directory, $".{Path.GetFileName(fullPath)}.{Guid.NewGuid():N}.tmp");
        var buffer = ArrayPool<byte>.Shared.Rent(262144);
        long total = 0;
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
                }
                output.Flush(true);
            }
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
}
