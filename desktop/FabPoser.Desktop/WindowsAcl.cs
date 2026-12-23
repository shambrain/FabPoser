using System.IO;
using System.Security.AccessControl;
using System.Security.Principal;

namespace FabPoser.Desktop;

/// <summary>
/// Least-privilege ACL helper for app-owned private directories. Only applies to
/// FabPoser-managed model/recovery/WebView2 directories, never user project folders.
/// </summary>
public static class WindowsAcl
{
    public static void EnsurePrivateDirectory(string path)
    {
        if (string.IsNullOrWhiteSpace(path))
            throw new InvalidOperationException("Private directory path is missing.");
        var full = Path.GetFullPath(path);
        if (File.Exists(full))
            throw new IOException($"Private directory path is an existing file: {full}");
        Directory.CreateDirectory(full);
        if (NativePathSafety.IsReparsePoint(full))
            throw new IOException($"Refusing to secure a reparse-point directory: {full}");
        var user = WindowsIdentity.GetCurrent().User
            ?? throw new InvalidOperationException("Could not resolve the current Windows user SID for ACL hardening.");
        var system = new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null);
        var admins = new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null);
        var existingOwner = new DirectoryInfo(full).GetAccessControl(AccessControlSections.Owner)
            .GetOwner(typeof(SecurityIdentifier)) as SecurityIdentifier;
        if (existingOwner is null || (existingOwner != user && existingOwner != system && existingOwner != admins))
            throw new IOException($"Private directory is owned by an unexpected account; recovery: take ownership of '{full}' as the current user before retrying.");
        var security = new DirectorySecurity();
        security.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
        var inheritance = InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit;
        security.AddAccessRule(new FileSystemAccessRule(user, FileSystemRights.FullControl, inheritance, PropagationFlags.None, AccessControlType.Allow));
        security.AddAccessRule(new FileSystemAccessRule(system, FileSystemRights.FullControl, inheritance, PropagationFlags.None, AccessControlType.Allow));
        security.AddAccessRule(new FileSystemAccessRule(admins, FileSystemRights.FullControl, inheritance, PropagationFlags.None, AccessControlType.Allow));
        try
        {
            new DirectoryInfo(full).SetAccessControl(security);
        }
        catch (Exception ex) when (ex is UnauthorizedAccessException or PrivilegeNotHeldException or IOException)
        {
            throw new IOException(
                $"Could not secure private directory '{full}' with a least-privilege ACL. Recovery: ensure the current user owns the folder and can change permissions, or move the FabPoser data directory to a user-owned location. ({ex.Message})",
                ex);
        }
    }

    public static bool HasPrivateAcl(string path)
    {
        try
        {
            var full = Path.GetFullPath(path);
            if (!Directory.Exists(full)) return false;
            var security = new DirectoryInfo(full).GetAccessControl(AccessControlSections.Access);
            if (!security.AreAccessRulesProtected) return false;
            var user = WindowsIdentity.GetCurrent().User;
            if (user is null) return false;
            var allowed = new HashSet<SecurityIdentifier>
            {
                user,
                new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null),
                new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null),
            };
            var owner = new DirectoryInfo(full).GetAccessControl(AccessControlSections.Owner)
                .GetOwner(typeof(SecurityIdentifier)) as SecurityIdentifier;
            if (owner is null || !allowed.Contains(owner)) return false;
            var rules = security.GetAccessRules(includeExplicit: true, includeInherited: true, typeof(SecurityIdentifier))
                .OfType<FileSystemAccessRule>()
                .Where(rule => rule.AccessControlType == AccessControlType.Allow)
                .ToList();
            return rules.Count > 0 && rules.Any(rule => rule.IdentityReference.Equals(user)) &&
                rules.All(rule => rule.IdentityReference is SecurityIdentifier sid && allowed.Contains(sid));
        }
        catch
        {
            return false;
        }
    }
}
