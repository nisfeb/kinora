// The owner's own pictures: <data>/custom/art/<tag>.jpg, where the tag is the first 12 hex digits of the
// SHA-256 of the file, and <tag>.tmdb, a small file that names a TMDB picture. Nothing here ever
// writes into a media folder. An upload is hostile until it has been re-encoded.
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { TMDB_KEEP } from './art.js';

export const KINDS = ['poster', 'backdrop', 'thumb'];
export const MAX_BYTES = 20 * 1024 * 1024;
const SIDE = 12_000;
const PIXELS = 50_000_000;
// a poster is at most 2000 x 3000, a backdrop 3840 x 2160, and so is a thumb
const BOX = { poster: [2000, 3000], backdrop: [3840, 2160], thumb: [3840, 2160] };
const GRACE = 10 * 60_000; // a file this young may belong to a poke that has not come back yet
const TMP_OLD = 3_600_000;
const TRASH_KEEP = 30 * 86_400_000; // a picture that no edit names stays this long in custom/trash before it goes
const AT_ONCE = 4; // bodies being received at one time
const TMDB_REFRESH = 90 * 86_400_000;
// A picture with clear parts is laid on a plain dark slate. Left alone, the clear parts show whatever colour
// the file keeps under them, often black, and a dark logo then cannot be seen. A picture without them is not changed.
const FLAT = 'split[a][b];[a]drawbox=x=0:y=0:w=iw:h=ih:color=0x2a2f3dff:t=fill[c];[c][b]overlay=format=auto';
const SIZE = { poster: 'w780', backdrop: 'w1280', thumb: 'w300' };

const err = (status, error, message) => Object.assign(new Error(message), { status, error });
export const TAG = /^[a-z0-9]{1,64}$/;

// The picture's type from its first bytes, and its size from its header, without decoding anything.
// Returns {type, w, h} or null. The name and the Content-Type of the request are never looked at.
export function sniff(b) {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a && b.toString('latin1', 12, 16) === 'IHDR') {
    return { type: 'png', w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  }
  if (b.length > 32 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    const c = b.toString('latin1', 12, 16);
    if (c === 'VP8 ' && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) return { type: 'webp', w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
    if (c === 'VP8L' && b[20] === 0x2f) { const v = b.readUInt32LE(21); return { type: 'webp', w: (v & 0x3fff) + 1, h: ((v >>> 14) & 0x3fff) + 1 }; }
    if (c === 'VP8X') return { type: 'webp', w: b.readUIntLE(24, 3) + 1, h: b.readUIntLE(27, 3) + 1 };
    return null;
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { type: 'jpeg', h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      if (m === 0xd9 || m === 0xda) return null; // the data began and there was no frame header
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  return null;
}

const DEMUX = { jpeg: 'jpeg_pipe', png: 'png_pipe', webp: 'webp_pipe' };

export class Custom {
  #root;
  #dir;
  #tmp;
  #trash;
  #ffmpeg;
  #scry;
  #grace;
  #now;
  #chain = Promise.resolve();
  swept = false; // true once a sweep has seen a complete catalog since the start
  #open = 0; // uploads that are being received or made
  #gate = Promise.resolve(); // pictures are made one at a time
  #after;

  // scry(path) asks the agent. after() is called when files went, so that their copies can go too.
  constructor({ dataDir, scry, ffmpeg = 'ffmpeg', grace = GRACE, now = Date.now, after = async () => {} }) {
    this.#root = join(dataDir, 'custom');
    this.#dir = join(this.#root, 'art');
    this.#tmp = join(this.#root, 'tmp');
    this.#trash = join(this.#root, 'trash');
    this.#ffmpeg = ffmpeg;
    this.#scry = scry;
    this.#grace = grace;
    this.#now = now;
    this.#after = after;
  }

  // One at a time: a sweep never works from a list that is older than a save that it could undo.
  #lock(f) {
    const run = this.#chain.then(f, f);
    this.#chain = run.catch(() => {});
    return run;
  }

  async #ready() {
    await mkdir(this.#dir, { recursive: true, mode: 0o700 });
    await mkdir(this.#tmp, { recursive: true, mode: 0o700 });
    await mkdir(this.#trash, { recursive: true, mode: 0o700 });
  }

  #ff(args) {
    return new Promise((res, rej) =>
      execFile(this.#ffmpeg, ['-nostdin', '-v', 'error', '-y', ...args], { timeout: 60_000, maxBuffer: 1 << 16 }, (e) => (e ? rej(e) : res())));
  }

  // Reads the request body into a new file. The size is counted while it arrives, so a body that is
  // too long is cut off at the limit and never held whole.
  async #receive(req, to) {
    if (Number(req.headers?.['content-length']) > MAX_BYTES) throw Object.assign(err(413, 'too-big', 'A picture can be 20 MB at most.'), { close: true });
    const fh = await open(to, 'wx', 0o600);
    let n = 0;
    try {
      for await (const c of req) {
        n += c.length;
        if (n > MAX_BYTES) throw Object.assign(err(413, 'too-big', 'A picture can be 20 MB at most.'), { close: true });
        await fh.write(c);
      }
    } finally {
      await fh.close();
    }
    return n;
  }

  // Makes the picture from the bytes of a request, then calls commit(tag), which sets it for the
  // item. If anything fails, the old picture stays and no file is left. Gives the tag.
  async put(req, kind, commit) {
    if (!KINDS.includes(kind)) throw err(400, 'bad-request', 'That is not a kind of picture.');
    if (this.#open >= AT_ONCE) throw err(429, 'busy', 'Other pictures are being sent. Try again in a moment.');
    this.#open++;
    const id = randomBytes(12).toString('hex');
    const raw = join(this.#tmp, `${id}.in`);
    const out = join(this.#tmp, `${id}.jpg`);
    try {
      await this.#ready();
      if (!(await this.#receive(req, raw))) throw err(400, 'bad-picture', 'The picture is empty.');
      // a slow body holds nobody up: only the making of the picture waits for its turn
      const turn = this.#gate;
      let done;
      this.#gate = new Promise((r) => { done = r; });
      await turn;
      try {
        return await this.#make(raw, out, kind, commit);
      } finally {
        done();
      }
    } finally {
      this.#open--;
      await rm(raw, { force: true });
      await rm(out, { force: true });
    }
  }

  async #make(raw, out, kind, commit) {
    const head = sniff(await readFile(raw));
    if (!head) throw err(400, 'bad-picture', 'That is not a JPEG, PNG or WebP picture.');
    if (!(head.w > 0 && head.h > 0 && head.w <= SIDE && head.h <= SIDE && head.w * head.h <= PIXELS)) {
      throw err(400, 'bad-picture', 'That picture is too large. It can be 12000 pixels on a side and 50 million in all.');
    }
    const [w, h] = BOX[kind];
    try {
      // The header can lie about the size, so the decoder is limited too, and does not decode a frame of more than PIXELS.
      await this.#ff(['-protocol_whitelist', 'file', '-f', DEMUX[head.type], '-max_pixels', String(PIXELS), '-i', raw, '-frames:v', '1', '-an', '-sn', '-dn', '-map_metadata', '-1',
        '-vf', `scale='min(${w},iw)':'min(${h},ih)':force_original_aspect_ratio=decrease,${FLAT}`, '-pix_fmt', 'yuvj420p', '-c:v', 'mjpeg', '-q:v', '3',
        '-fflags', '+bitexact', '-flags:v', '+bitexact', '-f', 'image2', '-update', '1', out]);
    } catch {
      throw err(400, 'bad-picture', 'That picture cannot be read.');
    }
    const jpg = await readFile(out);
    if (!sniff(jpg)) throw err(400, 'bad-picture', 'That picture cannot be read.');
    const tag = createHash('sha256').update(jpg).digest('hex').slice(0, 12);
    return this.#lock(async () => {
      const file = join(this.#dir, `${tag}.jpg`);
      if (!(await stat(file).then(() => true, () => false))) await rename(out, file);
      // If the answer to the poke is lost, the ship may have the tag. So the file stays, and a sweep decides later.
      await commit(tag);
      return tag;
    });
  }

  // Saves the choice of a TMDB picture. `path` is what Art understands, 'tmdb:w780/abc.jpg'.
  // `from` is {kind, id}, the TMDB title that the picture belongs to, so that it can be asked for again.
  async putTmdb(path, tag, commit, from = {}) {
    await this.#ready();
    return this.#lock(async () => {
      const file = join(this.#dir, `${tag}.tmdb`);
      const had = await stat(file).then(() => true, () => false);
      if (!had) await writeFile(file, JSON.stringify({ path, at: this.#now(), kind: from.kind, id: from.id }), { mode: 0o600 });
      await commit(tag); // the file stays when this throws: see #make
      return tag;
    });
  }

  // {edits: {iid: {art: {kind: tag}}}, items} from the agent, or null when it cannot be asked.
  async #catalog() {
    try {
      const c = await this.#scry('/catalog');
      return c && typeof c.edits === 'object' && c.edits && Array.isArray(c.items) ? c : null;
    } catch {
      return null;
    }
  }

  async #names() {
    return (await readdir(this.#dir).catch(() => [])).filter((n) => /^[a-z0-9]{1,64}\.(?:jpg|tmdb)$/.test(n));
  }

  // A picture that no edit names goes to custom/trash, and from there away after 30 days. A picture that an edit names again
  // comes back. It does nothing when the agent cannot be asked, and nothing when it has no items at all
  // (an empty answer is more likely a fault than a library with nothing in it). Gives how many went to the trash.
  sweep() {
    return this.#lock(async () => {
      const c = await this.#catalog();
      if (!c || !c.items.length) return 0;
      this.swept = true;
      await this.#ready();
      const used = new Set(Object.values(c.edits).flatMap((e) => Object.values(e?.art ?? {})));
      const base = (f) => f.slice(0, f.lastIndexOf('.'));
      const list = async (d) => (await readdir(d).catch(() => [])).filter((n) => /^[a-z0-9]{1,64}\.(?:jpg|tmdb)$/.test(n));
      let n = 0;
      for (const f of await list(this.#trash)) {
        const p = join(this.#trash, f);
        if (used.has(base(f))) await rename(p, join(this.#dir, f)).catch(() => {});
        else if (this.#now() - ((await stat(p).catch(() => null))?.mtimeMs ?? this.#now()) > TRASH_KEEP) await rm(p, { force: true });
      }
      for (const f of await this.#names()) {
        const p = join(this.#dir, f);
        const st = await stat(p).catch(() => null);
        if (!st || used.has(base(f)) || this.#now() - st.mtimeMs < this.#grace) continue;
        await rename(p, join(this.#trash, f));
        await utimes(join(this.#trash, f), new Date(this.#now()), new Date(this.#now())); // the thirty days count from now
        n++;
      }
      for (const f of await readdir(this.#tmp).catch(() => [])) {
        const p = join(this.#tmp, f);
        if (this.#now() - ((await stat(p).catch(() => null))?.mtimeMs ?? this.#now()) > TMP_OLD && !this.#open) await rm(p, { force: true });
      }
      if (n) await this.#after();
      return n;
    });
  }

  // The custom pictures that an edit names and that are not on disk: [{iid, kind, tag}].
  async missing() {
    const c = await this.#catalog();
    if (!c) return [];
    const have = new Set((await this.#names()).map((f) => f.slice(0, f.lastIndexOf('.'))));
    const title = new Map(c.items.map((i) => [i.id, i.title]));
    return Object.entries(c.edits).flatMap(([iid, e]) => Object.entries(e?.art ?? {}).filter(([, tag]) => !have.has(tag)).map(([kind, tag]) => ({ iid, kind, tag, title: title.get(iid) ?? null })));
  }

  // The choices that TMDB said are gone: [{iid, kind, title, at}], newest last, 50 at most. The owner is shown them.
  async ended() {
    try {
      const l = JSON.parse(await readFile(join(this.#root, 'ended.json'), 'utf8'));
      return Array.isArray(l) ? l.filter((e) => e && typeof e.iid === 'string' && typeof e.kind === 'string') : [];
    } catch {
      return [];
    }
  }

  // Notes that a choice ended (add), or that the owner has set another picture for it (just iid and kind).
  async note(iid, kind, add) {
    const old = await this.ended();
    const l = old.filter((e) => !(e.iid === iid && e.kind === kind));
    if (add) l.push({ iid, kind, title: add.title ?? null, at: this.#now() });
    if (add || l.length !== old.length) {
      await mkdir(this.#root, { recursive: true });
      await writeFile(join(this.#root, 'ended.json'), JSON.stringify(l.slice(-50)), { mode: 0o600 });
    }
  }

  // TMDB lets its data be kept for six months. A chosen picture is asked for again every three months.
  // The choice itself is the owner's and is never dropped for lack of an answer: only the bytes go (`forget`),
  // and the found picture shows until TMDB answers again. A choice ends only when TMDB answers and the
  // picture is not there. `images(item, kind, pick)` gives the list that TMDB has for the picture's title,
  // or null when it cannot say. `bytes(path)` throws 'no such picture' when TMDB says the file is gone.
  // Gives [{iid, kind, from, tag, title}] to set (`from` is the tag the edit had when this looked): a new tag, or null when the picture is gone.
  async refresh(images, tmdbArt, bytes, forget) {
    const c = await this.#catalog();
    if (!c) return [];
    const items = new Map(c.items.map((i) => [i.id, i]));
    const out = [];
    for (const [iid, e] of Object.entries(c.edits)) {
      for (const [kind, tag] of Object.entries(e?.art ?? {})) {
        let pick;
        try { pick = JSON.parse(await readFile(join(this.#dir, `${tag}.tmdb`), 'utf8')); } catch { continue; }
        const age = this.#now() - pick.at;
        if (age < TMDB_REFRESH) continue;
        const item = items.get(iid);
        const have = await images(item, kind, pick).catch(() => null);
        const path = String(pick.path).replace(/^tmdb:w\d+/, '');
        let there = Boolean(have?.some((p) => p.path === path));
        let answered = Array.isArray(have);
        if (answered && !there) {
          // the list has only the best of them, so ask for the file itself
          try { await bytes(`tmdb:w185${path}`); there = true; } catch (x) { if (x?.message !== 'no such picture') answered = false; }
        }
        if (there) {
          const art = tmdbArt(path, SIZE[kind] ?? 'w780', this.#now());
          await this.putTmdb(art.path, art.tag, async () => {}, { kind: pick.kind, id: pick.id });
          out.push({ iid, kind, from: tag, tag: art.tag, title: item?.title ?? null });
        } else if (answered) out.push({ iid, kind, from: tag, tag: null, title: item?.title ?? null });
        else if (age >= TMDB_KEEP) await forget(tag); // the bytes may not be kept longer, the choice stays
      }
    }
    return out;
  }
}
