# NOLE · TUBAN Workbench — Fix Proxy (Detach-safe: kill Antigravity -> restart divert proxy -> relaunch Antigravity)
# Co the goi ngam tu nut UI "fix proxy" trong Electron main.js (-Silent) hoac chay truc tiep qua FIX-PROXY.cmd.
# QUAN TRONG: Khong dung taskkill /T len Antigravity.exe vi khi duoc spawn tu ben trong Electron,
# taskkill /T se giet luon chinh tien trinh powershell.exe nay giua chung!
param(
  [string]$AppExe = '',
  [string]$AppArgs = '',
  [string]$AppArgsJson = '',
  [int]$Port = 0,
  [switch]$Silent,
  [switch]$NoRelaunch,
  [switch]$DryRun
)

$ErrorActionPreference = 'Continue'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch {}

$ScriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$Kit = Split-Path -Parent $ScriptDir
$LogDir = Join-Path $Kit 'logs'
$LogFile = Join-Path $LogDir 'fix-proxy.log'
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

function Write-FixLog {
  param([string]$Msg, [string]$Color = 'Gray')
  $line = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $Msg"
  try { Add-Content -Path $LogFile -Value $line -Encoding UTF8 } catch {}
  if (-not $Silent) { Write-Host $line -ForegroundColor $Color }
}

function Add-SafeRelaunchArg {
  param([string]$Raw, [ref]$List)
  $s = if ($null -ne $Raw) { $Raw.Trim() } else { '' }
  if (-not $s) { return }
  if ($s -match '^--remote-debugging-port=\d{1,5}$' -or $s -match '^--remote-allow-origins=[A-Za-z0-9:/*.,_-]+$') {
    if ($List.Value -notcontains $s) { $List.Value += $s }
  }
}

function Test-SapphireThemeInstalled {
  $candidates = @()
  if ($HOME) { $candidates += (Join-Path $HOME '.gemini\config\plugins\antigravity-sapphire-theme') }
  if ($env:USERPROFILE) { $candidates += (Join-Path $env:USERPROFILE '.gemini\config\plugins\antigravity-sapphire-theme') }
  foreach ($p in ($candidates | Select-Object -Unique)) {
    if ($p -and (Test-Path -LiteralPath $p)) { return $true }
  }
  return $false
}

# Dung cac tien trinh Antigravity/language_server theo PID truc tiep (KHONG dung /T de khong tu sat script nay)
function Stop-HostDirectAndWait {
  param(
    [int]$TimeoutSeconds = 25,
    [string[]]$Names = @('Antigravity', 'language_server', 'language_server_windows_x64')
  )
  $killed = 0
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  do {
    $roundAlive = 0
    foreach ($n in $Names) {
      $procs = @(Get-Process -Name $n -ErrorAction SilentlyContinue | Where-Object { $_.Id -ne $PID })
      if ($procs.Count -eq 0) { continue }
      $roundAlive += $procs.Count
      foreach ($p in $procs) {
        try {
          & taskkill.exe /F /PID $p.Id 2>&1 | Out-Null
          $killed++
        } catch {}
        try {
          if (Get-Process -Id $p.Id -ErrorAction SilentlyContinue) {
            Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
          }
        } catch {}
      }
    }
    if ($roundAlive -eq 0) { break }
    Start-Sleep -Milliseconds 350
  } while ((Get-Date) -lt $deadline)
  return $killed
}

# Single-instance mutex so rapid duplicate triggers cannot race each other
$mutex = $null
$hasMutex = $false
try {
  $mutex = New-Object System.Threading.Mutex($false, 'Local\AgArmorFixProxyLock')
  $hasMutex = $mutex.WaitOne(0)
} catch {
  $hasMutex = $true
}
if (-not $hasMutex) {
  Write-FixLog '[SKIP] Mot tien trinh fix-proxy khac dang chay.' 'Yellow'
  exit 0
}

try {
  # Resolve divert port (param -> agarmor.config.json -> 50100)
  if ($Port -le 0) {
    $Port = 50100
    $cfgPath = Join-Path $Kit 'agarmor.config.json'
    if (Test-Path -LiteralPath $cfgPath) {
      try {
        $cfgObj = Get-Content -LiteralPath $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($cfgObj.divert -and $cfgObj.divert.port) {
          $pVal = [int]$cfgObj.divert.port
          if ($pVal -ge 1024 -and $pVal -le 65535) { $Port = $pVal }
        }
      } catch {}
    }
  }

  # Capture safe launch flags (e.g. --remote-debugging-port=0) and exe path before killing Antigravity
  $relaunchArgs = @()
  if ($AppArgs) {
    foreach ($tok in ($AppArgs -split ',')) {
      Add-SafeRelaunchArg -Raw $tok -List ([ref]$relaunchArgs)
    }
  }
  if ($AppArgsJson) {
    try {
      $parsed = $AppArgsJson | ConvertFrom-Json
      if ($parsed -is [System.Array]) {
        foreach ($a in $parsed) { Add-SafeRelaunchArg -Raw ([string]$a) -List ([ref]$relaunchArgs) }
      }
    } catch {
      # Fallback neu cmd.exe lam mat dau ngoac kep trong JSON
      foreach ($m in [regex]::Matches($AppArgsJson, '--remote-debugging-port=\d{1,5}|--remote-allow-origins=[A-Za-z0-9:/*.,_-]+')) {
        Add-SafeRelaunchArg -Raw $m.Value -List ([ref]$relaunchArgs)
      }
    }
  }

  if (-not $AppExe -or -not (Test-Path -LiteralPath $AppExe) -or $relaunchArgs.Count -eq 0) {
    try {
      $mainProc = Get-CimInstance Win32_Process -Filter "Name='Antigravity.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.ExecutablePath -and ($_.CommandLine -notmatch '--type=') -and ($_.CommandLine -notmatch 'sidecar_sdk') } |
        Select-Object -First 1
      if ($mainProc) {
        if ((-not $AppExe -or -not (Test-Path -LiteralPath $AppExe)) -and $mainProc.ExecutablePath -and (Test-Path -LiteralPath $mainProc.ExecutablePath)) {
          $AppExe = $mainProc.ExecutablePath
        }
        if ($relaunchArgs.Count -eq 0 -and $mainProc.CommandLine) {
          foreach ($m in [regex]::Matches($mainProc.CommandLine, '--remote-debugging-port=\d{1,5}|--remote-allow-origins=[A-Za-z0-9:/*.,_-]+')) {
            Add-SafeRelaunchArg -Raw $m.Value -List ([ref]$relaunchArgs)
          }
        }
      }
    } catch {}
  }

  if (-not $AppExe -or -not (Test-Path -LiteralPath $AppExe)) {
    foreach ($cand in @(
      (Join-Path $env:LOCALAPPDATA 'Programs\antigravity\Antigravity.exe'),
      (Join-Path $env:LOCALAPPDATA 'Programs\Antigravity\Antigravity.exe'),
      (Join-Path $env:ProgramFiles 'Antigravity\Antigravity.exe')
    )) {
      if ($cand -and (Test-Path -LiteralPath $cand)) { $AppExe = $cand; break }
    }
  }

  # Preserve --remote-debugging-port=0 by default when Sapphire theme is installed so CDP styling never drops
  $hasCdpArg = $false
  foreach ($a in $relaunchArgs) {
    if ($a -match '^--remote-debugging-port=\d{1,5}$') { $hasCdpArg = $true; break }
  }
  $sapphireDetected = Test-SapphireThemeInstalled
  if (-not $hasCdpArg -and $sapphireDetected) {
    Add-SafeRelaunchArg -Raw '--remote-debugging-port=0' -List ([ref]$relaunchArgs)
  }

  $startProxy = Join-Path $Kit 'start-proxy.ps1'

  if ($DryRun) {
    $summary = [ordered]@{
      dryRun = $true
      port = $Port
      appExe = $AppExe
      relaunchArgs = @($relaunchArgs)
      sapphireDetected = $sapphireDetected
      startProxyExists = (Test-Path -LiteralPath $startProxy)
      startProxyPath = $startProxy
    }
    Write-Output ($summary | ConvertTo-Json -Compress)
    exit 0
  }

  Write-FixLog "=== [START] fix-proxy (port=$Port, silent=$($Silent.IsPresent), sapphire=$sapphireDetected, exe=$AppExe, args=$($relaunchArgs -join ' ')) ===" 'Cyan'

  # 1) Kill Antigravity + language_server directly (NO /T tree-kill!) and wait until fully gone
  $killed = Stop-HostDirectAndWait -TimeoutSeconds 25
  Write-FixLog "[1/3] Da ngat Antigravity / language_server (killed=$killed)" 'Yellow'

  # 2) Restart Local Divert Proxy with --watchdog via start-proxy.ps1 -Restart
  if (-not (Test-Path -LiteralPath $startProxy)) {
    Write-FixLog "[FAIL] Khong tim thay start-proxy.ps1 tai $startProxy" 'Red'
    exit 1
  }
  Write-FixLog '[2/3] Dang khoi dong lai Local Divert Proxy (--watchdog)...' 'Cyan'
  & $startProxy -Restart 2>&1 | ForEach-Object {
    $txt = [string]$_
    if ($txt -and $txt.Trim()) { Write-FixLog ("  [proxy] " + $txt.TrimEnd()) 'DarkGray' }
  }
  $proxyExit = $LASTEXITCODE

  # Verify /__agarmor_alive on configured port
  $alive = $false
  $aliveUrl = "http://127.0.0.1:$Port/__agarmor_alive"
  for ($i = 0; $i -lt 16; $i++) {
    try {
      $r = Invoke-WebRequest -UseBasicParsing -Uri $aliveUrl -TimeoutSec 2
      if ($r.StatusCode -eq 200) { $alive = $true; break }
    } catch {}
    Start-Sleep -Milliseconds 300
  }

  if (-not $alive) {
    Write-FixLog "[FAIL] Proxy khong phan hoi tai $aliveUrl (exit=$proxyExit). Xem $LogFile va logs\divert.log." 'Red'
    if ($Silent) {
      try {
        $ws = New-Object -ComObject WScript.Shell
        $null = $ws.Popup("Fix Proxy that bai: khong ket noi duoc 127.0.0.1:$Port.`nXem chi tiet trong: $LogFile", 15, 'NOLE Fix Proxy', 48)
      } catch {}
    }
    exit 1
  }

  Write-FixLog "[2/3] Proxy OK tai 127.0.0.1:$Port/__agarmor_alive" 'Green'

  # 3) Relaunch Antigravity automatically
  if ($NoRelaunch) {
    Write-FixLog '[3/3] Bo qua mo lai Antigravity (-NoRelaunch).' 'Gray'
    exit 0
  }

  if ($AppExe -and (Test-Path -LiteralPath $AppExe)) {
    Write-FixLog "[3/3] Dang mo lai Antigravity: $AppExe $($relaunchArgs -join ' ')" 'Green'
    if ($relaunchArgs.Count -gt 0) {
      Start-Process -FilePath $AppExe -ArgumentList $relaunchArgs | Out-Null
    } else {
      Start-Process -FilePath $AppExe | Out-Null
    }
    Write-FixLog '=== [DONE] fix-proxy hoan tat ===' 'Green'
    exit 0
  } else {
    Write-FixLog '[WARN] Proxy da song nhung khong tim thay Antigravity.exe de tu mo lai.' 'Yellow'
    if ($Silent) {
      try {
        $ws = New-Object -ComObject WScript.Shell
        $null = $ws.Popup("Proxy 127.0.0.1:$Port da khoi dong lai OK, nhung khong tim thay Antigravity.exe. Hay mo lai Antigravity thu cong.", 10, 'NOLE Fix Proxy', 64)
      } catch {}
    }
    exit 0
  }
} finally {
  if ($mutex) {
    try { if ($hasMutex) { $mutex.ReleaseMutex() } } catch {}
    try { $mutex.Dispose() } catch {}
  }
}
