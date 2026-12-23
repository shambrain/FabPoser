param(
    [Parameter(Mandatory = $true)][string]$PathsFile
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$parsed = Get-Content -LiteralPath $PathsFile -Raw | ConvertFrom-Json
$paths = @()
if ($parsed -is [System.Array]) {
    foreach ($item in $parsed) { $paths += [string]$item }
} elseif ($null -ne $parsed) {
    $paths += [string]$parsed
}
$rows = foreach ($p in $paths) {
    try {
        $s = Get-AuthenticodeSignature -LiteralPath $p -ErrorAction Stop
        $cert = $s.SignerCertificate
        $ts = $s.TimeStamperCertificate
        $vi = (Get-Item -LiteralPath $p -ErrorAction SilentlyContinue).VersionInfo
        [pscustomobject]@{
            path = [string]$p
            status = [string]$s.Status
            statusMessage = [string]$s.StatusMessage
            subject = if ($null -ne $cert) { [string]$cert.Subject } else { '' }
            thumbprint = if ($null -ne $cert) { [string]$cert.Thumbprint } else { '' }
            timestampSubject = if ($null -ne $ts) { [string]$ts.Subject } else { '' }
            timestampThumbprint = if ($null -ne $ts) { [string]$ts.Thumbprint } else { '' }
            fileVersion = if ($null -ne $vi) { [string]$vi.FileVersion } else { '' }
            productVersion = if ($null -ne $vi) { [string]$vi.ProductVersion } else { '' }
        }
    }
    catch {
        [pscustomobject]@{
            path = [string]$p
            status = 'ScanError'
            statusMessage = [string]$_.Exception.Message
            subject = ''
            thumbprint = ''
            timestampSubject = ''
            timestampThumbprint = ''
            fileVersion = ''
            productVersion = ''
        }
    }
}
$json = @($rows) | ConvertTo-Json -Depth 4 -Compress
Write-Output $json
