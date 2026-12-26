/**
 * Node harness for chat-scrollbar: pure helpers, register() surface and the
 * React tree the plugin renders (with stub @hermes/plugin-sdk + react).
 *
 *   node tests/plugin.test.mjs
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SOURCE = path.resolve(HERE, '..', 'desktop', 'plugin.js')

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-scrollbar-test-'))
const stub = (rel, body) => {
  const file = path.join(tmp, 'node_modules', rel)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, body)
}

stub('@hermes/plugin-sdk/package.json', JSON.stringify({ name: '@hermes/plugin-sdk', type: 'module', main: 'index.js' }))
stub(
  '@hermes/plugin-sdk/index.js',
  `
export const __calls = []
export const __bundles = {}
export const PALETTE_AREA = 'palette'
export const CHAT_OVERLAY_AREA = 'chat.overlay'
export const SESSION_ROW_AREAS = { leading: 'sessionRow.leading', trailing: 'sessionRow.trailing' }
export const atom = initial => {
  let value = initial
  return { get: () => value, set: next => { value = typeof next === 'function' ? next(value) : next }, subscribe: () => () => {} }
}
export const useValue = value => (value && typeof value.get === 'function' ? value.get() : value)
export const useChatOverlay = () => ({ width: 900, height: 700, sessionId: 'runtime-1', focused: true })
export const usePluginI18n = id => key => (__bundles.en && __bundles.en[key]) || key
export const haptic = () => {}
export const host = {
  state: {},
  request: async (method, params) => { __calls.push({ method, params }); return __responses[method] ? __responses[method](params) : {} },
  openSession: async id => { __calls.push({ method: 'host.openSession', params: id }) },
  notify: () => {},
  navigate: () => {}
}
export const __responses = {}
`
)

stub(
  'react/package.json',
  JSON.stringify({
    name: 'react',
    type: 'module',
    main: 'index.js',
    exports: { '.': './index.js', './jsx-runtime': './jsx-runtime/index.js' }
  })
)
stub(
  'react/index.js',
  `
let cells = [], effects = [], idx = 0
export const __reset = () => { cells = []; effects = []; idx = 0 }
export const __begin = () => { idx = 0 }
export const __pending = () => effects.slice()
export const __clearEffects = () => { effects = [] }
export function useRef(initial) {
  const i = idx++
  if (!(i in cells)) cells[i] = { current: initial }
  return cells[i]
}
export function useState(initial) {
  const i = idx++
  if (!(i in cells)) cells[i] = typeof initial === 'function' ? initial() : initial
  return [cells[i], next => { cells[i] = typeof next === 'function' ? next(cells[i]) : next }]
}
export function useEffect(fn, deps) {
  const i = idx++
  const prev = cells[i]
  const same = prev && deps && prev.deps && deps.length === prev.deps.length && deps.every((d, n) => Object.is(d, prev.deps[n]))
  if (same) return
  cells[i] = { deps }
  effects.push(fn)
}
export function useMemo(fn) { return fn() }
export function useCallback(fn) { return fn }
export function createElement(type, props, ...children) {
  const flat = children.length ? children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false) : []
  return { type, props: { ...(props || {}), children: flat } }
}
const React = { useRef, useState, useEffect, useMemo, useCallback, createElement }
export default React
`
)
stub('react/jsx-runtime/index.js', `export const jsx = (t, p) => ({ type: t, props: p || {} })\nexport const jsxs = jsx\n`)

const work = path.join(tmp, 'plugin.js')
fs.copyFileSync(SOURCE, work)

const sdk = await import(pathToFileURL(path.join(tmp, 'node_modules/@hermes/plugin-sdk/index.js')).href)
const react = await import(pathToFileURL(path.join(tmp, 'node_modules/react/index.js')).href)
const plugin = (await import(pathToFileURL(work).href)).default

let failures = 0
const check = (name, condition, extra = '') => {
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}${condition ? '' : ' ' + extra}`)
  if (!condition) failures++
}

// ── pure helpers ──────────────────────────────────────────────────────────
const T = await import(pathToFileURL(work).href)

{
  const m = T.thumbMetrics(1000, 500, 2000, 0)
  check('thumb: proportional height', m.scrollable && m.height === 250 && m.top === 0 && m.ratio === 0)
  const half = T.thumbMetrics(1000, 500, 2000, 750)
  check('thumb: mid scroll lands at maxTop/2', half.top === 375 && half.ratio === 0.5)
  check('thumb: not scrollable when content fits', T.thumbMetrics(1000, 800, 700, 0).scrollable === false)
  const tiny = T.thumbMetrics(1000, 10, 100000, 0)
  check('thumb: minimum thumb height', tiny.height === 30)
  check('railY round trip', Math.abs(T.railYToScrollTop(375, 1000, 500, 2000, 250) - 750) < 1e-6)
  check('railY clamps above/below', T.railYToScrollTop(-50, 1000, 500, 2000, 250) === 0 && T.railYToScrollTop(9999, 1000, 500, 2000, 250) === 1500)
  check('contentFrac clamps', T.contentFrac(2000, 2000) === 1 && T.contentFrac(-10, 2000) === 0)
  check('previewText collapses whitespace', T.previewText('  a\n\n b\tc  ') === 'a b c')
  check('previewText truncates with ellipsis', T.previewText('x'.repeat(400)).length === 320)
  const now = 1_700_000_000_000
  check('shortAge now', T.shortAge(now - 5000, now) === 'now')
  check('shortAge minutes', T.shortAge(now - 5 * 60_000, now) === '5m')
  check('shortAge hours', T.shortAge(now - 3 * 3600_000, now) === '3h')
  check('shortAge days', T.shortAge(now - 9 * 86400_000, now) === '9d')
}

{
  const payload = {
    projects: [
      {
        id: 'p1',
        label: 'Sixth automation',
        color: '#22c55e',
        sessionCount: 11,
        previewSessions: [
          { id: 's1', title: 'first chat', last_active: 1_700_000_000 },
          { id: 's2', title: 'second chat', last_active: 1_699_000_000 }
        ]
      },
      { id: 'home', label: 'Home', isNoProject: true, sessionCount: 2, previewSessions: [{ id: 'h1', title: 'unfiled' }] }
    ]
  }
  const rows = T.normalizeTree(payload)
  check('tree: two rows', rows.length === 2)
  check('tree: count + hasMore', rows[0].count === 11 && rows[0].hasMore === true && rows[0].sessions.length === 2)
  check('tree: seconds become ms', rows[0].sessions[0].lastActive === 1_700_000_000_000)
  check('tree: home bucket flagged', rows[1].home === true)
  check('tree: null payload is safe', T.normalizeTree(null).length === 0)

  const flat = T.flattenSessions({
    id: 'p1',
    previewSessions: [{ id: 's1', title: 'first chat', last_active: 3000 }],
    repos: [{ lanes: [{ sessions: [{ id: 's2', title: 'deep chat', last_active: 1000 }, { id: 's1', title: 'dup', last_active: 3000 }] }] }]
  })
  check('flatten: nested sessions found + deduped', flat.length === 2 && flat[0].id === 's1' && flat[1].id === 's2')
}

{
  // middle-pane marks: project rows (own colour) + chat rows (current one lit)
  const proj = { getAttribute: () => 'p9', getClientRects: () => [{}], getBoundingClientRect: () => ({ top: 100, height: 240 }) }
  const rowCur = { getAttribute: () => 's-now', getClientRects: () => [{}], getBoundingClientRect: () => ({ top: 190, height: 0 }) }
  const rowOld = { getAttribute: () => 's-old', getClientRects: () => [{}], getBoundingClientRect: () => ({ top: 420, height: 0 }) }
  const hidden = { getAttribute: () => 's-hidden', getClientRects: () => [], getBoundingClientRect: () => ({ top: 0, height: 0 }) }
  const scroller = {
    scrollTop: 0,
    scrollHeight: 1000,
    getBoundingClientRect: () => ({ top: 0, height: 400, width: 300, right: 300 }),
    querySelectorAll: sel =>
      sel === '[data-sessions-project]' ? [proj] : sel === '[data-hcs-row]' ? [rowCur, rowOld, hidden] : []
  }
  const marks = T.collectSidebarMarks(scroller, 's-now')
  check('sidebar marks: one project + two visible chats', marks.length === 3)
  check('sidebar marks: project tick at its top', Math.abs(marks[0].frac - 0.1) < 1e-6 && marks[0].kind === 'project')
  check('sidebar marks: project gets a palette colour', /^#[0-9a-f]{6}$/i.test(marks[0].color))
  check('sidebar marks: chat tick at row centre', marks[1].kind === 'session' && Math.abs(marks[1].frac - 0.19) < 1e-6)
  check('sidebar marks: current chat lit', marks[1].color === 'current')
  check('sidebar marks: other chat not lit', marks[2].color === '')
  check('sidebar marks: hidden anchors skipped', marks.every(m => m.el !== hidden))
  check('project colour is stable', T.colorForProject('p9') === T.colorForProject('p9'))
  check('project colour comes from the palette', T.PROJECT_PALETTE.includes(T.colorForProject('anything')))
  T.projectColors.set('branded', '#123456')
  check('project colour prefers the backend colour', T.colorForProject('branded') === '#123456')
  check('firstLine takes the label line only', T.firstLine('Hermes USB\n108 chats\nnow') === 'Hermes USB')
  check('firstLine empty-safe', T.firstLine('') === '')
}

{
  // finding the middle-pane scroller from a row we can recognise
  globalThis.getComputedStyle = () => ({ overflowY: 'auto', display: 'block', position: 'static' })
  const listScroller = {
    scrollHeight: 900,
    clientHeight: 300,
    clientWidth: 280,
    textContent: ''
  }
  const rowProbe = { parentElement: listScroller }
  const fakeDoc = {
    querySelector: sel => (sel === '[data-sessions-project]' ? rowProbe : null)
  }
  check('findSidebarScroller: inner scrollable ancestor wins', T.findSidebarScroller(fakeDoc) === listScroller)
  check('findSidebarScroller: no rows means no scroller', T.findSidebarScroller({ querySelector: () => null }) === null)
}

{
  // redesigned (portal) sidebar rows: .portal-project-row + .portal-session-item
  const mk = (text, rect, active) => ({
    textContent: text,
    innerText: text,
    getClientRects: () => [{}],
    getBoundingClientRect: () => rect,
    querySelector: sel => (active && sel === '[aria-current="page"]' ? {} : null)
  })
  const pRow = mk('Hermes USB108', { top: 200, height: 28 })
  const sCur = mk('Scrollbar chat' + String.fromCharCode(10) + 'now', { top: 260, height: 30 }, true)
  const sOld = mk('Old chat' + String.fromCharCode(10) + '2h', { top: 300, height: 30 }, false)
  const scroller = {
    scrollTop: 0,
    scrollHeight: 1000,
    getBoundingClientRect: () => ({ top: 0, height: 400, width: 300, right: 300 }),
    querySelectorAll: sel =>
      sel === '.portal-project-row' ? [pRow] : sel === '.portal-session-item' ? [sCur, sOld] : []
  }
  const marks = T.collectSidebarMarks(scroller, '')
  check('portal marks: 1 project + 2 chats', marks.length === 3)
  check('portal marks: project tick at row centre', Math.abs(marks[0].frac - (214 / 1000)) < 1e-6 && marks[0].kind === 'project')
  check('portal marks: project colour keyed by name', marks[0].color === T.colorForProject('Hermes USB'))
  check('portal marks: active chat lit via aria-current', marks[1].color === 'current' && marks[2].color === '')
  // portal shell also renders the row anchors: projects must still come from the portal rows
  const anchored = {
    getAttribute: () => 'row-1',
    getClientRects: () => [{}],
    getBoundingClientRect: () => ({ top: 320, height: 0 })
  }
  const mixed = {
    scrollTop: 0,
    scrollHeight: 1000,
    getBoundingClientRect: () => ({ top: 0, height: 400, width: 300, right: 300 }),
    querySelectorAll: sel =>
      sel === '.portal-project-row' ? [pRow] : sel === '[data-hcs-row]' ? [anchored] : []
  }
  const mixedMarks = T.collectSidebarMarks(mixed, 'row-1')
  check('portal marks: project + anchored chat both present', mixedMarks.length === 2 && mixedMarks.some(m => m.kind === 'project') && mixedMarks.some(m => m.kind === 'session' && m.color === 'current'))
  const probe = { parentElement: { scrollHeight: 900, clientHeight: 300, clientWidth: 280, parentElement: null } }
  const doc = { querySelector: sel => (sel === '.portal-project-row' ? probe : null) }
  check('findSidebarScroller: portal probe works', T.findSidebarScroller(doc) === probe.parentElement)
}

{
  // adaptive scale: pane size x root font scale, clamped
  check('railScale: a big pane scales up but is capped', T.railScale({ clientWidth: 1600, clientHeight: 1200 }, 16) === 1.25)
  check('railScale: a small pane scales down', T.railScale({ clientWidth: 380, clientHeight: 300 }, 16) < 1)
  check('railScale: a narrow tiled pane stays usable', T.railScale({ clientWidth: 240, clientHeight: 800 }, 16) >= 0.7)
  check('railScale: root font scale (zoom) grows the rail', T.railScale({ clientWidth: 620, clientHeight: 520 }, 20) > T.railScale({ clientWidth: 620, clientHeight: 520 }, 16))
  check('railScale: unknown pane falls back to 1', T.railScale(null, 16) === 1)
}

{
  // show-all: find the load-more control, prefer expanding folded projects first
  const mkBtn = (cls, text, attrs = {}) => ({
    className: cls,
    textContent: text,
    disabled: false,
    getAttribute: name => attrs[name] ?? null,
    click() { this.clicked = (this.clicked || 0) + 1 }
  })
  const more = mkBtn('portal-session-more w-full', 'Load older')
  const scroller = {
    querySelectorAll: sel => (sel === 'button.portal-session-more' ? [more] : [])
  }
  check('findLoadMore: portal load-older button', T.findLoadMore(scroller) === more)

  const ariaMore = mkBtn('', '更多', { 'aria-label': 'Show more chats' })
  check('findLoadMore: aria-label fallback', T.findLoadMore({ querySelectorAll: sel => (sel === 'button' ? [ariaMore] : []) }) === ariaMore)
  const disabled = { ...more, disabled: true }
  check('findLoadMore: disabled button ignored', T.findLoadMore({ querySelectorAll: sel => (sel === 'button.portal-session-more' ? [disabled] : []) }) === null)

  const collapsed = mkBtn('portal-project-row', 'Six automation 11', { 'aria-expanded': 'false' })
  const both = {
    querySelectorAll: sel => {
      if (sel.startsWith('.portal-project-row[aria-expanded')) return [collapsed]
      if (sel === 'button.portal-session-more') return [more]
      if (sel.includes('portal-session-item')) return [{}, {}]
      return []
    }
  }
  const step = T.nextShowAllStep(both)
  check('nextShowAllStep: folded project first', step.kind === 'expand' && step.el === collapsed)
  check('nextShowAllStep: skip list suppresses a no-op step', T.nextShowAllStep(both, new Set([step.sig]))?.kind === 'more')
}

{
  // show-all loop: expand folded projects, click load-more until none remain
  const rows = []
  const collapsed = [{ click() { this.done = true; collapsed.length = 0; rows.push({}, {}) } }]
  let remaining = 2
  const moreBtn = {
    disabled: false,
    textContent: 'Load older',
    getAttribute: () => null,
    click() { remaining -= 1; rows.push({}, {}, {}) }
  }
  let moreClicks = 0
  const scroller = {
    scrollHeight: 900,
    clientHeight: 300,
    clientWidth: 280,
    parentElement: null,
    querySelectorAll: sel => {
      if (sel.startsWith('.portal-project-row[aria-expanded')) return collapsed.filter(() => !collapsed.cleared)
      if (sel === 'button.portal-session-more') return (moreClicks < 2 ? [moreBtn] : [])
      if (sel === 'button' || sel === 'button[class~="group/more"]') return []
      if (sel.includes('portal-session-item')) return rows
      return []
    }
  }
  const origClick = moreBtn.click
  moreBtn.click = function () { moreClicks += 1; origClick.call(this) }
  const showAll = T.createShowAll({ settleMs: 250, root: () => scroller })
  const states = []
  const result = await showAll.run(busy => states.push(busy))
  check('showAll: clicked expand once and load-more twice', moreClicks === 2 && result.steps === 3)
  check('showAll: busy state toggled on and off', states[0] === true && states[states.length - 1] === false)
  check('showAll: rows grew to all loaded chats', rows.length === 8)
}

{
  // shrink: fold every open project row back to titles
  const openRow = (text) => ({
    textContent: text,
    getAttribute: name => (name === 'aria-expanded' ? 'true' : null),
    click() { this.clicked = (this.clicked || 0) + 1 }
  })
  const rows = [openRow('Hermes USB 114'), openRow('Six 11')]
  const scroller = {
    querySelectorAll: sel => (sel.startsWith('.portal-project-row[aria-expanded') ? rows.filter(r => !r.folded) : [])
  }
  const step = T.nextShrinkStep(scroller)
  check('nextShrinkStep: first open project', step.el === rows[0] && step.sig.startsWith('fold:'))
  check('nextShrinkStep: skip list suppresses a no-op fold', T.nextShrinkStep(scroller, new Set([step.sig]))?.el === rows[1])
  // loop: each click folds one row
  const live = rows.map(r => ({ textContent: r.textContent, getAttribute: r.getAttribute, folded: false, click() { this.folded = true } }))
  const scope = { querySelectorAll: sel => (sel.startsWith('.portal-project-row[aria-expanded') ? live.filter(r => !r.folded) : []) }
  const shrink = T.createShrink({ root: () => scope, settleMs: 200 })
  const states = []
  const result = await shrink.run(busy => states.push(busy))
  check('shrink: folds every open project', result.steps === 2 && live.every(r => r.folded))
  check('shrink: busy state toggled', states[0] === true && states[states.length - 1] === false)
}

{
  // copy: our own translator resolves the bundle (ctx.i18n.t is not on the SDK surface)
  check('translateKey: english', T.translateKey('showall.tip', 'en') === 'Show every chat — click again to stop')
  check('translateKey: traditional chinese', T.translateKey('shrink.tip', 'zh-TW') === '收起全部對話，只剩標題')
  check('translateKey: simplified chinese', T.translateKey('shrink.tip', 'zh-CN') === '收起全部对话，只剩标题')
  check('translateKey: japanese', T.translateKey('showall.tip', 'ja-JP').startsWith('すべて'))
  check('translateKey: unknown locale falls back to english', T.translateKey('shrink.tip', 'xx') === 'Fold every chat back to titles')
  check('translateKey: unknown key echoes the key', T.translateKey('nope.nope', 'en') === 'nope.nope')
  check('detectLocale: hk -> zh-hant', T.detectLocale('zh-HK') === 'zh-hant' && T.detectLocale('zh-CN') === 'zh')

  // load-more filter: never a menu button, never "Show less"
  const mk = (label, cls = '') => ({ className: cls, textContent: label, disabled: false, getAttribute: n => (n === 'aria-label' ? label : null) })
  const menu = mk('More options')
  const less = mk('Show less', 'portal-session-more')
  const more = mk('Show more (105)', 'portal-session-more')
  const older = mk('Load older', 'portal-session-more')
  check('findLoadMores: ignores More options menus', T.findLoadMores({ querySelectorAll: sel => (sel === 'button' ? [menu] : []) }).length === 0)
  check('findLoadMores: ignores Show less', T.findLoadMores({ querySelectorAll: sel => (sel === 'button.portal-session-more' ? [less] : []) }).length === 0)
  check('findLoadMores: keeps Show more (N) and Load older', T.findLoadMores({ querySelectorAll: sel => (sel === 'button.portal-session-more' ? [less, more, older] : []) }).length === 2)
}

{
  // bookmarks: visited history + favourites
  const mem = new Map()
  const ctx = { storage: { get: (k, d) => (mem.has(k) ? mem.get(k) : d), set: (k, v) => mem.set(k, JSON.parse(JSON.stringify(v))), remove: k => mem.delete(k) } }
  let current = 's1'
  const opened = []
  const bm = T.createBookmarks(ctx, { currentId: () => current, open: id => { opened.push(id); current = id }, titleOf: id => `Chat ${id}` })
  check('bookmarks: first visit recorded', bm.history().list.length === 1 && bm.history().list[0].id === 's1')
  check('bookmarks: cannot go back yet', bm.canBack() === false && bm.back() === false)
  current = 's2'; bm.sync()
  current = 's3'; bm.sync()
  current = 's3'; bm.sync()
  check('bookmarks: repeat sync does not duplicate', bm.history().list.length === 3)
  check('bookmarks: back moves to previous', bm.back() === true && opened[opened.length - 1] === 's2' && bm.canForward() === true)
  check('bookmarks: forward returns', bm.forward() === true && opened[opened.length - 1] === 's3')
  bm.back(); current = 's9'; bm.sync()
  check('bookmarks: new chat after back truncates the forward branch', bm.history().list.length === 3 && bm.history().list[2].id === 's9' && bm.canForward() === false)
  check('bookmarks: toggle favourite on', bm.toggleFavorite() === true && bm.isFavorite() === true && bm.favorites().s9.title === 'Chat s9')
  check('bookmarks: favourites atom publishes', Object.keys(T.$favorites.get()).includes('s9'))
  check('bookmarks: toggle favourite off', bm.toggleFavorite() === false && bm.isFavorite() === false)
  // persistence round-trip
  let fired = 0
  const unsub = bm.subscribe(() => { fired++ })
  bm.toggleFavorite()
  unsub()
  bm.toggleFavorite()
  check('bookmarks: subscribe receives changes, unsubscribe stops them', fired === 1)
  bm.toggleFavorite()
  const bm2 = T.createBookmarks(ctx, { currentId: () => 's9', open: () => {}, titleOf: id => `Chat ${id}` })
  check('bookmarks: favourites survive a reload', bm2.isFavorite('s9') === true)
}

// ── register() ────────────────────────────────────────────────────────────
const storage = new Map()
const ctx = {
  storage: {
    get: (k, fallback) => (storage.has(k) ? storage.get(k) : fallback),
    set: (k, v) => storage.set(k, v)
  },
  i18n: { register: bundles => Object.assign(sdk.__bundles, bundles) },
  register: contribution => __registrations.push(contribution)
}
const __registrations = []
plugin.register(ctx)
check('register: plugin id', plugin.id === 'chat-scrollbar')
check('register: overlay + row anchor + nine palette commands', __registrations.length === 11)
const overlay = __registrations.find(c => c.area === 'chat.overlay')
check('register: overlay contribution renders', typeof overlay?.render === 'function')
const rowAnchor = __registrations.find(c => c.area === 'sessionRow.leading')
check('register: sidebar row anchor registered', typeof rowAnchor?.data?.render === 'function')
check('register: built-in timeline not touched before mount', __registrations.some(c => c.data?.id === 'chat-scrollbar.toggle'))
check('register: sidebar toggle present', __registrations.some(c => c.data?.id === 'chat-scrollbar.sidebar'))

const toggle = __registrations.find(c => c.data?.id === 'chat-scrollbar.toggle')
before: {
  const beforeState = T.$settings.get().enabled
  toggle.data.run()
  check('palette: toggle flips enabled', T.$settings.get().enabled === !beforeState)
  check('palette: toggle persisted', storage.get('settings.v1')?.enabled === !beforeState)
  toggle.data.run()
  check('palette: toggle flips back', T.$settings.get().enabled === beforeState)
}
check('i18n: english bundle registered', sdk.__bundles.en?.['map.title'] === 'Projects & chats')

// ── render: rail shell + chat map ─────────────────────────────────────────
const seenElements = []
const walk = (node, out) => {
  if (node === null || node === undefined || typeof node === 'boolean') return
  if (typeof node === 'string' || typeof node === 'number') { out.push(String(node)); return }
  if (Array.isArray(node)) { node.forEach(n => walk(n, out)); return }
  if (typeof node !== 'object') return
  if (typeof node.type === 'function') { walk(node.type(node.props), out); return }
  const p = node.props || {}
  if (typeof node.type === 'string') {
    // Attributes are part of the rendered result too: class + ARIA describe the control.
    out.push(`${p.className || ''} ${p.role || ''} ${p['aria-label'] || ''}`)
    seenElements.push(node)
  }
  walk(p.children, out)
}
const findNode = (node, pred) => seenElements.find(el => pred(el) && (!node || true)) || null

sdk.__responses['projects.tree'] = () => ({
  projects: [
    {
      id: 'p1',
      label: 'Sixth automation',
      sessionCount: 11,
      previewSessions: [
        { id: 'sess-current', title: 'current chat title', last_active: 1_700_000_000 },
        { id: 'sess-old', title: 'older chat title', last_active: 1_699_000_000 }
      ]
    }
  ]
})
sdk.host.state = { focusedStoredSessionId: sdk.atom('sess-current') }

const draw = async () => {
  const out = []
  react.__begin()
  walk(overlay.render(), out)
  const queued = react.__pending()
  react.__clearEffects()
  for (const fn of queued) { try { fn() } catch (error) { console.error('effect threw:', error) } }
  await new Promise(resolve => setTimeout(resolve, 20))
  return out
}

react.__reset()
let tree = overlay.render()
react.__begin()
seenElements.length = 0
let out = []
walk(tree, out)
{
  const queued = react.__pending()
  react.__clearEffects()
  for (const fn of queued) { try { fn() } catch (error) { console.error('effect threw:', error) } }
  await new Promise(resolve => setTimeout(resolve, 20))
}
let text = out.join(' | ')
check('render: map button present', text.includes('hcs-mapbtn'), text)
const rootNode = findNode(tree, node => String(node.props?.className || '') === 'hcs-root')
check('render: root overlay present', Boolean(rootNode))
check('render: rail is created by the effect, not the vdom', !findNode(tree, node => String(node.props?.className || '').includes('hcs-rail')))
check('render: map panel closed by default', !text.includes('Projects & chats'))

T.$mapOpen.set(true)
react.__reset()
const drawTree = async () => {
  const local = []
  const t0 = overlay.render()
  react.__begin()
  seenElements.length = 0
  walk(t0, local)
  const queued = react.__pending()
  react.__clearEffects()
  for (const fn of queued) { try { fn() } catch (error) { console.error('effect threw:', error) } }
  await new Promise(resolve => setTimeout(resolve, 20))
  return { t0, text: local.join(' | ') }
}
let pass1 = await drawTree()
let pass2 = await drawTree()
text = pass2.text
check('render: map panel title', text.includes('Projects & chats'), text)
check('render: project row rendered', text.includes('Sixth automation') && text.includes('11'), text)
check('render: project tree requested once per open', sdk.__calls.filter(c => c.method === 'projects.tree').length === 1, JSON.stringify(sdk.__calls))
check('render: sessions stay folded until the project is clicked', !text.includes('current chat title'))

const row = findNode(pass2.t0, node => String(node.props?.className || '') === 'hcs-proj-row')
check('render: project row is a button with aria-expanded', row?.type === 'button' && row?.props?.['aria-expanded'] === false)
row?.props?.onClick?.()
pass1 = await drawTree()
pass2 = await drawTree()
text = pass2.text
check('render: preview sessions listed after expand', text.includes('current chat title') && text.includes('older chat title'), text)
check('render: current chat flagged', text.includes('here'), text)
const sessionRow = findNode(pass2.t0, node => String(node.props?.className || '').includes('hcs-sess--current'))
check('render: current session row highlighted', Boolean(sessionRow))
const allowed = new Set(['projects.tree', 'projects.project_sessions', 'host.openSession'])
check('render: no unexpected RPC', sdk.__calls.every(c => allowed.has(c.method)), JSON.stringify(sdk.__calls))
check('render: expanding a project with more chats asks for them', sdk.__calls.some(c => c.method === 'projects.project_sessions' && c.params?.project_id === 'p1'))

fs.rmSync(tmp, { recursive: true, force: true })
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed')
process.exit(failures ? 1 : 0)
