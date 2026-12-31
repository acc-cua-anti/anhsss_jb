# NOLE · TUBAN Private Workbench — Kiem tra trang thai 6 tang giap + Proxy + CLI + Profile
param([switch]$NoPause)

$ErrorActionPreference = 'Continue'
try { $PSNativeCommandUseErrorActionPreference = $false } catch {}
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch {}
try { chcp 65001 > $null 2>&1 } catch {}

$Kit = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$Cli = Join-Path $Kit 'bin\agarmor.mjs'
$CfgPath = Join-Path $Kit 'agarmor.config.json'

foreach ($dir in @(
  (Join-Path $env:ProgramFiles 'nodejs'),
  (Join-Path $env:LOCALAPPDATA 'Programs\nodejs'),
  (Join-Path $env:LOCALAPPDATA 'aya-armor\node')
)) {
  if ($dir -and (Test-Path -LiteralPath (Join-Path $dir 'node.exe')) -and ($env:PATH -notlike "*$dir*")) {
    $env:PATH = "$env:PATH;$dir"
  }
}

$isZeroPatch = $false
try {
  if (Test-Path -LiteralPath $CfgPath) {
    $c = Get-Content -LiteralPath $CfgPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($c.routing -and $c.routing.mode -eq 'env') { $isZeroPatch = $true }
  }
} catch {}

Write-Host '==============================================================' -ForegroundColor Cyan
Write-Host ('  NOLE · TUBAN WORKBENCH — KIEM TRA TOAN VEN (VERIFY STATUS)' + $(if ($isZeroPatch) { ' [Zero-Patch]' } else { '' })) -ForegroundColor Cyan
Write-Host '==============================================================' -ForegroundColor Cyan
Write-Host ''

& node $Cli status
$s1 = $LASTEXITCODE
Write-Host ''

if ($isZeroPatch) {
  & node $Cli verify --zero-patch
} else {
  & node $Cli verify
}
$s2 = $LASTEXITCODE
Write-Host ''

& node $Cli verify --layer=hooks
$sHooks = $LASTEXITCODE
Write-Host ''

& node $Cli divert status
$s3 = $LASTEXITCODE
if ($s3 -eq 0) {
  Write-Host ''
  & node $Cli hud status
}
Write-Host ''

& node $Cli profile status
$sProf = $LASTEXITCODE
Write-Host ''

& node $Cli cli status
Write-Host ''

$s4 = 0
if ($isZeroPatch) {
  & node $Cli memembed status
} else {
  & node $Cli badge check
  $s4 = $LASTEXITCODE
}

Write-Host ''
if ($s3 -eq 0 -and $sHooks -eq 0 -and ($s2 -eq 0 -or $sProf -eq 0)) {
  Write-Host '[OK] He thong NOLE · TUBAN Workbench dang hoat dong chuan (Proxy 50100 + Hooks + Profile).' -ForegroundColor Green
} else {
  Write-Host '[!] Co thanh phan chua bat hoac bi lech. Chay SETUP-FULL-WINDOWS.cmd de tu phuc hoi.' -ForegroundColor Yellow
}
Write-Host ''
if (-not $NoPause) {
  try { if (-not [Console]::IsInputRedirected) { Read-Host 'Nhan Enter de dong cua so...' | Out-Null } } catch {}
}
