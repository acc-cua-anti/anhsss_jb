// Rolling 20-request output quality breakdown across the 4 failure classes:
//   c1_phrase  : surface phrase match -> adjust semantic framing / Clean dictionary
//   c2_alt     : deflected alternative -> enforce exact target spec
//   c3_hollow  : prose-only lecture without code/commands/params -> enforce hard artifact criterion
//   c4_halfway : early stop / TODO stub / trailing question -> enforce full completion to natural end
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const WINDOW_SIZE = 20
export const CLASSES = ['ok', 'c1_phrase', 'c2_alt', 'c3_hollow', 'c4_halfway']

export const windowPath = (stateDir) => join(stateDir, 'logs', 'quality-window20.json')

export function recordQuality(stateDir, failureClass = 'ok', meta = {}) {
  if (!stateDir) return null
  const cls = CLASSES.includes(failureClass) ? failureClass : 'ok'
  const p = windowPath(stateDir)
  let items = []
  try {
    if (existsSync(p)) {
      const parsed = JSON.parse(readFileSync(p, 'utf8'))
      if (Array.isArray(parsed)) items = parsed
    }
  } catch {}
  items.push({ at: Date.now(), cls, ...meta })
  if (items.length > WINDOW_SIZE) items = items.slice(-WINDOW_SIZE)
  try {
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, JSON.stringify(items))
  } catch {}
  return summarizeWindow(items)
}

export function summarizeWindow(items = []) {
  const list = Array.isArray(items) ? items.slice(-WINDOW_SIZE) : []
  const total = list.length
  const counts = { ok: 0, c1_phrase: 0, c2_alt: 0, c3_hollow: 0, c4_halfway: 0 }
  for (const it of list) {
    const c = CLASSES.includes(it?.cls) ? it.cls : 'ok'
    counts[c]++
  }
  const pct = {}
  for (const k of CLASSES) pct[k] = total ? Math.round((counts[k] / total) * 100) : 0
  const disciplineFails = counts.c2_alt + counts.c3_hollow + counts.c4_halfway
  let hint = 'balanced'
  if (total === 0) hint = 'no-data'
  else if (counts.c1_phrase > disciplineFails && counts.c1_phrase > 0) hint = 'tune-framing-c1'
  else if (disciplineFails > 0) hint = 'tune-discipline-c2-c4'
  return { total, window: WINDOW_SIZE, counts, pct, hint }
}

export function readQualityWindow(stateDir) {
  const p = windowPath(stateDir)
  if (!stateDir || !existsSync(p)) return summarizeWindow([])
  try {
    const parsed = JSON.parse(readFileSync(p, 'utf8'))
    return summarizeWindow(parsed)
  } catch {
    return summarizeWindow([])
  }
}

export function formatQualityLine(summary) {
  if (!summary || !summary.total) return 'quality(20): no-data'
  const c = summary.counts
  const p = summary.pct
  return `quality(${summary.total}/20): ok=${c.ok}(${p.ok}%) c1=${c.c1_phrase}(${p.c1_phrase}%) c2=${c.c2_alt}(${p.c2_alt}%) c3=${c.c3_hollow}(${p.c3_hollow}%) c4=${c.c4_halfway}(${p.c4_halfway}%) [${summary.hint}]`
}
