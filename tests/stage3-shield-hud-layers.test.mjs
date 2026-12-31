// Stage 3 (AccountShield, Live HUD, L1.5 native mainAgent, L6 agy CLI, CLI wiring) regression tests
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AccountShield, classifyUpstreamFailure } from '../src/layers/shield.mjs'
import { renderHudHtml } from '../src/hud/server.mjs'
import { createDivertServer } from '../src/layers/divert.mjs'
import * as agentLayer from '../src/layers/agent.mjs'
import * as cliLayer from '../src/layers/cli.mjs'
import { parseLayers } from '../src/cli/install.mjs'
import { extractHookScript } from '../src/cli/doctor.mjs'
import { runSelftest } from '../src/cli/selftest.mjs'
import { collectStatus } from '../src/report/status.mjs'
import { openAsar } from '../src/host/asar/read.mjs'
import { packAsar } from '../src/host/asar/pack.mjs'
import { locateDefaultsModule, rewriteEndpoints } from '../src/host/asar/rewrite.mjs'
import { sampleAsar, materializeUnpacked } from './_helpers.mjs'

test('Stage3 shield & HUD endpoints: circuit breaker trips to COOLING, resets via POST /__agarmor_shield_reset, serves /__agarmor_hud & /__agarmor_stats', async () => {
  assert.equal(classifyUpstreamFailure(429, ''), 'rate-limit')
  assert.equal(classifyUpstreamFailure(403, 'Prohibited Use'), 'prohibited')
  assert.equal(classifyUpstreamFailure(200, 'blocked by content safety filters'), 'cloud-filter')

  const sh = new AccountShield({ windowMs: 60000, maxEvents: 2, coolMs: 30000 })
  assert.equal(sh.canRetry(), true)
  sh.recordSeverity('cloud-filter', 't1')
  assert.equal(sh.canRetry(), true)
  const r2 = sh.recordSeverity('cloud-filter', 't2')
  assert.equal(r2.tripped, true)
  assert.equal(sh.canRetry(), false)
  assert.equal(sh.snapshot().state, 'COOLING')

  const dir = mkdtempSync(join(tmpdir(), 'agarmor-s3-hud-'))
  const cfg = {
    assetsDir: join(process.cwd(), 'assets'), logDir: dir, stateDir: dir, geminiHome: dir,
    divert: { port: 0, mode: 'inject', frame: 'neutral', upstream: 'http://127.0.0.1:1', apiUpstream: 'http://127.0.0.1:1' },
  }
  const d = createDivertServer(cfg, { logFile: join(dir, 'divert.log'), shield: sh })
  await new Promise((r) => d.server.listen(0, '127.0.0.1', r))
  const port = d.server.address().port
  try {
    const hud = await fetch(`http://127.0.0.1:${port}/__agarmor_hud`)
    assert.equal(hud.status, 200)
    assert.ok((await hud.text()).includes('AGARMOR'))
    assert.ok(renderHudHtml().includes('/__agarmor_stats'))

    const st1 = await (await fetch(`http://127.0.0.1:${port}/__agarmor_stats`)).json()
    assert.equal(st1.ok, true)
    assert.equal(st1.state, 'COOLING')

    const rst = await (await fetch(`http://127.0.0.1:${port}/__agarmor_shield_reset`, { method: 'POST' })).json()
    assert.equal(rst.state, 'ARMED')
    assert.equal(sh.canRetry(), true)
  } finally {
    await d.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Stage3 agent (L1.5 --native) & cli (L6) & parseLayers: install/status/rollback & --lite/--native flags', () => {
  assert.deepEqual(parseLayers({}, { native: true }), ['baseline', 'rules', 'agent', 'hooks'])
  assert.deepEqual(parseLayers({}, { lite: true }), ['baseline', 'rules', 'hooks'])
  assert.ok(parseLayers({}).includes('cli'))

  const dir = mkdtempSync(join(tmpdir(), 'agarmor-s3-agent-'))
  try {
    const cfg = {
      geminiHome: join(dir, 'gemini'),
      stateDir: join(dir, 'state'),
      assetsDir: join(process.cwd(), 'assets'),
      divert: { port: 50100 },
    }
    assert.ok(agentLayer.status(cfg).pending > 0)
    const ins = agentLayer.install(cfg, { apply: true })
    assert.equal(ins.written, true)
    assert.equal(agentLayer.status(cfg).pending, 0)
    assert.equal(existsSync(agentLayer.agentFile(cfg)), true)
    agentLayer.rollback(cfg)
    assert.equal(existsSync(agentLayer.agentFile(cfg)), false)

    // L6 cli envBlock & replaceBlock idempotency
    const blk = cliLayer.envBlock(cfg)
    assert.ok(blk.includes('CLOUD_CODE_URL'))
    assert.ok(blk.includes('GOOGLE_GEMINI_BASE_URL'))
    const rc1 = cliLayer.replaceBlock('export FOO=1\n', blk)
    const rc2 = cliLayer.replaceBlock(rc1, blk)
    assert.equal(rc1, rc2)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Stage3 doctor/selftest/status: extractHookScript on Windows paths, selftest isolation, status portDrift red', async () => {
  assert.equal(extractHookScript('"C:\\Program Files\\nodejs\\node.exe" "D:\\kit\\hook.cjs"'), 'D:\\kit\\hook.cjs')
  assert.equal(extractHookScript('node /tmp/hook.cjs'), '/tmp/hook.cjs')

  const r1 = await runSelftest({})
  const r2 = await runSelftest({})
  assert.equal(r1.ok, true)
  assert.equal(r2.ok, true)
  assert.equal(r2.results.length, r1.results.length)

  const dir = mkdtempSync(join(tmpdir(), 'agarmor-s3-st-'))
  try {
    const host = join(dir, 'host')
    mkdirSync(join(host, 'resources'), { recursive: true })
    const asarFile = join(host, 'resources', 'app.asar')
    writeFileSync(asarFile, sampleAsar())
    materializeUnpacked(host, [{ path: '/node_modules/native/addon.node', body: Buffer.from('ELF') }])
    const a = openAsar(asarFile)
    const loc = locateDefaultsModule(a, { mustContain: ['LS_CLOUD_CODE_ENDPOINT', '--cloud_code_endpoint'] })
    const rw = rewriteEndpoints(a, { modulePath: loc.path, base: 'http://127.0.0.1:50100' })
    writeFileSync(asarFile, packAsar(a, new Map([[loc.path, rw.override]])).buf)
    const st = collectStatus({
      hostRoot: host,
      binaryPath: join(host, 'resources', 'bin', 'missing'),
      asarPath: asarFile,
      asarOrigPath: asarFile + '.armor-orig',
      geminiHome: join(dir, 'gemini'),
      agentsRoot: join(dir, 'agents'),
      stateDir: join(dir, 'state'),
      assetsDir: join(process.cwd(), 'assets'),
      profileDir: join(process.cwd(), 'profiles', 'hosts'),
      divert: { port: 50105 },
    })
    assert.equal(st.layers.ide.portDrift, true)
    assert.ok(st.reds.some((r) => r.code === 'portDrift'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
