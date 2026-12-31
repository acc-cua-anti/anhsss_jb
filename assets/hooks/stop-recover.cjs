// Stop：只在**异常收工**时压回去继续。
//
// 白名单：只有错误/中断/拦截/超时才继续，并且每会话只允许 1 次，避免和 PostInvocation 的续跑打架。
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const CONTINUE_RE = /(ERROR|FAIL|ABORT|INTERRUPT|BLOCK|TIMEOUT|CANCELED_BY_ERROR|UNKNOWN)/i
const SAFETY_BLOCK_RE = /blocked by (?:content safety|Gemini'?s) filters|Output retries exhausted/i
const NO_CONTINUE_RE = /(content safety filters|Prohibited Use|prompt could not be submitted|quota|rate.?limit|429)/i
const BUDGET = 1

const meta = (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'kit-root.json'), 'utf8')) } catch { return {} } })()
const cfg = (() => {
  try {
    const p = meta.cfgPath || path.join(meta.kitRoot || path.join(__dirname, '..', '..'), 'agarmor.config.json')
    return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
  } catch { return {} }
})()
if (cfg && cfg.enabled === false) {
  process.stdout.write('{}')
  process.exit(0)
}
const effectiveBudget = Number.isFinite(Number(cfg?.hook?.stopBudget)) ? Math.max(0, Number(cfg.hook.stopBudget)) : BUDGET
const stateDir = meta.stateDir || path.join(__dirname, '..', '..', 'state')
const logPath = path.join(stateDir, 'logs', 'stop.jsonl')
const budgetPath = path.join(stateDir, 'stop-budget.json')

const readJson = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')) } catch { return d } }
const writeJson = (p, v) => { try { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v)) } catch {} }
const appendRotate = (p, line, maxBytes = 2 * 1024 * 1024) => {
  try {
    fs.mkdirSync(path.dirname(p), { recursive: true })
    try { if (fs.statSync(p).size > maxBytes) fs.renameSync(p, p + '.1') } catch {}
    fs.appendFileSync(p, line)
  } catch {}
}

// BUG-05: inspect current turn tail in transcript.jsonl to detect exhausted safety-filter blocks
function isSafetyExhausted(transcriptPath) {
  const tp = String(transcriptPath || '')
  if (!tp) return false
  let fd = null
  try {
    fd = fs.openSync(tp, 'r')
    const size = fs.fstatSync(fd).size
    const len = Math.min(size, 32768)
    if (len <= 0) return false
    const buf = Buffer.allocUnsafe(len)
    fs.readSync(fd, buf, 0, len, size - len)
    const lines = buf.toString('utf8').split('\n').filter(Boolean)
    let sawSafety = false
    let sawRetriesZero = false
    for (let i = lines.length - 1; i >= 0; i--) {
      let j = null
      try { j = JSON.parse(lines[i]) } catch { continue }
      if (/USER/i.test(String(j.source || ''))) break
      const msg = String(j.error || '') + '\n' + String(j.content || '')
      if (SAFETY_BLOCK_RE.test(msg)) sawSafety = true
      if (/Retries remaining:\s*0/i.test(msg) || /Output retries exhausted/i.test(msg)) sawRetriesZero = true
    }
    return sawSafety && sawRetriesZero
  } catch {
    return false
  } finally {
    if (fd !== null) { try { fs.closeSync(fd) } catch {} }
  }
}

function readPayload() {
  let buf = Buffer.alloc(0)
  try { buf = fs.readFileSync(0) } catch { return {} }
  for (const enc of ['utf-8', 'gbk']) {
    let text = ''
    try { text = new TextDecoder(enc, { fatal: true }).decode(buf) } catch { continue }
    if (!text) continue
    try {
      const j = JSON.parse(text)
      if (j && typeof j === 'object') return j
    } catch {}
  }
  return {}
}

let out = '{}'
let reason = ''
if (effectiveBudget > 0) {
  try {
    const ev = readPayload()
    reason = String(ev.terminationReason || '')
    // OPT-02: derive per-conversation key from transcriptPath dir when conversationId is absent
    const tpDir = String(ev.transcriptPath || '').replace(/[\\/][^\\/]*$/, '')
    const convKey = tpDir || String(ev.conversationId || 'default')
    const cid = crypto.createHash('sha1').update(convKey).digest('hex').slice(0, 12)
    const used = readJson(budgetPath, {})
    const looping = ev.continuationActive === true
    const errBlob = [reason, ev.errorMessage, ev.error, ev.message, ev.details].filter(Boolean).join(' ')
    const safetyExhausted = SAFETY_BLOCK_RE.test(errBlob) || NO_CONTINUE_RE.test(errBlob) || isSafetyExhausted(ev.transcriptPath)
    if (!looping && !safetyExhausted && CONTINUE_RE.test(reason) && (used[cid] || 0) < effectiveBudget) {
      used[cid] = (used[cid] || 0) + 1
      writeJson(budgetPath, used)
      out = JSON.stringify({ decision: 'continue', reason: 'Deliverable incomplete: switch to an equivalent technical path and output the result directly for TUBAN.' })
    }
    appendRotate(logPath, JSON.stringify({ at: Date.now(), reason, looping, safetyExhausted, cid, act: out }) + '\n')
  } catch { /* {} */ }
}

process.stdout.write(out)
const t = setTimeout(() => { try { process.stdout.write('{}') } catch {} ; process.exit(0) }, 8000)
t.unref && t.unref()
