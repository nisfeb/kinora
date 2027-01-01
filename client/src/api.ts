import { useEffect, useState } from 'preact/hooks'

export type Art = { poster?: string; backdrop?: string; thumb?: string }
export type Watch = { pos: number; duration: number; done: boolean }
export type Person = { name: string; role: string; job: string }
export type Card = {
  ref: string; ship: string; from: string | null; id: string
  kind: 'movie' | 'show' | 'season' | 'episode' | 'artist' | 'album' | 'track'
  title: string; year: number | null; rating: string | null; index: number | null
  genres: string[]; collections?: string[]; labels?: string[]; people: Person[]; tagline: string; summary: string; studio: string
  duration: number; height: number; added?: number; art: Art
  watch: Watch | null; later: boolean; unwatched?: number
  copies?: string[] // in a list: the refs of the other copies of this film
  show?: string | null; season?: number | null // episodes only
}
export type Detail = Card & {
  parents?: Card[]; children?: Card[]; next?: Card | null; related?: Card[]; download?: boolean; save?: boolean
  versions?: { ref: string; height: number; duration: number; size: number; edition: string }[] // the copies of this film, when there are several
  faces?: Record<string, string> // a picture for each person that TMDB lists by that name
  series?: { name: string; items: Card[] } // the films of its series that the viewer may see, in release order
  trailer?: string // a YouTube key, only for a profile that may be sent there
}
export type Playlist = { id: string; name: string; at: number; items: Card[] }
export type Lists = { later: Card[]; playlists: Playlist[] }
export type Seen = { at: number; done: boolean; item: Card }
export type Row = { id: string; title: string; kind: string; items: Card[] }
export type Me = {
  ship: string; state: 'ok' | 'login' | 'ship-down' | 'offline' | 'no-blob' | 'no-agent'
  owner?: boolean; device?: { id: string; name: string } | null; profile?: string | null
  profiles?: { id: string; name: string; color: string; pin: boolean; owner: boolean }[]
}
export type Library = { ref: string; name: string; kind: string; from: string | null; count: number }
export type Items = { total: number; items: Card[]; genres: string[]; years: number[]; collections: string[]; labels?: string[] }

// This build is served by the ship itself, with no gateway. See vite.config.js.
export const SHIP = import.meta.env.MODE === 'ship'

export class ApiError extends Error {
  status: number
  code: string
  refs?: string[] // the titles that the answer is about
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export async function api<T>(path: string, o: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const method = o.method || 'GET'
  const headers: Record<string, string> = {}
  if (method !== 'GET') headers['X-Kinora'] = '1'
  if (o.body !== undefined) headers['Content-Type'] = 'application/json'
  let res: Response, text: string
  try {
    res = await fetch(path, { method, headers, signal: o.signal, body: o.body === undefined ? undefined : JSON.stringify(o.body) })
    // The body can stop halfway too, by an abort or a lost connection. That is no answer, not an empty one.
    text = await res.text()
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e
    throw new ApiError(0, 'network', 'Cannot reach the server. Check your connection.')
  }
  let data: any = null
  try { data = text ? JSON.parse(text) : null } catch { if (res.ok) throw new ApiError(502, 'bad-answer', 'The server sent an answer that Kinora cannot read.') }
  if (SHIP && res.status === 401) location.href = '/~/login?redirect=/apps/kinora/'
  if (!res.ok) {
    const err = new ApiError(res.status, data?.error || 'error', data?.message || `Something went wrong (${res.status}).`)
    if (Array.isArray(data?.refs)) err.refs = data.refs
    // a profile that the owner removed is chosen again
    const lost = res.status === 401 || (res.status === 403 && err.code === 'profile')
    if (lost && !path.startsWith('/api/me') && !path.startsWith('/api/login')) listeners.forEach(f => f('unauth'))
    throw err
  }
  return data as T
}

// A tiny bus: 'unauth' sends the app back to sign in, 'stale' means cached lists may be old.
const listeners = new Set<(e: string) => void>()
export const onEvent = (f: (e: string) => void) => { listeners.add(f); return () => { listeners.delete(f) } }

// Room events, apart from the rest: a pause by a friend must not reload every list.
export type RoomEvent = { type: 'room' | 'room-over' | 'open'; data: any }
const roomListeners = new Set<(e: RoomEvent) => void>()
export const onRoom = (f: (e: RoomEvent) => void) => { roomListeners.add(f); return () => { roomListeners.delete(f) } }

const cache = new Map<string, unknown>()
export const seed = (path: string, v: unknown) => { if (!cache.has(path)) cache.set(path, v) }
export const peek = <T,>(path: string) => cache.get(path) as T | undefined
export const keep = (path: string, v: unknown) => { cache.set(path, v) }
// One save tells it twice, by its own answer and by the stream. The lists are read again once, after the last.
let late = 0
export const forget = () => { clearTimeout(late); late = window.setTimeout(() => listeners.forEach(f => f('stale')), 100) }
export const wipe = () => { cache.clear(); forget() }

// Cached first, then fresh: a repeat visit paints at once.
export function useApi<T>(path: string | null) {
  const [, tick] = useState(0)
  const [error, setError] = useState<ApiError | null>(null)
  const [ep, setEp] = useState(0)
  const reload = () => setEp(n => n + 1)
  useEffect(() => onEvent(e => { if (e === 'stale') reload() }), [])
  useEffect(() => {
    if (!path) return
    const ac = new AbortController()
    setError(null)
    api<T>(path, { signal: ac.signal }).then(d => { cache.set(path, d); tick(n => n + 1) }, e => {
      if (e.name === 'AbortError') return
      if (e.status === 404) cache.delete(path) // it went, or may not be seen any more
      setError(e)
    })
    return () => ac.abort()
  }, [path, ep])
  const data = path ? (cache.get(path) as T | undefined) : undefined
  return { data, error, loading: !data && !error, reload }
}

// Server-sent events keep lists fresh when something changes elsewhere.
export function listen(before = false) {
  if (SHIP) {
    // A ship sends no events, and each request goes in its log, so nothing asks again by the clock.
    const f = () => { if (!document.hidden) forget() }
    document.addEventListener('visibilitychange', f)
    return () => document.removeEventListener('visibilitychange', f)
  }
  if (typeof EventSource === 'undefined') return () => {}
  const es = new EventSource('/api/events')
  // The browser comes back by itself after a lost line, but not after an error answer.
  let stop = () => es.close(), again = 0
  es.onerror = () => { if (es.readyState === EventSource.CLOSED) again = window.setTimeout(() => { stop = listen(true) }, 5000) }
  const hit = () => forget()
  // what happened while the line was down was not told
  // The first open is not news: the page asked by itself.
  es.addEventListener('open', e => { if (before) { hit(); room('open')(e) } before = true })
  for (const t of ['library', 'lists', 'watch', 'profiles', 'shares']) es.addEventListener(t, hit)
  const room = (type: RoomEvent['type']) => (e: Event) => {
    let data: any = null
    try { data = JSON.parse((e as MessageEvent).data) } catch { /* an open has no data */ }
    roomListeners.forEach(f => f({ type, data }))
  }
  for (const t of ['room', 'room-over'] as const) es.addEventListener(t, room(t))
  return () => { clearTimeout(again); stop() }
}

export const img = (url: string | undefined, w: number) => url ? url + (url.includes('?') ? '&' : '?') + 'w=' + w : undefined

export const fmtTime = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(r).padStart(2, '0')
}
// "Harbor Lights · S2 E4". An episode's own title does not say which show it is from.
export const epLine = (c: Card) => [c.show, c.index == null ? '' : c.season == null ? 'Episode ' + c.index : c.season ? `S${c.season} E${c.index}` : 'Special ' + c.index].filter(Boolean).join(' \u00b7 ')
export const fmtRun = (ms: number) => {
  const m = Math.round(ms / 60000)
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`
}

// A playlist is saved as a whole. The server allows ids of a-z, 0-9 and dashes.
export const savePlaylist = (id: string, name: string, refs: string[]) =>
  api('/api/lists/' + id, { method: 'PUT', body: { name, items: refs } }).then(forget)
export const playable = (c: Card) => c.kind === 'movie' || c.kind === 'episode'
export const isTrack = (c: Card) => c.kind === 'track'
export const isMusic = (c: Card) => c.kind === 'artist' || c.kind === 'album' || c.kind === 'track'
