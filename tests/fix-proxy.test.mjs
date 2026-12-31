import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import http from 'node:http'
import vm from 'node:vm'
import {
  MARK,
  OLD_MARKS,
  FIX_BTN_ID,
  FIX_PREFIX,
  FIX_NONCE_SLOT,
  FIX_BRIDGE_PORT_SLOT,
  badgeJs,
  badgeBlock,
  injectBadge,
  TARGET_ENTRY,
} from '../src/layers/badge.mjs'
import { openAsar } from '../src/host/asar/read.mjs'
import { buildAsar } from './_helpers.mjs'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))

function makeFakeDomSandbox() {
  const winListeners = new Map()
  const warnLogs = []
  const fetchCalls = []
  const storage = new Map()

  const makeEl = (tag) => {
    const listeners = new Map()
    const attrs = new Map()
    const el = {
      tagName: String(tag || 'DIV').toUpperCase(),
      id: '',
      _html: '',
      _text: '',
      title: '',
      dataset: {},
      children: [],
      parentElement: null,
      get isConnected() { return Boolean(this.parentElement) },
      style: {
        left: '0px',
        top: '0px',
        setProperty(k, v) { this[k] = String(v) },
      },
      get innerHTML() { return this._html },
      set innerHTML(v) {
        this._html = String(v)
        this.children = []
        if (this._html.includes('<span')) {
          const sp1 = makeEl('span')
          const sp2 = makeEl('span')
          const m = this._html.match(/<span>([^<]*)<\/span>\s*$/)
          sp2._text = m ? m[1] : ''
          this.children.push(sp1, sp2)
          sp1.parentElement = this
          sp2.parentElement = this
        }
      },
      get textContent() { return this._text },
      set textContent(v) { this._text = String(v) },
      setAttribute(k, v) { attrs.set(k, String(v)); if (k === 'id') this.id = String(v) },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null },
      removeAttribute(k) { attrs.delete(k) },
      appendChild(c) { c.parentElement = this; this.children.push(c); return c },
      remove() {
        if (!this.parentElement) return
        this.parentElement.children = this.parentElement.children.filter((x) => x !== this)
        this.parentElement = null
      },
      querySelector(sel) {
        if (sel === 'span:last-child') return this.children[this.children.length - 1] || null
        return null
      },
      getBoundingClientRect() {
        const l = Number.parseFloat(this.style.left) || 0
        const t = Number.parseFloat(this.style.top) || 0
        return { left: l, top: t, right: l + 90, bottom: t + 28, width: 90, height: 28 }
      },
      addEventListener(ev, fn) {
        const list = listeners.get(ev) || []
        list.push(fn)
        listeners.set(ev, list)
      },
      dispatch(ev, payload = {}) {
        for (const fn of [...(listeners.get(ev) || [])]) fn(payload)
      },
      animate() { return { finish() {} } },
    }
    return el
  }

  const rootEl = makeEl('html')
  const bodyEl = makeEl('body')
  rootEl.appendChild(bodyEl)

  const timers = []
  const fakeSetTimeout = (fn, ms) => {
    const id = timers.length + 1
    timers.push({ id, fn, ms, cleared: false })
    return id
  }
  const fakeClearTimeout = (id) => {
    const t = timers.find((x) => x.id === id)
    if (t) t.cleared = true
  }

  const doc = {
    documentElement: rootEl,
    body: bodyEl,
    createElement: (t) => makeEl(t),
    getElementById: (id) => {
      const stack = [rootEl]
      while (stack.length) {
        const cur = stack.shift()
        if (cur.id === id) return cur
        for (const c of cur.children || []) stack.push(c)
      }
      return null
    },
    querySelectorAll: () => [],
  }

  const sandbox = {
    window: null,
    document: doc,
    innerWidth: 1280,
    innerHeight: 720,
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
    fetch: (url, opts) => {
      fetchCalls.push({ url: String(url), opts })
      return Promise.resolve({ ok: true, status: 200 })
    },
    console: { warn: (m) => warnLogs.push(String(m)), debug() {}, error() {} },
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    setInterval: () => 999,
    clearInterval: () => {},
    requestAnimationFrame: (fn) => { fn(); return 1 },
    addEventListener: (ev, fn) => {
      const list = winListeners.get(ev) || []
      list.push(fn)
      winListeners.set(ev, list)
    },
    getComputedStyle: () => ({ backgroundColor: 'transparent' }),
  }
  sandbox.window = sandbox
  sandbox.globalThis = sandbox
  return { sandbox, doc, winListeners, warnLogs, fetchCalls, storage, timers }
}

test('fix-proxy standalone pill: mounts beside NOLE, 2-step confirm POSTs loopback bridge, drag saves pos without click', () => {
  const { sandbox, doc, winListeners, fetchCalls, storage, timers } = makeFakeDomSandbox()
  const nonce = 'abc123def456'
  vm.runInNewContext(
    badgeJs('', { watermark: false, fixProxy: true, divertPort: 50100, fixNonce: nonce, bridgePort: 41999 }),
    sandbox
  )

  const badge = doc.getElementById('agarmor-badge')
  const fixBtn = doc.getElementById(FIX_BTN_ID)
  assert.ok(badge, 'NOLE badge must exist')
  assert.ok(fixBtn, 'fix-proxy pill must mount independently')
  assert.equal(fixBtn.getAttribute('data-state'), 'ok')
  assert.equal(fixBtn.querySelector('span:last-child').textContent, 'fix proxy')

  // Drag >= 5px moves pill & saves to localStorage without firing confirm/fix
  fixBtn.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 600, clientY: 600, preventDefault() {}, stopPropagation() {} })
  for (const fn of winListeners.get('pointermove') || []) fn({ pointerId: 1, clientX: 680, clientY: 540 })
  for (const fn of winListeners.get('pointerup') || []) fn({ pointerId: 1, clientX: 680, clientY: 540 })
  assert.ok(storage.get('agarmor.fixProxyPos.v1'), 'Dragged position must persist to localStorage')
  assert.equal(fixBtn.getAttribute('data-state'), 'ok', 'Dragging must not enter confirm state')
  assert.equal(fetchCalls.length, 0)

  // Main process pushes proxy-down state
  sandbox.__agarmorSetProxyState('down', 50100)
  assert.equal(fixBtn.getAttribute('data-state'), 'down')

  // 1st click -> confirm state (does NOT fire trigger yet)
  fixBtn.dispatch('pointerdown', { button: 0, pointerId: 2, clientX: 680, clientY: 540, preventDefault() {}, stopPropagation() {} })
  fixBtn.dispatch('pointerup', { pointerId: 2, clientX: 680, clientY: 540 })
  assert.equal(fixBtn.getAttribute('data-state'), 'confirm')
  assert.equal(fixBtn.querySelector('span:last-child').textContent, 'xác nhận?')
  assert.equal(fetchCalls.length, 0)

  // Live poll arriving during confirm must NOT overwrite confirm state
  sandbox.__agarmorSetProxyState('ok', 50100)
  assert.equal(fixBtn.getAttribute('data-state'), 'confirm')

  // 2nd click within 3s -> fixing state + POSTs loopback bridge with exact nonce
  fixBtn.dispatch('pointerdown', { button: 0, pointerId: 3, clientX: 680, clientY: 540, preventDefault() {}, stopPropagation() {} })
  fixBtn.dispatch('pointerup', { pointerId: 3, clientX: 680, clientY: 540 })
  assert.equal(fixBtn.getAttribute('data-state'), 'fixing')
  assert.equal(fixBtn.querySelector('span:last-child').textContent, 'đang fix...')
  assert.equal(fetchCalls.length, 1)
  assert.equal(fetchCalls[0].url, 'http://127.0.0.1:41999/__agarmor_fix_proxy?t=' + nonce)
  assert.equal(fetchCalls[0].opts.method, 'POST')

  // Confirm timeout reverts properly when not confirmed (fresh instance)
  const s2 = makeFakeDomSandbox()
  vm.runInNewContext(
    badgeJs('', { watermark: false, fixProxy: true, divertPort: 50100, fixNonce: nonce, bridgePort: 41999 }),
    s2.sandbox
  )
  const b2 = s2.doc.getElementById(FIX_BTN_ID)
  b2.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 100, clientY: 100, preventDefault() {}, stopPropagation() {} })
  b2.dispatch('pointerup', { pointerId: 1, clientX: 100, clientY: 100 })
  assert.equal(b2.getAttribute('data-state'), 'confirm')
  const confirmTimer = s2.timers.find((t) => t.ms === 4500 && !t.cleared)
  assert.ok(confirmTimer, 'Expected 4500ms confirm revert timer')
  confirmTimer.fn()
  assert.equal(b2.getAttribute('data-state'), 'ok')
  assert.equal(s2.fetchCalls.length, 0)
})

test('fix-proxy pill supports direct click events, micro-jitter (<8px) clicks, and clear error feedback when bridge fails', async () => {
  const { sandbox, doc, fetchCalls, warnLogs } = makeFakeDomSandbox()
  const nonce = 'fedcba987654'
  // Simulate bridge failure (HTTP 500 JSON error)
  sandbox.fetch = (url, opts) => {
    fetchCalls.push({ url: String(url), opts })
    return Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({ ok: false, error: 'spawn ENOENT' }) })
  }
  vm.runInNewContext(
    badgeJs('', { watermark: false, fixProxy: true, divertPort: 50100, fixNonce: nonce, bridgePort: 41998 }),
    sandbox
  )
  const btn = doc.getElementById(FIX_BTN_ID)

  // Direct click event (no pointerdown/up) enters confirm cleanly
  btn.dispatch('click', { stopPropagation() {} })
  assert.equal(btn.getAttribute('data-state'), 'confirm')

  // 2nd direct click triggers bridge POST and displays visible error state on HTTP 500
  btn.dispatch('click', { stopPropagation() {} })
  assert.equal(fetchCalls.length, 1)
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(btn.getAttribute('data-state'), 'error')
  assert.equal(btn.querySelector('span:last-child').textContent, 'lỗi fix!')
  assert.ok(btn.title.includes('spawn ENOENT'))

  // Fresh instance: micro-jitter of 6px (< 8px threshold) still counts as click, not drag
  const s3 = makeFakeDomSandbox()
  vm.runInNewContext(
    badgeJs('', { watermark: false, fixProxy: true, divertPort: 50100, fixNonce: nonce, bridgePort: 41998 }),
    s3.sandbox
  )
  const b3 = s3.doc.getElementById(FIX_BTN_ID)
  b3.dispatch('pointerdown', { button: 0, pointerId: 5, clientX: 200, clientY: 200, stopPropagation() {} })
  for (const fn of s3.winListeners.get('pointermove') || []) fn({ pointerId: 5, clientX: 204, clientY: 204 })
  b3.dispatch('pointerup', { pointerId: 5, clientX: 204, clientY: 204 })
  assert.equal(b3.getAttribute('data-state'), 'confirm', '6px micro-jitter should still register as click')
  // Immediate trailing synthetic click after pointerup must be suppressed (no double-trigger!)
  b3.dispatch('click', { stopPropagation() {} })
  assert.equal(b3.getAttribute('data-state'), 'confirm', 'Trailing click after pointerup must not double-activate')
  assert.equal(s3.fetchCalls.length, 0)
  assert.equal(warnLogs.length, 0)
})

test('badgeBlock main-process loopback HTTP bridge (CORS + PNA headers) + console-message fallback spawns detached fix-proxy.ps1 cleanly', async () => {
  const blk = badgeBlock({ watermark: false, port: 50100, kitDir: ROOT })
  assert.ok(blk.includes(MARK))
  assert.ok(OLD_MARKS.includes('/* agarmor-badge v19 */'))
  assert.ok(OLD_MARKS.includes('/* agarmor-badge v18 */'))
  assert.ok(blk.includes('randomBytes(12)'))
  assert.ok(blk.includes('fix-proxy.ps1'))
  assert.ok(blk.includes('Access-Control-Allow-Private-Network'))
  assert.ok(blk.includes('windowsHide: true'))
  assert.ok(blk.includes('detached: true'))
  assert.ok(blk.includes(FIX_NONCE_SLOT))
  assert.ok(blk.includes(FIX_BRIDGE_PORT_SLOT))

  const spawned = []
  let createdServer = null
  const fakeWc = {
    isDestroyed: () => false,
    getURL: () => 'http://127.0.0.1:41234/index.html',
    on() {},
    executeJavaScript: () => Promise.resolve(true),
  }
  const fakeElectron = {
    app: {
      on() {},
      whenReady: () => Promise.resolve(),
    },
    webContents: { getAllWebContents: () => [fakeWc] },
  }
  const fakeRequire = (mod) => {
    if (mod === 'electron') return fakeElectron
    if (mod === 'child_process') {
      return {
        spawn: (cmd, args, opts) => {
          spawned.push({ cmd, args, opts })
          return { unref() {} }
        },
      }
    }
    if (mod === 'http') {
      return {
        createServer: (fn) => {
          createdServer = http.createServer(fn)
          return createdServer
        },
        get: (_opts, cb) => {
          // Simulate healthy proxy on startup probe so auto-heal does not fire during bridge test
          if (typeof cb === 'function') cb({ statusCode: 200, resume() {} })
          return { on() {} }
        },
      }
    }
    if (mod === 'crypto') return { randomBytes: () => Buffer.from('0102030405060708090a0b0c', 'hex') }
    if (mod === 'fs') return { readFileSync: () => '{"divert":{"port":50100}}', existsSync: () => false, appendFileSync() {}, mkdirSync() {} }
    if (mod === 'path') return { join: (...xs) => join(...xs) }
    throw new Error('unexpected require: ' + mod)
  }

  vm.runInNewContext(blk, {
    require: fakeRequire,
    URL,
    process: {
      platform: 'win32',
      execPath: 'C:\\Antigravity\\Antigravity.exe',
      argv: ['Antigravity.exe', '--remote-debugging-port=0', '--ignore-me'],
      env: {},
    },
    console: { error() {} },
    setTimeout,
    clearTimeout,
    setInterval: () => ({ unref() {} }),
    clearInterval: () => {},
  })

  try {
    assert.ok(createdServer, 'Loopback HTTP bridge server must be created')
    await new Promise((r) => setTimeout(r, 80))
    const addr = createdServer.address()
    assert.ok(addr && addr.port > 0, 'Loopback HTTP bridge must bind to an ephemeral 127.0.0.1 port')

    // 0) OPTIONS preflight includes Private Network Access + strict loopback Origin
    const rOpt = await fetch(`http://127.0.0.1:${addr.port}/__agarmor_fix_proxy?t=any`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://127.0.0.1:41234',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Private-Network': 'true',
      },
    })
    assert.equal(rOpt.status, 204)
    assert.equal(rOpt.headers.get('access-control-allow-private-network'), 'true')
    assert.equal(rOpt.headers.get('access-control-allow-origin'), 'http://127.0.0.1:41234')

    // Spoofed origin must NOT be echoed in Access-Control-Allow-Origin
    const rSpoof = await fetch(`http://127.0.0.1:${addr.port}/__agarmor_fix_proxy?t=any`, {
      method: 'OPTIONS',
      headers: { Origin: 'http://127.0.0.1.attacker.com' },
    })
    assert.equal(rSpoof.headers.get('access-control-allow-origin'), 'http://127.0.0.1')

    // 1) Wrong nonce -> 403, no spawn
    const rBad = await fetch(`http://127.0.0.1:${addr.port}/__agarmor_fix_proxy?t=wrong`, { method: 'POST' })
    assert.equal(rBad.status, 403)
    assert.equal(spawned.length, 0)

    // 2) Wrong method (GET) with valid nonce -> 403, no spawn
    const goodNonce = '0102030405060708090a0b0c'
    const rGet = await fetch(`http://127.0.0.1:${addr.port}/__agarmor_fix_proxy?t=${goodNonce}`, { method: 'GET' })
    assert.equal(rGet.status, 403)
    assert.equal(spawned.length, 0)

    // 3) Valid POST + nonce -> 200 OK + PNA header + spawns detached PowerShell with plain -AppArgs
    const rOk = await fetch(`http://127.0.0.1:${addr.port}/__agarmor_fix_proxy?t=${goodNonce}`, {
      method: 'POST',
      headers: { Origin: 'http://127.0.0.1:41234' },
    })
    assert.equal(rOk.status, 200)
    assert.equal(rOk.headers.get('access-control-allow-private-network'), 'true')
    assert.equal(spawned.length, 1)
    assert.equal(spawned[0].opts.detached, true)
    assert.equal(spawned[0].opts.windowsHide, true)
    assert.ok(spawned[0].args.includes('-Silent'))
    assert.ok(spawned[0].args.includes('-AppArgs'))
    assert.ok(spawned[0].args.includes('--remote-debugging-port=0'))
    assert.ok(!spawned[0].args.some((a) => a.includes('--ignore-me')))
  } finally {
    if (createdServer) await new Promise((r) => createdServer.close(r))
  }
})

test('badgeBlock auto-heals dead proxy on launch/probe via start-proxy.ps1 with 25s cooldown and max retries', async () => {
  const blk = badgeBlock({ watermark: false, port: 50100, kitDir: ROOT })
  const spawned = []
  const pushedStates = []
  let pollFn = null
  let proxyUp = false
  let nowMs = 1_000_000
  let createdServer = null

  const fakeWc = {
    isDestroyed: () => false,
    getURL: () => 'http://127.0.0.1:41234/index.html',
    on() {},
    executeJavaScript: (code) => {
      pushedStates.push(String(code))
      return Promise.resolve(true)
    },
  }
  const fakeRequire = (mod) => {
    if (mod === 'electron') {
      return {
        app: { on() {}, whenReady: () => Promise.resolve() },
        webContents: { getAllWebContents: () => [fakeWc] },
      }
    }
    if (mod === 'child_process') {
      return {
        spawn: (cmd, args, opts) => {
          spawned.push({ cmd, args, opts })
          return { unref() {} }
        },
      }
    }
    if (mod === 'http') {
      return {
        createServer: (fn) => {
          createdServer = http.createServer(fn)
          return createdServer
        },
        get: (_opts, cb) => {
          const handlers = {}
          const req = {
            on(ev, fn) { handlers[ev] = fn },
            destroy() {},
          }
          queueMicrotask(() => {
            if (proxyUp) {
              cb && cb({ statusCode: 200, resume() {} })
            } else {
              handlers.error && handlers.error(new Error('ECONNREFUSED'))
            }
          })
          return req
        },
      }
    }
    if (mod === 'crypto') return { randomBytes: () => Buffer.from('aabbccddeeff001122334455', 'hex') }
    if (mod === 'fs') {
      return {
        readFileSync: () => '{"divert":{"port":50100}}',
        existsSync: (p) => String(p).endsWith('start-proxy.ps1') || String(p).toLowerCase().endsWith('powershell.exe'),
        appendFileSync() {},
        mkdirSync() {},
      }
    }
    if (mod === 'path') return { join: (...xs) => join(...xs) }
    throw new Error('unexpected require: ' + mod)
  }

  class FakeDate extends Date {
    static now() { return nowMs }
  }

  vm.runInNewContext(blk, {
    require: fakeRequire,
    URL,
    Date: FakeDate,
    process: {
      platform: 'win32',
      execPath: 'C:\\Antigravity\\Antigravity.exe',
      argv: ['Antigravity.exe'],
      env: { SystemRoot: 'C:\\Windows' },
    },
    console: { error() {} },
    setTimeout: () => ({ unref() {} }),
    clearTimeout: () => {},
    setInterval: (fn, ms) => {
      if (ms === 9000) pollFn = fn
      return { unref() {} }
    },
    clearInterval: () => {},
  })

  try {
    await new Promise((r) => setTimeout(r, 40))
    assert.ok(typeof pollFn === 'function', '9000ms probe poll must be registered')
    // Launch immediate probe saw proxy DOWN -> spawned start-proxy.ps1 once
    assert.equal(spawned.length, 1, 'Expected immediate auto-heal spawn on launch when proxy is down')
    assert.ok(spawned[0].cmd.toLowerCase().endsWith('powershell.exe'))
    assert.ok(spawned[0].args.some((a) => String(a).endsWith('start-proxy.ps1')))
    assert.equal(spawned[0].opts.detached, true)
    assert.equal(spawned[0].opts.windowsHide, true)
    assert.ok(pushedStates.some((s) => s.includes('"down"')))

    // Within 25s cooldown -> must NOT spawn again
    nowMs += 10000
    pollFn()
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(spawned.length, 1, 'Cooldown must prevent duplicate auto-heal within 25s')

    // After 25s cooldown -> retries up to max (5 total)
    for (let i = 0; i < 6; i++) {
      nowMs += 26000
      pollFn()
      await new Promise((r) => setTimeout(r, 15))
    }
    assert.equal(spawned.length, 5, 'Auto-heal must cap at 5 retries during continuous outage')

    // Once proxy recovers (200 OK), retry counter resets and pushes "ok"
    proxyUp = true
    nowMs += 26000
    pollFn()
    await new Promise((r) => setTimeout(r, 20))
    assert.ok(pushedStates.some((s) => s.includes('"ok"')))

    // Subsequent outage after recovery can auto-heal again
    proxyUp = false
    nowMs += 26000
    pollFn()
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(spawned.length, 6, 'Retry counter must reset after proxy recovery')
  } finally {
    if (createdServer) await new Promise((r) => createdServer.close(r))
  }
})

test('injectBadge upgrades v19 asar cleanly to v20', () => {
  const p = join(tmpdir(), 'badge-v19-upgrade-' + Date.now() + '.asar')
  writeFileSync(p, buildAsar({ packed: { [TARGET_ENTRY]: Buffer.from('console.log(1)\n/* agarmor-badge v19 */\n// old\n') } }))
  const r = injectBadge(openAsar(p), TARGET_ENTRY, { watermark: false, port: 50100 })
  assert.equal(r.ok, true)
  assert.equal(r.changed, true)
  assert.equal(r.upgraded, true)
  const out = r.override.toString('utf8')
  assert.ok(out.includes(MARK))
  assert.ok(!out.includes('/* agarmor-badge v19 */'))
})

test('fix-proxy.ps1 avoids taskkill /T suicide, preserves Sapphire CDP, passes PS AST parse & -DryRun', () => {
  const ps1Path = join(ROOT, 'scripts', 'fix-proxy.ps1')
  const cmdPath = join(ROOT, 'FIX-PROXY.cmd')
  const setupPath = join(ROOT, 'setup-full-windows.ps1')
  assert.equal(existsSync(ps1Path), true)
  assert.equal(existsSync(cmdPath), true)
  const ps1 = readFileSync(ps1Path, 'utf8')
  const cmd = readFileSync(cmdPath, 'utf8')
  const setup = readFileSync(setupPath, 'utf8')
  assert.ok(ps1.includes('Stop-HostDirectAndWait'))
  assert.ok(!ps1.includes('taskkill.exe /F /T'), 'Must NOT use taskkill /T (kills child powershell itself when spawned by Electron)')
  assert.ok(ps1.includes('Test-SapphireThemeInstalled'))
  assert.ok(ps1.includes('--remote-debugging-port=0'))
  assert.ok(ps1.includes('start-proxy.ps1'))
  assert.ok(ps1.includes('-Restart'))
  assert.ok(ps1.includes('[switch]$DryRun'))
  assert.ok(!ps1.includes('*>> $LogFile'), 'Must not mix UTF-16LE *>> redirection into UTF-8 fix-proxy.log')
  assert.ok(ps1.includes('Local\\AgArmorFixProxyLock'))
  assert.ok(cmd.includes('scripts\\fix-proxy.ps1'))
  assert.ok(setup.includes('divert start --watchdog'))

  if (process.platform === 'win32') {
    const psExe = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    // PowerShell AST syntax check
    const astOut = execFileSync(psExe, [
      '-NoProfile', '-Command',
      `$e=$null; [System.Management.Automation.Language.Parser]::ParseFile('${ps1Path.replace(/'/g, "''")}', [ref]$null, [ref]$e) | Out-Null; if ($e.Count -gt 0) { $e | ForEach-Object { Write-Error $_.Message }; exit 1 }; Write-Output 'AST_OK'`,
    ], { encoding: 'utf8' })
    assert.ok(astOut.includes('AST_OK'), 'fix-proxy.ps1 must have zero PowerShell AST parse errors')

    // Safe -DryRun execution with no CDP arg (does NOT kill Antigravity!)
    const dryRaw = execFileSync(psExe, [
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1Path, '-DryRun', '-Port', '50100', '-AppArgs', '--remote-allow-origins=*',
    ], { encoding: 'utf8' })
    const dry = JSON.parse(dryRaw.trim())
    assert.equal(dry.dryRun, true)
    assert.equal(dry.port, 50100)
    assert.equal(dry.startProxyExists, true)
    if (dry.sapphireDetected) {
      assert.ok(
        Array.isArray(dry.relaunchArgs) && dry.relaunchArgs.some((a) => /^--remote-debugging-port=\d+$/.test(a)),
        'Sapphire theme installed -> relaunchArgs must preserve --remote-debugging-port=0 even without input CDP flag'
      )
    }
  }
})
