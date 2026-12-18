$ScriptFile = Join-Path $PSScriptRoot 'sign-windows.ps1'
$ErrorActionPreference = 'Stop'
function Get-ChildItem { [pscustomobject]@{FullName='mock-signtool'} }
function Import-PfxCertificate {
  foreach ($name in 'A','B') {
    [pscustomobject]@{Thumbprint=$name;HasPrivateKey=$true}
  }
}
$attempted = [Collections.Generic.List[string]]::new()
function Remove-Item {
  param([string[]]$Path,[switch]$DeleteKey,[switch]$Force,[string]$ErrorAction)
  if ($DeleteKey) {
    $attempted.Add($Path[0])
    if ($Path[0].EndsWith('A')) { throw 'test failure deleting key' }
  }
}
$env:WINDOWS_PFX = "ZmFrZQ=="
$env:WINDOWS_PFX_PASSWORD = 'fixture'
$env:RUNNER_TEMP = [IO.Directory]::CreateTempSubdirectory().FullName
try {
  & $ScriptFile -Stage binaries
  throw 'unexpected success'
} catch {
  if ($_.Exception.Message -ne 'Expected one Windows signing identity') { throw }
}
if ($attempted.Count -ne 2 -or (Test-Path "$env:RUNNER_TEMP/soha-release.pfx")) { throw 'incomplete cleanup' }
[IO.Directory]::Delete($env:RUNNER_TEMP)
