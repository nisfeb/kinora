// Watching together: the calls of a profile's devices. The room is the agent's.
// This names the device, carries the client's beats to the agent and answers
// from the newest place. It never decides who may do what.
import { randomInt } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { HttpError } from '../http.js';
import { ROOM, SHIP, devName } from '../rooms.js';
import { Unavailable } from '../ship.js';
import { core } from './browse.js';

const REF = /^~[a-z-]{3,60}:[a-z0-9]{8,32}$/;
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const MAX_SHIPS = 16;
const MAX_SEEK = 1e8;
const POKE_MS = 5000;
const KEEP_MS = 60_000;
// plainMs: a plain beat reaches the agent at least this often, and the agent drops a seat after 30 s.
// factMs: how long a steer or a new room waits for the agent's fact, so that a far ship that is away cannot hold a call.
export const tune = { plainMs: 8000, factMs: 1000 };

const missing = () => new HttpError(404, 'missing', 'That room is not here.');
const bad = (msg) => new HttpError(400, 'bad-request', msg);
const slow = () => new HttpError(429, 'slow-down', 'Too many tries. Wait a moment.');

export default function rooms(ctx) {
  const { ship, mirror } = ctx;
  const hits = new Map(); // limit key -> times
  const sent = new Map(); // device, profile, room -> {at, wait} of the last beat that went to the agent

  // at most `max` in `ms`, per key
  function limit(key, max, ms) {
    const now = Date.now(), cut = now - ms;
    const h = (hits.get(key) ?? []).filter((t) => t > cut);
    hits.set(key, h);
    if (h.length >= max) throw slow();
    h.push(now);
    if (hits.size > 1000) for (const [k, v] of hits) if (!v.length || v.at(-1) <= cut) hits.delete(k);
  }

  const obj = (b) => {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw bad('Send a JSON object.');
    return b;
  };

  // Nothing is promised that the agent has not said, so when the ship is away the answer is no.
  function send(action) {
    if (!ship.up) return Promise.reject(new Unavailable());
    let t;
    const late = new Promise((_, no) => { t = setTimeout(no, POKE_MS, new Unavailable()); });
    return Promise.race([ship.poke(action), late]).finally(() => clearTimeout(t));
  }

  const ids = ({ host, id }) => {
    if (!SHIP.test(host) || !ROOM.test(id)) throw missing();
    return { host, id };
  };

  // A room that this profile may see, as the agent says.
  async function seen(who, host, id) {
    await ctx.rooms.ensure(who.pid);
    const r = ctx.rooms.get(host, id);
    if (!r || !(await mirror.visible(who.pid)).has(r.ref)) throw missing();
    return r;
  }

  async function list({ who }) {
    const rows = await ctx.rooms.list(who.pid);
    const { ix, card } = core(ctx);
    const [x, vis, watch, lists] = await Promise.all([ix(), mirror.visible(who.pid), mirror.watch(who.pid), mirror.lists(who.pid)]);
    const st = { watch, later: new Set(lists?.later ?? []) };
    return rows
      // the agent hides these from a managed profile. This is only a second lock
      .filter((r) => who.owner || (r.ref && vis.has(r.ref)))
      .map((r) => {
        const n = r.ref && vis.has(r.ref) ? x.byRef.get(r.ref) : null;
        return {
          id: r.id, host: r.host, ref: r.ref, card: n ? card(x, n, st, vis) : null, seats: r.seats,
          mine: r.by !== null && r.by === devName(who.device.id, r.id), open: r.open,
        };
      });
  }

  async function create({ who, body }) {
    const b = obj(body);
    if (typeof b.ref !== 'string' || !REF.test(b.ref)) throw new HttpError(404, 'missing', 'That item is not here.');
    const ships = b.ships ?? [];
    if (!Array.isArray(ships) || ships.length > MAX_SHIPS || ships.some((s) => typeof s !== 'string' || !SHIP.test(s))) throw bad('ships must be a list of ships.');
    const open = b.open ?? true;
    if (typeof open !== 'boolean') throw bad('open must be true or false.');
    limit(`create:${who.device.id}`, 6, 60_000);
    // the agent's answer, so that a film this profile may not see is the same as one that is not there
    if (!(await mirror.may(who.pid, b.ref, 'play')).ok) throw new HttpError(404, 'missing', 'That item is not here.');
    const id = Array.from({ length: 16 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
    // the starter beats next, so the room should be known by then
    const known = ctx.rooms.after(ship.name, id, tune.factMs);
    try {
      await send({ room: { id, pid: who.pid, dev: devName(who.device.id, id), ref: b.ref, ships: [...new Set(ships)], open } });
    } catch (e) {
      throw e.code === 'nack' ? new HttpError(403, 'forbidden', 'The ship did not allow that room.') : new Unavailable();
    }
    await known;
    return { id, host: ship.name };
  }

  async function beat({ who, params, body }) {
    const { host, id } = ids(params);
    const b = obj(body);
    const act = b.act ?? null;
    const steer = act === 'play' || act === 'pause' || (act !== null && typeof act === 'object' && !Array.isArray(act));
    if (act !== null && act !== 'play' && act !== 'pause' && act !== 'leave'
      && !(steer && Object.keys(act).length === 1 && Number.isSafeInteger(act.seek) && act.seek >= 0 && act.seek <= MAX_SEEK)) throw bad('That act is not known.');
    const wait = b.wait ?? false;
    if (typeof wait !== 'boolean') throw bad('wait must be true or false.');
    limit(`beat:${who.device.id}`, 30, 10_000);
    const room = await seen(who, host, id);

    const k = `${who.device.id}/${who.pid}/${host}/${id}`;
    const last = sent.get(k);
    const now = performance.now();
    const urgent = last === undefined || last.wait !== wait || act !== null; // the agent must hear of this at once
    if (urgent || now - last.at >= tune.plainMs) {
      if (sent.size > 512) for (const [s, v] of sent) if (now - v.at > KEEP_MS) sent.delete(s);
      sent.set(k, { at: now, wait });
      const dev = devName(who.device.id, id);
      // The ship answers each beat with a fact. A steer should show in the answer, and a device that joins
      // needs the place of now, not the one that came with the invitation.
      const next = urgent && act !== 'leave' ? ctx.rooms.after(host, id, tune.factMs) : null;
      const done = send({ beat: { host, id, pid: who.pid, dev, act, wait } });
      if (!urgent) done.catch(() => sent.delete(k)); // an agent that does not answer a plain beat is heard again at the next
      else {
        try {
          await done;
          await next;
        } catch (e) {
          sent.delete(k);
          if (e.code !== 'nack') throw e instanceof Unavailable ? e : new Unavailable();
          if (steer && !ctx.rooms.view(room, who.device.id).may) throw new HttpError(403, 'forbidden', 'Only the one who started this room can steer it.');
          throw missing();
        }
      }
      if (act === 'leave') sent.delete(k);
    }
    const r = ctx.rooms.get(host, id);
    if (!r) throw missing();
    return ctx.rooms.view(r, who.device.id);
  }

  async function remove({ who, params }) {
    const { host, id } = ids(params);
    limit(`end:${who.device.id}`, 20, 60_000);
    if (host !== ship.name) {
      // forgetting an invitation has no profile in it, so it is for one who sees the room, and for the owner
      if (!who.owner) await seen(who, host, id);
    }
    try {
      await send(host === ship.name
        ? { 'room-end': { id, pid: who.pid, dev: devName(who.device.id, id) } }
        : { 'room-hide': { host, id } });
    } catch (e) {
      throw e.code === 'nack' ? new HttpError(403, 'forbidden', 'The ship did not allow that.') : new Unavailable();
    }
    return {};
  }

  return [
    ['GET', '/api/rooms', 'profile', list],
    ['POST', '/api/rooms', 'profile', create],
    ['POST', '/api/rooms/:host/:id/beat', 'profile', beat],
    ['DELETE', '/api/rooms/:host/:id', 'profile', remove],
  ];
}
