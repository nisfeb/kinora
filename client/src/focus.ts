import { useEffect } from 'preact/hooks'
import { load, save } from './store'

// Layout: the TV layout has large type and always-visible focus. It is chosen
// by a setting (localStorage) or by a coarse check of the device.
export type Layout = 'auto' | 'tv' | 'normal'
const KEY = 'kinora.layout'
const q = new URLSearchParams(location.search)
export const getLayout = (): Layout => {
  const v = q.get('layout') || load(KEY)
  return v === 'tv' || v === 'normal' ? v : 'auto'
}
export const tvAgent = () => /Tizen|Web0S|WebOS|SMART-TV|AppleTV|CrKey|AFTT|Android TV|BRAVIA/i.test(navigator.userAgent)
export const isTv = () => {
  const l = getLayout()
  if (l !== 'auto') return l === 'tv'
  return tvAgent() ||
    (innerWidth >= 1200 && matchMedia('(pointer: coarse) and (hover: none)').matches)
}
export const setLayout = (l: Layout) => { save(KEY, l); applyLayout() }
export const applyLayout = () => { document.documentElement.toggleAttribute('data-tv', isTv()) }

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex="0"]'
const TEXT = /^(text|search|password|number|email|tel|url)$/

const visible = (el: HTMLElement) => {
  const r = el.getBoundingClientRect()
  return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'
}

// Nothing is focused, or only the main region, which takes the focus after a route change,
// or a dialog itself, which has it while there is nothing in it to press.
const idle = (el: Element | null) => !el || el === document.body || el.id === 'main' || el.matches('[role$=dialog][data-trap]')

// Spatial navigation: the nearest focusable element in the pressed direction.
// Elements that handle an arrow key themselves call preventDefault first.
let moved = false // an arrow key moved the focus on this screen
function step(dir: string) {
  const cur = document.activeElement as HTMLElement | null
  const scope = (cur && !idle(cur) && cur.closest('[data-trap]')) || [...document.querySelectorAll('[data-trap]')].pop() || document
  const from = cur && !idle(cur) ? cur.getBoundingClientRect() : null
  // A library page has hundreds of cards and a TV is slow, so each is measured once.
  const rects = new Map<HTMLElement, DOMRect>(), rect = (e: HTMLElement) => rects.get(e)!
  const all = [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(e => {
    if (e === cur) return false
    const r = e.getBoundingClientRect()
    rects.set(e, r)
    return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden' && !e.closest('[inert]')
  })
  if (!from) {
    // a page with nothing in it still has its header
    const first = all.find(e => e.hasAttribute('data-autofocus')) || all.find(e => rect(e).bottom > 0 && !e.closest('header')) || all[0]
    return first ? (moved = true, go(first), true) : false
  }
  const cx = from.left + from.width / 2, cy = from.top + from.height / 2
  // The music bar is fixed, so it is near everything. It is reached from the page only when nothing else is in that direction.
  const dock = (e: Element) => !!e.closest('[data-dock]')
  const near = (list: HTMLElement[]) => {
  // Up and down go to the nearest row first, even if a farther row lines up better.
  if (dir === 'ArrowUp' || dir === 'ArrowDown') {
    const row = Math.min(...list.map(e => { const r = rect(e); const d = (r.top + r.height / 2 - cy) * (dir === 'ArrowUp' ? -1 : 1); return d < 1 ? Infinity : d }))
    list = list.filter(e => { const r = rect(e); return (r.top + r.height / 2 - cy) * (dir === 'ArrowUp' ? -1 : 1) < row + 100 })
  }
  let best: HTMLElement | null = null, bestScore = Infinity
  for (const e of list) {
    const r = rect(e)
    const ex = r.left + r.width / 2, ey = r.top + r.height / 2
    const dx = ex - cx, dy = ey - cy
    // distance along the axis of travel, and drift off it
    const [main, side] = dir === 'ArrowLeft' ? [-dx, Math.abs(dy)] : dir === 'ArrowRight' ? [dx, Math.abs(dy)] : dir === 'ArrowUp' ? [-dy, Math.abs(dx)] : [dy, Math.abs(dx)]
    if (main < 1) continue
    // an element that overlaps on the cross axis beats a diagonal one
    const overlap = dir === 'ArrowLeft' || dir === 'ArrowRight' ? r.top < from.bottom && r.bottom > from.top : r.left < from.right && r.right > from.left
    const score = main + side * (overlap ? 1 : 4) + (overlap ? 0 : 400)
    if (score < bestScore) { bestScore = score; best = e }
  }
  return best
  }
  const inDock = !!cur && dock(cur)
  // Left and right stay in the music bar, in the header and in the tools of a library. A title behind it or a button under it can be nearer than the next one.
  const bar = dir === 'ArrowLeft' || dir === 'ArrowRight' ? cur?.closest('[data-dock], header, .bar-tools') : null
  // Up in a grid: the row above can be behind the header, whose tabs would be nearer.
  const grid = dir === 'ArrowUp' && !!cur?.closest('main .grid')
  // Left and right in the page never go to the header. Its tabs are near the tools of a library.
  const side = dir === 'ArrowLeft' || dir === 'ArrowRight' ? all.filter(e => !e.closest('header')) : all
  // From the end of the tools to a button beside them, such as Select, but not down to a poster.
  const beside = (e: Element) => !!e.closest('main') && !dock(e) && !e.closest('.grid, .list, .trks')
  const best = bar ? near(all.filter(e => bar.contains(e))) || (bar.matches('.bar-tools') ? near(all.filter(beside)) : null) : (grid && near(all.filter(e => e.closest('main')))) || near(inDock ? side : side.filter(e => !dock(e))) || (inDock ? null : near(all.filter(dock)))
  if (!best) return false
  moved = true
  go(best)
  return true
}
const go = (el: HTMLElement) => {
  el.focus({ preventScroll: true })
  if (!isTv()) return el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  // On a TV a row stands whole under the header, with its title. What is taller than the screen keeps the focus in the middle.
  const box = el.closest('main .row, .hero, .info')
  const whole = !!box && box.getBoundingClientRect().height < innerHeight * .85
  // Two rows of medium posters fill the screen, so the page moves only as far as it must, or it would show one and two halves.
  const two = document.documentElement.dataset.view === 'medium' && !!el.closest('.grid')
  if (whole) box.scrollIntoView({ block: 'start' })
  el.scrollIntoView({ block: whole || two ? 'nearest' : 'center', inline: 'nearest' })
}
export const focusFirst = (root: ParentNode = document) => {
  const el = root.querySelector<HTMLElement>('[data-autofocus]') || [...root.querySelectorAll<HTMLElement>('main ' + FOCUSABLE.replace(/, /g, ', main '))].find(visible)
  if (el) go(el)
}

// The Back key of a keyboard or a remote. Samsung sends 10009 and LG sends 461.
export const isBack = (e: KeyboardEvent) => ['Backspace', 'BrowserBack', 'GoBack', 'XF86Back'].includes(e.key) || e.keyCode === 10009 || e.keyCode === 461
// The play keys of an LG or a Samsung remote have only a number. Others have a name.
export const mediaKey = (e: KeyboardEvent) => ({ 415: 'MediaPlay', 19: 'MediaPause', 417: 'MediaFastForward', 412: 'MediaRewind', 413: 'MediaStop' } as Record<number, string>)[e.keyCode] || e.key
export function installKeys(canGoBack: () => boolean) {
  const f = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return
    const t = e.target as HTMLElement
    const typing = t instanceof HTMLInputElement && TEXT.test(t.type) || t instanceof HTMLTextAreaElement
    if (e.key === 'Tab') {
      // Tab goes round inside a dialog. The page behind it is out of reach.
      const box = t.closest('[aria-modal]') || [...document.querySelectorAll('[aria-modal]')].pop()
      const all = box ? [...box.querySelectorAll<HTMLElement>(FOCUSABLE + ', select:not([disabled])')].filter(e => e.tabIndex >= 0 && visible(e)) : []
      if (all.length && (!box!.contains(t) || t === box || t === (e.shiftKey ? all[0] : all[all.length - 1]))) { e.preventDefault(); all[e.shiftKey ? all.length - 1 : 0].focus() }
    } else if (e.key.startsWith('Arrow')) {
      if (typing && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return
      if (t instanceof HTMLSelectElement) return
      // On a desktop with nothing focused the arrows keep scrolling the page.
      if (!isTv() && idle(t)) return
      if (step(e.key)) e.preventDefault()
      else if (isTv()) e.preventDefault()
    } else if ((isBack(e) && !(typing && e.key === 'Backspace')) || (e.key === 'Escape' && isTv())) {
      if (canGoBack()) { e.preventDefault(); history.back() }
    }
  }
  // a new filter or order is still the same screen
  const page = (u: string) => new URL(u).hash.split('?')[0]
  const fresh = (e: HashChangeEvent) => { if (page(e.oldURL) !== page(e.newURL)) moved = false }
  addEventListener('keydown', f)
  addEventListener('hashchange', fresh)
  return () => { removeEventListener('keydown', f); removeEventListener('hashchange', fresh) }
}

// Remember what was focused on each screen, to give focus back on return.
// The key is the route in the address bar, the same on both sides.
const memory = new Map<string, string>()
const routeKey = (hash: string) => hash.replace(/^#\/?/, '')
export const remember = (hash: string) => {
  const k = (document.activeElement as HTMLElement | null)?.dataset?.fk
  if (k) memory.set(routeKey(hash), k)
}
export const recall = (hash: string) => memory.get(routeKey(hash))
export function useRestore(ready: boolean) {
  const route = routeKey(location.hash)
  useEffect(() => {
    if (!ready) return
    // A page shows what it has before all of it is there. Who already moved on it keeps their place.
    if (moved && !idle(document.activeElement)) return
    const k = memory.get(route)
    const el = k && [...document.querySelectorAll<HTMLElement>('[data-fk]')].find(e => e.dataset.fk === k)
    if (el) go(el)
    else if (isTv()) focusFirst()
  }, [route, ready])
}
export { go as focusEl }
