// Regression tests for Windows proxy autostart, mutex/UTF-8 logging, PID reuse guard, and watchdog reliability
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer as createNetServer } from 'node:net'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ROOT } from '../src/util/paths.mjs'
import { IS_WIN } from '../src/util/platform.mjs'
import { isOurWatchdogCmd, isWatchdogAlive, shouldWatchdogManage } from '../src/cli/divert.mjs'

test('scripts/start-proxy-hidden.vbs uses absolute powershell.exe path, hidden window, and relative kit root', () => {
  const vbsPath = join(ROOT, 'scripts', 'start-proxy-hidden.vbs')
  assert.equal(existsSync(vbsPath), true)
  const vbs = readFileSync(vbsPath, 'utf8')
  assert.match(vbs, /Option Explicit/i)
  assert.match(vbs, /%SystemRoot%\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe/i)
  assert.match(vbs, /-WindowStyle Hidden/i)
  assert.match(vbs, /shell\.Run\s+cmd,\s*0,\s*False/i)
  assert.ok(!vbs.includes('AYA-Antigravity-Windows-Full\\AYA-Antigravity-Windows-Full'), 'Must never hardcode stale paths')
})

test('start-proxy.ps1 & setup-full-windows.ps1 pass PowerShell AST parse and enforce mutex, UTF-8 logging, retries, and Scheduled Task', () => {
  const startPs1 = join(ROOT, 'start-proxy.ps1')
  const setupPs1 = join(ROOT, 'setup-full-windows.ps1')
  const startSrc = readFileSync(startPs1, 'utf8')
  const setupSrc = readFileSync(setupPs1, 'utf8')

  assert.ok(startSrc.includes('Local\\AYA-Divert-Proxy-Autostart'), 'start-proxy.ps1 must use cross-process mutex')
  assert.ok(!startSrc.includes('*>>'), 'start-proxy.ps1 must not use *>> (causes UTF-16LE NUL corruption in PS 5.1)')
  assert.ok(startSrc.includes('AppendAllText'), 'start-proxy.ps1 must write pure UTF-8 logs')
  assert.ok(startSrc.includes('$MaxRetries'), 'start-proxy.ps1 must implement boot retry loop')
  assert.ok(startSrc.includes('AYA-Divert-Proxy-Autostart'), 'start-proxy.ps1 must support Scheduled Task registration')
  assert.ok(startSrc.includes('StartupApproved'), 'start-proxy.ps1 must clear disabled StartupApproved flags')
  assert.ok(startSrc.includes('__agarmor_alive') && startSrc.includes('__agarmor_clean'))

  assert.ok(setupSrc.includes('AYA-Divert-Proxy-Autostart'), 'setup-full-windows.ps1 must register logon Scheduled Task')
  assert.ok(setupSrc.includes('System32\\wscript.exe'), 'setup-full-windows.ps1 must use absolute wscript.exe')
  assert.ok(setupSrc.includes('StartupApproved'), 'setup-full-windows.ps1 must clear disabled StartupApproved flags')

  if (IS_WIN) {
    for (const file of [startPs1, setupPs1]) {
      const escaped = file.replace(/'/g, "''")
      const out = execFileSync(
        'powershell.exe',
        [
          '-NoProfile', '-NonInteractive', '-Command',
          `$errs = $null; $null = [System.Management.Automation.Language.Parser]::ParseFile('${escaped}', [ref]$null, [ref]$errs); if ($errs.Count -gt 0) { $errs | ForEach-Object { Write-Error $_.Message }; exit 1 }; Write-Output 'AST_OK'`,
        ],
        { encoding: 'utf8', windowsHide: true, timeout: 15000 }
      )
      assert.match(out, /AST_OK/, `PowerShell AST parse failed for ${file}`)
    }
  }
})

test('cli/divert: isOurWatchdogCmd & isWatchdogAlive guard against post-reboot PID reuse', () => {
  assert.equal(isOurWatchdogCmd('"C:\\node.exe" D:\\kit\\bin\\agarmor.mjs divert watchdog'), true)
  assert.equal(isOurWatchdogCmd('"C:\\node.exe" D:\\kit\\bin\\agarmor.mjs divert run --port=50100'), false)
  assert.equal(isOurWatchdogCmd('C:\\Windows\\explorer.exe'), false)

  const dir = mkdtempSync(join(tmpdir(), 'aya-wd-pid-'))
  try {
    const stateDir = join(dir, 'state')
    mkdirSync(stateDir, { recursive: true })
    writeFileSync(join(stateDir, 'watchdog.pid'), JSON.stringify({ pid: 43210, at: Date.now() }))
    const cfg = { stateDir }

    // Post-reboot PID reuse: PID 43210 is alive, but belongs to unrelated explorer.exe -> must return false
    assert.equal(
      isWatchdogAlive(cfg, { aliveFn: () => true, cmdLineFn: () => 'C:\\Windows\\explorer.exe', root: 'D:\\kit\\anhsss', selfPid: 999 }),
      false
    )

    // Watchdog from a DIFFERENT stale kit directory -> must return false
    assert.equal(
      isWatchdogAlive(cfg, {
        aliveFn: () => true,
        cmdLineFn: () => 'C:\\nodejs\\node.exe D:\\kit\\old-dir\\bin\\agarmor.mjs divert watchdog',
        root: 'D:\\kit\\anhsss',
        selfPid: 999,
      }),
      false
    )

    // Empty commandLine -> must return false
    assert.equal(
      isWatchdogAlive(cfg, { aliveFn: () => true, cmdLineFn: () => '', root: 'D:\\kit\\anhsss', selfPid: 999 }),
      false
    )

    // Genuine watchdog under our kit root -> returns true
    assert.equal(
      isWatchdogAlive(cfg, {
        aliveFn: () => true,
        cmdLineFn: () => 'C:\\nodejs\\node.exe D:\\kit\\anhsss\\bin\\agarmor.mjs divert watchdog',
        root: 'D:\\kit\\anhsss',
        selfPid: 999,
      }),
      true
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('cli/divert: shouldWatchdogManage pauses only when app.asar explicitly points-at-google', () => {
  assert.equal(shouldWatchdogManage({ local: true, notes: [] }), true)
  assert.equal(shouldWatchdogManage({ local: false, notes: ['asar-missing'] }), true)
  assert.equal(shouldWatchdogManage({ local: false, notes: ['unreadable:EBUSY'] }), true)
  assert.equal(shouldWatchdogManage(null), true)
  assert.equal(shouldWatchdogManage({ local: false, notes: ['points-at-google'] }), false)
})

test('cli/divert: divert run exits cleanly on EADDRINUSE instead of staying alive as a zombie', async () => {
  const blocker = createNetServer()
  await new Promise((r) => blocker.listen(0, '127.0.0.1', r))
  const busyPort = blocker.address().port
  try {
    const code = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [join(ROOT, 'bin', 'agarmor.mjs'), 'divert', 'run', '--port=' + busyPort], {
        cwd: ROOT,
        stdio: 'ignore',
        windowsHide: true,
      })
      const timer = setTimeout(() => {
        try { child.kill() } catch {}
        reject(new Error('divert run stayed alive as zombie on EADDRINUSE'))
      }, 8000)
      child.once('exit', (exitCode) => {
        clearTimeout(timer)
        resolve(exitCode)
      })
      child.once('error', (err) => {
        clearTimeout(timer)
        reject(err)
      })
    })
    assert.equal(code, 1, 'divert run must exit with code 1 when port is already bound')
  } finally {
    await new Promise((r) => blocker.close(r))
  }
})
