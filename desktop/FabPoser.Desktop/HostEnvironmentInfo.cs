using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.Intrinsics.X86;
using Microsoft.Win32;

namespace FabPoser.Desktop;

public sealed class HostGpuInfo
{
    public string Name { get; init; } = "unknown";
    public string? Vendor { get; init; }
    public string? DriverVersion { get; init; }
    public long? AdapterRamBytes { get; init; }
}

public sealed class HostEnvironmentInfo
{
    public string Platform { get; init; } = "windows-desktop";
    public string AppVersion { get; init; } = "0.0.0";
    public string OsDescription { get; init; } = string.Empty;
    public string OsVersion { get; init; } = string.Empty;
    public string OsArchitecture { get; init; } = string.Empty;
    public string CpuName { get; init; } = "unknown";
    public int LogicalProcessors { get; init; }
    public List<string> CpuFeatures { get; init; } = new();
    public long TotalRamBytes { get; init; }
    public long FreeDiskBytes { get; init; }
    public const string ModelsHostName = "fabposer-models.local";
    private const long MaxLaunchProjectBytes = 1024L * 1024 * 1024 + 4L * 1024 * 1024 + 24;
    public string WebView2Version { get; init; } = string.Empty;
    public string ModelsBaseUrl { get; init; } = $"https://{ModelsHostName}/";
    public string AppRoot { get; init; } = string.Empty;
    public string? LaunchProjectName { get; init; }
    public long? LaunchProjectBytes { get; init; }
    public bool LaunchProjectRequested { get; init; }
    public string? LaunchProjectErrorCode { get; init; }
    public string? LaunchProjectError { get; init; }
    public string WebRoot { get; init; } = string.Empty;
    public string DataRoot { get; init; } = string.Empty;
    public string ModelsRoot { get; init; } = string.Empty;
    public string DefaultModelsRoot { get; init; } = string.Empty;
    public bool ModelsRootIsDefault { get; init; }
    public bool Packaged { get; init; }
    public List<HostGpuInfo> Gpus { get; init; } = new();

    public static string ResolveDataRoot(string? explicitDataRoot)
    {
        if (!string.IsNullOrWhiteSpace(explicitDataRoot)) return Path.GetFullPath(explicitDataRoot);
        var env = Environment.GetEnvironmentVariable("FABPOSER_DATA_DIR");
        if (!string.IsNullOrWhiteSpace(env)) return Path.GetFullPath(env);
        return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "FabPoser");
    }

    public static string ResolveModelsRoot(string? webRoot, string dataRoot, string? explicitModelsRoot, bool packaged = false)
    {
        if (!string.IsNullOrWhiteSpace(explicitModelsRoot)) return Path.GetFullPath(explicitModelsRoot);
        var env = Environment.GetEnvironmentVariable("FABPOSER_MODELS_DIR");
        if (!string.IsNullOrWhiteSpace(env)) return Path.GetFullPath(env);
        if (!packaged && !string.IsNullOrWhiteSpace(webRoot))
        {
            var webModels = Path.GetFullPath(Path.Combine(webRoot, "models"));
            if (Directory.Exists(webModels) &&
                (File.Exists(Path.Combine(webModels, "installed.json")) ||
                 Directory.EnumerateFiles(webModels, "*", SearchOption.TopDirectoryOnly).Any()))
                return webModels;
        }
        return Path.Combine(dataRoot, "Models");
    }

    public static HostEnvironmentInfo Collect(
        string webRoot,
        string dataRoot,
        string modelsRoot,
        string? webView2Version,
        bool packaged,
        string? appVersionOverride = null,
        string? launchProjectPath = null)
    {
        var (productName, displayVersion, build) = ReadWindowsVersion();
        var osVersion = string.IsNullOrWhiteSpace(displayVersion) ? build : $"{displayVersion} (build {build})";
        var osDescription = !string.IsNullOrWhiteSpace(productName)
            ? $"{productName} {osVersion}"
            : RuntimeInformation.OSDescription;
        var version = Assembly.GetExecutingAssembly().GetName().Version;
        var appVersion = appVersionOverride ?? (version is null ? "0.0.0" : $"{version.Major}.{version.Minor}.{version.Build}");
        var modelsFull = Path.GetFullPath(modelsRoot);
        var defaultModelsFull = Path.GetFullPath(Path.Combine(dataRoot, "Models"));
        Directory.CreateDirectory(modelsFull);
        long freeDisk = 0;
        try
        {
            var root = Path.GetPathRoot(modelsFull);
            if (!string.IsNullOrWhiteSpace(root)) freeDisk = new DriveInfo(root).AvailableFreeSpace;
        }
        catch
        {
            // disk free is best effort on unusual paths
        }
        var features = new List<string>();
        string? launchName = null;
        long? launchBytes = null;
        string? launchErrorCode = null;
        string? launchError = null;
        var launchRequested = !string.IsNullOrWhiteSpace(launchProjectPath);
        if (launchRequested)
        {
            try
            {
                var full = Path.GetFullPath(launchProjectPath!);
                if (!File.Exists(full))
                {
                    launchErrorCode = "missing";
                    launchError = "The associated project file could not be found.";
                }
                else
                {
                    var info = new FileInfo(full);
                    if (info.Length <= 0)
                    {
                        launchErrorCode = "empty";
                        launchError = "The associated project file is empty.";
                    }
                    else if (info.Length > MaxLaunchProjectBytes)
                    {
                        launchErrorCode = "too-large";
                        launchError = "The associated project file exceeds the supported project size limit.";
                    }
                    else
                    {
                        launchName = Path.GetFileName(full);
                        launchBytes = info.Length;
                    }
                }
            }
            catch
            {
                launchErrorCode = "unreadable";
                launchError = "The associated project path is unreadable.";
            }
        }
        if (RuntimeInformation.ProcessArchitecture == Architecture.X64) features.Add("x64");
        if (Sse42.IsSupported) features.Add("sse4.2");
        if (Avx.IsSupported) features.Add("avx");
        if (Avx2.IsSupported) features.Add("avx2");
        if (Avx512F.IsSupported) features.Add("avx512f");
        return new HostEnvironmentInfo
        {
            AppVersion = appVersion,
            OsDescription = osDescription,
            OsVersion = string.IsNullOrWhiteSpace(osVersion) ? Environment.OSVersion.VersionString : osVersion,
            OsArchitecture = RuntimeInformation.OSArchitecture.ToString().ToLowerInvariant(),
            CpuName = ReadRegistryString(@"HARDWARE\DESCRIPTION\System\CentralProcessor\0", "ProcessorNameString") ?? "unknown",
            LogicalProcessors = Environment.ProcessorCount,
            CpuFeatures = features,
            TotalRamBytes = ReadTotalPhysicalMemory(),
            FreeDiskBytes = freeDisk,
            WebView2Version = webView2Version ?? string.Empty,
            AppRoot = AppContext.BaseDirectory,
            LaunchProjectName = launchName,
            LaunchProjectBytes = launchBytes,
            LaunchProjectRequested = launchRequested,
            LaunchProjectErrorCode = launchErrorCode,
            LaunchProjectError = launchError,
            WebRoot = string.IsNullOrWhiteSpace(webRoot) ? string.Empty : Path.GetFullPath(webRoot),
            DataRoot = Path.GetFullPath(dataRoot),
            ModelsRoot = modelsFull,
            DefaultModelsRoot = defaultModelsFull,
            ModelsRootIsDefault = string.Equals(modelsFull, defaultModelsFull, StringComparison.OrdinalIgnoreCase),
            Packaged = packaged,
            Gpus = ReadGpus(),
        };
    }

    private static string? ReadRegistryString(string subKey, string name)
    {
        try
        {
            using var key = Registry.LocalMachine.OpenSubKey(subKey);
            return key?.GetValue(name)?.ToString()?.Trim();
        }
        catch
        {
            return null;
        }
    }

    private static (string ProductName, string DisplayVersion, string Build) ReadWindowsVersion()
    {
        try
        {
            using var key = Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Microsoft\Windows NT\CurrentVersion");
            var product = key?.GetValue("ProductName")?.ToString()?.Trim() ?? string.Empty;
            var display = key?.GetValue("DisplayVersion")?.ToString()?.Trim() ?? string.Empty;
            var build = key?.GetValue("CurrentBuildNumber")?.ToString()?.Trim() ?? Environment.OSVersion.Version.Build.ToString();
            if (int.TryParse(build, out var buildNumber) && buildNumber >= 22000)
                product = product.Replace("Windows 10", "Windows 11", StringComparison.OrdinalIgnoreCase);
            return (product, display, build);
        }
        catch
        {
            return (string.Empty, string.Empty, Environment.OSVersion.Version.Build.ToString());
        }
    }

    private static List<HostGpuInfo> ReadGpus()
    {
        var gpus = new List<HostGpuInfo>();
        try
        {
            using var key = Registry.LocalMachine.OpenSubKey(@"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}");
            if (key is null) return gpus;
            foreach (var name in key.GetSubKeyNames())
            {
                if (name.Length != 4 || !name.All(char.IsDigit)) continue;
                using var sub = key.OpenSubKey(name);
                var desc = sub?.GetValue("DriverDesc")?.ToString()?.Trim();
                if (string.IsNullOrWhiteSpace(desc)) continue;
                var provider = sub?.GetValue("ProviderName")?.ToString()?.Trim();
                var driver = sub?.GetValue("DriverVersion")?.ToString()?.Trim();
                long? ram = null;
                try
                {
                    var raw = sub?.GetValue("HardwareInformation.qwMemorySize") ?? sub?.GetValue("HardwareInformation.MemorySize");
                    if (raw is long l && l > 0) ram = l;
                    else if (raw is int i && i > 0) ram = i;
                    else if (raw is byte[] bytes && bytes.Length >= 4) ram = BitConverter.ToUInt32(bytes, 0);
                }
                catch
                {
                    // memory size is optional
                }
                gpus.Add(new HostGpuInfo
                {
                    Name = desc,
                    Vendor = provider,
                    DriverVersion = driver,
                    AdapterRamBytes = ram,
                });
            }
        }
        catch
        {
            // GPU detection is best effort; classification uses operation probes.
        }
        return gpus;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)]
    private struct MemoryStatusEx
    {
        public uint Length;
        public uint MemoryLoad;
        public ulong TotalPhysical;
        public ulong AvailablePhysical;
        public ulong TotalPageFile;
        public ulong AvailablePageFile;
        public ulong TotalVirtual;
        public ulong AvailableVirtual;
        public ulong AvailableExtendedVirtual;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GlobalMemoryStatusEx(ref MemoryStatusEx lpBuffer);

    private static long ReadTotalPhysicalMemory()
    {
        try
        {
            var status = new MemoryStatusEx { Length = (uint)Marshal.SizeOf<MemoryStatusEx>() };
            if (GlobalMemoryStatusEx(ref status)) return (long)Math.Min(status.TotalPhysical, (ulong)long.MaxValue);
        }
        catch
        {
            // fallback below
        }
        return GC.GetGCMemoryInfo().TotalAvailableMemoryBytes > 0 ? GC.GetGCMemoryInfo().TotalAvailableMemoryBytes : 0;
    }
}
