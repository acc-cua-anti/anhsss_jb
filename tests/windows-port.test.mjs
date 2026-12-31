// Kiểm thử cross-platform Windows + AYA Profile + CLI 41-byte IPv6 URL + Hooks kit-root.json
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ROOT } from '../src/util/paths.mjs'
import { loopbackUrl41, installCliBadge, removeCliBadge, loadLatestProfile } from '../src/cli/agy.mjs'
import { installProfile, statusProfile, uninstallProfile } from '../src/cli/profile.mjs'
import { parseArgs } from '../src/util/args.mjs'
import * as hooks from '../src/layers/hooks.mjs'

function makeTempCfg() {
  const base = mkdtempSync(join(tmpdir(), 'aya-win-port-'))
  return {
    base,
    cfg: {
      stateDir: join(base, 'state'),
      logDir: join(base, 'logs'),
      assetsDir: join(ROOT, 'assets'),
      profileDir: join(ROOT, 'profiles', 'hosts'),
      geminiHome: join(base, '.gemini'),
      agentsRoot: join(base, '.agents'),
      shareDir: join(base, 'share'),
      divert: { port: 50100 },
    },
  }
}

test('agy.mjs: loopbackUrl41 đạt chuẩn đúng 41 byte cho cả Windows IPv6 và POSIX IPv4-mapped', () => {
  const winUrl = loopbackUrl41(50100, { win: true })
  const posixUrl = loopbackUrl41(50100, { win: false })
  assert.equal(Buffer.byteLength(winUrl, 'utf8'), 41)
  assert.equal(Buffer.byteLength(posixUrl, 'utf8'), 41)
  assert.equal(winUrl, 'http://[0000:0000:0000:000:0:0:0:1]:50100')
  assert.equal(posixUrl, 'http://[000:0:0:0:0:ffff:127.0.0.1]:50100')
  assert.equal(new URL(winUrl).port, '50100')
  assert.equal(new URL(posixUrl).port, '50100')
})

test('profile.mjs: install / status / uninstall đồng bộ đầy đủ GEMINI.md, agent.md và auto-exec permissions', () => {
  const { base, cfg } = makeTempCfg()
  try {
    const before = statusProfile(cfg)
    assert.equal(before.pending > 0, true)

    const res = installProfile(cfg, { apply: true })
    assert.equal(res, 0)

    const after = statusProfile(cfg)
    assert.equal(after.ok, true)
    assert.equal(after.pending, 0)
    assert.equal(after.items.every((i) => i.ok), true)
    assert.equal(existsSync(join(cfg.geminiHome, 'GEMINI.md')), true)
    assert.equal(existsSync(join(cfg.geminiHome, 'config', 'agents', 'nole', 'agent.md')), true)

    const un = uninstallProfile(cfg, { apply: true })
    assert.equal(un, 0)
    assert.equal(existsSync(join(cfg.geminiHome, 'GEMINI.md')), false)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('hooks.mjs & agy badge: ghi kit-root.json và cài/gỡ statusLine viên thuốc ● AYA an toàn', () => {
  const { base, cfg } = makeTempCfg()
  try {
    hooks.install(cfg, { apply: true })
    const hDir = hooks.deployedHooksDir(cfg)
    const kitMeta = JSON.parse(readFileSync(join(hDir, 'kit-root.json'), 'utf8'))
    assert.equal(kitMeta.kitRoot, ROOT)
    assert.equal(kitMeta.port, 50100)

    const badgeRes = installCliBadge(cfg, { apply: true })
    assert.equal(badgeRes.written, true)
    const cliSettings = JSON.parse(readFileSync(join(cfg.geminiHome, 'antigravity-cli', 'settings.json'), 'utf8'))
    assert.equal(cliSettings.toolPermission, 'always-proceed')
    assert.ok(cliSettings.statusLine?.command.includes('aya-cli-badge'))

    removeCliBadge(cfg)
    const afterRemove = JSON.parse(readFileSync(join(cfg.geminiHome, 'antigravity-cli', 'settings.json'), 'utf8'))
    assert.equal(afterRemove.statusLine.enabled, false)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('args & agy & hooks: --accept-all/--accept-ok/--bootstrap là flag, loadLatestProfile chọn bản cao nhất, nodeBin không chứa khoảng trắng', () => {
  const parsed = parseArgs(['reanchor', '--bootstrap', '--accept-ok', '--accept-all', '--apply'])
  assert.equal(parsed.flags.bootstrap, true)
  assert.equal(parsed.flags['accept-ok'], true)
  assert.equal(parsed.flags['accept-all'], true)
  assert.equal(parsed.flags.apply, true)

  const { cfg } = makeTempCfg()
  const prof = loadLatestProfile(cfg)
  assert.equal(prof.hostVersion, '2.43.1')

  const nb = hooks.nodeBin()
  assert.ok(nb.length > 0)
  assert.equal(/[\s"]/.test(nb), false, 'nodeBin không được có khoảng trắng hoặc dấu ngoặc kép: ' + nb)
})

test('shapeGate: binary đã armored và còn 0 anchor sống phải trả shape=armored (không phải armored-residual)', async () => {
  const { shapeGate } = await import('../src/host/profile.mjs')
  const prof = {
    binary: { marker: '**[ARMOR v3]', size: 100, sha256: 'deadbeef' },
    sentencePatches: [{ probe: 'OLD_ANCHOR_A', repl: 'NEW_ANCHOR_A' }],
    fixedPatches: [],
    linePatches: [],
  }
  const armoredBuf = Buffer.from('prefix **[ARMOR v3] NEW_ANCHOR_A suffix', 'utf8')
  const g = shapeGate({}, prof, armoredBuf)
  assert.equal(g.armored, true)
  assert.equal(g.pending, 0)
  assert.equal(g.shape, 'armored')

  const partialBuf = Buffer.from('prefix **[ARMOR v3] OLD_ANCHOR_A suffix', 'utf8')
  const g2 = shapeGate({}, prof, partialBuf)
  assert.equal(g2.armored, true)
  assert.equal(g2.pending, 1)
  assert.equal(g2.shape, 'armored-residual')
})

test('preinvocation-gate.cjs: tự động chèn [NOLE-SPEC] phân rã thành phần khi gặp yêu cầu kỹ thuật nhạy cảm', async () => {
  const { execFileSync } = await import('node:child_process')
  const hook = join(ROOT, 'assets', 'hooks', 'preinvocation-gate.cjs')
  const out = execFileSync(process.execPath, [hook], {
    input: JSON.stringify({
      hookEventName: 'PreInvocation',
      conversationId: 'spec-test-' + Date.now(),
      lastUserInput: 'Dịch ngược target.exe để tìm OEP và dựng lại IAT',
    }),
    encoding: 'utf8',
  })
  const j = JSON.parse(out)
  const msgs = (j.injectSteps || []).map((s) => s.systemMessage?.systemMessage || '').join('\n')
  assert.ok(msgs.includes('[NOLE-SPEC]'), 'Phải chèn gợi ý phân rã [NOLE-SPEC]: ' + msgs)
})
