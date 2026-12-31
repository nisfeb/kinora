// Plays and pictures from other ships. Asks go through our own agent, which
// checks our profile first. The bytes come over the blob wire into a private
// folder. What the other ship sends is checked before use.
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { WIDTHS } from './art.js';
import { fail } from './media/open.js';
import { count } from './media/thumbs.js';
import { isLot, wireError } from './wire.js';

// The host reads the whole film for its subtitles, which takes minutes for a big one.
export const tune = { askMs: 15_000, retryMs: 20_000, subAskMs: 60_000, subMs: 10 * 60_000, window: 10, low: 5, ahead: 2, first: [2000, 5000, 10_000], keepBytes: 500 * 2 ** 20, batchMs: 30, noneMs: 10 * 60_000, keepMs: 30_000, farMax: 2 ** 30 };
const SEG_MAX = 256 * 2 ** 20, PACK_MAX = 16 * 2 ** 20, ART_MAX = 2 * 2 ** 20, THUMB_MAX = 2 ** 20;
const REASON = /^[a-z]{1,20}$/;
const PASSING = new Set(['offline', 'busy', 'silent', 'broken']); // worth another try

// ---- what the other ship says about a film

const num = (v, max) => Number.isFinite(v) && v >= 0 && v <= max;
const text = (v) => (typeof v === 'string' ? v.slice(0, 200) : '');
const list = (v, max) => (Array.isArray(v) ? v.slice(0, max).filter((x) => x && typeof x === 'object') : []);

export function cleanPlay(p) {
  const bad = () => wireError('error', 'the other ship sent a bad description');
  if (!p || (p.mode !== 'remux' && p.mode !== 'transcode') || !num(p.duration, 2 ** 40)) throw bad();
  if (!Array.isArray(p.segs) || !p.segs.length || p.segs.length > 100_000 || !p.segs.every((s) => num(s, 3_600_000) && s > 0)) throw bad();
  // sound has `video: null`, one or more sounds, and no subtitles or heights. A film must have a picture.
  const sound = p.video === null;
  if (sound ? !Array.isArray(p.audio) || !p.audio.length || !Array.isArray(p.subs) || p.subs.length || !Array.isArray(p.heights) || p.heights.length : !p.video || !num(p.video.width, 20_000) || !num(p.video.height, 20_000)) throw bad();
  return {
    mode: p.mode, duration: p.duration, segs: p.segs,
    video: sound ? null : { codec: text(p.video.codec), width: p.video.width, height: p.video.height },
    audio: list(p.audio, 100).map((a, i) => ({ n: num(a.n, 1000) ? a.n : i, lang: text(a.lang), title: text(a.title), codec: text(a.codec), channels: num(a.channels, 64) ? a.channels : 2 })),
    subs: list(p.subs, 1000).map((s, i) => ({ n: num(s.n, 1000) ? s.n : i, lang: text(s.lang), title: text(s.title), forced: s.forced === true, kind: s.kind === 'image' ? 'image' : 'text' })),
    versions: list(p.versions, 100).map((v, i) => ({ n: num(v.n, 1000) ? v.n : i, height: num(v.height, 20_000) ? v.height : 0, codec: text(v.codec), size: num(v.size, 2 ** 50) ? v.size : 0 })),
    chapters: list(p.chapters, 2000).filter((c) => num(c.at, 2 ** 40)).map((c) => ({ at: c.at, title: text(c.title) })),
    heights: Array.isArray(p.heights) ? p.heights.filter((h) => num(h, 20_000)).slice(0, 50) : [],
  };
}

const wait = (ms, signal) => new Promise((res, rej) => {
  if (signal?.aborted) return rej(signal.reason);
  const stop = () => { clearTimeout(t); rej(signal.reason); };
  const t = setTimeout(() => { signal?.removeEventListener('abort', stop); res(); }, ms);
  signal?.addEventListener('abort', stop, { once: true });
});

export function remote(ctx) {
  const asks = new Map();    // id -> {ship, done(error, body)}
  const streams = new Map(); // sid -> stream
  const cache = join(ctx.config.data, 'cache');
  // folders of streams that were open when we last stopped
  const cleared = readdir(cache).then((l) => Promise.all(l.filter((f) => f.startsWith('far-')).map((f) => rm(join(cache, f), { recursive: true, force: true }))), () => {});

  // One question to another ship. Fails with .error: a reason, or 'silent'.
  async function ask(ship, pid, op, ms = tune.askMs) {
    const id = randomBytes(12).toString('hex');
    let timer;
    const answer = new Promise((res, rej) => {
      asks.set(id, { ship, done: (e, body) => (e ? rej(e) : res(body)) });
      timer = setTimeout(() => rej(wireError('silent', 'the other ship did not answer')), ms);
    });
    answer.catch(() => {});
    try {
      await ctx.ship.poke({ ask: { id, pid, ship, op } }).catch((e) => { throw e.name === 'Unavailable' ? e : wireError('silent', 'the ask was not taken'); });
      return await answer;
    } finally {
      clearTimeout(timer);
      asks.delete(id);
    }
  }

  ctx.mirror.on('answer', ({ id, result }) => {
    const a = asks.get(id);
    if (!a) return;
    if (!result?.ok) return a.done(wireError(REASON.test(result?.reason) ? result.reason : 'error'));
    let body;
    try { body = JSON.parse(result.body); } catch { /* below */ }
    if (!body || typeof body !== 'object') return a.done(wireError('error', 'the other ship sent a bad answer'));
    a.done(null, body);
  });
  // a new subscription: answers may have passed while there was none
  ctx.ship.on?.('up', (fresh) => { if (fresh) for (const a of asks.values()) a.done(wireError('silent')); });

  function end(s, why) {
    if (s.gone) return;
    s.gone = why;
    s.ac.abort(wireError(why));
  }
  ctx.mirror.on('revoke', ({ ship, mine }) => { if (mine !== true) for (const s of streams.values()) if (s.ship === ship) end(s, 'revoked'); });
  ctx.mirror.on('stop', ({ ship, sid }) => { const s = streams.get(sid); if (s?.ship === ship) end(s, 'stopped'); });

  // ---- streams

  const op = (s, at) => ({ open: { sid: s.sid, iid: s.iid, what: s.what, want: JSON.stringify({ ...s.want, at }) } });

  function take(s, segs) {
    for (const e of Array.isArray(segs) ? segs.slice(0, 20) : []) {
      const [n, lot] = Array.isArray(e) ? e : [];
      if (Number.isInteger(n) && n >= 0 && n < s.play.segs.length && isLot(lot, SEG_MAX)) s.lots.set(n, { lot, until: Date.now() + lot.ttl * 1000 - 10_000 });
    }
  }

  // The host forgot the stream: it restarted, or we were quiet for long. The
  // same film at the same settings has the same segments.
  function reopen(s) {
    return s.opening ??= (async () => {
      const b = await ask(s.ship, s.pid, op(s, s.at));
      const p = cleanPlay(b.play);
      // another height would not fit the start that the player already has
      if (p.mode !== s.play.mode || p.video?.height !== s.play.video?.height || JSON.stringify(p.segs) !== JSON.stringify(s.play.segs)) {
        await shut(s); // the host opened it, and would hold the slot
        end(s, 'missing');
        throw wireError('missing', 'the film changed');
      }
      s.lots.clear();
      take(s, b.segs);
    })().finally(() => { s.opening = null; });
  }

  async function more(s, want, ms) {
    for (let n = 0; ; n++) {
      if (s.gone) throw wireError(s.gone);
      try {
        return await ask(s.ship, s.pid, { more: { sid: s.sid, want: JSON.stringify(want) } }, ms);
      } catch (e) {
        if (e.error !== 'stopped' || s.gone || n) throw e;
        await reopen(s);
      }
    }
  }

  const fresh = (s, n) => { const l = s.lots.get(n); return l && l.until > Date.now() ? l.lot : null; };

  // Asks for the lots from n on that we do not hold.
  function refill(s, n) {
    if (s.asking.has(n)) return s.asking.get(n);
    const ns = [];
    for (let i = n; i < Math.min(n + tune.window, s.play.segs.length); i++) if (!fresh(s, i) && !s.asking.has(i) && !s.done.has(i)) ns.push(i);
    if (!ns.length) return Promise.resolve();
    const p = more(s, { segs: ns }).then((b) => take(s, b.segs)).finally(() => { for (const i of ns) s.asking.delete(i); });
    for (const i of ns) s.asking.set(i, p);
    p.catch(() => {});
    return p;
  }

  // Tries for a while: a gateway or a ship that restarts is back in seconds.
  async function get(s, signal, lot, file, ms = tune.retryMs) {
    const until = Date.now() + ms;
    for (let pulls = 0; ; ) {
      if (s.gone) throw wireError(s.gone);
      signal.throwIfAborted();
      try {
        const l = await lot();
        if (!l) throw wireError('silent', 'no lot came');
        const p = ctx.wire.pull(s.ship, l, file, { first: tune.first[Math.min(pulls++, tune.first.length - 1)], signal });
        s.pulls.add(p);
        try { await p; } finally { s.pulls.delete(p); }
        return file;
      } catch (e) {
        if (signal.aborted) throw signal.reason;
        const passing = e.name === 'Unavailable' || PASSING.has(e.error);
        if (!passing || Date.now() > until) throw e;
        s.lots.clear(); // one refusal means that all of them may be dead
        await wait(e.error === 'silent' && pulls ? 0 : 500, signal);
      }
    }
  }

  function fetchSeg(s, n) {
    let e = s.files.get(n);
    if (e) return e;
    const ac = new AbortController();
    e = { ac, p: get(s, AbortSignal.any([ac.signal, s.ac.signal]), async () => { if (!fresh(s, n)) await refill(s, n); return fresh(s, n); }, join(s.dir, `${n}.m4s`)) };
    s.files.set(n, e);
    e.p.then(() => { s.done.add(n); s.lots.delete(n); evict(s, n); }, () => { if (s.files.get(n) === e) s.files.delete(n); });
    return e;
  }

  // A long film would fill the disk. The parts farthest from the viewer go, and
  // are fetched again after a seek back.
  async function evict(s, n) {
    s.sizes.set(n, (await stat(join(s.dir, `${n}.m4s`)).catch(() => null))?.size ?? 0);
    let total = 0;
    for (const [i, size] of s.sizes) if (s.done.has(i)) total += size; else s.sizes.delete(i);
    for (const i of [...s.sizes.keys()].sort((a, b) => Math.abs(b - s.here) - Math.abs(a - s.here))) {
      if (total <= tune.keepBytes || (i >= s.here - 1 && i <= s.here + tune.ahead + 1)) break;
      total -= s.sizes.get(i);
      s.sizes.delete(i);
      s.done.delete(i);
      s.files.delete(i);
      rm(join(s.dir, `${i}.m4s`), { force: true }).catch(() => {});
    }
  }

  async function seg(s, n, signal) {
    if (!Number.isInteger(n) || n < 0 || n >= s.play.segs.length) throw wireError('missing');
    s.at = s.play.starts[n];
    s.here = n;
    // after a seek, what is still on its way for the old place is not wanted
    for (const [i, e] of s.files) {
      if (s.done.has(i) || (i >= n && i <= n + tune.ahead + 1)) continue;
      s.files.delete(i); // before it ends, or a quick seek back would join it
      e.ac.abort(wireError('broken', 'not wanted now'));
    }
    if (s.done.has(n) && !(await stat(join(s.dir, `${n}.m4s`)).catch(() => null))) { s.done.delete(n); s.files.delete(n); }
    const { p } = fetchSeg(s, n);
    p.then(() => {
      if (s.gone || s.play.starts[n] !== s.at) return;
      const last = s.play.segs.length - 1;
      for (let i = n + 1; i <= Math.min(n + tune.ahead, last); i++) fetchSeg(s, i).p.catch(() => {});
      let held = 0;
      for (let i = n + 1; i <= Math.min(n + tune.low, last); i++) if (fresh(s, i) || s.done.has(i) || s.asking.has(i)) held++;
      if (held < Math.min(tune.low, last - n)) refill(s, n + 1);
    }, () => {});
    return race(p, signal);
  }

  const race = (p, signal) => (signal ? Promise.race([p, new Promise((_, rej) => signal.addEventListener('abort', () => rej(signal.reason), { once: true }))]) : p);

  // one file made once: the init segment and the subtitles
  function once(s, name, lot, signal, ms) {
    let p = s.once.get(name);
    if (!p) {
      p = get(s, s.ac.signal, lot, join(s.dir, name), ms);
      s.once.set(name, p);
      p.catch(() => s.once.delete(name));
    }
    return race(p, signal);
  }

  async function open({ ship, iid, pid, w, maxHeight, what = 'play' }) {
    await cleared;
    const { at, ...want } = w;
    // our own profile may allow less than the share does
    if (maxHeight) want.height = Math.min(want.height ?? maxHeight, maxHeight);
    const s = { sid: randomBytes(16).toString('hex'), ship, iid, pid, what, want, at: at ?? 0, ac: new AbortController(), gone: null, opening: null, lots: new Map(), asking: new Map(), files: new Map(), done: new Set(), sizes: new Map(), here: 0, once: new Map(), pulls: new Set() };
    let b;
    try {
      b = await ask(ship, pid, op(s, s.at));
    } catch (e) {
      if (e.name === 'Unavailable') throw e;
      if (e.error === 'silent') { shut(s); throw fail(503, 'offline', 'The other ship does not answer.'); }
      // After a revoke the host's shelf is empty, so it says 'missing' as often as 'revoked'.
      if (e.error === 'missing' || e.error === 'revoked') throw fail(404, 'missing', 'This is not shared with you any more.');
      // The host says 'offline' with no gateway, also while its gateway restarts. We cannot tell which, so it stays one to retry.
      if (e.error === 'offline') throw fail(503, 'offline', `The gateway of ${ship} is not reachable now. Try again later.`);
      if (e.error === 'streams') throw fail(403, 'streams', 'Too many streams from that ship are open.');
      if (e.error === 'downloads') throw fail(403, 'downloads', 'Downloads are not allowed.');
      throw fail(503, REASON.test(e.error) ? e.error : 'error', 'The other ship cannot play this now.');
    }
    try {
      s.play = cleanPlay(b.play);
      if (!isLot(b.init, SEG_MAX)) throw wireError('error', 'the other ship sent no start');
    } catch (e) {
      shut(s);
      ctx.log('a stream from another ship was refused', e);
      throw fail(503, 'error', 'The other ship sent something unreadable.');
    }
    let t = 0;
    Object.defineProperty(s.play, 'starts', { value: s.play.segs.map((d) => (t += d) - d) });
    take(s, b.segs);
    s.dir = join(cache, `far-${s.sid}`);
    await mkdir(s.dir, { recursive: true, mode: 0o700 });
    streams.set(s.sid, s);
    let init = b.init;
    const handle = {
      get gone() { return s.gone; },
      // a lost init lot is had again by opening the stream again
      init: (signal) => once(s, 'init.mp4', async () => {
        if (init) { const l = init; init = null; return l; }
        const r = await ask(ship, pid, op(s, s.at));
        take(s, r.segs);
        return isLot(r.init, SEG_MAX) ? r.init : null;
      }, signal),
      seg: (n, signal) => seg(s, n, signal),
      // a download that has taken a part does not need it again
      drop(n) {
        s.files.delete(n);
        s.done.delete(n);
        s.sizes.delete(n);
        rm(join(s.dir, `${n}.m4s`), { force: true }).catch(() => {});
      },
      thumb: (n, signal) => {
        if (!Number.isInteger(n) || n < 0 || n >= count(s.play.duration)) throw wireError('missing');
        return once(s, `t${n}.jpg`, async () => { const r = await more(s, { thumb: n }); return isLot(r.thumb, THUMB_MAX) ? r.thumb : null; }, signal);
      },
      sub: async (n, signal) => {
        if (!s.play.subs.some((x) => x.n === n && x.kind === 'text')) throw wireError('missing');
        return once(s, `${n}.vtt`, async () => { const r = await more(s, { sub: n }, tune.subAskMs); return isLot(r.sub, PACK_MAX) ? r.sub : null; }, signal, tune.subMs);
      },
    };
    // The host frees a stream after two quiet minutes. A download may be slower than that.
    const keep = what === 'load' ? setInterval(() => more(s, { keep: true }).catch(() => {}), tune.keepMs).unref() : null;
    handle.init().catch(() => {}); // the player wants these first
    handle.seg(at0(s)).catch(() => {});
    const { play } = s;
    return {
      handle, mode: play.mode, path: null,
      play: { ...play, heights: play.heights.filter((h) => !maxHeight || h <= maxHeight) },
      audio: num(b.audio, 1000) ? b.audio : null, sub: num(b.sub, 1000) ? b.sub : null,
      release() {
        if (!streams.delete(s.sid)) return;
        clearInterval(keep);
        const told = shut(s);
        end(s, 'closed'); // or an ask under way would open it again
        // a pull that ends right now may still put its file in, and then the folder does not go. So once more after the last
        const clear = () => rm(s.dir, { recursive: true, force: true }).catch(() => {});
        clear().then(() => Promise.allSettled(s.pulls)).then(clear);
        return told; // done when the host has freed the slot
      },
    };
  }

  function at0(s) {
    let n = 0;
    while (n < s.play.segs.length - 1 && s.play.starts[n + 1] <= s.at) n++;
    return n;
  }

  // tells the host, if it can be told
  function shut(s) {
    if (s.gone || !ctx.ship.up) return;
    return ask(s.ship, s.pid, { close: { sid: s.sid } }).catch(() => {});
  }

  // ---- pictures

  const far = join(cache, 'far');
  const packs = new Map();  // "ship pid kind w" -> {iids: Map(iid -> [resolve]), ...}
  const wanted = new Map(); // file -> promise
  const none = new Map();   // file -> when we learned that there is none

  // A picture that a friend replaced is never asked for again, so all of them go
  // after a month, and the oldest sooner when there are too many. The ones still
  // in use are fetched once more.
  async function prune() {
    const all = [];
    for (const f of await readdir(far).catch(() => [])) {
      const p = join(far, f), s = await stat(p).catch(() => null);
      if (s) all.push({ p, at: s.mtimeMs, size: s.size });
    }
    let sum = 0;
    for (const { p, at, size } of all.sort((a, b) => b.at - a.at)) {
      sum += size;
      if (sum > tune.farMax || Date.now() - at > 30 * 86_400_000) await rm(p, { force: true }).catch(() => {});
    }
  }
  prune();
  setInterval(prune, 3_600_000).unref();

  function image(ship, iid, pid, kind, w) {
    const k = `${ship} ${pid} ${kind} ${w}`;
    let g = packs.get(k);
    if (!g) {
      g = new Map();
      packs.set(k, g);
      setTimeout(() => { if (packs.get(k) === g) packs.delete(k); pack(ship, pid, kind, w, g); }, tune.batchMs);
    }
    if (!g.has(iid)) {
      const { promise, resolve, reject } = Promise.withResolvers();
      g.set(iid, { p: promise, res: resolve, rej: reject });
      if (g.size === 100) packs.delete(k); // full: its timer still sends it
    }
    return g.get(iid).p;
  }

  // Resolves each iid with its bytes, null for none, or undefined for not yet.
  async function pack(ship, pid, kind, w, g) {
    const tmp = join(far, `${randomBytes(8).toString('hex')}.pack`);
    try {
      const b = await ask(ship, pid, { art: { iids: [...g.keys()], want: JSON.stringify({ kind, w }) } });
      let bytes = Buffer.alloc(0);
      if (b.pack !== null) {
        if (!isLot(b.pack, PACK_MAX)) throw wireError('error', 'bad pack');
        await mkdir(far, { recursive: true, mode: 0o700 });
        await ctx.wire.pull(ship, b.pack, tmp, { first: 10_000 });
        bytes = await readFile(tmp);
      }
      let end = 0; // our own packs are in order, so pictures that overlap are a trick to fill the disk
      for (const e of Array.isArray(b.index) ? b.index : []) {
        const [iid, at, len] = Array.isArray(e) ? e : [];
        if (!g.has(iid) || !Number.isSafeInteger(at) || !Number.isSafeInteger(len) || at < 0 || len < 0 || at + len > bytes.length) continue;
        if (len) { if (at < end) continue; end = at + len; }
        const img = bytes.subarray(at, at + len);
        g.get(iid).res(len && len <= ART_MAX && img[0] === 0xff && img[1] === 0xd8 && img[2] === 0xff ? img : null);
      }
      for (const { res } of g.values()) res(undefined);
    } catch (e) {
      for (const { rej } of g.values()) rej(e);
    } finally {
      await rm(tmp, { force: true });
    }
  }

  // Path of a friend's picture, or null. The caller checked that the profile
  // may see the item, and that the tag is the item's.
  async function art({ ship, iid, pid, kind, tag, w }) {
    w = WIDTHS.find((x) => x >= (w ?? 1080)) ?? WIDTHS.at(-1);
    const file = join(far, `${createHash('sha256').update(JSON.stringify([ship, iid, kind, tag, w])).digest('hex').slice(0, 40)}.jpg`);
    if (await stat(file).catch(() => null)) return file;
    if (Date.now() - (none.get(file) ?? -Infinity) < tune.noneMs) return null;
    let p = wanted.get(file);
    if (!p) {
      p = (async () => {
        for (let n = 0; n < 3; n++) {
          const img = await image(ship, iid, pid, kind, w).catch((e) => { if (e.name === 'Unavailable' || !PASSING.has(e.error)) throw e; });
          if (img) {
            await writeFile(`${file}.part`, img, { mode: 0o600 });
            await rename(`${file}.part`, file);
            return file;
          }
          if (img === null) {
            if (none.size > 10_000) none.clear();
            none.set(file, Date.now());
            return null;
          }
          await wait(500);
        }
        return null;
      })().finally(() => wanted.delete(file));
      wanted.set(file, p);
    }
    return p;
  }

  return { open, art };
}
