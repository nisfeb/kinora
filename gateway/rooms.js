import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { Unavailable } from './ship.js';

// Rooms are the agent's. This keeps a copy of what the agent says about them,
// from its `room` and `room-over` facts and from /rooms/<pid>, and stamps each
// place with a monotonic clock when it arrives. Everything here is hostile
// input, since a friend's ship can put anything into a room.
export const ROOM = /^[a-z0-9]{16}$/;
export const SHIP = /^~[a-z-]{3,60}$/;
const REF = /^~[a-z-]{3,60}:[a-z0-9]{8,32}$/;
const PID = /^[a-z0-9][a-z0-9-]{0,31}$/;
const DEV = /^[0-9a-f]{32}$/;
const MAX_POS = 1e10;

// The name of one device in one room: the same after a restart, and it tells
// the other ship nothing.
export const devName = (device, room) => createHash('sha256').update(`${device}:${room}`).digest('hex').slice(0, 32);

const key = (host, id) => `${host}/${id}`;
const isRef = (v) => typeof v === 'string' && REF.test(v);
const isList = (a, max, ok) => Array.isArray(a) && a.length <= max && a.every(ok);

// A room as the agent sends it, or null when it is not one.
function clean(f) {
  if (!f || typeof f !== 'object') return null;
  const { host, id, ref, by, open, play, pos, seats, hold } = f;
  if (!SHIP.test(host) || !ROOM.test(id) || (ref !== null && !isRef(ref)) || (by !== null && !DEV.test(by))) return null;
  if (typeof open !== 'boolean' || typeof play !== 'boolean' || !Number.isSafeInteger(pos) || pos < 0 || pos > MAX_POS) return null;
  const seat = (s) => s && typeof s === 'object' && SHIP.test(s.ship) && Number.isSafeInteger(s.n) && s.n >= 0 && s.n <= 32;
  const ship = (s) => typeof s === 'string' && SHIP.test(s);
  if (!isList(seats, 64, seat) || !isList(hold, 64, ship)) return null;
  return { host, id, ref, by, open, play, pos, seats: seats.map((s) => ({ ship: s.ship, n: s.n })), hold: [...hold] };
}

// events: 'room' (a stored room, with `at`), 'room-over' ({host, id})
export class Rooms extends EventEmitter {
  #ship; #rooms = new Map(); #loads = new Map(); #gen = 0;
  #reads = new Set(); // for each /rooms read that is under way, the rooms that ended meanwhile
  #seq = Date.now(); // counts up from the clock, so that it goes on rising after a restart

  constructor(ship) {
    super();
    this.#ship = ship;
    ship.on('fact', (f) => this.#fact(f));
    // Facts may have been lost, so a new subscription starts over, and each profile is read again when it next asks.
    ship.on('up', (fresh) => fresh && this.#reset());
    ship.on('missed', () => this.#reset());
  }

  #reset() {
    this.#gen++;
    this.#rooms.clear();
    this.#loads.clear();
  }

  #fact(f) {
    const r = f?.room !== undefined && clean(f.room);
    if (r) {
      if (r.ref === null) return;
      this.emit('room', this.#keep(r));
    } else if (f?.['room-over']) {
      const { host, id } = f['room-over'];
      if (!SHIP.test(host) || !ROOM.test(id)) return;
      this.#rooms.delete(key(host, id));
      for (const over of this.#reads) over.add(key(host, id));
      this.emit('room-over', { host, id });
    }
  }

  #keep(r) {
    const e = { ...r, at: performance.now(), seq: ++this.#seq };
    this.#rooms.set(key(r.host, r.id), e);
    return e;
  }

  get(host, id) {
    return this.#rooms.get(key(host, id)) ?? null;
  }

  // What /rooms/<pid> says now, kept as well. A room with no film we may
  // play is listed for the owner but is nothing to beat to, so it is not kept.
  async list(pid) {
    if (!PID.test(pid)) return [];
    const gen = this.#gen, t0 = performance.now(), over = new Set();
    let rows;
    this.#reads.add(over);
    try {
      rows = await this.#ship.scry(`/rooms/${pid}`);
    } catch (e) {
      if (e.status !== 404) throw e;
      rows = [];
    } finally {
      this.#reads.delete(over);
    }
    if (!Array.isArray(rows)) throw new Unavailable('the agent sent something unreadable');
    const out = rows.map(clean).filter((r) => r && !over.has(key(r.host, r.id)));
    // a fact that came while we read is newer than the read
    if (gen === this.#gen) {
      for (const r of out) if (r.ref && !(this.#rooms.get(key(r.host, r.id))?.at > t0)) this.#keep(r);
    }
    return out;
  }

  // Reads a profile's rooms once after each new subscription.
  ensure(pid) {
    let p = this.#loads.get(pid);
    if (!p) {
      this.#loads.set(pid, (p = this.list(pid)));
      p.catch(() => this.#loads.get(pid) === p && this.#loads.delete(pid));
    }
    return p;
  }

  // Resolves with the next `room` fact for this room, or null after ms.
  // Ask before the poke, so that a fast fact is not missed.
  after(host, id, ms) {
    return new Promise((resolve) => {
      const done = (e) => { clearTimeout(t); this.off('room', on); resolve(e); };
      const on = (e) => e.host === host && e.id === id && done(e);
      const t = setTimeout(done, ms, null);
      t.unref();
      this.on('room', on);
    });
  }

  // The place as a device is told it. `age` is how long ago the gateway got `pos`. An answer and an
  // event travel on two connections, and `seq` tells the device which of them is the newer.
  view(e, deviceId) {
    return {
      play: e.play, pos: e.pos, age: Math.max(0, Math.round(performance.now() - e.at)), open: e.open,
      seq: e.seq, may: e.open || (e.by !== null && e.by === devName(deviceId, e.id)), seats: e.seats, hold: e.hold,
    };
  }
}
