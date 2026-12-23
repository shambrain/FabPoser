using System.IO;

namespace FabPoser.Desktop;

/// <summary>
/// Canonical path, containment, alternate-data-stream and reparse-point checks for
/// native file operations. Paths received from WebView2 are never trusted directly.
/// </summary>
public static class NativePathSafety
{
    private static readonly HashSet<string> ReservedDeviceNames = new(StringComparer.OrdinalIgnoreCase)
    {
        "CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$",
        "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
        "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
    };

    private static bool HasReservedDeviceName(string fullPath)
    {
        var root = Path.GetPathRoot(fullPath) ?? string.Empty;
        var relative = fullPath[root.Length..];
        foreach (var segment in relative.Split(new[] { Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar }, StringSplitOptions.RemoveEmptyEntries))
        {
            // Windows treats trailing dots/spaces as stripped and resolves a
            // reserved device base name even when an extension is present.
            var trimmed = segment.TrimEnd(' ', '.');
            if (trimmed.Length == 0) continue;
            var dot = trimmed.IndexOf('.');
            var baseName = dot >= 0 ? trimmed[..dot] : trimmed;
            if (ReservedDeviceNames.Contains(baseName)) return true;
        }
        return false;
    }

    public static string NormalizeRoot(string root)
    {
        if (string.IsNullOrWhiteSpace(root)) throw new InvalidOperationException("Root path is missing.");
        var full = NormalizeFullPath(root);
        var pathRoot = Path.GetPathRoot(full) ?? string.Empty;
        if (full.Length > pathRoot.Length) full = full.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        return full;
    }

    public static string NormalizeFullPath(string path)
    {
        if (string.IsNullOrWhiteSpace(path)) throw new InvalidOperationException("Path is missing.");
        if (path.IndexOf('\0') >= 0) throw new InvalidOperationException("Path contains a NUL character.");
        var full = Path.GetFullPath(path);
        var root = Path.GetPathRoot(full) ?? string.Empty;
        var relative = full[root.Length..];
        if (relative.Contains(':'))
            throw new InvalidOperationException("Alternate data streams are not permitted in FabPoser-managed paths.");
        foreach (var segment in relative.Split(new[] { Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar }, StringSplitOptions.RemoveEmptyEntries))
        {
            // Win32 strips trailing dots/spaces, so lexical containment checks
            // must reject aliases such as '.. ' instead of trusting the prefix.
            var normalizedSegment = segment.TrimEnd(' ', '.');
            if (normalizedSegment.Length == 0 || !string.Equals(normalizedSegment, segment, StringComparison.Ordinal))
                throw new InvalidOperationException("Path segments with trailing dots or spaces are not permitted in FabPoser paths.");
        }
        if (HasReservedDeviceName(full))
            throw new InvalidOperationException("Reserved Windows device names are not permitted in FabPoser paths.");
        return full;
    }

    /// <summary>Detects live and dangling reparse points without requiring the target to exist.</summary>
    public static bool IsReparsePoint(string path)
    {
        try
        {
            if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0) return true;
        }
        catch (FileNotFoundException) { }
        catch (DirectoryNotFoundException) { }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
        try
        {
            if (new FileInfo(path).LinkTarget is not null) return true;
        }
        catch { }
        try
        {
            if (new DirectoryInfo(path).LinkTarget is not null) return true;
        }
        catch { }
        return false;
    }

    public static bool IsContained(string root, string candidate)
    {
        var rootFull = NormalizeRoot(root);
        var full = NormalizeFullPath(candidate);
        var prefix = rootFull.EndsWith(Path.DirectorySeparatorChar) ? rootFull : rootFull + Path.DirectorySeparatorChar;
        return full.StartsWith(prefix, StringComparison.OrdinalIgnoreCase);
    }

    public static void EnsureNoReparsePoint(string root, string candidate, bool includeRoot = true)
    {
        var rootFull = NormalizeRoot(root);
        var full = NormalizeFullPath(candidate);
        if (!IsContained(rootFull, full))
            throw new InvalidOperationException("Path escapes the allowed FabPoser root.");
        if (includeRoot && IsReparsePoint(rootFull))
            throw new InvalidOperationException($"Refusing reparse point at managed root: {rootFull}");
        var relative = Path.GetRelativePath(rootFull, full);
        var current = rootFull;
        foreach (var segment in relative.Split(new[] { Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar }, StringSplitOptions.RemoveEmptyEntries))
        {
            if (segment is "." or "..")
                throw new InvalidOperationException("Path contains a disallowed relative segment.");
            current = Path.Combine(current, segment);
            if (IsReparsePoint(current))
                throw new InvalidOperationException($"Refusing to use reparse point inside a managed root: {current}");
        }
    }

    public static string ResolveContainedFile(string root, string fileName, bool flatName = true)
    {
        if (string.IsNullOrWhiteSpace(fileName))
            throw new InvalidOperationException("File name is missing.");
        if (fileName.IndexOf('\0') >= 0)
            throw new InvalidOperationException("File name contains a NUL character.");
        if (flatName && (fileName.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 || fileName.Contains(':')))
            throw new InvalidOperationException("File name is not a valid flat FabPoser filename.");
        if (Path.IsPathRooted(fileName))
            throw new InvalidOperationException("Absolute paths are not accepted for managed cache file names.");
        var rootFull = NormalizeRoot(root);
        var full = NormalizeFullPath(Path.Combine(rootFull, fileName));
        if (!IsContained(rootFull, full))
            throw new InvalidOperationException("File path escapes the managed FabPoser root.");
        EnsureNoReparsePoint(rootFull, full);
        if (Directory.Exists(full))
            throw new InvalidOperationException("A directory exists where a managed file is expected.");
        if (IsReparsePoint(full))
            throw new InvalidOperationException("Refusing to use a reparse-point file.");
        return full;
    }

    /// <summary>
    /// Validates a destination explicitly chosen by the user in a native save dialog.
    /// Unlike model/recovery paths it is not root-contained, but still must be a
    /// canonical, non-ADS, non-directory path in an existing directory.
    /// </summary>
    public static string NormalizeUserSelectedFile(string destinationPath)
    {
        var full = NormalizeFullPath(destinationPath);
        if (Directory.Exists(full))
            throw new IOException("Selected destination is an existing directory.");
        if (IsReparsePoint(full))
            throw new IOException("Refusing to overwrite a reparse-point destination.");
        var folder = Path.GetDirectoryName(full) ?? throw new IOException("Destination folder is missing.");
        if (!Directory.Exists(folder))
            throw new DirectoryNotFoundException("Destination folder does not exist.");
        return full;
    }
}
