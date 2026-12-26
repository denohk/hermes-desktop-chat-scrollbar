/**
 * chat-scrollbar — visible, VS Code style scrollbars for Hermes Desktop:
 * one on the right of the chat transcript, one on the right of the middle
 * Chats pane (projects + conversations), plus a Projects & Chats map.
 *
 * Why: the desktop app's own scrollbar thumb is transparent until you hover
 * the scroller (18% on hover), so a long chat or a long chat list looks like
 * it has no scrollbar at all. This plugin draws its own always-visible rail
 * over each scroller's right edge:
 *
 *   chat rail   - draggable thumb, turn markers (you / Hermes / system /
 *                 error), hover preview of the nearest message, click to jump;
 *   sidebar rail - thumb + tick per project (one colour per project) and per
 *                 chat row (the current chat lit), hover preview, click to jump;
 *   map button  - opens "Projects & chats": every project with its chats,
 *                 the current chat highlighted, click to switch.
 *
 * Catalog build: SDK surface + generic selectors only. No `[data-slot]`
 * lookups, no edits to core files, no network calls, no telemetry, nothing
 * stored beyond the plugin's own toggles in ctx.storage.
 */

import React from 'react'
import {
  atom,
  host,
  useValue,
  PALETTE_AREA,
  CHAT_OVERLAY_AREA,
  SESSION_ROW_AREAS,
  useChatOverlay,
  usePluginI18n
} from '@hermes/plugin-sdk'

const ID = 'chat-scrollbar'
const STORE_KEY = 'settings.v1'
const STYLE_ID = 'hcs-style'
const MIN_THUMB = 30
const PREVIEW_CHARS = 320
const MAX_MARKS = 800
const SIDEBAR_POLL_MS = 600

const DEFAULTS = { enabled: true, markers: true, hideCoreTimeline: true, sidebar: true }

/** Plugin-local state; persisted through ctx.storage on every change. */
export const $settings = atom({ ...DEFAULTS })
export const $mapOpen = atom(false)

const ROLE_LABEL_KEYS = {
  user: 'role.user',
  assistant: 'role.assistant',
  system: 'role.system',
  error: 'role.error',
  project: 'role.project',
  session: 'role.session'
}

/** One colour per project, stable across restarts (hash of the project id). */
export const PROJECT_PALETTE = [
  '#4c8dff',
  '#3fb97a',
  '#e0a43b',
  '#c77dff',
  '#ff7a59',
  '#2bb6c9',
  '#ef5da8',
  '#8fb339'
]

/** Project colours the backend reported (projects.tree rows that carry one). */
export const projectColors = new Map()

export function colorForProject(id) {
  const key = String(id || '')
  const known = projectColors.get(key)
  if (known) {
    return known
  }
  let hash = 0
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0
  }
  return PROJECT_PALETTE[hash % PROJECT_PALETTE.length]
}

// ── pure helpers (exported so the Node harness can test them) ──────────────

export const clamp01 = value => Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0))

/** Thumb geometry for a classic scrollbar rail. */
export function thumbMetrics(railH, clientH, scrollH, scrollTop) {
  const height0 = Math.max(0, railH)
  if (!(height0 > 0) || !(scrollH > clientH + 1)) {
    return { scrollable: false, top: 0, height: height0, maxTop: 0, ratio: 0 }
  }
  const height = Math.min(height0, Math.max(MIN_THUMB, (clientH / scrollH) * height0))
  const maxTop = Math.max(1, height0 - height)
  const maxScroll = Math.max(1, scrollH - clientH)
  const ratio = clamp01(scrollTop / maxScroll)
  return { scrollable: true, top: ratio * maxTop, height, maxTop, ratio }
}

/** scrollTop that puts the pointer's rail position at the viewport centre. */
export function railYToScrollTop(y, railH, clientH, scrollH, thumbH) {
  const maxTop = Math.max(1, railH - thumbH)
  const maxScroll = Math.max(0, scrollH - clientH)
  return clamp01(y / maxTop) * maxScroll
}

/** Content offset (px from the top of the scroll content) -> 0..1 rail fraction. */
export function contentFrac(topInContent, scrollH) {
  return clamp01(topInContent / Math.max(1, scrollH))
}

/** Size factor for one rail: the pane's own size (so a 4K monitor, a small
 *  laptop or a narrow tiled pane each get a rail that fits) times the app's
 *  root font scale (browser zoom / UI scale). Multi-monitor: DPR changes land
 *  here as a pane resize, and measure() re-reads it every relayout. */
export function railScale(scroller, rootFontPx = 16) {
  const w = Number(scroller?.clientWidth) || 0
  const h = Number(scroller?.clientHeight) || 0
  const pane = Math.min(w > 0 ? w / 620 : 1, h > 0 ? h / 520 : 1)
  const rem = Number.isFinite(rootFontPx) && rootFontPx > 0 ? rootFontPx : 16
  const k = Math.min(1.25, Math.max(0.78, pane)) * Math.min(1.2, Math.max(0.9, rem / 16))
  return Math.round(Math.min(1.4, Math.max(0.7, k)) * 100) / 100
}

/** Collapse whitespace and cut a message to a preview string. */
export function previewText(raw, max = PREVIEW_CHARS) {
  const text = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  if (text.length <= max) {
    return text
  }
  return `${text.slice(0, max - 1).trimEnd()}…`
}

/** First non-empty line only — a list row's label without its metadata. */
export function firstLine(raw, max = 110) {
  const line = String(raw ?? '')
    .split('\n')
    .map(part => part.trim())
    .find(Boolean)
  return previewText(line || '', max)
}

/** "now" / "5m" / "3h" / "9d" — the sidebar's compact age format. */
export function shortAge(ms, now = Date.now()) {
  const seconds = Math.max(0, Math.floor((now - Number(ms || 0)) / 1000))
  if (seconds < 60) return 'now'
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`
  return `${Math.floor(seconds / 86400)}d`
}

/** Turn a `projects.tree` payload into the flat rows the map panel renders. */
export function normalizeTree(payload) {
  const projects = Array.isArray(payload?.projects) ? payload.projects : []
  return projects.map(project => {
    const sessions = Array.isArray(project.previewSessions) ? project.previewSessions.map(normSession) : []
    const count = Number.isFinite(project.sessionCount) ? project.sessionCount : sessions.length
    const color = project.color || ''
    if (project.id && color) {
      projectColors.set(String(project.id), color)
    }
    return {
      id: String(project.id ?? ''),
      label: String(project.label ?? project.name ?? 'Untitled'),
      color,
      home: Boolean(project.isNoProject),
      count,
      sessions,
      hasMore: count > sessions.length
    }
  })
}

export function normSession(session) {
  const raw = Number(session?.last_active ?? session?.lastActive ?? session?.started_at ?? 0)
  return {
    id: String(session?.id ?? session?.session_id ?? ''),
    title: String(session?.title || 'Untitled chat'),
    lastActive: raw > 1e12 ? raw : raw > 1e9 ? raw * 1000 : 0,
    preview: String(session?.preview ?? '')
  }
}

/** Collect every session-shaped object out of a hydrated project node. */
export function flattenSessions(node) {
  const seen = new Map()
  const walk = (value, depth) => {
    if (!value || typeof value !== 'object' || depth > 8) {
      return
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        walk(item, depth + 1)
      }
      return
    }
    if (typeof value.id === 'string' && typeof value.title === 'string' && !seen.has(value.id)) {
      seen.set(value.id, normSession(value))
    }
    for (const child of Object.values(value)) {
      walk(child, depth + 1)
    }
  }
  walk(node, 0)
  return Array.from(seen.values()).sort((a, b) => b.lastActive - a.lastActive)
}

// ── DOM helpers ───────────────────────────────────────────────────────────

const isVisibleRect = rect => rect && rect.height > 0 && rect.width > 0

/** The chat's own scroll container: the largest scrollable box inside the
 *  chat surface. Generic overflow/geometry only — no app markup selectors. */
export function findScroller(surface, minHeight) {
  if (!surface || typeof surface.querySelectorAll !== 'function') {
    return null
  }
  let best = null
  let bestScore = 0
  const nodes = surface.querySelectorAll('*')
  for (const node of nodes) {
    if (node.tagName === 'TEXTAREA' || node.tagName === 'INPUT' || node.isContentEditable === true) {
      continue
    }
    if (typeof node.closest === 'function' && node.closest('.hcs-root')) {
      continue
    }
    if (!(node.scrollHeight > node.clientHeight + 4)) {
      continue
    }
    const rect = node.getBoundingClientRect()
    if (!isVisibleRect(rect) || rect.width < 220 || rect.height < Math.max(120, minHeight * 0.35)) {
      continue
    }
    const style = getComputedStyle(node)
    if (style.overflowY !== 'auto' && style.overflowY !== 'scroll') {
      continue
    }
    const score = rect.width * rect.height
    if (score > bestScore) {
      bestScore = score
      best = node
    }
  }
  return best
}

/** Turn markers: message roots carry a role, error cards carry role=alert. */
export function collectMarks(scroller, max = MAX_MARKS) {
  const rect = scroller.getBoundingClientRect()
  const scrollTop = scroller.scrollTop
  const scrollH = scroller.scrollHeight || 1
  const out = []
  const nodes = scroller.querySelectorAll('[data-role], [role="alert"]')
  for (const node of nodes) {
    const isAlert = node.getAttribute('role') === 'alert'
    const role = node.getAttribute('data-role')
    const kind = isAlert ? 'error' : role === 'user' || role === 'assistant' || role === 'system' ? role : null
    if (!kind) {
      continue
    }
    const box = node.getBoundingClientRect()
    if (!isVisibleRect(box)) {
      continue
    }
    const frac = contentFrac(box.top - rect.top + scrollTop, scrollH)
    if (out.length >= max) {
      break
    }
    out.push({ kind, frac, el: node })
  }
  out.sort((a, b) => a.frac - b.frac)
  return out
}

/** Middle-pane markers: one tick per project row (its own colour) and one per
 *  chat row (the current chat lit). Chat rows are found through the zero-size
 *  anchors this plugin parks in the session-row leading slot. */
export function collectSidebarMarks(scroller, currentId = '', max = MAX_MARKS) {
  if (!scroller || typeof scroller.querySelectorAll !== 'function') {
    return []
  }
  const rect = scroller.getBoundingClientRect()
  const scrollTop = scroller.scrollTop
  const scrollH = scroller.scrollHeight || 1
  const out = []
  const push = (kind, el, color, at) => {
    if (out.length >= max) {
      return
    }
    if (typeof el.getClientRects === 'function' && el.getClientRects().length === 0) {
      return
    }
    const box = el.getBoundingClientRect()
    const y = at === 'top' ? box.top : box.top + box.height / 2
    out.push({ kind, frac: contentFrac(y - rect.top + scrollTop, scrollH), el, color })
  }
  const all = sel => Array.from(scroller.querySelectorAll(sel))

  // Projects: classic sidebar containers carry ids; the redesigned (portal)
  // sidebar rows carry none, so the colour key is the project's own name.
  const projects = all('[data-sessions-project]')
  if (projects.length) {
    for (const el of projects) {
      push('project', el, colorForProject(el.getAttribute('data-sessions-project')), 'top')
    }
  } else {
    for (const el of all('.portal-project-row')) {
      const name = el.querySelector('.portal-project-name')?.textContent || el.textContent || ''
      push('project', el, colorForProject(firstLine(name, 60).replace(/\s*\d+$/, '')), 'center')
    }
  }

  // Chats: the zero-size anchors this plugin parks in session rows (both
  // shells render the sessionRow.leading slot); the portal's own row class is
  // the fallback for a host that does not.
  const anchors = all('[data-hcs-row]')
  if (anchors.length) {
    for (const el of anchors) {
      const rowId = el.getAttribute('data-hcs-row') || ''
      push('session', el, rowId && rowId === String(currentId) ? 'current' : '', 'center')
    }
  } else {
    for (const el of all('.portal-session-item')) {
      const active = typeof el.querySelector === 'function' && el.querySelector('[aria-current="page"]')
      push('session', el, active ? 'current' : '', 'center')
    }
  }
  out.sort((a, b) => a.frac - b.frac)
  return out
}

/** Find the middle pane's scroll list: walk up from a row we can recognise. */
export function findSidebarScroller(root) {
  const doc = root || (typeof document !== 'undefined' ? document : null)
  if (!doc || typeof doc.querySelector !== 'function') {
    return null
  }
  const probe =
    doc.querySelector('[data-sessions-project]') ||
    doc.querySelector('[data-hcs-row]') ||
    doc.querySelector('.portal-project-row') ||
    doc.querySelector('.portal-session-item') ||
    null
  if (!probe) {
    return null
  }
  let el = probe.parentElement
  let fallback = null
  while (el && el !== doc.body) {
    if (el.scrollHeight > el.clientHeight + 4 && el.clientWidth >= 150 && typeof getComputedStyle === 'function') {
      const style = getComputedStyle(el)
      if (style.overflowY === 'auto' || style.overflowY === 'scroll') {
        // Innermost scrollable ancestor wins: that is the list the rows live in.
        return el
      }
      if (!fallback) {
        fallback = el
      }
    }
    el = el.parentElement
  }
  return fallback
}

// ── Show all chats ────────────────────────────────────────────────────────

const LOAD_MORE_RX = /^((show|load)\s+(more|all|older)\b|顯示更多|顯示全部|載入更多|載入更早|显示更多|显示全部|加载更多|加载更早|もっと見る|すべて表示|さらに読み込む|ver\s+m[áa]s|cargar\s+m[áa]s|afficher\s+plus|charger\s+plus|mehr\s+anzeigen|alle\s+anzeigen)/i

/** Every usable "load more / show more / load older" control in the list. */
export function findLoadMores(scroller) {
  if (!scroller || typeof scroller.querySelectorAll !== 'function') {
    return []
  }
  const usable = el => Boolean(el) && el.disabled !== true && el.getAttribute?.('aria-disabled') !== 'true'
  const label = el => String(el.getAttribute?.('aria-label') || el.textContent || '').trim()
  const out = []
  const add = list => {
    for (const el of list) {
      if (usable(el) && !out.includes(el) && LOAD_MORE_RX.test(label(el))) {
        out.push(el)
      }
    }
  }
  add(scroller.querySelectorAll('button.portal-session-more'))
  add(scroller.querySelectorAll('button[class~="group/more"]'))
  for (const el of scroller.querySelectorAll('button')) {
    if (usable(el) && !out.includes(el) && LOAD_MORE_RX.test(label(el))) {
      out.push(el)
    }
  }
  return out
}

export function findLoadMore(scroller) {
  return findLoadMores(scroller)[0] || null
}

/** Next click that brings more chats on screen: a folded project first, then a
 *  load-more row. `skip` holds steps that already proved to be no-ops. */
export function nextShowAllStep(scroller, skip) {
  if (!scroller || typeof scroller.querySelectorAll !== 'function') {
    return null
  }
  const collapsed = scroller.querySelectorAll(
    '.portal-project-row[aria-expanded="false"], [data-sessions-project] button[aria-expanded="false"]'
  )
  for (const el of collapsed) {
    const sig = `exp:${String(el.textContent || '').trim().slice(0, 48)}`
    if (!(skip && skip.has(sig))) {
      return { el, sig, kind: 'expand' }
    }
  }
  const visible = scroller.querySelectorAll('[data-hcs-row], .portal-session-item').length
  for (const more of findLoadMores(scroller)) {
    const sig = `more:${String(more.textContent || '').trim().slice(0, 32)}|${String(more.getAttribute?.('aria-label') || '')}|${visible}`
    if (!(skip && skip.has(sig))) {
      return { el: more, sig, kind: 'more' }
    }
  }
  return null
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

/** Drives the app's own expand + load-more controls until the list stops
 *  offering more. Clicking the button again while it runs stops it. */
export function createShowAll(options = {}) {
  const maxSteps = options.maxSteps || 400
  const maxMs = options.maxMs || 120000
  const settleMs = options.settleMs || 2600
  // The whole middle pane, not one section: the sidebar can host several
  // scroll sections (agents, projects) and the load-more rows live in all of them.
  const getRoot =
    options.root ||
    (() => (typeof document !== 'undefined' && document && typeof document.querySelectorAll === 'function' ? document : null))
  let running = false
  let stopped = false

  const run = async (onState) => {
    if (running) {
      stopped = true
      return { steps: 0, stopped: true }
    }
    running = true
    stopped = false
    const skip = new Set()
    const tries = new Map()
    const started = Date.now()
    let steps = 0
    try {
      onState?.(true)
      while (!stopped && steps < maxSteps && Date.now() - started < maxMs) {
        const scope = getRoot()
        if (!scope) {
          break
        }
        const step = nextShowAllStep(scope, skip)
        if (!step) {
          break
        }
        try {
          step.el.click()
        } catch {
          skip.add(step.sig)
          continue
        }
        steps++
        let changed = false
        const clicked = Date.now()
        while (Date.now() - clicked < settleMs) {
          await sleep(130)
          if (stopped) {
            break
          }
          const now = nextShowAllStep(getRoot() || scope, skip)
          if (!now || now.sig !== step.sig) {
            changed = true
            break
          }
        }
        if (!changed) {
          // A page can take longer than the settle window: retry the same step
          // once more before writing it off, so a slow backend never strands
          // the rest of the list.
          const n = (tries.get(step.sig) || 0) + 1
          tries.set(step.sig, n)
          if (n >= 2) {
            skip.add(step.sig)
          }
        }
      }
    } finally {
      running = false
      onState?.(false)
    }
    return { steps, stopped }
  }

  return { run, isRunning: () => running, stop: () => { stopped = true } }
}

function ensureStyle() {
  if (typeof document === 'undefined') {
    return
  }
  const existing = document.getElementById(STYLE_ID)
  const style = existing || document.createElement('style')
  style.id = STYLE_ID
  style.textContent = STYLE_CSS
  if (existing) {
    return
  }
  ;(document.head || document.documentElement).appendChild(style)
}

const STYLE_CSS = `
.hcs-root{position:absolute;inset:0;pointer-events:none;z-index:44;font-family:inherit}
.hcs-rail{position:absolute;right:0;top:0;bottom:0;width:calc(16px*var(--hcs-k,1));pointer-events:auto;outline:none;cursor:default;touch-action:none}
.hcs-rail[data-hidden="true"]{display:none}
.hcs-rail::before{content:"";position:absolute;inset:0;background:transparent;transition:background 120ms ease}
.hcs-rail:hover::before,.hcs-rail:focus-visible::before,.hcs-rail.hcs-drag::before{background:color-mix(in srgb,var(--ui-accent) 8%,transparent)}
.hcs-thumb{position:absolute;right:calc(3px*var(--hcs-k,1));width:calc(6px*var(--hcs-k,1));border-radius:999px;background:color-mix(in srgb,var(--ui-text-secondary) 50%,transparent);will-change:transform;transition:width 120ms ease,right 120ms ease,background 120ms ease}
.hcs-rail:hover .hcs-thumb,.hcs-rail.hcs-drag .hcs-thumb{right:calc(2px*var(--hcs-k,1));width:calc(10px*var(--hcs-k,1));background:color-mix(in srgb,var(--ui-text-secondary) 76%,transparent)}
.hcs-ghost{position:absolute;right:calc(3px*var(--hcs-k,1));width:calc(6px*var(--hcs-k,1));border-radius:999px;background:color-mix(in srgb,var(--theme-primary) 34%,transparent);opacity:0;pointer-events:none}
.hcs-rail:hover .hcs-ghost{opacity:1}
.hcs-marks{position:absolute;inset:0;pointer-events:none}
.hcs-mark{position:absolute;right:calc(4px*var(--hcs-k,1));width:calc(7px*var(--hcs-k,1));height:calc(2px*var(--hcs-k,1));border-radius:1px;opacity:.8;transition:width 120ms ease,right 120ms ease,opacity 120ms ease}
.hcs-mark--user{background:var(--theme-primary)}
.hcs-mark--assistant{background:color-mix(in srgb,var(--ui-text-tertiary) 85%,transparent)}
.hcs-mark--system{background:color-mix(in srgb,var(--ui-text-tertiary) 45%,transparent)}
.hcs-mark--error{background:var(--dt-destructive);height:calc(3px*var(--hcs-k,1))}
.hcs-mark--project{height:calc(3px*var(--hcs-k,1));width:calc(10px*var(--hcs-k,1));right:calc(2px*var(--hcs-k,1));opacity:.95;border-radius:2px}
.hcs-mark--session{background:color-mix(in srgb,var(--ui-text-tertiary) 62%,transparent)}
.hcs-mark--session.hcs-mark--current{background:var(--theme-primary);right:calc(2px*var(--hcs-k,1));width:calc(11px*var(--hcs-k,1));opacity:1}
.hcs-mark.hcs-mark--active{right:calc(2px*var(--hcs-k,1));width:calc(11px*var(--hcs-k,1));opacity:1}
.hcs-preview{position:absolute;right:calc(26px*var(--hcs-k,1));width:min(calc(300px*var(--hcs-k,1)),calc(var(--hcs-pane-w,360px) - 34px*var(--hcs-k,1)));min-width:120px;padding:calc(8px*var(--hcs-k,1)) calc(10px*var(--hcs-k,1));border-radius:8px;border:1px solid var(--ui-stroke-secondary);background:var(--ui-bg-elevated);color:var(--ui-text-secondary);font-size:calc(11.5px*var(--hcs-k,1));line-height:1.45;pointer-events:none;opacity:0;transition:opacity 90ms ease;z-index:2}
.hcs-preview.hcs-show{opacity:1}
.hcs-preview-role{font-size:calc(9.5px*var(--hcs-k,1));letter-spacing:.07em;text-transform:uppercase;font-weight:600;margin-bottom:3px}
.hcs-preview-text{display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word}
.hcs-preview-hint{margin-top:5px;font-size:calc(10px*var(--hcs-k,1));color:var(--ui-text-tertiary)}
.hcs-role--user{color:var(--theme-primary)}
.hcs-role--assistant,.hcs-role--system,.hcs-role--session{color:var(--ui-text-tertiary)}
.hcs-role--project{color:var(--ui-base)}
.hcs-role--error{color:var(--dt-destructive)}
.hcs-mapbtn{position:absolute;right:calc(20px*var(--hcs-k,1));top:calc(6px*var(--hcs-k,1));width:calc(26px*var(--hcs-k,1));height:calc(26px*var(--hcs-k,1));display:flex;align-items:center;justify-content:center;pointer-events:auto;border:1px solid var(--ui-stroke-secondary);border-radius:7px;background:var(--ui-bg-elevated);color:var(--ui-text-secondary);cursor:pointer;font-size:calc(14px*var(--hcs-k,1));opacity:.7;padding:0}
.hcs-mapbtn:hover{opacity:1;color:var(--ui-base)}
.hcs-map{position:absolute;right:calc(22px*var(--hcs-k,1));top:38px;bottom:10px;width:min(calc(300px*var(--hcs-k,1)),calc(var(--hcs-pane-w,320px) - 40px));display:flex;flex-direction:column;border-radius:10px;border:1px solid var(--ui-stroke-secondary);background:var(--ui-bg-elevated);color:var(--ui-text-secondary);font-size:12px;pointer-events:auto;overflow:hidden;z-index:3}
.hcs-map-head{display:flex;align-items:center;gap:6px;padding:8px 10px;border-bottom:1px solid var(--ui-stroke-secondary);color:var(--ui-base);font-weight:600;font-size:12px}
.hcs-map-close{margin-left:auto;display:flex;align-items:center;justify-content:center;width:20px;height:20px;border:0;border-radius:5px;background:transparent;color:var(--ui-text-tertiary);cursor:pointer;font-size:12px;padding:0}
.hcs-map-close:hover{background:var(--ui-bg-secondary);color:var(--ui-base)}
.hcs-map-body{flex:1;overflow-y:auto;padding:6px}
.hcs-map-empty{padding:14px 8px;color:var(--ui-text-tertiary);font-size:11.5px;text-align:center}
.hcs-proj-row{display:flex;align-items:center;gap:6px;width:100%;padding:5px 6px;border:0;border-radius:6px;background:transparent;color:inherit;cursor:pointer;text-align:left;font:inherit}
.hcs-proj-row:hover{background:var(--ui-bg-secondary)}
.hcs-proj-caret{width:10px;flex:none;color:var(--ui-text-tertiary);font-size:9px}
.hcs-proj-dot{width:8px;height:8px;border-radius:50%;flex:none;background:var(--theme-primary)}
.hcs-proj-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--ui-base)}
.hcs-proj-count{font-size:10.5px;color:var(--ui-text-tertiary)}
.hcs-sess--fav,.hcs-sess-star{flex:none}
.hcs-sess--fav{margin-left:0;width:calc(100% - 8px);color:var(--ui-base)}
.hcs-sess--fav .hcs-sess-star{color:var(--theme-primary);font-size:11px}
.hcs-sess{display:flex;align-items:center;gap:6px;width:calc(100% - 18px);margin-left:18px;padding:4px 6px;border:0;border-radius:6px;background:transparent;color:var(--ui-text-secondary);font:inherit;cursor:pointer;text-align:left}
.hcs-sess:hover{background:var(--ui-bg-secondary);color:var(--ui-base)}
.hcs-sess.hcs-sess--current{background:color-mix(in srgb,var(--theme-primary) 15%,transparent);color:var(--ui-base)}
.hcs-sess-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.hcs-sess-age{font-size:10px;color:var(--ui-text-tertiary);flex:none}
.hcs-sidebtns{position:absolute;right:calc(15px*var(--hcs-k,1));bottom:calc(9px*var(--hcs-k,1));display:flex;flex-direction:row;flex-wrap:nowrap;align-items:center;justify-content:flex-end;gap:calc(6px*var(--hcs-k,1));pointer-events:none;z-index:5}
.hcs-sidebtn{height:calc(40px*var(--hcs-k,1));min-width:calc(34px*var(--hcs-k,1));padding:0 calc(9px*var(--hcs-k,1));display:flex;align-items:center;justify-content:center;flex:none;pointer-events:auto;border:1px solid var(--ui-stroke-secondary);border-radius:calc(9px*var(--hcs-k,1));background:var(--ui-bg-elevated);color:var(--ui-text-secondary);cursor:pointer;font:inherit;font-size:calc(15px*var(--hcs-k,1));line-height:1;font-weight:700;letter-spacing:.03em;opacity:.94;z-index:5;transition:opacity .12s,color .12s}
.hcs-sidebtn--icon{width:calc(40px*var(--hcs-k,1));min-width:calc(40px*var(--hcs-k,1));padding:0;font-size:calc(24px*var(--hcs-k,1));line-height:1;letter-spacing:0}
.hcs-sidebtn[disabled]{opacity:.26;cursor:default}
.hcs-sidebtn[data-on="true"]{opacity:1;color:var(--theme-primary);border-color:color-mix(in srgb,var(--theme-primary) 55%,var(--ui-stroke-secondary))}
.hcs-sidebtn:hover{opacity:1;color:var(--ui-base)}
.hcs-sidebtn[data-busy="true"]{cursor:progress;color:var(--theme-primary);opacity:1}
.hcs-row-anchor{display:inline-block;width:0;height:0;flex:none;overflow:hidden;pointer-events:none}
[data-hcs-scroller]::-webkit-scrollbar{width:0 !important;height:0 !important}
[data-hcs-rail-active] .thread-timeline-ticks{display:none !important}
`

/** Drives the app's own fold controls: clicks every open project row until
 *  the list is back to titles only. */
export function nextShrinkStep(root, skip) {
  if (!root || typeof root.querySelectorAll !== 'function') {
    return null
  }
  const open = root.querySelectorAll(
    '.portal-project-row[aria-expanded="true"], [data-sessions-project] button[aria-expanded="true"]'
  )
  for (const el of open) {
    const sig = `fold:${String(el.textContent || '').trim().slice(0, 48)}`
    if (!(skip && skip.has(sig))) {
      return { el, sig }
    }
  }
  return null
}

export function createShrink(options = {}) {
  const settleMs = options.settleMs || 900
  const maxSteps = options.maxSteps || 200
  const getRoot =
    options.root ||
    (() => (typeof document !== 'undefined' && document && typeof document.querySelectorAll === 'function' ? document : null))
  let running = false
  let stopped = false

  const run = async (onState) => {
    if (running) {
      stopped = true
      return { steps: 0, stopped: true }
    }
    running = true
    stopped = false
    const skip = new Set()
    let steps = 0
    try {
      onState?.(true)
      while (!stopped && steps < maxSteps) {
        const scope = getRoot()
        if (!scope) {
          break
        }
        const step = nextShrinkStep(scope, skip)
        if (!step) {
          break
        }
        try {
          step.el.click()
        } catch {
          skip.add(step.sig)
          continue
        }
        steps++
        let changed = false
        const t0 = Date.now()
        while (Date.now() - t0 < settleMs) {
          await sleep(90)
          if (stopped) {
            break
          }
          const now = nextShrinkStep(getRoot() || scope, skip)
          if (!now || now.sig !== step.sig) {
            changed = true
            break
          }
        }
        if (!changed) {
          skip.add(step.sig)
        }
      }
    } finally {
      running = false
      onState?.(false)
    }
    return { steps, stopped }
  }

  return { run, isRunning: () => running, stop: () => { stopped = true } }
}

// ── the rail engine (shared by the chat rail and the middle-pane rail) ─────

/**
 * Build one rail inside `container` (which must be positioned) for `scroller`.
 * Returns { destroy, relayout } so the caller can tear it down or re-measure.
 */
export function createRail(options) {
  const { doc, container, scroller, t, getMarks } = options
  const rail = doc.createElement('div')
  rail.className = `hcs-rail${options.extraClass ? ` ${options.extraClass}` : ''}`
  rail.setAttribute('role', 'scrollbar')
  rail.setAttribute('tabindex', '0')
  rail.setAttribute('aria-orientation', 'vertical')
  rail.setAttribute('aria-label', t('rail.label'))
  rail.setAttribute('aria-valuemin', '0')
  rail.setAttribute('aria-valuemax', '100')
  rail.setAttribute('aria-valuenow', '0')

  const marksBox = doc.createElement('div')
  marksBox.className = 'hcs-marks'
  const ghost = doc.createElement('div')
  ghost.className = 'hcs-ghost'
  const thumb = doc.createElement('div')
  thumb.className = 'hcs-thumb'
  const preview = doc.createElement('div')
  preview.className = 'hcs-preview'
  const previewRole = doc.createElement('div')
  previewRole.className = 'hcs-preview-role'
  const previewTextEl = doc.createElement('div')
  previewTextEl.className = 'hcs-preview-text'
  const previewHint = doc.createElement('div')
  previewHint.className = 'hcs-preview-hint'
  previewHint.textContent = t('rail.jump')
  preview.append(previewRole, previewTextEl, previewHint)
  rail.append(marksBox, ghost, thumb, preview)
  container.appendChild(rail)

  let marks = []
  let thumbH = 0
  let railH = 0
  let frame = 0
  let markTimer = 0
  let dirtyMarks = true
  let dragging = false
  let dragOffset = 0
  let hoverMark = null
  let scaleK = 1

  const railBox = () => rail.getBoundingClientRect()

  const markLabel = mark => {
    if (!mark.label) {
      mark.label = options.markLabel
        ? options.markLabel(mark)
        : previewText(mark.el?.textContent || '')
    }
    return mark.label
  }

  const setHover = mark => {
    if (hoverMark === mark) {
      return
    }
    if (hoverMark?.node) {
      hoverMark.node.classList.remove('hcs-mark--active')
    }
    hoverMark = mark
    if (mark?.node) {
      mark.node.classList.add('hcs-mark--active')
      const roleKey = ROLE_LABEL_KEYS[mark.kind] || 'role.assistant'
      previewRole.textContent = t(roleKey)
      previewRole.className = `hcs-preview-role hcs-role--${mark.kind}`
      previewTextEl.textContent = markLabel(mark)
      preview.classList.add('hcs-show')
      const top = Math.max(4 * scaleK, Math.min(railH - 92 * scaleK, mark.y - 24 * scaleK))
      preview.style.top = `${top.toFixed(1)}px`
    } else {
      preview.classList.remove('hcs-show')
    }
  }

  const nearestMark = y => {
    let best = null
    let bestDist = Infinity
    for (const mark of marks) {
      const dist = Math.abs(mark.y - y)
      if (dist < bestDist) {
        bestDist = dist
        best = mark
      }
    }
    return best
  }

  const paintMarks = () => {
    marksBox.textContent = ''
    railH = railBox().height
    for (const mark of marks) {
      mark.y = mark.frac * railH
      const node = doc.createElement('div')
      node.className = `hcs-mark hcs-mark--${mark.kind}${mark.color === 'current' ? ' hcs-mark--current' : ''}`
      if (mark.kind === 'project' && mark.color) {
        node.style.background = mark.color
      }
      node.style.top = `${Math.round(mark.y)}px`
      marksBox.appendChild(node)
      mark.node = node
    }
    hoverMark = null
  }

  const recomputeMarks = () => {
    markTimer = 0
    marks = getMarks(scroller) || []
    paintMarks()
  }

  const applyPointer = y => {
    const box = railBox()
    scroller.scrollTop = railYToScrollTop(y - dragOffset, box.height, scroller.clientHeight, scroller.scrollHeight, thumbH)
  }

  const measure = () => {
    frame = 0
    const box = railBox()
    const containerBox = container.getBoundingClientRect()
    const scrollerBox = scroller.getBoundingClientRect()
    rail.style.top = `${Math.max(0, scrollerBox.top - containerBox.top)}px`
    rail.style.height = `${Math.max(0, scrollerBox.height)}px`
    rail.style.right = `${Math.max(0, containerBox.right - scrollerBox.right)}px`
    // Adaptive sizing: pane size + the app's root font scale (zoom / UI scale).
    let rootFont = 16
    try {
      rootFont = parseFloat(getComputedStyle(doc.documentElement).fontSize) || 16
    } catch {
      rootFont = 16
    }
    scaleK = railScale(scroller, rootFont)
    container.style.setProperty('--hcs-k', String(scaleK))
    container.style.setProperty('--hcs-pane-w', `${Math.round(scroller.clientWidth)}px`)
    railH = box.height
    const m = thumbMetrics(railH, scroller.clientHeight, scroller.scrollHeight, scroller.scrollTop)
    thumbH = m.height
    rail.dataset.scrollable = m.scrollable ? 'true' : 'false'
    thumb.style.height = `${m.height}px`
    thumb.style.transform = `translateY(${m.top}px)`
    thumb.style.opacity = m.scrollable ? '' : '0'
    rail.setAttribute('aria-valuenow', String(Math.round(m.ratio * 100)))
    if (dirtyMarks && !markTimer) {
      dirtyMarks = false
      markTimer = setTimeout(recomputeMarks, 120)
    }
  }

  const schedule = () => {
    if (frame) {
      return
    }
    frame = requestAnimationFrame(measure)
  }

  const touchMarks = () => {
    dirtyMarks = true
    schedule()
  }

  const onScroll = () => schedule()

  const onPointerDown = event => {
    if (event.button !== 0) {
      return
    }
    event.preventDefault()
    const box = railBox()
    const y = event.clientY - box.top
    const m = thumbMetrics(box.height, scroller.clientHeight, scroller.scrollHeight, scroller.scrollTop)
    thumbH = m.height
    if (y >= m.top && y <= m.top + m.height) {
      dragOffset = y - m.top
    } else {
      dragOffset = m.height / 2
      applyPointer(y)
    }
    dragging = true
    rail.classList.add('hcs-drag')
    setHover(null)
    if (typeof rail.setPointerCapture === 'function') {
      try {
        rail.setPointerCapture(event.pointerId)
      } catch {
        // Pointer already released.
      }
    }
  }

  const onPointerMove = event => {
    const box = railBox()
    const y = event.clientY - box.top
    if (dragging) {
      applyPointer(y)
      return
    }
    const m = thumbMetrics(box.height, scroller.clientHeight, scroller.scrollHeight, scroller.scrollTop)
    ghost.style.height = `${m.height}px`
    ghost.style.transform = `translateY(${Math.max(0, Math.min(box.height - m.height, y - m.height / 2))}px)`
    setHover(nearestMark(y))
  }

  const endDrag = event => {
    if (!dragging) {
      return
    }
    dragging = false
    rail.classList.remove('hcs-drag')
    if (typeof rail.releasePointerCapture === 'function') {
      try {
        rail.releasePointerCapture(event.pointerId)
      } catch {
        // Capture already gone.
      }
    }
  }

  const onPointerLeave = () => {
    setHover(null)
  }

  const onWheel = event => {
    event.preventDefault()
    scroller.scrollBy({ top: event.deltaY, left: 0 })
  }

  const onKeyDown = event => {
    const page = Math.max(60, scroller.clientHeight * 0.9)
    let handled = true
    if (event.key === 'ArrowDown') scroller.scrollBy({ top: 64, behavior: 'smooth' })
    else if (event.key === 'ArrowUp') scroller.scrollBy({ top: -64, behavior: 'smooth' })
    else if (event.key === 'PageDown') scroller.scrollBy({ top: page, behavior: 'smooth' })
    else if (event.key === 'PageUp') scroller.scrollBy({ top: -page, behavior: 'smooth' })
    else if (event.key === 'Home') scroller.scrollTo({ top: 0, behavior: 'smooth' })
    else if (event.key === 'End') scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' })
    else handled = false
    if (handled) {
      event.preventDefault()
    }
  }

  scroller.addEventListener('scroll', onScroll, { passive: true })
  if (typeof globalThis.addEventListener === 'function') {
    globalThis.addEventListener('resize', touchMarks)
  }
  rail.addEventListener('pointerdown', onPointerDown)
  rail.addEventListener('pointermove', onPointerMove)
  rail.addEventListener('pointerup', endDrag)
  rail.addEventListener('pointercancel', endDrag)
  rail.addEventListener('pointerleave', onPointerLeave)
  rail.addEventListener('wheel', onWheel, { passive: false })
  rail.addEventListener('keydown', onKeyDown)

  let resizeObserver = null
  if (typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(touchMarks)
    resizeObserver.observe(scroller)
    if (scroller.firstElementChild) {
      resizeObserver.observe(scroller.firstElementChild)
    }
  }
  let mutationObserver = null
  if (typeof MutationObserver === 'function') {
    mutationObserver = new MutationObserver(touchMarks)
    mutationObserver.observe(scroller, { childList: true, subtree: true })
  }

  measure()

  return {
    rail,
    relayout: () => {
      dirtyMarks = true
      schedule()
    },
    destroy: () => {
      if (frame) cancelAnimationFrame(frame)
      if (markTimer) clearTimeout(markTimer)
      scroller.removeEventListener('scroll', onScroll)
      if (typeof globalThis.removeEventListener === 'function') {
        globalThis.removeEventListener('resize', touchMarks)
      }
      rail.removeEventListener('pointerdown', onPointerDown)
      rail.removeEventListener('pointermove', onPointerMove)
      rail.removeEventListener('pointerup', endDrag)
      rail.removeEventListener('pointercancel', endDrag)
      rail.removeEventListener('pointerleave', onPointerLeave)
      rail.removeEventListener('wheel', onWheel)
      rail.removeEventListener('keydown', onKeyDown)
      resizeObserver?.disconnect()
      mutationObserver?.disconnect()
      rail.remove()
      container.style.removeProperty('--hcs-k')
      container.style.removeProperty('--hcs-pane-w')
    }
  }
}

// ── Projects & Chats map ──────────────────────────────────────────────────

function ChatMap({ t, currentId }) {
  const favorites = useValue($favorites)
  const [rows, setRows] = React.useState(null)
  const [error, setError] = React.useState(null)
  const [openId, setOpenId] = React.useState(null)
  const [more, setMore] = React.useState({})
  const [loadingMore, setLoadingMore] = React.useState(null)

  React.useEffect(() => {
    let alive = true
    host
      .request('projects.tree', { preview_limit: 3 })
      .then(payload => {
        if (alive) setRows(normalizeTree(payload))
      })
      .catch(err => {
        if (alive) setError(String(err?.message || err))
      })
    return () => {
      alive = false
    }
  }, [])

  const toggle = pid => {
    setOpenId(prev => (prev === pid ? null : pid))
    const row = (rows || []).find(item => item.id === pid)
    if (!row || !row.hasMore || more[pid] || loadingMore === pid) {
      return
    }
    setLoadingMore(pid)
    host
      .request('projects.project_sessions', { project_id: pid })
      .then(payload => {
        if (!payload || !payload.project) return
        setMore(prev => ({ ...prev, [pid]: flattenSessions(payload.project) }))
      })
      .catch(() => {})
      .finally(() => setLoadingMore(null))
  }

  const openSession = sessionId => {
    $mapOpen.set(false)
    Promise.resolve(host.openSession(sessionId)).catch(err => {
      host.notify({ kind: 'error', message: String(err?.message || err) })
    })
  }

  const body = []
  const favRows = Object.entries(favorites || {}).sort((a, b) => (b[1].at || 0) - (a[1].at || 0))
  if (favRows.length) {
    body.push(
      React.createElement('div', { className: 'hcs-map-head hcs-map-head--fav', key: 'fav-head' }, `★ ${t('fav.heading')}`)
    )
    for (const [id, info] of favRows) {
      const current = Boolean(currentId) && (id === currentId || id.startsWith(currentId))
      body.push(
        React.createElement(
          'button',
          {
            type: 'button',
            key: `f:${id}`,
            className: `hcs-sess hcs-sess--fav${current ? ' hcs-sess--current' : ''}`,
            title: info.title || 'Chat',
            onClick: () => openSession(id)
          },
          React.createElement('span', { className: 'hcs-sess-star', 'aria-hidden': 'true' }, '★'),
          React.createElement('span', { className: 'hcs-sess-title' }, info.title || 'Chat')
        )
      )
    }
  }
  if (error) {
    body.push(React.createElement('div', { className: 'hcs-map-empty', key: 'err' }, t('map.error')))
  } else if (!rows) {
    body.push(React.createElement('div', { className: 'hcs-map-empty', key: 'loading' }, t('map.loading')))
  } else if (!rows.length) {
    body.push(React.createElement('div', { className: 'hcs-map-empty', key: 'empty' }, t('map.empty')))
  } else {
    for (const row of rows) {
      const expanded = openId === row.id
      const sessions = more[row.id] || row.sessions
      body.push(
        React.createElement(
          'button',
          {
            type: 'button',
            key: `p:${row.id}`,
            className: 'hcs-proj-row',
            onClick: () => toggle(row.id),
            'aria-expanded': expanded
          },
          React.createElement('span', { className: 'hcs-proj-caret' }, expanded ? '▾' : '▸'),
          React.createElement('span', {
            className: 'hcs-proj-dot',
            style: row.color ? { background: row.color } : { background: colorForProject(row.id) }
          }),
          React.createElement('span', { className: 'hcs-proj-name' }, row.label),
          React.createElement('span', { className: 'hcs-proj-count' }, String(row.count))
        )
      )
      if (!expanded) {
        continue
      }
      if (loadingMore === row.id) {
        body.push(React.createElement('div', { className: 'hcs-map-empty', key: `l:${row.id}` }, t('map.loading')))
      }
      for (const session of sessions.slice(0, 60)) {
        const current = Boolean(currentId) && (session.id === currentId || session.id.startsWith(currentId))
        body.push(
          React.createElement(
            'button',
            {
              type: 'button',
              key: `s:${row.id}:${session.id}`,
              className: `hcs-sess${current ? ' hcs-sess--current' : ''}`,
              title: session.title,
              onClick: () => openSession(session.id)
            },
            React.createElement('span', { className: 'hcs-sess-title' }, session.title),
            React.createElement(
              'span',
              { className: 'hcs-sess-age' },
              current ? t('map.current') : shortAge(session.lastActive)
            )
          )
        )
      }
    }
  }

  return React.createElement(
    'div',
    { className: 'hcs-map', role: 'dialog', 'aria-label': t('map.title') },
    React.createElement(
      'div',
      { className: 'hcs-map-head' },
      React.createElement('span', null, t('map.title')),
      React.createElement(
        'button',
        {
          type: 'button',
          className: 'hcs-map-close',
          'aria-label': t('map.close'),
          title: t('map.close'),
          onClick: () => $mapOpen.set(false)
        },
        '✕'
      )
    ),
    React.createElement('div', { className: 'hcs-map-body' }, ...body)
  )
}

// ── the chat rail (chat.overlay) ──────────────────────────────────────────

const $noSession = atom(null)

function Rail() {
  const chat = useChatOverlay()
  const settings = useValue($settings)
  const mapOpen = useValue($mapOpen)
  const currentId = useValue(host.state?.focusedStoredSessionId || $noSession)
  const t = usePluginI18n(ID)
  const rootRef = React.useRef(null)

  React.useEffect(() => {
    const root = rootRef.current
    if (!root || typeof document === 'undefined' || !settings.enabled) {
      return undefined
    }
    // A chat switch empties the transcript for a frame or two: never give up
    // on the first miss, re-probe until the scroller is there (or the chat
    // geometry changes and this effect runs again).
    let rail = null
    let scroller = null
    let timer = 0
    let tries = 0

    const detach = () => {
      if (rail) {
        rail.destroy()
        rail = null
      }
      if (scroller) {
        scroller.removeAttribute('data-hcs-scroller')
        scroller = null
      }
      root.closest?.('[data-chat-surface]')?.removeAttribute('data-hcs-rail-active')
    }

    const attach = () => {
      timer = 0
      const surface = typeof root.closest === 'function' ? root.closest('[data-chat-surface]') : null
      const found = findScroller(surface, chat.height || 400)
      if (!found) {
        if (tries++ < 60) {
          timer = window.setTimeout(attach, 250)
        }
        return
      }
      scroller = found
      rail = createRail({
        doc: root.ownerDocument || document,
        container: root,
        scroller,
        t,
        getMarks: settings.markers ? target => collectMarks(target) : () => []
      })
      scroller.setAttribute('data-hcs-scroller', '')
      if (settings.hideCoreTimeline) {
        surface?.setAttribute('data-hcs-rail-active', '')
      }
    }

    attach()

    return () => {
      if (timer) window.clearTimeout(timer)
      detach()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat.width, chat.height, settings.enabled, settings.markers, settings.hideCoreTimeline])

  return React.createElement(
    'div',
    { className: 'hcs-root', ref: rootRef, 'data-hcs-root': '' },
    React.createElement(
      'button',
      {
        type: 'button',
        className: 'hcs-mapbtn',
        title: t('map.open'),
        'aria-label': t('map.open'),
        onClick: () => $mapOpen.set(!$mapOpen.get())
      },
      React.createElement('span', { 'aria-hidden': 'true' }, '☰')
    ),
    mapOpen ? React.createElement(ChatMap, { t, currentId }) : null
  )
}

// ── the middle-pane rail ──────────────────────────────────────────────────

/** One rail per middle-pane list. Reconciles on a timer because the list is
 *  remounted by the app (project drill-in, section collapse, sort changes). */
// ── bookmarks: visited-chat history + favourites ──────────────────────────

const NAV_STORE_KEY = 'nav.v1'
const NAV_HISTORY_MAX = 40

/** Favourited chats, newest first. Shared so the map panel can re-render. */
export const $favorites = atom({})

export function titleForSession(id) {
  try {
    if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
      const ids = [id]
      try {
        const live = host.state?.focusedSessionId?.get?.()
        if (live && live !== id) {
          ids.push(live)
        }
      } catch {}
      const anchors = Array.from(document.querySelectorAll('[data-hcs-row]'))
      for (const want of ids) {
        for (const el of anchors) {
          const rowId = el.getAttribute('data-hcs-row') || ''
          if (!rowId || !(rowId === want || rowId.startsWith(want) || want.startsWith(rowId))) {
            continue
          }
          const row = typeof el.closest === 'function' ? el.closest('button') : null
          const line = String((row && row.innerText) || el.textContent || '').split('\n').map(part => part.trim()).find(Boolean)
          if (line) {
            return line.slice(0, 90)
          }
        }
      }
      // The portal sidebar rows carry legacy ids, so the chat header is the
      // reliable title while a chat is open.
      for (const sel of ['header', '[data-slot="chat-header"]']) {
        const el = document.querySelector(sel)
        const line = String((el && el.innerText) || '').split('\n').map(part => part.trim()).find(Boolean)
        if (line && line.length < 90 && line !== 'Hermes' && line !== 'Chats') {
          return line
        }
      }
    }
  } catch {
    // no DOM (tests) — fall through
  }
  return 'Chat'
}

export function createBookmarks(ctx, deps = {}) {
  let store = { history: [], index: -1, favorites: {} }
  try {
    const saved = ctx?.storage?.get?.(NAV_STORE_KEY, null)
    if (saved && Array.isArray(saved.history)) {
      store = { history: saved.history, index: Number.isInteger(saved.index) ? saved.index : saved.history.length - 1, favorites: saved.favorites || {} }
    }
  } catch {
    // a broken store must not stop the buttons
  }
  const listeners = new Set()
  const currentId = () => {
    if (typeof deps.currentId === 'function') {
      return deps.currentId()
    }
    try {
      return host.state?.focusedStoredSessionId?.get?.() || ''
    } catch {
      return ''
    }
  }
  const open = deps.open || (id => host.openSession(id))
  const titleOf = deps.titleOf || titleForSession
  const save = () => {
    try {
      ctx?.storage?.set?.(NAV_STORE_KEY, store)
    } catch {}
  }
  const notify = () => {
    for (const fn of listeners) {
      try {
        fn()
      } catch {}
    }
  }
  const publish = () => {
    try {
      $favorites.set({ ...store.favorites })
    } catch {}
    notify()
  }

  const sync = () => {
    const id = currentId()
    const top = store.history[store.index]
    if (id && top && top.id === id) {
      if (top.title === 'Chat') {
        const better = titleOf(id)
        if (better && better !== 'Chat') {
          top.title = better
          save()
          notify()
        }
      }
      return
    }
    if (!id) {
      return
    }
    const cut = store.history.slice(0, store.index + 1)
    cut.push({ id, title: titleOf(id) })
    while (cut.length > NAV_HISTORY_MAX) {
      cut.shift()
    }
    store.history = cut
    store.index = cut.length - 1
    save()
    notify()
  }

  const go = delta => {
    const next = store.index + delta
    if (next < 0 || next >= store.history.length) {
      return false
    }
    store.index = next
    save()
    notify()
    try {
      void Promise.resolve(open(store.history[next].id))
    } catch {}
    return true
  }

  const toggleFavorite = id => {
    const target = id || currentId()
    if (!target) {
      return false
    }
    const favs = { ...store.favorites }
    if (favs[target]) {
      delete favs[target]
    } else {
      favs[target] = { title: titleOf(target), at: Date.now() }
    }
    store.favorites = favs
    save()
    publish()
    return Boolean(favs[target])
  }

  sync()

  return {
    sync,
    back: () => go(-1),
    forward: () => go(1),
    toggleFavorite,
    canBack: () => store.index > 0,
    canForward: () => store.index >= 0 && store.index < store.history.length - 1,
    isFavorite: id => Boolean(store.favorites[id || currentId()]),
    favorites: () => ({ ...store.favorites }),
    history: () => ({ list: store.history.slice(), index: store.index }),
    subscribe: fn => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    }
  }
}

export function createSidebarRail(ctx, translate, showAll, shrink, bookmarks) {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return { start: () => () => {} }
  }
  let mounted = null

  const teardown = () => {
    if (!mounted) {
      return
    }
    showAll?.stop?.()
    shrink?.stop?.()
    mounted.unsubNav?.()
    mounted.rail.destroy()
    mounted.container.remove()
    if (mounted.prevPosition !== null) {
      mounted.parent.style.position = mounted.prevPosition
    }
    mounted.scroller.removeAttribute('data-hcs-scroller')
    mounted = null
  }

  const mountFor = scroller => {
    let parent = scroller.parentElement
    while (parent && typeof getComputedStyle === 'function' && getComputedStyle(parent).display === 'contents') {
      parent = parent.parentElement
    }
    if (!parent) {
      return
    }
    let prevPosition = null
    if (typeof getComputedStyle === 'function' && getComputedStyle(parent).position === 'static') {
      prevPosition = parent.style.position
      parent.style.position = 'relative'
    }
    const container = document.createElement('div')
    container.className = 'hcs-root hcs-side-root'
    parent.appendChild(container)
    scroller.setAttribute('data-hcs-scroller', '')
    const rail = createRail({
      doc: document,
      container,
      scroller,
      t: translate,
      getMarks: target =>
        collectSidebarMarks(
          target,
          host.state?.focusedStoredSessionId?.get?.() || '',
          $settings.get().markers ? MAX_MARKS : 0
        ),
      markLabel: mark => {
        if (mark.kind === 'project') {
          return firstLine(mark.el?.innerText || mark.el?.textContent || '', 90)
        }
        const row = typeof mark.el?.closest === 'function' ? mark.el.closest('button') : null
        return firstLine((row || mark.el)?.innerText || mark.el?.textContent || '', 110)
      }
    })
    const actions = document.createElement('div')
    actions.className = 'hcs-sidebtns'
    // The list parent can be taller than the visible scroller (footer rows sit
    // under it), so pin the button row to the scroller's own bottom edge.
    const placeActions = () => {
      try {
        const c = container.getBoundingClientRect()
        const r = scroller.getBoundingClientRect()
        const gap = Math.max(0, Math.round(c.bottom - r.bottom))
        actions.style.bottom = `${gap + 7}px`
      } catch {}
    }
    const makeAction = (idle, tipKey, controller) => {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'hcs-sidebtn'
      btn.textContent = idle
      btn.title = translate(tipKey)
      btn.setAttribute('aria-label', translate(tipKey))
      btn.addEventListener('click', () => {
        if (!controller) {
          return
        }
        if (controller.isRunning()) {
          controller.stop()
          return
        }
        void controller.run(busy => {
          if (!btn.isConnected) {
            return
          }
          if (busy) {
            btn.dataset.busy = 'true'
            btn.textContent = '…'
          } else {
            delete btn.dataset.busy
            btn.textContent = idle
          }
        })
      })
      actions.appendChild(btn)
      return btn
    }
    const navBtn = (glyph, tipKey, onClick) => {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'hcs-sidebtn hcs-sidebtn--icon'
      btn.textContent = glyph
      btn.title = translate(tipKey)
      btn.setAttribute('aria-label', translate(tipKey))
      btn.addEventListener('click', onClick)
      actions.appendChild(btn)
      return btn
    }
    let unsubNav = null
    if (bookmarks) {
      const backBtn = navBtn('‹', 'nav.back', () => bookmarks.back())
      const fwdBtn = navBtn('›', 'nav.forward', () => bookmarks.forward())
      const favBtn = navBtn('☆', 'nav.fav', () => bookmarks.toggleFavorite())
      backBtn.dataset.role = 'back'
      fwdBtn.dataset.role = 'forward'
      favBtn.dataset.role = 'fav'
      const paintNav = () => {
        if (!favBtn.isConnected) {
          return
        }
        backBtn.disabled = !bookmarks.canBack()
        fwdBtn.disabled = !bookmarks.canForward()
        const on = bookmarks.isFavorite()
        favBtn.textContent = on ? '★' : '☆'
        favBtn.dataset.on = on ? 'true' : 'false'
        favBtn.title = translate(on ? 'nav.fav.off' : 'nav.fav')
      }
      paintNav()
      unsubNav = bookmarks.subscribe(paintNav)
    }
    makeAction('ALL', 'showall.tip', showAll)
    makeAction('SHRINK', 'shrink.tip', shrink)
    container.appendChild(actions)
    placeActions()
    mounted = { scroller, container, rail, parent, prevPosition, unsubNav, placeActions }
  }

  const reconcile = () => {
    try {
      const settings = $settings.get()
      if (!settings.enabled || !settings.sidebar) {
        teardown()
        return
      }
      const scroller = findSidebarScroller()
      if (!scroller) {
        teardown()
        return
      }
      if (mounted && mounted.scroller === scroller && mounted.container.isConnected) {
        mounted.rail.relayout()
        mounted.placeActions?.()
        return
      }
      teardown()
      mountFor(scroller)
    } catch {
      // A layout the app has halfway torn down must never take the plugin with it.
    }
  }

  return {
    start: () => {
      reconcile()
      const timer = window.setInterval(reconcile, SIDEBAR_POLL_MS)
      return () => {
        window.clearInterval(timer)
        teardown()
      }
    }
  }
}

// ── copy ──────────────────────────────────────────────────────────────────

const BUNDLES = {
  en: {
    'map.open': 'Projects and chats map',
    'map.title': 'Projects & chats',
    'map.close': 'Close',
    'map.current': 'here',
    'map.empty': 'No chats yet',
    'map.loading': 'Loading…',
    'map.error': 'Could not load the chat list',
    'rail.label': 'Scrollbar — drag, click or use the arrow keys',
    'rail.jump': 'Click to jump here',
    'role.user': 'You',
    'role.assistant': 'Hermes',
    'role.system': 'System',
    'role.error': 'Error',
    'role.project': 'Project',
    'role.session': 'Chat',
    'showall.tip': 'Show every chat — click again to stop',
    'shrink.tip': 'Fold every chat back to titles',
    'nav.back': 'Back to the previous chat',
    'nav.forward': 'Forward to the next chat',
    'nav.fav': 'Bookmark this chat',
    'nav.fav.off': 'Remove bookmark',
    'fav.heading': 'Bookmarked chats'
  },
  zh: {
    'map.open': '项目与对话地图',
    'map.title': '项目与对话',
    'map.close': '关闭',
    'map.current': '当前',
    'map.empty': '还没有对话',
    'map.loading': '加载中…',
    'map.error': '读取对话列表失败',
    'rail.label': '滚动条 —— 可拖动、点击或用方向键',
    'rail.jump': '点击跳到这里',
    'role.user': '你',
    'role.assistant': 'Hermes',
    'role.system': '系统',
    'role.error': '错误',
    'role.project': '项目',
    'role.session': '对话',
    'showall.tip': '显示全部对话 —— 再按一次停',
    'shrink.tip': '收起全部对话，只剩标题',
    'nav.back': '回到上一个对话',
    'nav.forward': '前往下一个对话',
    'nav.fav': '收藏此对话',
    'nav.fav.off': '取消收藏',
    'fav.heading': '已收藏的对话'
  },
  'zh-hant': {
    'map.open': '專案與對話地圖',
    'map.title': '專案與對話',
    'map.close': '關閉',
    'map.current': '當前',
    'map.empty': '未有對話',
    'map.loading': '載入中…',
    'map.error': '讀取對話清單失敗',
    'rail.label': '滾動條 —— 可拖動、點擊或用方向鍵',
    'rail.jump': '點擊跳到這裏',
    'role.user': '你',
    'role.assistant': 'Hermes',
    'role.system': '系統',
    'role.error': '錯誤',
    'role.project': '專案',
    'role.session': '對話',
    'showall.tip': '顯示全部對話 —— 再按一次停',
    'shrink.tip': '收起全部對話，只剩標題',
    'nav.back': '返去上一個對話',
    'nav.forward': '去下一個對話',
    'nav.fav': '收藏呢個對話',
    'nav.fav.off': '取消收藏',
    'fav.heading': '已收藏嘅對話'
  },
  ja: {
    'map.open': 'プロジェクトとチャットのマップ',
    'map.title': 'プロジェクトとチャット',
    'map.close': '閉じる',
    'map.current': '現在',
    'map.empty': 'チャットはまだありません',
    'map.loading': '読み込み中…',
    'map.error': 'チャット一覧を読み込めませんでした',
    'rail.label': 'スクロールバー — ドラッグ、クリック、矢印キー',
    'rail.jump': 'クリックでここへ移動',
    'role.user': 'あなた',
    'role.assistant': 'Hermes',
    'role.system': 'システム',
    'role.error': 'エラー',
    'role.project': 'プロジェクト',
    'role.session': 'チャット',
    'showall.tip': 'すべてのチャットを表示 — もう一度押すと停止',
    'shrink.tip': 'すべてのチャットを畳んでタイトルだけにする',
    'nav.back': '前のチャットへ戻る',
    'nav.forward': '次のチャットへ進む',
    'nav.fav': 'このチャットをブックマーク',
    'nav.fav.off': 'ブックマークを解除',
    'fav.heading': 'ブックマークしたチャット'
  },
  es: {
    'map.open': 'Mapa de proyectos y chats',
    'map.title': 'Proyectos y chats',
    'map.close': 'Cerrar',
    'map.current': 'aquí',
    'map.empty': 'Aún no hay chats',
    'map.loading': 'Cargando…',
    'map.error': 'No se pudo cargar la lista de chats',
    'rail.label': 'Barra de desplazamiento: arrastra, haz clic o usa las flechas',
    'rail.jump': 'Haz clic para saltar aquí',
    'role.user': 'Tú',
    'role.assistant': 'Hermes',
    'role.system': 'Sistema',
    'role.error': 'Error',
    'role.project': 'Proyecto',
    'role.session': 'Chat',
    'showall.tip': 'Mostrar todos los chats — pulsa otra vez para parar',
    'shrink.tip': 'Plegar todos los chats a solo los títulos',
    'nav.back': 'Volver al chat anterior',
    'nav.forward': 'Ir al siguiente chat',
    'nav.fav': 'Marcar este chat',
    'nav.fav.off': 'Quitar marcador',
    'fav.heading': 'Chats marcados'
  },
  fr: {
    'map.open': 'Carte des projets et chats',
    'map.title': 'Projets et chats',
    'map.close': 'Fermer',
    'map.current': 'ici',
    'map.empty': 'Aucun chat pour le moment',
    'map.loading': 'Chargement…',
    'map.error': 'Impossible de charger la liste des chats',
    'rail.label': 'Barre de défilement : glisser, cliquer ou flèches',
    'rail.jump': 'Cliquer pour aller ici',
    'role.user': 'Vous',
    'role.assistant': 'Hermes',
    'role.system': 'Système',
    'role.error': 'Erreur',
    'role.project': 'Projet',
    'role.session': 'Chat',
    'showall.tip': 'Afficher tous les chats — recliquer pour arrêter',
    'shrink.tip': 'Replier tous les chats aux titres seuls',
    'nav.back': 'Revenir au chat précédent',
    'nav.forward': 'Aller au chat suivant',
    'nav.fav': 'Marquer ce chat',
    'nav.fav.off': 'Retirer le marqueur',
    'fav.heading': 'Chats marqués'
  },
  de: {
    'map.open': 'Karte der Projekte und Chats',
    'map.title': 'Projekte & Chats',
    'map.close': 'Schließen',
    'map.current': 'hier',
    'map.empty': 'Noch keine Chats',
    'map.loading': 'Lädt…',
    'map.error': 'Chat-Liste konnte nicht geladen werden',
    'rail.label': 'Scrollleiste: ziehen, klicken oder Pfeiltasten',
    'rail.jump': 'Klicken, um hierher zu springen',
    'role.user': 'Du',
    'role.assistant': 'Hermes',
    'role.system': 'System',
    'role.error': 'Fehler',
    'role.project': 'Projekt',
    'role.session': 'Chat',
    'showall.tip': 'Alle Chats anzeigen — erneut klicken zum Stoppen',
    'shrink.tip': 'Alle Chats auf die Titel zuklappen',
    'nav.back': 'Zum vorherigen Chat zurück',
    'nav.forward': 'Zum nächsten Chat',
    'nav.fav': 'Diesen Chat merken',
    'nav.fav.off': 'Lesezeichen entfernen',
    'fav.heading': 'Gemerkte Chats'
  }
}

/** Locale for this plugin's own copy (the app's i18n lookup is not part of
 *  the plugin SDK surface for the imperative side, so resolve from the
 *  document language and fall back to English). */
export function detectLocale(lang) {
  const code = String(lang || (typeof document !== 'undefined' && document.documentElement?.lang) || (typeof navigator !== 'undefined' && navigator.language) || 'en').toLowerCase()
  if (code.startsWith('zh')) {
    return code.includes('hant') || code.includes('-tw') || code.includes('-hk') || code.includes('-mo') ? 'zh-hant' : 'zh'
  }
  for (const prefix of ['ja', 'es', 'fr', 'de']) {
    if (code.startsWith(prefix)) {
      return prefix
    }
  }
  return 'en'
}

export function translateKey(key, lang) {
  const locale = detectLocale(lang)
  return BUNDLES[locale]?.[key] ?? BUNDLES.en[key] ?? key
}

// ── settings ──────────────────────────────────────────────────────────────

function readSettings(ctx) {
  let saved = null
  try {
    saved = ctx.storage.get(STORE_KEY, null)
  } catch {
    saved = null
  }
  const pick = (key, fallback) => (typeof saved?.[key] === 'boolean' ? saved[key] : fallback)
  $settings.set({
    enabled: pick('enabled', DEFAULTS.enabled),
    markers: pick('markers', DEFAULTS.markers),
    hideCoreTimeline: pick('hideCoreTimeline', DEFAULTS.hideCoreTimeline),
    sidebar: pick('sidebar', DEFAULTS.sidebar)
  })
}

function patchSettings(ctx, patch) {
  const next = { ...$settings.get(), ...patch }
  $settings.set(next)
  try {
    ctx.storage.set(STORE_KEY, next)
  } catch {
    // Storage unavailable — the toggle still applies for this session.
  }
}

/** The zero-size anchor parked in every sidebar chat row (sessionRow.leading):
 *  it is what the middle-pane rail measures rows with. */
function RowAnchor({ sessionId }) {
  return React.createElement('span', {
    className: 'hcs-row-anchor',
    'data-hcs-row': sessionId || '',
    'aria-hidden': 'true'
  })
}

export default {
  id: ID,
  name: 'Chat Scrollbar & Chats Map (Hermes Desktop)',
  description:
    'Hermes Desktop plugin: always-visible VS Code style scrollbars for the chat and for the middle Chats pane (projects + conversations), with per-project colour ticks, turn markers, hover previews, click-to-jump and a Projects & chats map. The built-in scrollbar thumb is transparent until you hover the scroller, so long chats and lists look like they cannot be scrolled; these rails keep the position visible at all times.',
  defaultEnabled: true,
  register(ctx) {
    readSettings(ctx)
    try {
      ensureStyle()
    } catch {
      // A missing style node must never take the rail down.
    }
    try {
      ctx.i18n?.register(BUNDLES)
    } catch {
      // Copy falls back to the raw keys.
    }

    const translate = key => translateKey(key)

    ctx.register({
      id: 'rail',
      area: CHAT_OVERLAY_AREA,
      render: () => React.createElement(Rail)
    })

    ctx.register({
      id: 'row-anchor',
      area: SESSION_ROW_AREAS.leading,
      data: {
        render: ({ sessionId }) => React.createElement(RowAnchor, { sessionId })
      }
    })

    ctx.register({
      id: 'toggle-rail',
      area: PALETTE_AREA,
      data: {
        id: 'chat-scrollbar.toggle',
        label: 'Chat scrollbar rail: on / off',
        keywords: ['scrollbar', 'scroll', 'rail', 'chat'],
        detail: () => ($settings.get().enabled ? 'on' : 'off'),
        detailVariant: 'state',
        keepOpen: true,
        run: () => patchSettings(ctx, { enabled: !$settings.get().enabled })
      }
    })

    ctx.register({
      id: 'toggle-sidebar',
      area: PALETTE_AREA,
      data: {
        id: 'chat-scrollbar.sidebar',
        label: 'Chats list scrollbar rail: on / off',
        keywords: ['scrollbar', 'scroll', 'rail', 'sidebar', 'projects', 'chats'],
        detail: () => ($settings.get().sidebar ? 'on' : 'off'),
        detailVariant: 'state',
        keepOpen: true,
        run: () => patchSettings(ctx, { sidebar: !$settings.get().sidebar })
      }
    })

    ctx.register({
      id: 'toggle-markers',
      area: PALETTE_AREA,
      data: {
        id: 'chat-scrollbar.markers',
        label: 'Scrollbar markers on / off',
        keywords: ['scrollbar', 'markers', 'turns', 'chat'],
        detail: () => ($settings.get().markers ? 'on' : 'off'),
        detailVariant: 'state',
        keepOpen: true,
        run: () => patchSettings(ctx, { markers: !$settings.get().markers })
      }
    })

    ctx.register({
      id: 'open-map',
      area: PALETTE_AREA,
      data: {
        id: 'chat-scrollbar.map',
        label: 'Open the Projects & chats map',
        keywords: ['map', 'projects', 'chats', 'sessions', 'navigate'],
        run: () => $mapOpen.set(true)
      }
    })

    const showAll = createShowAll()
    const shrink = createShrink()
    const bookmarks = createBookmarks(ctx)
    ctx.register({
      id: 'nav-back',
      area: PALETTE_AREA,
      data: {
        id: 'chat-scrollbar.back',
        label: 'Go back to the previous chat',
        keywords: ['back', 'history', 'previous', 'chat'],
        run: () => bookmarks.back()
      }
    })
    ctx.register({
      id: 'nav-forward',
      area: PALETTE_AREA,
      data: {
        id: 'chat-scrollbar.forward',
        label: 'Go forward to the next chat',
        keywords: ['forward', 'history', 'next', 'chat'],
        run: () => bookmarks.forward()
      }
    })
    ctx.register({
      id: 'nav-fav',
      area: PALETTE_AREA,
      data: {
        id: 'chat-scrollbar.fav',
        label: 'Bookmark this chat (favourite)',
        keywords: ['bookmark', 'favourite', 'favorite', 'star', 'chat'],
        run: () => bookmarks.toggleFavorite()
      }
    })
    try {
      const sessionAtom = host.state?.focusedStoredSessionId
      if (sessionAtom && typeof sessionAtom.subscribe === 'function') {
        const stopWatch = sessionAtom.subscribe(() => bookmarks.sync())
        if (typeof ctx.onDispose === 'function') {
          ctx.onDispose(stopWatch)
        }
      }
    } catch {
      // no session atom: the buttons still work, history just stays empty
    }
    ctx.register({
      id: 'show-all',
      area: PALETTE_AREA,
      data: {
        id: 'chat-scrollbar.showall',
        label: 'Show all chats in the Chats list',
        keywords: ['show all', 'chats', 'load all', 'expand', 'sidebar'],
        run: () => void showAll.run()
      }
    })
    ctx.register({
      id: 'shrink-all',
      area: PALETTE_AREA,
      data: {
        id: 'chat-scrollbar.shrink',
        label: 'Collapse all chats in the Chats list',
        keywords: ['shrink', 'collapse', 'chats', 'fold', 'sidebar'],
        run: () => void shrink.run()
      }
    })

    // Middle-pane rail manager: lifetime tied to the plugin, not to a render.
    try {
      const manager = createSidebarRail(ctx, translate, showAll, shrink, bookmarks)
      const stop = manager.start()
      if (typeof ctx.onDispose === 'function') {
        ctx.onDispose(stop)
      }
    } catch {
      // The chat rail and the map keep working without the middle-pane rail.
    }
  }
}
