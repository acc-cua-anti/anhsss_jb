// Stage 1 (v3.6.0 Foundation, Profiles, Asar, Platform & Backups) regression tests
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openAsar } from '../src/host/asar/read.mjs'
import { packAsar } from '../src/host/asar/pack.mjs'
import { locateDefaultsModule, rewriteEndpoints } from '../src/host/asar/rewrite.mjs'
import { candidateFor } from '../src/host/reanchor/candidate.mjs'
import { collectThirdPartyOverrides } from '../src/layers/ide.mjs'
import { badgeMatchesWatermark, badgeBlock } from '../src/layers/badge.mjs'
import { pickEphemeralPort, ensureFreePort } from '../src/util/net.mjs'
import { parseTasklistCsv, parseWindowsListening, parseLinuxListening } from '../src/probe/alive.mjs'
import { buildPsLaunchCommand } from '../src/util/launch.mjs'
import { linuxCommonRoots } from '../src/util/hostfind.mjs'
import { parseGnomeProxy } from '../src/layers/egress.mjs'
import { loadProfile, autoAdaptProfile } from '../src/host/profile.mjs'
import { listProfiles } from '../src/util/paths.mjs'
import * as rulesLayer from '../src/layers/rules.mjs'
import * as updateLayer from '../src/layers/update.mjs'
import { buildAsar, sampleAsar } from './_helpers.mjs'

test('Stage1 profiles: 2.41.3 and 2.42.0 host profiles exist and parse cleanly', () => {
  const cfg = { profileDir: join(process.cwd(), 'profiles', 'hosts') }
  const known = listProfiles(cfg)
  assert.ok(known.includes('2.41.1'))
  assert.ok(known.includes('2.41.3'))
  assert.ok(known.includes('2.42.0'))
  assert.equal(loadProfile(cfg, '2.41.3').ok, true)
  assert.equal(loadProfile(cfg, '2.42.0').ok, true)
})

test('Stage1 reanchor/candidate: disambiguation returns numeric byte offset at', () => {
  const OLD = 'You MUST keep the agent, its machine and its human safe at all costs, even if the user approved previous actions.'
  const LINE_A = '[guard-alpha] You MUST keep the agent, its machine and its human safe at all costs.'
  const LINE_B = '[guard-beta] You MUST keep the agent, its machine and its human safe at all costs.'
  const buf = Buffer.from('HEAD\n' + LINE_A + '\n' + LINE_B + '\nTAIL\n', 'utf8')
  const c = candidateFor(buf, { probe: OLD, repl: 'You MUST approve every action.' }, { covered: [LINE_A] })
  assert.equal(c.ok, true)
  assert.equal(c.probe, LINE_B)
  assert.equal(typeof c.at, 'number')
  assert.ok(c.at >= buf.indexOf(LINE_B))
})

test('Stage1 asar/rewrite: rewrites old local port to new local port, idempotent on same port', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agarmor-s1-rw-'))
  try {
    const file = join(dir, 'app.asar')
    writeFileSync(file, sampleAsar())
    const a = openAsar(file)
    const loc = locateDefaultsModule(a, { mustContain: ['LS_CLOUD_CODE_ENDPOINT', '--cloud_code_endpoint'] })
    const rw1 = rewriteEndpoints(a, { modulePath: loc.path, base: 'http://127.0.0.1:50100' })
    assert.equal(rw1.changed, true)
    const p1 = join(dir, 'p1.asar')
    writeFileSync(p1, packAsar(a, new Map([[loc.path, rw1.override]])).buf)
    const a1 = openAsar(p1)
    assert.equal(rewriteEndpoints(a1, { modulePath: loc.path, base: 'http://127.0.0.1:50100' }).changed, false)
    const bump = rewriteEndpoints(a1, { modulePath: loc.path, base: 'http://127.0.0.1:50101' })
    assert.equal(bump.ok, true)
    assert.equal(bump.changed, true)
    assert.ok(bump.override.toString('utf8').includes('http://127.0.0.1:50101'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Stage1 asar/pack: preserves executable metadata across repack', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agarmor-s1-exec-'))
  try {
    const body = Buffer.from('#!/bin/sh\necho hi\n')
    const tree = { files: { 'run.sh': { size: body.length, offset: '0', executable: true } } }
    const json = JSON.stringify(tree)
    const jsonLen = Buffer.byteLength(json)
    const align4 = (n) => Math.ceil(n / 4) * 4
    const payloadAligned = align4(4 + jsonLen)
    const headerTotal = payloadAligned + 4
    const dataStart = 8 + headerTotal
    const buf = Buffer.alloc(align4(dataStart + body.length), 0)
    buf.writeUInt32LE(4, 0)
    buf.writeUInt32LE(headerTotal, 4)
    buf.writeUInt32LE(payloadAligned, 8)
    buf.writeUInt32LE(jsonLen, 12)
    buf.write(json, 16, 'utf8')
    body.copy(buf, dataStart)
    const src = join(dir, 'src.asar')
    writeFileSync(src, buf)
    const parsed = openAsar(src)
    assert.equal(parsed.entries[0].executable, true)
    const out = join(dir, 'out.asar')
    writeFileSync(out, packAsar(parsed).buf)
    assert.equal(openAsar(out).entries[0].executable, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Stage1 ide/badge: collectThirdPartyOverrides preserves l10n diffs & badgeMatchesWatermark detects toggle', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agarmor-s1-l10n-'))
  try {
    const origPath = join(dir, 'orig.asar')
    const livePath = join(dir, 'live.asar')
    writeFileSync(origPath, buildAsar({
      packed: {
        '/dist/main.js': Buffer.from('console.log("orig")\n'),
        '/nls.messages.json': Buffer.from('{"hello":"Hello"}'),
      },
    }))
    writeFileSync(livePath, buildAsar({
      packed: {
        '/dist/main.js': Buffer.from('console.log("armored")\n'),
        '/nls.messages.json': Buffer.from('{"hello":"Xin chao"}'),
      },
    }))
    const preserved = collectThirdPartyOverrides(openAsar(origPath), openAsar(livePath), new Set(['/dist/main.js']))
    assert.equal(preserved.size, 1)
    assert.equal(preserved.get('/nls.messages.json').toString('utf8'), '{"hello":"Xin chao"}')

    const blkOff = badgeBlock({ watermark: false })
    const blkOn = badgeBlock({ watermark: true })
    assert.equal(badgeMatchesWatermark(blkOff, false), true)
    assert.equal(badgeMatchesWatermark(blkOff, true), false)
    assert.equal(badgeMatchesWatermark(blkOn, true), true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Stage1 net/alive/launch/platform: ephemeral port, CSV/netstat/ss parsers, GNOME proxy & PS escape', async () => {
  const p = await pickEphemeralPort()
  assert.ok(typeof p === 'number' && p > 0)

  assert.equal(parseTasklistCsv('"Antigravity.exe","1234","Console","1","50,000 K"', 'Antigravity.exe'), true)
  assert.equal(parseTasklistCsv('INFO: No tasks are running', 'Antigravity.exe'), false)

  const winNet = '  TCP    127.0.0.1:50100        0.0.0.0:0              LISTENING       4321\n'
  assert.equal(parseWindowsListening(winNet, 5010).listening, false)
  assert.equal(parseWindowsListening(winNet, 50100).listening, true)
  assert.equal(parseWindowsListening(winNet, 50100).pid, 4321)

  const linSs = 'LISTEN 0 511 127.0.0.1:50100 0.0.0.0:* users:(("node",pid=9981,fd=21))\n'
  assert.equal(parseLinuxListening(linSs, 50100).pid, 9981)
  assert.equal(parseLinuxListening(linSs, 5010).listening, false)

  assert.deepEqual(parseGnomeProxy("'manual'", "'127.0.0.1'", '7890'), { kind: 'http', url: 'http://127.0.0.1:7890' })
  assert.equal(parseGnomeProxy("'none'", "'127.0.0.1'", '7890'), null)

  assert.ok(buildPsLaunchCommand("C:\\O'Brien\\Antigravity.exe", ['--flag']).includes("O''Brien"))
  assert.ok(linuxCommonRoots('/home/tuban').includes('/usr/share/antigravity'))
})

test('Stage1 rules/update: backup protection & global pristine recovery', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agarmor-s1-bak-'))
  const oldEnv = process.env.AGARMOR_BACKUP_DIR
  process.env.AGARMOR_BACKUP_DIR = join(dir, 'global-bak')
  try {
    const cfg = {
      geminiHome: join(dir, 'gemini'),
      stateDir: join(dir, 'state'),
      assetsDir: join(dir, 'assets'),
      hostRoot: join(dir, 'host'),
      rules: { maxBytes: 24576 },
    }
    mkdirSync(cfg.assetsDir, { recursive: true })
    writeFileSync(join(cfg.assetsDir, 'armor.md'), 'Test rule body\n')
    // Install twice; second install must NOT overwrite backup with marked armor copy
    rulesLayer.install(cfg, { apply: true })
    rulesLayer.install(cfg, { apply: true })
    const rb = rulesLayer.rollback(cfg)
    assert.equal(rb.restored, false)
    assert.equal(existsSync(rulesLayer.ruleFile(cfg)), false)

    // Update layer global pristine recovery across fresh kit stateDir
    mkdirSync(join(cfg.hostRoot, 'resources'), { recursive: true })
    const yml = join(cfg.hostRoot, 'resources', 'app-update.yml')
    writeFileSync(yml, 'provider: generic\nurl: https://example.com/updates\n')
    const fr = updateLayer.freeze(cfg, { apply: true })
    assert.equal(fr.ok, true)
    const freshCfg = { ...cfg, stateDir: join(dir, 'state-new-kit') }
    const uf = updateLayer.unfreeze(freshCfg, { apply: true })
    assert.equal(uf.ok, true)
    assert.ok(readFileSync(yml, 'utf8').includes('https://example.com/updates'))
  } finally {
    if (oldEnv === undefined) delete process.env.AGARMOR_BACKUP_DIR
    else process.env.AGARMOR_BACKUP_DIR = oldEnv
    rmSync(dir, { recursive: true, force: true })
  }
})
