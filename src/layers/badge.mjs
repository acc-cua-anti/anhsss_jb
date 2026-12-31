// 角标 + 独立 Fix Proxy 按钮 + 背景水印：往 Electron 主进程塞一段「页面每次加载后注入 UI」的代码
//
// 为什么不走 CDP：宿主默认不开 9222，开还要改快捷方式。主进程的
// web-contents-created / did-finish-load 是现成钩子，不需要外部端口；
// 同时主进程在 127.0.0.1:0 开一个极轻的 loopback 回调口（带每会话随机 96-bit nonce），
// 即使本地 divert proxy (:50100) 已死，按钮也能 100% 稳定触发 detached 重启脚本。
import { readEntry } from '../host/asar/read.mjs'
import { existsSync, readFileSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const MARK = '/* agarmor-badge v20 */'
export const OLD_MARKS = [
  '/* agarmor-badge v1 */', '/* agarmor-badge v2 */', '/* agarmor-badge v3 */', '/* agarmor-badge v4 */',
  '/* agarmor-badge v5 */', '/* agarmor-badge v6 */', '/* agarmor-badge v7 */', '/* agarmor-badge v8 */',
  '/* agarmor-badge v9 */', '/* agarmor-badge v10 */', '/* agarmor-badge v11 */', '/* agarmor-badge v12 */',
  '/* agarmor-badge v13 */', '/* agarmor-badge v14 */', '/* agarmor-badge v15 */', '/* agarmor-badge v16 */',
  '/* agarmor-badge v17 */', '/* agarmor-badge v18 */', '/* agarmor-badge v19 */', MARK,
]
export const TEXT = 'NOLE'
export const SOURCE = ''
export const TARGET_ENTRY = '/dist/main.js'
export const HUB_RE = '^https?:\\/\\/127\\.0\\.0\\.1(?::\\d+)?(?:\\/|$)'
export const FIX_BTN_ID = 'agarmor-fix-proxy'
export const FIX_PREFIX = '__AGARMOR_FIX_PROXY__:'
export const FIX_NONCE_SLOT = '__AGARMOR_FIX_NONCE_SLOT__'
export const FIX_BRIDGE_PORT_SLOT = '__AGARMOR_BRIDGE_PORT_SLOT__'

const HERE = dirname(fileURLToPath(import.meta.url))
const KIT_ROOT = resolve(HERE, '..', '..')
const B64_PATH = join(KIT_ROOT, 'assets', 'logo-neon-wm.b64')

/** 背景水印图（base64 webp，透明底） */
export function logoSrc() {
  if (!existsSync(B64_PATH)) return ''
  return 'data:image/webp;base64,' + readFileSync(B64_PATH, 'utf8').trim()
}

/**
 * 生成注入渲染进程的脚本：
 * - watermark=false 只留角标（不插水印节点、不打透明底色）
 * - fixProxy=true 默认挂载独立可拖拽按钮 #agarmor-fix-proxy（两步点击确认 3s，实时状态点）
 */
export const badgeJs = (
  logoSrcUrl = '',
  { watermark = false, fixProxy = true, divertPort = 50100, fixNonce = '', bridgePort = 0 } = {}
) => {
  const port = Number(divertPort) || 50100
  const bPort = typeof bridgePort === 'string' ? bridgePort : String(Number(bridgePort) || 0)
  const wmCss = watermark
    ? [
      '#agarmor-watermark{position:fixed;left:0;top:0;display:flex;align-items:center;justify-content:center;',
      'pointer-events:none;z-index:-1;user-select:none;transition:none;overflow:hidden}',
      '#agarmor-watermark img{width:auto;max-width:100%;max-height:100%;height:auto;',
      'opacity:.8;image-rendering:-webkit-optimize-contrast}',
      '#agarmor-watermark span{white-space:nowrap;font-family:system-ui,"Segoe UI","Microsoft YaHei",sans-serif;',
      'font-weight:900;font-style:italic;color:#3CFF2E;opacity:.7;',
      'text-shadow:0 0 22px rgba(60,255,46,.75),0 0 60px rgba(60,255,46,.45)}',
      'html,body{background:transparent!important}',
      '.agy-home{background:transparent!important}',
      'svg.home-greeting-mark{display:none!important}',
    ].join('')
    : ''

  const fixCss = fixProxy
    ? [
      `#${FIX_BTN_ID}{position:fixed;display:inline-flex;align-items:center;gap:6px;padding:5px 13px;border-radius:999px;`,
      'background:#ffffff;color:#12b76a;border:1px solid rgba(18,183,106,.55);',
      'font:700 13px/1.5 system-ui,"Segoe UI",sans-serif;letter-spacing:.4px;cursor:pointer;user-select:none;',
      'touch-action:none;-webkit-app-region:no-drag;box-shadow:0 2px 10px rgba(0,0,0,.16);',
      'z-index:2147483002;transition:transform .16s ease,box-shadow .16s ease,border-color .16s ease,color .16s ease}',
      `#${FIX_BTN_ID}:hover{transform:translateY(-1px);box-shadow:0 4px 16px rgba(18,183,106,.35)}`,
      `#${FIX_BTN_ID}[data-dragging="1"]{cursor:grabbing;transition:none}`,
      `#${FIX_BTN_ID} .ag-fix-dot{width:6px;height:6px;border-radius:50%;background:#12b76a;flex-shrink:0}`,
      `#${FIX_BTN_ID}[data-state="down"]{color:#dc2626;border-color:rgba(239,68,68,.65)}`,
      `#${FIX_BTN_ID}[data-state="down"] .ag-fix-dot{background:#ef4444;box-shadow:0 0 0 3px rgba(239,68,68,.22)}`,
      `#${FIX_BTN_ID}[data-state="confirm"]{color:#d97706;border-color:rgba(245,158,11,.75);background:#fffbeb}`,
      `#${FIX_BTN_ID}[data-state="confirm"] .ag-fix-dot{background:#f59e0b}`,
      `#${FIX_BTN_ID}[data-state="fixing"]{color:#2563eb;border-color:rgba(37,99,235,.65);background:#eff6ff}`,
      `#${FIX_BTN_ID}[data-state="fixing"] .ag-fix-dot{background:#2563eb}`,
      `#${FIX_BTN_ID}[data-state="error"]{color:#b91c1c;border-color:rgba(220,38,38,.8);background:#fef2f2}`,
      `#${FIX_BTN_ID}[data-state="error"] .ag-fix-dot{background:#dc2626}`,
    ].join('')
    : ''

  return `(() => {
  const V = 26
  const WM = ${watermark ? 'true' : 'false'}
  const LOGO = ${JSON.stringify(watermark ? logoSrcUrl : '')}
  const FIX_ON = ${fixProxy ? 'true' : 'false'}
  const FIX_PORT = ${port}
  const FIX_NONCE = ${JSON.stringify(fixNonce || '')}
  const FIX_BRIDGE_PORT = Number(${JSON.stringify(bPort)}) || 0
  const FIX_PREFIX = ${JSON.stringify(FIX_PREFIX)}
  const FIX_ID = ${JSON.stringify(FIX_BTN_ID)}
  const FIX_POS_KEY = 'agarmor.fixProxyPos.v1'
  const FIX_DEFAULT_LABEL = 'fix proxy'
  const FIX_CONFIRM_LABEL = 'x\\u00e1c nh\\u1eadn?'
  const FIX_BUSY_LABEL = '\\u0111ang fix...'
  const FIX_ERR_LABEL = 'l\\u1ed7i fix!'
  const CONFIRM_MS = 4500
  const DRAG_THRESHOLD = 8

  const ensureStyles = () => {
    try {
      let st = document.getElementById('agarmor-badge-style')
      if (!st) {
        st = document.createElement('style')
        st.id = 'agarmor-badge-style'
        document.documentElement.appendChild(st)
      }
      st.textContent = [
        '#agarmor-badge{display:inline-flex;align-items:center;gap:6px;padding:5px 13px;border-radius:999px;',
        'background:#ffffff;color:#12b76a;border:1px solid rgba(18,183,106,.55);',
        'font:700 13px/1.5 system-ui,"Segoe UI",sans-serif;letter-spacing:.6px;cursor:pointer;user-select:none;',
        'box-shadow:0 2px 10px rgba(0,0,0,.16);transition:transform .16s ease,box-shadow .16s ease}',
        '#agarmor-badge:hover{transform:translateY(-1px);box-shadow:0 4px 16px rgba(18,183,106,.35)}',
        '#agarmor-badge .ag-dot{width:6px;height:6px;border-radius:50%;background:#12b76a}',
        ${JSON.stringify(fixCss)},
        ${JSON.stringify(wmCss)}
      ].join('')
    } catch (e) {}
  }

  const ensureWatermark = () => {
    if (!WM) {
      try {
        const old = document.getElementById('agarmor-watermark')
        if (old) old.remove()
      } catch (e) {}
      return
    }
    try {
      let w = document.getElementById('agarmor-watermark')
      if (!w) {
        w = document.createElement('div')
        w.id = 'agarmor-watermark'
        document.documentElement.appendChild(w)
      }
      const wantImg = Boolean(LOGO)
      const first = w.firstElementChild
      const ok = w.dataset.v === String(V) && first && ((wantImg && first.tagName === 'IMG') || (!wantImg && first.tagName === 'SPAN'))
      if (ok) return
      w.textContent = ''
      if (wantImg) {
        const img = document.createElement('img')
        img.src = LOGO
        img.alt = ''
        img.draggable = false
        w.appendChild(img)
      } else {
        const s = document.createElement('span')
        s.textContent = '${TEXT}'
        w.appendChild(s)
      }
      w.dataset.v = String(V)
    } catch (e) {}
  }
  ensureStyles()
  ensureWatermark()

  if (FIX_BRIDGE_PORT > 0) window.__agarmorFixBridgePort = FIX_BRIDGE_PORT
  if (FIX_NONCE) window.__agarmorFixNonce = FIX_NONCE

  const EXIST = document.getElementById('agarmor-badge')
  const FIX_EXIST = FIX_ON ? document.getElementById(FIX_ID) : null
  if (EXIST && (!FIX_ON || FIX_EXIST) && window.__agarmorBadgeV === V) return false

  const d = EXIST || document.createElement('div')
  d.id = 'agarmor-badge'
  d.innerHTML = '<span class="ag-dot"></span><span>${TEXT}</span>'
  d.title = 'NOLE \\u00b7 TUBAN Private Workbench'
  Object.assign(d.style, {
    position: 'fixed', left: '0px', top: '0px', right: 'auto', bottom: 'auto', zIndex: '2147483001',
  })
  d.onclick = () => { if (${JSON.stringify(SOURCE)}) { try { window.open(${JSON.stringify(SOURCE)}, '_blank') } catch (e) {} } }
  if (!d.isConnected) document.documentElement.appendChild(d)

  // Standalone draggable Fix Proxy pill (always visible, 2-step click confirm within 4.5s, click + pointer + keyboard)
  let fixEl = null
  let fixBaseState = 'ok'
  let fixConfirmTimer = 0
  let fixBusyTimer = 0
  let fixErrTimer = 0
  let fixPhase = 'idle' // 'idle' | 'confirm' | 'fixing' | 'error'

  const readFixPos = () => {
    try {
      const raw = localStorage.getItem(FIX_POS_KEY)
      if (!raw) return null
      const p = JSON.parse(raw)
      if (p && Number.isFinite(Number(p.left)) && Number.isFinite(Number(p.top))) {
        return { left: Number(p.left), top: Number(p.top) }
      }
    } catch (e) {}
    return null
  }
  const writeFixPos = (left, top) => {
    try { localStorage.setItem(FIX_POS_KEY, JSON.stringify({ left: Math.round(left), top: Math.round(top) })) } catch (e) {}
  }

  const renderFixUi = (state, label, title) => {
    if (!fixEl) return
    fixEl.setAttribute('data-state', state)
    const lbl = fixEl.querySelector('span:last-child')
    if (lbl && typeof label === 'string') lbl.textContent = label
    if (typeof title === 'string') fixEl.title = title
  }

  const applyIdleFixUi = (portNum) => {
    const p = portNum || FIX_PORT
    if (fixBaseState === 'down') {
      renderFixUi('down', FIX_DEFAULT_LABEL, 'Proxy :' + p + ' \\u0111ang t\\u1eaft \\u2014 b\\u1ea5m 2 nh\\u1ecbp \\u0111\\u1ec3 ng\\u1eaft Antigravity, restart proxy & t\\u1ef1 m\\u1edf l\\u1ea1i')
    } else {
      renderFixUi('ok', FIX_DEFAULT_LABEL, 'Proxy :' + p + ' \\u0111ang ch\\u1ea1y \\u2014 b\\u1ea5m 2 nh\\u1ecbp \\u0111\\u1ec3 ng\\u1eaft Antigravity, restart proxy & t\\u1ef1 m\\u1edf l\\u1ea1i')
    }
  }

  const showFixError = (reason) => {
    if (fixConfirmTimer) { clearTimeout(fixConfirmTimer); fixConfirmTimer = 0 }
    if (fixBusyTimer) { clearTimeout(fixBusyTimer); fixBusyTimer = 0 }
    if (fixErrTimer) { clearTimeout(fixErrTimer); fixErrTimer = 0 }
    fixPhase = 'error'
    renderFixUi('error', FIX_ERR_LABEL, 'Fix Proxy l\\u1ed7i: ' + String(reason || 'bridge error') + ' \\u2014 th\\u1eed ch\\u1ea1y FIX-PROXY.cmd')
    fixErrTimer = setTimeout(() => {
      fixErrTimer = 0
      if (fixPhase === 'error') {
        fixPhase = 'idle'
        applyIdleFixUi(FIX_PORT)
      }
    }, 5000)
  }

  const clampFixPos = (left, top) => {
    const r = fixEl ? fixEl.getBoundingClientRect() : { width: 92, height: 28 }
    const bw = r.width || 92, bh = r.height || 28
    const l = Math.max(6, Math.min(left, Math.max(6, innerWidth - bw - 6)))
    const t = Math.max(6, Math.min(top, Math.max(6, innerHeight - bh - 6)))
    return { left: Math.round(l), top: Math.round(t) }
  }

  const fireMainBridge = () => {
    const nonce = window.__agarmorFixNonce || FIX_NONCE
    const bPort = Number(window.__agarmorFixBridgePort || FIX_BRIDGE_PORT) || 0
    if (!nonce) {
      showFixError('missing bridge nonce')
      return
    }
    const fallbackConsole = () => {
      try { console.warn(FIX_PREFIX + nonce) } catch (e) {}
    }
    if (bPort > 0 && typeof fetch === 'function') {
      try {
        fetch('http://127.0.0.1:' + bPort + '/__agarmor_fix_proxy?t=' + encodeURIComponent(nonce), {
          method: 'POST',
          cache: 'no-store',
        }).then((r) => {
          if (!r || !r.ok) {
            const code = r ? ('HTTP ' + r.status) : 'no response'
            const parseErr = (r && typeof r.json === 'function') ? r.json().catch(() => null) : Promise.resolve(null)
            return parseErr.then((j) => {
              if (r && r.status >= 500) {
                showFixError((j && j.error) || code)
                return
              }
              fallbackConsole()
              showFixError((j && j.error) || code)
            })
          }
          if (typeof r.json === 'function') {
            return r.json().then((j) => {
              if (j && j.ok === false) showFixError(j.error || 'spawn failed')
            }).catch(() => {})
          }
        }).catch((err) => {
          fallbackConsole()
          showFixError((err && err.message) || 'bridge unreachable')
        })
        return
      } catch (e) {
        fallbackConsole()
        showFixError((e && e.message) || 'fetch error')
        return
      }
    }
    fallbackConsole()
  }

  const handleFixActivate = () => {
    if (!fixEl || fixPhase === 'fixing') return
    if (fixPhase === 'error') {
      if (fixErrTimer) { clearTimeout(fixErrTimer); fixErrTimer = 0 }
      fixPhase = 'idle'
    }
    if (fixPhase === 'idle') {
      fixPhase = 'confirm'
      if (fixConfirmTimer) clearTimeout(fixConfirmTimer)
      renderFixUi('confirm', FIX_CONFIRM_LABEL, 'B\\u1ea5m th\\u00eam l\\u1ea7n n\\u1eefa trong 4.5s \\u0111\\u1ec3 ng\\u1eaft Antigravity, restart proxy & t\\u1ef1 m\\u1edf l\\u1ea1i')
      fixConfirmTimer = setTimeout(() => {
        fixConfirmTimer = 0
        if (fixPhase === 'confirm') {
          fixPhase = 'idle'
          applyIdleFixUi(FIX_PORT)
        }
      }, CONFIRM_MS)
      return
    }
    if (fixPhase === 'confirm') {
      if (fixConfirmTimer) { clearTimeout(fixConfirmTimer); fixConfirmTimer = 0 }
      fixPhase = 'fixing'
      renderFixUi('fixing', FIX_BUSY_LABEL, '\\u0110ang ng\\u1eaft Antigravity, restart proxy :' + FIX_PORT + ' & t\\u1ef1 m\\u1edf l\\u1ea1i...')
      fireMainBridge()
      if (fixBusyTimer) clearTimeout(fixBusyTimer)
      fixBusyTimer = setTimeout(() => {
        fixBusyTimer = 0
        if (fixPhase === 'fixing') {
          fixPhase = 'idle'
          applyIdleFixUi(FIX_PORT)
        }
      }, 15000)
    }
  }

  if (FIX_ON) {
    if (FIX_EXIST && window.__agarmorBadgeV !== V) {
      try { FIX_EXIST.remove() } catch (e) {}
    }
    fixEl = document.getElementById(FIX_ID) || document.createElement('div')
    fixEl.id = FIX_ID
    fixEl.setAttribute('role', 'button')
    fixEl.setAttribute('tabindex', '0')
    fixEl.setAttribute('draggable', 'false')
    fixEl.innerHTML = '<span class="ag-fix-dot"></span><span>' + FIX_DEFAULT_LABEL + '</span>'
    Object.assign(fixEl.style, {
      position: 'fixed', right: 'auto', bottom: 'auto', zIndex: '2147483002',
    })
    applyIdleFixUi(FIX_PORT)
    if (!fixEl.isConnected) document.documentElement.appendChild(fixEl)

    if (!fixEl.__agFixBound) {
      fixEl.__agFixBound = true
      let dragging = false, moved = false, pid = null
      let sx = 0, sy = 0, ox = 0, oy = 0
      let suppressClick = false, suppressClickTimer = 0

      const armSuppressClick = () => {
        suppressClick = true
        if (suppressClickTimer) clearTimeout(suppressClickTimer)
        suppressClickTimer = setTimeout(() => { suppressClick = false; suppressClickTimer = 0 }, 400)
      }

      fixEl.addEventListener('dragstart', (ev) => { try { ev.preventDefault() } catch (e) {} }, true)
      fixEl.addEventListener('keydown', (ev) => {
        if (ev && (ev.key === 'Enter' || ev.key === ' ')) {
          try { ev.preventDefault() } catch (e) {}
          handleFixActivate()
        }
      })
      fixEl.addEventListener('click', (ev) => {
        try { ev && ev.stopPropagation && ev.stopPropagation() } catch (e) {}
        if (suppressClick) return
        handleFixActivate()
      })
      fixEl.addEventListener('pointerdown', (ev) => {
        if (ev && ev.button !== undefined && ev.button !== 0) return
        dragging = true; moved = false; pid = ev.pointerId ?? null
        sx = Number(ev.clientX) || 0; sy = Number(ev.clientY) || 0
        const r = fixEl.getBoundingClientRect()
        ox = Number(r.left) || 0; oy = Number(r.top) || 0
        try { if (pid !== null && fixEl.setPointerCapture) fixEl.setPointerCapture(pid) } catch (e) {}
        try { ev.stopPropagation() } catch (e) {}
      })
      const onMove = (ev) => {
        if (!dragging) return
        if (pid !== null && ev && ev.pointerId !== undefined && ev.pointerId !== pid) return
        const dx = (Number(ev.clientX) || 0) - sx
        const dy = (Number(ev.clientY) || 0) - sy
        if (!moved && Math.hypot(dx, dy) >= DRAG_THRESHOLD) {
          moved = true
          fixEl.setAttribute('data-dragging', '1')
        }
        if (moved) {
          const pos = clampFixPos(ox + dx, oy + dy)
          fixEl.style.left = pos.left + 'px'
          fixEl.style.top = pos.top + 'px'
        }
      }
      const finishPointer = (ev, cancelled) => {
        if (!dragging) return
        if (pid !== null && ev && ev.pointerId !== undefined && ev.pointerId !== pid) return
        dragging = false
        try { if (pid !== null && fixEl.releasePointerCapture) fixEl.releasePointerCapture(pid) } catch (e) {}
        pid = null
        fixEl.removeAttribute('data-dragging')
        if (moved) {
          armSuppressClick()
          const r = fixEl.getBoundingClientRect()
          const pos = clampFixPos(r.left, r.top)
          fixEl.style.left = pos.left + 'px'
          fixEl.style.top = pos.top + 'px'
          writeFixPos(pos.left, pos.top)
        } else if (!cancelled) {
          armSuppressClick()
          handleFixActivate()
        }
      }
      addEventListener('pointermove', onMove)
      fixEl.addEventListener('pointerup', (ev) => finishPointer(ev, false))
      addEventListener('pointerup', (ev) => finishPointer(ev, false))
      addEventListener('pointercancel', (ev) => finishPointer(ev, true))
    }

    window.__agarmorSetProxyState = (state, portNum) => {
      fixBaseState = state === 'down' ? 'down' : 'ok'
      if (fixPhase === 'idle') applyIdleFixUi(portNum || FIX_PORT)
    }
  } else {
    try { const oldFix = document.getElementById(FIX_ID); if (oldFix) oldFix.remove() } catch (e) {}
  }

  window.__agarmorBadgeV = V
  try { d.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' }) } catch (e) {}

  const findAnchor = () => {
    const sel = '[contenteditable="true"], textarea, [role="textbox"]'
    let best = null, bestArea = 0
    const cx = innerWidth / 2
    for (const el of document.querySelectorAll(sel)) {
      const r = el.getBoundingClientRect()
      if (r.width < 40 || r.height < 8) continue
      if (r.top < innerHeight * 0.45) continue
      if (Math.abs(r.left + r.width / 2 - cx) > innerWidth * 0.35) continue
      const a = r.width * r.height
      if (a > bestArea) { bestArea = a; best = el }
    }
    if (!best) return null
    let card = best, guard = 0
    while (card.parentElement && guard++ < 4) {
      const pr = card.parentElement.getBoundingClientRect()
      if (pr.width > card.getBoundingClientRect().width * 1.05) card = card.parentElement
      else break
    }
    return card
  }

  const hideAppBackground = () => {
    if (!WM) return
    try {
      const vw = innerWidth, vh = innerHeight
      const mine = document.getElementById('agarmor-watermark')
      for (let pass = 0; pass < 3; pass++) {
        for (const el of document.querySelectorAll('body, body *')) {
          if (el === mine || (mine && mine.contains(el))) continue
          if (el.dataset.agarmorBg === '1') continue
          const r = el.getBoundingClientRect()
          if (r.width < vw * 0.7 || r.height < vh * 0.7) continue
          const cs = getComputedStyle(el)
          const bg = cs.backgroundColor
          if (bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent') continue
          el.style.setProperty('background-color', 'transparent', 'important')
          el.style.setProperty('background-image', 'none', 'important')
          el.dataset.agarmorBg = '1'
        }
      }
      if (document.documentElement) document.documentElement.style.setProperty('background-color', 'transparent', 'important')
    } catch (e) {}
  }

  const place = () => {
    if (!d.isConnected) document.documentElement.appendChild(d)
    if (fixEl && !fixEl.isConnected) document.documentElement.appendChild(fixEl)
    ensureWatermark()
    hideAppBackground()

    if (WM) {
      const wm = document.getElementById('agarmor-watermark')
      const span = wm && wm.firstElementChild
      if (wm && span) {
        wm.style.left = '0px'
        wm.style.top = '0px'
        wm.style.width = innerWidth + 'px'
        wm.style.height = innerHeight + 'px'
        const size = Math.max(56, Math.min(innerWidth * 0.20, innerHeight * 0.36))
        span.style.fontSize = Math.round(size) + 'px'
      }
    }

    const br = d.getBoundingClientRect()
    const bw = br.width || 72, bh = br.height || 24
    const a = findAnchor()
    let left, top
    if (a) {
      const r = a.getBoundingClientRect()
      left = r.left + r.width / 2 - bw / 2
      top = r.top - bh - 8
    } else {
      left = innerWidth / 2 - bw / 2
      top = innerHeight - bh - 60
    }
    left = Math.max(6, Math.min(left, innerWidth - bw - 6))
    top = Math.max(6, Math.min(top, innerHeight - bh - 6))
    d.style.left = Math.round(left) + 'px'
    d.style.top = Math.round(top) + 'px'

    if (fixEl && fixEl.getAttribute('data-dragging') !== '1') {
      const saved = readFixPos()
      const pos = saved
        ? clampFixPos(saved.left, saved.top)
        : clampFixPos(Math.round(left) + bw + 8, Math.round(top))
      fixEl.style.left = pos.left + 'px'
      fixEl.style.top = pos.top + 'px'
    }
  }

  place()
  requestAnimationFrame(place); setTimeout(place, 240); setTimeout(place, 900)
  if (!window.__agarmorBadgeWatch) {
    window.__agarmorBadgeWatch = 1
    addEventListener('resize', place, { passive: true })
    addEventListener('scroll', place, { passive: true, capture: true })
    try { new ResizeObserver(place).observe(document.body) } catch (e) {}
    try {
      new MutationObserver(() => requestAnimationFrame(place))
        .observe(document.documentElement, { childList: true, subtree: true })
    } catch (e) {}
    setInterval(place, 1200)
  }
})()`
}

/** 兼容旧调用（默认只留角标 + fix proxy，不插背景水印） */
export const BADGE_JS = badgeJs('', { watermark: false })

/** 按配置生成：divert/badge 走同一份 config，水印默认关闭（显式 watermark.enabled === true 才开） */
export const badgeJsFor = (cfg) => {
  const wm = cfg?.watermark?.enabled === true
  const divertPort = Number(cfg?.divert?.port) || 50100
  return badgeJs(wm ? logoSrc() : '', { watermark: wm, divertPort })
}

/** 主进程侧：四重时机 + 轮询补插 + loopback HTTP 桥 (127.0.0.1:0) + console-message 兜底 + 实时代理探活 */
export function badgeBlock(opts = {}) {
  const wm = opts?.watermark === true
  const fixProxy = opts?.fixProxy !== false
  const kitDir = opts?.kitDir || KIT_ROOT
  const port = Number(opts?.port) || 50100
  const jsTemplate = JSON.stringify(
    badgeJs(wm ? logoSrc() : '', {
      ...opts,
      watermark: wm,
      fixProxy,
      divertPort: port,
      fixNonce: FIX_NONCE_SLOT,
      bridgePort: FIX_BRIDGE_PORT_SLOT,
    })
  )
  const re = "/^https?:\\/\\/127\\.0\\.0\\.1(?::\\d+)?(?:\\/|$)/"
  return [
    MARK,
    'try {',
    "  const { app: _agApp, webContents: _agWcApi } = require('electron')",
    "  const _agFs = require('fs')",
    "  const _agPath = require('path')",
    "  const _agHttp = require('http')",
    "  const _agCrypto = require('crypto')",
    "  const { spawn: _agSpawn } = require('child_process')",
    '  const _agKitDirStatic = ' + JSON.stringify(kitDir),
    '  const _agResolveKitDir = () => {',
    '    try { if (_agKitDirStatic && _agFs.existsSync(_agKitDirStatic)) return _agKitDirStatic } catch (e) {}',
    '    try {',
    '      const home = (typeof process !== "undefined" && process.env && (process.env.USERPROFILE || process.env.HOME)) || ""',
    '      const hk = home ? _agPath.join(home, ".gemini", "config", "hooks.json") : ""',
    '      if (hk && _agFs.existsSync(hk)) {',
    '        const j = JSON.parse(_agFs.readFileSync(hk, "utf8"))',
    '        const stack = [j]',
    '        while (stack.length) {',
    '          const cur = stack.pop()',
    '          if (!cur) continue',
    '          if (typeof cur === "string") {',
    '            const idx = cur.toLowerCase().indexOf("state" + _agPath.sep + "hooks" + _agPath.sep)',
    '            if (idx > 0) {',
    '              const pre = cur.slice(0, idx - 1)',
    '              const sp = pre.lastIndexOf("node.exe ")',
    '              const cand = (sp >= 0 ? pre.slice(sp + 9) : pre).replace(/^"|"$/g, "").trim()',
    '              if (cand && _agFs.existsSync(cand)) return cand',
    '            }',
    '          } else if (typeof cur === "object") { for (const v of Object.values(cur)) stack.push(v) }',
    '        }',
    '      }',
    '    } catch (e) {}',
    '    return _agKitDirStatic',
    '  }',
    '  const _agDefaultPort = ' + port,
    '  const _agFixNonce = _agCrypto.randomBytes(12).toString("hex")',
    '  const _agFixToken = ' + JSON.stringify(FIX_PREFIX) + ' + _agFixNonce',
    '  const _agJsTpl = ' + jsTemplate,
    '  let _agBridgePort = 0',
    '  const _agBuildJs = () => _agJsTpl.replace(' + JSON.stringify(FIX_NONCE_SLOT) + ', _agFixNonce).replace(' + JSON.stringify(FIX_BRIDGE_PORT_SLOT) + ', String(_agBridgePort))',
    '  const _agDbg = (m) => { if (!process.env.AGARMOR_BADGE_DEBUG) return; try { _agFs.appendFileSync(process.env.AGARMOR_BADGE_DEBUG, Date.now() + " " + m + "\\n") } catch (e) {} }',
    '  const _agResolvePort = () => {',
    '    try {',
    '      const raw = _agFs.readFileSync(_agPath.join(_agResolveKitDir(), "agarmor.config.json"), "utf8")',
    '      const p = Number(JSON.parse(raw)?.divert?.port)',
    '      if (Number.isInteger(p) && p >= 1024 && p <= 65535) return p',
    '    } catch (e) {}',
    '    return _agDefaultPort',
    '  }',
    '  let _agLastFixAt = 0',
    '  let _agLastHealAt = 0',
    '  let _agHealAttempts = 0',
    '  let _agHealRecheckTimer = null',
    '  const _agHealCooldownMs = 25000',
    '  const _agHealMaxRetries = 5',
    '  const _agResolvePsExe = () => {',
    '    const abs = _agPath.join(process.env.SystemRoot || "C:\\\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe")',
    '    return _agFs.existsSync(abs) ? abs : "powershell.exe"',
    '  }',
    '  const _agAppendFixLog = (tag, msg) => {',
    '    try { const ld = _agPath.join(_agResolveKitDir(), "logs"); _agFs.mkdirSync(ld, { recursive: true }); _agFs.appendFileSync(_agPath.join(ld, "fix-proxy.log"), new Date().toISOString() + " [" + tag + "] " + msg + "\\n") } catch (e2) {}',
    '  }',
    '  const _agAutoHealProxy = (curPort) => {',
    '    const now = Date.now()',
    '    if (now - _agLastFixAt < 15000) return false',
    '    if (_agHealAttempts >= _agHealMaxRetries) return false',
    '    if (now - _agLastHealAt < _agHealCooldownMs) return false',
    '    _agLastHealAt = now',
    '    _agHealAttempts++',
    '    try {',
    '      if (process.platform === "win32") {',
    '        const _kd = _agResolveKitDir(); const startScript = _agPath.join(_kd, "start-proxy.ps1")',
    '        if (!_agFs.existsSync(startScript)) { _agDbg("auto-heal missing " + startScript); return false }',
    '        const psExe = _agResolvePsExe()',
    '        const child = _agSpawn(psExe, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", startScript], { cwd: _agFs.existsSync(_kd) ? _kd : undefined, detached: true, stdio: "ignore", windowsHide: true }); child.on && child.on("error", (err) => _agAppendFixLog("SPAWN-ERR", String(err && err.message || err)))',
    '        child.unref && child.unref()',
    '      } else {',
    '        const _kd = _agResolveKitDir(); const cli = _agPath.join(_kd, "bin", "agarmor.mjs")',
    '        const child = _agSpawn("node", [cli, "divert", "start", "--watchdog"], { cwd: _agFs.existsSync(_kd) ? _kd : undefined, detached: true, stdio: "ignore" }); child.on && child.on("error", (err) => _agAppendFixLog("SPAWN-ERR", String(err && err.message || err)))',
    '        child.unref && child.unref()',
    '      }',
    '      _agDbg("auto-heal spawned attempt=" + _agHealAttempts + " port=" + curPort)',
    '      if (typeof setTimeout === "function") {',
    '        if (_agHealRecheckTimer) { try { clearTimeout(_agHealRecheckTimer) } catch (e) {} }',
    '        _agHealRecheckTimer = setTimeout(() => { _agHealRecheckTimer = null; _agProbeProxy() }, 2500)',
    '        _agHealRecheckTimer.unref && _agHealRecheckTimer.unref()',
    '      }',
    '      return true',
    '    } catch (e) {',
    '      const msg = String(e && e.message || e)',
    '      _agDbg("auto-heal spawn error " + msg)',
    '      _agAppendFixLog("AUTO-HEAL-ERR", msg)',
    '      return false',
    '    }',
    '  }',
    '  const _agTriggerFixProxy = () => {',
    '    const now = Date.now()',
    '    if (now - _agLastFixAt < 4000) return { ok: true, dedup: true }',
    '    _agLastFixAt = now',
    '    const curPort = _agResolvePort()',
    '    const safeArgs = (process.argv || []).slice(1).filter((a) => /^--remote-debugging-port=\\d{1,5}$/.test(a) || /^--remote-allow-origins=[A-Za-z0-9:\\/*.,_-]+$/.test(a))',
    '    try {',
    '      if (process.platform === "win32") {',
    '        const _kd = _agResolveKitDir(); const psScript = _agPath.join(_kd, "scripts", "fix-proxy.ps1")',
    '        const psExe = _agResolvePsExe()',
    '        const args = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", psScript, "-Silent", "-Port", String(curPort), "-AppExe", process.execPath]',
    '        if (safeArgs.length) { args.push("-AppArgs", safeArgs.join(",")) }',
    '        const child = _agSpawn(psExe, args, { cwd: _agFs.existsSync(_kd) ? _kd : undefined, detached: true, stdio: "ignore", windowsHide: true }); child.on && child.on("error", (err) => _agAppendFixLog("SPAWN-ERR", String(err && err.message || err)))',
    '        child.unref && child.unref()',
    '      } else {',
    '        const _kd = _agResolveKitDir(); const cli = _agPath.join(_kd, "bin", "agarmor.mjs")',
    '        const child = _agSpawn("node", [cli, "divert", "restart"], { cwd: _agFs.existsSync(_kd) ? _kd : undefined, detached: true, stdio: "ignore" }); child.on && child.on("error", (err) => _agAppendFixLog("SPAWN-ERR", String(err && err.message || err)))',
    '        child.unref && child.unref()',
    '      }',
    '      _agDbg("fix-proxy spawned port=" + curPort)',
    '      return { ok: true, port: curPort }',
    '    } catch (e) {',
    '      const msg = String(e && e.message || e)',
    '      _agDbg("fix-proxy spawn error " + msg)',
    '      _agAppendFixLog("SPAWN-ERR", msg)',
    '      return { ok: false, error: msg }',
    '    }',
    '  }',
    '  try {',
    '    const _agBridgeSrv = _agHttp.createServer((req, res) => {',
    '      const origin = String(req.headers && req.headers.origin || "")',
    '      const allow = ' + re + '.test(origin) ? origin : "http://127.0.0.1"',
    '      res.setHeader("Access-Control-Allow-Origin", allow)',
    '      res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS")',
    '      res.setHeader("Access-Control-Allow-Headers", "Content-Type")',
    '      res.setHeader("Access-Control-Allow-Private-Network", "true")',
    '      res.setHeader("Vary", "Origin")',
    '      res.setHeader("Cache-Control", "no-store")',
    '      if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return }',
    '      try {',
    '        const u = new URL(String(req.url || "/"), "http://127.0.0.1")',
    '        if (req.method === "POST" && u.pathname === "/__agarmor_fix_proxy" && u.searchParams.get("t") === _agFixNonce) {',
    '          const r = _agTriggerFixProxy()',
    '          res.writeHead(r.ok ? 200 : 500, { "Content-Type": "application/json" })',
    '          res.end(JSON.stringify(r))',
    '          return',
    '        }',
    '      } catch (e) {}',
    '      res.writeHead(403)',
    '      res.end("forbidden")',
    '    })',
    '    _agBridgeSrv.listen(0, "127.0.0.1", () => {',
    '      try { const a = _agBridgeSrv.address(); if (a && a.port) _agBridgePort = a.port } catch (e) {}',
    '      try {',
    '        for (const wc of _agWcApi.getAllWebContents()) {',
    '          if (!wc || (wc.isDestroyed && wc.isDestroyed())) continue',
    '          const u = (wc.getURL && wc.getURL()) || ""',
    '          if (!' + re + '.test(u)) continue',
    '          wc.executeJavaScript("window.__agarmorFixBridgePort=" + _agBridgePort + ";window.__agarmorFixNonce=" + JSON.stringify(_agFixNonce)).catch(() => {})',
    '        }',
    '      } catch (e) {}',
    '    })',
    '    _agBridgeSrv.on("error", () => {})',
    '    _agBridgeSrv.unref && _agBridgeSrv.unref()',
    '  } catch (e) {}',
    '  const _agPushState = (st, curPort) => {',
    '    try {',
    '      for (const wc of _agWcApi.getAllWebContents()) {',
    '        if (!wc || (wc.isDestroyed && wc.isDestroyed())) continue',
    '        const u = (wc.getURL && wc.getURL()) || ""',
    '        if (!' + re + '.test(u)) continue',
    '        wc.executeJavaScript("window.__agarmorSetProxyState && window.__agarmorSetProxyState(" + JSON.stringify(st) + "," + curPort + ")").catch(() => {})',
    '      }',
    '    } catch (e) {}',
    '  }',
    '  const _agHandleProxyDown = (curPort) => {',
    '    _agPushState("down", curPort)',
    '    _agAutoHealProxy(curPort)',
    '  }',
    '  const _agProbeProxy = () => {',
    '    const curPort = _agResolvePort()',
    '    try {',
    '      let settled = false',
    '      const req = _agHttp.get({ host: "127.0.0.1", port: curPort, path: "/__agarmor_alive", timeout: 1500 }, (res) => {',
    '        res.resume && res.resume()',
    '        if (settled) return',
    '        settled = true',
    '        if (res.statusCode === 200) { _agHealAttempts = 0; _agPushState("ok", curPort) }',
    '        else { _agHandleProxyDown(curPort) }',
    '      })',
    '      req.on("timeout", () => { try { req.destroy() } catch (e) {} if (!settled) { settled = true; _agHandleProxyDown(curPort) } })',
    '      req.on("error", () => { if (!settled) { settled = true; _agHandleProxyDown(curPort) } })',
    '    } catch (e) { _agHandleProxyDown(curPort) }',
    '  }',
    '  const _agWireFix = (_wc) => {',
    '    if (!_wc || _wc.__agFixWired) return',
    '    _wc.__agFixWired = true',
    '    _wc.on("console-message", (ev, level, msgArg) => {',
    '      const u = (_wc.getURL && _wc.getURL()) || ""',
    '      if (!' + re + '.test(u)) return',
    '      const text = typeof msgArg === "string" ? msgArg : (typeof level === "string" ? level : (ev && typeof ev.message === "string" ? ev.message : ""))',
    '      if (text && text.trim() === _agFixToken) _agTriggerFixProxy()',
    '    })',
    '  }',
    '  const _agPut = (_wc) => {',
    '    _agDbg("put called")',
    '    if (!_wc || (_wc.isDestroyed && _wc.isDestroyed())) { _agDbg("skip destroyed"); return }',
    '    const u = (_wc.getURL && _wc.getURL()) || ""',
    '    _agDbg("url=" + u.slice(0, 60))',
    '    if (!' + re + '.test(u)) { _agDbg("skip url"); return }',
    '    _agWireFix(_wc)',
    '    _agDbg("injecting")',
    '    const run = () => { try { _wc.executeJavaScript(_agBuildJs()).then(() => { _agDbg("resolved"); _agProbeProxy() }).catch((e) => _agDbg("rejected " + (e && e.message))) } catch (e) { _agDbg("throw " + e.message) } }',
    '    run()',
    '    let n = 0',
    '    const t = setInterval(() => { n++; run(); if (n >= 5) clearInterval(t) }, 1500)',
    '    t.unref && t.unref()',
    '  }',
    '  _agApp.on("web-contents-created", (_e, _wc) => {',
    '    _agDbg("hook fired")',
    '    _agWireFix(_wc)',
    '    for (const ev of ["dom-ready", "did-finish-load", "did-navigate", "did-frame-finish-load"]) {',
    '      _wc.on(ev, () => _agPut(_wc))',
    '    }',
    '  })',
    '  _agApp.whenReady().then(() => {',
    '    _agProbeProxy()',
    '    for (const wc of _agWcApi.getAllWebContents()) _agPut(wc)',
    '    const _agPoll = setInterval(_agProbeProxy, 9000)',
    '    _agPoll.unref && _agPoll.unref()',
    '  }).catch(() => {})',
    "} catch (e) { console.error('[agarmor-badge]', e && e.message) }",
    '',
  ].join('\n')
}

/** 检查已注入的角标块是否与目标 watermark 开关一致 */
export function badgeMatchesWatermark(text, watermark = false) {
  if (!text || !text.includes(MARK)) return false
  const i = text.lastIndexOf(MARK)
  const tail = text.slice(i)
  const want = watermark === true ? 'const WM = true' : 'const WM = false'
  return tail.includes(want)
}

/** 检查已注入的角标块 _agKitDir 是否指向当前目录（防止改名/移动目录后按钮指向旧路径） */
export function badgeMatchesKitDir(text, kitDir = KIT_ROOT) {
  if (!text || !text.includes(MARK)) return false
  const i = text.lastIndexOf(MARK)
  const tail = text.slice(i)
  if (!tail.includes('_agKitDir')) return true
  const want = JSON.stringify(kitDir || KIT_ROOT)
  return tail.includes('const _agKitDirStatic = ' + want) || tail.includes('const _agKitDir = ' + want)
}

/** 幂等注入：已是当前版且水印开关一致就 noop；旧版或开关变化时先切尾巴再追加新版 */
export function injectBadge(asar, mainPath = TARGET_ENTRY, opts = {}) {
  const src = readEntry(asar, mainPath)
  if (!src) return { ok: false, why: 'main-missing' }
  const text = src.toString('utf8')
  const wantWm = opts?.watermark === true
  const wantKit = opts?.kitDir || KIT_ROOT
  if (text.includes(MARK) && badgeMatchesWatermark(text, wantWm) && badgeMatchesKitDir(text, wantKit)) return { ok: true, changed: false, path: mainPath }

  let base = text
  for (const old of OLD_MARKS) {
    const i = base.lastIndexOf(old)
    if (i >= 0) { base = base.slice(0, i).replace(/\s+$/, '') + '\n'; break }
  }
  return { ok: true, changed: true, path: mainPath, upgraded: base !== text, override: Buffer.from(base + badgeBlock(opts), 'utf8') }
}
