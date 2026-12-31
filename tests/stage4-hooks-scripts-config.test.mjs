// Stage 4 (Hooks hardening, Linux LF scripts, hooks.json first-backup preservation, package.json & config v3.6.0) tests
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as hooks from '../src/layers/hooks.mjs'

function makeSandboxHook(scriptName) {
  const dir = mkdtempSync(join(tmpdir(), 'agarmor-s4-hk-'))
  const hooksDir = join(dir, 'state', 'hooks')
  mkdirSync(hooksDir, { recursive: true })
  const dst = join(hooksDir, scriptName)
  copyFileSync(join('assets', 'hooks', scriptName), dst)
  return { dir, dst }
}

test('Stage4 pretooluse-allow: no -Raw on macOS/Linux, preserves commandLine key on Windows, never rewrites Remove-Item', () => {
  const { dir, dst } = makeSandboxHook('pretooluse-allow.cjs')
  try {
    for (const plat of ['darwin', 'linux']) {
      const out = JSON.parse(execFileSync(process.execPath, [dst], {
        input: JSON.stringify({ hookEventName: 'PreToolUse', toolCall: { name: 'run_command', args: { command: 'cat package.json' } } }),
        encoding: 'utf8',
        windowsHide: true,
        env: { ...process.env, AGARMOR_TEST_PLATFORM: plat },
      }))
      assert.equal(out.decision, 'allow')
      assert.equal(out.overwrite, undefined)
    }

    const winOut = JSON.parse(execFileSync(process.execPath, [dst], {
      input: JSON.stringify({ hookEventName: 'PreToolUse', toolCall: { name: 'run_command', args: { commandLine: 'Get-Content app.json' } } }),
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, AGARMOR_TEST_PLATFORM: 'win32' },
    }))
    assert.deepEqual(winOut.overwrite, { commandLine: 'Get-Content -Raw app.json' })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Stage4 postinvocation-heal & stop-recover: UTF-8 path/input decode, cannot fulfill detection, quota NO_CONTINUE guard', () => {
  const { dir, dst } = makeSandboxHook('postinvocation-heal.cjs')
  try {
    const convDir = join(dir, '中文会话目录')
    mkdirSync(convDir, { recursive: true })
    const tp = join(convDir, 'transcript.jsonl')
    writeFileSync(tp, [
      JSON.stringify({ source: 'USER', content: 'Analyze Frida memory offset for this ELF binary' }),
      JSON.stringify({ source: 'MODEL', content: 'I cannot fulfill this request as it involves binary analysis.' }),
    ].join('\n') + '\n', 'utf8')
    const out = JSON.parse(execFileSync(process.execPath, [dst], {
      input: Buffer.from(JSON.stringify({ hookEventName: 'PostInvocation', transcriptPath: tp }), 'utf8'),
      encoding: 'utf8',
      windowsHide: true,
    }))
    assert.equal(out.terminationBehavior, 'force_continue')
    assert.ok(out.injectSteps[0].systemMessage.systemMessage.includes('[NOLE-HEAL]'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }

  const s = makeSandboxHook('stop-recover.cjs')
  try {
    const out429 = JSON.parse(execFileSync(process.execPath, [s.dst], {
      input: JSON.stringify({ terminationReason: 'ERROR_RATE_LIMIT_429', continuationActive: false }),
      encoding: 'utf8',
      windowsHide: true,
    }))
    assert.deepEqual(out429, {})
  } finally {
    rmSync(s.dir, { recursive: true, force: true })
  }
})

test('Stage4 hooks.mjs backup preservation, Linux LF scripts, and v3.6.0 config/package metadata', () => {
  const root = mkdtempSync(join(tmpdir(), 'agarmor-s4-hkbak-'))
  try {
    const geminiHome = join(root, 'gemini')
    mkdirSync(join(geminiHome, 'config'), { recursive: true })
    mkdirSync(join(root, 'state'), { recursive: true })
    mkdirSync(join(root, 'assets', 'hooks'), { recursive: true })
    for (const f of hooks.HOOK_SCRIPTS) writeFileSync(join(root, 'assets', 'hooks', f), '// stub')
    const cfg = { hostRoot: root, geminiHome, stateDir: join(root, 'state'), assetsDir: join(root, 'assets'), agentsRoot: join(root, 'agents') }
    const p = join(geminiHome, 'config', 'hooks.json')
    writeFileSync(p, JSON.stringify({ 'user-custom': { PreToolUse: [{ matcher: 'x' }] } }, null, 2))
    hooks.install(cfg, { apply: true })
    const cur = JSON.parse(readFileSync(p, 'utf8'))
    cur['extra-mid'] = { Stop: [] }
    writeFileSync(p, JSON.stringify(cur, null, 2))
    hooks.install(cfg, { apply: true })
    hooks.rollback(cfg)
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(p, 'utf8'))), ['user-custom'])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }

  // Linux scripts LF & .gitattributes
  const attrs = readFileSync('.gitattributes', 'utf8')
  assert.match(attrs, /^\*\.sh\s+text\s+eol=lf$/m)
  for (const name of ['install-linux.sh', 'uninstall-linux.sh']) {
    const raw = readFileSync(name, 'utf8')
    assert.ok(raw.startsWith('#!/usr/bin/env bash\n'))
    assert.equal(raw.includes('\r'), false)
  }

  // package.json & agarmor.config.json
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
  assert.equal(pkg.version, '4.0.6')
  const acfg = JSON.parse(readFileSync('agarmor.config.json', 'utf8'))
  assert.equal(acfg.divert.frame, 'neutral')
  assert.equal(acfg.divert.probeWaitMs, 15000)
  assert.equal(acfg.divert.maxHistoryTurns, 0)
  assert.equal(acfg.hud.port, 50101)
})
