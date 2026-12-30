// Answers other ships. The agent decided before it passed an ask on, and it
// judges again before the answer leaves, so there is no policy here. `want` is
// text from another ship: hostile until checked.
import { readFile } from 'node:fs/promises';
import { narrowed, wants } from './media/open.js';
import { tune as wire, wireError } from './wire.js';

export const tune = { graceMs: 400, idleMs: 3 * 60_000, artMs: 5000 };
const PACK_MAX = 12 * 2 ** 20;
const REASONS = new Set(['missing', 'streams', 'downloads', 'revoked', 'offline', 'busy', 'stopped', 'error']);

const parse = (t) => { try { return JSON.parse(t); } catch { throw wireError('error', 'the ask is not JSON'); } };

// the segment that holds a time
export function segAt(segs, ms) {
  let n = 0, t = 0;
  while (n < segs.length - 1 && t + segs[n] <= ms) t += segs[n++];
  return n;
}

export function host(ctx) {
  const streams = new Map(); // "ship sid" -> {ship, sid, o, last}
  const name = (ship, sid) => `${ship} ${sid}`;

  function drop(ship, sid) {
    for (const [k, s] of streams) {
      if (s.ship !== ship || (sid !== undefined && s.sid !== sid)) continue;
      streams.delete(k);
      s.o.release();
    }
    return ctx.wire.revoke(ship, sid);
  }

  // Lots for the first segment asked for, and for as many of the next as are
  // ready soon after. The viewer asks again for the rest.
  async function lots(s, ns) {
    const out = [];
    let end;
    for (const n of ns) {
      let file;
      try {
        file = await s.o.handle.seg(n, end && AbortSignal.timeout(Math.max(1, end - Date.now())));
      } catch (e) {
        if (!out.length) throw e;
        break;
      }
      end ??= Date.now() + tune.graceMs;
      const p = ctx.wire.lot(file, s.ship, s.sid).then((l) => [n, l]);
      p.catch(() => {}); // it may fail while we wait for the next segment. Promise.all still tells.
      out.push(p);
      if (Date.now() > end) break;
    }
    ctx.local.tidy();
    return Promise.all(out);
  }

  async function open(ship, { sid, iid, what, want }, limits) {
    if (what !== 'play' && what !== 'load') throw wireError('error', 'unknown kind of stream');
    if (ctx.wire.liveGrants() >= wire.busyAt) throw wireError('busy');
    const asked = parse(want);
    // a ship with no gateway cannot use this answer. It says so, and no film is opened.
    if (asked?.whole === true) return { why: 'gateway' };
    const w = wants(asked);
    const o = await ctx.local.open(iid, w, { maxHeight: limits.height, remote: true });
    const k = name(ship, sid), old = streams.get(k);
    const s = { ship, sid, what, o, max: limits.height, last: Date.now() };
    streams.set(k, s);
    old?.o.release();
    const n = segAt(o.play.segs, w.at ?? 0);
    let init, segs;
    try {
      [init, segs] = await Promise.all([
        o.handle.init().then((f) => ctx.wire.lot(f, ship, sid)),
        lots(s, [n, n + 1, n + 2].filter((x) => x < o.play.segs.length)),
      ]);
    } catch (e) {
      if (streams.get(k) === s) drop(ship, sid).catch(() => {}); // the agent frees the slot too
      throw e;
    }
    return { play: { ...o.play, mode: o.mode }, audio: o.audio, sub: o.sub, init, segs };
  }

  async function more(ship, { sid, want }, limits) {
    const s = streams.get(name(ship, sid));
    if (!s) throw wireError('stopped', 'no such stream here'); // we restarted: the viewer opens it again
    if (narrowed(s.o, s.max, limits.height)) {
      drop(ship, sid);
      throw wireError('stopped', 'the height limit is lower now'); // the viewer opens it again
    }
    s.last = Date.now();
    const w = parse(want);
    if (w?.keep === true) return {}; // a download that is slow to take its parts
    if (Number.isInteger(w?.thumb) && !s.o.thumb) throw wireError('missing', 'sound has no pictures');
    if (Number.isInteger(w?.thumb)) return { thumb: await ctx.wire.lot(await s.o.thumb(w.thumb), ship) }; // no sid: a hover must not push out the grants of the parts
    if (Number.isInteger(w?.sub)) return { sub: await ctx.wire.lot(await s.o.handle.sub(w.sub), ship, sid) };
    const ns = w?.segs;
    if (!Array.isArray(ns) || !ns.length || ns.length > 12 || !ns.every((n) => Number.isInteger(n) && n >= 0 && n < s.o.play.segs.length)) throw wireError('error', 'bad segments');
    return { segs: await lots(s, ns) };
  }

  // One blob of small images, with an index. Length 0 means there is none. An
  // image that is not made in time is left out, and the viewer asks again.
  async function art(ship, { iids, want }) {
    const w = parse(want);
    if (typeof w?.kind !== 'string' || !/^[a-z]{1,20}$/.test(w.kind) || !Number.isInteger(w.w) || w.w < 1) throw wireError('error', 'bad art');
    const late = new Promise((r) => setTimeout(r, tune.artMs, 'late').unref());
    const got = await Promise.all(iids.map(async (iid) => {
      const tag = ctx.mirror.item(`${ctx.ship.name}:${iid}`)?.art?.[w.kind];
      const file = tag ? await Promise.race([ctx.art.scaled(tag, w.w), late]) : null;
      return [iid, file && file !== 'late' ? await readFile(file).catch(() => null) : file];
    }));
    const index = [], parts = [];
    let at = 0;
    for (const [iid, b] of got) {
      if (b === 'late' || at + (b?.length ?? 0) > PACK_MAX) continue;
      const len = b?.length ?? 0;
      index.push([iid, at, len]);
      if (len) parts.push(b);
      at += len;
    }
    return { pack: at ? await ctx.wire.lot(Buffer.concat(parts), ship) : null, index };
  }

  async function answer({ ship, op, limits }) {
    if (op.open) return open(ship, op.open, limits);
    if (op.more) return more(ship, op.more, limits);
    if (op.art) return art(ship, op.art);
    if (op.close) { await drop(ship, op.close.sid); return {}; }
    throw wireError('error', 'unknown op');
  }

  async function serve(f) {
    let result;
    try {
      result = { ok: true, body: JSON.stringify(await answer(f)) };
    } catch (e) {
      const reason = e.name === 'Unavailable' ? 'offline' : e.error ?? e.code; // offline: the viewer tries again
      result = { ok: false, reason: REASONS.has(reason) ? reason : 'error' };
      if (result.reason === 'error') ctx.log('an answer to another ship failed', e);
    }
    await ctx.ship.poke({ serve: { id: f.id, ship: f.ship, result } }).catch((e) => ctx.log('an answer was not sent', e));
  }

  ctx.mirror.on('serve', serve);
  ctx.mirror.on('revoke', ({ ship, mine }) => { if (mine !== false) drop(ship); }); // an older agent does not say whose share
  ctx.mirror.on('stop', ({ ship, sid }) => drop(ship, sid));
  const timer = setInterval(() => {
    for (const s of [...streams.values()]) if (Date.now() - s.last > tune.idleMs) drop(s.ship, s.sid);
  }, 30_000);
  timer.unref();
  return {
    list: () => [...streams.values()].map((s) => ({ ship: s.ship, sid: s.sid, what: s.what, mode: s.o.mode, height: s.o.play.video?.height ?? 0 })),
    close() { clearInterval(timer); for (const s of streams.values()) s.o.release(); streams.clear(); },
  };
}
