import { useEffect, useRef, useState } from 'preact/hooks'
import { load, save } from './store'
import { api, ApiError, Card, Detail, fmtTime, img, Lists, playable, SHIP, useApi } from './api'
import { capabilities } from './caps'
import { focusEl, isBack, isTv, mediaKey } from './focus'
import { go, href } from './route'
import { hlsConfig, loadHls } from './hls'
import { NO_STEER, parseRoom, RoomNote, RoomStrip, useRoom } from './roomplay'
import { skipAt } from './skip'
import { Icon, Menu, Modal, Dialog, Slider, toast, Waiting } from './ui'

type Sub = { n: number; lang: string; title: string; forced: boolean; kind: 'text' | 'image'; file?: number } // `file` is set on a track from the internet
type Play = {
  duration: number; segs: number[]; heights: number[]
  audio: { n: number; lang: string; title: string; codec: string; channels: number }[]
  subs: Sub[]; versions: { n: number; height: number; codec: string; size: number }[]
  chapters: { at: number; title: string }[]
}
type Session = { id: string; mode: 'direct' | 'remux' | 'transcode'; url: string; play: Play; at: number; audio: number | null; sub: number | null; next: Card | null; prev: Card | null }
type Pick = { height: number | null; audio: number | null; sub: number | null; version: number | null }
type Thumbs = { interval: number }

const VOL = 'kinora.volume'
// The sleep timer outlives one player, because Up next opens the next episode in a new one. It is not saved: a new start of the app has it off.
// `left` counts only the time that a film plays, so a pause (the phone, the door) does not use it up.
type Sleep = { mode: 'off' | 'end' | 'time'; left: number; mins: number }
const SLEEP_OFF: Sleep = { mode: 'off', left: 0, mins: 0 }
let sleep0: Sleep = SLEEP_OFF
const LAST = 60000 // the note "Keep watching" shows for the last minute
// Seconds shown since the source was attached, which a recovery does again. A damaged part is loaded and buffered
// again each time, so only playing on says that the last recovery worked.
const playedFor = (el: HTMLVideoElement) => { let t = 0; for (let i = 0; i < el.played.length; i++) t += el.played.end(i) - el.played.start(i); return t }
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2]
const KEYS: [string, string][] = [
  ['Space or K', 'Play and pause'], ['Left, Right or J, L', 'Back and forward 10 seconds'], ['Up, Down', 'Volume'], ['M', 'Mute'],
  ['F', 'Full screen'], ['P', 'Picture in picture'], ['C', 'Next subtitle track'], ['< and >', 'Slower and faster'],
  ['N', 'Next title'], ['S', 'Skip the intro, recap or credits'], ['?', 'This list'], ['Escape', 'Close, or leave the player'],
]
// A language as one short code: eng and fre become en and fr. Text that is no code stays as it is. und and nothing match nothing.
const lg = (x: string) => { if (!x || x === 'und') return ''; try { return Intl.getCanonicalLocales(x)[0] } catch { return x } }
// The text track of the other copy that speaks this language: the same code first, else the same code before the dash.
const sameLanguage = (subs: Sub[], lang: string) => {
  const text = subs.filter(t => t.kind === 'text'), want = lg(lang)
  if (!want) return undefined
  return (text.find(t => t.lang === lang) ?? text.find(t => lg(t.lang) === want) ?? text.find(t => lg(t.lang).split('-')[0] === want.split('-')[0]))?.n
}
// An Android TV draws a large grey play button over a video with no poster. This one cannot be seen.
const NO_POSTER = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=='
const FIND = -1 // the entry of the subtitle menu that is no track
const label = (x: { lang: string; title: string; file?: number }, i: number) => x.file ? x.lang.toUpperCase() + ' \u00b7 file ' + x.file : [x.title, x.lang && x.lang.toUpperCase()].filter(Boolean).join(' / ') || 'Track ' + (i + 1)

export function Player({ ref0, q, owner }: { ref0: string; q: URLSearchParams; owner?: boolean }) {
  const video = useRef<HTMLVideoElement>(null)
  const shell = useRef<HTMLDivElement>(null)
  // Everything that must outlive a render and that callbacks read.
  const m = useRef({
    sid: '', hls: null as any, pos: 0, held: false, stay: false, opening: false, dur: 0, hide: 0, ticker: 0, seekT: 0, reopens: [] as number[], gen: 0, clock: 0,
    pick: { height: null, audio: null, sub: null, version: null } as Pick, subSel: null as number | null, thumbs: null as Thumbs | null, menu: null as HTMLElement | null,
  })
  const { data: card, error: cardError } = useApi<Detail>('/api/items/' + ref0)
  // What the cache held at the start may be old. The place to resume is read from the answer that came after it.
  const cached = useRef(card)
  const fresh = card !== cached.current ? card : undefined
  const [phase, setPhase] = useState<'wait' | 'ask' | 'ok' | 'error'>('wait')
  const [err, setErr] = useState('')
  const [retry, setRetry] = useState(true)
  const [s, setS] = useState<Session | null>(null)
  const [subSel, setSubSel] = useState<number | null>(null)
  const [shown, setShown] = useState(true)
  const [fs, setFs] = useState(false)
  const [count, setCount] = useState<number | null>(null)
  const [ui, setUi] = useState({ t: 0, dur: 0, paused: true, busy: true, buf: [] as [number, number][], vol: 1, muted: false })
  const atParam = q.get('at')
  const listId = q.get('list')
  const [rate, setRate] = useState(1)
  const [help, setHelp] = useState(false)
  const [sl, setSl] = useState(sleep0)
  const [rested, setRested] = useState(false) // the timer ended the stream, and the panel asks whether to go on
  const setSleep = (v: Sleep) => { sleep0 = v; setSl(v) }
  const [finder, setFinder] = useState<any>(null) // the panel for subtitles from the internet, when it is open
  const lists = useApi<Lists>(listId ? '/api/lists' : null).data
  // In a playlist the next title is the next one in the list. Otherwise it is the next episode.
  const pl = lists?.playlists.find(p => p.id === listId)
  const at = pl ? pl.items.findIndex(c => c.ref === ref0) : -1
  const around = (d: 1 | -1) => (at >= 0 ? (d > 0 ? pl!.items.slice(at + 1) : pl!.items.slice(0, at).reverse()).find(playable) ?? null : null)
  const nxt = pl && at >= 0 ? around(1) : s?.next ?? null
  const prv = pl && at >= 0 ? around(-1) : s?.prev ?? null
  // Watching together: the hook keeps the video with the room, and every control that steers asks it first.
  const rm = useRoom({ key: parseRoom(q.get('room')), video, phase, dur: () => m.current.dur, poke: () => poke(), gone: () => api('/api/items/' + ref0).then(() => false, (e: ApiError) => e.status === 404) })
  const steerOff = rm.on && !rm.view.may
  const why = steerOff ? NO_STEER : undefined
  const playUrl = (c: Card) => href('play', c.ref) + '?at=0' + (listId ? '&list=' + encodeURIComponent(listId) : '')

  const sync = () => {
    const el = video.current
    if (!el) return
    const b: [number, number][] = []
    for (let i = 0; i < el.buffered.length; i++) b.push([el.buffered.start(i), el.buffered.end(i)])
    const mm = m.current
    // A player that is loading or was let go stands at 0, and that is not where the viewer is.
    if (mm.sid && !mm.held) mm.pos = el.currentTime
    if (isFinite(el.duration)) mm.dur = el.duration
    setUi(u => ({ ...u, t: el.currentTime, dur: mm.dur, paused: el.paused, buf: b, vol: el.volume, muted: el.muted }))
  }
  const poke = () => {
    setShown(true)
    clearTimeout(m.current.hide)
    m.current.hide = window.setTimeout(() => { if (video.current && !video.current.paused && !shell.current?.querySelector('[data-trap]')) setShown(false) }, 3000)
  }
  // The end of this session. The server says why only once, so a player that went
  // on asking would hear 404 next and open the stream that the owner just stopped.
  const fail = (msg: string, can = true) => {
    const mm = m.current
    video.current?.pause()
    mm.gen++; mm.opening = false; mm.hls?.destroy(); mm.hls = null
    if (mm.sid) api(`/api/play/${mm.sid}`, { method: 'DELETE' }).catch(() => {})
    mm.sid = ''
    setErr(msg); setRetry(can); setPhase('error'); setShown(true)
  }

  // Progress goes to the server every 30 seconds, on pause and on seek. The server
  // ends a session that stays silent, so a paused player reports too.
  const report = (state: 'playing' | 'paused' | 'ended') => {
    const mm = m.current, sid = mm.sid
    if (!sid) return Promise.resolve()
    return api(`/api/play/${sid}/progress`, { method: 'POST', body: { pos: Math.round(mm.pos * 1000), state } }).then(() => {}, (e: ApiError) => {
      // While another stream opens, the old one may already be gone, and that is no news. After the end nothing is missed until someone plays again.
      if (sid !== mm.sid || mm.opening) return
      if (e.status === 403) fail(e.message, canRetry(e))
      else if (e.status === 404 && !video.current?.ended) recover()
    })
  }
  // A refusal that asking again cannot change. A stopped stream or a full house is not one.
  const canRetry = (e: unknown) => !(e instanceof ApiError && (e.status === 404 || e.status === 501 || (e.status === 403 && e.code !== 'stopped' && e.code !== 'streams')))
  const refuse = (e: unknown) => fail(ref0.startsWith('~') && (e as ApiError).status === 404 ? 'This is not shared with you any more.' : (e as Error).message, canRetry(e))
  // A plain file says nothing about why it broke, so ask before opening it again.
  const broken = () => { const { sid, gen } = m.current; report('paused').then(() => { if (sid && sid === m.current.sid && gen === m.current.gen && !m.current.opening) recover() }) }
  // A session that vanished (server restart, expiry) is reopened where we were, a few times.
  const recover = () => {
    const mm = m.current, now = Date.now()
    mm.reopens = mm.reopens.filter(t => now - t < 60000)
    if (mm.reopens.length >= 3) return fail('Playback keeps failing. Check the connection and try again.')
    mm.reopens.push(now)
    open(mm.pos * 1000, {}, 60000)
  }

  const attach = async (r: Session, wasSub: number | null, gen: number) => {
    const el = video.current!, mm = m.current
    mm.held = true; mm.pos = r.at / 1000
    mm.hls?.destroy(); mm.hls = null
    el.querySelectorAll('track').forEach(t => t.remove())
    el.removeAttribute('src'); el.load()
    for (const t of r.play.subs.filter(t => t.kind === 'text')) {
      const tr = document.createElement('track')
      tr.kind = 'subtitles'; tr.label = label(t, t.n); tr.srclang = t.lang || 'und'; tr.src = `/api/play/${r.id}/sub/${t.n}.vtt`; tr.dataset.n = String(t.n)
      el.appendChild(tr); tr.track.mode = 'disabled'
    }
    mm.dur = r.play.duration / 1000
    const start = r.at / 1000
    const native = el.canPlayType('application/vnd.apple.mpegurl')
    if (r.mode !== 'direct') {
      let Hls
      try { Hls = await loadHls() } catch { if (gen === mm.gen) fail('Could not load the player. Check the connection and try again.'); return }
      if (gen !== mm.gen) return
      if (Hls.isSupported()) {
        const h = new Hls(hlsConfig(start))
        mm.hls = h
        let net = 0, media = 0
        h.on(Hls.Events.FRAG_LOADED, () => { net = 0 })
        h.on(Hls.Events.ERROR, (_e: unknown, d: any) => {
          if (gen !== mm.gen) return
          const code = d.response?.code
          // hls.js retries these for a long time, so answer at once without waiting for a fatal error.
          if (d.type === Hls.ErrorTypes.NETWORK_ERROR && (code === 404 || code === 410)) return recover()
          if (d.type === Hls.ErrorTypes.NETWORK_ERROR && (code === 401 || code === 403)) return fail('This stream was stopped, or the video is no longer shared.')
          // hls.js puts back a media source that closed by itself, without end, and calls that not fatal. So count those too.
          if (!d.fatal && d.details !== 'mediaSourceRequiresReset') return
          if (d.type === Hls.ErrorTypes.NETWORK_ERROR) {
            if (net++ < 2) h.startLoad()
            else fail('The video stopped loading. Check the connection and try again.')
          } else if (d.type === Hls.ErrorTypes.MEDIA_ERROR && (media = playedFor(el) > 10 ? 1 : media + 1) <= 2) { if (d.fatal) h.recoverMediaError() }
          else fail('This video cannot be played in this browser.')
        })
        h.loadSource(r.url)
        h.attachMedia(el)
      } else if (native) el.src = r.url
      else return fail('This browser cannot play streamed video.')
    } else { el.src = r.url }
    if (r.mode === 'direct' || !mm.hls) el.addEventListener('loadedmetadata', () => { if (start > 0) el.currentTime = start }, { once: true })
    // Choose the subtitle: what was on before, else what the server picked.
    const want = wasSub ?? r.sub
    const kind = r.play.subs.find(t => t.n === want)?.kind
    select(kind === 'text' ? want : null)
    if (!mm.stay) try { await el.play() } catch { /* autoplay refused: the play button is there */ }
    if (gen !== mm.gen) return
    // A plain file that failed while play() waited raised its error before there was a phase to hear it.
    if (r.mode === 'direct' && el.error) return el.error.code === 4 ? fail('This video cannot be played in this browser.') : broken()
    setPhase('ok')
    // thumbnails are optional
    mm.thumbs = null
    api<Thumbs>(`/api/play/${r.id}/thumbs.json`).then(t => { if (gen === mm.gen && t?.interval > 0) mm.thumbs = t }, () => {})
  }
  const select = (n: number | null) => {
    m.current.subSel = n; setSubSel(n)
    video.current?.querySelectorAll('track').forEach(t => { t.track.mode = t.dataset.n === String(n) ? 'showing' : 'disabled' })
  }

  // `patience` is how long to keep trying while a gateway or a ship restarts.
  const open = async (at: number | null, change: Partial<Pick> = {}, patience = 0) => {
    const mm = m.current, gen = ++mm.gen, until = Date.now() + patience
    const pick = { ...mm.pick, ...change }
    // Who paused stays paused. A player that is still loading says nothing about that.
    if (!mm.sid) mm.stay = false
    else if (!mm.held) mm.stay = video.current!.paused
    mm.opening = true
    mm.menu = document.activeElement?.closest('.menuwrap')?.querySelector<HTMLElement>('.trigger') || mm.menu
    setErr(''); setPhase('wait'); setUi(u => ({ ...u, busy: true }))
    let r: Session
    for (;;) {
      try { r = await api<Session>('/api/play', { method: 'POST', body: { ref: ref0, caps: capabilities(), ...pick, at: at && Math.round(at) } }); break }
      catch (e) {
        if (gen !== mm.gen) return
        const wait = !(e instanceof ApiError) || e.status === 503 || e.status === 0
        if (!wait || Date.now() > until) return refuse(e)
        await new Promise(ok => setTimeout(ok, 1500))
        if (gen !== mm.gen) return
      }
    }
    if (gen !== mm.gen) { api(`/api/play/${r.id}`, { method: 'DELETE' }).catch(() => {}); return }
    const old = mm.sid
    mm.sid = r.id; mm.opening = false
    // another quality or sound must not change to another copy, which may be another cut
    mm.pick = { ...pick, version: pick.version ?? r.play.versions[0]?.n ?? null, audio: r.audio, sub: r.play.subs.find(t => t.n === r.sub)?.kind === 'image' ? r.sub : pick.sub }
    if (old && old !== r.id) api(`/api/play/${old}`, { method: 'DELETE' }).catch(() => {})
    setS(r); setCount(null)
    // `at` was for this opening. After a reload the place comes from the server, or the film would start over.
    if (atParam !== null) history.replaceState(history.state, '', location.hash.replace(/([?&])at=[^&]*&?/, '$1').replace(/[?&]$/, ''))
    // The numbers of the tracks change with another copy, and when one from the internet comes or goes. So the one that was on is found again
    // by its file (from the internet), else in another copy by its language. Number 0 is a track too.
    const cur = change.sub == null ? s?.play.subs.find(t => t.n === mm.subSel) : undefined
    const same = cur?.file ? r.play.subs.find(t => t.file === cur.file && t.lang === cur.lang)?.n : undefined
    const kept = change.version == null ? (cur?.file ? same : change.sub == null ? mm.subSel : null)
      : same ?? (cur ? sameLanguage(r.play.subs, cur.lang) : undefined)
    await attach(r, kept ?? null, gen)
  }

  // The controls are inert while a stream opens, which takes the focus from the menu that asked for it.
  useEffect(() => {
    if (phase !== 'ok') return
    if (document.activeElement === document.body) m.current.menu?.focus()
    m.current.menu = null
  }, [phase])

  // First open: ask about resuming when there is something to resume.
  const started = useRef(false)
  const [again, setAgain] = useState(0) // the room was gone: start over, as if alone
  useEffect(() => {
    if (started.current) return
    // In a room the place comes from the room, so there is nothing to resume.
    if (rm.on) { const gen = m.current.gen; started.current = true; return void rm.first().then(at => { if (gen !== m.current.gen) return /* left meanwhile */; if (at !== null) open(at); else { started.current = false; setAgain(n => n + 1) } }) }
    if (atParam !== null) { started.current = true; return void open(Number(atParam) || 0) }
    if (cardError) { started.current = true; return refuse(cardError) }
    if (!fresh) return
    started.current = true
    const w = fresh.watch
    if (w && !w.done && w.pos > 5000) setPhase('ask')
    else open(null)
  }, [!!fresh, !!cardError, rm.on, again])
  // The mark went while the question was open: nothing is left to ask.
  useEffect(() => { if (phase === 'ask' && !card?.watch) open(null) }, [phase, !!card?.watch])

  useEffect(() => {
    const el = video.current!
    ;(window as any).__player = el
    const saved = Number(load(VOL))
    if (load(VOL) !== null) el.volume = Math.min(1, Math.max(0, saved))
    sync()
    const mm = m.current
    mm.ticker = window.setInterval(() => { report(el.paused ? 'paused' : 'playing') }, 30000)
    const bye = () => {
      if (!mm.sid) return
      fetch(`/api/play/${mm.sid}/progress`, { method: 'POST', keepalive: true, headers: { 'X-Kinora': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ pos: Math.round(mm.pos * 1000), state: 'paused' }) }).catch(() => {})
      navigator.sendBeacon(`/api/play/${mm.sid}/stop`)
      mm.sid = ''
    }
    addEventListener('pagehide', bye)
    const fsc = () => setFs(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', fsc)
    poke()
    return () => {
      removeEventListener('pagehide', bye)
      document.removeEventListener('fullscreenchange', fsc)
      clearInterval(mm.ticker); clearTimeout(mm.hide); clearTimeout(mm.seekT)
      const sid = mm.sid
      if (sid) { api(`/api/play/${sid}/progress`, { method: 'POST', body: { pos: Math.round(mm.pos * 1000), state: 'paused' } }).catch(() => {}); api(`/api/play/${sid}`, { method: 'DELETE' }).catch(() => {}) }
      mm.sid = ''; mm.gen++
      mm.hls?.destroy()
      if (!location.hash.startsWith('#/play/')) sleep0 = SLEEP_OFF // only the next episode keeps it
      el.removeAttribute('src'); el.load()
      delete (window as any).__player
      // the next film of a series keeps the full screen
      if (document.fullscreenElement && !location.hash.startsWith('#/play/')) document.exitFullscreen().catch(() => {})
    }
  }, [])

  // The sleep timer. The time is taken from the clock at each tick and only while the film plays.
  const sleepNow = async () => {
    const mm = m.current, el = video.current!, sid = mm.sid
    setSleep(SLEEP_OFF)
    if (rm.on) return leave() // only this viewer leaves: the room goes on for the others
    el.pause(); mm.gen++; mm.hls?.destroy(); mm.hls = null
    await report('paused') // the place is kept
    if (sid) api(`/api/play/${sid}`, { method: 'DELETE' }).catch(() => {}) // the stream ends, so nothing keeps transcoding
    mm.sid = ''
    setRested(true); setShown(true)
  }
  const sleepTick = useRef<() => void>()
  sleepTick.current = () => {
    const el = video.current, now = Date.now(), dt = now - (m.current.clock || now)
    m.current.clock = now
    if (sleep0.mode !== 'time' || !el || el.paused || el.ended || !m.current.sid) return
    const left = sleep0.left - dt
    if (left <= 0) sleepNow(); else setSleep({ ...sleep0, left })
  }
  useEffect(() => {
    m.current.clock = Date.now()
    const t = setInterval(() => sleepTick.current!(), 1000)
    return () => clearInterval(t)
  }, [])
  const pickSleep = (v: string | null) => {
    if (v === 'off') v = null
    m.current.clock = Date.now()
    setSleep(v === 'end' ? { ...SLEEP_OFF, mode: 'end' } : v ? { mode: 'time', left: Number(v) * 60000, mins: Number(v) } : SLEEP_OFF)
  }
  const keepWatching = () => { setSleep(SLEEP_OFF); toast('Sleep timer off') }
  const note = sl.mode === 'time' && sl.left <= LAST && phase === 'ok'
  const noteBtn = useRef<HTMLButtonElement>(null)
  // On a remote the button takes the focus, unless a menu or a dialog has it.
  useEffect(() => { if (note && isTv() && !document.activeElement?.closest('[data-trap]')) noteBtn.current?.focus() }, [note])
  const sleepText = sl.mode === 'time' ? Math.ceil(sl.left / 60000) + ' min' : sl.mode === 'end' ? 'End' : undefined

  // Up next countdown.
  useEffect(() => {
    if (count === null) return
    if (count <= 0) return goNext()
    const t = setTimeout(() => setCount(count - 1), 1000)
    return () => clearTimeout(t)
  }, [count])

  // In a room, an act is sent by what the user chose here and by nothing else. The hook writes to the video itself.
  const toggle = (want?: boolean) => {
    const el = video.current!, play = want ?? el.paused
    if (play === !el.paused || steerOff) return
    if (rm.on) rm.act(play ? 'play' : 'pause')
    m.current.stay = !play // also while the picture still loads, when `open` cannot read it from the video
    if (play) el.play().catch(() => {}); else el.pause()
  }
  const seek = (secs: number) => {
    const el = video.current!
    if (!isFinite(secs) || steerOff || phase !== 'ok') return
    const to = Math.min(Math.max(0, secs), m.current.dur || secs)
    if (rm.on) rm.act({ seek: Math.round(to * 1000) })
    el.currentTime = to
  }
  // a player that is still loading stands at 0, which is not where the viewer is
  const skip = (d: number) => seek((m.current.held ? m.current.pos : video.current!.currentTime) + d)
  const leave = () => { if (history.length > 1) history.back(); else go('#/') }
  const goNext = () => { if (nxt && !rm.on) go(playUrl(nxt), true) }
  const goPrev = () => { if (prv && !rm.on) go(playUrl(prv), true) }
  const endAll = () => rm.endAll().then(ok => { if (ok) leave() })
  const setSpeed = (v: number) => { if (rm.on) return; const el = video.current!; el.defaultPlaybackRate = v; el.playbackRate = v }
  const pip = () => (document.pictureInPictureElement ? document.exitPictureInPicture() : video.current!.requestPictureInPicture()).catch(() => {})
  const fullscreen = () => {
    const el = video.current as any
    if (document.fullscreenElement) document.exitFullscreen()
    // the page and not the player, which is a new one for every film
    else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {})
    else el.webkitEnterFullscreen?.()
  }
  const cycleSubs = () => {
    const t = s?.play.subs.filter(x => x.kind === 'text') || []
    if (!t.length) return
    const i = t.findIndex(x => x.n === m.current.subSel)
    select(i + 1 < t.length ? t[i + 1].n : i === -1 ? t[0].n : null)
    if (m.current.pick.sub !== null) open(m.current.pos * 1000, { sub: null }) // the one in the picture goes
  }

  // Credits that nothing follows lead to the Up next card, so without a next title there is nothing to offer.
  const found = phase === 'ok' && count === null && s ? skipAt(s.play.chapters, ui.t * 1000, (ui.dur || s.play.duration / 1000) * 1000) : null
  const jump = found && (!found.end || nxt) && !steerOff ? found : null
  const skipBtn = useRef<HTMLButtonElement>(null)
  // A remote has no pointer, so the button takes the focus once the controls are out of the way.
  useEffect(() => { if (isTv() && jump && !shown && !note) skipBtn.current?.focus() }, [jump?.label, shown, note])

  // Keyboard. Capture phase, so it sees keys before the focus handler.
  const key = useRef<(e: KeyboardEvent) => void>()
  key.current = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    if (finder) return // the panel has its own keys
    if (help) { if (e.key === 'Escape') { e.preventDefault(); setHelp(false) } return }
    const t = e.target as HTMLElement
    poke()
    const esc = e.key === 'Escape' || isBack(e)
    if (rested && esc) { e.preventDefault(); leave(); return }
    // Escape and Back close the card that is on top, and a dialog with no choice to make leaves. A menu closes itself.
    if (esc && !t.closest('[role=menu]')) {
      if (count !== null) { e.preventDefault(); setCount(null); return }
      if (phase === 'ask' || phase === 'error') { e.preventDefault(); leave(); return }
    }
    if (t.closest('[data-trap]')) return
    // one press of OK (or Enter) cancels the timer, and does nothing else
    if (note && e.key === 'Enter') { e.preventDefault(); keepWatching(); return }
    const inControls = !!t.closest('.controls')
    const inBar = !!t.closest('.controls, .topbar') // the arrows move focus there
    const onButton = t instanceof HTMLButtonElement || t instanceof HTMLAnchorElement
    switch (mediaKey(e).length === 1 ? e.key.toLowerCase() : mediaKey(e)) { // with Caps Lock too
      case 'MediaPlayPause': toggle(); return
      case 'MediaPlay': toggle(true); return
      case 'MediaPause': toggle(false); return
      case 'MediaTrackNext': goNext(); return
      case 'MediaTrackPrevious': goPrev(); return
      case 'MediaFastForward': skip(30); return
      case 'MediaRewind': skip(-30); return
      case '?': setHelp(true); return
      case 'p': pip(); return
      case '<': case '>': {
        if (rm.on) return
        const i = SPEEDS.indexOf(video.current!.playbackRate)
        setSpeed(SPEEDS[Math.min(SPEEDS.length - 1, Math.max(0, (i < 0 ? SPEEDS.indexOf(1) : i) + (e.key === '>' ? 1 : -1)))])
        return
      }
      case ' ': if (onButton) return; e.preventDefault(); toggle(); return
      case 'k': toggle(); return
      case 'j': skip(-10); return
      case 'l': skip(10); return
      case 'm': video.current!.muted = !video.current!.muted; return
      case 'f': fullscreen(); return
      case 'c': cycleSubs(); return
      case 'n': goNext(); return
      case 's': if (jump) seek(jump.to / 1000); return
      case 'ArrowLeft': case 'ArrowRight':
        if (inBar || phase !== 'ok') return
        e.preventDefault(); skip(e.key === 'ArrowLeft' ? -10 : 10); return
      case 'Enter': if (isTv() && (t === document.body || t instanceof HTMLVideoElement) && phase === 'ok') { e.preventDefault(); toggle() } return
      case 'ArrowUp': case 'ArrowDown':
        // from the buttons the seek bar is the next stop up, not the Back button that stands above them
        // and from the seek bar, which is wider than the Back button and so out of its line, the next stop is the top
        if (isTv() && e.key === 'ArrowUp' && (t.closest('.buttons') || t.closest('.seek'))) { e.preventDefault(); focusEl(shell.current!.querySelector<HTMLElement>(t.closest('.buttons') ? '.seek' : '.topbar button')!); return }
        if (inBar || phase !== 'ok') return
        e.preventDefault()
        if (isTv()) setTimeout(() => focusEl(shell.current!.querySelector<HTMLElement>('.controls button:not(:disabled)')!), 60)
        else video.current!.volume = Math.min(1, Math.max(0, video.current!.volume + (e.key === 'ArrowUp' ? 0.1 : -0.1)))
        return
      case 'Escape': if (!document.fullscreenElement && !(isTv() && inControls)) { e.preventDefault(); leave() } return
    }
  }
  useEffect(() => {
    const f = (e: KeyboardEvent) => key.current!(e)
    addEventListener('keydown', f, true)
    return () => removeEventListener('keydown', f, true)
  }, [])

  // Media keys and lock screen controls.
  useEffect(() => {
    const ms = navigator.mediaSession
    if (!ms || !card) return
    const el = video.current!
    try {
      ms.metadata = new MediaMetadata({ title: card.title, artist: card.parents?.[0]?.title || String(card.year || ''), artwork: card.art.poster ? [{ src: new URL(img(card.art.poster, 300)!, location.href).href, sizes: '300x450' }] : [] })
      ms.setActionHandler('play', () => toggle(true))
      ms.setActionHandler('pause', () => toggle(false))
      ms.setActionHandler('seekbackward', d => skip(-(d.seekOffset || 10)))
      ms.setActionHandler('seekforward', d => skip(d.seekOffset || 10))
      ms.setActionHandler('seekto', d => seek(d.seekTime ?? 0))
      ms.setActionHandler('nexttrack', nxt && !rm.on ? goNext : null)
      ms.setActionHandler('previoustrack', prv && !rm.on ? goPrev : null)
    } catch { /* an older browser lacks some of these */ }
    return () => { try { for (const a of ['play', 'pause', 'seekbackward', 'seekforward', 'seekto', 'nexttrack', 'previoustrack'] as const) ms.setActionHandler(a, null); ms.metadata = null } catch { /* ignore */ } }
  }, [card, s, phase, nxt?.ref, prv?.ref, rm.on, steerOff])

  const play = s?.play
  const dur = ui.dur || (play ? play.duration / 1000 : 0)
  const chapters = play?.chapters.filter(c => c.at > 0) || []
  const tip = (v: number) => {
    const th = m.current.thumbs
    const ch = [...(play?.chapters || [])].reverse().find(c => c.at / 1000 <= v)
    return (
      <>
        {th && s && <img class="thumbimg" alt="" src={`/api/play/${s.id}/thumbs/${Math.floor((v * 1000) / th.interval)}.jpg`} />}
        <b>{fmtTime(v * 1000)}</b>{ch && <small>{ch.title}</small>}
      </>
    )
  }
  const curChapter = [...(play?.chapters || [])].reverse().find(c => c.at / 1000 <= ui.t)
  const curVersion = m.current.pick.version ?? play?.versions[0]?.n ?? null
  const burned = m.current.pick.sub
  // The owner can add and remove subtitles of a film of this ship. The new ones come last, so the numbers of the others hold.
  const canFind = !!owner && !SHIP && !!card && !card.from && (card.kind === 'movie' || card.kind === 'episode')
  const openFinder = () => import('./owner/subs').then(x => setFinder(() => x.SubsPanel), () => toast('Could not load the panel. Try again.'))
  // The numbers of the tracks from the internet change when one is added or removed, here or in another tab. The new play finds the chosen one again by its file.
  const changed = () => open(m.current.pos * 1000)
  const subValue = burned ?? subSel
  const subName = (t: Sub, i: number) => label(t, i) + (t.forced ? ' (forced)' : '') + (t.kind === 'image' ? ' (burned in)' : '')

  return (
    <div class="playshell" ref={shell} data-hide={!shown || undefined} data-wait={phase === 'wait' && !s || undefined} onPointerMove={poke}>
      <video ref={video} aria-label={card?.title} playsInline preload="auto" poster={NO_POSTER}
        onClick={e => (shown ? (e as unknown as PointerEvent).pointerType === 'touch' ? (clearTimeout(m.current.hide), setShown(false)) : toggle() : poke())}
        onPlay={() => { sync(); setCount(null) }} onSeeking={() => { sync(); setCount(null) }} onPause={() => { sync(); if (!video.current!.ended && m.current.sid) report('paused') }}
        onTimeUpdate={sync} onProgress={sync} onDurationChange={sync} onRateChange={() => { if (!rm.on) setRate(video.current!.playbackRate) }} onVolumeChange={() => { sync(); save(VOL, String(video.current!.volume)) }}
        onWaiting={() => setUi(u => ({ ...u, busy: true }))}
        onPlaying={() => { m.current.held = false; setUi(u => ({ ...u, busy: false })) }}
        onCanPlay={() => setUi(u => ({ ...u, busy: false }))}
        onSeeked={() => { m.current.held = false; sync(); clearTimeout(m.current.seekT); m.current.seekT = window.setTimeout(() => report(video.current?.paused ? 'paused' : 'playing'), 800) }}
        onEnded={() => { sync(); report('ended'); setShown(true); if (rm.on) { if (!steerOff) rm.act('pause') } else if (sl.mode === 'end') setSleep(SLEEP_OFF); else if (nxt) setCount(10) }}
        onError={() => { if (s?.mode === 'direct' && phase === 'ok') (video.current!.error?.code === 4 ? fail('This video cannot be played in this browser.') : broken()) }} />
      {(phase === 'wait' || (phase === 'ok' && ui.busy)) && <Waiting />}

      <div class="topbar">
        <button class="btn round" onClick={leave} aria-label="Back"><Icon n="back" /></button>
        <div class="ttl"><b>{card?.title}</b><small>{pl && at >= 0 ? `${pl.name} \u00b7 ${at + 1} of ${pl.items.length}` : card?.parents?.map(p => p.title).join(' / ') || (card?.year ? String(card.year) : '')}</small></div>
        {rm.on && <RoomStrip rm={rm} leave={leave} end={endAll} />}
      </div>
      <RoomNote rm={rm} />

      <div class="controls" inert={!shown || phase !== 'ok' || undefined}>
        <div class="seekrow">
          <span class="time">{fmtTime(ui.t * 1000)}</span>
          <Slider class="seek" label="Seek" off={why} value={ui.t} max={dur} step={10} text={fmtTime(ui.t * 1000)} buffered={ui.buf} marks={chapters.map(c => c.at / 1000)} tip={tip} onChange={seek} />
          <span class="time">{fmtTime(dur * 1000)}</span>
        </div>
        <div class="buttons">
          <button class="btn round big" data-autofocus onClick={() => toggle()} disabled={steerOff} title={why} aria-label={ui.paused ? 'Play' : 'Pause'}><Icon n={ui.paused ? 'play' : 'pause'} /></button>
          <button class="btn round" onClick={() => skip(-10)} disabled={steerOff} title={why} aria-label="Back 10 seconds"><Icon n="back10" /></button>
          <button class="btn round" onClick={() => skip(10)} disabled={steerOff} title={why} aria-label="Forward 10 seconds"><Icon n="fwd10" /></button>
          {nxt && !rm.on && <button class="btn round" onClick={goNext} aria-label={listId ? 'Next in playlist' : 'Next episode'}><Icon n="next" /></button>}
          <button class="btn round mute" onClick={() => { video.current!.muted = !video.current!.muted }} aria-label={ui.muted ? 'Unmute' : 'Mute'}><Icon n={ui.muted || ui.vol === 0 ? 'mute' : 'volume'} /></button>
          {!isTv() && <Slider class="vol" label="Volume" value={ui.muted ? 0 : ui.vol} max={1} step={0.1} live onChange={v => { video.current!.muted = false; video.current!.volume = v }} />}
          <span class="grow" />
          {play && play.audio.length > 1 && <Menu up icon="audio" label="Audio" value={s!.audio ?? m.current.pick.audio} options={play.audio.map((a, i) => ({ value: a.n as number | null, label: label(a, i) + (a.channels > 2 ? ` ${a.channels}ch` : '') }))}
            onPick={n => open(m.current.pos * 1000, { audio: n })} />}
          {play && (play.subs.length > 0 || canFind) && <Menu up icon="subs" label="Subtitles" value={subValue} options={[{ value: null as number | null, label: 'Off' }, ...play.subs.map((t, i) => ({ value: t.n as number | null, label: subName(t, i) })), ...(canFind ? [{ value: FIND as number | null, label: 'Find online\u2026' }] : [])]}
            onPick={n => {
              if (n === FIND) { openFinder(); return }
              const t = play.subs.find(x => x.n === n)
              if (t?.kind === 'image') open(m.current.pos * 1000, { sub: n })
              else if (burned !== null) { select(n); open(m.current.pos * 1000, { sub: null }) }
              else select(n)
            }} />}
          {play && play.heights.length > 1 && <Menu up icon="gear" label="Quality" value={m.current.pick.height} options={[{ value: null as number | null, label: 'Auto' }, ...play.heights.map(h => ({ value: h as number | null, label: h + 'p' }))]}
            onPick={h => open(m.current.pos * 1000, { height: h })} />}
          {play && play.versions.length > 1 && <Menu up icon="layers" label="Version" value={curVersion} options={play.versions.map(v => ({ value: v.n as number | null, label: `${v.height}p ${v.codec.toUpperCase()}` }))}
            // the tracks are numbered by file, so those of the old one mean nothing in the new one
            onPick={n => open(m.current.pos * 1000, { version: n, audio: null, sub: null })} />}
          {play && play.chapters.length > 0 && (steerOff ? <button class="btn round" disabled title={why} aria-label="Chapters"><Icon n="chapters" /></button> : <Menu up icon="chapters" label="Chapters" value={curChapter?.at ?? null} options={play.chapters.map(c => ({ value: c.at as number | null, label: `${fmtTime(c.at)}  ${c.title}` }))}
            onPick={n => seek((n ?? 0) / 1000)} />)}
          <Menu up icon="sleep" label="Sleep timer" text={sleepText} value={sl.mode === 'time' ? String(sl.mins) : sl.mode}
            options={[{ value: 'off', label: 'Off' }, { value: 'end', label: card?.kind === 'movie' ? 'After this film' : 'After this episode' }, { value: '30', label: '30 minutes' }, { value: '60', label: '60 minutes' }]}
            onPick={pickSleep} />
          {rm.on ? <button class="btn round" disabled title="Everybody in a room plays at normal speed." aria-label="Speed"><Icon n="speed" /></button>
            : <Menu up icon="speed" label="Speed" text={rate !== 1 ? rate + '\u00d7' : undefined} value={rate} options={SPEEDS.map(v => ({ value: v as number | null, label: v === 1 ? 'Normal' : v + '\u00d7' }))} onPick={n => setSpeed(n ?? 1)} />}
          {document.pictureInPictureEnabled && <button class="btn round" onClick={pip} aria-label="Picture in picture"><Icon n="pip" /></button>}
          <button class="btn round kbhelp" onClick={() => setHelp(true)} aria-label="Keyboard shortcuts"><Icon n="help" /></button>
          <button class="btn round" onClick={fullscreen} aria-label={fs ? 'Exit full screen' : 'Full screen'}><Icon n={fs ? 'unfull' : 'full'} /></button>
        </div>
      </div>

      {note && <div class="sleepnote" role="status"><span>Sleep timer: stopping in <b aria-hidden="true">{Math.ceil(sl.left / 1000)} s</b></span><button class="btn primary" ref={noteBtn} onClick={keepWatching}>Keep watching</button></div>}
      {jump && <button class="btn skipbtn" ref={skipBtn} onClick={() => seek(jump.to / 1000)}><Icon n="next" />{jump.label}</button>}

      {phase === 'ask' && card?.watch && (
        <div class="scrim"><Dialog label="Resume">
          <h2>{card.title}</h2>
          <p class="muted">You stopped at {fmtTime(card.watch.pos)}.</p>
          <button class="btn primary" data-autofocus onClick={() => open(card.watch!.pos)}><Icon n="play" />Resume from {fmtTime(card.watch.pos)}</button>
          <button class="btn" onClick={() => open(0)}>Start from the beginning</button>
          <button class="btn" onClick={leave}>Cancel</button>
        </Dialog></div>
      )}
      {rested && (
        <div class="scrim"><Dialog label="Sleep timer">
          <h2>Good night</h2>
          <p class="muted">Playback stopped at {fmtTime(m.current.pos * 1000)}. The place is kept.</p>
          <button class="btn primary" data-autofocus onClick={() => { setRested(false); open(m.current.pos * 1000) }}><Icon n="play" />Keep watching</button>
          <button class="btn" onClick={leave}>Leave</button>
        </Dialog></div>
      )}
      {phase === 'error' && (
        <div class="scrim"><Dialog label="Playback problem" role="alertdialog">
          <h2>Cannot play this</h2>
          <p class="err" role="alert">{err}</p>
          {retry && <button class="btn primary" data-autofocus onClick={() => { m.current.reopens = []; open(m.current.pos > 1 ? m.current.pos * 1000 : atParam !== null ? Number(atParam) : null) }}><Icon n="retry" />Try again</button>}
          <button class={'btn' + (retry ? '' : ' primary')} data-autofocus={retry ? undefined : true} onClick={leave}>Go back</button>
        </Dialog></div>
      )}
      {finder && card && (() => { const F = finder; return <F d={{ ref: card.ref, title: card.title }} version={curVersion} onClose={() => setFinder(null)} onChange={changed} /> })()}
      {help && (
        <Modal label="Keyboard shortcuts" onClose={() => setHelp(false)}>
          <h2>Keyboard shortcuts</h2>
          <dl class="keys">{KEYS.map(([k, v]) => <><dt key={k}><kbd>{k}</kbd></dt><dd key={v}>{v}</dd></>)}</dl>
          <button class="btn primary" data-autofocus onClick={() => setHelp(false)}>Close</button>
        </Modal>
      )}
      {count !== null && nxt && (
        <Dialog class="upnext" label="Up next">
          <div class="up-art"><img src={img(nxt.art.thumb || nxt.art.backdrop || nxt.art.poster, 320)} alt="" /></div>
          <div><small>Up next in {count} s</small><b>{nxt.title}</b>
            <div class="actions"><button class="btn primary" data-autofocus onClick={goNext}><Icon n="play" />Play now</button><button class="btn" onClick={() => setCount(null)}>Cancel</button></div>
          </div>
        </Dialog>
      )}
    </div>
  )
}
