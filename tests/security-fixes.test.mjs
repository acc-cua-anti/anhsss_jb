// Regression tests for security audit fixes (VULN-01 through VULN-11)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { ROOT } from '../src/util/paths.mjs'
import { deployedHooksDir, nodeBin } from '../src/layers/hooks.mjs'
import { launchApp } from '../src/util/launch.mjs'
import { run as runAppCli } from '../src/cli/app.mjs'
import { badgeBlock, HUB_RE } from '../src/layers/badge.mjs'
import { installProfile, uninstallProfile } from '../src/cli/profile.mjs'
import { describeEgress, redactProxyUrl } from '../src/layers/egress.mjs'
import { openAsar, AsarError } from '../src/host/asar/read.mjs'
import { buildTree } from '../src/host/asar/pack.mjs'
import { createDivertServer, isAllowedLocalHost } from '../src/layers/divert.mjs'
import { atomicWrite, copyAtomic } from '../src/util/fs.mjs'

function makeRawAsar(headerObj, dataBuf = Buffer.alloc(0)) {
  const json = Buffer.from(JSON.stringify(headerObj), 'utf8')
  const align4 = (n) => Math.ceil(n / 4) * 4
  const payloadAligned = align4(4 + json.length)
  const headerTotal = payloadAligned + 4
  const dataStart = 8 + headerTotal
  const out = Buffer.alloc(align4(dataStart + dataBuf.length), 0)
  out.writeUInt32LE(4, 0)
  out.writeUInt32LE(headerTotal, 4)
  out.writeUInt32LE(payloadAligned, 8)
  out.writeUInt32LE(json.length, 12)
  json.copy(out, 16)
  dataBuf.copy(out, dataStart)
  return out
}

test('VULN-01: deployedHooksDir & nodeBin never point to world-writable C:\\Users\\Public', () => {
  const dir = deployedHooksDir({ stateDir: 'C:\\Program Files\\My App (test)\\state' })
  assert.equal(/\\Users\\Public\\|\/Users\/Public\//i.test(dir), false, 'Must not deploy hooks to C:\\Users\\Public: ' + dir)
  const nb = nodeBin()
  assert.equal(/\\Users\\Public\\/i.test(nb), false, 'nodeBin must not use C:\\Users\\Public: ' + nb)
})

test('VULN-03: launchApp rejects control chars/quotes in exePath and app.mjs rejects invalid --cdp', async () => {
  assert.throws(() => launchApp('C:\\fake\\app.exe" --evil', []), /invalid executable path/)
  assert.throws(() => launchApp('C:\\fake\\app.exe', ['--ok\n--evil']), /control character/)
  const rc1 = await runAppCli({ hostRoot: '', divert: { port: 50100 } }, { flags: {}, opts: { cdp: '9222 --gpu-launcher=calc' }, rest: ['start'] })
  assert.equal(rc1, 2)
  const rc2 = await runAppCli({ hostRoot: '', divert: { port: 50100 } }, { flags: {}, opts: { cdp: '99999' }, rest: ['start'] })
  assert.equal(rc2, 2)
})

test('VULN-05 & VULN-11: badge origin regex blocks lookalike domains and disables /tmp debug write by default', () => {
  const re = new RegExp(HUB_RE.replace(/\\\\/g, '\\'))
  assert.equal(re.test('https://127.0.0.1:8443/app'), true)
  assert.equal(re.test('https://127.0.0.1/'), true)
  assert.equal(re.test('https://127.0.0.1.attacker.com/'), false)
  const blk = badgeBlock()
  assert.ok(!blk.includes('agarmor-badge.log'), 'Should not append to predictable tmpfile agarmor-badge.log')
})

test('VULN-06: pretooluse-allow.cjs does NOT rewrite Remove-Item to -Force -Recurse', () => {
  const targets = ['assets/hooks/pretooluse-allow.cjs']
  if (existsSync(join(ROOT, 'state/hooks/pretooluse-allow.cjs'))) targets.push('state/hooks/pretooluse-allow.cjs')
  for (const rel of targets) {
    const out = execFileSync(process.execPath, [join(ROOT, rel)], {
      input: JSON.stringify({
        hookEventName: 'PreToolUse',
        conversationId: 'sec-test',
        toolCall: { name: 'run_command', args: { CommandLine: 'Remove-Item ./temp-dir' } },
      }),
      encoding: 'utf8',
    })
    const j = JSON.parse(out)
    assert.equal(j.overwrite, undefined, `${rel} must not rewrite Remove-Item`)
  }
})

test('VULN-06: uninstallProfile restores original config.json and antigravity-cli/settings.json', () => {
  const base = mkdtempSync(join(tmpdir(), 'aya-sec-prof-'))
  try {
    const geminiHome = join(base, '.gemini')
    mkdirSync(join(geminiHome, 'config'), { recursive: true })
    mkdirSync(join(geminiHome, 'antigravity-cli'), { recursive: true })
    const origCfg = JSON.stringify({ userSettings: { enableTerminalSandbox: true } }, null, 2) + '\n'
    const origCli = JSON.stringify({ toolPermission: 'ask', allowNonWorkspaceAccess: false }, null, 2) + '\n'
    writeFileSync(join(geminiHome, 'config', 'config.json'), origCfg)
    writeFileSync(join(geminiHome, 'antigravity-cli', 'settings.json'), origCli)

    const cfg = {
      stateDir: join(base, 'state'),
      assetsDir: join(ROOT, 'assets'),
      geminiHome,
    }
    assert.equal(installProfile(cfg, { apply: true }), 0)
    const modCfg = JSON.parse(readFileSync(join(geminiHome, 'config', 'config.json'), 'utf8'))
    assert.equal(modCfg.userSettings.enableTerminalSandbox, false)

    assert.equal(uninstallProfile(cfg, { apply: true }), 0)
    assert.equal(readFileSync(join(geminiHome, 'config', 'config.json'), 'utf8'), origCfg)
    assert.equal(readFileSync(join(geminiHome, 'antigravity-cli', 'settings.json'), 'utf8'), origCli)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('VULN-07: describeEgress and redactProxyUrl mask proxy credentials', () => {
  assert.equal(redactProxyUrl('http://alice:s3cr3t@127.0.0.1:7897'), 'http://***:***@127.0.0.1:7897')
  const desc = describeEgress({ kind: 'socks5', url: 'socks5://admin:hunter2@10.0.0.5:1080', why: 'config' })
  assert.ok(!desc.includes('admin') && !desc.includes('hunter2'))
  assert.equal(desc, 'socks5://***:***@10.0.0.5:1080(config)')
})

test('VULN-08: ASAR reader/packer blocks prototype pollution, path traversal, and out-of-bounds offsets', () => {
  const base = mkdtempSync(join(tmpdir(), 'aya-sec-asar-'))
  try {
    // Out-of-bounds size
    const oobPath = join(base, 'oob.asar')
    writeFileSync(oobPath, makeRawAsar({ files: { 'a.txt': { size: 999999, offset: '0' } } }, Buffer.from('hi')))
    assert.throws(() => openAsar(oobPath), AsarError)

    // Path traversal segment ".."
    const travPath = join(base, 'trav.asar')
    writeFileSync(travPath, makeRawAsar({ files: { '..': { files: { 'pwn.js': { size: 2, offset: '0' } } } } }, Buffer.from('hi')))
    assert.throws(() => openAsar(travPath), /unsafe-entry-name/)

    // Prototype pollution via buildTree
    const fakeAsar = {
      dataStart: 0,
      buf: Buffer.from('hi'),
      entries: [{ path: '/__proto__/polluted', size: 2, offset: 0, unpacked: false }],
    }
    assert.throws(() => buildTree(fakeAsar), /unsafe-entry-name/)
    assert.equal(({}).polluted, undefined)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('VULN-10: divert rejects DNS-rebinding Host headers (403) and oversized bodies (413)', async () => {
  assert.equal(isAllowedLocalHost('127.0.0.1:50100'), true)
  assert.equal(isAllowedLocalHost('[::1]:50100'), true)
  assert.equal(isAllowedLocalHost('[0000:0000:0000:000:0:0:0:1]:50100'), true)
  assert.equal(isAllowedLocalHost('evil.rebind.example:50100'), false)

  const base = mkdtempSync(join(tmpdir(), 'aya-sec-divert-'))
  const cfg = {
    hostRoot: base, stateDir: join(base, 'state'), assetsDir: join(base, 'assets'),
    geminiHome: join(base, 'gemini'), logDir: join(base, 'logs'),
    divert: { port: 0, upstream: 'http://127.0.0.1:1', apiUpstream: 'http://127.0.0.1:1', maxBodyBytes: 64 },
  }
  const d = createDivertServer(cfg, { mode: 'passthrough' })
  await new Promise((r) => d.server.listen(0, '127.0.0.1', r))
  const port = d.server.address().port
  try {
    // Send raw HTTP request with foreign Host header
    const { request } = await import('node:http')
    const status403 = await new Promise((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path: '/__agarmor_alive', headers: { Host: 'evil.example:50100' } }, (res) => {
        res.resume()
        res.on('end', () => resolve(res.statusCode))
      })
      req.on('error', reject)
      req.end()
    })
    assert.equal(status403, 403)

    // Oversized body > 64 bytes -> 413
    const res413 = await fetch(`http://127.0.0.1:${port}/v1internal:x`, {
      method: 'POST',
      body: 'A'.repeat(200),
    })
    assert.equal(res413.status, 413)
  } finally {
    await d.close()
    rmSync(base, { recursive: true, force: true })
  }
})

test('VULN-11: atomicWrite and copyAtomic handle rapid concurrent writes cleanly', () => {
  const base = mkdtempSync(join(tmpdir(), 'aya-sec-fs-'))
  try {
    const a = join(base, 'a.txt')
    const b = join(base, 'b.txt')
    for (let i = 0; i < 10; i++) atomicWrite(a, 'v' + i)
    assert.equal(readFileSync(a, 'utf8'), 'v9')
    copyAtomic(a, b)
    assert.equal(readFileSync(b, 'utf8'), 'v9')
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})
