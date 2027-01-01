import { Component } from 'preact'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { ApiError, useApi } from './api'
import { isTv, recall } from './focus'
import { baseOf, monthName, named, Photo, PhotoLib, PList, usePhotoList } from './photolist'
import { go } from './route'
import { AtRoot } from './surprise'
import { Icon, Menu } from './ui'
import { opened, Viewer } from './photoview'
import './photos.css'
export { Saver } from './saver'

const GAP = 4
// The place on the page: the photo that starts the first whole row under the header, and how far down the screen that row is.
type Spot = { i: number; id?: string; dy: number }
// From the layout, as the page is still sliding in when it is measured.
const topOf = (e: HTMLElement | null) => { let y = 0; for (; e; e = e.offsetParent as HTMLElement | null) y += e.offsetTop; return y }
const headH = () => document.querySelector('.top')?.getBoundingClientRect().height ?? 0
type Row = { top: number; h: number; head?: string; hd?: boolean; start: number; n: number }
type Lay = { rows: Row[]; pr: Row[]; tops: Float64Array; ptops: Float64Array; height: number }

// Every row has its place from the month counts, before a photo is there. So nothing moves when pages arrive.
function layout(months: [string, number][], total: number, cols: number, s: number, hh: number): Lay {
  const grouped = months.length > 0 && months.reduce((a, m) => a + m[1], 0) === total
  const rows: Row[] = [], pr: Row[] = []
  let y = 0, start = 0
  for (const [m, count] of grouped ? months : [['', total] as [string, number]]) {
    if (grouped) { rows.push({ top: y, h: hh, head: m, start, n: 0 }); y += hh }
    for (let k = 0; k < count; k += cols) {
      const r: Row = { top: y, h: s + GAP, hd: grouped && k === 0, start: start + k, n: Math.min(cols, count - k) }
      rows.push(r); pr.push(r); y += r.h
    }
    start += count
  }
  return { rows, pr, tops: Float64Array.from(rows, r => r.top), ptops: Float64Array.from(pr, r => r.top), height: y }
}
// The last row that starts at or above y.
const find = (tops: Float64Array, y: number) => { let lo = 0, hi = tops.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (tops[m] <= y) lo = m; else hi = m - 1 } return lo }

class Cell extends Component<{ p: Photo; i: number; tab: boolean; href: string }> {
  img: HTMLImageElement | null = null
  shouldComponentUpdate(n: { p: Photo; tab: boolean; href: string }) { return n.p.thumb !== this.props.p.thumb || n.tab !== this.props.tab || n.href !== this.props.href }
  // A picture that was not there yet is not fetched for a cell that has left.
  componentWillUnmount() { if (this.img && !this.img.complete) this.img.removeAttribute('src') }
  render({ p, i, tab, href }: { p: Photo; i: number; tab: boolean; href: string }) {
    return <a class="pcell" href={href} data-i={i} data-fk={p.id} tabIndex={tab ? 0 : -1} aria-label={named(p)}><img ref={e => { this.img = e }} src={p.thumb} alt="" width="200" height="200" decoding="async" draggable={false} /></a>
  }
}

function VGrid({ list, at, bar, viewing }: { list: PList; at: (p: Photo) => string; bar: { current: HTMLElement | null }; viewing: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const [geo, setGeo] = useState({ w: 0, top: 0, s: 120, cols: 3, hh: 32 })
  const [win, setWin] = useState<[number, number]>([0, 6])
  const [cur, setCur] = useState(-1) // the cell that is the tab stop
  const pin = useRef(-1) // the row that holds the focus is never taken away
  const want = useRef<number | null>(null)
  const lay = useMemo(() => layout(list.months, list.total, geo.cols, geo.s, geo.hh), [list.months, list.total, geo.cols, geo.s, geo.hh])
  const L = useRef(lay); L.current = lay
  const G = useRef(geo); G.current = geo
  const [, tick] = useState(0)
  // The place is kept in the history entry, so Back and a reload find it, and a new visit starts at the top.
  const spot = useRef<Spot | null | undefined>(undefined)
  if (spot.current === undefined) spot.current = history.state?.spot ?? null
  const back = useRef(!!spot.current) // came back to a place, so the focus does not move the page
  const rowY = useRef(-1), set = useRef(-1) // where the row of the spot was, and the scroll that was set here and not by a person
  const V = useRef(viewing); V.current = viewing
  const hash = useRef(''); if (!viewing) hash.current = location.hash
  const spotY = () => {
    const p = spot.current!, n = p.id ? list.local(p.id) : null
    if (n !== null) p.i = n // photos came or went above it. ponytail: one that moved further than the pages read again keeps its number
    return G.current.top + L.current.pr[findRow(L.current.pr, Math.min(p.i, list.total - 1))].top
  }
  // Puts the row of the spot back where it was on the screen, when it has moved.
  const hold = (force = false) => {
    if (!spot.current || !G.current.w) return
    const y = spotY()
    if (!force && y === rowY.current) return
    rowY.current = y
    scrollTo(0, y - spot.current.dy); set.current = scrollY
  }
  const mark = () => {
    if (V.current || !G.current.w || Math.abs(scrollY - set.current) < 2) return
    set.current = -1
    const g = G.current, { pr, ptops } = L.current, y = scrollY + headH()
    if (y <= g.top) { spot.current = null; return }
    const k = Math.min(find(ptops, y - g.top - 1) + 1, pr.length - 1), i = pr[k].start
    rowY.current = g.top + pr[k].top
    spot.current = { i, id: list.get(i)?.id, dy: rowY.current - scrollY }
  }
  const save = () => { if (!V.current && location.hash === hash.current) history.replaceState(spot.current && { spot: spot.current }, '') }

  // Cells are as large as lets three rows and a heading fit under the tools. Their columns fill the width.
  // The height is not innerHeight, which changes on a phone as the address bar comes and goes.
  const measure = () => {
    const el = box.current
    if (!el) return
    const cs = getComputedStyle(document.documentElement), rem = parseFloat(cs.fontSize)
    const w = el.clientWidth, top = topOf(el), hh = Math.round(2.4 * rem)
    const room = document.documentElement.clientHeight - top - (parseFloat(cs.scrollPaddingBottom) || 0) - hh - 2 // the layout gives whole pixels, so the real top may be a little lower
    const s = Math.max(64, Math.min(w < 700 ? 130 : 190, Math.floor(room / 3) - GAP))
    const cols = Math.max(2, Math.ceil((w + GAP) / (s + GAP)))
    const n = { w, top, s: Math.floor((w - (cols - 1) * GAP) / cols), cols, hh }
    const o = G.current
    if (n.w !== o.w || n.top !== o.top || n.s !== o.s || n.cols !== o.cols || n.hh !== o.hh) setGeo(n)
  }
  useLayoutEffect(() => {
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(box.current!); if (bar.current) ro.observe(bar.current)
    addEventListener('resize', measure)
    return () => { ro.disconnect(); removeEventListener('resize', measure) }
  }, [])

  // What is near the screen: the rows in view and a little beyond.
  const update = () => {
    const { tops } = L.current, y = scrollY - G.current.top, over = innerHeight * .6
    const a = find(tops, y - over), b = find(tops, y + innerHeight + over)
    setWin(w => w[0] === a && w[1] === b ? w : [a, b])
  }
  useEffect(() => {
    let f = 0, t = 0
    const on = () => { if (!f) f = requestAnimationFrame(() => { f = 0; mark(); update(); clearTimeout(t); t = window.setTimeout(save, 150) }) }
    // The page went to its top for a new address, after the layout here.
    if (spot.current) hold(true); else if (!viewing && scrollY + headH() > G.current.top) scrollTo(0, 0)
    addEventListener('scroll', on, { passive: true }); addEventListener('click', save, true); addEventListener('pagehide', save)
    return () => { removeEventListener('scroll', on); removeEventListener('click', save, true); removeEventListener('pagehide', save); cancelAnimationFrame(f); clearTimeout(t) }
  }, [])
  useLayoutEffect(() => { hold(); update() }, [lay, geo.top])
  useLayoutEffect(() => { if (!viewing) { hold(true); update() } }, [viewing]) // the screen may have turned while a photo was open
  const [a, b] = win
  const first = lay.rows[Math.min(a, lay.rows.length - 1)]
  useEffect(() => { if (first) list.ensure(first.start, lay.rows[Math.min(b, lay.rows.length - 1)].start + geo.cols) }, [a, b, lay, list.ready])

  // A row is brought into view, with its heading when it is the first of a month. The page scrolls only on a key.
  const reveal = (i: number, far = false) => {
    const r = lay.pr[findRow(lay.pr, i)], g = G.current
    const hd = headH()
    const low = parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom) || 0
    const y0 = g.top + r.top - (r.hd ? g.hh : 0), y1 = g.top + r.top + r.h
    const a = scrollY + hd, b = scrollY + innerHeight - low
    const some = y1 > a && y0 < b, seen = y0 >= a && y1 <= b
    // After the viewer a photo that shows in part stays where it is, and one that is far goes to the middle.
    if (!seen && !(far && some && !isTv())) scrollTo(0, far && !some ? (y0 + y1 - hd - innerHeight + low) / 2 : y0 < a ? y0 - hd - 8 : y1 - innerHeight + low)
    update()
  }
  const focusAt = (i: number, far = false, still = false) => { if (i < 0 || i >= list.total) return; want.current = i; pin.current = findRow(lay.pr, i); if (!still) reveal(i, far); tick(n => n + 1) }
  useLayoutEffect(() => {
    if (want.current === null) return
    const el = box.current?.querySelector<HTMLElement>(`a[data-i="${want.current}"]`)
    if (el) { want.current = null; el.focus({ preventScroll: true }) }
  })
  // Back finds the photo that was focused, and so does the end of the viewer.
  useEffect(() => {
    if (viewing || !list.ready || !list.total) return
    const from = list.last ?? recall(location.hash), a = document.activeElement
    if (!from && !isTv()) return
    if (!list.last && a && a !== document.body && a.id !== 'main') return // whoever moved already keeps the place
    const still = back.current && !list.last
    list.last = null; back.current = false
    if (!from) { focusAt(spot.current?.i ?? 0); return }
    let live = true
    list.where(from).then(i => { if (live && i !== null) focusAt(i, true, still) })
    return () => { live = false }
  }, [list.ready, viewing])

  const onKey = (e: KeyboardEvent) => {
    const i = Number((e.target as HTMLElement).dataset.i)
    if (isNaN(i) || e.altKey || e.ctrlKey || e.metaKey) return
    want.current = null
    const { pr } = lay, k = findRow(pr, i), r = pr[k], col = i - r.start
    const to = e.key === 'ArrowLeft' ? i - 1 : e.key === 'ArrowRight' ? i + 1 :
      e.key === 'ArrowUp' ? (k > 0 ? pr[k - 1].start + Math.min(col, pr[k - 1].n - 1) : -1) :
      e.key === 'ArrowDown' ? (k < pr.length - 1 ? pr[k + 1].start + Math.min(col, pr[k + 1].n - 1) : -1) :
      e.key === 'Home' ? 0 : e.key === 'End' ? list.total - 1 : -1
    if (to < 0 || to >= list.total) return // the tools, or the end, are for the page
    e.preventDefault(); focusAt(to)
  }
  const out = useRef<number>()
  const rows = lay.rows.slice(a, b + 1)
  if (pin.current >= 0 && pin.current < lay.pr.length && (lay.pr[pin.current].top < (lay.rows[a]?.top ?? 0) || lay.pr[pin.current].top > (lay.rows[b]?.top ?? 0))) rows.push(lay.pr[pin.current])
  const tabAt = cur >= 0 && rows.some(r => cur >= r.start && cur < r.start + r.n) ? cur : rows.find(r => r.n)?.start ?? -1

  return (
    <div class="pgrid" ref={box} style={{ height: lay.height + 'px' }} onKeyDown={onKey}
      onClick={() => { opened.v = true }}
      onFocusIn={e => { const t = e.target as HTMLElement, i = Number(t.dataset?.i); clearTimeout(out.current); if (!isNaN(i) && t.dataset.i) { setCur(i); pin.current = findRow(lay.pr, i) } }}
      onFocusOut={() => { out.current = window.setTimeout(() => { pin.current = -1 }, 200) }}>
      {rows.map(r => r.head !== undefined
        ? <h2 class="phead" key={'h' + r.head} style={{ top: r.top + 'px', height: geo.hh + 'px' }}>{monthName(r.head)}</h2>
        : <div class="prow" key={r.start} style={{ top: r.top + 'px', gridTemplateColumns: `repeat(${geo.cols}, ${geo.s}px)`, gridAutoRows: geo.s + 'px' }}>
          {Array.from({ length: r.n }, (_, k) => { const i = r.start + k, p = list.get(i); return p ? <Cell key={i} p={p} i={i} tab={i === tabAt} href={at(p)} /> : <span key={i} class="pcell ph" data-i={i} /> })}
        </div>)}
    </div>
  )
}
const findRow = (pr: Row[], i: number) => { let lo = 0, hi = pr.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (pr[m].start <= i) lo = m; else hi = m - 1 } return lo }
type Album = { album: string; name: string; count: number; cover: string; from: number; to: number }
const span = (a: number, b: number) => { const f = (t: number) => new Date(t).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }), x = f(a), y = f(b); return x === y ? x : x + ' to ' + y }

export function PhotoPage({ id, q, owner }: { id: string; q: URLSearchParams; owner: boolean }) {
  const libs = useApi<PhotoLib[]>('/api/photos/libraries')
  const lib = libs.data?.find(l => l.id === id)
  const albums = q.get('view') === 'albums' && id !== ''
  const words = q.get('q') || '', year = q.get('year') || '', album = q.get('album')
  const list = usePhotoList(albums ? null : baseOf(id, q))
  const albumList = useApi<Album[]>(albums ? '/api/photos/albums?lib=' + encodeURIComponent(id) : null)
  const [text, setText] = useState(words)
  const bar = useRef<HTMLDivElement>(null)
  const nav = (p: Record<string, string>) => {
    const n = new URLSearchParams(q)
    n.delete('at'); n.delete('show')
    for (const k in p) p[k] ? n.set(k, p[k]) : n.delete(k)
    go('#/photos' + (id ? '/' + encodeURIComponent(id) : '') + (String(n) ? '?' + n : ''), true)
  }
  const url = (extra: Record<string, string>) => {
    const n = new URLSearchParams(q)
    n.delete('view')
    for (const k in extra) n.set(k, extra[k])
    return '#/photos' + (id ? '/' + encodeURIComponent(id) : '') + '?' + n
  }
  // Wait for a pause in typing before asking.
  useEffect(() => {
    if (text.trim() === words) return
    const t = setTimeout(() => nav({ q: text.trim() }), 300)
    return () => clearTimeout(t)
  }, [text])
  useEffect(() => setText(t => t.trim() === words ? t : words), [words])

  const missing = (list?.error instanceof ApiError && list.error.status === 404 && !list.ready) || (id !== '' && libs.data && !lib)
  if (missing) return <section class="gate"><h1>Nothing here</h1><p class="lede">This photo library is not here, or you may not see it.</p><a class="btn primary" href="#/">Go home</a></section>
  const viewing = q.has('at') || q.has('show')
  const total = list?.total ?? 0
  return (
    <section class="page library photos">
      <div class="libtop" ref={bar}>
        <div class="head">
          <h1>{id ? lib?.name || '\u00a0' : 'Photos'}</h1>
          {list?.ready && <span class="muted">{words ? `${total} found` : `${total} photo${total === 1 ? '' : 's'}`}</span>}
        </div>
        {id !== '' && <div class="bar-tools" role="group" aria-label="Show">
          <button class="btn" aria-pressed={!albums} onClick={() => nav({ view: '', album: '' })}>All photos</button>
          <button class="btn" aria-pressed={albums} onClick={() => nav({ view: 'albums', album: '', year: '', q: '' })}>Albums</button>
        </div>}
        <div class="bar-tools">
          {owner && !albums && <Menu label="Show" text={'Show: ' + ({ '1': 'Good photos', '0': 'Left out' }[q.get('best') ?? ''] ?? 'All photos')} value={q.get('best') ?? ''}
            options={[{ value: '', label: 'All photos' }, { value: '1', label: 'Good photos' }, { value: '0', label: 'Left out' }]} onPick={v => nav({ best: v })} />}
          {!albums && (list?.years.length || year) ? <Menu label="Year" text={year || 'All years'} value={year}
            options={[{ value: '', label: 'All years' }, ...(list?.years ?? []).map(y => ({ value: String(y), label: String(y) }))]} onPick={v => nav({ year: v })} /> : null}
          {album !== null && !albums && <button class="btn" aria-pressed="true" aria-label={'Album ' + (album || 'top folder') + ', remove'} onClick={() => nav({ album: '', view: 'albums' })}>{album.split('/').pop() || 'Top folder'}<Icon n="close" /></button>}
          {!albums && <label class="searchbox psearch"><Icon n="search" /><input type="search" aria-label="Search photos" placeholder="Search photos" value={text} autocomplete="off" enterkeyhint="search"
            onInput={e => setText(e.currentTarget.value)} onKeyDown={e => { if (e.key === 'Enter') nav({ q: text.trim() }) }} /></label>}
          {!albums && total > 0 && <a class="btn" href={url({ show: 'random' })} onClick={() => { opened.v = true }}><Icon n="play" />Slideshow</a>}
        </div>
      </div>
      <p class="vh" role="status">{list?.ready ? (total ? `${total} photos.` : 'No photos.') : ''}</p>
      {albums ? (albumList.error ? <p class="lede">{albumList.error.message} <button class="btn" onClick={albumList.reload}>Try again</button></p> :
        !albumList.data ? <p class="lede muted">Loading</p> :
        !albumList.data.length ? <p class="lede">No albums.</p> :
        <div class="palbums">{albumList.data.map(a => (
          <a key={a.album} class="palbum" href={url({ album: a.album })} data-fk={'a' + a.album} aria-label={`Album ${a.name}, ${a.count} photos, ${span(a.from, a.to)}`}>
            <img src={a.cover} alt="" loading="lazy" decoding="async" draggable={false} /><b>{a.name}</b><small>{a.count} · {span(a.from, a.to)}</small>
          </a>))}</div>) :
        list?.error && !list.ready ? <p class="lede">{list.error.message} <button class="btn" onClick={() => void list.load(0)}>Try again</button></p> :
        !list?.ready ? <div class="pgrid" style={{ height: '40vh' }} aria-busy="true" /> :
        !total ? <p class="lede">{words ? `Nothing found for \u201c${words}\u201d.` : 'No photos here yet.'}</p> :
        <VGrid key={list.base} list={list} bar={bar} viewing={viewing} at={p => url({ at: p.id })} />}
      {viewing && list && <AtRoot><Viewer list={list} id={id} q={q} owner={owner} /></AtRoot>}
    </section>
  )
}
