import { useEffect, useState } from 'preact/hooks'
import { api, onEvent } from './api'

export type Photo = { id: string; lib: string; album: string; name: string; taken: number; w: number; h: number; thumb: string; view: string; best?: boolean; pick?: boolean | null }
export type PhotoLib = { id: string; name: string; count: number; cover: string | null }
export const PAGE = 100
const enc = encodeURIComponent
// The query of a list, from the library in the address and its filters. Random draws leave the search words out.
export const baseOf = (id: string, q: URLSearchParams, words = true) =>
  [id && 'lib=' + enc(id), q.get('album') !== null && 'album=' + enc(q.get('album')!), q.get('year') && 'year=' + enc(q.get('year')!), (q.get('best') === '1' || q.get('best') === '0') && 'best=' + q.get('best'), words && q.get('q') && 'q=' + enc(q.get('q')!)].filter(Boolean).join('&')
// Dates are UTC, as `taken` is, so a picture has the same day on every screen.
const DAY: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }
export const day = (ms: number) => new Date(ms).toLocaleDateString('en-GB', DAY)
export const monthName = (m: string) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5) - 1)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
export const named = (p: Photo) => `Photo, ${day(p.taken)}, ${p.name}`
type Answer = { total: number; items: Photo[]; years: number[]; months: [string, number][]; at: number | null }

// One filtered list of a library, read a page at a time as it comes near. The gateway tells the months at once, so every row has its place before its photos are there.
export class PList {
  pages = new Map<number, Photo[]>()
  total = 0; years: number[] = []; months: [string, number][] = []
  ready = false; error: Error | null = null
  busy = new Map<number, Promise<void>>(); subs = new Set<() => void>()
  last: string | null = null // the photo that the viewer showed last, for the focus when it closes
  centre = 0
  constructor(public base: string) {}
  get = (i: number) => this.pages.get(Math.floor(i / PAGE))?.[i % PAGE]
  private tell() { this.subs.forEach(f => f()) }
  // The place of a photo in the whole list, or null.
  async where(id: string): Promise<number | null> {
    for (const [p, items] of this.pages) { const k = items.findIndex(x => x.id === id); if (k >= 0) return p * PAGE + k }
    return api<Answer>(`/api/photos?${this.base}&offset=0&limit=1&at=${enc(id)}`).then(d => d.at, () => null)
  }
  // Page 0 has the months.
  load(p: number): Promise<void> {
    const w0 = this.busy.get(p)
    if (w0) return w0
    if (this.pages.has(p)) return Promise.resolve()
    const w = (async () => {
      try {
        const d = await api<Answer>(`/api/photos?${this.base}&offset=${p * PAGE}&limit=${PAGE}`)
        this.pages.set(p, d.items); this.total = d.total; this.years = d.years
        if (p === 0) this.months = d.months
        this.ready = true; this.error = null
      } catch (e) { this.error = e as Error } finally { this.busy.delete(p); this.tell() }
    })()
    this.busy.set(p, w)
    return w
  }
  ensure(a: number, b: number) {
    const lo = Math.max(0, Math.floor(a / PAGE)), hi = Math.min(Math.floor((this.total - 1) / PAGE), Math.floor(b / PAGE))
    this.centre = lo
    if (this.ready) for (let p = lo; p <= hi; p++) void this.load(p)
  }
  // After a change somewhere: the pages near the screen are read again and swapped in together, so that nothing blinks. The rest are dropped.
  async refresh() {
    const keep = [...new Set([0, ...[...this.pages.keys()].filter(p => Math.abs(p - this.centre) <= 2)])]
    const got = await Promise.all(keep.map(p => api<Answer>(`/api/photos?${this.base}&offset=${p * PAGE}&limit=${PAGE}`).then(d => [p, d] as const, () => null)))
    if (got.some(x => !x)) return // what is shown stays
    this.pages = new Map(got.map(x => [x![0], x![1].items]))
    const d0 = got.find(x => x![0] === 0)![1]
    this.total = d0.total; this.years = d0.years; this.months = d0.months
    this.tell()
  }
}

const lists = new Map<string, PList>()
onEvent(e => { if (e === 'unauth') lists.clear() })
export function usePhotoList(base: string | null) {
  const [, tick] = useState(0)
  let l: PList | undefined = base === null ? undefined : lists.get(base)
  if (base !== null && !l) {
    lists.set(base, (l = new PList(base)))
    if (lists.size > 4) lists.delete(lists.keys().next().value!)
  }
  useEffect(() => {
    if (!l) return
    const f = () => tick(n => n + 1), me = l
    me.subs.add(f)
    if (me.ready) void me.refresh(); else if (!me.busy.size) void me.load(0)
    const off = onEvent(e => { if (e === 'stale' && me.ready) void me.refresh() })
    return () => { me.subs.delete(f); off() }
  }, [l])
  return l
}
