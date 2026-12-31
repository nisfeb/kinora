// The music queue and its one <audio> element. They live here, outside the routes,
// so the music goes on while the viewer browses. docs/MUSIC.md, "The client".
//
// One runner (pump) owns the sessions. The latest request wins. It closes the open
// session, and only then opens the next, because each open stream takes a slot on
// a friend's ship. A press of next while it works only moves the target.
import { useEffect, useRef, useState } from 'preact/hooks'
import { load, save } from './store'
import { api, ApiError, Card, Detail, img } from './api'
import { capabilities } from './caps'
import { isTv, mediaKey } from './focus'
import { hlsConfig, loadHls } from './hls'
import { toast } from './ui'

export type Q = { ref: string; title: string; artist: string; album: string; art?: string; duration: number; from: string | null }
type E = Q & { uid: number; rich?: boolean }
type Repeat = 'off' | 'all' | 'one'
type St = { q: E[]; orig: E[]; i: number; shuffle: boolean; repeat: Repeat; playing: boolean; busy: boolean; vol: number; muted: boolean }
type Session = { id: string; mode: 'direct' | 'remux' | 'transcode'; url: string; at: number }
type Want = { n: number; at: number; play: boolean; tries: number }

const VOL = 'kinora.volume'
const sleep = (ms: number) => new Promise<void>(ok => setTimeout(ok, ms))

export const toQ = (c: Card, ctx: Partial<Q> = {}): Q => ({
  ref: c.ref, title: c.title, from: c.from, duration: c.duration,
  artist: c.people.find(p => p.job === 'artist')?.name ?? ctx.artist ?? '', album: ctx.album ?? '', art: c.art.poster ?? ctx.art,
})

let s: St = { q: [], orig: [], i: 0, shuffle: false, repeat: 'off', playing: false, busy: false, vol: 1, muted: false }
let time = { t: 0, dur: 0 }
const subs = new Set<() => void>(), tsubs = new Set<() => void>()
let uid = 0
let el: HTMLAudioElement | null = null
let want: Want | null = null // what should be playing now. null: nothing.
let seq = 0
let sid = '', sidN = -1      // the open session, and the request it serves
let endedSid = '', endedMs = 0 // a session that played to its end, and its length
let busy = false, run: Promise<void> = Promise.resolve()
let hls: any = null
let gen = 0, live = false    // live: the element is attached to the current session
let fails = 0, reopens: number[] = []

const cur = () => s.q[s.i]
const set = (p: Partial<St>) => { s = { ...s, ...p }; subs.forEach(f => f()); meta() }
const tick = (t: number, dur: number) => {
  const a = Math.floor(t), b = Math.floor(dur)
  if (a === Math.floor(time.t) && b === Math.floor(time.dur)) return
  time = { t, dur }; tsubs.forEach(f => f())
}

// A hook over a part of the state. It draws again only when that part changes.
export function useMusic<T>(sel: (s: St) => T): T {
  const [, bump] = useState(0)
  const f = useRef(sel)
  f.current = sel
  const v = sel(s), last = useRef(v)
  last.current = v
  useEffect(() => {
    const w = () => { if (!Object.is(f.current(s), last.current)) bump(n => n + 1) }
    subs.add(w); w()
    return () => { subs.delete(w) }
  }, [])
  return v
}
export function useTime() {
  const [, bump] = useState(0)
  useEffect(() => { const w = () => bump(n => n + 1); tsubs.add(w); return () => { tsubs.delete(w) } }, [])
  return time
}

// ---- the element ----
function audio() {
  if (el) return el
  const a = (el = document.createElement('audio'))
  a.preload = 'auto'
  const v = load(VOL)
  if (v !== null) a.volume = Math.min(1, Math.max(0, Number(v) || 0))
  set({ vol: a.volume })
  document.body.append(a)
  const on = (t: string, f: () => void) => a.addEventListener(t, f)
  on('playing', () => { fails = 0; set({ playing: true, busy: false }) })
  on('pause', () => { if (!live || a.ended) return; set({ playing: false }); void ping('paused', false) })
  on('waiting', () => { if (live) set({ busy: true }) })
  on('canplay', () => { if (live) set({ busy: false }) })
  on('timeupdate', () => { if (live) { tick(a.currentTime, isFinite(a.duration) ? a.duration : (cur()?.duration ?? 0) / 1000); pos() } })
  on('durationchange', () => { if (live) tick(a.currentTime, isFinite(a.duration) ? a.duration : 0) })
  on('volumechange', () => { save(VOL, String(a.volume)); set({ vol: a.volume, muted: a.muted }) })
  on('ended', () => { if (!live) return; live = false; endedSid = sid; endedMs = Math.round(a.duration * 1000); step(1, true) })
  on('error', () => {
    if (!live) return
    // A plain file says nothing about why it broke, so ask before opening it again.
    const id = sid
    ping('paused', true).then(() => { if (id === sid && live) trackFailed('It cannot be played here.') })
  })
  setInterval(() => { void ping(a.paused ? 'paused' : 'playing', !a.paused) }, 30000)
  addEventListener('pagehide', () => { if (sid) { navigator.sendBeacon(`/api/play/${sid}/stop`); sid = '' } })
  // back from the browser's page cache: that session is over, so open one again, at its place and silent
  addEventListener('pageshow', e => { if (e.persisted && want) request(a.currentTime * 1000, false) })
  return a
}

// ---- the session ----
// Progress is only a sign of life and the way a stop or a vanished session is heard. A position inside a track is not kept.
function ping(state: 'playing' | 'paused', resume: boolean) {
  const id = sid
  if (!id || !el) return Promise.resolve()
  return api(`/api/play/${id}/progress`, { method: 'POST', body: { pos: Math.round(el.currentTime * 1000), state } }).then(() => {}, (e: ApiError) => {
    if (id !== sid) return
    if (e.status === 403) tookPlace(e.message)
    else if (e.status === 404) recover(resume)
  })
}
// A quiet close: a 401 here must not send the app to the sign-in page again.
const closeSession = async (id: string, done: boolean) => {
  const h = { 'X-Kinora': '1', 'Content-Type': 'application/json' }
  if (done) await fetch(`/api/play/${id}/progress`, { method: 'POST', headers: h, body: JSON.stringify({ pos: endedMs, state: 'ended' }) }).catch(() => {})
  await fetch(`/api/play/${id}`, { method: 'DELETE', headers: h }).catch(() => {})
}

function detach() {
  ++gen; live = false
  hls?.destroy(); hls = null
  if (el) { el.pause(); el.removeAttribute('src'); el.load() }
}

function request(at = 0, play = true) {
  const e = cur()
  if (!e) return
  want = { n: ++seq, at, play, tries: 0 }
  detach()
  set({ busy: true, playing: play })
  tick(at / 1000, e.duration / 1000)
  if (!e.rich) {
    e.rich = true
    api<Detail>('/api/items/' + e.ref).then(d => {
      const ar = d.parents?.[0], al = d.parents?.[d.parents.length - 1]
      e.artist = e.artist || d.people.find(p => p.job === 'artist')?.name || ar?.title || ''
      e.album = e.album || al?.title || ''
      e.art = e.art || d.art.poster || al?.art.poster || ar?.art.poster
      set({})
    }, () => {})
  }
  void pump()
}

function pump() {
  if (busy) return run
  busy = true
  run = (async () => {
    try {
      for (;;) {
        const w = want
        if (sid && (!w || sidN !== w.n)) { const old = sid; sid = ''; await closeSession(old, endedSid === old); continue }
        const e = cur()
        if (!w || !e || sidN === w.n) return
        let r: Session
        try {
          r = await api<Session>('/api/play', { method: 'POST', body: { ref: e.ref, caps: capabilities(), height: null, audio: null, sub: null, version: null, at: w.at ? Math.round(w.at) : null } })
        } catch (err) {
          if (want !== w) continue
          const x = err as ApiError
          if (x.status === 401) { want = null; continue }
          // A gateway or a ship that restarts is given a moment. Anything else means this track cannot play.
          if ((x.status === 503 || x.status === 0) && ++w.tries < 4) { await sleep(1500); continue }
          want = null; trackFailed(x.message || 'It cannot be played.'); continue
        }
        sid = r.id; sidN = w.n
        if (want === w) void attach(r, w)
      }
    } finally { busy = false }
  })()
  return run
}

async function attach(r: Session, w: Want) {
  const a = audio(), g = ++gen, start = r.at / 1000
  live = true
  const lost = () => g !== gen
  if (r.mode === 'direct') {
    a.src = r.url
    if (start > 0) a.addEventListener('loadedmetadata', () => { if (!lost()) a.currentTime = start }, { once: true })
  } else {
    let Hls
    try { Hls = await loadHls() } catch { if (!lost()) trackFailed('The player could not load.'); return }
    if (lost()) return
    if (Hls.isSupported()) {
      const h = new Hls(hlsConfig(start))
      hls = h
      let net = 0, media = 0
      h.on(Hls.Events.ERROR, (_e: unknown, d: any) => {
        if (lost()) return
        const code = d.response?.code
        if (d.type === Hls.ErrorTypes.NETWORK_ERROR && (code === 404 || code === 410)) return recover(true)
        if (d.type === Hls.ErrorTypes.NETWORK_ERROR && code === 401) return void ping('playing', true) // it hears the same 401 and sends the app to the sign-in page
        if (d.type === Hls.ErrorTypes.NETWORK_ERROR && code === 403) return tookPlace('The owner stopped this stream, or no longer shares it.')
        if (!d.fatal && d.details !== 'mediaSourceRequiresReset') return // hls.js puts that right by itself, without end
        if (d.type === Hls.ErrorTypes.NETWORK_ERROR) { if (net++ < 2) h.startLoad(); else trackFailed('It stopped loading.') }
        else if (d.type === Hls.ErrorTypes.MEDIA_ERROR && media++ < 2) { if (d.fatal) h.recoverMediaError() }
        else trackFailed('It cannot be played here.')
      })
      h.loadSource(r.url)
      h.attachMedia(a)
    } else if (a.canPlayType('application/vnd.apple.mpegurl')) {
      a.src = r.url
      if (start > 0) a.addEventListener('loadedmetadata', () => { if (!lost()) a.currentTime = start }, { once: true })
    } else return trackFailed('This browser cannot play streamed audio.')
  }
  if (!w.play) { set({ playing: false, busy: false }); return }
  try { await a.play() } catch (err) {
    if (lost()) return
    const n = (err as Error).name
    // The browser wants a tap first. That is not a bad track, so it stays and waits.
    if (n === 'NotAllowedError') { set({ playing: false, busy: false }); toast('Press play to start the music.') }
    else if (n !== 'AbortError') trackFailed('It cannot be played here.')
  }
}

// A session that vanished is opened again at its place, a few times.
function recover(resume: boolean) {
  const now = Date.now()
  reopens = reopens.filter(t => now - t < 60000)
  if (reopens.length >= 3) return trackFailed('It keeps stopping.')
  reopens.push(now)
  request((el?.currentTime || 0) * 1000, resume)
}

// A track that cannot play is skipped. When every track has failed in a row, the queue stops.
function trackFailed(why: string) {
  const e = cur()
  want = null; detach()
  const all = ++fails >= s.q.length
  toast(`Could not play ${e ? '\u201c' + e.title + '\u201d' : 'this track'}. ${why}${all ? '' : ' Skipping.'}`)
  if (all) { fails = 0; return endQueue() }
  step(1, false)
}

// A newer stream on this device took the place, or the owner ended it. That is an end, not a failure, so nothing opens again.
function tookPlace(why: string) {
  toast(why)
  fails = 0
  endQueue()
}

function endQueue() {
  want = null; ++seq; detach()
  set({ i: 0, playing: false, busy: false })
  tick(0, 0)
  void pump()
}

function step(d: 1 | -1, auto: boolean) {
  const { q, i, repeat } = s
  if (auto && repeat === 'one') return request()
  const n = i + d
  if (n >= 0 && n < q.length) { set({ i: n }); return request() }
  if (repeat === 'all') { set({ i: d > 0 ? 0 : q.length - 1 }); return request() }
  if (d > 0) return endQueue()
  request()
}

// ---- what the views call ----
const shuffled = <T,>(l: T[]) => { const a = [...l]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] } return a }
const entry = (q: Q): E => ({ ...q, uid: ++uid })
const media = () => navigator.mediaSession ?? null

export function playQueue(items: Q[], at?: number, shuffle = s.shuffle) {
  if (!items.length) return
  at ??= shuffle ? Math.floor(Math.random() * items.length) : 0
  const orig = items.map(entry)
  const first = orig[Math.min(at, orig.length - 1)]
  audio(); handlers()
  fails = 0; reopens = []
  set({ orig, shuffle, q: shuffle ? [first, ...shuffled(orig.filter(e => e !== first))] : orig, i: shuffle ? 0 : orig.indexOf(first) })
  request()
}
// Next to play, or last in the queue. With nothing queued they just start.
export function enqueue(items: Q[], next: boolean) {
  if (!items.length) return
  if (!s.q.length) return playQueue(items)
  const add = items.map(entry)
  const at = (l: E[], k: number) => [...l.slice(0, k), ...add, ...l.slice(k)]
  set({
    q: next ? at(s.q, s.i + 1) : [...s.q, ...add],
    orig: next ? at(s.orig, s.orig.indexOf(cur()) + 1) : [...s.orig, ...add],
  })
  toast(items.length > 1 ? `${items.length} tracks ${next ? 'play next' : 'added to the queue'}.` : `\u201c${items[0].title}\u201d ${next ? 'plays next' : 'added to the queue'}.`)
}
export const jump = (i: number) => { set({ i }); request() }
export function remove(e: E) {
  const k = s.q.indexOf(e)
  if (k < 0) return
  const q = s.q.filter(x => x !== e), orig = s.orig.filter(x => x !== e)
  if (!q.length) { void stop(); return }
  const was = k === s.i
  set({ q, orig, i: k < s.i ? s.i - 1 : Math.min(s.i, q.length - 1) })
  if (was) request()
}
export function toggle() {
  if (!s.q.length) return
  if (el && live && (hls || el.src)) { if (el.paused) el.play().catch(refused); else el.pause() }
  else if (want) { want.play = !s.playing; set({ playing: want.play }) } // the track is still being opened, and does this when it is there
  else request() // nothing is loaded: start the current track
}
const refused = (e: Error) => { if (e.name === 'NotAllowedError') toast('Press play to start the music.') }
export const next = () => { if (s.q.length) step(1, false) }
export function prev() {
  if (!s.q.length) return
  if (el && live && el.currentTime > 3) el.currentTime = 0
  else step(-1, false)
}
export const seek = (secs: number) => { if (el && live && isFinite(secs)) el.currentTime = Math.max(0, secs) }
export function setVolume(v: number) { const a = audio(); a.muted = false; a.volume = Math.min(1, Math.max(0, v)) }
export const mute = () => { const a = audio(); a.muted = !a.muted }
export function toggleShuffle() {
  if (!s.q.length) return set({ shuffle: !s.shuffle })
  const c = cur()
  if (!s.shuffle) set({ shuffle: true, q: [c, ...shuffled(s.q.filter(e => e !== c))], i: 0 })
  else set({ shuffle: false, q: [...s.orig], i: s.orig.indexOf(c) })
}
export const cycleRepeat = () => set({ repeat: ({ off: 'all', all: 'one', one: 'off' } as const)[s.repeat] })

// A film, a sign out and a change of profile end the music. This answers when the session is closed.
export function stop(): Promise<void> {
  if (!s.q.length && !sid && !busy) return Promise.resolve()
  want = null; ++seq; fails = 0; reopens = []; shown = ''
  detach()
  const ms = media()
  if (ms) { try { for (const a of ACTIONS) ms.setActionHandler(a, null); ms.metadata = null; ms.playbackState = 'none' } catch { /* an older browser */ } }
  set({ q: [], orig: [], i: 0, playing: false, busy: false })
  tick(0, 0)
  return Promise.race([pump(), sleep(2000)])
}
export const active = () => s.q.length > 0 || !!sid || busy

// ---- media keys and the lock screen ----
const ACTIONS = ['play', 'pause', 'previoustrack', 'nexttrack', 'seekto', 'stop'] as const
function handlers() {
  const ms = media()
  if (!ms) return
  const h: Record<string, MediaSessionActionHandler> = {
    play: () => { if (!s.playing) toggle() }, pause: () => { if (s.playing) toggle() }, previoustrack: prev, nexttrack: next,
    seekto: d => seek(d.seekTime ?? 0), stop: () => { void stop() },
  }
  try { for (const a of ACTIONS) ms.setActionHandler(a, h[a]) } catch { /* an older browser lacks some of these */ }
}
// A TV sends its play keys to the page as key presses. A desktop browser uses the handlers above, and both would act twice.
addEventListener('keydown', e => {
  if (!isTv() || !s.q.length) return
  switch (mediaKey(e)) {
    case 'MediaPlayPause': toggle(); return
    case 'MediaPlay': if (!s.playing) toggle(); return
    case 'MediaPause': if (s.playing) toggle(); return
    case 'MediaTrackNext': next(); return
    case 'MediaTrackPrevious': prev(); return
    case 'MediaFastForward': seek((el?.currentTime ?? 0) + 30); return
    case 'MediaRewind': seek((el?.currentTime ?? 0) - 10); return
    case 'MediaStop': void stop()
  }
})
let shown = ''
function meta() {
  const ms = media(), e = cur()
  if (!ms || !e) return
  try {
    ms.playbackState = s.playing ? 'playing' : 'paused'
    const k = [e.uid, e.title, e.artist, e.album, e.art].join('|')
    if (k === shown) return
    shown = k
    ms.metadata = new MediaMetadata({ title: e.title, artist: e.artist, album: e.album, artwork: e.art ? [{ src: new URL(img(e.art, 300)!, location.href).href, sizes: '300x300' }] : [] })
  } catch { /* ignore */ }
}
function pos() {
  try { if (el && isFinite(el.duration) && el.duration > 0) navigator.mediaSession?.setPositionState({ duration: el.duration, position: Math.min(el.currentTime, el.duration), playbackRate: 1 }) } catch { /* ignore */ }
}
