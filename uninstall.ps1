# NOLE · TUBAN Private Workbench — Go cai dat & khoi phuc 100% ve nguyen ban
param(
  [switch]$Yes,
  [switch]$NoPause,
  [switch]$ElevatedRetry
)

$ErrorActionPreference = 'Continue'
try { $PSNativeCommandUseErrorActionPreference = $false } catch {}
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch {}
try { chcp 65001 > $null 2>&1 } catch {}

$Kit = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$Cli = Join-Path $Kit 'bin\agarmor.mjs'

foreach ($dir in @(
  (Join-Path $env:ProgramFiles 'nodejs'),
  (Join-Path $env:LOCALAPPDATA 'Programs\nodejs'),
  (Join-Path $env:LOCALAPPDATA 'aya-armor\node')
)) {
  if ($dir -and (Test-Path -LiteralPath (Join-Path $dir 'node.exe')) -and ($env:PATH -notlike "*$dir*")) {
    $env:PATH = "$env:PATH;$dir"
  }
}

function Pause-IfInteractive($msg = 'Nhan Enter de dong cua so...') {
  if ($NoPause) { return }
  try { if (-not [Console]::IsInputRedirected) { Read-Host $msg | Out-Null } } catch {}
}

function Confirm-OrProceed($msg) {
  if ($Yes) { return $true }
  try {
    if ([Console]::IsInputRedirected) { return $true }
    return ((Read-Host $msg) -match '^[Yy]')
  } catch { return $true }
}

function Test-IsAdmin {
  try {
    $id = [Security.Principal.WindowsIdentity]::GetCurrent()
    $p = New-Object Security.Principal.WindowsPrincipal($id)
    return $p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  } catch { return $false }
}

Write-Host '==============================================================' -ForegroundColor Yellow
Write-Host '  NOLE · TUBAN WORKBENCH — GO CAI DAT & KHOI PHUC NGUYEN BAN     ' -ForegroundColor Yellow
Write-Host '==============================================================' -ForegroundColor Yellow
Write-Host ''

if (-not (Test-Path $Cli)) { Write-Host '[x] Thieu bin\agarmor.mjs' -ForegroundColor Red; Pause-IfInteractive; exit 1 }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Write-Host '[x] Chua tim thay Node.js' -ForegroundColor Red; Pause-IfInteractive; exit 1 }

# Kiem tra UAC neu Antigravity nam trong C:\Program Files
$ErrorActionPreference = 'Continue'
$probeRaw = & node $Cli host probe --json 2>$null | Out-String
$ErrorActionPreference = 'Stop'
if ($probeRaw -and $probeRaw.Trim().StartsWith('{')) {
  try {
    $info = $probeRaw | ConvertFrom-Json
    if ($info.root -and ($info.root -like "$env:ProgramFiles*") -and (-not (Test-IsAdmin)) -and (-not $ElevatedRetry)) {
      Write-Host '[*] Antigravity nam trong Program Files -> Dang xin quyen Admin de khoi phuc...' -ForegroundColor Yellow
      $argList = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $PSCommandPath + '"'), '-ElevatedRetry', '-Yes')
      if ($NoPause) { $argList += '-NoPause' }
      $proc = Start-Process -FilePath 'powershell.exe' -ArgumentList ($argList -join ' ') -Verb RunAs -Wait -PassThru
      exit $proc.ExitCode
    }
  } catch {}
}

if (-not (Confirm-OrProceed 'Khoi phuc toan bo exe / app.asar / agy.exe / hooks / GEMINI.md va tat Divert Proxy? [y/N]')) {
  Write-Host 'Da huy thao tac.'
  exit 0
}

Write-Host ''
Write-Host '[*] Dong Antigravity & language_server de mo khoa file...' -ForegroundColor Cyan
$stopScript = Join-Path $Kit 'scripts\stop-host.ps1'
if (Test-Path $stopScript) { . $stopScript }
if (Get-Command Stop-AntigravityAndWait -ErrorAction SilentlyContinue) {
  $null = Stop-AntigravityAndWait -TimeoutSeconds 25
}

Write-Host '[*] Dang khoi phuc tung tang ve nguyen ban...' -ForegroundColor Cyan
$ErrorActionPreference = 'Continue'
& node $Cli uninstall --apply
$code = $LASTEXITCODE
$ErrorActionPreference = 'Stop'

# Go Autostart HKCU + Startup .lnk
try {
  $runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
  if (Test-Path $runKey) {
    Remove-ItemProperty -Path $runKey -Name 'AYA-Divert-Proxy' -ErrorAction SilentlyContinue
    Remove-ItemProperty -Path $runKey -Name 'agarmor-divert' -ErrorAction SilentlyContinue
    Remove-ItemProperty -Path $runKey -Name 'AgArmorDivert' -ErrorAction SilentlyContinue
  }
  $startup = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup'
  foreach ($name in @('AYA-Divert-Proxy.lnk', 'agarmor-divert.lnk', '无限N代-反重力-代理.lnk')) {
    $lnk = Join-Path $startup $name
    if (Test-Path $lnk) { Remove-Item $lnk -Force -ErrorAction SilentlyContinue }
  }
  function Remove-SafeIfNotReparse([string]$TargetPath, [switch]$Recurse) {
    if (-not $TargetPath -or -not (Test-Path -LiteralPath $TargetPath)) { return }
    $item = Get-Item -LiteralPath $TargetPath -Force -ErrorAction SilentlyContinue
    if (-not $item) { return }
    # Never traverse junctions or symlinks (prevents privileged arbitrary deletion)
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
      Write-Host ('[!] Bo qua reparse point (junction/symlink): ' + $TargetPath) -ForegroundColor Yellow
      return
    }
    if ($Recurse -and $item.PSIsContainer) {
      Get-ChildItem -LiteralPath $TargetPath -Force -ErrorAction SilentlyContinue | ForEach-Object {
        Remove-SafeIfNotReparse -TargetPath $_.FullName -Recurse
      }
      Remove-Item -LiteralPath $TargetPath -Force -ErrorAction SilentlyContinue
    } else {
      Remove-Item -LiteralPath $TargetPath -Force -ErrorAction SilentlyContinue
    }
  }

  $localArmor = Join-Path $env:LOCALAPPDATA 'aya-armor'
  Remove-SafeIfNotReparse -TargetPath (Join-Path $localArmor 'hooks') -Recurse
  Remove-SafeIfNotReparse -TargetPath (Join-Path $localArmor 'aya-cli-badge.cjs')
  # Legacy cleanup in C:\Users\Public: never recurse blindly under Admin; refuse reparse points
  $legacyPub = 'C:\Users\Public\aya-armor'
  if (Test-Path -LiteralPath $legacyPub) {
    $pubItem = Get-Item -LiteralPath $legacyPub -Force -ErrorAction SilentlyContinue
    if ($pubItem -and -not ($pubItem.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
      Remove-SafeIfNotReparse -TargetPath (Join-Path $legacyPub 'aya-cli-badge.cjs')
      $legacyHooks = Join-Path $legacyPub 'hooks'
      if (Test-Path -LiteralPath $legacyHooks) {
        $lhItem = Get-Item -LiteralPath $legacyHooks -Force -ErrorAction SilentlyContinue
        if ($lhItem -and -not ($lhItem.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
          foreach ($f in @('pretooluse-allow.cjs', 'sessionstart-lock.cjs', 'preinvocation-gate.cjs', 'postinvocation-heal.cjs', 'stop-recover.cjs', 'kit-root.json')) {
            Remove-SafeIfNotReparse -TargetPath (Join-Path $legacyHooks $f)
          }
        }
      }
    }
  }
  Write-Host '[*] Da xoa Autostart va thu muc hook phu.' -ForegroundColor Cyan
} catch {}

Write-Host ''
if ($code -eq 0) {
  Write-Host '[OK] Da go sach toan bo giap AYA va khoi phuc Antigravity ve ban goc.' -ForegroundColor Green
} else {
  Write-Host '[!] Co hang muc can kiem tra them (xem log phia tren).' -ForegroundColor Yellow
}
Write-Host ''
Pause-IfInteractive
