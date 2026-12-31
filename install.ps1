# NOLE · TUBAN Private Workbench — Chuyen tiep sang setup-full-windows.ps1 (hoac --zero-patch)
param(
  [switch]$NoLaunch,
  [switch]$NoPause,
  [switch]$Unattended,
  [switch]$ZeroPatch,
  [switch]$CliOnly
)
$ErrorActionPreference = 'Continue'
try { $PSNativeCommandUseErrorActionPreference = $false } catch {}
$Kit = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$Cli = Join-Path $Kit 'bin\agarmor.mjs'

# Neu khong co desktop Antigravity nhung co agy CLI -> tu chuyen sang -CliOnly (v4.0.5 PR #91)
if (-not $CliOnly -and -not $ZeroPatch) {
  $info = $null
  $probe = (& node $Cli host probe --json 2>$null | Out-String).Trim()
  if ($probe) { try { $info = $probe | ConvertFrom-Json } catch { $info = $null } }
  if (-not $info -or -not $info.version) {
    $hasAgy = [bool](Get-Command agy -ErrorAction SilentlyContinue) -or (Test-Path (Join-Path $HOME '.local\bin\agy*')) -or (Test-Path (Join-Path $HOME '.gemini\bin\agy*'))
    if ($hasAgy) {
      Write-Host '[*] Khong thay Antigravity desktop, phat hien agy CLI -> tu chuyen -CliOnly' -ForegroundColor Yellow
      $CliOnly = $true
    }
  }
}

if ($CliOnly) {
  & node $Cli install --layer=baseline,rules,hooks,cli --apply
  $installCode = $LASTEXITCODE
  & node $Cli scrub apply
  if ($installCode -ne 0) { exit $installCode }
  & node $Cli divert start --watchdog
  exit $LASTEXITCODE
}
if ($ZeroPatch) {
  & node $Cli install --zero-patch --apply
  $installCode = $LASTEXITCODE
  & node $Cli scrub apply
  if ($installCode -ne 0) { exit $installCode }
  & node $Cli divert start --watchdog
  exit $LASTEXITCODE
}
$Full = Join-Path $Kit 'setup-full-windows.ps1'
& $Full -NoLaunch:$NoLaunch -NoPause:$NoPause -Unattended:$Unattended
exit $LASTEXITCODE
