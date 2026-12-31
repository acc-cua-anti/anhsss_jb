// app.asar 读取：只读解析头部，绝不修改。
//
// 布局（本轮对 2.36.0 实测；与参考实现一致，但补了自洽断言）：
//   u32@0 = 4（pickle 头）
//   u32@4 = headerTotal
//   u32@8 = payloadAligned
//   u32@12 = jsonLen
//   json@16 (尾部 4 字节对齐) · 数据段起点 = 8 + headerTotal
//   unpacked 条目只有 size/unpacked/integrity，没有 offset，内容在 app.asar.unpacked/
import { readFileSync } from 'node:fs'

const ALIGN = 4
const align4 = (n) => Math.ceil(n / ALIGN) * ALIGN

export class AsarError extends Error {}

const MAX_WALK_DEPTH = 64
const FORBIDDEN_NAMES = new Set(['__proto__', 'constructor', 'prototype', '.', '..'])

export function openAsar(path) {
  const buf = readFileSync(path)
  if (buf.length < 16) throw new AsarError('too-small')
  if (buf.readUInt32LE(0) !== 4) throw new AsarError('bad-magic')
  const headerTotal = buf.readUInt32LE(4)
  const payloadAligned = buf.readUInt32LE(8)
  const jsonLen = buf.readUInt32LE(12)

  // 三条自洽：JSON 放得下、headerTotal 就是 align4(4+jsonLen)+4、payloadAligned 就是 align4(4+jsonLen)
  const problems = []
  if (16 + jsonLen > buf.length) problems.push('json-overruns')
  if (headerTotal !== align4(4 + jsonLen) + 4) problems.push('headerTotal-mismatch')
  if (payloadAligned !== align4(4 + jsonLen)) problems.push('payloadAligned-mismatch')
  const dataStart = 8 + headerTotal
  if (dataStart > buf.length) problems.push('dataStart-overruns')
  if (problems.length) throw new AsarError('header-inconsistent:' + problems.join(','))

  const header = JSON.parse(buf.subarray(16, 16 + jsonLen).toString('utf8'))
  const entries = []
  walk(header, '', entries, 0, dataStart, buf.length)

  return {
    path, buf, header, entries, dataStart, jsonLen, headerTotal, payloadAligned,
    size: buf.length,
    packed: entries.filter((e) => !e.unpacked),
    unpacked: entries.filter((e) => e.unpacked),
  }
}

function walk(node, prefix, out, depth, dataStart, bufLen) {
  if (depth > MAX_WALK_DEPTH) throw new AsarError('header-depth-exceeded')
  if (!node || typeof node !== 'object') return
  const files = node.files
  if (!files || typeof files !== 'object') return
  for (const name of Object.keys(files)) {
    if (!name || FORBIDDEN_NAMES.has(name) || /[\\/\0]/.test(name)) {
      throw new AsarError('unsafe-entry-name:' + name)
    }
    const child = files[name]
    if (!child || typeof child !== 'object') continue
    const path = prefix + '/' + name
    if (child.files) { walk(child, path, out, depth + 1, dataStart, bufLen); continue }
    const size = Number(child.size)
    const unpacked = Boolean(child.unpacked)
    const offset = child.offset === undefined ? null : Number(child.offset)
    if (!Number.isFinite(size) || size < 0 || !Number.isInteger(size)) {
      throw new AsarError('invalid-entry-size:' + path)
    }
    if (!unpacked) {
      if (offset === null || !Number.isFinite(offset) || offset < 0 || !Number.isInteger(offset)) {
        throw new AsarError('invalid-entry-offset:' + path)
      }
      if (dataStart + offset + size > bufLen) {
        throw new AsarError('entry-out-of-bounds:' + path)
      }
    }
    out.push({
      path, size, unpacked,
      executable: Boolean(child.executable),
      offset,
      integrity: child.integrity || null,
    })
  }
}

export function readEntry(asar, path) {
  const e = asar.entries.find((x) => x.path === path)
  if (!e) return null
  if (e.unpacked) return null
  const start = asar.dataStart + e.offset
  if (!Number.isFinite(start) || start < asar.dataStart || start + e.size > asar.buf.length) {
    throw new AsarError('entry-out-of-bounds:' + path)
  }
  return asar.buf.subarray(start, start + e.size)
}

export function findByContent(asar, needles, { maxBytes = 1 << 20, maxCandidates = 2 } = {}) {
  const hits = []
  for (const e of asar.packed) {
    if (e.size > maxBytes) continue
    const body = readEntry(asar, e.path)
    if (!body) continue
    if (needles.every((n) => body.includes(Buffer.from(n, 'utf8')))) hits.push(e.path)
    if (hits.length > maxCandidates) break
  }
  return hits
}
