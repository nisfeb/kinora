// Artwork files. A tag names one image: a file beside the media, "auto:<video>",
// which is an embedded picture or a frame of the video, or "tmdb:<picture>".
import { execFile } from 'node:child_process';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// A client can only ask for these widths, so the cache has a fixed size per image.
export const WIDTHS = [160, 320, 480, 720, 1080, 1920];
export const TMDB_KEEP = 150 * 86_400_000; // TMDB lets its data be kept for six months, and a copy is not kept longer than this

const TAG = /^[0-9a-f]{12}$/;

// A DVD picture has pixels that are not square, and a JPEG cannot say so.
const FRAME = "scale='min(1920,iw*sar)':'trunc(min(1920,iw*sar)/dar/2)*2',setsar=1";

function pool(n) {
  const q = [];
  let active = 0;
  const next = () => {
    if (active >= n || !q.length) return;
    active++;
    const [f, res, rej] = q.shift();
    f().then(res, rej).finally(() => {
      active--;
      next();
    });
  };
  return (f) => new Promise((res, rej) => (q.push([f, res, rej]), next()));
}

export class Art {
  #db;
  #ffmpeg;
  #derived;
  #scaled;
  #custom;
  #busy = new Map();
  #failed = new Map(); // tag to the time it may be tried again
  #slot = pool(2);
  #again;
  #tmdb;

  constructor({ db, dataDir, ffmpeg = 'ffmpeg', again = 600_000, tmdb }) {
    this.#tmdb = tmdb;
    this.#again = again;
    this.#db = db;
    this.#ffmpeg = ffmpeg;
    this.#derived = join(dataDir, 'art');
    this.#scaled = join(dataDir, 'cache', 'img');
    this.#custom = join(dataDir, 'custom', 'art'); // the owner's pictures, never pruned
  }

  #ff(args, opts = {}) {
    return new Promise((res, rej) =>
      execFile(this.#ffmpeg, ['-nostdin', '-v', 'error', '-y', ...args], { timeout: 60000, maxBuffer: 1 << 16, ...opts },
        (e, out) => (e ? rej(e) : res(out))));
  }

  // Looks at a few frames and takes the first one that is neither dark nor flat.
  async #frame(video, out, ms) {
    const at = ms > 0 ? [0.1, 0.25, 0.4, 0.55, 0.7].map((f) => (f * ms) / 1000) : [1, 5, 15];
    let best = at[0];
    let top = -1;
    for (const t of at) {
      let px;
      try {
        px = await this.#ff(['-ss', String(t), '-i', video, '-frames:v', '1', '-vf', 'scale=32:18', '-pix_fmt', 'gray', '-f', 'rawvideo', '-'], { encoding: 'buffer' });
      } catch {
        continue;
      }
      if (!px.length) continue;
      const mean = px.reduce((a, b) => a + b, 0) / px.length;
      const sd = Math.sqrt(px.reduce((a, b) => a + (b - mean) ** 2, 0) / px.length);
      if (mean >= 30 && sd >= 12) return this.#ff(['-ss', String(t), '-i', video, '-frames:v', '1', '-vf', FRAME, '-q:v', '3', out]);
      if (mean + sd > top) [best, top] = [t, mean + sd];
    }
    return this.#ff(['-ss', String(best), '-i', video, '-frames:v', '1', '-vf', FRAME, '-q:v', '3', out]);
  }

  async #derive(from, tag) {
    const out = join(this.#derived, `${tag}.jpg`);
    if (await stat(out).then((s) => s.isFile(), () => false)) return out;
    await mkdir(this.#derived, { recursive: true });
    const tmp = join(this.#derived, `${tag}.tmp.jpg`);
    const video = from.slice(5);
    try {
      if (from.startsWith('tmdb:')) await writeFile(tmp, await this.#tmdb.image(from));
      // attached pictures are the only video streams that -0:V leaves in
      else await this.#ff(['-i', video, '-map', '0:v', '-map', '-0:V', '-frames:v', '1', '-q:v', '3', tmp]).catch(async () => {
        const row = this.#db.prepare('SELECT info FROM files WHERE path = ?').get(video);
        const ms = Number(JSON.parse(row?.info ?? '{}').duration) || 0;
        await this.#frame(video, tmp, ms);
      });
      await rename(tmp, out);
      return out;
    } finally {
      await rm(tmp, { force: true });
    }
  }

  // Once per output: a second request waits for the first.
  #once(key, f) {
    let p = this.#busy.get(key);
    if (!p) {
      p = this.#slot(f).finally(() => this.#busy.delete(key));
      this.#busy.set(key, p);
    }
    return p;
  }

  // The owner's picture for a tag: a JPEG that was uploaded, or the path of a TMDB picture that was chosen.
  async #mine(tag) {
    const jpg = join(this.#custom, `${tag}.jpg`);
    if (await stat(jpg).then((s) => s.isFile(), () => false)) return { path: jpg };
    try {
      const c = JSON.parse(await readFile(join(this.#custom, `${tag}.tmdb`), 'utf8'));
      if (!(Date.now() - c.at < TMDB_KEEP)) return null; // TMDB's data may not be kept longer: the found picture shows
      return typeof c.path === 'string' && c.path.startsWith('tmdb:') ? { path: c.path } : null;
    } catch {
      return null;
    }
  }

  // Path of the image for a tag, or null.
  async file(tag) {
    if (typeof tag !== 'string' || !TAG.test(tag) || this.#failed.get(tag) > Date.now()) return null;
    const row = this.#db.prepare('SELECT path FROM art WHERE tag = ? LIMIT 1').get(tag) ?? (await this.#mine(tag));
    if (!row) return null;
    if (!/^(?:auto|tmdb):/.test(row.path)) return (await stat(row.path).then((s) => s.isFile(), () => false)) ? row.path : null;
    try {
      return await this.#once(`d${tag}`, () => this.#derive(row.path, tag));
    } catch {
      this.#failed.set(tag, Date.now() + this.#again); // a broken video would otherwise run ffmpeg on every request
      return null;
    }
  }

  // A scaled copy at the next listed width at or above the request.
  async scaled(tag, width) {
    const src = await this.file(tag);
    const w = width > 0 ? WIDTHS.find((x) => x >= width) ?? WIDTHS[WIDTHS.length - 1] : 0;
    if (!src || !w) return src;
    const out = join(this.#scaled, `${tag}-${w}.jpg`);
    if (await stat(out).then((s) => s.isFile(), () => false)) return out;
    try {
      return await this.#once(`s${tag}${w}`, async () => {
        await mkdir(this.#scaled, { recursive: true });
        const tmp = join(this.#scaled, `${tag}-${w}.tmp.jpg`);
        try {
          await this.#ff(['-i', src, '-frames:v', '1', '-vf', `scale='min(${w},iw)':-2`, '-q:v', '4', tmp]);
          await rename(tmp, out);
        } finally {
          await rm(tmp, { force: true });
        }
        return out;
      });
    } catch {
      return null;
    }
  }

  // Removes the copies of a picture, the full one and the scaled ones, as the terms of TMDB ask.
  async forget(tag) {
    if (!TAG.test(tag)) return;
    await rm(join(this.#derived, `${tag}.jpg`), { force: true });
    for (const f of await readdir(this.#scaled).catch(() => [])) if (f.startsWith(`${tag}-`)) await rm(join(this.#scaled, f), { force: true });
  }

  get tmdb() {
    return this.#tmdb;
  }

  // Removes cached images whose tag no longer exists. The scanner's owner may call it after a scan.
  async prune() {
    const live = new Set(this.#db.prepare('SELECT tag FROM art').all().map((r) => r.tag));
    for (const n of await readdir(this.#custom).catch(() => [])) live.add(n.slice(0, 12)); // the owner's pictures keep their copies
    for (const dir of [this.#derived, this.#scaled]) {
      for (const n of await readdir(dir).catch(() => [])) {
        if (!live.has(n.slice(0, 12))) await rm(join(dir, n), { force: true });
      }
    }
  }
}
