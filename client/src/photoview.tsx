import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { api } from './api'
import { isBack } from './focus'
import { baseOf, day, Photo, PList } from './photolist'
import { go } from './route'
import { Icon, toast } from './ui'

// Set by the page when a photo is opened from its list, so that Close can go Back and leave the list where it was.
export const opened = { v: false }
const SHOW = 8000

export function Viewer({ list, id, q, owner }: { list: PList; id: string; q: URLSearchParams; owner: boolean }) {
  const root = useRef<HTMLDivElement>(null)
  const [mode, setMode] = useState<'order' | 'random'>(q.get('show') === 'random' ? 'random' : 'order')
  const [playing, setPlaying] = useState(q.has('show'))
  const [idx, setIdx] = useState<number | null>(null)
  const [pos, setPos] = useState(0)
  const [bars, setBars] = useState(true)
  const [loaded, setLoaded] = useState('')
  const [hidden, setHidden] = useState(document.hidden)
  const [picks, setPicks] = useState<Record<string, boolean>>({}) // the photos that the owner changed, shown as changed until the list is read again
  const [, tick] = useState(0)
  const feed = useRef<Photo[]>([]), prev = useRef<Photo[]>([]), pre = useRef<HTMLImageElement>()
  const closing = useRef(false), handled = useRef<string | null | undefined>(undefined), fetching = useRef(false), changed = useRef(false), bar = useRef(0)
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches

  const cur = mode === 'random' ? feed.current[pos] : idx === null ? undefined : list.get(idx)
  if (cur && mode === 'order') list.last = cur.id // where the focus comes home to, set as the photo shows. A shuffle does not move the list
  const nextOf = () => mode === 'random' ? feed.current[pos + 1] : idx === null ? undefined : list.get(list.total ? (idx + 1) % list.total : 0)
  const clean = () => { const n = new URLSearchParams(q); n.delete('at'); n.delete('show'); return '#/photos' + (id ? '/' + encodeURIComponent(id) : '') + (String(n) ? '?' + n : '') }
  const close = () => { closing.current = true; if (opened.v) { opened.v = false; history.back() } else go(clean(), true) }
  const more = () => {
    if (fetching.current) return
    fetching.current = true
    api<{ items: Photo[] }>('/api/photos?' + baseOf(id, q, false) + '&sort=random&limit=50').then(d => { feed.current.push(...d.items); tick(n => n + 1) }, () => {}).finally(() => { fetching.current = false })
  }

  // Where to begin. A link that leads to a photo that is not in the list closes to the list.
  useEffect(() => {
    if (mode === 'random') { if (!feed.current.length) more(); return }
    const at = q.get('at')
    if (handled.current === at && idx !== null) return // the address only follows the photo, and a real move (Back, a link) changes it
    handled.current = at
    if (!at) { setIdx(0); return }
    let live = true
    list.where(at).then(i => { if (!live) return; if (i === null) close(); else setIdx(i) })
    return () => { live = false }
  }, [mode, q.get('at')])
  useEffect(() => { if (idx !== null) list.ensure(idx - 1, idx + 2) }, [idx])

  // The address keeps the photo, so that a reload or a shared link opens it. It is no step in the history.
  useEffect(() => {
    if (!cur || closing.current) return
    const n = new URLSearchParams(q)
    n.delete('at'); n.delete('show')
    if (mode === 'order') n.set('at', cur.id)
    if (mode === 'random' || playing) n.set('show', mode)
    history.replaceState(null, '', '#/photos' + (id ? '/' + encodeURIComponent(id) : '') + '?' + n)
  }, [cur?.id, mode, playing])

  const wake = () => {
    setBars(true); clearTimeout(bar.current)
    bar.current = window.setTimeout(() => { setBars(false); if (root.current?.contains(document.activeElement)) root.current.focus({ preventScroll: true }) }, 3000)
  }
  const step = (d: 1 | -1) => {
    if (mode === 'random') {
      let n = pos + d
      if (n < 0) return
      if (n > feed.current.length - 8) more()
      if (n >= 100) { feed.current.splice(0, 50); n -= 50 }
      if (n < feed.current.length) setPos(n)
    } else if (list.total) { // from the last value, so that keys that come faster than the page draws are not lost
      setIdx(i => { if (i === null) return i; const n = i + d; return n >= 0 && n < list.total ? n : playing ? (n + list.total) % list.total : i })
    }
  }
  const stepRef = useRef(step); stepRef.current = step
  const mine = useRef({ close, wake }); mine.current = { close, wake }
  const play = () => { setPlaying(p => !p); wake() }
  const shuffle = async () => {
    wake()
    if (mode === 'random') { const i = cur ? await list.where(cur.id) : 0; setIdx(i ?? 0); setMode('order') }
    else { feed.current = []; setPos(0); setMode('random') }
  }

  useLayoutEffect(() => {
    root.current?.focus({ preventScroll: true })
    const app = document.getElementById('app')
    if (app) app.inert = true // the page behind is out of reach, for the keys, the pointer and a screen reader
    wake()
    const key = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return
      const swallow = () => { e.preventDefault(); e.stopPropagation() }
      if (e.key === 'Escape' || isBack(e)) { swallow(); mine.current.close(); return }
      mine.current.wake()
      // On the photo the arrows go on, Enter is the one key of the owner, Down reaches the buttons and Up the Close button. On a button the arrows move between buttons.
      const r = root.current!, btn = e.target instanceof HTMLButtonElement, pop = (sel: string) => r.querySelector<HTMLElement>(sel)?.focus()
      if (!btn && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { swallow(); stepRef.current(e.key === 'ArrowRight' ? 1 : -1) }
      else if (!btn && e.key === 'ArrowDown') { swallow(); pop('.pv-pick, .pv-go') }
      else if (!btn && e.key === 'ArrowUp') { swallow(); pop('.pv-top button') }
      else if (btn && e.key === 'ArrowUp') { swallow(); r.focus() }
      else if (e.key === ' ' && !btn) { swallow(); setPlaying(p => !p) }
      else if (e.key === 'Enter' && e.target === r) { swallow(); const b = r.querySelector<HTMLElement>('.pv-pick'); if (b) b.click(); else pop('.pv-go') }
    }
    const vis = () => setHidden(document.hidden)
    addEventListener('keydown', key, true); document.addEventListener('visibilitychange', vis)
    return () => {
      removeEventListener('keydown', key, true); document.removeEventListener('visibilitychange', vis); clearTimeout(bar.current)
      if (app) app.inert = false
      if (changed.current) void list.refresh() // only now does a photo move between the lists
    }
  }, [])

  // The screen stays awake while it plays. Where there is no wake lock, the page carries on without it.
  useEffect(() => {
    if (!playing) return
    let lock: WakeLockSentinel | undefined, live = true
    const ask = () => { if (live && !document.hidden) navigator.wakeLock?.request('screen').then(l => { if (live) lock = l; else void l.release() }, () => {}) }
    ask(); document.addEventListener('visibilitychange', ask)
    return () => { live = false; document.removeEventListener('visibilitychange', ask); void lock?.release() }
  }, [playing])

  // The next photo is loaded ahead. A slideshow goes on only when it is there.
  const nx = nextOf()
  useEffect(() => { if (nx) { pre.current = new Image(); pre.current.src = nx.view } }, [nx?.id])
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!playing || !cur || loaded !== cur.id || hidden) return
    const t = setTimeout(() => {
      const n = nextOf()
      if (!n) { if (mode === 'random') more(); else if (idx !== null) list.ensure(idx + 1, idx + 2); setRetry(r => r + 1); return }
      const go = () => stepRef.current(1), im = new Image()
      im.src = n.view
      im.decode().then(go, go)
    }, SHOW)
    return () => clearTimeout(t)
  }, [playing, cur?.id, loaded, hidden, retry])

  // Two layers cross-fade. The older one goes when the new one is there.
  if (cur && prev.current[prev.current.length - 1]?.id !== cur.id) prev.current = [...prev.current.slice(-1), cur]
  useEffect(() => {
    if (prev.current.length < 2) return
    const t = setTimeout(() => { prev.current = prev.current.slice(-1); tick(n => n + 1) }, still ? 0 : playing ? 1600 : 300)
    return () => clearTimeout(t)
  }, [cur?.id])

  // A swipe goes on, a tap shows or hides the bars.
  const down = useRef<{ x: number; y: number } | null>(null)
  const best = cur ? picks[cur.id] ?? cur.best : false
  const pick = async () => {
    if (!cur) return
    wake()
    try { await api('/api/admin/photos/' + encodeURIComponent(cur.lib) + '/' + cur.id, { method: 'PUT', body: { pick: !best } }); changed.current = true; setPicks(p => ({ ...p, [cur.id]: !best })) }
    catch (e) { toast((e as Error).message) }
  }
  const status = cur ? `Photo ${mode === 'random' ? '' : (idx ?? 0) + 1 + ' of ' + list.total + ', '}${cur.name}, ${day(cur.taken)}` : 'Loading'
  return (
    <div class={'pv' + (bars ? '' : ' quiet')} ref={root} role="dialog" aria-modal="true" aria-label="Photo viewer" data-trap tabIndex={-1} data-awake={playing ? '' : undefined}
      onFocusIn={e => { if (e.target !== root.current) mine.current.wake() }} onPointerMove={e => { if (e.pointerType === 'mouse') mine.current.wake() }}>
      <div class="pv-stage" onPointerDown={e => { down.current = { x: e.clientX, y: e.clientY } }} onPointerCancel={() => { down.current = null }}
        onPointerUp={e => {
          const d = down.current; down.current = null
          if (!d) return
          const dx = e.clientX - d.x, dy = e.clientY - d.y
          if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) { step(dx < 0 ? 1 : -1); wake() }
          else if (Math.abs(dx) < 10 && Math.abs(dy) < 10) { if (bars) { clearTimeout(bar.current); setBars(false) } else wake() }
        }}>
        {prev.current.map((p, k) => (
          <div key={p.id + '/' + k} class="pv-layer" style={{ '--fade': playing ? '1.5s' : '.2s' }}>
            <img class="pv-thumb" src={p.thumb} alt="" draggable={false} />
            <img class="pv-img" src={p.view} alt={p.name} draggable={false} onLoad={() => setLoaded(p.id)} onError={() => setLoaded(p.id)} />
          </div>))}
      </div>
      <p class="vh" role="status">{status}</p>
      <div class="pv-bar pv-top"><button class="btn round" aria-label="Close" onClick={close}><Icon n="close" /></button></div>
      <div class="pv-bar pv-foot">
        {cur && <p class="pv-cap"><b>{cur.name}</b><span>{day(cur.taken)}{cur.album ? ' \u00b7 ' + cur.album : ''}</span></p>}
        {owner && cur && <button class="btn pv-pick" onClick={pick}>{best ? 'Leave out of the good ones' : 'Add to the good ones'}</button>}
        <div class="pv-tools">
          <button class="btn round" aria-label="Previous photo" onClick={() => { step(-1); wake() }}><Icon n="prev" /></button>
          <button class="btn round pv-go" aria-label={playing ? 'Pause slideshow' : 'Start slideshow'} onClick={play}><Icon n={playing ? 'pause' : 'play'} /></button>
          <button class="btn round" aria-label="Next photo" onClick={() => { step(1); wake() }}><Icon n="next" /></button>
          <button class="btn round" aria-label="Shuffle" aria-pressed={mode === 'random'} onClick={shuffle}><Icon n="shuffle" /></button>
        </div>
      </div>
    </div>
  )
}
