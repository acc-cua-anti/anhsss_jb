# NOLE · TUBAN Workbench — Dam bao Local Divert Proxy luon chay ngam (127.0.0.1:50100 + [::1]:50100)
# - Mac dinh (khong tham so, dung cho Autostart VBS / Scheduled Task): idempotent, mutex chong trung, retry khi boot, dam bao ca proxy + watchdog.
# - Co -Restart (dung cho START-PROXY.cmd / fix-proxy.ps1): dung ban cu, nap lai ban moi va in ket qua kiem tra.
# - Co -InstallAutostart: sua / dang ky lai HKCU Run + Startup .lnk + Scheduled Task tro ve dung thu muc hien tai.
param(
  [switch]$Restart,
  [switch]$VerboseStatus,
  [switch]$InstallAutostart,
  [int]$MaxRetries = 5
)

$ErrorActionPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch {}

if ($MaxRetries -lt 1) { $MaxRetries = 1 }
if ($MaxRetries -gt 10) { $MaxRetries = 10 }

$Kit = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$Cli = Join-Path $Kit 'bin\agarmor.mjs'
$LogPath = Join-Path $Kit 'logs\autostart.log'
$Port = 50100

$cfgFile = Join-Path $Kit 'agarmor.config.json'
if (Test-Path -LiteralPath $cfgFile) {
  try {
    $cfgJson = Get-Content -LiteralPath $cfgFile -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($cfgJson.divert -and $cfgJson.divert.port) {
      $pNum = [int]$cfgJson.divert.port
      if ($pNum -ge 1024 -and $pNum -le 65535) { $Port = $pNum }
    }
  } catch {}
}

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Write-AutostartLog([string]$Message) {
  try {
    $dir = Split-Path -Parent $LogPath
    if (-not (Test-Path -LiteralPath $dir)) {
      New-Item -ItemType Directory -Force -Path $dir | Out-Null
    }
    if (Test-Path -LiteralPath $LogPath) {
      $fi = Get-Item -LiteralPath $LogPath -ErrorAction SilentlyContinue
      if ($fi -and $fi.Length -gt 2MB) {
        $bak = $LogPath + '.1'
        if (Test-Path -LiteralPath $bak) { Remove-Item -LiteralPath $bak -Force -ErrorAction SilentlyContinue }
        Move-Item -LiteralPath $LogPath -Destination $bak -Force -ErrorAction SilentlyContinue
      }
    }
    $stamp = Get-Date -Format 'yyyy-MM-ddTHH:mm:ss'
    [IO.File]::AppendAllText($LogPath, "$stamp $Message`r`n", $utf8NoBom)
  } catch {}
}

function Write-OutputToLog([string]$RawText) {
  if ([string]::IsNullOrWhiteSpace($RawText)) { return }
  foreach ($line in ($RawText -split "`r?`n")) {
    $t = $line.Trim()
    if ($t) { Write-AutostartLog $t }
  }
}

function Invoke-NodeCaptured([string]$NodePath, [string[]]$NodeArgs) {
  $prevEap = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $lines = & $NodePath @NodeArgs 2>&1 | ForEach-Object {
      if ($_ -is [System.Management.Automation.ErrorRecord]) {
        $_.ToString()
      } else {
        "$_"
      }
    }
    $code = $LASTEXITCODE
    return [pscustomobject]@{
      ExitCode = $code
      Output   = ($lines -join "`r`n")
    }
  } finally {
    $ErrorActionPreference = $prevEap
  }
}

function Find-NodeExe {
  # Refresh Machine + User PATH directly from registry (critical right after Windows logon / Fast Startup)
  $machinePath = ''
  $userPath = ''
  try { $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine') } catch {}
  try { $userPath = [Environment]::GetEnvironmentVariable('Path', 'User') } catch {}
  $combined = @($env:PATH, $userPath, $machinePath) | Where-Object { $_ }
  if ($combined.Count -gt 0) {
    $env:PATH = ($combined -join ';')
  }

  # Safe candidate locations only (never world-writable C:\Users\Public)
  $candidates = New-Object System.Collections.Generic.List[string]
  foreach ($dir in @(
    (Join-Path $env:LOCALAPPDATA 'Programs\nodejs'),
    (Join-Path $env:ProgramFiles 'nodejs'),
    $(if (${env:ProgramFiles(x86)}) { Join-Path ${env:ProgramFiles(x86)} 'nodejs' } else { '' }),
    (Join-Path $env:LOCALAPPDATA 'aya-armor\node'),
    $env:NVM_SYMLINK,
    $(if ($env:APPDATA) { Join-Path $env:APPDATA 'nvm\current' } else { '' }),
    $(if ($env:USERPROFILE) { Join-Path $env:USERPROFILE '.volta\bin' } else { '' }),
    $(if ($env:USERPROFILE) { Join-Path $env:USERPROFILE 'scoop\apps\nodejs\current' } else { '' }),
    $(if ($env:USERPROFILE) { Join-Path $env:USERPROFILE 'scoop\apps\nodejs-lts\current' } else { '' }),
    $(if ($env:USERPROFILE) { Join-Path $env:USERPROFILE 'scoop\shims' } else { '' })
  )) {
    if ($dir) {
      $exe = Join-Path $dir 'node.exe'
      if (Test-Path -LiteralPath $exe) {
        if ($env:PATH -notlike "*$dir*") { $env:PATH = "$dir;$env:PATH" }
        $candidates.Add($exe)
      }
    }
  }

  $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
  if (-not $cmd) { $cmd = Get-Command node -ErrorAction SilentlyContinue }
  if ($cmd -and $cmd.Source -and (Test-Path -LiteralPath $cmd.Source)) {
    if ($cmd.Source -notmatch '(?i)\\Users\\Public\\') {
      return $cmd.Source
    }
  }
  if ($candidates.Count -gt 0) {
    return $candidates[0]
  }
  return $null
}

function Test-ProxyAlive([int]$TargetPort) {
  try {
    $r = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$TargetPort/__agarmor_alive" -TimeoutSec 2 -ErrorAction Stop
    return ($r.StatusCode -eq 200)
  } catch {
    return $false
  }
}

function Test-ProxyClean([int]$TargetPort) {
  try {
    $c = Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$TargetPort/__agarmor_clean" -ContentType 'application/json' -Body '{"text":"ping"}' -TimeoutSec 2 -ErrorAction Stop
    return [bool]($c -and $c.risk)
  } catch {
    return $false
  }
}

function Register-ProxyAutostart([string]$KitRoot) {
  $vbsPath = Join-Path $KitRoot 'scripts\start-proxy-hidden.vbs'
  if (-not (Test-Path -LiteralPath $vbsPath)) {
    Write-AutostartLog "[WARN] Register-ProxyAutostart skipped: missing $vbsPath"
    return $false
  }

  $wscriptExe = Join-Path $env:SystemRoot 'System32\wscript.exe'
  if (-not (Test-Path -LiteralPath $wscriptExe)) { $wscriptExe = 'wscript.exe' }
  $vbsArgs = '//B //Nologo "' + $vbsPath + '"'
  $runCmd = '"' + $wscriptExe + '" ' + $vbsArgs

  # 1) HKCU Run + ensure not disabled in StartupApproved\Run
  try {
    $runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
    if (-not (Test-Path $runKey)) { New-Item -Path $runKey -Force | Out-Null }
    Set-ItemProperty -Path $runKey -Name 'AYA-Divert-Proxy' -Value $runCmd
    $approvedRun = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run'
    if (Test-Path $approvedRun) {
      $val = (Get-ItemProperty -Path $approvedRun -Name 'AYA-Divert-Proxy' -ErrorAction SilentlyContinue).'AYA-Divert-Proxy'
      if ($val -and ($val[0] -ne 2)) {
        Remove-ItemProperty -Path $approvedRun -Name 'AYA-Divert-Proxy' -ErrorAction SilentlyContinue
      }
    }
  } catch {
    Write-AutostartLog ("[WARN] HKCU Run update failed: " + $_.Exception.Message)
  }

  # 2) Startup folder .lnk (clean stale/legacy shortcuts)
  try {
    $startup = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup'
    if (Test-Path -LiteralPath $startup) {
      foreach ($legacy in @('agarmor-divert.lnk', ([char]0x65E0 + [char]0x9650 + 'N' + [char]0x4EE3 + '-' + [char]0x53CD + [char]0x91CD + [char]0x529B + '-' + [char]0x4EE3 + [char]0x7406 + '.lnk'))) {
        $oldLnk = Join-Path $startup $legacy
        if (Test-Path -LiteralPath $oldLnk) { Remove-Item -LiteralPath $oldLnk -Force -ErrorAction SilentlyContinue }
      }
      $lnk = Join-Path $startup 'AYA-Divert-Proxy.lnk'
      $sh = New-Object -ComObject WScript.Shell
      $s = $sh.CreateShortcut($lnk)
      $s.TargetPath = $wscriptExe
      $s.Arguments = $vbsArgs
      $s.WorkingDirectory = $KitRoot
      $s.WindowStyle = 7
      $s.Description = 'AYA Divert Proxy (Port 50100) Windowless Autostart'
      $s.Save()

      $approvedFolder = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\StartupFolder'
      if (Test-Path $approvedFolder) {
        $fval = (Get-ItemProperty -Path $approvedFolder -Name 'AYA-Divert-Proxy.lnk' -ErrorAction SilentlyContinue).'AYA-Divert-Proxy.lnk'
        if ($fval -and ($fval[0] -ne 2)) {
          Remove-ItemProperty -Path $approvedFolder -Name 'AYA-Divert-Proxy.lnk' -ErrorAction SilentlyContinue
        }
      }
    }
  } catch {
    Write-AutostartLog ("[WARN] Startup shortcut update failed: " + $_.Exception.Message)
  }

  # 3) Current-user Logon Scheduled Task (survives Fast Startup & delayed StartupApproved)
  try {
    $taskName = 'AYA-Divert-Proxy-Autostart'
    $currentUser = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    $action = New-ScheduledTaskAction -Execute $wscriptExe -Argument $vbsArgs -WorkingDirectory $KitRoot
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $currentUser
    $settings = New-ScheduledTaskSettingsSet `
      -AllowStartIfOnBatteries `
      -DontStopIfGoingOnBatteries `
      -StartWhenAvailable `
      -MultipleInstances IgnoreNew `
      -ExecutionTimeLimit (New-TimeSpan -Minutes 5)
    $principal = New-ScheduledTaskPrincipal -UserId $currentUser -LogonType Interactive -RunLevel Limited
    Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description 'AYA Local Divert Proxy (127.0.0.1:50100) + Watchdog Autostart' -Force -ErrorAction Stop | Out-Null
  } catch {
    Write-AutostartLog ("[WARN] Scheduled Task registration skipped: " + $_.Exception.Message)
  }

  Write-AutostartLog "[AYA] Autostart registered for $KitRoot"
  return $true
}

if ($InstallAutostart) {
  $null = Register-ProxyAutostart $Kit
}

$nodeExe = Find-NodeExe
if (-not $nodeExe -or -not (Test-Path -LiteralPath $Cli)) {
  Write-AutostartLog "[LOI] Khong tim thay node.exe ('$nodeExe') hoac bin\agarmor.mjs ('$Cli')."
  if ($Restart -or $VerboseStatus) {
    Write-Host '[LOI] Khong tim thay node.exe hoac bin\agarmor.mjs.' -ForegroundColor Red
  }
  exit 1
}

# Cross-process mutex prevents logon race when HKCU Run + Startup .lnk + Scheduled Task fire together
$mutex = $null
$hasMutex = $false
try {
  $mutex = New-Object System.Threading.Mutex($false, 'Local\AYA-Divert-Proxy-Autostart')
  $waitMs = if ($Restart) { 30000 } else { 2000 }
  try {
    $hasMutex = $mutex.WaitOne($waitMs)
  } catch [System.Threading.AbandonedMutexException] {
    $hasMutex = $true
  }

  if (-not $hasMutex) {
    if ($Restart) {
      Write-AutostartLog "[WARN] Another start-proxy instance is still running after ${waitMs}ms; skipping overlapping -Restart."
      Write-Host "[WARN] Mot tien trinh start-proxy khac dang chay; vui long doi xong roi thu lai." -ForegroundColor Yellow
      exit 1
    }
    for ($w = 0; $w -lt 16; $w++) {
      if (Test-ProxyAlive $Port) { exit 0 }
      Start-Sleep -Milliseconds 500
    }
    exit 0
  }

  if (-not $Restart) {
    if (Test-ProxyAlive $Port) {
      # Idempotent verify: confirms ownership of port 50100 belongs to $Kit and ensures watchdog is alive
      $checkRes = Invoke-NodeCaptured $nodeExe @($Cli, 'divert', 'start', '--watchdog')
      Write-OutputToLog $checkRes.Output
      if ($checkRes.ExitCode -ne 0) { Write-AutostartLog "[WARN] divert verify exited with code $($checkRes.ExitCode)" }
      if ($VerboseStatus) {
        $cleanOk = Test-ProxyClean $Port
        Write-Host "[OK] Local Divert Proxy dang chay tai 127.0.0.1:$Port (/__agarmor_clean=$(if ($cleanOk) { 'OK' } else { 'N/A' }))" -ForegroundColor Green
      }
      exit 0
    }
    Write-AutostartLog "[AYA] Divert proxy chua chay hoac khong phan hoi tren :$Port -> khoi dong voi --watchdog..."
  } else {
    Write-Host '[AYA] Dang dung proxy cu (neu co) va nap lai ban moi...' -ForegroundColor Cyan
    Write-AutostartLog '[AYA] Manual restart via START-PROXY.cmd...'
    $stopRes = Invoke-NodeCaptured $nodeExe @($Cli, 'divert', 'stop')
    Write-OutputToLog $stopRes.Output
    if ($stopRes.ExitCode -ne 0) { Write-AutostartLog "[WARN] divert stop exited with code $($stopRes.ExitCode)" }
    Start-Sleep -Milliseconds 300
  }

  $alive = $false
  for ($attempt = 1; $attempt -le $MaxRetries; $attempt++) {
    $startRes = Invoke-NodeCaptured $nodeExe @($Cli, 'divert', 'start', '--watchdog')
    Write-OutputToLog $startRes.Output
    if ($startRes.ExitCode -ne 0 -and [string]::IsNullOrWhiteSpace($startRes.Output)) {
      Write-AutostartLog "[WARN] divert start exited with code $($startRes.ExitCode) (no output)"
    }

    for ($i = 0; $i -lt 10; $i++) {
      if (Test-ProxyAlive $Port) { $alive = $true; break }
      Start-Sleep -Milliseconds 250
    }
    if ($alive) { break }

    if ($attempt -lt $MaxRetries) {
      $delaySec = [Math]::Min(2 * $attempt, 8)
      Write-AutostartLog "[AYA] Lan thu $attempt/$MaxRetries chua ket noi duoc :$Port -> thu lai sau ${delaySec}s..."
      Start-Sleep -Seconds $delaySec
    }
  }

  if ($alive) {
    # Ensure watchdog is definitely up after proxy comes online
    $wdRes = Invoke-NodeCaptured $nodeExe @($Cli, 'divert', 'start', '--watchdog')
    Write-OutputToLog $wdRes.Output
    if ($wdRes.ExitCode -ne 0) { Write-AutostartLog "[WARN] watchdog ensure exited with code $($wdRes.ExitCode)" }
    $cleanOk = Test-ProxyClean $Port
    Write-AutostartLog "[OK] Divert proxy + watchdog san sang tai 127.0.0.1:$Port (clean=$(if ($cleanOk) { 'OK' } else { 'N/A' }))"

    if ($Restart -or $VerboseStatus) {
      $pidInfo = ''
      try {
        $pf = Get-Content -LiteralPath (Join-Path $Kit 'state\divert.pid') -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($pf.pid) { $pidInfo = " | PID=$($pf.pid)" }
      } catch {}
      Write-Host ''
      Write-Host "============================================================" -ForegroundColor Green
      Write-Host " [OK] LOCAL DIVERT PROXY DA KHOI DONG THANH CONG" -ForegroundColor Green
      Write-Host "      Dia chi  : 127.0.0.1:$Port + [::1]:$Port$pidInfo" -ForegroundColor Green
      Write-Host "      Health   : /__agarmor_alive = OK | /__agarmor_clean = $(if ($cleanOk) { 'OK' } else { 'N/A' })" -ForegroundColor Green
      Write-Host "============================================================" -ForegroundColor Green
    }
    exit 0
  }

  Write-AutostartLog "[LOI] Khong ket noi duoc proxy tai 127.0.0.1:$Port sau $MaxRetries lan thu."
  if ($Restart -or $VerboseStatus) {
    Write-Host ''
    Write-Host "============================================================" -ForegroundColor Red
    Write-Host " [LOI] KHONG KET NOI DUOC PROXY TAI 127.0.0.1:$Port" -ForegroundColor Red
    Write-Host "       Xem chi tiet trong: $LogPath" -ForegroundColor Yellow
    Write-Host "============================================================" -ForegroundColor Red
  }
  exit 1
} finally {
  if ($mutex) {
    if ($hasMutex) { try { $mutex.ReleaseMutex() } catch {} }
    try { $mutex.Dispose() } catch {}
  }
}
