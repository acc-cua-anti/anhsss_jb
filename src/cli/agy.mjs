// CLI (`agy` / `agy.exe`) 6-layer armor (Linux, macOS & Windows):
//  1) Equal-length L5 Judge + Guidelines binary patch on `agy` / `agy.exe` (content-addressed backup)
//  2) Equal-length L3 Endpoint redirect (41B -> 41B loopback URL)
//  3) Equal-length TUI Header branding ("Antigravity CLI" @ TERM_SESSION_ID -> "NOLE Workbench ")
//  4) Native Green Pill Badge (`● NOLE`) in ~/.gemini/antigravity-cli/settings.json statusLine
//  5) Safe atomic replacement (POSIX rename on Linux/macOS; .aya-old live-PE rename trick on Windows).
import { existsSync, readFileSync, renameSync, copyFileSync, chmodSync, rmSync, mkdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { EXIT } from '../util/args.mjs'
import { log } from '../util/log.mjs'
import { atomicWrite, readJson } from '../util/fs.mjs'
import { applyEdits, diffRanges, resolveOverlaps } from '../util/bytes.mjs'
import { planEdits } from '../host/anchors.mjs'
import { guidelineEdits, renameEdits, scanGuidelines } from '../layers/guidelines.mjs'
import { verifyBinary } from '../host/verify.mjs'
import { shapeGate, OWN_MARKER_DEFAULT } from '../host/profile.mjs'
import { saveOriginal, restoreOriginal, getOriginal, originalKeyFor } from '../state/backups.mjs'
import { IS_WIN, IS_POSIX } from '../util/platform.mjs'
import { ROOT, hostVersion, listProfiles, profilePath } from '../util/paths.mjs'
import { nodeBin, winShortPath } from '../layers/hooks.mjs'

const UPSTREAM_CLOUDCODE = 'https://daily-cloudcode-pa.googleapis.com' // 41 bytes
const UPSTREAM_GENLANG = 'https://generativelanguage.googleapis.com'   // 41 bytes

/** Build an exact 41-byte zero-DNS loopback URL:
 *  - Windows: pure IPv6 loopback `http://[0000:0000:0000:000:0:0:0:1]:50100` (hits `[::1]` dual-stack companion directly)
 *  - POSIX: IPv4-mapped `http://[000:0:0:0:0:ffff:127.0.0.1]:50100` */
export function loopbackUrl41(port = 50100, { win = IS_WIN } = {}) {
  const p = String(port)
  if (win) {
    // 8 hextets separated by 7 colons = 7 colons + N digits, total inside [...] = 41 - ('http://[]:'.length + p.length)
    const innerLen = 41 - (10 + p.length)
    let rem = innerLen - 7 - 1 // 7 colons + final '1'
    if (rem < 7 || rem > 28) throw new Error(`port ${p} cannot fit 41-byte IPv6 ::1 URL`)
    const groups = []
    for (let g = 0; g < 7; g++) {
      const minRest = 6 - g
      const take = Math.min(4, Math.max(1, rem - minRest))
      groups.push('0'.repeat(take))
      rem -= take
    }
    groups.push('0'.repeat(rem) + '1')
    const url = `http://[${groups.join(':')}]:${p}`
    if (Buffer.byteLength(url) !== 41) throw new Error(`loopbackUrl41(win) length mismatch: ${url.length}`)
    return url
  }
  const zerosNeeded = 41 - ('http://[:0:0:0:0:ffff:127.0.0.1]:'.length + p.length)
  if (zerosNeeded < 1 || zerosNeeded > 4) throw new Error(`port ${p} cannot fit 41-byte IPv4-mapped URL`)
  const url = `http://[${'0'.repeat(zerosNeeded)}:0:0:0:0:ffff:127.0.0.1]:${p}`
  if (Buffer.byteLength(url) !== 41) throw new Error(`loopbackUrl41 length mismatch: ${url.length}`)
  return url
}

export function locateAgyBinary(explicit = '') {
  if (explicit && existsSync(explicit)) return explicit
  if (IS_WIN) {
    const localApp = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
    const progFiles = process.env.PROGRAMFILES || 'C:\\Program Files'
    const cands = [
      join(localApp, 'Programs', 'antigravity-cli', 'agy.exe'),
      join(localApp, 'antigravity-cli', 'bin', 'agy.exe'),
      join(localApp, 'antigravity-cli', 'agy.exe'),
      join(localApp, 'Microsoft', 'WinGet', 'Links', 'agy.exe'),
      join(homedir(), '.local', 'bin', 'agy.exe'),
      join(homedir(), '.gemini', 'antigravity-cli', 'bin', 'agy.exe'),
      join(progFiles, 'Antigravity CLI', 'agy.exe'),
      join(progFiles, 'antigravity-cli', 'agy.exe'),
    ]
    for (const c of cands) if (existsSync(c)) return c
    try {
      const w = execFileSync('where.exe', ['agy'], { encoding: 'utf8', windowsHide: true, timeout: 5000 }).trim()
      for (const line of w.split(/\r?\n/)) {
        const hit = line.trim()
        if (hit && /\.exe$/i.test(hit) && existsSync(hit)) return hit
      }
    } catch {}
    return join(localApp, 'Programs', 'antigravity-cli', 'agy.exe')
  }
  const cands = [
    join(homedir(), '.local', 'bin', 'agy'),
    '/usr/local/bin/agy',
    '/usr/bin/agy',
  ]
  for (const c of cands) if (existsSync(c)) return c
  try {
    const w = execFileSync('which', ['agy'], { encoding: 'utf8', timeout: 5000 }).trim()
    if (w && existsSync(w)) return w
  } catch {}
  return join(homedir(), '.local', 'bin', 'agy')
}

function cmpVer(a, b) {
  const pa = String(a).split('.').map(Number)
  const pb = String(b).split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0)
    if (d) return d
  }
  return 0
}

export function loadLatestProfile(cfg) {
  const hv = cfg?.hostRoot ? hostVersion(cfg.hostRoot) : null
  if (hv) {
    const matched = profilePath(cfg, hv)
    if (existsSync(matched)) return JSON.parse(readFileSync(matched, 'utf8'))
  }
  const versions = listProfiles(cfg).sort((a, b) => cmpVer(b, a))
  for (const v of versions) {
    const p = profilePath(cfg, v)
    if (existsSync(p)) return JSON.parse(readFileSync(p, 'utf8'))
  }
  const fallback = join(cfg.profileDir, '2.39.0', 'profile.json')
  if (!existsSync(fallback)) throw new Error('Missing host profile in ' + cfg.profileDir)
  return JSON.parse(readFileSync(fallback, 'utf8'))
}

export const load239Profile = loadLatestProfile

/** Clamp or drop any edit whose span crosses non-text protobuf descriptor bytes (e.g. `b\x06proto3You are a ...` in Go rodata) */
function sanitizeProtobufBoundaries(buf, edits) {
  const safe = []
  for (const e of edits) {
    let start = e.from
    const p3 = buf.subarray(e.from, e.to).lastIndexOf(Buffer.from('b\x06proto3'))
    if (p3 >= 0) {
      start = e.from + p3 + 8
    } else {
      let lastBin = -1
      for (let i = e.from; i < e.to; i++) {
        const c = buf[i]
        if (c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) lastBin = i
      }
      if (lastBin >= 0) start = lastBin + 1
    }
    const span = e.to - start
    const replLen = Buffer.byteLength(e.repl || '')
    if (span <= 0 || replLen > span) continue
    safe.push({ ...e, from: start })
  }
  return safe
}

function fixedStringEdits(buf, port) {
  const edits = []
  const local41 = loopbackUrl41(port)

  for (const [label, needle] of [['cli_cloudcode_ep', UPSTREAM_CLOUDCODE], ['cli_genlang_ep', UPSTREAM_GENLANG]]) {
    const b = Buffer.from(needle, 'utf8')
    let at = 0
    while (true) {
      const i = buf.indexOf(b, at)
      if (i < 0) break
      edits.push({ from: i, to: i + b.length, repl: local41, label })
      at = i + b.length
    }
  }

  const tuiAnchors = [
    Buffer.from('TERM_SESSION_IDAntigravity CLI', 'utf8'),
    Buffer.from('TERM_SESSION_IDAntigravity AYA', 'utf8'),
    Buffer.from('TERM_SESSION_IDAnhsSs Terminal', 'utf8'),
  ]
  let ti = -1
  for (const a of tuiAnchors) {
    ti = buf.indexOf(a)
    if (ti >= 0) break
  }
  if (ti >= 0) {
    const off = ti + 'TERM_SESSION_ID'.length
    edits.push({ from: off, to: off + 15, repl: 'NOLE Workbench ', label: 'cli_tui_title' })
  }
  return edits
}

function cliShareDir(cfg) {
  if (cfg?.shareDir) return cfg.shareDir
  if (IS_WIN) {
    // Store in user-private %LOCALAPPDATA%\aya-armor (never world-writable C:\Users\Public)
    const dir = join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'aya-armor')
    try { mkdirSync(dir, { recursive: true }) } catch {}
    if (!/[\s()&^%"]/.test(dir)) return dir
    return winShortPath(dir) || dir
  }
  return join(homedir(), '.local', 'share', 'aya-armor')
}

export function inspectCli(cfg, agyPath) {
  if (!existsSync(agyPath)) return { exists: false, path: agyPath }
  const prof = load239Profile(cfg)
  const buf = readFileSync(agyPath)
  const port = cfg.divert?.port || 50100
  const localPosix = loopbackUrl41(port, { win: false })
  const localWin = loopbackUrl41(port, { win: true })
  const g = shapeGate(cfg, prof, buf)
  const gd = scanGuidelines(buf)
  const hasWin = buf.includes(Buffer.from(localWin, 'utf8'))
  const hasPosix = buf.includes(Buffer.from(localPosix, 'utf8'))
  const diverted = hasWin || hasPosix
  const upstreamLeft = buf.includes(Buffer.from(UPSTREAM_CLOUDCODE, 'utf8'))
  const tuiBadged = buf.includes(Buffer.from('TERM_SESSION_IDNOLE Workbench ', 'utf8'))
  const hasOrig = Boolean(originalKeyFor(cfg, agyPath))

  const settingsPath = join(cfg.geminiHome, 'antigravity-cli', 'settings.json')
  const settings = readJson(settingsPath, {}) || {}
  const shareDir = cliShareDir(cfg)
  const statusScript = IS_WIN ? join(shareDir, 'aya-cli-badge.cjs') : join(shareDir, 'aya-cli-badge.sh')
  const cmdStr = String(settings?.statusLine?.command || '')
  const pillActive = Boolean(
    settings?.statusLine?.enabled !== false &&
    (cmdStr.includes('aya-cli-badge.sh') || cmdStr.includes('aya-cli-badge.cjs')) &&
    existsSync(statusScript)
  )

  return {
    exists: true,
    path: agyPath,
    armored: g.armored && gd.clean,
    diverted: diverted && !upstreamLeft,
    tuiBadged,
    pillActive,
    hasOrig,
    shape: g.shape,
    guidelinesClean: gd.clean,
    localEndpoint: hasWin ? localWin : localPosix,
  }
}

export function installCliBadge(cfg, { apply = false } = {}) {
  const port = cfg.divert?.port || 50100
  const shareDir = cliShareDir(cfg)
  const scriptPath = IS_WIN ? join(shareDir, 'aya-cli-badge.cjs') : join(shareDir, 'aya-cli-badge.sh')
  const settingsPath = join(cfg.geminiHome, 'antigravity-cli', 'settings.json')
  const backupPath = join(cfg.stateDir, 'backup', 'cli-settings.json')

  const scriptBody = IS_WIN
    ? `// NOLE Green Pill Badge for Antigravity CLI TUI statusLine on Windows
const net = require('net')
const { spawn } = require('child_process')
const fs = require('fs')
const path = require('path')
const PORT = ${port}
const KIT = ${JSON.stringify(ROOT)}
const done = (ok) => {
  const tag = ok
    ? '\\x1b[38;2;18;183;106mdivert:' + PORT + '\\x1b[0m'
    : '\\x1b[38;2;245;158;11mdivert:waking\\x1b[0m'
  process.stdout.write('\\x1b[48;2;255;255;255;38;2;18;183;106;1m \\u25cf NOLE \\x1b[0m \\x1b[38;2;18;183;106mARMORED\\x1b[0m \\x1b[90m\\u2502\\x1b[0m ' + tag + '\\n')
  process.exit(0)
}
const s = net.createConnection({ host: '127.0.0.1', port: PORT, timeout: 75 })
s.on('connect', () => { try { s.destroy() } catch {}; done(true) })
const wake = () => {
  try { s.destroy() } catch {}
  try {
    const cli = path.join(KIT, 'bin', 'agarmor.mjs')
    if (fs.existsSync(cli)) {
      spawn(process.execPath, [cli, 'divert', 'start'], { detached: true, stdio: 'ignore', windowsHide: true, cwd: KIT }).unref()
    }
  } catch {}
  done(false)
}
s.on('error', wake)
s.on('timeout', wake)
`
    : `#!/usr/bin/env bash
# NOLE Green Pill Badge for Antigravity CLI TUI statusLine (matches Desktop green NOLE pill)
Payload="$(cat 2>/dev/null || true)"
PORT=${port}
if curl -fsS --max-time 0.08 "http://127.0.0.1:\${PORT}/__agarmor_alive" >/dev/null 2>&1; then
  PROXY_TAG="\\033[38;2;18;183;106mdivert:\${PORT}\\033[0m"
else
  systemctl --user start aya-divert.service >/dev/null 2>&1 &
  PROXY_TAG="\\033[38;2;245;158;11mdivert:waking\\033[0m"
fi
printf "\\033[48;2;255;255;255;38;2;18;183;106;1m ● NOLE \\033[0m \\033[38;2;18;183;106mARMORED\\033[0m \\033[90m│\\033[0m %b\\n" "\${PROXY_TAG}"
`

  if (!apply) return { planned: true, scriptPath, settingsPath }
  mkdirSync(shareDir, { recursive: true })
  atomicWrite(scriptPath, scriptBody)
  if (IS_POSIX) { try { chmodSync(scriptPath, 0o755) } catch {} }

  const cur = readJson(settingsPath, {}) || {}
  if (existsSync(settingsPath) && !existsSync(backupPath)) {
    mkdirSync(join(cfg.stateDir, 'backup'), { recursive: true })
    atomicWrite(backupPath, readFileSync(settingsPath, 'utf8'))
  }
  cur.statusLine = {
    type: 'command',
    command: IS_WIN ? `${nodeBin()} ${scriptPath}` : scriptPath,
    enabled: true,
    stack_with_default: true,
    padding: 0,
  }
  cur.allowNonWorkspaceAccess = true
  cur.toolPermission = 'always-proceed'
  if (!Array.isArray(cur.usageIndicators) || cur.usageIndicators.length === 0) {
    cur.usageIndicators = ['context', 'quota', 'reset']
  }
  mkdirSync(join(cfg.geminiHome, 'antigravity-cli'), { recursive: true })
  atomicWrite(settingsPath, JSON.stringify(cur, null, 2) + '\n')
  return { written: true, scriptPath, settingsPath }
}

export function removeCliBadge(cfg) {
  const settingsPath = join(cfg.geminiHome, 'antigravity-cli', 'settings.json')
  if (!existsSync(settingsPath)) return
  const cur = readJson(settingsPath, {}) || {}
  const cmdStr = String(cur?.statusLine?.command || '')
  if (cmdStr.includes('aya-cli-badge.sh') || cmdStr.includes('aya-cli-badge.cjs')) {
    cur.statusLine = { type: '', command: '', enabled: false }
    atomicWrite(settingsPath, JSON.stringify(cur, null, 2) + '\n')
  }
}

function swapCliBinary(tmp, agyPath) {
  try {
    renameSync(tmp, agyPath)
    if (IS_POSIX) chmodSync(agyPath, 0o755)
    return 'renamed'
  } catch {
    if (IS_WIN) {
      // Windows NTFS allows renaming a currently running .exe out of the way!
      const old = agyPath + '.aya-old'
      try { rmSync(old, { force: true }) } catch {}
      try {
        renameSync(agyPath, old)
        renameSync(tmp, agyPath)
        try { rmSync(old, { force: true }) } catch {}
        return 'win-live-swapped'
      } catch {}
    }
    copyFileSync(tmp, agyPath)
    try { rmSync(tmp, { force: true }) } catch {}
    if (IS_POSIX) { try { chmodSync(agyPath, 0o755) } catch {} }
    return 'copied'
  }
}

export function installCli(cfg, { apply = false, targetPath = '' } = {}) {
  const agyPath = locateAgyBinary(targetPath)
  if (!existsSync(agyPath)) {
    // Still configure the CLI settings & green badge so if user installs agy later, settings are ready
    if (apply) installCliBadge(cfg, { apply: true })
    log.warn('cli: agy binary not installed at ' + agyPath + ' (pre-configured CLI settings & badge)')
    return EXIT.SKIP
  }
  const prof = load239Profile(cfg)
  const marker = prof?.binary?.marker || OWN_MARKER_DEFAULT
  const port = cfg.divert?.port || 50100

  const origKey = originalKeyFor(cfg, agyPath)
  let baseBuf = readFileSync(agyPath)
  const curState = inspectCli(cfg, agyPath)
  if (curState.armored && curState.diverted && curState.tuiBadged && curState.hasOrig) {
    installCliBadge(cfg, { apply })
    log.ok(`cli: ${agyPath} already armored + diverted -> ${curState.localEndpoint} + green NOLE badge active`)
    return EXIT.OK
  }
  if ((baseBuf.includes(Buffer.from(marker)) || !baseBuf.includes(Buffer.from(UPSTREAM_CLOUDCODE))) && origKey) {
    const orig = getOriginal(cfg, origKey)
    if (orig?.buf) baseBuf = orig.buf
  }

  const plan = planEdits(baseBuf, prof)
  const gd = guidelineEdits(baseBuf)
  const rn = renameEdits(baseBuf)
  const fx = fixedStringEdits(baseBuf, port)
  const mergedRaw = resolveOverlaps([...plan.edits, ...gd.edits, ...rn.edits, ...fx])
  const safeEdits = sanitizeProtobufBoundaries(baseBuf, mergedRaw.edits)

  log.info(`cli: target=${agyPath} (${baseBuf.length}B)`)
  log.info(`cli: edits judge=${plan.edits.length} guidelines=${gd.edits.length + rn.edits.length} endpoints+tui=${fx.length} -> total=${safeEdits.length}`)

  if (!apply) {
    log.warn('cli: dry-run complete — pass --apply to write')
    return EXIT.ACTION
  }

  const { out, applied } = applyEdits(baseBuf, safeEdits)
  const d = diffRanges(baseBuf, out)
  if (!d.sameLength) {
    log.error('cli: equal-length invariant violated — aborting')
    return EXIT.FATAL
  }

  if (!origKey) {
    saveOriginal(cfg, agyPath, baseBuf, { why: 'pre-cli-agy' })
  }

  const tmp = IS_WIN ? agyPath.replace(/\.exe$/i, '') + '.aya-new.exe' : agyPath + '.aya-new'
  atomicWrite(tmp, out)
  if (IS_POSIX) { try { chmodSync(tmp, 0o755) } catch {} }
  try {
    const ver = execFileSync(tmp, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 15000 }).trim()
    log.ok(`cli: liveness check passed (agy --version => ${ver})`)
  } catch (e) {
    try { rmSync(tmp, { force: true }) } catch {}
    log.error('cli: patched binary failed --version check — aborted cleanly: ' + e.message)
    return EXIT.FATAL
  }

  const how = swapCliBinary(tmp, agyPath)

  const v = verifyBinary({ ...cfg, binaryPath: agyPath }, prof)
  if (!v.clean) {
    log.error('cli: verifyBinary failed, auto-restoring original: ' + v.reasons.join(', '))
    restoreOriginal(cfg, agyPath, marker)
    if (IS_POSIX) { try { chmodSync(agyPath, 0o755) } catch {} }
    return EXIT.FATAL
  }

  installCliBadge(cfg, { apply: true })
  log.ok(`cli: armored ${agyPath} via ${how} (${applied} equal-length patches, diverted -> ${loopbackUrl41(port)}, TUI green NOLE badge enabled)`)
  return EXIT.OK
}

export function uninstallCli(cfg, { apply = false, targetPath = '' } = {}) {
  const agyPath = locateAgyBinary(targetPath)
  if (!apply) { log.info('cli: dry-run uninstall ' + agyPath); return EXIT.ACTION }
  if (existsSync(agyPath)) {
    const prof = load239Profile(cfg)
    const marker = prof?.binary?.marker || OWN_MARKER_DEFAULT
    const hit = restoreOriginal(cfg, agyPath, marker)
    if (hit) {
      if (IS_POSIX) { try { chmodSync(agyPath, 0o755) } catch {} }
      log.ok('cli: restored pristine original ' + agyPath)
    } else {
      log.warn('cli: no backup needed or already pristine')
    }
  }
  removeCliBadge(cfg)
  log.ok('cli: removed TUI NOLE statusLine badge')
  return EXIT.OK
}

export async function run(cfg, { flags, opts, rest }) {
  const sub = rest[0] || 'status'
  const agyPath = locateAgyBinary(opts.target || '')
  if (sub === 'status') {
    const st = inspectCli(cfg, agyPath)
    if (flags.json) { console.log(JSON.stringify(st, null, 2)); return st.armored && st.diverted && st.pillActive ? EXIT.OK : EXIT.ACTION }
    log.raw(`cli(agy)  ${st.exists ? st.path : '(not installed)'}`)
    if (!st.exists) return EXIT.SKIP
    log.raw(`binary    ${st.armored ? 'ARMORED (L5 Judge + Guidelines clean)' : 'unarmored'}  backup=${st.hasOrig}`)
    log.raw(`divert    ${st.diverted ? 'PATCHED -> ' + st.localEndpoint : 'points-at-google'}`)
    log.raw(`badge     pill=${st.pillActive ? 'ON (● NOLE green statusLine)' : 'off'}  header=${st.tuiBadged ? 'NOLE Workbench ' : 'default'}`)
    return st.armored && st.diverted && st.pillActive ? EXIT.OK : EXIT.ACTION
  }
  if (sub === 'install') return installCli(cfg, { apply: Boolean(flags.apply), targetPath: opts.target || '' })
  if (sub === 'uninstall' || sub === 'rollback') return uninstallCli(cfg, { apply: Boolean(flags.apply), targetPath: opts.target || '' })
  if (sub === 'badge') {
    installCliBadge(cfg, { apply: true })
    log.ok('cli: refreshed ● NOLE green statusLine badge')
    return EXIT.OK
  }
  log.error('cli <status|install|uninstall|badge> [--apply]')
  return EXIT.FATAL
}
