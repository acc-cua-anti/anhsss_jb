import { spawn, execFileSync } from 'node:child_process'
import { existsSync, rmSync, mkdirSync, appendFileSync, statSync, openSync, closeSync } from 'node:fs'
import { join } from 'node:path'
import { EXIT } from '../util/args.mjs'
import { log, localStamp } from '../util/log.mjs'
import { atomicWrite, readJson } from '../util/fs.mjs'
import { startDivert } from '../layers/divert.mjs'
import { status as ideStatus } from '../layers/ide.mjs'
import { listening, probeAlive, parseLinuxListening } from '../probe/alive.mjs'
import { ROOT } from '../util/paths.mjs'
import { IS_MAC, IS_LINUX, IS_POSIX, IS_ANDROID, IS_LINUX_LIKE } from '../util/platform.mjs'

const pidFile = (cfg) => join(cfg.stateDir, 'divert.pid')
const wdPidFile = (cfg) => join(cfg.stateDir, 'watchdog.pid')

const readPid = (cfg) => Number(readJson(pidFile(cfg), {})?.pid || 0)
const readWdPid = (cfg) => Number(readJson(wdPidFile(cfg), {})?.pid || 0)

/** 常驻子进程统一入口：stderr 落到 logs/，否则未捕获崩溃栈会被 stdio:'ignore' 吞掉，现场查不到死因。 */
function spawnDetached(cfg, args, errName) {
  let fd = null
  try { mkdirSync(cfg.logDir, { recursive: true }); fd = openSync(join(cfg.logDir, errName), 'a') } catch {}
  const child = spawn(process.execPath, args, {
    detached: true, stdio: fd === null ? 'ignore' : ['ignore', 'ignore', fd], cwd: ROOT, windowsHide: true,
  })
  if (fd !== null) { try { closeSync(fd) } catch {} }
  child.unref()
  return child
}

function ensureWatchdog(cfg) {
  if (IS_MAC || IS_LINUX) return // macOS 由 launchd、Linux 由 systemd --user / nohup 托管
  if (isWatchdogAlive(cfg)) return
  spawnDetached(cfg, [join(ROOT, 'bin', 'agarmor.mjs'), 'divert', 'watchdog'], 'watchdog-stderr.log')
}

export function isOurWatchdogCmd(cmdLine) {
  return /agarmor\.mjs["']?\s+divert\s+watchdog\b/i.test(String(cmdLine || ''))
}

/** Verify saved watchdog PID is genuinely our watchdog process (guards against post-reboot PID reuse) */
export function isWatchdogAlive(cfg, { aliveFn = alive, cmdLineFn = commandLineOf, root = ROOT, selfPid = process.pid } = {}) {
  const old = readWdPid(cfg)
  if (!old || old === selfPid || !aliveFn(old)) return false
  const cmd = String(cmdLineFn(old) || '')
  if (!cmd) return false
  if (!isOurWatchdogCmd(cmd)) return false
  const normRoot = String(root || '').toLowerCase().replace(/\\/g, '/')
  const normCmd = cmd.toLowerCase().replace(/\\/g, '/')
  return !normRoot || normCmd.includes(normRoot)
}

/** Only pause watchdog auto-revive when app.asar is explicitly rolled back to official Google endpoints */
export function shouldWatchdogManage(st) {
  if (!st || typeof st !== 'object') return true
  if (st.local === true) return true
  if (Array.isArray(st.notes) && st.notes.includes('points-at-google')) return false
  return true
}

function commandLineOf(pid) {
  if (!pid || !Number.isInteger(Number(pid))) return ''
  if (IS_MAC) {
    try { return execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', timeout: 10000 }) } catch { return '' }
  }
  if (IS_LINUX) {
    try { return execFileSync('ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8', timeout: 10000 }) } catch { return '' }
  }
  try {
    return execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); (Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}" -ErrorAction SilentlyContinue).CommandLine`],
      { encoding: 'utf8', windowsHide: true, timeout: 10000 }
    )
  } catch { return '' }
}

function isOurDivertCmd(cmdLine) {
  const s = String(cmdLine || '')
  return /agarmor\.mjs["']?\s+divert\s+(?:run|watchdog)\b/i.test(s) || (/agarmor\.mjs/i.test(s) && /\bdivert\b/i.test(s))
}

/**
 * 端口上是不是「本目录起的这一份代理」。
 * 重跑安装时自己的代理还占着配置端口，端口预检不该把它当冲突顺延 —— 否则每装一次端口就漂一格，
 * 而 asar 里写的还是上一次的端口，重启直接掉登录。
 */
export async function ownDivertOn(cfg, port = Number(cfg.divert?.port || 0)) {
  if (!port) return { ours: false, port }
  const http = await probeAlive(port)
  if (!http.ok && !listening(port).listening) return { ours: false, port }
  if (IS_MAC) {
    try {
      const out = execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8', timeout: 10000 })
      const pid = Number(out.split(/\s+/).find(Boolean)) || 0
      if (!alive(pid)) return { ours: false, port }
      const cmd = execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', timeout: 10000 })
      if (!cmd.includes(join(ROOT, 'bin', 'agarmor.mjs')) || !cmd.includes('divert run')) return { ours: false, port }
    } catch { return { ours: false, port } }
  } else if (!alive(readPid(cfg)) && !(IS_LINUX_LIKE && stragglers().length)) return { ours: false, port }
  return { ours: http.ok, port }
}

/** Fetch all node.exe PID + UTF-8 CommandLine via PowerShell CIM (wmic removed on newer Win11) */
function nodeCmdlines() {
  const parseRows = (text, sep) => text.split(/\r?\n/).map((l) => l.split(sep))
    .map((c) => ({ pid: Number((c[0] || '').trim()), cmd: (c[1] || '').trim() }))
    .filter((r) => r.pid && r.cmd)
  try {
    const script = "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); "
      + "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | ForEach-Object { $_.ProcessId.ToString() + [char]9 + $_.CommandLine }"
    const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
      { encoding: 'utf8', timeout: 20000, windowsHide: true })
    return parseRows(out, '\t')
  } catch { return [] }
}

/** Find orphan divert/watchdog processes belonging to this kit ROOT */
function stragglers() {
  const out = []
  if (IS_MAC) {
    try {
      const pids = execFileSync('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-t'], { encoding: 'utf8', timeout: 15000 })
        .split(/\s+/).filter(Boolean).map(Number)
      for (const pid of pids) {
        const cmd = execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', timeout: 10000 })
        if (isOurDivertCmd(cmd) && cmd.includes(ROOT)) out.push(pid)
      }
    } catch { /* fallback to pid file */ }
    return out
  }
  if (IS_LINUX_LIKE) {
    try {
      const outPs = execFileSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8', timeout: 10000 })
      for (const line of outPs.split(/\r?\n/)) {
        const m = line.trim().match(/^(\d+)\s+(.+)$/)
        if (!m) continue
        const p = Number(m[1])
        const cmd = m[2]
        if (p === process.pid) continue
        if (/agarmor\.mjs["']?\s+divert\s+(?:run|watchdog)\b/i.test(cmd) && cmd.includes(ROOT)) out.push(p)
      }
    } catch {}
    return [...new Set(out)]
  }
  try {
    const net = execFileSync('netstat', ['-ano', '-p', 'tcp'], { encoding: 'utf8', timeout: 15000, windowsHide: true })
    if (!net.includes('LISTENING')) return out
    const normRoot = ROOT.toLowerCase().replace(/\\/g, '/')
    for (const row of nodeCmdlines()) {
      if (row.pid === process.pid) continue
      if (!/agarmor\.mjs["']?\s+divert\s+(?:run|watchdog)\b/i.test(row.cmd)) continue
      const normCmd = row.cmd.toLowerCase().replace(/\\/g, '/')
      if (normCmd.includes(normRoot)) out.push(row.pid)
    }
  } catch { /* fallback to pid file */ }
  return [...new Set(out)]
}

const waitGone = async (pids, ms = 3000) => {
  for (const pid of pids) { if (alive(pid)) { try { process.kill(pid) } catch {} } }
  const until = Date.now() + ms
  while (Date.now() < until && pids.some(alive)) await new Promise((r) => setTimeout(r, 100))
  const left = pids.filter(alive)
  for (const pid of left) { try { process.kill(pid, 'SIGKILL') } catch {} }
  if (left.length) {
    const until2 = Date.now() + 1500
    while (Date.now() < until2 && pids.some(alive)) await new Promise((r) => setTimeout(r, 100))
  }
}

/** 校验 pid 真的是本目录的 divert/watchdog 进程：防掉电/重启后 PID 复用误杀无关进程。 */
export function isOurDivertPid(cfg, pid) {
  if (!pid || !alive(pid)) return false
  const root = String(ROOT || '').toLowerCase().replace(/\\/g, '/')
  const matches = (cmd) => {
    const c = String(cmd || '')
    if (!/agarmor\.mjs["']?\s+divert\s+(?:run|watchdog)\b/i.test(c)) return false
    return c.toLowerCase().replace(/\\/g, '/').includes(root)
  }
  try {
    if (IS_MAC) return matches(execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', timeout: 10000 }))
    if (IS_LINUX || process.platform === 'android') return matches(execFileSync('ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8', timeout: 10000 }))
    const row = nodeCmdlines().find((r) => r.pid === pid)
    return Boolean(row && matches(row.cmd))
  } catch { return false }
}

/** 停代理（供 stop / uninstall 共用）：pid 文件里的那份（经校验）+ 看门狗 + 本目录遗留孤儿 */
export async function stopDivert(cfg, { includeStragglers = true } = {}) {
  const pid = readPid(cfg)
  const wd = readWdPid(cfg)
  const ownStragglers = includeStragglers ? stragglers() : []
  const candidates = [...new Set([pid, wd, ...ownStragglers])].filter(alive)
  const all = candidates.filter((p) => ownStragglers.includes(p) || isOurDivertPid(cfg, p))
  rmSync(pidFile(cfg), { force: true })
  rmSync(wdPidFile(cfg), { force: true })
  if (!all.length) return false
  await waitGone(all)
  return !all.some(alive)
}

function alive(pid) {
  if (!pid) return false
  try { process.kill(pid, 0); return true } catch { return false }
}

export async function run(cfg, { flags, opts, rest }) {
  const sub = rest[0] || 'status'

  if (sub === 'run') {
    // 常驻代理防闪退兜底：单次网络异常/流关闭绝不把整个本地代理进程带崩；错误同时落 divert.log
    const writeRunErr = (label, e) => {
      const msg = `${localStamp()} ${label} ${e?.stack || e}`
      try { mkdirSync(cfg.logDir, { recursive: true }); appendFileSync(join(cfg.logDir, 'divert.log'), msg + '\n') } catch {}
      try { log.error(msg) } catch {}
    }
    process.on('uncaughtException', (e) => writeRunErr('UNCAUGHT', e))
    process.on('unhandledRejection', (e) => writeRunErr('UNHANDLED-REJECTION', e))
    const { server, say } = startDivert(cfg, { mode: opts.mode || cfg.divert.mode, port: Number(opts.port || cfg.divert.port) })
    server.on('error', (err) => {
      try { say('SERVER-ERROR ' + (err?.code || err?.message || err)) } catch {}
      // Bind failure (e.g. duplicate startup race EADDRINUSE) must exit cleanly instead of staying alive as a zombie
      if (err?.code === 'EADDRINUSE' || err?.code === 'EACCES') process.exit(1)
    })
    return new Promise(() => {}) // 常驻
  }

  if (sub === 'start') {
    const port = Number(opts.port || cfg.divert.port)
    const httpPre = await probeAlive(port, { timeoutMs: 800 })
    if (httpPre.ok || listening(port).listening) {
      const http = httpPre.ok ? httpPre : await probeAlive(port)
      const pidMeta = readJson(pidFile(cfg), {}) || {}
      const pid = Number(pidMeta.pid || 0)
      const samePort = !pidMeta.port || Number(pidMeta.port) === port
      const portPid = (() => {
        if (IS_MAC) {
          try {
            const out = execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8', timeout: 10000 }).trim()
            return Number(out.split(/\s+/).filter(Boolean)[0]) || 0
          } catch { return 0 }
        }
        if (IS_LINUX_LIKE) {
          try {
            const out = execFileSync('ss', ['-ltnp'], { encoding: 'utf8', timeout: 10000 })
            return parseLinuxListening(out, port).pid || 0
          } catch {
            return stragglers().find((p) => p !== readWdPid(cfg)) || 0
          }
        }
        return 0
      })()
      const owner = (() => {
        const target = IS_POSIX ? (portPid || pid) : pid
        if (!target) return ''
        return commandLineOf(target)
      })()
      const normRoot = ROOT.toLowerCase().replace(/\\/g, '/')
      const normOwner = owner.toLowerCase().replace(/\\/g, '/')
      const mine = (IS_POSIX ? Boolean(portPid || pid) : Boolean(pid && samePort))
        && alive(IS_POSIX ? (portPid || pid) : pid)
        && isOurDivertCmd(owner) && normOwner.includes(normRoot)
      if (http.ok && mine) {
        if (flags.watchdog) ensureWatchdog(cfg)
        log.ok('divert 已在运行 :' + port + '（无需重复启动）')
        return EXIT.OK
      }
      if (http.ok && !mine) {
        log.warn('端口 ' + port + ' 上是另一份副本起的代理（多半是旧解压目录）→ 换成本目录的')
        try {
          if (IS_MAC) {
            const out = execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8', timeout: 10000 })
            for (const line of out.split('\n')) {
              const p = Number(line.trim())
              if (p && p !== pid) { try { process.kill(p) } catch {} }
            }
          } else if (IS_LINUX) {
            if (portPid && portPid !== process.pid) { try { process.kill(portPid) } catch {} }
            for (const p of stragglers()) if (p !== pid) { try { process.kill(p) } catch {} }
          } else {
            const out = execFileSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8', timeout: 15000, windowsHide: true })
            const holder = out.split(/\r?\n/).map((l) => l.trim().split(/\s+/))
              .find((c) => c.length >= 5 && /^TCP$/i.test(c[0]) && /^LISTENING$/i.test(c[3]) && c[1].endsWith(':' + port))
            const holderPid = holder ? Number(holder[4]) : 0
            if (holderPid && holderPid !== process.pid) {
              const c = commandLineOf(holderPid)
              if (!c || isOurDivertCmd(c)) { try { process.kill(holderPid) } catch {} }
            }
            for (const p of stragglers()) if (p !== pid) { try { process.kill(p) } catch {} }
          }
        } catch {}
        await stopDivert(cfg)
        const freeUntil = Date.now() + 3000
        while (Date.now() < freeUntil && listening(port).listening) {
          await new Promise((r) => setTimeout(r, 150))
        }
      }
      if (!http.ok) {
        log.warn('端口 ' + port + ' 被占用，但不是我们的代理（探活失败）')
        return EXIT.SKIP
      }
    }
    const args = [join(ROOT, 'bin', 'agarmor.mjs'), 'divert', 'run', '--port=' + port]
    if (opts.mode) args.push('--mode=' + opts.mode)
    const child = spawnDetached(cfg, args, 'divert-stderr.log')
    atomicWrite(pidFile(cfg), JSON.stringify({ pid: child.pid, at: Date.now(), port }))
    // Poll readiness up to 10s (cold Windows boot / AV scan can delay Node startup past 700ms)
    let ok = false
    const readyUntil = Date.now() + 10000
    while (Date.now() < readyUntil) {
      await new Promise((r) => setTimeout(r, 250))
      if ((await probeAlive(port, { timeoutMs: 1500 })).ok) {
        ok = true
        break
      }
      if (!alive(child.pid)) break
    }
    if (ok && flags.watchdog) ensureWatchdog(cfg)
    log[ok ? 'ok' : 'error']('divert ' + (ok ? '已启动 :' + port : '启动后探活失败'))
    return ok ? EXIT.OK : EXIT.ACTION
  }

  if (sub === 'watchdog') {
    if (isWatchdogAlive(cfg)) {
      log.info('watchdog 已在运行 pid=' + readWdPid(cfg))
      return EXIT.OK
    }
    atomicWrite(wdPidFile(cfg), JSON.stringify({ pid: process.pid, at: Date.now() }))
    const intervalMs = Math.max(1000, Number(opts.interval || 15000))
    const logPath = join(cfg.logDir, 'watchdog.log')
    try { mkdirSync(cfg.logDir, { recursive: true }) } catch {}
    const wdLog = (m) => { try { appendFileSync(logPath, `${localStamp()} ${m}\n`) } catch {} }
    process.on('uncaughtException', (e) => { wdLog('WATCHDOG uncaughtException: ' + (e?.stack || e)) })
    process.on('unhandledRejection', (e) => { wdLog('WATCHDOG unhandledRejection: ' + (e?.stack || e)) })
    wdLog('WATCHDOG start interval=' + intervalMs + 'ms pid=' + process.pid)

    // Cache ideStatus by asar mtime+size so watchdog does not re-read huge app.asar every tick
    let cachedAsarSig = null
    let cachedManage = true
    const canManageNow = () => {
      try {
        if (!cfg.asarPath || !existsSync(cfg.asarPath)) return true
        const stStat = statSync(cfg.asarPath)
        const sig = `${stStat.size}:${Math.trunc(stStat.mtimeMs)}`
        if (sig === cachedAsarSig) return cachedManage
        cachedAsarSig = sig
        cachedManage = shouldWatchdogManage(ideStatus(cfg))
        return cachedManage
      } catch {
        return true
      }
    }

    let seenMemPids = new Set()
    const syncMemEmbed = async () => {
      if (cfg.memembed?.enabled === false) return
      try {
        const { IS_WIN } = await import('../util/platform.mjs')
        if (!IS_WIN) return
        const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq language_server.exe', '/FO', 'CSV', '/NH'], {
          encoding: 'utf8', timeout: 4000, windowsHide: true,
        })
        const pids = new Set()
        for (const line of String(out || '').split(/\r?\n/)) {
          const m = line.match(/"language_server\.exe"\s*,\s*"(\d+)"/i)
          if (m) pids.add(m[1])
        }
        const hasNew = [...pids].some((p) => !seenMemPids.has(p))
        if (!hasNew) { seenMemPids = pids; return }
        const me = await import('../layers/memembed.mjs')
        const mr = me.apply(cfg)
        if (mr.applied) {
          seenMemPids = pids
          wdLog(`WATCHDOG memembed applied to ${mr.procs?.length || 0} proc(s)`)
        }
      } catch {}
    }

    let restarting = false
    const tick = async () => {
      if (restarting) return
      try {
        const envRoute = cfg.routing?.mode === 'env' || String(process.env.CLOUD_CODE_URL || '').includes('127.0.0.1:')
        if (envRoute) await syncMemEmbed()
        if (!IS_ANDROID && !envRoute && !canManageNow()) return // asar 已还原到官方 Google 端点时不再拉起代理
        const port = Number(cfg.divert?.port || 50100)
        // 纯 HTTP 探活：零子进程、零 netstat、彻底杜绝 Windows Terminal 每 15 秒闪窗
        const up = (await probeAlive(port, { timeoutMs: 3000 })).ok
        if (up) return
        restarting = true
        wdLog(`WATCHDOG proxy down on :${port}, restarting...`)
        await new Promise((resolve) => {
          let fd = null
          try { mkdirSync(cfg.logDir, { recursive: true }); fd = openSync(join(cfg.logDir, 'watchdog-stderr.log'), 'a') } catch {}
          const child = spawn(process.execPath, [join(ROOT, 'bin', 'agarmor.mjs'), 'divert', 'start'], {
            detached: true, stdio: fd === null ? 'ignore' : ['ignore', 'ignore', fd], cwd: ROOT, windowsHide: true,
          })
          if (fd !== null) { try { closeSync(fd) } catch {} }
          let settled = false
          const finish = (tag) => {
            if (settled) return
            settled = true
            clearTimeout(waitTimer)
            wdLog(tag)
            resolve()
          }
          const waitTimer = setTimeout(() => finish('WATCHDOG restart spawn timeout'), 20000)
          waitTimer.unref?.()
          child.once('exit', (code) => finish(`WATCHDOG restart exit=${code}`))
          child.once('error', (e) => finish('WATCHDOG restart spawn err: ' + (e?.message || e)))
          child.unref()
        })
      } catch (e) {
        wdLog('WATCHDOG err: ' + (e?.message || e))
      } finally {
        restarting = false
      }
    }
    const timer = setInterval(tick, intervalMs)
    for (const sig of ['SIGINT', 'SIGTERM']) {
      process.on(sig, () => {
        clearInterval(timer)
        try { rmSync(wdPidFile(cfg), { force: true }) } catch {}
        process.exit(0)
      })
    }
    return new Promise(() => {})
  }

  if (sub === 'stop') {
    await stopDivert(cfg)
    log.ok('divert 已停')
    return EXIT.OK
  }

  if (sub === 'status') {
    const port = cfg.divert.port
    const l = listening(port)
    const pid = readPid(cfg)
    const http = await probeAlive(port)
    if (http.ok) l.listening = true
    const healthy = Boolean(l.listening && http.ok)
    if (flags.json) { console.log(JSON.stringify({ port, listening: l.listening, pid, http, healthy }, null, 2)); return healthy ? EXIT.OK : EXIT.ACTION }
    log.raw(`divert ${l.listening ? 'LISTENING :' + port : 'down'}  pid=${pid || '-'}  alive=${http.ok}`)
    if (!healthy) log.raw('起：agarmor divert start')
    return healthy ? EXIT.OK : EXIT.ACTION
  }

  log.error('divert <start|stop|status|run|watchdog>')
  return EXIT.FATAL
}
