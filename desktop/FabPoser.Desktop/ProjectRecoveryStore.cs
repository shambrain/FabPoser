using System.IO;
using System.Text.Json;

namespace FabPoser.Desktop;

public sealed class ProjectRecoveryMetadata
{
    public int SchemaVersion { get; init; }
    public string Kind { get; init; } = string.Empty;
    public string ProjectName { get; init; } = string.Empty;
    public long Bytes { get; init; }
    public string SavedAtUtc { get; init; } = string.Empty;
}

public sealed class ProjectRecoveryInfo
{
    public bool Exists { get; init; }
    public long Bytes { get; init; }
    public string ModifiedAtUtc { get; init; } = string.Empty;
    public int? MetadataVersion { get; init; }
    public string? SavedAtUtc { get; init; }
    public string? ProjectName { get; init; }
}

/// <summary>
/// Fixed, versioned, ACL-hardened autosave recovery slot. One bounded recovery
/// file is kept under the app data root and is never placed in a user project
/// folder. Recovery loading is validated by the regular project parser in the UI.
/// </summary>
public sealed class ProjectRecoveryStore
{
    public const int CurrentSchemaVersion = 1;
    public const string RecoveryFileName = "autosave-v1.fabposer";
    public const string MetadataFileName = "autosave-v1.json";
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web) { WriteIndented = true };

    public string RecoveryDirectory { get; }
    public string RecoveryPath { get; }
    public string MetadataPath { get; }

    public ProjectRecoveryStore(string dataRoot)
    {
        if (string.IsNullOrWhiteSpace(dataRoot))
            throw new InvalidOperationException("FabPoser data root is missing for project recovery.");
        var root = NativePathSafety.NormalizeRoot(dataRoot);
        var recoveryDir = Path.Combine(root, "Recovery");
        var fullDir = NativePathSafety.NormalizeFullPath(recoveryDir);
        if (!fullDir.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("Recovery directory escapes the FabPoser data root.");
        RecoveryDirectory = fullDir;
        RecoveryPath = NativePathSafety.NormalizeFullPath(Path.Combine(RecoveryDirectory, RecoveryFileName));
        MetadataPath = NativePathSafety.NormalizeFullPath(Path.Combine(RecoveryDirectory, MetadataFileName));
        WindowsAcl.EnsurePrivateDirectory(RecoveryDirectory);
        NativePathSafety.EnsureNoReparsePoint(root, RecoveryPath, includeRoot: false);
        NativePathSafety.EnsureNoReparsePoint(root, MetadataPath, includeRoot: false);
    }

    public ProjectRecoveryInfo GetInfo()
    {
        NativePathSafety.EnsureNoReparsePoint(Path.GetDirectoryName(RecoveryDirectory)!, RecoveryPath, includeRoot: false);
        NativePathSafety.EnsureNoReparsePoint(Path.GetDirectoryName(RecoveryDirectory)!, MetadataPath, includeRoot: false);
        if (!File.Exists(RecoveryPath))
        {
            return new ProjectRecoveryInfo { Exists = false };
        }
        var info = new FileInfo(RecoveryPath);
        ProjectRecoveryMetadata? metadata = null;
        int? metadataVersion = null;
        try
        {
            var raw = File.ReadAllText(MetadataPath);
            if (raw.Length > 16 * 1024) throw new IOException("Recovery metadata exceeds the supported size.");
            var parsed = JsonSerializer.Deserialize<ProjectRecoveryMetadata>(raw, JsonOptions);
            if (parsed is { } candidate && string.Equals(candidate.Kind, "fabposer-autosave", StringComparison.Ordinal))
            {
                if (candidate.SchemaVersion != CurrentSchemaVersion)
                {
                    // Preserve unsupported versions so the UI warns accurately.
                    metadataVersion = candidate.SchemaVersion;
                }
                else if (candidate.Bytes == info.Length)
                {
                    var savedName = (candidate.ProjectName ?? string.Empty).Trim();
                    if (savedName.Length > 120) savedName = savedName[..120];
                    if (savedName.Any(char.IsControl)) savedName = string.Empty;
                    DateTime savedTime;
                    var validTime = DateTime.TryParse(
                        candidate.SavedAtUtc,
                        System.Globalization.CultureInfo.InvariantCulture,
                        System.Globalization.DateTimeStyles.RoundtripKind,
                        out savedTime);
                    if (validTime)
                    {
                        metadataVersion = candidate.SchemaVersion;
                        metadata = new ProjectRecoveryMetadata
                        {
                            SchemaVersion = candidate.SchemaVersion,
                            Kind = candidate.Kind,
                            ProjectName = savedName,
                            Bytes = info.Length,
                            SavedAtUtc = savedTime.ToUniversalTime().ToString("O"),
                        };
                    }
                }
            }
        }
        catch
        {
            // Corrupt metadata does not hide the existence of a recovery file;
            // the loader still validates the actual project container.
        }
        return new ProjectRecoveryInfo
        {
            Exists = true,
            Bytes = info.Length,
            ModifiedAtUtc = info.LastWriteTimeUtc.ToString("O"),
            MetadataVersion = metadata?.SchemaVersion ?? metadataVersion,
            SavedAtUtc = metadata?.SavedAtUtc,
            ProjectName = metadata?.ProjectName,
        };
    }

    public void RecordSaved(string? projectName, long bytes, DateTime savedAtUtc)
    {
        var name = (projectName ?? string.Empty).Trim();
        if (name.Length > 120) name = name[..120];
        if (name.Any(char.IsControl)) name = string.Empty;
        var metadata = new ProjectRecoveryMetadata
        {
            SchemaVersion = CurrentSchemaVersion,
            Kind = "fabposer-autosave",
            ProjectName = name,
            Bytes = bytes,
            SavedAtUtc = savedAtUtc.ToUniversalTime().ToString("O"),
        };
        var tmp = Path.Combine(RecoveryDirectory, $".{MetadataFileName}.{Guid.NewGuid():N}.tmp");
        try
        {
            File.WriteAllText(tmp, JsonSerializer.Serialize(metadata, JsonOptions));
            File.Move(tmp, MetadataPath, overwrite: true);
        }
        finally
        {
            try { if (File.Exists(tmp)) File.Delete(tmp); } catch { /* best effort */ }
        }
    }

    public void Clear()
    {
        NativePathSafety.EnsureNoReparsePoint(Path.GetDirectoryName(RecoveryDirectory)!, RecoveryPath, includeRoot: false);
        NativePathSafety.EnsureNoReparsePoint(Path.GetDirectoryName(RecoveryDirectory)!, MetadataPath, includeRoot: false);
        foreach (var path in new[] { MetadataPath, RecoveryPath })
        {
            if (!File.Exists(path)) continue;
            Exception? lastError = null;
            // Bounded retry for transient sharing violations (for example a
            // WebView2 recovery response or antivirus scanner briefly holding
            // the file). Never silently ignore a persistent failure.
            for (var attempt = 0; attempt < 10; attempt++)
            {
                try
                {
                    File.Delete(path);
                    lastError = null;
                    break;
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
                {
                    lastError = ex;
                    Thread.Sleep(40 * (attempt + 1));
                }
            }
            if (lastError is not null && File.Exists(path))
                throw new IOException($"Could not remove recovery file '{path}': {lastError.Message}", lastError);
        }
    }
}
