// The background work of photo libraries: read the folders, make the thumbnails, and ask the AI for a vector of each
// picture. One file at a time, and only while nothing plays and no media scan runs. Nothing here writes in a photo
// folder. Pictures are made by libvips (vips thumbnail), which turns them upright, into sRGB, and keeps no metadata.
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { mkdir, mkdtemp, open, readdir, realpath, rename, rm, stat, unlink } from 'node:fs/promises';
import { basename, dirname, extname, join, sep } from 'node:path';
import { exec } from './media/probe.js';
import { B, G, HASH, N, guess } from './photo-good.js';

const KINDS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.tif', '.tiff', '.heic', '.heif', '.avif']);
const RAW = new Set(['.dng', '.cr2', '.cr3', '.nef', '.arw', '.orf', '.rw2', '.raf']);
const BESIDE = new Set(['.jpg', '.jpeg', '.heic', '.heif']);
const SKIP = /^(@eaDir|thumbs\.db|\.trash.*|#recycle)$/i;
export const MAX_BYTES = 256 << 20;
export const MAX_PIXELS = 200e6;
const ENV = { PATH: process.env.PATH, VIPS_WARNING: '0', VIPS_CONCURRENCY: '1' };
// libvips refuses the loaders that are not safe for a picture from outside (SVG, PDF, ImageMagick and more). The one for
// camera raw files is among them, and raw files are let through only when they begin as a camera file does.
const SAFE = { ...ENV, VIPS_BLOCK_UNTRUSTED: '1' };

// Errors of a picture that came from the share or the time, and are worth another try. The others are about what is in the file.
const SOFT = /failed:$|timed out|timeout|input\/output|i\/o error|stale|transport|connection|network|temporarily|no such file/i;

export const hash = (...s) => createHash('sha256').update(s.join('\0')).digest('hex');
export const copy = (dir, tag, size) => join(dir, 'photos', tag.slice(0, 2), `${tag}-${size}.jpg`);
const short = (e) => String(e?.message ?? e).split('\n').filter((l) => !/bad seek|openslide/.test(l)).pop()?.replace(/[^\x20-\x7e\u00a0-\uffff]/g, ' ').slice(0, 160) ?? 'failed';
const under = (p, d) => p === d || p.startsWith(d.endsWith(sep) ? d : d + sep);
const day = (y, m, d, h = 0, i = 0, s = 0) => {
  const t = Date.UTC(y, m - 1, d, h, i, s);
  const x = new Date(t);
  return y >= 1900 && y <= 2100 && x.getUTCMonth() === m - 1 && x.getUTCDate() === d && h < 24 && i < 60 && s < 60 ? t : null;
};

// When the picture was taken by its file name: IMG_20240131_142500.jpg, 2024-01-31 14.25.00.jpg. EXIF has no zone, and this has none.
// The Nextcloud app of an iPhone writes a short year: 17-08-02 14-31-13 1854.jpg.
export function nameDate(name) {
  const n = /^(\d\d)-(\d\d)-(\d\d) (\d\d)-(\d\d)-(\d\d)(?!\d)/.exec(name);
  if (n) return day(2000 + +n[1], +n[2], +n[3], +n[4], +n[5], +n[6]);
  const m = /(?<!\d)((?:19|20)\d\d)[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12]\d|3[01])(?!\d)(?:[ T_.-]?(\d\d)[:._-]?(\d\d)[:._-]?(\d\d)(?!\d))?/.exec(name);
  return m ? (day(+m[1], +m[2], +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)) ?? day(+m[1], +m[2], +m[3])) : null;
}
const exifDate = (s) => { const m = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(s); return m ? day(+m[1], +m[2], +m[3], +m[4], +m[5], +m[6]) : null; };

async function isRaw(file) {
  const fh = await open(file, 'r');
  try {
    const b = Buffer.alloc(12);
    await fh.read(b, 0, 12, 0);
    return /^(II|MM|FUJI)/.test(b.toString('latin1', 0, 4)) || b.toString('latin1', 4, 8) === 'ftyp';
  } finally { await fh.close(); }
}

// The size of the picture as stored, or null. Gives only numbers. The path is the last argument, and always absolute.
export async function dims(file, o = {}) {
  const [w, h] = (await exec('vipsheader', ['-f', 'width', '-f', 'height', file], { timeout: 30_000, env: o.raw ? ENV : SAFE, signal: o.signal })).split('\n').map(Number);
  return [w, h];
}

// One copy of the picture: at most `size` on each side, upright, sRGB, no metadata. Made in a folder of its own and
// moved into place, so that a killed process leaves no half picture and no stray file.
export async function render(dir, file, tag, size, { ms = 120_000, signal, nice = false, raw = false } = {}) {
  const out = copy(dir, tag, size);
  await mkdir(dirname(out), { recursive: true, mode: 0o700 });
  await mkdir(join(dir, 'photos/tmp'), { recursive: true, mode: 0o700 });
  const tmp = await mkdtemp(join(dir, 'photos/tmp/'));
  try {
    const args = ['thumbnail', file, `${tmp}/o.jpg[Q=${size > 480 ? 85 : 80},keep=none,optimize_coding]`, String(size), '--height', String(size), '--size', 'down', '--export-profile', 'srgb'];
    await exec(nice ? 'nice' : 'vips', nice ? ['-n', '19', 'vips', ...args] : args, { timeout: ms, signal, env: raw ? ENV : SAFE });
    await rename(`${tmp}/o.jpg`, out);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

export class Work {
  #db; #dir; #vec; #busy; #log; #emit; #o; #ac = new AbortController(); #run = null; #wake = null; #timer = null;
  #want = new Set(); #hard = new Set(); #at = { files: 0, ai: 0 }; #away = new Set(); #dirty = new Map(); #sent = new Map(); #late = null; #told = 0; #vips = { at: 0, ok: false };
  #guide = null; #resting = false; #waiters = []; #walking = false; #viewers = 0; #waiting = []; #making = new Map(); #trimmed = 0;
  scan = { running: false, lib: null, phase: 'files', seen: 0, total: 0, errors: [] };

  // busy() is true while anything plays or a media scan runs. emit(name, data) tells of 'scan' and 'changed' (a lib id).
  constructor({ db, dir, vec, busy = () => false, log = () => {}, emit = () => {}, first = 20_000, poll = 5000, every = 0, gap = 5000, slow = 30_000, cap = 2 * 2 ** 30, ms = 120_000, bytes = MAX_BYTES, pixels = MAX_PIXELS }) {
    this.#db = db; this.#dir = dir; this.#vec = vec; this.#busy = busy; this.#log = log; this.#emit = emit;
    this.#o = { first, poll, every, gap, slow, cap, ms, bytes, pixels };
  }

  start() {
    rmSync(join(this.#dir, 'photos/tmp'), { recursive: true, force: true }); // what a killed process left
    mkdirSync(join(this.#dir, 'photos'), { recursive: true, mode: 0o700 });
    this.#want.add('*'); // the first look, after `first`
    this.#run ??= this.#loop().catch((e) => this.#log('the photo work stopped', e));
    if (this.#o.every) this.#timer = setInterval(() => this.kick(), this.#o.every).unref();
  }
  async stop() {
    this.#ac.abort();
    clearInterval(this.#timer);
    clearTimeout(this.#late);
    this.#wake?.();
    // a share that does not answer must not hold up the end of the gateway
    await Promise.race([this.#run, new Promise((r) => setTimeout(r, 5000).unref())]);
  }
  // look at a library again (all when none is named). `hard` is the owner's: it tries every picture that failed again, and
  // the timer tries again only those that failed from the share or the time.
  kick(lib, hard = false) { this.#want.add(lib ?? '*'); if (hard) this.#hard.add(lib ?? '*'); this.#resting = false; this.#wake?.(); }
  // resolves when all that was asked is done, and nothing is left to make
  settled() { return this.#resting && !this.#want.size ? Promise.resolve() : new Promise((r) => this.#waiters.push(r)); }
  status() { return { ...this.scan, errors: [...this.scan.errors] }; }

  async hasVips() {
    if (Date.now() - this.#vips.at > 30_000) this.#vips = { at: Date.now(), ok: await exec('vips', ['--version'], { timeout: 10_000 }).then(() => true, () => false) };
    return this.#vips.ok;
  }

  #sleep(ms) {
    return new Promise((res) => {
      const done = () => { clearTimeout(t); this.#ac.signal.removeEventListener('abort', done); this.#wake = null; res(); };
      const t = setTimeout(done, ms);
      this.#wake = done;
      this.#ac.signal.addEventListener('abort', done, { once: true });
    });
  }
  async #calm() {
    while (this.#busy() && !this.#ac.signal.aborted) await this.#sleep(this.#o.poll);
    if (this.#ac.signal.aborted) throw new Error('stopped');
  }

  // what is to be done, in the order of the list: folders to read, pictures to make, vectors to ask for
  async #loop() {
    await this.#sleep(this.#o.first); // a start is not the time to read a share
    while (!this.#ac.signal.aborted) {
      try {
        await this.#calm();
        if (this.#want.size) {
          const w = this.#want.values().next().value;
          this.#want.delete(w);
          this.#at = { files: 0, ai: 0 }; // a scan starts the passes again, and a folder that was gone may be back
          this.#away.clear();
          const hard = this.#hard.delete(w);
          for (const l of w === '*' ? this.#db.prepare('SELECT id FROM libs').all().map((r) => r.id) : [w]) await this.#walk(l, hard);
          continue;
        }
        const row = (await this.hasVips()) && this.#next('w IS NULL AND error IS NULL', 'files');
        if (row) { this.#at.files = row.r; this.#note('files', row.lib); await this.#one(row); continue; }
        const ai = this.#vec.state() !== 'off' && this.#next('w IS NOT NULL AND vec IS NULL', 'ai');
        if (ai && this.#vec.state() === 'on') {
          this.#note('ai', ai.lib);
          if (await this.#learn()) { this.#at.ai = ai.r; await this.#embed(ai); } else await this.#sleep(this.#o.poll);
          continue;
        }
        if (this.#want.size) continue; // asked for while the above was awaited
        this.#idle();
        this.#resting = true;
        this.#waiters.splice(0).forEach((r) => r());
        await this.#sleep(ai ? 30_000 : 3_600_000); // a resting AI is looked at again in a while
        this.#resting = false;
      } catch (e) {
        if (this.#ac.signal.aborted) break;
        if (e.message !== 'stopped') this.#log('the photo work failed', e); // 'stopped' is also a library that was removed
        await this.#sleep(this.#o.poll);
      }
    }
    this.scan.running = false;
  }

  // The next picture to do, after the last one of this pass. A picture that cannot be had now stays as it is and is passed,
  // and a scan starts the pass again. A library whose folder is gone waits for the scan.
  #next(where, pass) {
    return this.#db.prepare(`SELECT rowid AS r, id, lib, path, album, name, tag, size, mtime, w, h, cam, best, pick FROM photos WHERE ${where} AND rowid > ? AND lib NOT IN (SELECT value FROM json_each(?)) ORDER BY rowid LIMIT 1`).get(this.#at[pass], JSON.stringify([...this.#away]));
  }
  // a file that cannot be had: is it the file, or the whole folder (a share that is not mounted)?
  async #lost(lib) {
    for (const d of this.#db.prepare('SELECT path FROM roots WHERE lib = ?').all(lib)) if (await stat(d.path).then((s) => s.isDirectory(), () => false)) return;
    this.#away.add(lib);
    this.#log(`the folder of photo library ${lib} is gone, and its work waits for the next scan`);
  }

  // ---- progress

  #note(phase, lib) {
    const s = this.scan;
    s.lib = lib;
    if (!s.running || s.phase !== phase) { Object.assign(s, { running: true, phase, seen: 0, total: 0 }); this.#told = 0; }
    this.#tell();
  }
  #tell(force) {
    const now = Date.now(), s = this.scan;
    if (!force && now - this.#told < 1000) return;
    this.#told = now;
    if (!this.#walking) {
      const todo = this.#db.prepare(`SELECT count(*) AS n FROM photos WHERE ${s.phase === 'ai' ? 'w IS NOT NULL AND vec IS NULL' : 'w IS NULL AND error IS NULL'}`).get().n;
      s.total = s.seen + todo;
    }
    this.#flush();
    this.#emit('scan', this.status());
  }
  // Each change of what viewers see goes in `dirty` with two marks: whether the good set was touched (those who see only the
  // good ones are told only then), and whether it only grew. A library is told at most once in `gap` ms, and in `slow` ms
  // while it only grows (a scan of new pictures), since each event makes every open page drop its cache. What is held back
  // goes out when the time is up.
  #dirt(lib, best, grow) {
    const d = this.#dirty.get(lib);
    this.#dirty.set(lib, { best: best || !!d?.best, grow: grow && (d?.grow ?? true) });
  }
  #flush() {
    const now = Date.now();
    let wait = Infinity;
    for (const [lib, d] of this.#dirty) {
      const due = (this.#sent.get(lib) ?? 0) + (d.grow ? this.#o.slow : this.#o.gap);
      if (due > now) { wait = Math.min(wait, due - now); continue; }
      this.#dirty.delete(lib);
      this.#sent.set(lib, now);
      this.#emit('changed', { lib, best: d.best });
    }
    if (wait < Infinity && !this.#late) this.#late = setTimeout(() => { this.#late = null; this.#flush(); }, wait + 5).unref();
  }
  #idle() {
    if (!this.scan.running) return;
    this.scan.running = false;
    this.scan.lib = null;
    this.#tell(true);
  }

  // ---- reading the folders

  #err(m) { if (this.scan.errors.length < 50) this.scan.errors.push(m); }

  async #walk(id, hard) {
    try { await this.#read(id, hard); } finally { this.#walking = false; } // also when the library is removed in the middle
  }
  async #read(id, hard) {
    const db = this.#db, s = this.scan;
    const lib = db.prepare('SELECT id, name FROM libs WHERE id = ?').get(id);
    if (!lib) return;
    const again = db.prepare('SELECT id, error FROM photos WHERE lib = ? AND error IS NOT NULL').all(id).filter((r) => hard || SOFT.test(r.error));
    if (again.length) db.prepare('UPDATE photos SET error = NULL WHERE id IN (SELECT value FROM json_each(?))').run(JSON.stringify(again.map((r) => r.id)));
    this.#walking = true;
    Object.assign(s, { running: true, lib: id, phase: 'files', seen: 0, total: db.prepare('SELECT count(*) AS n FROM photos WHERE lib = ?').get(id).n, errors: [] });
    const roots = db.prepare('SELECT path FROM roots WHERE lib = ?').all(id).map((r) => r.path);
    const seen = new Set(), failed = [];
    for (const root of roots) {
      const pre = root.endsWith(sep) ? root : root + sep;
      const had = db.prepare('SELECT 1 FROM photos WHERE lib = ? AND substr(path, 1, ?) = ? LIMIT 1').get(id, pre.length, pre) !== undefined;
      const before = seen.size;
      try {
        await this.#dir_(lib, root, seen, failed);
        // a share that is not mounted is an empty folder that was not there a moment ago
        if (seen.size === before && had) throw new Error('the folder is empty now, and had pictures');
      } catch (e) {
        if (e.message === 'stopped' || !db.prepare('SELECT 1 FROM libs WHERE id = ?').get(id)) throw e;
        failed.push(root);
        this.#err(`${lib.name}: ${root}: ${short(e)}`);
      }
    }
    await this.#sweep(id, seen, failed);
    this.#walking = false;
    Object.assign(s, { seen: 0, total: 0 });
    this.#tell(true);
  }

  // Reads one root without following a link out of it. A folder that cannot be read goes in `failed`, and what is below
  // it stays as it was. Gives nothing, and throws only when the root itself cannot be read.
  async #dir_(lib, root, seen, failed) {
    const real = await realpath(root);
    const inside = (p) => under(p, real);
    const data = await realpath(this.#dir).catch(() => this.#dir); // our own copies are not pictures to read
    const visited = new Set([real]);
    const todo = [[root, real, '']];
    const put = this.#db.prepare('INSERT INTO photos (id, lib, path, album, name, size, mtime, tag, pick) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, (SELECT v FROM picks WHERE lib = ?2 AND id = ?1))');
    const got = this.#db.prepare('SELECT id, size, mtime, tag, w, best FROM photos WHERE path = ?');
    const changed = this.#db.prepare('UPDATE photos SET size = ?, mtime = ?, tag = ?, w = NULL, h = NULL, vec = NULL, lewd = NULL, error = NULL WHERE id = ?');
    while (todo.length) {
      await this.#calm();
      const [dir, dreal, rel] = todo.pop();
      if (under(dreal, data)) continue;
      if (!this.#db.prepare('SELECT 1 FROM libs WHERE id = ?').get(lib.id)) throw new Error('stopped');
      let ents;
      try { ents = await readdir(dir, { withFileTypes: true }); } catch (e) {
        if (dir === root) throw e;
        failed.push(dir);
        this.#err(`${lib.name}: ${rel}: ${short(e)}`);
        continue;
      }
      const stems = new Set(ents.filter((e) => BESIDE.has(extname(e.name).toLowerCase())).map((e) => basename(e.name, extname(e.name)).toLowerCase()));
      for (const e of ents) {
        const name = e.name;
        if (name[0] === '.' || SKIP.test(name)) continue;
        if (name.includes('\uFFFD')) { this.#err(`${lib.name}: ${rel ? rel + '/' : ''}${name}: the name is not valid UTF-8, skipped`); continue; }
        const abs = join(dir, name);
        let r = join(dreal, name), isDir = e.isDirectory(), isFile = e.isFile(), st = null;
        try {
          if (e.isSymbolicLink()) {
            r = await realpath(abs);
            st = await stat(abs);
            [isDir, isFile] = [st.isDirectory(), st.isFile()];
            if (!inside(r)) continue; // a link out of the folder is not followed
          }
          if (isDir) {
            if (!visited.has(r)) { visited.add(r); todo.push([abs, r, rel ? `${rel}/${name}` : name]); }
            continue;
          }
          const ext = extname(name).toLowerCase(), stem = basename(name, extname(name));
          if (!isFile || !(KINDS.has(ext) || (RAW.has(ext) && !stems.has(stem.toLowerCase())))) continue;
          st ??= await stat(abs);
          seen.add(abs);
          const size = st.size, mtime = Math.floor(st.mtimeMs);
          const tag = hash(abs, size, mtime).slice(0, 12), row = got.get(abs);
          if (row && row.size === size && row.mtime === mtime) { /* as it was */ } else if (!row) put.run(hash(lib.id, abs).slice(0, 16), lib.id, abs, rel, stem, size, mtime, tag);
          else { changed.run(size, mtime, tag, row.id); this.#forget([row.tag]); if (row.w !== null) this.#dirt(lib.id, row.best === 1, false); }
          this.scan.seen++;
          this.scan.total = Math.max(this.scan.total, this.scan.seen);
          this.#tell();
        } catch (err) {
          if (err.code === 'ENOENT' || err.code === 'ELOOP' || err.code === 'ENOTDIR') continue; // gone, or a broken link
          if (/FOREIGN KEY/.test(err.message)) throw new Error('stopped'); // the library was removed
          failed.push(abs);
          this.#err(`${lib.name}: ${rel ? rel + '/' : ''}${name}: ${short(err)}`);
        }
      }
    }
  }

  // Forgets the rows of files that are gone. Not those under a root or a folder that failed, and not while the folder
  // was not read in all. In slices, so that others are served in between.
  async #sweep(id, seen, failed) {
    const db = this.#db;
    let at = 0;
    for (;;) {
      const rows = db.prepare('SELECT rowid AS r, id, path, tag, w, best FROM photos WHERE lib = ? AND rowid > ? ORDER BY rowid LIMIT 2000').all(id, at);
      if (!rows.length) return;
      at = rows.at(-1).r;
      const gone = rows.filter((r) => !seen.has(r.path) && !failed.some((d) => under(r.path, d)));
      if (gone.length) {
        db.prepare('DELETE FROM photos WHERE id IN (SELECT value FROM json_each(?))').run(JSON.stringify(gone.map((r) => r.id)));
        await this.#forget(gone.map((r) => r.tag));
        if (gone.some((r) => r.w !== null)) this.#dirt(id, gone.some((r) => r.w !== null && r.best === 1), false);
      }
      await new Promise(setImmediate);
    }
  }

  // the copies of pictures that are gone
  async #forget(tags) {
    for (const t of tags) for (const n of [480, 1920]) await unlink(copy(this.#dir, t, n)).catch(() => {});
  }
  forget(tags) { return this.#forget(tags); }

  // ---- making pictures

  // The real path of a picture, asked just before it is read: a link may have been swapped after the scan. It must lie
  // under a folder of the library, or the picture is not here. What is read is this path, and not the link.
  async #real(row) {
    const r = await realpath(row.path).catch(() => null);
    if (r === null) throw Object.assign(new Error('the file is gone'), { status: 404, error: 'missing' });
    if (!this.#db.prepare('SELECT path FROM roots WHERE lib = ?').all(row.lib).some((d) => under(r, d.path))) throw Object.assign(new Error('the file is not in a folder of the library'), { status: 404, error: 'missing' });
    return r;
  }

  async #one(row) {
    const db = this.#db, sig = this.#ac.signal;
    const fail = (msg) => db.prepare('UPDATE photos SET error = ? WHERE id = ? AND tag = ?').run(msg, row.id, row.tag);
    try {
      const file = await this.#real(row);
      const ext = extname(row.path).toLowerCase(), raw = RAW.has(ext);
      if (file.endsWith(']')) return fail('the name ends in a bracket, which libvips would read as options'); // cannot be with a listed extension
      if (row.size > this.#o.bytes) return fail('the file is too large');
      if (raw && !(await isRaw(file))) return fail('not a camera file');
      const [w, h] = await dims(file, { raw, signal: sig });
      if (!(w > 0 && h > 0) || w * h > this.#o.pixels) return fail('the picture is too large');
      await render(this.#dir, file, row.tag, 480, { signal: sig, nice: true, raw, ms: this.#o.ms });
      const [tw, th] = await dims(copy(this.#dir, row.tag, 480), { signal: sig });
      // the copy is upright, and the stored size may not be (a JPEG with an orientation): the long side is where the copy's is
      const turn = w !== h && (tw >= th) !== (w >= h);
      const exif = await exec('vipsheader', ['-f', 'exif-ifd2-DateTimeOriginal', file], { timeout: 30_000, env: raw ? ENV : SAFE, signal: sig }).then(exifDate, () => null);
      const taken = exif ?? nameDate(row.name) ?? Math.min(Math.max(row.mtime, 0), Date.UTC(2100, 0, 1));
      // a camera leaves an exposure time in the EXIF. Only the guess without the AI looks at it.
      const ai = this.#vec.present();
      const cam = ai ? 0 : await exec('vipsheader', ['-f', 'exif-ifd2-ExposureTime', file], { timeout: 30_000, env: raw ? ENV : SAFE, signal: sig }).then(() => 1, () => 0);
      const p = { ...row, w: turn ? h : w, h: turn ? w : h, cam, vec: null };
      const g = guess(p, null, ai), best = row.pick ?? g;
      const n = db.prepare('UPDATE photos SET w = ?, h = ?, taken = ?, cam = ?, best = COALESCE(pick, ?), error = NULL WHERE id = ? AND tag = ?').run(p.w, p.h, taken, cam, g, row.id, row.tag);
      if (!n.changes) await this.#forget([row.tag]); // removed or changed while it was made
      this.scan.seen++;
      this.#dirt(row.lib, best === 1, true);
    } catch (e) {
      if (sig.aborted) return;
      // a file that cannot be had now (a share that went away) is tried again at the next look, and is not marked
      if (await stat(row.path).then((s) => !s.isFile(), () => true)) { await this.#lost(row.lib); return; }
      fail(short(e));
      this.#log(`a picture could not be made: ${short(e)}`);
    }
    this.#tell();
  }

  async #embed(row) {
    const db = this.#db;
    try {
      const file = copy(this.#dir, row.tag, 480);
      if (!(await stat(file).catch(() => null))) await render(this.#dir, await this.#real(row), row.tag, 480, { signal: this.#ac.signal, nice: true, raw: RAW.has(extname(row.path).toLowerCase()) });
      const { vec, lewd } = await this.#vec.ask({ image: file });
      const g = guess({ ...row, vec, lewd }, this.#guide, true), best = row.pick ?? g;
      db.prepare('UPDATE photos SET vec = ?, lewd = ?, best = COALESCE(pick, ?) WHERE id = ? AND tag = ?').run(vec, lewd, g, row.id, row.tag);
      if (best !== row.best) this.#dirt(row.lib, true, best === 1); // the words find it now: the page is the same
      this.scan.seen++;
    } catch (e) {
      if (this.#ac.signal.aborted) return;
      // the AI could not read this picture: an empty vector says so, and it is not asked again. Anything else is the AI
      // or the disk, and waits for the AI's rest to end.
      if (e.picture) {
        // what was guessed without the AI (a camera name) is not good enough now: a picture that the AI cannot read is not best
        db.prepare("UPDATE photos SET vec = x'', best = COALESCE(pick, 0) WHERE id = ? AND tag = ?").run(row.id, row.tag);
        if (row.best === 1 && row.pick === null) this.#dirt(row.lib, true, false);
      }
      else { await this.#lost(row.lib); await this.#sleep(this.#o.poll); }
    }
    this.#tell();
  }

  // ---- good pictures

  // The vectors of the three lists of descriptions, kept in the database under the hash of the lists.
  // Null while the AI has not made them.
  guide() {
    if (this.#guide) return this.#guide;
    const rows = this.#db.prepare('SELECT kind, vec FROM guide WHERE hash = ? ORDER BY kind, n').all(HASH);
    if (rows.length !== G.length + B.length + N.length) return null;
    const of = (k) => rows.filter((r) => r.kind === k).map((r) => new Int8Array(r.vec.buffer, r.vec.byteOffset, r.vec.length));
    return (this.#guide = { g: of('g'), b: of('b'), n: of('n') });
  }
  // the guess of a row, as it is now, for the owner's "back to the guess"
  guess(row) { return guess(row, this.guide(), this.#vec.present()); }

  // Makes the guide when it is not there, and works every guess out again when the lists are not those of the last
  // guesses. The stored vectors are used, not the pictures. False when the AI did not answer.
  async #learn() {
    const db = this.#db;
    if (!this.guide()) {
      try {
        const rows = [];
        for (const [kind, l] of [['g', G], ['b', B], ['n', N]]) for (const [n, t] of l.entries()) rows.push([kind, n, await this.#vec.ask({ text: t })]);
        db.exec('BEGIN');
        db.prepare('DELETE FROM guide').run();
        for (const [kind, n, v] of rows) db.prepare('INSERT INTO guide (hash, kind, n, vec) VALUES (?, ?, ?, ?)').run(HASH, kind, n, v);
        db.exec('COMMIT');
      } catch (e) {
        try { db.exec('ROLLBACK'); } catch { /* no transaction */ }
        if (!this.#ac.signal.aborted) this.#log('the guide of good photos could not be made', e);
        return false;
      }
    }
    if (db.prepare("SELECT 1 FROM meta WHERE key = 'best' AND value = ?").get(HASH)) return true;
    const sel = db.prepare('SELECT rowid AS r, id, lib, album, name, path, w, h, cam, best, pick, vec, lewd FROM photos WHERE w IS NOT NULL AND rowid > ? ORDER BY rowid LIMIT 500');
    const set = db.prepare('UPDATE photos SET best = COALESCE(pick, ?) WHERE id = ?');
    const moved = new Set();
    for (let at = 0;;) {
      const rows = sel.all(at);
      if (!rows.length) break;
      at = rows.at(-1).r;
      for (const p of rows) {
        const g = guess(p, this.#guide, true);
        set.run(g, p.id);
        if ((p.pick ?? g) !== p.best) moved.add(p.lib);
      }
      await new Promise(setImmediate);
      if (this.#ac.signal.aborted) return false;
    }
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('best', ?)").run(HASH);
    for (const l of moved) this.#dirt(l, true, false);
    return true;
  }

  // ---- pictures for viewers

  async #slot() {
    if (this.#viewers < 2) { this.#viewers++; return; }
    await new Promise((r) => this.#waiting.push(r));
  }
  #leave() { const w = this.#waiting.shift(); if (w) w(); else this.#viewers--; }

  // The path of a copy of a picture, made now when it is not there. Two viewers at a time.
  async image(row, size) {
    const file = copy(this.#dir, row.tag, size);
    if (await stat(file).then((s) => s.size > 0, () => false)) return file;
    const key = `${row.tag}-${size}`;
    if (!this.#making.has(key)) {
      this.#making.set(key, (async () => {
        const real = await this.#real(row); // a 404 before any process is started
        await this.#slot();
        try {
          await render(this.#dir, real, row.tag, size, { ms: 60_000, raw: RAW.has(extname(row.path).toLowerCase()) && (await isRaw(real)) });
        } finally { this.#leave(); }
        if (size > 480) this.#trim();
      })().finally(() => this.#making.delete(key)));
    }
    await this.#making.get(key);
    return file;
  }

  // the big copies are kept up to `cap` in all, and the oldest go
  async #trim() {
    if (Date.now() - this.#trimmed < 60_000) return;
    this.#trimmed = Date.now();
    try {
      const all = [];
      for (const d of await readdir(join(this.#dir, 'photos'), { withFileTypes: true })) {
        if (!d.isDirectory() || d.name === 'tmp') continue;
        for (const f of await readdir(join(this.#dir, 'photos', d.name))) {
          if (!f.endsWith('-1920.jpg')) continue;
          const p = join(this.#dir, 'photos', d.name, f);
          const s = await stat(p).catch(() => null);
          if (s) all.push({ p, at: s.mtimeMs, n: s.size });
        }
      }
      let sum = all.reduce((a, f) => a + f.n, 0);
      for (const f of all.sort((a, b) => a.at - b.at)) {
        if (sum <= this.#o.cap) break;
        await unlink(f.p).then(() => { sum -= f.n; }, () => {});
      }
    } catch (e) { this.#log('the big pictures were not trimmed', e); }
  }
}
