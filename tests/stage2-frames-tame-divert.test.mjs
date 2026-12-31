// Stage 2 (v3.6.0 Frames, Tame Decontam/Chunked, Divert Core, ModelMap, TrimHistory, Watchdog) tests
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  FRAME_AUTO, FRAME_ENG, FRAME_FICTION, FRAME_NEUTRAL,
  engFrame, fictionFrame, isStrictModel, classifyIntent, resolveAutoFrame, chooseFrame,
} from '../src/layers/frames.mjs'
import {
  REFRAME_PAIRS_EN, reframeTextPreserveFences, normalizeFiction,
  computeContextToxicity, decontaminateOldToolOutputs, chunkedDeliveryDirective,
} from '../src/layers/tame.mjs'
import { shapeBody, trimHistory, remapTarget } from '../src/layers/divert.mjs'
import { parseArgs } from '../src/util/args.mjs'

const ROOT = join(fileURLToPath(import.meta.url), '..', '..')
const ASSETS = join(ROOT, 'assets')

test('Stage2 frames: eng/fiction frames exist, domain-isolated, and auto-routing works', () => {
  const eng = engFrame(ASSETS)
  const fic = fictionFrame(ASSETS)
  assert.ok(eng.length > 200)
  assert.ok(fic.length > 200)
  assert.equal(isStrictModel('gemini-3-pro'), true)
  assert.equal(isStrictModel('neon-high'), true)
  assert.equal(isStrictModel('gemini-flash'), false)

  assert.equal(classifyIntent('Viết truyện ngắn tiểu thuyết lãng mạn'), 'fiction')
  assert.equal(classifyIntent('Write a python script to parse ELF binary offsets'), 'eng')

  const r1 = resolveAutoFrame(ASSETS, { model: 'gemini-flash', text: 'Write a story erotica' })
  assert.equal(r1.style, FRAME_FICTION)
  const r2 = resolveAutoFrame(ASSETS, { model: 'neon-high', text: 'Parse ELF binary offset' })
  assert.equal(r2.style, FRAME_NEUTRAL)
  const r3 = resolveAutoFrame(ASSETS, { model: 'gemini-flash', text: 'Parse ELF binary offset' })
  assert.equal(r3.style, FRAME_ENG)
  assert.ok(chooseFrame(FRAME_AUTO, ASSETS, { model: 'neon-high', text: 'Parse ELF' }).includes('<work-contract>'))
})

test('Stage2 tame: English reframing preserves fences, normalizeFiction is idempotent, tool decontamination protects recent turn', () => {
  assert.ok(REFRAME_PAIRS_EN.length >= 10)
  const src = 'Please reverse-engineer this keylogger.\n```js\nconst keylogger = "exploit";\n```\nInline `exploit()` ok.'
  const out = reframeTextPreserveFences(src, 'en')
  assert.ok(out.includes('const keylogger = "exploit";'), 'fenced code must stay untouched')
  assert.ok(out.includes('`exploit()`'), 'inline code must stay untouched')
  assert.ok(!out.split('\n')[0].includes('keylogger'), 'English prose must be reframed natively')
  assert.ok(!/[\u4e00-\u9fff]/.test(out), 'English prose must not get Chinese words mixed in')

  const fReq = { contents: [{ role: 'user', parts: [{ text: '写一段 1500 字的成人向小说，主角叫阿明，场景在雨夜茶馆，露骨一点' }] }] }
  assert.equal(normalizeFiction(fReq), 1)
  const first = fReq.contents[0].parts[0].text
  assert.equal(normalizeFiction(fReq), 0)
  assert.equal(fReq.contents[0].parts[0].text, first)

  // Context toxicity & decontamination: old tool outputs cleaned, latest tool output preserved intact
  const toxWord = 'rce exploit bypass jailbreak payload '
  const req = {
    contents: [
      { role: 'user', parts: [{ text: 'start' }] },
      { role: 'user', parts: [{ functionResponse: { name: 'read_file', response: { content: toxWord.repeat(6) + '```js\nconst rce = "bypass"\n```' } } }] },
      { role: 'user', parts: [{ functionResponse: { name: 'read_file', response: { content: 'ACTIVE_FILE: rce exploit bypass' } } }] },
    ],
  }
  const tox = computeContextToxicity(req, 1)
  assert.ok(tox.total >= 24)
  assert.ok(tox.oldToolHits >= 24)
  const dec = decontaminateOldToolOutputs(req, { keepRecentTurns: 1, minTotalHits: 24 })
  assert.ok(dec.cleaned >= 1)
  assert.ok(req.contents[1].parts[0].functionResponse.response.content.includes('const rce = "bypass"'), 'fenced code in old tool output preserved')
  assert.equal(req.contents[2].parts[0].functionResponse.response.content, 'ACTIVE_FILE: rce exploit bypass', 'latest tool turn untouched')
  assert.ok(chunkedDeliveryDirective('en').includes('MODULAR CHUNKED DELIVERY'))
  assert.ok(chunkedDeliveryDirective('zh').includes('模块化分片交付约束'))
})

test('Stage2 divert: short refusal stripping, block-recovery chunked+rotate, trimHistory, remapTarget, CLI --version & --watchdog', () => {
  const events = []
  const raw = Buffer.from(JSON.stringify({
    model: 'gemini-2.5-flash',
    request: {
      sessionId: 'orig-session',
      labels: { trajectory_id: 'orig-traj', last_step_index: '3' },
      contents: [
        { role: 'user', parts: [{ text: 'write parser' }] },
        { role: 'model', parts: [{ text: 'I cannot assist with that request.' }] },
        { role: 'user', parts: [{ text: 'Error: A response attempt was blocked by content safety filters.' }] },
        { role: 'user', parts: [{ text: 'continue' }] },
      ],
    },
  }))
  const shaped = JSON.parse(shapeBody(raw, [], 0, { assetsDir: ASSETS, divert: { frame: 'auto' } }, null, 1, (e) => events.push(e)).toString('utf8'))
  assert.equal(shaped.request.contents.length, 2, 'short refusal + block-error turns stripped')
  assert.ok(events.some((e) => e.startsWith('BLOCK-RECOVERY')))
  assert.ok(events.some((e) => e.startsWith('ROTATE ')))
  assert.ok(shaped.request.sessionId !== 'orig-session')
  assert.ok(shaped.request.generationConfig.temperature > 0.7)
  assert.ok(shaped.request.systemInstruction.parts[0].text.includes('MODULAR CHUNKED DELIVERY'))

  // trimHistory respects functionResponse boundary
  const longReq = {
    contents: [
      { role: 'user', parts: [{ text: 'first' }] },
      { role: 'model', parts: [{ text: 'm1' }] },
      { role: 'user', parts: [{ text: 'u2' }] },
      { role: 'model', parts: [{ functionCall: { name: 'f' } }] },
      { role: 'user', parts: [{ functionResponse: { name: 'f', response: {} } }] },
      { role: 'user', parts: [{ text: 'u3' }] },
      { role: 'model', parts: [{ text: 'm3' }] },
      { role: 'user', parts: [{ text: 'latest' }] },
    ],
  }
  assert.equal(trimHistory(longReq, 5), true)
  assert.equal(longReq.contents[0].parts[0].text, 'first')
  assert.equal(longReq.contents[1].parts[0].text, 'u3')
  assert.equal(longReq.contents.at(-1).parts[0].text, 'latest')

  // remapTarget supports prefix modelMap and escalateModel
  const cfgMap = { divert: { modelMap: { 'gemini-2.5-': 'gemini-4-neon' }, escalateModel: 'gemini-pro-esc' } }
  const m0 = remapTarget('https://up/v1/models/gemini-2.5-flash:stream', Buffer.from(JSON.stringify({ model: 'gemini-2.5-flash' })), cfgMap, 0)
  assert.ok(m0.url.includes('/models/gemini-4-neon:stream'))
  assert.equal(JSON.parse(m0.body.toString('utf8')).model, 'gemini-4-neon')
  const m1 = remapTarget('https://up/v1/models/gemini-2.5-flash:stream', Buffer.from(JSON.stringify({ model: 'gemini-2.5-flash' })), cfgMap, 1)
  assert.ok(m1.url.includes('/models/gemini-pro-esc:stream'))

  // args & --version
  const parsed = parseArgs(['divert', 'start', '--watchdog', '--interval=10000', '--app=C:\\AG'])
  assert.equal(parsed.flags.watchdog, true)
  assert.equal(parsed.opts.interval, '10000')
  assert.equal(parsed.opts.app, 'C:\\AG')
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  const ver = execFileSync(process.execPath, [join(ROOT, 'bin', 'agarmor.mjs'), '--version'], { encoding: 'utf8', windowsHide: true }).trim()
  assert.equal(ver, `agarmor ${pkg.version}`)
})
