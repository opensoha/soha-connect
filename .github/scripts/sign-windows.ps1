param([Parameter(Mandatory)][ValidateSet("publisher","binaries","installers")] [string]$Stage)
$ErrorActionPreference = 'Stop'
$bytes = [Convert]::FromBase64String($env:WINDOWS_PFX)
$password = ConvertTo-SecureString $env:WINDOWS_PFX_PASSWORD -AsPlainText -Force
Remove-Item Env:WINDOWS_PFX, Env:WINDOWS_PFX_PASSWORD
if ($Stage -eq 'publisher') {
    $cert = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new(
        $bytes, $password, [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::EphemeralKeySet)
    if (-not $cert.HasPrivateKey) { throw 'Missing publisher signing key' }
    $pin = [Convert]::ToHexString([System.Security.Cryptography.SHA256]::HashData($cert.PublicKey.ExportSubjectPublicKeyInfo())).ToLowerInvariant()
    "pin=$pin" | Out-File -FilePath $env:GITHUB_OUTPUT -Encoding utf8 -Append
    $cert.Dispose()
    return
}

$signTool = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\signtool.exe" | Sort-Object FullName | Select-Object -Last 1
if ($null -eq $signTool) { throw 'signtool.exe was not found' }
$targets = if ($Stage -eq 'binaries') {
    'bin/soha-app.exe', 'bin/soha-app-service.exe'
} else {
    "bin/soha-app-$env:GO_BUILD_ARCH-installer.exe", "bin/soha-app-$env:GO_BUILD_ARCH-installer.msi"
}
$pfxPath = Join-Path $env:RUNNER_TEMP 'soha-release.pfx'
$identities = @()
$signingFailed = $false
try {
    [IO.File]::WriteAllBytes($pfxPath, $bytes)
    $identities = @(Import-PfxCertificate -FilePath $pfxPath -CertStoreLocation Cert:\CurrentUser\My -Password $password | Where-Object HasPrivateKey)
    if ($identities.Count -ne 1) { throw 'Expected one Windows signing identity' }
    $cert = $identities[0]
    $pin = [Convert]::ToHexString([System.Security.Cryptography.SHA256]::HashData($cert.PublicKey.ExportSubjectPublicKeyInfo())).ToLowerInvariant()
    if ($pin -ne $env:PUBLISHER_PIN) { throw 'Publisher key differs from the service pin' }
    foreach ($target in $targets) {
        & $signTool.FullName sign /sha1 $cert.Thumbprint /fd SHA256 /tr 'http://timestamp.digicert.com' /td SHA256 $target
        if ($LASTEXITCODE -ne 0) { throw "Signing failed for $target" }
    }
} catch {
    $signingFailed = $true
    throw
} finally {
    $cleanupErrors = @()
    try {
        [IO.File]::Delete($pfxPath)
    } catch {
        $cleanupErrors += "PFX cleanup failed: $($_.Exception.Message)"
    }
    foreach ($cert in $identities) {
        try {
            Remove-Item "Cert:\CurrentUser\My\$($cert.Thumbprint)" -DeleteKey -Force -ErrorAction Stop
        } catch {
            $cleanupErrors += "Signing identity cleanup failed: $($_.Exception.Message)"
        }
    }
    if ($cleanupErrors.Count) {
        if (-not $signingFailed) { throw ($cleanupErrors -join ' / ') }
        Write-Warning ($cleanupErrors -join ' / ') -WarningAction Continue
    }
}
