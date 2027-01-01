// Saves films and episodes of friends into our own libraries. One at a time, and
// it goes on where it was after a stop. A title is asked for as a load, so the
// share must allow downloads. The files go in a folder of Kinora's own, which is
// added to the library. No folder that the owner chose is ever written in.
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { access, copyFile, mkdir, open, readFile, readdir, rename, rm, stat, statfs, truncate, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { narrowed, fail, wants } from './media/open.js';
import { input, probe } from './media/probe.js';
import { looseTitle, parseName } from './names.js';

const exec = promisify(execFile);
export const tune = { retryMs: 60_000, retryMax: 15 * 60_000, spare: 5 * 2 ** 30, noteMs: 5000, mayMs: 30_000 };
// what a normal player takes in an MP4 file, so that nothing is changed without a reason
export const FILE_CAPS = { h264: 6.2, hevc: true, av1: true, vp9: true, aac: true, opus: true, flac: true, ac3: true };
const PASSING = new Set(['offline', 'streams', 'busy', 'silent', 'broken', 'closed', 'space', 'yield', 'changed']);
const KIND = { movie: 'movie', show: 'show', season: 'show', episode: 'show' };
const MOST = 5000, DONE = 30;

const err = (error) => Object.assign(new Error(error), { error });
const there = (p) => access(p).then(() => true, () => false);
const two = (n) => String(n).padStart(2, '0');

// Text from a friend's ship as one part of a path: no separators, no control characters, no dots at the ends.
export function safe(s, bytes = 400) {
  const clean = (x) => x.replace(/\s+/g, ' ').trim().replace(/^\.+|\.+$/g, '').trim();
  let t = clean(Array.from(s ?? '').slice(0, 100).join('').normalize('NFC').replace(/[\p{C}\\/:*?"<>|]/gu, ' '));
  while (Buffer.byteLength(t) > bytes) t = clean(Array.from(t).slice(0, -1).join(''));
  return t;
}

const named = (i, or) => (safe(i?.title, 90) || or) + (i?.year ? ` (${i.year})` : '');

// Where a film or an episode goes inside a library folder. The scanner must read the same back from it.
export function placeOf(i, season, show) {
  if (i.kind === 'movie') {
    const at = (n) => `${n}/${n}.mp4`, n = named(i, 'Film');
    return parseName(at(n), 'movie') ? at(n) : at(`Film ${n} film`); // one called "Trailer" or "Sample" would be skipped
  }
  const s = named(show, 'Show'), no = season?.index ?? 0, title = safe(i.title, 90);
  const num = Number.isInteger(i.index) ? `S${two(no)}E${two(i.index)}` : /^\d{4}-\d\d-\d\d$/.test(i.aired ?? '') ? i.aired : '';
  const at = (...l) => `${s}/Season ${two(no)}/${l.filter(Boolean).join(' - ')}.mp4`;
  const good = (rel) => {
    const p = parseName(rel, 'show');
    return p && (!Number.isInteger(i.index) || (p.season === no && p.eps.length === 1 && p.eps[0] === i.index));
  };
  return [at(s, num, title), at(s, num)].find(good) ?? at(s, num || 'Episode');
}

const esc = (s) => String(s).replace(/[^\P{C}\n\t]/gu, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// What the friend's page said, for the scanner. The rating and the labels count most: they keep a title from children.
export function nfoOf(i, root, labels = i.labels ?? []) {
  const one = (k, v) => (v ? `  <${k}>${esc(v)}</${k}>\n` : '');
  const many = (k, l) => (l ?? []).map((v) => one(k, v)).join('');
  const people = (i.people ?? []).map((p) => (p.job === 'actor' ? `  <actor><name>${esc(p.name)}</name><role>${esc(p.role ?? '')}</role></actor>\n` : one(p.job === 'director' ? 'director' : 'writer', p.name))).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<${root}>\n${one('title', i.title)}${one('year', i.year)}${one('mpaa', i.rating)}${one('aired', i.aired)}${one('tagline', i.tagline)}${one('plot', i.summary)}${one('studio', i.studio)}${many('genre', i.genres)}${many('tag', labels)}${i.collections?.[0] ? `  <set><name>${esc(i.collections[0])}</name></set>\n` : ''}${people}</${root}>\n`;
}

export class Saves {
  #ctx; #root; #jobs; #now = null; #timer = null; #ended = false; #loop = null; #noted = 0;

  constructor(ctx) {
    this.#ctx = ctx;
    this.#root = ctx.config.saveDir || join(ctx.config.data, 'saved');
    try { this.#jobs = JSON.parse(ctx.db.prepare("SELECT value FROM settings WHERE key = 'saves'").get()?.value ?? '[]'); } catch { this.#jobs = []; }
    for (const j of this.#jobs) if (j.state === 'active' || j.state === 'waiting') j.state = 'queued';
  }

  async start() {
    // parts of saves that are no longer in the list
    const keep = new Set(this.#jobs.filter((j) => j.state !== 'done').map((j) => `${j.id}.part`));
    for (const f of await readdir(this.#parts).catch(() => [])) if (!keep.has(f)) await rm(join(this.#parts, f), { force: true }).catch(() => {});
    this.#kick();
  }

  async stop() {
    this.#ended = true;
    clearTimeout(this.#timer);
    this.#now?.ac.abort(err('closed'));
    await this.#loop;
  }

  list() {
    return this.#jobs.map(({ id, ref, title, lid, state, why, n, of, bytes }) => ({ id, ref, title, lid, state, ...(why && { why }), part: of ? n / of : 0, bytes }));
  }

  get folder() { return this.#root; }

  // Beside the folders of the libraries, so that no scan sees a file that is not whole. The same disk, so the move at the end is quick.
  get #parts() { return join(this.#root, '.part'); }

  #note() {
    this.#noted = Date.now();
    this.#ctx.db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('saves', ?)").run(JSON.stringify(this.#jobs));
  }

  #up(i) {
    const out = [];
    for (let p = i; p?.parent && out.length < 5; out.push(p)) p = this.#ctx.mirror.item(`${i.ship}:${p.parent}`) ?? { stop: true };
    return { season: out.find((p) => p.kind === 'season'), show: out.find((p) => p.kind === 'show') };
  }

  // The same title among our own, in that library.
  #own(i, lid) {
    const { mirror, ship } = this.#ctx, same = (a, b) => looseTitle(a.title) === looseTitle(b.title) && (!a.year || !b.year || a.year === b.year);
    const ours = (k) => mirror.all().filter((o) => o.ship === ship.name && o.lib === lid && o.kind === k);
    if (i.kind !== 'episode') return ours(i.kind).find((o) => same(o, i));
    const up = this.#up(i);
    if (!up.show || !Number.isInteger(i.index)) return undefined;
    return ours('episode').find((o) => { const u = this.#up(o); return o.index === i.index && (u.season?.index ?? 0) === (up.season?.index ?? 0) && u.show && same(u.show, up.show); });
  }

  // Puts a film, an episode, or all episodes of a season or show in the list.
  async add({ ref, pid, lid }) {
    const { mirror, ship, db } = this.#ctx;
    const i = mirror.item(ref);
    if (!i || i.ship === ship.name) throw fail(404, 'missing', 'That title is not shared with you.');
    const kind = KIND[i.kind];
    if (!kind) throw fail(400, 'kind', 'Only films and shows can be saved.');
    const may = await mirror.may(pid, ref, 'load');
    if (!may.ok) throw may.reason === 'downloads' ? fail(403, 'downloads', 'This share does not allow downloads.') : fail(404, 'missing', 'That title is not shared with you.');
    const libs = db.prepare('SELECT lid, name FROM libraries WHERE kind = ? ORDER BY name').all(kind);
    const lib = lid === undefined ? libs[0] : libs.find((l) => l.lid === lid);
    if (!lib) throw lid === undefined ? fail(409, 'no-library', `Add a library for ${kind === 'movie' ? 'films' : 'shows'} first.`) : fail(404, 'missing', 'No such library.');
    if (lid === undefined && libs.length > 1) throw fail(409, 'which', 'Say which library.');

    const one = i.kind === 'movie' || i.kind === 'episode';
    const vis = await mirror.visible(pid);
    const under = (x) => (x.kind === 'episode' ? [x] : mirror.children(x.ref).flatMap(under));
    const all = one ? [i] : under(i).filter((e) => vis.has(e.ref));
    const no = (e) => (this.#up(e).season?.index || 1e6) * 1e4 + (e.index ?? 0); // specials last
    const busy = new Set(this.#jobs.filter((j) => j.state !== 'done' && j.state !== 'failed').map((j) => j.ref));
    const list = (one ? all : all.sort((a, b) => no(a) - no(b)).filter((e) => !this.#own(e, lib.lid))).filter((e) => !busy.has(e.ref));
    if (this.#jobs.length + list.length > MOST) throw fail(409, 'full', 'Too many titles are waiting to be saved.');
    const again = new Set(list.map((e) => e.ref));
    for (const j of this.#jobs.filter((x) => again.has(x.ref))) await this.remove(j.id);
    for (const e of list) {
      const { season, show } = this.#up(e);
      const rel = placeOf(e, season, show);
      this.#jobs.push({ id: randomBytes(8).toString('hex'), ref: e.ref, pid, lid: lib.lid, rel, title: e.kind === 'movie' ? named(e, 'Film') : basename(rel, '.mp4'), state: 'queued', n: 0, of: 0, bytes: 0, tries: 0 });
    }
    this.#note();
    this.#kick();
    return { queued: list.length, had: all.length - list.length, library: lib.name };
  }

  // Ends a save, or takes one that is over off the list. A file that was saved stays.
  async remove(id) {
    const j = this.#jobs.find((x) => x.id === id);
    if (j) await this.#drop([j]);
    return !!j;
  }

  clear() { return this.#drop(this.#jobs); }

  async #drop(jobs) {
    const off = new Set(jobs), now = this.#now;
    this.#jobs = this.#jobs.filter((x) => !off.has(x));
    this.#note();
    if (off.has(now?.job)) { now.ac.abort(err('cancelled')); await now.over; }
    for (const j of off) if (j.key && j.state !== 'done') await rm(join(this.#parts, `${j.id}.part`), { force: true }).catch(() => {});
  }

  again(id) {
    const j = this.#jobs.find((x) => x.id === id && (x.state === 'failed' || x.state === 'waiting'));
    if (!j) return false;
    Object.assign(j, { state: 'queued', why: undefined, tries: 0, until: 0 });
    this.#note();
    this.#kick();
    return true;
  }

  // Somebody wants to watch and the friend allows no more streams: watching goes first.
  async yield(ship) {
    const now = this.#now;
    if (!now?.stream || !now.job.ref.startsWith(`${ship}:`)) return false;
    now.ac.abort(err('yield'));
    await now.over;
    return true;
  }

  #kick() {
    if (this.#ended) return;
    clearTimeout(this.#timer);
    this.#loop ??= this.#run().catch((e) => this.#ctx.log('BUG: saving titles ended', e)).finally(() => {
      this.#loop = null;
      const next = Math.min(...this.#jobs.filter((j) => j.state === 'waiting').map((j) => j.until));
      if (this.#ended) return;
      if (this.#jobs.some((j) => j.state === 'queued')) return void this.#kick(); // it came just as the loop ended
      if (next < Infinity) this.#timer = setTimeout(() => this.#kick(), Math.max(100, next - Date.now())).unref();
    });
  }

  async #run() {
    for (;;) {
      const j = !this.#ended && this.#jobs.find((x) => x.state === 'queued' || (x.state === 'waiting' && x.until <= Date.now()));
      if (!j) return;
      const ac = new AbortController(), { promise: over, resolve } = Promise.withResolvers();
      this.#now = { job: j, ac, over, stream: false };
      Object.assign(j, { state: 'active', why: undefined });
      try {
        await this.#save(j, ac.signal);
        Object.assign(j, { state: 'done', n: j.of });
        const old = this.#jobs.filter((x) => x.state === 'done').slice(0, -DONE);
        this.#jobs = this.#jobs.filter((x) => !old.includes(x));
      } catch (e0) {
        const e = ac.signal.aborted ? ac.signal.reason : e0;
        const why = e.name === 'Unavailable' ? 'offline' : e.code === 'ENOSPC' ? 'space' : e.error ?? 'error';
        if (PASSING.has(why)) {
          // the episodes behind it would meet the same, so each waits its own turn
          const ms = Math.min(tune.retryMs * 2 ** Math.min(j.tries++, 10), tune.retryMax);
          Object.assign(j, { state: 'waiting', why, until: Date.now() + ms });
        } else {
          Object.assign(j, { state: 'failed', why });
          if (why === 'error') this.#ctx.log('a title was not saved', e);
        }
      } finally {
        this.#now = null;
        resolve();
      }
      this.#note();
    }
  }

  async #room(need = 0) {
    const s = await statfs(this.#root);
    if (s.bavail * s.bsize < need + tune.spare) throw err('space');
  }

  async #save(j, signal) {
    const { mirror, remote, db, ship, scanner } = this.#ctx;
    if (!ship.up) throw err('offline');
    const lib = () => { if (!db.prepare('SELECT 1 FROM libraries WHERE lid = ?').get(j.lid)) throw err('no-library'); };
    lib();
    const item = mirror.item(j.ref);
    const ask = async () => { const m = await mirror.may(j.pid, j.ref, 'load'); if (!m.ok) throw err(m.reason); return m; };
    const may = await ask();
    if (!item) throw err('missing');
    const root = join(this.#root, j.lid), to = join(root, j.rel), part = join(this.#parts, `${j.id}.part`);
    if (await there(to)) throw err('exists');
    await mkdir(this.#parts, { recursive: true, mode: 0o700 });
    await this.#room();

    const w = wants({ caps: FILE_CAPS, at: j.key ? Math.ceil(j.at) : 0 });
    const o = await remote.open({ ship: item.ship, iid: item.id, pid: j.pid, w, maxHeight: may.height, what: 'load' });
    this.#now.stream = true;
    const subs = [];
    try {
      const h = o.handle, { segs } = o.play;
      const init = await readFile(await h.init(signal));
      // The same film at the same settings has the same parts, so a file that was begun can go on
      const key = createHash('sha256').update(JSON.stringify([segs, o.play.video, o.mode])).update(init).digest('hex');
      const size = (await stat(part).catch(() => null))?.size ?? -1;
      if (j.key === key && size >= j.bytes) await truncate(part, j.bytes);
      else { await writeFile(part, init, { mode: 0o600 }); Object.assign(j, { key, n: 0, at: 0, bytes: init.length }); }
      j.of = segs.length;
      const f = await open(part, 'a');
      try {
        let asked = Date.now();
        while (j.n < segs.length) {
          const b = await readFile(await h.seg(j.n, signal));
          signal.throwIfAborted();
          await this.#room(b.length);
          await f.appendFile(b);
          h.drop(j.n);
          const last = { n: j.n + 1, at: j.at + segs[j.n], bytes: j.bytes + b.length };
          Object.assign(j, last);
          if (Date.now() - this.#noted > tune.noteMs) { await f.datasync(); j.tries = 0; this.#note(); }
          if (Date.now() - asked > tune.mayMs) {
            asked = Date.now();
            if (narrowed(o, may.height, (await ask()).height)) throw err('changed');
          }
        }
        await f.datasync();
      } finally { await f.close(); }
      this.#note();
      const langs = new Set();
      for (const s of o.play.subs.filter((x) => x.kind === 'text').slice(0, 20)) {
        const text = await h.sub(s.n, signal).then((p) => readFile(p)).catch((e) => { if (signal.aborted) throw e; return null; }); // the film is worth having without it
        const l = (/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(s.lang) ? s.lang.toLowerCase() : 'und') + (s.forced ? '.forced' : '');
        if (text && text.length < 2 ** 23 && /^(\ufeff)?WEBVTT\s/.test(text.subarray(0, 12).toString())) subs.push([langs.has(l) ? `.${s.n}.${l}.vtt` : `.${l}.vtt`, text]);
        langs.add(l);
      }
    } finally {
      this.#now.stream = false;
      await o.release()?.catch?.(() => {});
    }

    // A plain file with its index at the front: every player can seek in it, and a part that is broken shows here.
    await this.#room(j.bytes);
    // The bytes are a friend's, so ffmpeg may not guess what they are: a playlist could name other files.
    const whole = `${part}.mp4`;
    try {
      await exec('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'mov', ...input(part), '-map', '0', '-c', 'copy', '-movflags', '+faststart', whole], { signal, maxBuffer: 2 ** 22 });
      const got = await probe(whole);
      if (Math.abs(got.duration - o.play.duration) > Math.max(3000, o.play.duration * 0.01)) throw err('damaged');
      lib();
      const dir = dirname(to), base = basename(to, '.mp4');
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await this.#beside(item, j, root, dir, base);
      for (const [end, text] of subs) await writeFile(join(dir, base + end), text, { mode: 0o600 });
      signal.throwIfAborted();
      if (await there(to)) throw err('exists');
      await rename(whole, to);
    } finally {
      await rm(whole, { force: true });
    }
    await rm(part, { force: true });
    db.prepare('INSERT OR IGNORE INTO paths (lid, path) VALUES (?, ?)').run(j.lid, root);
    scanner.scan(j.lid);
  }

  // The friend's text and pictures. A title that is already ours keeps its own.
  async #beside(item, j, root, dir, base) {
    const put = (p, text) => writeFile(p, text, { flag: 'wx', mode: 0o600 }).catch((e) => { if (e.code !== 'EEXIST') throw e; });
    const pics = async (i, at) => {
      for (const [kind, name] of [['poster', 'poster'], ['backdrop', 'fanart']]) {
        const tag = i.art?.[kind];
        const p = tag && await this.#ctx.remote.art({ ship: i.ship, iid: i.id, pid: j.pid, kind, tag, w: 1080 }).catch(() => null);
        if (p) await copyFile(p, at(name)).catch(() => {});
      }
    };
    if (item.kind === 'movie') {
      if (this.#own(item, j.lid)) return;
      await put(join(dir, `${base}.nfo`), nfoOf(item, 'movie'));
      return pics(item, (n) => join(dir, `${base}-${n}.jpg`));
    }
    const { season, show } = this.#up(item);
    const top = join(root, j.rel.split('/')[0]);
    if (show && !this.#own(show, j.lid) && !(await there(join(top, 'tvshow.nfo')))) {
      await put(join(top, 'tvshow.nfo'), nfoOf(show, 'tvshow'));
      await pics(show, (n) => join(top, `${n}.jpg`));
    }
    if (!this.#own(item, j.lid)) await put(join(dir, `${base}.nfo`), nfoOf({ ...item, rating: item.rating || season?.rating }, 'episodedetails', [...new Set([...(item.labels ?? []), ...(season?.labels ?? [])])]));
  }
}
