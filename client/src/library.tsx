import { useEffect, useRef, useState } from 'preact/hooks'
import { api, Card, Items, keep, Library, peek, SHIP, useApi } from './api'
import { useRestore } from './focus'
import { ListView, useBarHeight, useView, ViewMenu } from './libview'
import { go } from './route'
import { TrackList } from './musicui'
import { SelectBar, SelectButton, useSelection } from './select'
import { SurpriseButton } from './surprise'
import { CardView, Icon, Menu } from './ui'

const SORTS = [
  { value: 'title', label: 'Title' }, { value: 'added', label: 'Recently added' }, { value: 'year', label: 'Year' },
  { value: 'rating', label: 'Rating' }, { value: 'duration', label: 'Length' },
]
const ORDER: Record<string, [string, string]> = { // ascending, descending
  title: ['A to Z', 'Z to A'], added: ['Oldest first', 'Newest first'], year: ['Oldest first', 'Newest first'],
  rating: ['Mildest first', 'Strictest first'], duration: ['Shortest first', 'Longest first'],
}
const PAGE = 60
const NONE: Card[] = []
const FILTERS = ['genre', 'year', 'collection', 'label']

// A music library lists artists, and its tabs list albums or tracks.
const MUSIC_TABS = [{ value: '', label: 'Artists' }, { value: 'album', label: 'Albums' }, { value: 'track', label: 'Tracks' }]
const UNIT: Record<string, [string, string]> = { '': ['artist', 'artists'], album: ['album', 'albums'], track: ['track', 'tracks'] }

export function LibraryPage({ ref0, q, owner }: { ref0: string; q: URLSearchParams; owner: boolean }) {
  const libs = useApi<Library[]>('/api/libraries').data
  const lib = libs?.find(l => l.ref === ref0)
  const music = lib?.kind === 'music'
  const kind = music && (q.get('kind') === 'album' || q.get('kind') === 'track') ? q.get('kind')! : ''
  const sorts = music ? SORTS.filter(s => s.value === 'title' || s.value === 'added' || (s.value === 'year' && kind === 'album')) : SORTS
  const unwatched = q.get('unwatched') === '1'
  const f = Object.fromEntries(FILTERS.map(k => [k, q.get(k) || '']))
  const { genre, year, collection, label } = f
  // A series runs from its first film to its last, unless the viewer chose another order.
  const own = sorts.some(s => s.value === q.get('sort'))
  const sort = own ? q.get('sort')! : collection && sorts.some(s => s.value === 'year') ? 'year' : 'title'
  const dir = q.get('dir') || (!own && collection ? 'asc' : sort === 'added' || sort === 'year' || sort === 'rating' ? 'desc' : 'asc')
  // With no library, every title that this profile can see, local and from friends.
  const filter = (kind ? '&kind=' + kind : '') +
    FILTERS.map(k => f[k] ? `&${k}=` + encodeURIComponent(f[k]) : '').join('') + (unwatched ? '&unwatched=1' : '')
  const base = `/api/items?${ref0 ? 'lib=' + encodeURIComponent(ref0) + '&' : ''}sort=${sort}&dir=${dir}` + filter
  const first = useApi<Items>(base + `&offset=0&limit=${PAGE}`)
  // The later pages are kept with the cached ones, so Back finds the title it left.
  const held = base + '&more', more = peek<Card[]>(held) ?? NONE
  const [, tick] = useState(0)
  const [view, setView] = useView()
  const bar = useBarHeight()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const now = useRef(base)
  now.current = base
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => setFailed(false), [base])
  // The first page is read again when something changes. The later ones must follow, or a title that moved between them is lost.
  useEffect(() => {
    if (!first.data || !more.length) return
    let live = true
    const from = first.data.items.length, to = from + more.length
    const read = async () => {
      const all: Card[] = []
      while (from + all.length < to) {
        const d = await api<Items>(base + '&offset=' + (from + all.length) + '&limit=' + Math.min(200, to - from - all.length))
        if (!live) return
        if (!d.items.length) break
        all.push(...d.items)
      }
      keep(held, all)
      tick(n => n + 1)
    }
    read().catch(() => {}) // what is shown stays
    return () => { live = false }
  }, [base, first.data])
  const seen = new Set<string>()
  const items = first.data ? [...first.data.items, ...more].filter(c => !seen.has(c.ref) && seen.add(c.ref)) : []
  const got = first.data ? first.data.items.length + more.length : 0
  const total = first.data?.total ?? 0
  const genres = first.data?.genres ?? [], years = first.data?.years ?? [], collections = first.data?.collections ?? []
  const nav = (p: Record<string, string>) => {
    const n = new URLSearchParams(q)
    for (const k in p) p[k] ? n.set(k, p[k]) : n.delete(k)
    go((ref0 ? '#/lib/' + encodeURIComponent(ref0) : '#/all') + (String(n) ? '?' + n : ''), true)
  }
  useEffect(() => {
    const el = end.current
    if (!el || !first.data || got >= total || busy || failed) return
    const io = new IntersectionObserver(es => {
      if (!es[0].isIntersecting) return
      setBusy(true)
      const asked = base
      // An answer is dropped when the pages before it were read again meanwhile. A failure stops the paging until the user asks again.
      api<Items>(asked + `&offset=${got}&limit=${PAGE}`).then(d => { if ((peek<Card[]>(held) ?? NONE) === more) keep(held, [...more, ...d.items]) }, () => { if (asked === now.current) setFailed(true) }).finally(() => setBusy(false))
    }, { rootMargin: '600px' })
    io.observe(el)
    return () => io.disconnect()
  }, [base, got, more, total, busy, failed, !!first.data])
  useRestore(!!first.data)
  const sel = useSelection({ owner: owner && kind !== 'track', items, total: first.data?.total, base, filter })

  return (
    <section class="page library">
      <div class="libtop" ref={bar}>
      <div class="head">
        <h1>{ref0 ? lib?.name || '\u00a0' : 'All titles'}</h1>
        {first.data && <span class="muted">{total} {(music ? UNIT[kind] : ['title', 'titles'])[total === 1 ? 0 : 1]}</span>}
      </div>
      {music && <div class="bar-tools" role="group" aria-label="Show">{MUSIC_TABS.map(t => <button key={t.value} class="btn" aria-pressed={kind === t.value} onClick={() => nav({ kind: t.value, sort: '', dir: '', genre: '', year: '' })}>{t.label}</button>)}</div>}
      <div class="bar-tools">
        <Menu label="Sort by" text={'Sort: ' + sorts.find(s => s.value === sort)?.label} value={sort} options={sorts}
          onPick={v => nav({ sort: v, dir: '' })} />
        <button class="btn" aria-label={dir === 'asc' ? 'Ascending' : 'Descending'} title="Change order" onClick={() => nav({ dir: dir === 'asc' ? 'desc' : 'asc' })}>{ORDER[sort][dir === 'asc' ? 0 : 1]}</button>
        {kind !== 'track' && <ViewMenu view={view} onPick={setView} />}
        {!first.data && !first.error && <><span class="sk sk-pill" /><span class="sk sk-pill" /><span class="sk sk-pill" /></>}
        {genres.length > 0 && <Menu label="Genre" text={genre || 'All genres'} value={genre}
          options={[{ value: '', label: 'All genres' }, ...genres.map(g => ({ value: g, label: g }))]} onPick={v => nav({ genre: v })} />}
        {(years.length > 0 || year) && <Menu label="Year" text={year || 'All years'} value={year}
          options={[{ value: '', label: 'All years' }, ...years.map(y => ({ value: String(y), label: String(y) }))]} onPick={v => nav({ year: v })} />}
        {(collections.length > 0 || collection) && <Menu label="Collection" text={collection || 'All collections'} value={collection}
          options={[{ value: '', label: 'All collections' }, ...collections.map(c => ({ value: c, label: c }))]} onPick={v => nav({ collection: v })} />}
        {label && <button class="btn" aria-pressed="true" aria-label={'Label ' + label + ', remove'} onClick={() => nav({ label: '' })}>Label: {label}<Icon n="close" /></button>}
        {!music && <SurpriseButton scope={ref0} shows={lib?.kind === 'show'} genre={genre} extra={FILTERS.filter(k => k !== 'genre' && f[k]).map(k => `&${k}=` + encodeURIComponent(f[k])).join('')} />}
        {!music && <button class="btn" aria-pressed={unwatched} onClick={() => nav({ unwatched: unwatched ? '' : '1' })}>Unwatched</button>}
        {(genre || year || collection || label || unwatched) && <button class="btn" onClick={() => nav({ genre: '', year: '', collection: '', label: '', unwatched: '' })}>Clear filters</button>}
        {owner && !SHIP && kind !== 'track' && (sel.on || (first.data ? total > 0 : !first.error)) && <SelectButton sel={sel} />}
      </div>
      </div>
      {sel.on && <SelectBar sel={sel} />}
      {first.error && !first.data ? <p class="lede">{first.error.message} <button class="btn" onClick={first.reload}>Try again</button></p> :
        !first.data ? <div class="grid">{Array.from({ length: 18 }, (_, i) => <div key={i} class="sk sk-card" />)}</div> :
        !items.length ? <p class="lede">Nothing matches.</p> :
        kind === 'track' ? <TrackList items={items} /> :
        view === 'list' ? <ListView items={items} sorts={sorts} sort={sort} dir={dir} onSort={(sort, dir) => nav({ sort, dir })} pick={sel.pick} has={sel.has} /> :
        <div class="grid">{items.map(c => <CardView key={c.ref} c={c} pick={sel.pick} on={sel.has(c)} />)}</div>}
      {failed && <p class="lede">Could not load more. <button class="btn" onClick={() => setFailed(false)}>Try again</button></p>}
      <div ref={end} class="end" aria-hidden="true" />
    </section>
  )
}
