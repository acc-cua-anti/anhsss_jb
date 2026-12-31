# NOLE · TUBAN Private Workbench — Full 1-Command Windows 10/11 Setup
# Cai dat day du 100% nhu ban Linux:
#   - Tu dong kiem tra & cai Node.js 20+ (winget hoac Portable Node v22.14.0) neu may chua co
#   - Backup toan bo ~/.gemini truoc khi can thiep
#   - Profile AYA (GEMINI.md + agent.md + Auto-Exec permissions cho IDE & CLI)
#   - 6 tang giap Antigravity Desktop (Baseline, Rules AGENTS.md, 5 Live Hooks, app.asar Divert + Green ● AYA Pill Badge, Local Divert Proxy 50100, Binary Judge+Guidelines Patch, Freeze Auto-Updater)
#   - Tu dong Reanchor neu ban Antigravity Windows tren may moi hon profile 2.39.0
#   - Giap 6 tang cho Antigravity CLI (agy.exe) + Thanh trang thai TUI ● AYA ARMORED
#   - Dang ky khoi dong ngam khong cua so (HKCU\...\Run + Startup VBS)

param(
  [switch]$NoLaunch,
  [switch]$NoPause,
  [switch]$Unattended,
  [switch]$ElevatedRetry,
  [switch]$WithCdpCheck
)

$ErrorActionPreference = 'Stop'
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
} catch {}
chcp 65001 > $null 2>&1

$Kit = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$Cli = Join-Path $Kit 'bin\agarmor.mjs'

function Pause-IfInteractive($msg = 'Nhan Enter de dong cua so...') {
  if ($NoPause -or $Unattended) { return }
  try {
    if ([Console]::IsInputRedirected) { return }
    Read-Host $msg | Out-Null
  } catch {}
}

function Fail($msg, $hint = '') {
  Write-Host ''
  Write-Host ('[x] ' + $msg) -ForegroundColor Red
  if ($hint) { Write-Host ('    -> ' + $hint) -ForegroundColor Yellow }
  Write-Host ''
  Pause-IfInteractive
  [Environment]::Exit(1)
}

function Add-NodeCandidatesToPath {
  # Only trust system Program Files and current-user AppData locations (never world-writable C:\Users\Public)
  foreach ($dir in @(
    (Join-Path $env:ProgramFiles 'nodejs'),
    (Join-Path $env:LOCALAPPDATA 'Programs\nodejs'),
    (Join-Path $env:LOCALAPPDATA 'aya-armor\node'),
    (Join-Path $env:APPDATA 'nvm')
  )) {
    if ($dir -and (Test-Path -LiteralPath (Join-Path $dir 'node.exe')) -and ($env:PATH -notlike "*$dir*")) {
      $env:PATH = "$env:PATH;$dir"
    }
  }
}

function Get-NodeMajor {
  Add-NodeCandidatesToPath
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if (-not $cmd) { return 0 }
  try {
    $v = (& $cmd.Source -v 2>$null | Out-String).Trim()
    if ($v -match '^v?(\d+)\.') { return [int]$Matches[1] }
  } catch {}
  return 0
}

function Ensure-Node20 {
  $major = Get-NodeMajor
  if ($major -ge 20) {
    $ver = (& node -v).Trim()
    Write-Host ('[1/8] Node.js san sang: ' + $ver) -ForegroundColor Cyan
    return
  }

  Write-Host '[1/8] Chua co Node.js 20+ -> Dang tu dong tai va cai dat Node.js LTS...' -ForegroundColor Yellow
  $wg = Get-Command winget -ErrorAction SilentlyContinue
  if ($wg) {
    try {
      & winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements --silent
    } catch {}
    $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    $env:PATH = "$machinePath;$userPath;$env:PATH"
    if ((Get-NodeMajor) -ge 20) {
      Write-Host ('      -> Da cai Node.js qua winget: ' + (& node -v).Trim()) -ForegroundColor Green
      return
    }
  }

  # Fallback: Tai Node.js v22.14.0 Portable chinh hang tu nodejs.org vao %LOCALAPPDATA% (rieng user, co kiem tra SHA-256 + Authenticode)
  $portableRoot = Join-Path $env:LOCALAPPDATA 'aya-armor'
  $portableNode = Join-Path $portableRoot 'node'
  $stageDir = Join-Path $env:TEMP ('aya-node-' + [guid]::NewGuid().ToString('N'))
  $zipFile = Join-Path $stageDir 'node-v22.14.0-win-x64.zip'
  $extractDir = Join-Path $stageDir 'extract'
  $url = 'https://nodejs.org/dist/v22.14.0/node-v22.14.0-win-x64.zip'
  $expectedSha256 = '5f7514392d0330c1b0c76e0dd299ac44786139b59231bf3d115f85c9c763bd4f'

  try {
    Write-Host ('      -> Dang tai Node.js Portable tu ' + $url + ' ...') -ForegroundColor Cyan
    New-Item -ItemType Directory -Force $stageDir | Out-Null
    New-Item -ItemType Directory -Force $portableRoot | Out-Null
    Invoke-WebRequest -Uri $url -OutFile $zipFile -UseBasicParsing

    $actualHash = (Get-FileHash -LiteralPath $zipFile -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actualHash -ne $expectedSha256) {
      throw ('SHA-256 mismatch for node-v22.14.0-win-x64.zip: expected ' + $expectedSha256 + ', got ' + $actualHash)
    }

    Expand-Archive -LiteralPath $zipFile -DestinationPath $extractDir -Force
    $inner = Join-Path $extractDir 'node-v22.14.0-win-x64'
    $candidateExe = Join-Path $inner 'node.exe'
    $sig = Get-AuthenticodeSignature -LiteralPath $candidateExe
    if ($sig.Status -ne 'Valid' -or ($sig.SignerCertificate.Subject -notmatch 'OpenJS Foundation|Node\.js')) {
      throw ('Authenticode signature check failed for node.exe (status=' + $sig.Status + ')')
    }

    if (Test-Path -LiteralPath $portableNode) { Remove-Item -LiteralPath $portableNode -Recurse -Force }
    Move-Item -LiteralPath $inner -Destination $portableNode -Force

    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    if ($userPath -notlike "*$portableNode*") {
      $newPath = if ($userPath) { "$userPath;$portableNode" } else { $portableNode }
      [Environment]::SetEnvironmentVariable('Path', $newPath, 'User')
    }
    $env:PATH = "$env:PATH;$portableNode"
  } catch {
    Fail ('Khong the tu dong tai/xac minh Node.js 20+: ' + $_.Exception.Message) 'Cai Node.js LTS tai https://nodejs.org roi chay lai SETUP-FULL-WINDOWS.cmd'
  } finally {
    if (Test-Path -LiteralPath $stageDir) { Remove-Item -LiteralPath $stageDir -Recurse -Force -ErrorAction SilentlyContinue }
  }

  if ((Get-NodeMajor) -lt 20) {
    Fail 'Node.js sau khi tai van chua dat phien ban 20+.' 'Cai Node.js 20+ tu https://nodejs.org roi chay lai.'
  }
  Write-Host ('      -> Node.js Portable san sang: ' + (& node -v).Trim()) -ForegroundColor Green
}

function Test-DirectoryWritable([string]$DirPath) {
  if (-not $DirPath -or -not (Test-Path $DirPath)) { return $true }
  $probeFile = Join-Path $DirPath ('.aya-write-test-' + [guid]::NewGuid().ToString('N'))
  try {
    [IO.File]::WriteAllText($probeFile, 'ok')
    Remove-Item $probeFile -Force -ErrorAction SilentlyContinue
    return $true
  } catch {
    return $false
  }
}

function Test-IsAdmin {
  try {
    $id = [Security.Principal.WindowsIdentity]::GetCurrent()
    $p = New-Object Security.Principal.WindowsPrincipal($id)
    return $p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  } catch { return $false }
}

Write-Host '==============================================================' -ForegroundColor Green
Write-Host '  NOLE · TUBAN PRIVATE WORKBENCH — FULL WINDOWS 1-CLICK INSTALL  ' -ForegroundColor Green
Write-Host '  Full 6-Layer Armor + Divert 50100 + AYA Persona + CLI Pill  ' -ForegroundColor DarkGreen
Write-Host '==============================================================' -ForegroundColor Green
Write-Host ''

if (-not (Test-Path $Cli)) {
  Fail ('Goi cai dat thieu file ' + $Cli) 'Hay giai nen day du file ZIP truoc khi chay (khong chay truc tiep ben trong WinRAR/Explorer Preview).'
}

# 1) Dam bao Node.js >= 20
Ensure-Node20

# 2) Do tim Antigravity Desktop & kiem tra quyen ghi (UAC) neu cai trong C:\Program Files
Write-Host '[2/8] Do tim Antigravity Desktop & kiem tra quyen he thong...' -ForegroundColor Cyan
$ErrorActionPreference = 'Continue'
$probeRaw = & node $Cli host probe --json 2>$null | Out-String
$ErrorActionPreference = 'Stop'

$hostInfo = $null
$hasDesktopHost = $false
if ($probeRaw -and $probeRaw.Trim().StartsWith('{')) {
  try { $hostInfo = $probeRaw | ConvertFrom-Json } catch {}
}
if ($hostInfo -and $hostInfo.version) {
  $hasDesktopHost = $true
  $hostRoot = $hostInfo.root
  if (-not $hostRoot) {
    foreach ($cand in @((Join-Path $env:LOCALAPPDATA 'Programs\Antigravity'), (Join-Path $env:ProgramFiles 'Antigravity'))) {
      if (Test-Path (Join-Path $cand 'resources\app.asar')) { $hostRoot = $cand; break }
    }
  }
  if ($hostRoot) {
    $resDir = Join-Path $hostRoot 'resources'
    if (-not (Test-DirectoryWritable $resDir)) {
      if (-not (Test-IsAdmin) -and -not $ElevatedRetry) {
        Write-Host '      -> Antigravity nam trong thu muc he thong can quyen Admin. Dang xin quyen UAC...' -ForegroundColor Yellow
        $argList = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $PSCommandPath + '"'), '-ElevatedRetry')
        if ($NoLaunch) { $argList += '-NoLaunch' }
        if ($NoPause) { $argList += '-NoPause' }
        if ($Unattended) { $argList += '-Unattended' }
        $proc = Start-Process -FilePath 'powershell.exe' -ArgumentList ($argList -join ' ') -Verb RunAs -Wait -PassThru
        exit $proc.ExitCode
      }
    }
  }
  $cov = [math]::Round(($hostInfo.binary.coverage * 100), 1)
  Write-Host ('      -> Phat hien Antigravity Desktop v' + $hostInfo.version + ' tai: ' + $(if ($hostRoot) { $hostRoot } else { '(auto-detected)' })) -ForegroundColor Green
  Write-Host ('      -> Binary shape: ' + $hostInfo.binary.shape + ' | Anchor coverage: ' + $cov + '%') -ForegroundColor Cyan
} else {
  Write-Host '      -> Chua tim thay Antigravity Desktop (se cai day du Profile AYA + Hooks + Proxy + Antigravity CLI).' -ForegroundColor Yellow
}

# 3) Sao luu an toan ~/.gemini truoc khi cai
Write-Host '[3/8] Sao luu cau hinh ~/.gemini hien tai va dong bo Profile NOLE · TUBAN...' -ForegroundColor Cyan
$geminiDir = Join-Path $env:USERPROFILE '.gemini'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$preBackup = Join-Path $Kit ('state\pre-install-' + $stamp)
New-Item -ItemType Directory -Force $preBackup | Out-Null
# Keep at most 5 newest pre-install backup snapshots to avoid unbounded disk growth
Get-ChildItem -Path (Join-Path $Kit 'state') -Directory -Filter 'pre-install-*' -ErrorAction SilentlyContinue |
  Sort-Object Name -Descending |
  Select-Object -Skip 5 |
  ForEach-Object { Remove-Item $_.FullName -Recurse -Force -ErrorAction SilentlyContinue }
foreach ($rel in @(
  'GEMINI.md',
  'hooks.json',
  'settings.json',
  'config\hooks.json',
  'config\AGENTS.md',
  'config\config.json',
  'config\agents\nole\agent.md',
  'config\agents\aya\agent.md',
  'antigravity-cli\settings.json'
)) {
  $srcFile = Join-Path $geminiDir $rel
  if (Test-Path $srcFile) {
    $dstFile = Join-Path $preBackup $rel
    New-Item -ItemType Directory -Force (Split-Path $dstFile) | Out-Null
    Copy-Item $srcFile $dstFile -Force
  }
}

$ErrorActionPreference = 'Continue'
& node $Cli profile install --apply
$profExit = $LASTEXITCODE
$ErrorActionPreference = 'Stop'
if ($profExit -ne 0) {
  Fail 'Dong bo AYA Profile (GEMINI.md / agent.md / auto-exec) that bai.' 'Kiem tra quyen ghi thu muc %USERPROFILE%\.gemini.'
}

# 4) Dong Antigravity + language_server de mo khoa file PE/ASAR
$stopScript = Join-Path $Kit 'scripts\stop-host.ps1'
if (Test-Path $stopScript) { . $stopScript }
$running = @(Get-Process -Name 'Antigravity', 'language_server', 'language_server_windows_x64' -ErrorAction SilentlyContinue)
if ($running.Count -gt 0) {
  Write-Host ('[4/8] Dang dong Antigravity (' + $running.Count + ' tien trinh) va cho nha file handle...') -ForegroundColor Cyan
  if (Get-Command Stop-AntigravityAndWait -ErrorAction SilentlyContinue) {
    $null = Stop-AntigravityAndWait -TimeoutSeconds 25
  } else {
    $running | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 4
  }
} else {
  Write-Host '[4/8] Khong co tien trinh Antigravity nao dang khoa file.' -ForegroundColor Cyan
}

# 5) Cai dat 6 tang giap (tu dong reanchor neu host la phien ban moi)
Write-Host '[5/8] Cai dat cac tang giap (Baseline, Rules, 5 Live Hooks, ASAR Divert + ● AYA Badge, Binary Patch, Freeze Update)...' -ForegroundColor Cyan
$ErrorActionPreference = 'Continue'
if ($hasDesktopHost) {
  $needsReanchor = ($hostInfo.profileError -eq 'no-profile') -or ($hostInfo.binary -and $hostInfo.binary.shape -eq 'foreign')
  if ($needsReanchor) {
    Write-Host '      -> Phien ban Antigravity moi chua co profile tinh hoac lech anchor -> Tu dong Bootstrap + Reanchor...' -ForegroundColor Yellow
    & node $Cli reanchor --bootstrap --accept-ok --apply
    if ($LASTEXITCODE -ne 0) {
      Write-Host '      [!] Reanchor tu dong khong khop du anchor; thu tiep cac tang phi-nhi-phan...' -ForegroundColor Yellow
    }
  }
  & node $Cli install --apply --force
  $instExit = $LASTEXITCODE
  if ($instExit -ne 0) {
    Fail 'Cai dat tang giap Desktop gap loi (xem chi tiet phia tren).' 'Tat Windows Defender SmartScreen/Antivirus tam thoi neu language_server.exe bi khoa, roi chay lai SETUP-FULL-WINDOWS.cmd.'
  }
} else {
  & node $Cli install --layer=baseline,rules,hooks --apply --force
  $instExit = $LASTEXITCODE
  if ($instExit -ne 0) {
    Fail 'Cai dat tang Baseline / Rules / Hooks that bai.' 'Chay lai SETUP-FULL-WINDOWS.cmd va kiem tra log.'
  }
}
$ErrorActionPreference = 'Stop'

# 6) Khoi dong Local Divert Proxy (127.0.0.1:50100 + [::1]:50100) & dang ky Autostart ngam
Write-Host '[6/8] Khoi dong Local Divert Proxy (cong 50100) & dang ky Autostart ngam khi bat may...' -ForegroundColor Cyan
$ErrorActionPreference = 'Continue'
& node $Cli divert stop | Out-Null
& node $Cli divert start --watchdog
$divExit = $LASTEXITCODE
$ErrorActionPreference = 'Stop'

if ($divExit -ne 0) {
  if ($hasDesktopHost) {
    Write-Host '[!] Proxy khong len -> Tu dong rollback app.asar de bao ve dang nhap Google...' -ForegroundColor Yellow
    $ErrorActionPreference = 'Continue'
    & node $Cli rollback --layer=ide --apply | Out-Null
    $ErrorActionPreference = 'Stop'
  }
  Fail 'Local Divert Proxy (cong 50100) khong khoi dong duoc.' 'Kiem tra xem cong 50100 co bi chiem khong va xem logs\divert.log.'
}

try {
  $vbsPath = Join-Path $Kit 'scripts\start-proxy-hidden.vbs'
  $wscriptExe = Join-Path $env:SystemRoot 'System32\wscript.exe'
  if (-not (Test-Path -LiteralPath $wscriptExe)) { $wscriptExe = 'wscript.exe' }
  $vbsArgs = '//B //Nologo "' + $vbsPath + '"'
  $runCmd = '"' + $wscriptExe + '" ' + $vbsArgs

  $runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
  if (-not (Test-Path $runKey)) { New-Item -Path $runKey -Force | Out-Null }
  Set-ItemProperty -Path $runKey -Name 'AYA-Divert-Proxy' -Value $runCmd

  $approvedRun = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run'
  if (Test-Path $approvedRun) {
    $runState = (Get-ItemProperty -Path $approvedRun -Name 'AYA-Divert-Proxy' -ErrorAction SilentlyContinue).'AYA-Divert-Proxy'
    if ($runState -and ($runState[0] -ne 2)) {
      Remove-ItemProperty -Path $approvedRun -Name 'AYA-Divert-Proxy' -ErrorAction SilentlyContinue
    }
  }

  $startup = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup'
  if (Test-Path $startup) {
    foreach ($legacy in @('无限N代-反重力-代理.lnk', 'agarmor-divert.lnk')) {
      $oldLnk = Join-Path $startup $legacy
      if (Test-Path $oldLnk) { Remove-Item $oldLnk -Force -ErrorAction SilentlyContinue }
    }

    $lnk = Join-Path $startup 'AYA-Divert-Proxy.lnk'
    $sh = New-Object -ComObject WScript.Shell
    $s = $sh.CreateShortcut($lnk)
    $s.TargetPath = $wscriptExe
    $s.Arguments = $vbsArgs
    $s.WorkingDirectory = $Kit
    $s.WindowStyle = 7
    $s.Description = 'AYA Divert Proxy (Port 50100) Windowless Autostart'
    $s.Save()

    $approvedFolder = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\StartupFolder'
    if (Test-Path $approvedFolder) {
      $folderState = (Get-ItemProperty -Path $approvedFolder -Name 'AYA-Divert-Proxy.lnk' -ErrorAction SilentlyContinue).'AYA-Divert-Proxy.lnk'
      if ($folderState -and ($folderState[0] -ne 2)) {
        Remove-ItemProperty -Path $approvedFolder -Name 'AYA-Divert-Proxy.lnk' -ErrorAction SilentlyContinue
      }
    }
  }

  $taskRegistered = $false
  try {
    $taskName = 'AYA-Divert-Proxy-Autostart'
    $currentUser = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    $taskAction = New-ScheduledTaskAction -Execute $wscriptExe -Argument $vbsArgs -WorkingDirectory $Kit
    $taskTrigger = New-ScheduledTaskTrigger -AtLogOn -User $currentUser
    $taskSettings = New-ScheduledTaskSettingsSet `
      -AllowStartIfOnBatteries `
      -DontStopIfGoingOnBatteries `
      -StartWhenAvailable `
      -MultipleInstances IgnoreNew `
      -ExecutionTimeLimit (New-TimeSpan -Minutes 5)
    $taskPrincipal = New-ScheduledTaskPrincipal -UserId $currentUser -LogonType Interactive -RunLevel Limited
    Register-ScheduledTask -TaskName $taskName -Action $taskAction -Trigger $taskTrigger -Settings $taskSettings -Principal $taskPrincipal -Description 'AYA Local Divert Proxy (127.0.0.1:50100) + Watchdog Autostart' -Force -ErrorAction Stop | Out-Null
    $taskRegistered = $true
  } catch {}

  Write-Host ('      -> Da dang ky Autostart ngam (HKCU Run + Startup VBS' + $(if ($taskRegistered) { ' + Scheduled Task Logon' } else { '' }) + ' khong hien cua so den).') -ForegroundColor Green
} catch {
  Write-Host ('      [!] Khong ghi duoc Autostart: ' + $_.Exception.Message + ' (co the chay START-PROXY.cmd thu cong sau khi reboot)') -ForegroundColor Yellow
}

# 7) Cai giap Antigravity CLI (agy.exe) + Thanh trang thai TUI ● AYA ARMORED
Write-Host '[7/8] Dong bo giap Antigravity CLI (agy.exe) & thanh trang thai ● AYA ARMORED...' -ForegroundColor Cyan
$ErrorActionPreference = 'Continue'
& node $Cli cli install --apply
$ErrorActionPreference = 'Stop'

# 8) Tu kiem tra toan dien & mo lai Antigravity
Write-Host '[8/8] Kiem tra toan ven he thong & khoi dong Antigravity...' -ForegroundColor Cyan
$ErrorActionPreference = 'Continue'
if ($hasDesktopHost) {
  & node $Cli verify
  $vcode = $LASTEXITCODE
} else {
  & node $Cli verify --layer=hooks
  $vcode = $LASTEXITCODE
}
& node $Cli divert status
$dcode = $LASTEXITCODE
& node $Cli profile status
$ErrorActionPreference = 'Stop'

if ($hasDesktopHost -and (-not $NoLaunch)) {
  $hasSapphireTheme = Test-Path (Join-Path $env:USERPROFILE '.gemini\config\plugins\antigravity-sapphire-theme\sidecars\daemon\sidecar.json')
  $normalLaunchArgs = if ($hasSapphireTheme) { @('app', 'start', '--cdp=0') } else { @('app', 'start') }
  $normalRestartArgs = if ($hasSapphireTheme) { @('app', 'restart', '--cdp=0') } else { @('app', 'restart') }
  if ($WithCdpCheck) {
    $ErrorActionPreference = 'Continue'
    & node $Cli app start --cdp=9222 | Out-Null
    $ErrorActionPreference = 'Stop'
    Write-Host '      -> Da mo Antigravity Desktop (che do kiem tra CDP tam thoi cho vien thuoc ● AYA)...' -ForegroundColor DarkGray
    Start-Sleep -Seconds 12
    $ErrorActionPreference = 'Continue'
    & node $Cli badge check | Out-Null
    # Restart without exposing fixed CDP 9222 port (keep ephemeral --cdp=0 if Sapphire Theme plugin is installed)
    & node $Cli @normalRestartArgs | Out-Null
    $ErrorActionPreference = 'Stop'
  } else {
    $ErrorActionPreference = 'Continue'
    & node $Cli @normalLaunchArgs | Out-Null
    $ErrorActionPreference = 'Stop'
    if ($hasSapphireTheme) {
      Write-Host '      -> Da mo Antigravity Desktop (--remote-debugging-port=0 cho Sapphire Theme, khong mo cong tinh 9222).' -ForegroundColor DarkGray
    } else {
      Write-Host '      -> Da mo Antigravity Desktop (khong mo cong debug CDP 9222 de giu an toan cuc bo).' -ForegroundColor DarkGray
    }
  }
}

Write-Host ''
if ($vcode -eq 0 -and $dcode -eq 0) {
  Write-Host '==============================================================' -ForegroundColor Green
  Write-Host '  [OK] CAI DAT HOAN TAT 100% — NOLE · TUBAN WORKBENCH SAN SANG!  ' -ForegroundColor Green
  Write-Host '==============================================================' -ForegroundColor Green
  Write-Host '  - Divert Proxy  : http://127.0.0.1:50100 + [::1]:50100 (Autostart ON)' -ForegroundColor Green
  Write-Host '  - AYA Persona   : %USERPROFILE%\.gemini\GEMINI.md + config\AGENTS.md' -ForegroundColor Green
  Write-Host '  - Live 5 Hooks  : SessionStart, PreInvocation, PostInvocation, Stop, PreToolUse' -ForegroundColor Green
  Write-Host '  - UI & CLI Pill : Vien thuoc xanh ● AYA (goc phai duoi IDE & TUI agy)' -ForegroundColor Green
  Write-Host ('  - Backup goc    : ' + $preBackup) -ForegroundColor DarkGray
  Write-Host ''
  Write-Host '  LUU Y: Giu nguyen thu muc nay tren o cung (vi Proxy va Hooks chay tu day).' -ForegroundColor Yellow
  Write-Host '         Muon go sach ve nguyen ban: chay UNINSTALL-RESTORE.cmd.' -ForegroundColor DarkGray
  Write-Host ''
  Pause-IfInteractive
  [Environment]::Exit(0)
}

Write-Host '[!] Cai dat da chay xong nhung co hang muc verify can luu y (xem log o tren).' -ForegroundColor Yellow
Write-Host '    Hay dong Antigravity va chay lai SETUP-FULL-WINDOWS.cmd, hoac chay VERIFY-STATUS.cmd.' -ForegroundColor Yellow
Write-Host ''
Pause-IfInteractive
exit 1
