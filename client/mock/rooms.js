// Rooms of the mock gateway (docs/TOGETHER.md, "Client to gateway"), with a small agent inside: the place, who steers and the holds.
// A room of another ship is kept the same way, as a gateway answers from the newest place it has.
// Test hooks, not part of the API (all under /mock/room):
//   POST /mock/room {host,ref,ships,open,unshared,by}  an invitation from another ship. `by` (default "starter") is the one who steers
//   POST /mock/room/<id>/as {ship,dev,act,wait}        another member beats. The answer is the place
//   POST /mock/room/<id>/end                           the starter ends it
//   GET  /mock/room/<id>                               what the room is now: {play,pos,hold,seats,over,hidden,beats}
// /mock/config {roomAge, stale, holdMs}: `age` of every answer, answers that show the place from before the act, and how long a hold lasts.
import { randomBytes } from 'node:crypto'

const err = (status, error, message) => Object.assign(new Error(message), { status, error })
const SHIP = /^~[a-z]+(--?[a-z]+)*$/
const ID = /^[a-z0-9]{16}$/
const FRIENDS = ['~pel', '~bus'] // the ships that have a live share with this one

export function makeRooms({ ship, emit, byRef, card, config }) {
  const rooms = new Map()
  let seq = Date.now()
  const now = () => Date.now()
  const cur = r => (r.play && !r.hold.size ? r.pos + (now() - r.at) : r.pos)
  const freeze = r => { r.pos = cur(r); r.at = now() }
  // a hold ends by itself, and then the place goes on from where it stood
  const expire = r => {
    if (!r.hold.size || now() - r.heldAt < (config.holdMs ?? 15000)) return
    r.hold.clear(); r.at = now()
  }
  const seats = r => {
    const by = new Map()
    for (const s of r.seats.values()) by.set(s.ship, (by.get(s.ship) || 0) + 1)
    return [...by].map(([ship, n]) => ({ ship, n }))
  }
  const place = (r, key) => {
    expire(r)
    return { seq: r.seq, play: r.play, pos: Math.round(cur(r)), age: config.roomAge ?? 0, open: r.open, may: r.open || key === r.byKey,
      seats: seats(r), hold: [...new Set([...r.hold].map(k => r.seats.get(k)?.ship).filter(Boolean))] }
  }
  const push = r => (r.seq = ++seq) && emit('room', { host: r.host, id: r.id, ...place(r, null) })
  const over = r => { if (r.over) return; r.over = true; emit('room-over', { host: r.host, id: r.id }) }

  function beat(r, key, who, act, wait) {
    expire(r)
    const before = place(r, key)
    r.beats.push({ key, act, wait })
    const seat = r.seats.get(key) || { ship: who, dev: key }
    r.seats.set(key, seat)
    const may = r.open || key === r.byKey
    if (act === 'leave') { r.seats.delete(key); r.hold.delete(key) }
    else if (may && act) {
      freeze(r)
      if (act === 'play') r.play = true
      else if (act === 'pause') r.play = false
      else { r.pos = act.seek; r.hold = new Set(r.seats.keys()); r.heldAt = now() }
    }
    if (act !== 'leave') {
      if (wait && r.play && !r.hold.has(key)) { freeze(r); if (!r.hold.size) r.heldAt = now(); r.hold.add(key) }
      else if (!wait && r.hold.delete(key) && !r.hold.size) r.at = now()
    }
    seat.wait = !!wait
    // the agent's timer: a hold that nobody answers ends by itself, and everybody is told
    if (r.hold.size) setTimeout(() => { const n = r.hold.size; expire(r); if (n && !r.hold.size) push(r) }, (config.holdMs ?? 15000) + 20).unref()
    push(r)
    return config.stale && act ? { ...before, seq: r.seq } : place(r, key)
  }

  const find = (host, id) => { const r = rooms.get(id); return r && r.host === host && !r.over ? r : null }
  return {
    // /api/rooms
    api(method, p, body, { dev, pid, owner, ok }) {
      const mineKey = ship + '|' + dev.id
      if (p === '/api/rooms' && method === 'GET') {
        return [...rooms.values()].filter(r => !r.over && !r.hidden.has(dev.id)).flatMap(r => {
          const c = byRef(r.ref)
          const see = !r.unshared && c && ok(c)
          if (!see && !owner) return []
          return [{ id: r.id, host: r.host, ref: see ? r.ref : null, card: see ? card(c) : null, seats: seats(r), mine: r.byKey === mineKey, open: r.open }]
        })
      }
      if (p === '/api/rooms' && method === 'POST') {
        const c = byRef(body.ref)
        if (!c || !ok(c) || (c.kind !== 'movie' && c.kind !== 'episode')) throw err(404, 'missing', 'That title is not available.')
        if (!Array.isArray(body.ships) || !body.ships.every(s => typeof s === 'string' && SHIP.test(s)) || typeof body.open !== 'boolean') throw err(400, 'bad-request', 'ships and open are needed.')
        if (body.ships.length && !owner) throw err(403, 'forbidden', 'Only the owner can invite ships.')
        if (body.ships.some(s => !FRIENDS.includes(s))) throw err(403, 'not-shared', 'You have no share with that ship.')
        if ([...rooms.values()].filter(r => !r.over).length >= 8) throw err(429, 'limit', 'There are too many rooms on this ship.')
        const id = [...randomBytes(16)].map(b => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('')
        const r = { id, host: ship, ref: body.ref, byKey: mineKey, open: body.open, ships: body.ships, seats: new Map([[mineKey, { ship, dev: dev.id, wait: true }]]),
          play: false, pos: 0, at: now(), hold: new Set(), heldAt: 0, over: false, hidden: new Set(), beats: [] }
        rooms.set(id, r); push(r)
        return { id, host: ship }
      }
      const m = /^\/api\/rooms\/(~[a-z-]+)\/([a-z0-9]+)(\/beat)?$/.exec(p)
      if (!m) return undefined
      const r = find(m[1], m[2]), c = r && byRef(r.ref)
      if (!r || ((r.unshared || !c || !ok(c)) && !(owner && method === 'DELETE'))) throw err(404, 'missing', 'That room has ended.')
      if (m[3] && method === 'POST') {
        const a = body.act
        if (!(a === null || a === 'play' || a === 'pause' || a === 'leave' || (a && typeof a === 'object' && Number.isInteger(a.seek) && a.seek >= 0)) || typeof body.wait !== 'boolean') throw err(400, 'bad-request', 'That beat is not valid.')
        return beat(r, mineKey, ship, a, body.wait)
      }
      if (!m[3] && method === 'DELETE') {
        if (r.host === ship) over(r); else r.hidden.add(dev.id)
        return { ok: true }
      }
      return undefined
    },
    // /mock/room
    hook(method, p, body) {
      if (p === '/mock/room' && method === 'POST') {
        const id = body.id ?? [...randomBytes(16)].map(b => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('')
        const host = body.host ?? '~pel'
        const r = { id, host, ref: body.ref, byKey: host + '|' + (body.by ?? 'starter'), open: body.open ?? true, ships: [], seats: new Map(), play: false, pos: 0, at: now(),
          hold: new Set(), heldAt: 0, over: false, hidden: new Set(), beats: [], unshared: !!body.unshared }
        r.seats.set(r.byKey, { ship: host, dev: body.by ?? 'starter', wait: false })
        rooms.set(id, r); push(r)
        return { id, host }
      }
      const m = /^\/mock\/room\/([a-z0-9]+)(?:\/(as|end))?$/.exec(p)
      const r = m && rooms.get(m[1])
      if (!r) throw err(404, 'missing', 'No such room.')
      if (m[2] === 'as') { const s = body.ship ?? '~pel', dev = body.dev ?? 'tv'; return beat(r, s + '|' + dev, s, body.act ?? null, !!body.wait) }
      if (m[2] === 'end') { over(r); return { ok: true } }
      expire(r)
      return { play: r.play, pos: Math.round(cur(r)), hold: [...r.hold], seats: [...r.seats.values()], over: r.over, hidden: [...r.hidden], beats: r.beats }
    },
  }
}
