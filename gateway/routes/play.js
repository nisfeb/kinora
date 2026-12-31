// Playing: start a session for an item, then serve its file or HLS parts.
// A session belongs to the device and profile that made it. Nothing from a
// request is joined into a path: the files come from the database and the
// cache names are made here.
import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { once } from 'node:events';
import { extname } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { narrowed, fail, local, wants } from '../media/open.js';
import { PlayError, playlist } from '../media/play.js';
import { interval } from '../media/thumbs.js';

const REF = /^(~[a-z-]{3,60}):([a-z0-9]{8,32})$/;
const ID = /^[0-9a-f]{32}$/;
// the player reports every 30 s. The poke is noted when it ends, so the next report comes a few ms short of 30 s
const POKE_MS = 28000, GAP_MS = 1000, FREED_MS = 3000;
// A player reports every 30 s, even when paused, and a hidden tab at least every
// minute. A tab that was killed sends no stop, and its slot on a friend's ship
// must come free soon.
export const tune = { idleMs: 150_000, sweepMs: 15_000, watchMs: 5000, mayMs: 30_000 };
const MAX_SESSIONS = 100;
const PER_DEVICE = 3; // one more ends the device's oldest
const DOWNLOADS = 2; // at the same time on a device, apart from the plays. One more is refused: it would end a file that is half saved.
// what a normal player takes in an MP4 file, so that nothing is changed without a reason
const FILE_CAPS = { h264: 6.2, hevc: true, av1: true, vp9: true, aac: true, opus: true, flac: true, ac3: true };
const STATES = new Set(['playing', 'paused', 'ended']);
const SEE = new Set(['library', 'rating', 'unrated', 'label', 'expired']);
const TYPES = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska' };

const missing = () => fail(404, 'missing', 'That item is not here.');

// the agent cannot be reached: refuse, never guess
const guard = (fn) => async (a) => {
  try {
    return await fn(a);
  } catch (e) {
    if (e?.name === 'Unavailable') throw fail(503, 'unavailable', 'The ship cannot be reached right now.');
    throw e;
  }
};

export default function play(ctx) {
  const sessions = new Map();
  const opening = new Set(); // what is not a session yet
  ctx.local ??= local(ctx);

  const send = async (req, res, file, type) => (ctx.sendFile ?? (await import('../http.js')).sendFile)(req, res, file, type);

  // Several may open at the same moment, so the limit is looked at again here.
  function add(s) {
    if (sessions.size >= MAX_SESSIONS) {
      s.o.release();
      throw fail(503, 'busy', 'Too many streams are open.');
    }
    sessions.set(s.id, s);
  }

  function release(s) {
    if (!sessions.delete(s.id)) return;
    clearInterval(s.watch);
    const told = s.o.release();
    s.ac?.abort(new Error('closed'));
    for (const r of s.out ?? []) r.destroy(); // a response that is under way, for a whole film it can be one
    return told;
  }

  // A newer stream of the same device takes its place. The old player is told,
  // because on a 404 it would open again and take the place back.
  const ousted = new Set();
  function oust(s) {
    if (ousted.size > 1000) ousted.clear();
    ousted.add(s.id);
    return release(s);
  }

  // Waits until the friend's ship has the slot back, but not long for one that is silent.
  const freed = (l) => Promise.race([Promise.all(l), sleep(FREED_MS, null, { ref: false })]);

  // Map order is the order they were opened in. Downloads are not in it.
  function trim(who, keep) {
    const mine = [...sessions.values()].filter((s) => s.device === dev(who) && !s.ac);
    return freed(mine.slice(0, Math.max(0, mine.length - keep)).map(oust));
  }

  // A response that is open may outlive the permission, so it is asked again, and the device must still exist.
  async function look(s) {
    if (s.looking) return;
    s.looking = true;
    try {
      const ids = new Set((await ctx.auth.devices()).map((d) => d.id));
      if (!ids.has(s.device)) return release(s);
      if (Date.now() - s.mayAt < tune.mayMs) return;
      const m = await ctx.mirror.may(s.pid, s.ref, s.ac ? 'load' : 'play');
      if (!m.ok || narrowed(s.o, s.max, m.height)) return release(s);
      s.mayAt = Date.now();
    } catch { release(s); } finally { s.looking = false; }
  }

  const sweep = setInterval(() => {
    for (const s of [...sessions.values()]) {
      if (Date.now() - s.last > tune.idleMs) release(s);
      else if (s.out?.size) look(s);
    }
  }, tune.sweepMs);
  sweep.unref();

  ctx.plays ??= {
    list: () => [...sessions.values()].map((s) => ({ id: s.id, ref: s.ref, pid: s.pid, mode: s.mode, what: s.ac ? 'load' : 'play', since: s.since })),
    stop: (id) => {
      const s = sessions.get(id);
      if (!s) return false;
      s.stopped = true;
      if (!s.ac) for (const r of s.out ?? []) r.destroy(); // a download is let go by its own watch, which tells why
      return true;
    },
    // a device that was removed gives its places back at once, also the one on a friend's ship
    drop: (device) => {
      for (const t of opening) if (t.device === device) t.gone = true;
      for (const s of [...sessions.values()]) if (s.device === device) release(s);
    },
    close: () => { clearInterval(sweep); for (const s of [...sessions.values()]) release(s); },
  };

  const dev = (who) => who.device?.id;

  // A start can take seconds, and the device may be removed meanwhile.
  async function during(who, f) {
    const t = { device: dev(who), ac: false, gone: false };
    opening.add(t);
    try { return await f(t); } finally { opening.delete(t); }
  }

  async function opened(t, open) {
    try {
      const o = await open();
      if (!t.gone) return o;
      o.release();
      throw missing();
    } finally { opening.delete(t); }
  }

  // What the viewer is told. Only the owner learns why an item is hidden.
  async function deny(who, reason) {
    if (reason === 'missing' || (SEE.has(reason) && !who.owner)) return missing();
    if (reason === 'offline' || reason === 'busy') return fail(503, reason, `Playback is not possible now (${reason}).`);
    return fail(403, reason, `Playback is not allowed (${reason}).`);
  }

  async function recheck(who, s) {
    if (Date.now() - s.mayAt < tune.mayMs) return;
    const m = await ctx.mirror.may(s.pid, s.ref, s.ac ? 'load' : 'play');
    if (!m.ok) {
      release(s);
      throw await deny(who, m.reason);
    }
    if (narrowed(s.o, s.max, m.height)) {
      release(s);
      throw missing(); // the player opens it again, at the new height
    }
    s.mayAt = Date.now();
  }

  // the other ship ended it
  function over(s) {
    const why = s.o.handle.gone;
    if (!why) return;
    release(s);
    if (why === 'missing' || why === 'closed') throw missing();
    throw fail(403, why, why === 'stopped' ? 'The owner stopped this stream.' : 'This is no longer shared.');
  }

  async function live(who, id) {
    if (ousted.has(id)) throw fail(403, 'streams', 'Another stream on this device took its place.');
    const s = ID.test(id) && sessions.get(id);
    if (!s || s.device !== dev(who) || s.pid !== who.pid) throw missing();
    if (s.stopped) throw fail(403, 'stopped', 'The owner stopped this stream.');
    over(s);
    s.last = Date.now();
    await recheck(who, s);
    return s;
  }

  async function poke(s, state) {
    if (!ctx.ship.up) throw fail(503, 'ship-down', 'The ship is not running.');
    const duration = Math.round(s.o.play.duration);
    const at = s.pos; // a report may come in while the ship answers
    const pos = state === 'ended' ? duration : Math.min(at, duration);
    await ctx.ship.poke({ progress: { pid: s.pid, ref: s.ref, pos, duration } }).catch(() => { throw fail(503, 'unavailable', 'The ship did not take the progress.'); });
    s.lastPoke = Date.now();
    s.poked = at;
    // One file may hold two episodes. Past the agent's mark (+done-pct) all of them are seen.
    if (!s.seen && s.o.path && s.o.play.video && duration && pos * 100 >= duration * 92) {
      s.seen = true;
      const refs = ctx.db.prepare('SELECT DISTINCT i.iid FROM file_items i JOIN files f ON f.id = i.file WHERE f.path = ?').all(s.o.path).map((r) => `${ctx.ship.name}:${r.iid}`).filter((r) => r !== s.ref);
      if (refs.length) await ctx.ship.poke({ watched: { pid: s.pid, refs, done: true } }).catch(() => { s.seen = false; });
    }
    s.told = state;
  }

  async function nextPrev(who, ref) {
    try {
      const { core } = await import('./browse.js');
      const { ix, card } = core(ctx);
      const [x, vis, watch, lists] = await Promise.all([ix(), ctx.mirror.visible(who.pid), ctx.mirror.watch(who.pid), ctx.mirror.lists(who.pid)]);
      const n = x.byRef.get(ref);
      if (n?.kind !== 'episode' && n?.kind !== 'track') return [null, null];
      // the tracks of an album go by their sort field, which starts with the disc and the track
      const list = (n.kind === 'track' ? (x.kids.get(n.parent) ?? []).filter((e) => e.kind === 'track').sort((a, b) => (a.it.sort < b.it.sort ? -1 : a.it.sort > b.it.sort ? 1 : 0)) : x.eps.get(n.show) ?? [])
        .filter((e) => vis.has(e.ref) && !e.season === !n.season); // the last episode does not run on into the specials
      const i = list.indexOf(n);
      const st = { watch, later: new Set(lists?.later ?? []) };
      const c = (e) => (e ? card(x, e, st, vis) : null);
      return [c(list[i + 1]), c(list[i - 1])];
    } catch {
      return [null, null];
    }
  }

  // The newest start of each device, so that a next one can wait for it
  const starting = new Map();
  function start({ who, body }) {
    const d = dev(who);
    const p = during(who, (t) => begin(who, body, starting.get(d), t)).finally(() => { if (starting.get(d) === p) starting.delete(d); });
    starting.set(d, p);
    return p;
  }

  async function begin(who, body, before, t) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw fail(400, 'bad-request', 'The body must be an object.');
    const { ref } = body;
    const m = typeof ref === 'string' && REF.exec(ref);
    if (!m) throw missing();
    const w = wants(body);

    if (!ctx.ship.up) throw fail(503, 'ship-down', 'The ship is not running.');
    const may = await ctx.mirror.may(who.pid, ref, 'play');
    if (!may.ok) throw await deny(who, may.reason);

    await trim(who, PER_DEVICE - 1); // before the open, so that a friend's slot is free for it
    if (sessions.size >= MAX_SESSIONS) throw fail(503, 'busy', 'Too many streams are open.');
    const watch = (await ctx.mirror.watch(who.pid).catch(() => null))?.get(ref);
    w.at ??= watch && !watch.done ? Math.round(watch.pos) : 0;
    const far = () => ctx.remote.open({ ship: m[1], iid: m[2], pid: who.pid, w, maxHeight: may.height });
    const o = await opened(t, () => m[1] === ctx.ship.name
      ? ctx.local.open(m[2], w, { maxHeight: may.height })
      : far().catch(async (e) => {
        // a browser that crashed or changes the quality still holds a slot of this friend: the new stream takes it over
        // It may still be opening, after a quick reload.
        if (e.error === 'streams') await before?.catch(() => {});
        const old = e.error === 'streams' && [...sessions.values()].find((s) => s.device === dev(who) && !s.ac && s.ref.startsWith(`${m[1]}:`));
        if (!old) throw e;
        await oust(old);
        return far();
      }));

    const id = randomBytes(16).toString('hex');
    const now = Date.now();
    const s = { id, device: dev(who), pid: who.pid, ref, o, max: may.height, mode: o.mode, path: o.path, since: now, last: now, mayAt: now, lastPoke: now, pos: 0, poked: 0 };
    add(s);
    trim(who, PER_DEVICE);

    let pos = w.at;
    if (pos >= o.play.duration - 1000) pos = 0;
    s.pos = s.poked = pos;
    const [next, prev] = await nextPrev(who, ref);
    return {
      id, mode: o.mode, url: `/api/play/${id}/${o.mode === 'direct' ? 'file' : 'index.m3u8'}`, play: o.play, at: pos,
      audio: o.audio, sub: o.sub, next, prev,
    };
  }

  const file = async ({ req, res, params, who }) => {
    const s = await live(who, params.id);
    if (s.mode !== 'direct') throw missing();
    res.setHeader('cache-control', 'private, no-store');
    (s.out ??= new Set()).add(res);
    res.on('close', () => s.out.delete(res));
    await send(req, res, s.path, s.o.type ?? TYPES[extname(s.path).toLowerCase()] ?? 'application/octet-stream');
  };

  const m3u8 = async ({ res, params, who }) => {
    const s = await live(who, params.id);
    if (s.mode === 'direct') throw missing();
    const body = playlist(s.o.play);
    res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl', 'content-length': Buffer.byteLength(body), 'cache-control': 'private, no-store' });
    res.end(body);
  };

  // What a viewer is told when a part could not be made. Throws when the stream is over.
  function refuse(s, e) {
    over(s);
    if (e.name === 'Unavailable') return e;
    const why = e.code ?? e.error;
    if (why === 'streams') return fail(403, 'streams', 'Too many streams from that ship are open.');
    if (why === 'downloads') return fail(403, 'downloads', 'Downloads are not allowed.');
    if (['silent', 'offline', 'broken'].includes(why)) return fail(503, 'offline', 'The other ship does not answer.');
    if (why === 'busy') return fail(503, 'busy', 'The server is busy. Try again soon.');
    if (['missing', 'revoked', 'closed'].includes(why)) return missing();
    ctx.log?.('playback failed', e);
    return fail(503, 'error', 'This part could not be made.');
  }

  // init, segment, picture or subtitle: the work is the same, the maker differs
  const part = (make, type, direct = false) => async ({ req, res, params, who }) => {
    const s = await live(who, params.id);
    if (res.destroyed) return; // the browser went away in the meantime
    if (s.mode === 'direct' && !direct) throw missing();
    const n = params.n === undefined ? 0 : /^\d{1,6}$/.test(params.n) ? Number(params.n) : -1;
    const ac = new AbortController();
    const onClose = () => ac.abort(new Error('closed'));
    res.on('close', onClose);
    let path;
    try {
      path = await make(s.o.handle, n, ac.signal, s.o);
    } catch (e) {
      if (ac.signal.aborted) return;
      throw refuse(s, e);
    } finally {
      res.off('close', onClose);
    }
    res.setHeader('cache-control', 'private, max-age=3600');
    await send(req, res, path, type);
    ctx.local.tidy();
  };

  async function thumbs({ who, params }) {
    const s = await live(who, params.id);
    return { interval: s.o.play.video ? interval(s.o.play.duration) : 0 }; // no pictures for sound
  }

  // ---- downloads: the same stream as a play, written out as one MP4 file

  // Letters, digits and a few marks. A title is text from a friend's ship.
  function fileName(ref) {
    const i = ctx.mirror.item(ref);
    const base = [Array.from(i?.title ?? '').slice(0, 100).join(''), i?.year ? `(${i.year})` : ''].filter(Boolean).join(' ');
    const clean = base.normalize('NFC').replace(/[\p{C}\\/:*?"<>|]/gu, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+|\.+$/g, '').trim();
    return clean || (i?.kind === 'track' ? 'track' : 'film');
  }

  const head = (res, name, ext) => {
    res.setHeader('content-disposition', `attachment; filename="${(name + ext).replace(/[^\x20-\x7e]|["\\%]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name + ext).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())}`);
    res.setHeader('cache-control', 'private, no-store');
  };

  async function put(s, res, file) {
    for await (const c of createReadStream(file, { signal: s.ac.signal })) {
      s.last = Date.now();
      if (!res.write(c)) await once(res, 'drain', { signal: s.ac.signal });
    }
  }

  async function check(who, s) {
    if (s.stopped) throw fail(403, 'stopped', 'The owner stopped this stream.');
    over(s);
    await recheck(who, s);
  }

  const download = (a) => during(a.who, (t) => save(a, t));

  async function save({ req, res, params, query, who }, t) {
    const { ref } = params;
    const m = REF.exec(ref);
    if (!m) throw missing();
    const num = (k) => { const v = query.get?.(k) ?? query[k]; return v == null ? undefined : /^\d{1,5}$/.test(v) ? Number(v) : NaN; };
    const w = wants({ caps: FILE_CAPS, height: num('height'), audio: num('audio'), version: num('version'), at: 0 });

    if (!ctx.ship.up) throw fail(503, 'ship-down', 'The ship is not running.');
    const may = await ctx.mirror.may(who.pid, ref, 'load');
    if (!may.ok) throw await deny(who, may.reason);
    if ([...sessions.values(), ...opening].filter((x) => x.ac && x.device === dev(who)).length >= DOWNLOADS) throw fail(429, 'streams', 'Too many downloads are open.');
    if (sessions.size >= MAX_SESSIONS) throw fail(503, 'busy', 'Too many streams are open.');
    const name = fileName(ref);
    if (req.method === 'HEAD') {
      const song = ctx.mirror.item(ref)?.kind === 'track'; // the type of a file at home is known once it is opened
      res.setHeader('content-type', song ? 'application/octet-stream' : 'video/mp4');
      head(res, name, song ? '' : '.mp4');
      return res.end();
    }
    t.ac = true; // from here on it counts as a download
    const o = await opened(t, () => m[1] === ctx.ship.name
      ? ctx.local.open(m[2], w, { maxHeight: may.height })
      : ctx.remote.open({ ship: m[1], iid: m[2], pid: who.pid, w, maxHeight: may.height, what: 'load' }));

    const id = randomBytes(16).toString('hex');
    const now = Date.now();
    const s = { id, device: dev(who), pid: who.pid, ref, o, max: may.height, mode: o.mode, path: o.path, since: now, last: now, mayAt: now, ac: new AbortController(), out: new Set([res]) };
    add(s);
    // permission, the owner's stop and the other ship's end are looked at while the file is written
    // a file that is still moving is not idle, even when one part takes long
    s.watch = setInterval(() => {
      const sent = res.socket?.bytesWritten ?? 0;
      if (sent !== s.sent || s.making) { s.sent = sent; s.last = Date.now(); } // waiting for a part is the server's time, not the browser's
      check(who, s).catch((e) => { s.why = e; release(s); });
    }, tune.watchMs);
    s.watch.unref();
    res.on('close', () => release(s));
    if (res.destroyed) return release(s); // the browser went away while the stream was opened
    try {
      const h = o.handle;
      if (o.path && !o.play.video) {
        // sound at home is the file as it is, whatever it is
        const ext = extname(o.path).toLowerCase();
        head(res, name, /^\.[a-z0-9]{1,5}$/.test(ext) ? ext : '');
        return await send(req, res, o.path, o.type ?? 'application/octet-stream');
      }
      if (o.mode === 'direct' && /\.(mp4|m4v)$/i.test(o.path)) {
        head(res, name, extname(o.path).toLowerCase());
        return await send(req, res, o.path, 'video/mp4');
      }
      // the first parts are had before the headers go, so that a failure is an ordinary refusal
      s.making = true;
      const init = await h.init(s.ac.signal);
      let cur = await h.seg(0, s.ac.signal);
      s.making = false;
      res.setHeader('content-type', o.play.video ? 'video/mp4' : 'audio/mp4');
      res.setHeader('accept-ranges', 'none');
      head(res, name, o.play.video ? '.mp4' : '.m4a');
      await put(s, res, init);
      for (let n = 0; ; n++) {
        await put(s, res, cur);
        h.drop?.(n);
        ctx.local.tidy();
        if (n + 1 >= o.play.segs.length) break;
        s.making = true;
        cur = await h.seg(n + 1, s.ac.signal);
        s.making = false;
      }
      res.end();
    } catch (e) {
      // no length was promised, so a connection that ends here is a file that is not whole
      if (res.headersSent) return void res.destroy();
      if (s.why) throw s.why;
      if (s.ac.signal.aborted) return;
      throw refuse(s, e);
    } finally {
      if (res.writableEnded || res.destroyed) release(s);
    }
  }

  async function progress({ who, params, body }) {
    const s = await live(who, params.id);
    const pos = body?.pos;
    if (!Number.isInteger(pos) || pos < 0 || pos > 2 ** 40 || !STATES.has(body.state)) throw fail(400, 'bad-request', 'Send pos and state.');
    s.pos = pos;
    if (!s.o.play.video && body.state !== 'ended') return { ok: true }; // a place inside a track is not kept
    const ago = Date.now() - s.lastPoke, gap = s.told ? GAP_MS : 0;
    // what comes too soon after a poke is saved by the next report or by the end of the session
    if (body.state === 'ended' ? s.told !== 'ended' || ago >= gap : s.pos !== s.poked && ago >= (body.state === 'paused' ? gap : POKE_MS)) await poke(s, body.state);
    return { ok: true };
  }

  async function stop({ who, params }) {
    const s = ID.test(params.id) && sessions.get(params.id);
    if (!s || s.device !== dev(who) || s.pid !== who.pid) return {};
    if (s.o.play.video && s.pos !== s.poked && ctx.ship.up) await poke(s, 'paused').catch(() => {});
    await freed([release(s)]); // a client opens its next track on this answer, and a friend may allow one stream
    return {};
  }

  return [
    ['POST', '/api/play', 'profile', guard(start)],
    ['GET', '/api/play/:id/file', 'profile', guard(file)],
    ['GET', '/api/play/:id/index.m3u8', 'profile', guard(m3u8)],
    ['GET', '/api/play/:id/init.mp4', 'profile', guard(part((p, n, sig) => p.init(), 'video/mp4'))],
    ['GET', '/api/play/:id/:n.m4s', 'profile', guard(part((p, n, sig) => p.seg(n, sig), 'video/mp4'))],
    ['GET', '/api/play/:id/sub/:n.vtt', 'profile', guard(part((p, n, sig) => p.sub(n, sig), 'text/vtt; charset=utf-8', true))],
    ['GET', '/api/play/:id/thumbs.json', 'profile', guard(thumbs)],
    ['GET', '/api/play/:id/thumbs/:n.jpg', 'profile', guard(part((p, n, sig, o) => { if (!o.play.video) throw new PlayError('missing'); return (o.thumb ?? p.thumb)(n, sig); }, 'image/jpeg', true))],
    ['GET', '/api/download/:ref', 'profile', guard(download)],
    ['POST', '/api/play/:id/progress', 'profile', guard(progress)],
    ['DELETE', '/api/play/:id', 'profile', guard(stop)],
    ['POST', '/api/play/:id/stop', 'profile', guard(stop)],
  ];
}
