import type { RefObject } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { api, onRoom } from './api'
import { go } from './route'
import { Act, admit, agrees, best, moves, Place, plan, sample, Sample, Seat } from './room'
import { Icon, toast } from './ui'

// ?room=~fed/k3m9x2abk3m9x2ab. The names go into API paths, so anything else is no room.
export const parseRoom = (s: string | null) => {
  const m = /^(~[a-z]+(?:--?[a-z]+)*)\/([a-z0-9]{16})$/.exec(s ?? '')
  return m ? { host: m[1], id: m[2] } : null
}
const KEEP_ACT = 30000 // ms that an act nobody has heard is still tried
export const NO_STEER = 'Only the one who started this room can pause or seek.'

type View = { seats: Seat[]; hold: string[]; may: boolean; blocked: boolean; mine: boolean }
const names = (l: string[]) => l.join(', ')

// The room of this player: it follows the answers of the gateway and asks the video to match them.
// Acts of the user are sent by the caller (`act`) from its own controls, never from media events,
// so what this hook does to the video can never come back as something the user did.
export function useRoom(o: { key: { host: string; id: string } | null; video: RefObject<HTMLVideoElement>; phase: string; dur: () => number; poke: () => void; gone: () => Promise<boolean> }) {
  const [k, setKey] = useState(o.key)
  const [view, setView] = useState<View>({ seats: [], hold: [], may: true, blocked: false, mine: false })
  const r = useRef({
    win: [] as Sample[], pend: null as { act: Act; until: number } | null, seq: 0, acts: [] as Act[], acted: 0, busy: false, again: 0, nudge: false, playing: true, sentWait: false,
    may: true, left: false, over: false, blocked: false, mine: false, started: false, phase: o.phase,
  }).current
  r.phase = o.phase
  const url = k && `/api/rooms/${k.host}/${k.id}`
  const el = () => o.video.current
  // "No picture", for a device that should be playing.
  const ready = () => { const v = el(); return !!v && r.phase === 'ok' && v.readyState >= 3 && !v.seeking }
  const waiting = () => r.playing && !r.blocked && !ready() // nobody waits for a device that waits for a tap

  // The room is gone, or never was: carry on alone, with no room in the address.
  const drop = (msg: string) => {
    if (r.over) return
    r.over = true; setKey(null); if (msg) toast(msg)
    const [path, qs = ''] = location.hash.split('?')
    const q = new URLSearchParams(qs); q.delete('room')
    go(path + (q.toString() ? '?' + q : ''), true)
  }

  const sync = () => {
    const v = el()
    if (!k || !v || !r.win.length || r.phase !== 'ok' || v.readyState === 0 || r.over || r.left) return
    const t = performance.now(), want = moves(r.win[r.win.length - 1])
    const d = o.dur() * 1000
    const at = d ? Math.min(best(r.win, t), d) : best(r.win, t)
    const done = d > 0 && at >= d - 300
    if (!v.seeking) {
      const p = plan({ play: want, at }, v.currentTime * 1000, r.nudge)
      r.nudge = p.nudging
      if (p.seek !== null) v.currentTime = p.seek / 1000
      if (v.playbackRate !== p.rate) v.playbackRate = p.rate
    }
    if (!want && !v.paused) v.pause()
    if (want && v.paused && !done && !r.blocked) {
      v.play().catch(e => { if (e?.name === 'NotAllowedError') { r.blocked = true; setView(x => ({ ...x, blocked: true })); o.poke() } })
    }
    // The one who started the room sets it going, once its own picture is there. Coming back to a room that somebody paused does not.
    if (r.mine && !r.started && ready()) { r.started = true; if (!want && at < 1000) act('play') }
  }

  const take = (p: Partial<Place>) => {
    // An answer and an event travel on two connections, so an older one may come last.
    if (p.seq !== undefined) { if (p.seq < r.seq) return; r.seq = p.seq }
    const t = performance.now()
    if (p.may !== undefined) r.may = p.may
    setView(x => ({ ...x, seats: p.seats ?? x.seats, hold: p.hold ?? [], may: r.may }))
    const s = sample({ play: !!p.play, pos: p.pos ?? 0, age: p.age, hold: p.hold ?? [] }, t)
    // An answer from before the act may come late, for a room on another ship.
    if (r.pend) { if (agrees(r.pend.act, s)) r.pend = null; else if (t < r.pend.until || r.acts.length) return; else r.pend = null }
    r.win = admit(r.win, s, t)
    r.playing = s.play
    sync()
  }

  // One beat at a time, so that none overtakes another. What changes meanwhile goes with the next one.
  const beat = async () => {
    if (!url || r.busy || r.left || r.over) return
    clearTimeout(r.again)
    r.busy = true
    const act = r.acts.shift() ?? null, wait = waiting()
    let retry = 0
    r.sentWait = wait
    try {
      const p = await api<Place>(url + '/beat', { method: 'POST', body: { act, wait } })
      if (!r.acts.length && !r.left && !r.over) take(p) // with an act still to send, this answer is from before it
    } catch (e: any) {
      if (e.status === 404) drop('This room has ended. You can go on watching.')
      else retry = e.status === 429 ? 1000 : 3000 // the room did not hear whether we wait
      // The act was not heard, so it goes first in the next one. After a while it is too old to surprise the others with.
      if (act && e.status !== 404 && e.status !== 403 && !r.left && performance.now() - r.acted < KEEP_ACT) r.acts.unshift(act)
    }
    r.busy = false
    if (r.left || r.over) return
    if (retry) r.again = window.setTimeout(beat, retry)
    else if (r.acts.length || waiting() !== r.sentWait) beat()
  }
  // The user did something. Its answer must show it before anything else is believed.
  function act(a: Act) {
    if (!url) return
    r.win = []; r.pend = { act: a, until: performance.now() + 3000 }
    if (a === 'play') r.playing = true
    if (a === 'pause') r.playing = false
    const last = r.acts[r.acts.length - 1]
    if (a && typeof a === 'object' && last && typeof last === 'object') r.acts.pop() // only the last of many seeks matters
    r.acts.push(a); r.acted = performance.now()
    beat()
  }
  const leaveNow = () => {
    if (!url || r.over) return
    r.left = true; r.acts = []; clearTimeout(r.again)
    fetch(url + '/beat', { method: 'POST', keepalive: true, headers: { 'X-Kinora': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ act: 'leave', wait: false }) }).catch(() => {})
  }

  // The place to start from. Without a room to ask, the player starts as it would alone.
  const first = async (): Promise<number | null> => {
    if (!url) return null
    for (let n = 0; ; n++) try {
      take(await api<Place>(url + '/beat', { method: 'POST', body: { act: null, wait: true } }))
      r.sentWait = true
      return Math.max(0, Math.round(best(r.win, performance.now())))
    } catch (e: any) {
      // a short trouble says nothing about the room
      if (n < 4 && (!e.status || e.status === 429 || e.status >= 500)) { await new Promise(ok => setTimeout(ok, 1500)); if (r.left) return null; continue }
      drop(e.status === 404 ? 'That room has ended.' : e.message)
      return null
    }
  }

  useEffect(() => {
    if (!k) return
    const v = el()!
    const poll = () => { if (waiting() !== r.sentWait) beat() }
    const evs = ['seeking', 'seeked', 'waiting', 'canplay', 'playing', 'loadeddata', 'emptied']
    evs.forEach(e => v.addEventListener(e, poll))
    const played = () => { if (r.blocked) { r.blocked = false; setView(x => ({ ...x, blocked: false })) } }
    v.addEventListener('play', played)
    const timers = [setInterval(sync, 250), setInterval(beat, 10000)]
    const visible = () => { if (!document.hidden) beat() }
    document.addEventListener('visibilitychange', visible)
    const off = onRoom(e => {
      if (e.type === 'open') { r.seq = 0; return void beat() } // the stream came back, maybe from a new gateway: ask at once
      if (!e.data || e.data.host !== k.host || e.data.id !== k.id) return
      // with the share gone there is nothing to go on with, and the player says so itself
      if (e.type === 'room-over') { drop(''); return void o.gone().then(g => { if (!g) toast('The room has ended. You can go on watching.') }) }
      if (e.type === 'room') take(e.data)
    })
    addEventListener('pagehide', leaveNow)
    api<{ id: string; host: string; mine: boolean }[]>('/api/rooms').then(l => {
      r.mine = !!l.find(x => x.id === k.id && x.host === k.host)?.mine
      setView(x => ({ ...x, mine: r.mine }))
    }, () => {})
    return () => {
      evs.forEach(e => v.removeEventListener(e, poll)); v.removeEventListener('play', played)
      timers.forEach(clearInterval); off()
      v.playbackRate = v.defaultPlaybackRate // a nudge in flight must not outlive the room
      document.removeEventListener('visibilitychange', visible); removeEventListener('pagehide', leaveNow)
      leaveNow()
    }
  }, [k?.host, k?.id])

  // A player that failed left the room, so that it does not hold the others. Trying again brings it back.
  useEffect(() => {
    if (!k) return
    if (o.phase === 'error') { if (!r.left) leaveNow() }
    else if (r.left && !r.over) { r.left = false; r.win = []; beat() }
    else if (waiting() !== r.sentWait) beat()
  }, [o.phase])

  return {
    on: !!k, view, act, first,
    // a click is the gesture that the browser wanted
    join: () => { r.blocked = false; el()?.play().catch(() => {}); setView(x => ({ ...x, blocked: false })) },
    endAll: () => (url ? api(url, { method: 'DELETE' }).then(() => true, e => { toast(e.message); return false }) : Promise.resolve(true)),
  }
}

export type Room = ReturnType<typeof useRoom>

// Who is there, what the room waits for, and the way out.
export function RoomStrip({ rm, leave, end }: { rm: Room; leave: () => void; end: () => void }) {
  const { view } = rm
  const who = view.seats.map(s => s.ship + (s.n > 1 ? ` (${s.n})` : ''))
  return (
    <div class="room" role="group" aria-label="Watching together">
      <span class="with"><Icon n="people" /><span>{who.length ? who.join(', ') : 'Just you'}</span></span>
      {!view.may && <small class="why">{NO_STEER}</small>}
      {view.blocked && <button class="btn primary" onClick={rm.join}><Icon n="play" />Play with the room</button>}
      <button class="btn" onClick={leave}>Leave</button>
      {view.mine && <button class="btn" onClick={end}>End for everybody</button>}
    </div>
  )
}

// Always on the page, so that a screen reader hears the wait, and always shown, so that a hidden control bar does not hide it.
export const RoomNote = ({ rm }: { rm: Room }) => (
  <p class="roomnote" role="status">{rm.on && rm.view.hold.length ? 'Waiting for ' + names(rm.view.hold) : ''}</p>
)
