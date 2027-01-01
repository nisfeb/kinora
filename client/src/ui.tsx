import { type AriaRole, Component, type ComponentChildren } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Card, epLine, img, seed } from './api'
import { isBack, isTv } from './focus'
import { href } from './route'
import type { Pick } from './select'

const P: Record<string, string> = {
  play: 'M8 5v14l11-7z',
  pause: 'M6 5h4v14H6zm8 0h4v14h-4z',
  back10: 'M12 5V2L7 6l5 4V7a6 6 0 1 1-6 6H4a8 8 0 1 0 8-8z',
  fwd10: 'M12 5V2l5 4-5 4V7a6 6 0 1 0 6 6h2a8 8 0 1 1-8-8z',
  volume: 'M3 9v6h4l5 5V4L7 9zm13.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4z',
  mute: 'M3 9v6h4l5 5V4L7 9zm15.4 3l2.4-2.4-1.4-1.4-2.4 2.4-2.4-2.4-1.4 1.4 2.4 2.4-2.4 2.4 1.4 1.4 2.4-2.4 2.4 2.4 1.4-1.4z',
  subs: 'M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 14H4V6h16zM6 10h8v2H6zm0 4h5v2H6zm7 0h5v2h-5zm3-4h2v2h-2z',
  audio: 'M12 3v10.55A4 4 0 1 0 14 17V7h4V3z',
  gear: 'M3 17v2h6v-2zM3 5v2h10V5zm10 16v-2h8v-2h-8v-2h-2v6zM7 9v2H3v2h4v2h2V9zm14 4v-2H11v2zm-6-4h2V7h4V5h-4V3h-2z',
  layers: 'M12 3L2 8l10 5 10-5zm0 12.5L4.5 11.8 2 13l10 5 10-5-2.5-1.2z',
  pip: 'M19 7h-8v6h8zm4-4H1v18h22zm-2 16.01H3V4.98h18z',
  full: 'M7 14H5v5h5v-2H7zm-2-4h2V7h3V5H5zm12 7h-3v2h5v-5h-2zM14 5v2h3v3h2V5z',
  unfull: 'M5 16h3v3h2v-5H5zm3-8H5v2h5V5H8zm6 11h2v-3h3v-2h-5zm2-11V5h-2v5h5V8z',
  next: 'M6 18l8.5-6L6 6zM16 6v12h2V6z',
  search: 'M15.5 14h-.79l-.28-.27a6.5 6.5 0 1 0-.7.7l.27.28v.79l5 4.99L20.49 19zm-6 0a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9z',
  check: 'M9 16.2L4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z',
  later: 'M17 3H7a2 2 0 0 0-2 2v16l7-3 7 3V5a2 2 0 0 0-2-2zm0 15-5-2.2L7 18V5h10z',
  laterOn: 'M17 3H7a2 2 0 0 0-2 2v16l7-3 7 3V5a2 2 0 0 0-2-2z',
  close: 'M19 6.4L17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z',
  back: 'M20 11H7.8l5.6-5.6L12 4l-8 8 8 8 1.4-1.4L7.8 13H20z',
  retry: 'M17.65 6.35A8 8 0 1 0 19.73 14h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4z',
  plus: 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6z',
  list: 'M14 10H3v2h11zm0-4H3v2h11zm4 8v-4h-2v4h-4v2h4v4h2v-4h4v-2zM3 16h7v-2H3z',
  sleep: 'M12 3a9 9 0 1 0 9 9c0-.46-.04-.92-.1-1.36a5.389 5.389 0 0 1-4.4 2.26 5.403 5.403 0 0 1-3.14-9.8c-.44-.06-.9-.1-1.36-.1z',
  speed: 'M20.4 8.6l-1.2 1.9a8 8 0 0 1-.2 7.5H5.1A8 8 0 0 1 15.6 6.9l1.8-1.3A10 10 0 0 0 3.4 19a2 2 0 0 0 1.7 1h13.8a2 2 0 0 0 1.7-1 10 10 0 0 0-.2-10.4zm-9.8 6.8a2 2 0 0 0 2.8 0l5.7-8.5-8.5 5.7a2 2 0 0 0 0 2.8z',
  chapters: 'M3 13h2v-2H3zm0 4h2v-2H3zm0-8h2V7H3zm4 4h14v-2H7zm0 4h14v-2H7zM7 7v2h14V7z',
  help: 'M11 18h2v-2h-2zm1-16a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 18a8 8 0 1 1 0-16 8 8 0 0 1 0 16zm0-14a4 4 0 0 0-4 4h2a2 2 0 1 1 2 2c-1.1 0-2 .9-2 2v1h2v-.5c0-.9 3-1.5 3-4.5a4 4 0 0 0-3-4z',
  up: 'M7.4 15.4L12 10.8l4.6 4.6L18 14l-6-6-6 6z',
  down: 'M7.4 8.6L12 13.2l4.6-4.6L18 10l-6 6-6-6z',
  trash: 'M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6zM19 4h-3.5l-1-1h-5l-1 1H5v2h14z',
  shuffle: 'M10.59 9.17L5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41l-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z',
  repeat: 'M7 7h10v3l4-4-4-4v3H5v6h2zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2z',
  prev: 'M18 18l-8.5-6L18 6zM8 6v12H6V6z',
  queue: 'M3 6h12v2H3zm0 4h12v2H3zm0 4h8v2H3zm13 0v6l5-3z',
  people: 'M16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm-8 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm0 2c-2.3 0-7 1.2-7 3.5V19h14v-2.5c0-2.3-4.7-3.5-7-3.5zm8 0c-.3 0-.6 0-1 .1 1.2.8 2 2 2 3.4V19h6v-2.5c0-2.3-4.7-3.5-7-3.5z',
  folder: 'M10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8z',
  tv: 'M21 3H3a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5v2h8v-2h5a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zm0 14H3V5h18z',
}
export const Icon = ({ n }: { n: string }) => (
  <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d={P[n === 'repeat1' ? 'repeat' : n]} fill="currentColor" />
    {(n === 'back10' || n === 'fwd10') && <text x="12" y="16" text-anchor="middle" font-size="7.5" font-weight="700" fill="currentColor">10</text>}
    {n === 'repeat1' && <text x="12" y="15.2" text-anchor="middle" font-size="8" font-weight="700" fill="currentColor">1</text>}
  </svg>
)

// Posters without art get a title card, tinted from the title so a shelf has variety.
export const hue = (s: string) => { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return 205 + (h % 140) }

export function Art({ c, kind, w }: { c: Card; kind: 'poster' | 'backdrop' | 'thumb' | 'wide'; w: number }) {
  const url = kind === 'wide' ? c.art.thumb || c.art.backdrop : c.art[kind] || (kind === 'poster' ? c.art.thumb : undefined) // an episode has only a still
  const [bad, setBad] = useState(false)
  useEffect(() => setBad(false), [url])
  // A picture that left the page would go on loading, and hold one of the browser's six connections.
  const pic = useRef<HTMLImageElement>(null)
  useEffect(() => () => { const p = pic.current; if (p && !p.complete) { p.removeAttribute('srcset'); p.removeAttribute('src') } }, [])
  if (!url || bad) return (
    <div class="tc" style={{ '--h': hue(c.title) }} aria-hidden="true">
      <span class="tc-t">{c.title}</span>
      {c.year && <span class="tc-y">{c.year}</span>}
    </div>
  )
  // A poster is 72 px wide in one view and 350 in another. These are widths that the gateway keeps (gateway/art.js).
  // A browser without sizes="auto" goes by w.
  const set = kind === 'poster' ? { sizes: `auto, ${w}px`, srcset: [320, 480, 720].map(n => img(url, n) + ` ${n}w`).join(', ') } : {}
  return <img ref={pic} loading="lazy" {...set} src={img(url, w)} alt="" decoding="async" draggable={false} onError={() => setBad(true)} />
}

// `pick` makes the card a checkbox (select.tsx), and `on` says that it is checked.
// A library can show thousands, so a card is drawn again only when something of its own changes.
type CardProps = { c: Card; wide?: boolean; pick?: Pick; on?: boolean }
export class CardView extends Component<CardProps> {
  shouldComponentUpdate(n: CardProps) { const p = this.props; return n.c !== p.c || n.wide !== p.wide || n.pick !== p.pick || n.on !== p.on }
  render({ c, wide, pick, on }: CardProps) {
    const w = c.watch
    const pct = w && !w.done && w.duration ? Math.min(100, (w.pos / w.duration) * 100) : 0
    const sub = c.kind === 'episode' ? epLine(c) : c.kind === 'artist' ? '' : c.kind === 'track' ? c.from || '' : c.kind === 'season' ? '' : c.year ? String(c.year) : ''
    return (
      <a class={'card' + (wide ? ' wide' : '') + (c.kind === 'artist' || c.kind === 'album' || c.kind === 'track' ? ' sq' : '')} href={href('i', c.ref)} data-fk={c.ref} onClick={() => seed('/api/items/' + c.ref, c)} {...pick?.(c, !!on)}>
        <div class="frame">
          <Art c={c} kind={wide ? 'wide' : 'poster'} w={wide ? 480 : 200} />
          {c.from && <span class="tag">{c.from}</span>}
          {w?.done && <span class="done" title="Watched"><Icon n="check" /></span>}
          {!!c.unwatched && !w?.done && <span class="count"><span aria-hidden="true">{c.unwatched}</span><span class="vh"> unwatched</span></span>}
          {pct > 0 && <span class="bar"><i style={{ width: pct + '%' }} /><span class="vh">{Math.round(pct)}% watched</span></span>}
        </div>
        <div class="cap"><b>{c.title}</b>{sub && <small>{sub}</small>}</div>
      </a>
    )
  }
}

// The projector, as in public/icon.svg but without its tile: the page is as dark.
export const Logo = () => (
  <svg class="logo" viewBox="12 11 40 42" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path class="beam" d="M19 32L40 20.5V43.5Z" fill="currentColor" fill-opacity=".16" stroke="none" /><path d="M19 32L39.5 20.8M19 32L39.5 43.2M46.5 17V47" /><circle cx="19" cy="32" r="4.4" fill="currentColor" stroke="none" />
  </svg>
)
// Shown in the middle of a page or of the picture while it waits.
// A plain dim logo that drifts about, for a screen that nobody controls: the screensaver, when it has nothing to show.
export const Dim = () => <div class="dim" role="img" aria-label="Kinora"><Logo /></div>
export const Waiting = () => <span class="waiting" role="status" aria-label="Loading"><Logo /></span>

export const Strip = ({ title, children }: { title: string; children: ComponentChildren }) => (
  <section class="row"><h2>{title}</h2><div class="strip">{children}</div></section>
)
export const SkStrip = ({ wide }: { wide?: boolean }) => (
  <section class="row" aria-busy="true"><h2 class="sk sk-h" /><div class="strip">{[0, 1, 2, 3, 4, 5, 6].map(i => <div key={i} class={'sk sk-card' + (wide ? ' wide' : '')} />)}</div></section>
)

// The first whole character: a flag or a family is more than one code point.
export const first = (s: string) => new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s)[Symbol.iterator]().next().value?.segment ?? ''

export function Avatar({ name, color }: { name: string; color: string }) {
  return <span class="avatar" style={{ '--c': color }} aria-hidden="true">{first(name).toUpperCase()}</span>
}

// A popup list of choices. Its items trap arrow focus until it closes.
export function Menu<T extends string | number | null>(p: {
  icon?: string; trigger?: ComponentChildren; label: string; text?: string; value: T; options: { value: T; label: string }[]
  onPick: (v: T) => void; up?: boolean; class?: string; plain?: boolean // plain: links or actions, with no chosen one
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  // before the first paint: keep the menu on the screen, shifted back from the edge that it passes
  useLayoutEffect(() => {
    const m = open ? root.current?.querySelector<HTMLElement>('.menu') : null
    if (!m) return
    const l = root.current!.getBoundingClientRect().left + m.offsetLeft, w = document.documentElement.clientWidth
    m.style.translate = Math.min(0, w - 8 - (l + m.offsetWidth)) + Math.max(0, 8 - l) + 'px'
    // and give it the focus, so that a key pressed at once is not taken for one on the button
    ;(m.querySelector<HTMLElement>('[aria-checked="true"]') || m.querySelector<HTMLElement>('button'))?.focus()
  }, [open])
  useEffect(() => {
    if (!open) return
    const away = (e: Event) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    addEventListener('pointerdown', away)
    return () => removeEventListener('pointerdown', away)
  }, [open])
  const now = p.options.find(o => o.value === p.value)?.label
  const close = () => { setOpen(false); root.current?.querySelector<HTMLElement>('.trigger')?.focus() }
  return (
    <div class={'menuwrap ' + (p.class || '')} ref={root} onFocusOut={e => { const t = e.relatedTarget as Node | null; if (t && !root.current?.contains(t)) setOpen(false) }}>
      <button type="button" class="btn trigger" aria-haspopup="menu" aria-expanded={open} aria-label={p.label} aria-description={now} title={p.label} onClick={() => setOpen(!open)}>
        {p.icon && <Icon n={p.icon} />}{p.trigger}{p.text !== undefined && <span>{p.text}</span>}
      </button>
      {open && (
        <div class={'menu' + (p.up ? ' up' : '')} role="menu" aria-label={p.label} data-trap
          onKeyDown={e => {
            if (e.key === 'Escape' || isBack(e)) { e.preventDefault(); close() }
            else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); const b = [...e.currentTarget.querySelectorAll<HTMLElement>('button')]; b[e.key === 'Home' ? 0 : b.length - 1]?.focus() }
          }}>
          {p.options.map(o => (
            <button type="button" key={String(o.value)} role={p.plain ? 'menuitem' : 'menuitemradio'} aria-checked={p.plain ? undefined : o.value === p.value}
              onClick={() => { p.onPick(o.value); close() }}>{o.label}</button>
          ))}
        </div>
      )}
    </div>
  )
}

// A slider that is also a seek bar. Keys and pointer both work.
export function Slider(p: {
  label: string; value: number; max: number; step: number; text?: string; live?: boolean; class?: string; off?: string
  buffered?: [number, number][]; marks?: number[]; tip?: (v: number) => ComponentChildren
  onChange: (v: number) => void
}) {
  const el = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<number | null>(null)
  const [hover, setHover] = useState<number | null>(null)
  const hold = useRef(0) // key repeats of the arrow that is held
  // On a TV the arrows move focus. Enter lets them change the value, until Enter, Escape, up, down or blur.
  const [armed, arm] = useState(false)
  const at = (e: PointerEvent) => {
    const r = el.current!.getBoundingClientRect()
    return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))
  }
  const v = drag ?? p.value
  const pct = p.max > 0 ? (v / p.max) * 100 : 0
  return (
    <div class={'slider ' + (p.class || '')} ref={el} role="slider" data-armed={armed || undefined} tabIndex={0} aria-label={p.label} aria-disabled={p.off ? true : undefined} title={p.off} data-off={p.off ? '' : undefined}
      aria-valuemin={0} aria-valuemax={Math.round(p.max)} aria-valuenow={Math.round(v)} aria-valuetext={p.text}
      onPointerDown={e => { if (p.off) return; el.current!.setPointerCapture(e.pointerId); const f = at(e) * p.max; setDrag(f); if (p.live) p.onChange(f) }}
      onPointerMove={e => { const f = at(e); setHover(f); if (drag !== null) { setDrag(f * p.max); if (p.live) p.onChange(f * p.max) } }}
      onPointerUp={e => { if (drag !== null) { if (!p.live) p.onChange(at(e) * p.max); setDrag(null) } }}
      onPointerLeave={() => setHover(null)}
      onBlur={() => arm(false)}
      onKeyDown={e => {
        const k = e.key
        if (p.off) return
        if (isTv()) {
          if (k === 'Enter' || (armed && k === 'Escape')) { e.preventDefault(); arm(!armed); return }
          if (!armed || k === 'ArrowUp' || k === 'ArrowDown') { arm(false); return }
        }
        // On a TV a held arrow takes steps three times as long after a moment.
        hold.current = e.repeat ? hold.current + 1 : 0
        const big = isTv() && hold.current > 5 ? 3 : 1
        const d = k === 'ArrowRight' ? p.step * big : k === 'ArrowLeft' ? -p.step * big : k === 'PageUp' ? p.step * 6 : k === 'PageDown' ? -p.step * 6 : 0
        if (d) { e.preventDefault(); p.onChange(Math.min(p.max, Math.max(0, p.value + d))) }
        else if (k === 'Home') { e.preventDefault(); p.onChange(0) } else if (k === 'End') { e.preventDefault(); p.onChange(p.max) }
      }}>
      <div class="rail">
        {p.buffered?.map(([a, b], i) => <i key={i} class="buf" style={{ left: (a / p.max) * 100 + '%', width: ((b - a) / p.max) * 100 + '%' }} />)}
        <i class="fill" style={{ width: pct + '%' }} />
        {p.marks?.map(m => <i key={m} class="mark" style={{ left: (m / p.max) * 100 + '%' }} />)}
      </div>
      <i class="knob" style={{ left: pct + '%' }} />
      {p.tip && (hover ?? (armed && p.max > 0 ? p.value / p.max : null)) !== null && <div class="tip" style={{ left: (hover ?? p.value / p.max) * 100 + '%' }}>{p.tip((hover ?? p.value / p.max) * p.max)}{armed && <small>Left and Right to seek, OK to finish</small>}</div>}
    </div>
  )
}

let say: ((m: string) => void) | null = null
export const toast = (m: string) => say?.(m)
export function Toaster() {
  const [m, set] = useState('')
  useEffect(() => { let t = 0; say = (x: string) => { set(x); clearTimeout(t); t = window.setTimeout(() => set(''), 4000) }; return () => { say = null } }, [])
  return <div class="toast" role="status" aria-live="polite">{m}</div>
}

// A modal panel. It takes focus when it opens and keeps arrow focus inside.
export function Dialog(p: { label: string; class?: string; role?: AriaRole; children: ComponentChildren }) {
  const r = useRef<HTMLDivElement>(null)
  // With the drawing, not after it: a key pressed in between would go to what lies below.
  useLayoutEffect(() => {
    const was = document.activeElement as HTMLElement | null
    ;(r.current?.querySelector<HTMLElement>('[data-autofocus]') || r.current?.querySelector<HTMLElement>('button'))?.focus()
    // nothing in it can take the focus yet
    if (!r.current?.contains(document.activeElement)) r.current?.focus()
    // Give focus back to what opened the dialog, if it is still on the page.
    return () => { if (was?.isConnected && was !== document.body) was.focus() }
  }, [])
  return <div class={p.class || 'dialog'} role={p.role || 'dialog'} aria-modal="true" aria-label={p.label} data-trap tabIndex={-1} ref={r}>{p.children}</div>
}

// A dialog over a dimmed page. Escape closes it, and so does Back (but not while typing).
// Both are swallowed here so that they do not also leave the screen behind it.
export function Modal(p: { label: string; onClose: () => void; children: ComponentChildren; role?: AriaRole; class?: string }) {
  const close = useRef(p.onClose)
  close.current = p.onClose
  const me = useRef<HTMLDivElement>(null)
  const down = useRef(false) // a selection that starts in a field may end out here
  useLayoutEffect(() => {
    const f = (e: KeyboardEvent) => {
      // of two dialogs, only the upper one closes
      const all = document.querySelectorAll('.scrim')
      if (all[all.length - 1] !== me.current) return
      if ((e.target as HTMLElement).closest?.('[role=menu]')) return // the menu closes itself first
      if (e.key === 'Escape' || (isBack(e) && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement))) { e.preventDefault(); e.stopPropagation(); close.current() }
    }
    addEventListener('keydown', f, true)
    return () => removeEventListener('keydown', f, true)
  }, [])
  return (
    <div class="scrim" ref={me} onPointerDown={e => { down.current = e.target === e.currentTarget }} onClick={e => { if (down.current && e.target === e.currentTarget) p.onClose() }}>
      <Dialog label={p.label} role={p.role} class={p.class}>{p.children}</Dialog>
    </div>
  )
}
