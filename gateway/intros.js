// Finds the title sequence of the episodes of a season by comparing their sound: the theme is the same stretch of
// sound in each. Three parts: a fingerprint of the first minutes of a file (fingerprint), the longest stretch that two
// fingerprints share (match), and what a season agrees on (decide). Then the background job (Intros) that does this for
// the library, one season and one ffmpeg at a time.
//
// The fingerprint is the kind of Haitsma and Kalker: a 32-bit hash for each step of 0.25 s, each bit telling whether the
// difference of the energy of two neighbour bands grew or fell since the step before. It does not depend on the volume,
// and little on the codec. ffmpeg only decodes (the installed one has no chromaprint).
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { exec } from './media/probe.js';

export const HOP = 250; // ms between two hashes
const RATE = 8000, N = 4096, STEP = (RATE * HOP) / 1000;
const BANDS = 33, LOW = 300, HIGH = 3400;
const MIN_INTRO = 15_000, MAX_INTRO = 120_000; // ms
const WINDOW = 600; // s of each file that is read: the first ten minutes, or a quarter of a shorter file
const KEEP = 0.25; // of the length that is read, if that is shorter than WINDOW

// ---- the fingerprint ----

const SIZE = N / 2;
const hann = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)));
const cos = Float64Array.from({ length: SIZE }, (_, i) => Math.cos((2 * Math.PI * i) / N));
const sin = Float64Array.from({ length: SIZE }, (_, i) => -Math.sin((2 * Math.PI * i) / N));
const rev = Uint16Array.from({ length: N }, (_, i) => { let r = 0; for (let b = 1, c = N >> 1; b < N; b <<= 1, c >>= 1) if (i & b) r |= c; return r; });
// the first bin of each band, spaced like the ear hears
const EDGE = Array.from({ length: BANDS + 1 }, (_, b) => Math.round((LOW * (HIGH / LOW) ** (b / BANDS) * N) / RATE));
const ONES = Uint8Array.from({ length: 65536 }, (_, i) => { let c = 0; for (let x = i; x; x >>= 1) c += x & 1; return c; });
const ones = (x) => ONES[x & 0xffff] + ONES[x >>> 16];

function fft(re, im) {
  for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= N; len <<= 1) {
    const half = len >> 1, k = N / len;
    for (let i = 0; i < N; i += len) {
      for (let j = 0, t = 0; j < half; j++, t += k) {
        const a = i + j, b = a + half;
        const xr = re[b] * cos[t] - im[b] * sin[t], xi = re[b] * sin[t] + im[b] * cos[t];
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
    }
  }
}

// pcm: Int16Array, mono, 8 kHz. Gives a Uint32Array with a hash for each step. A hash of 0 says that nothing could be
// heard there (silence, or a steady tone, which has no change to tell).
export async function hashes(pcm) {
  const frames = pcm.length < N ? 0 : Math.floor((pcm.length - N) / STEP) + 1;
  const out = new Uint32Array(frames);
  const re = new Float64Array(N), im = new Float64Array(N);
  let was = new Float64Array(BANDS), now = new Float64Array(BANDS);
  for (let f = 0; f < frames; f++) {
    if (f % 64 === 63) await new Promise(setImmediate); // the gateway serves viewers too: no long run
    for (let i = 0; i < N; i++) { re[i] = (pcm[f * STEP + i] / 32768) * hann[i]; im[i] = 0; }
    fft(re, im);
    for (let b = 0; b < BANDS; b++) {
      let e = 0;
      for (let k = EDGE[b]; k < EDGE[b + 1]; k++) e += re[k] * re[k] + im[k] * im[k];
      now[b] = e;
    }
    if (f) {
      let h = 0;
      for (let b = 0; b < 32; b++) {
        const d = now[b] - now[b + 1] - was[b] + was[b + 1];
        // a change that is small beside the energy is noise, and so is any at the level of the rounding of 16 bits
        if (d > 1e-3 * (now[b] + now[b + 1] + was[b] + was[b + 1]) + 1e-5) h |= 1 << b;
      }
      out[f] = h >>> 0;
    }
    [was, now] = [now, was];
  }
  return out;
}

// The first minutes of a file. ffmpeg runs at the lowest priority and only decodes the first sound. `signal` stops it.
export async function fingerprint(path, { duration = 0, signal } = {}) {
  if (!duration) duration = Number((await exec('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', '-protocol_whitelist', 'file', '-i', 'file:' + path], { signal })).trim()) * 1000 || 0;
  const secs = Math.ceil(duration ? Math.min(WINDOW, (duration / 1000) * KEEP) : WINDOW);
  const pcm = await new Promise((res, rej) => {
    const p = spawn('nice', ['-n', '19', 'ffmpeg', '-nostdin', '-v', 'error', '-threads', '1', '-protocol_whitelist', 'file', '-i', 'file:' + path,
      '-t', String(secs), '-map', '0:a:0', '-vn', '-sn', '-dn', '-ac', '1', '-ar', String(RATE), '-f', 's16le', 'pipe:1'],
    { stdio: ['ignore', 'pipe', 'pipe'], signal, timeout: 300_000, killSignal: 'SIGKILL' });
    const out = [], err = [];
    let n = 0;
    p.stdout.on('data', (c) => { n += c.length; if (n > RATE * 2 * (secs + 5)) p.kill('SIGKILL'); else out.push(c); });
    p.stderr.on('data', (c) => err.length < 10 && err.push(c));
    p.on('error', rej);
    p.on('close', (code) => (code === 0 ? res(Buffer.concat(out)) : rej(new Error(`ffmpeg failed: ${Buffer.concat(err).toString().trim().slice(-200)}`))));
  });
  return hashes(new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length >> 1));
}

// ---- two fingerprints ----

const BUCKET = 6; // a hash half that occurs more often than this tells nothing
const DIFF = 10;  // bits of 32 that may differ on average: two unrelated sounds differ in 16

// the places of each half of each hash: an index for the offsets at which two fingerprints may agree
function indexOf(fp) {
  const idx = new Map();
  for (let i = 0; i < fp.length; i++) {
    if (!fp[i]) continue;
    for (const k of [fp[i] & 0xffff, 0x10000 + (fp[i] >>> 16)]) { const l = idx.get(k); if (l) l.push(i); else idx.set(k, [i]); }
  }
  return idx;
}

// The longest stretch that a and b share, as {a0, a1, b0, b1} in steps (end excluded), or null. `ia` is indexOf(a).
export function match(a, b, ia = indexOf(a)) {
  const votes = new Map();
  for (let j = 0; j < b.length; j++) {
    if (!b[j]) continue;
    for (const k of [b[j] & 0xffff, 0x10000 + (b[j] >>> 16)]) {
      const l = ia.get(k);
      if (l && l.length <= BUCKET) for (const i of l) votes.set(i - j, (votes.get(i - j) ?? 0) + 1);
    }
  }
  const need = (MIN_INTRO / HOP) / 6;
  let best = null;
  for (const [off] of [...votes].filter(([, v]) => v >= need).sort((x, y) => y[1] - x[1]).slice(0, 4)) {
    // the best stretch of agreement: the run of steps with the greatest sum of (DIFF - differing bits)
    let sum = 0, from = Math.max(0, off), top = 0, s = null;
    const end = Math.min(a.length, b.length + off);
    for (let i = Math.max(0, off); i < end; i++) {
      const x = a[i], y = b[i - off];
      sum += x && y ? DIFF - ones(x ^ y) : -4;
      if (sum <= 0) { sum = 0; from = i + 1; } else if (sum > top) { top = sum; s = { a0: from, a1: i + 1 }; }
    }
    if (!s || !real(a, s.a0, s.a1) || (best && top <= best.top)) continue;
    best = { ...s, b0: s.a0 - off, b1: s.a1 - off, top };
  }
  return best;
}

// Whether a stretch can be a title sequence: the right length, with something to hear that changes.
function real(a, a0, a1) {
  const ms = (a1 - a0) * HOP;
  // one that fills what was read is a sound under the whole episode
  if (ms < MIN_INTRO || ms > MAX_INTRO || ms > 0.8 * a.length * HOP) return false;
  const seen = new Set();
  for (let i = a0; i < a1; i++) if (a[i]) seen.add(a[i]);
  return seen.size >= 0.6 * (a1 - a0);
}

// ---- a season ----

// fps: one fingerprint for each file of a season. Gives, for each, {start, end} in ms or null.
// How many must agree: an episode gets an intro when its stretch is also in at least `need` others, and
//   need = 1 for a season of up to 3 files (then the stretch must also be 20 s or more),
//   need = a quarter of the others, but at least 2, for more.
// So a season of two gets an intro only when both share a long stretch, and a season of one never. A season with two
// themes works, as long as each has a quarter of the episodes. A stretch that the episodes share for the whole of what is
// read, or for under 15 s, or that is without change, is not an intro.
export function decide(fps) {
  const n = fps.length;
  const idx = fps.map(indexOf);
  const seen = fps.map(() => []); // the stretches of each file that another shares
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const m = match(fps[i], fps[j], idx[i]);
      if (!m || (n < 4 && (m.a1 - m.a0) * HOP < 20_000)) continue;
      seen[i].push([m.a0, m.a1]);
      seen[j].push([m.b0, m.b1]);
    }
  }
  const need = n <= 3 ? 1 : Math.max(2, Math.ceil((n - 1) / 4));
  const near = (p, q) => Math.min(p[1], q[1]) - Math.max(p[0], q[0]) >= 0.6 * Math.min(p[1] - p[0], q[1] - q[0]);
  const med = (l) => l.sort((x, y) => x - y)[l.length >> 1];
  return seen.map((l, i) => {
    let top = [];
    for (const c of l) { const s = l.filter((x) => near(x, c)); if (s.length > top.length) top = s; }
    if (top.length < need) return null;
    const start = med(top.map((x) => x[0])) * HOP, end = Math.min(med(top.map((x) => x[1])) * HOP, (fps[i].length - 1) * HOP);
    return end - start >= MIN_INTRO ? { start, end } : null;
  });
}

// For a person with a list of file paths of one season, or a tool to check it: {path, start, end}[], in ms, start and
// end null for no intro. `durations` (ms, same order) saves ffprobe calls. Files that cannot be read give null and `error`.
export async function findIntros(paths, { durations = [], signal } = {}) {
  const fps = await Promise.all(paths.map((p, i) => fingerprint(p, { duration: durations[i], signal }).catch((error) => ({ error }))));
  const ok = fps.flatMap((f, i) => (f.error ? [] : [i]));
  const got = decide(ok.map((i) => fps[i]));
  return paths.map((path, i) => {
    const r = got[ok.indexOf(i)];
    return { path, start: r?.start ?? null, end: r?.end ?? null, ...(fps[i].error ? { error: fps[i].error.message } : {}) };
  });
}

// ---- chapters ----

// the titles that the button of the player takes for an intro (client/src/skip.ts)
const OWN = /^\s*(intro(duction)?|op(ening)?|(opening |main )?(credits|titles?|theme)|(title|opening) sequence|(opening |theme )song)\s*\d*\s*$/i;

// Adds the intro as chapters where the file has none of its own, and keeps the chapters that it has. The button of the
// player wants a chapter "Intro" and one after it. A file whose chapters fall inside the intro is left as it is.
export function withIntro(chapters, intro, duration = 0) {
  if (!intro || chapters.some((c) => OWN.test(c.title))) return chapters;
  let { start, end } = intro;
  if (duration && end >= duration) return chapters;
  if (chapters.some((c) => c.at > start + 1000 && c.at < end - 1000)) return chapters;
  // a chapter at the end of the intro, or just after, is where it ends
  const after = chapters.find((c) => c.at >= end - 1000 && c.at <= end + 1000);
  if (after) end = after.at;
  const at = chapters.find((c) => Math.abs(c.at - start) <= 1000);
  const out = chapters.filter((c) => c !== at).concat({ at: at ? at.at : start, title: 'Intro' });
  if (!after) out.push({ at: end, title: 'Episode' });
  if (start >= 5000 && !chapters.some((c) => c.at < start)) out.push({ at: 0, title: 'Cold open' });
  return out.sort((x, y) => x.at - y.at);
}

// ---- the job ----

const RETRY = [10, 60, 360].map((m) => m * 60_000); // after a read that failed, for the second and third try
const IDLE = 10 * 60_000;

const blob = (fp) => Buffer.from(fp.buffer, fp.byteOffset, fp.byteLength);
const unblob = (b) => new Uint32Array(Uint8Array.from(b).buffer);

// deps: db, busy() (true while anything plays or a scan runs), season(iid) (the id of the season of an episode, or null),
// enabled(), log. One season at a time and one ffmpeg at a time, when nothing else uses the share.
export class Intros {
  #read; #db; #busy; #season; #enabled; #log; #ac = new AbortController(); #run; #dirty = true; #wake; #watched = new Map();
  #seasons = new Map(); // id -> {files: [{id, path, size, mtime, dur, iids}], added}
  #st = { looked: 0, total: 0 };

  constructor({ db, busy = () => false, season, enabled = () => true, log = () => {}, idle = IDLE, poll = 5000, read = fingerprint }) {
    this.#read = read; this.#db = db; this.#busy = busy; this.#season = season; this.#enabled = enabled; this.#log = log;
    this.idle = idle; this.poll = poll;
  }

  start() { this.#run ??= this.#loop().catch((e) => this.#log('the look for intros stopped', e)); }
  async stop() { this.#ac.abort(); this.#wake?.(); await this.#run; }
  // something changed (a scan ended): look at the seasons again
  kick() { this.#dirty = true; this.#wake?.(); }
  // a viewer opened this episode: its season goes first when the playing has stopped
  watch(iid) { const s = this.#season(iid); if (s) { this.#watched.set(s, Date.now()); this.#dirty = true; } }
  status() { return { ...this.#st }; }

  // The intro of a file as chapters, if one was found and the file is the one that was looked at.
  chapters(file, chapters, duration) {
    const r = this.#db.prepare("SELECT start, end FROM intros WHERE file = ? AND size = ? AND mtime = ? AND state = 'print' AND start IS NOT NULL").get(file.id, file.size, file.mtime);
    return r ? withIntro(chapters, { start: r.start, end: r.end }, duration) : chapters;
  }

  #sleep(ms) {
    return new Promise((res) => {
      const done = () => { clearTimeout(t); this.#ac.signal.removeEventListener('abort', done); this.#wake = null; res(); };
      const t = setTimeout(done, ms);
      this.#wake = done;
      this.#ac.signal.addEventListener('abort', done, { once: true });
    });
  }

  async #loop() {
    await this.#sleep(this.poll); // a start is not the time to read a share
    while (!this.#ac.signal.aborted) {
      if (!this.#enabled()) { await this.#sleep(this.idle); continue; }
      if (this.#busy()) { await this.#sleep(this.poll); continue; }
      let next;
      try { next = this.#next(); } catch (e) { this.#log('the look for intros failed', e); next = { wait: this.idle }; }
      if (next.wait !== undefined) { this.#dirty = false; await this.#sleep(next.wait); this.#dirty = true; continue; }
      try {
        if (next.file) await this.#print(next.file);
        else this.#settle(next.season);
      } catch (e) { this.#log('the look for intros failed', e); await this.#sleep(this.poll); }
    }
  }

  // Makes the plan again if something changed, and gives the next job: {file, season}, {season} (to decide), or {wait}.
  #next() {
    const db = this.#db;
    if (this.#dirty) this.#plan();
    const rows = new Map(db.prepare('SELECT file, size, mtime, state, tries, at, sig FROM intros').all().map((r) => [r.file, r]));
    const now = Date.now();
    let looked = 0, total = 0, soon = this.idle;
    const todo = [];
    for (const [id, s] of this.#seasons) {
      const need = [];
      const sig = [];
      for (const f of s.files) {
        const r = rows.get(f.id);
        const valid = r && r.size === f.size && r.mtime === f.mtime;
        if (!valid) need.push(f);
        else if (r.state === 'away') {
          if (r.at + RETRY[r.tries - 1] <= now) need.push(f);
          else soon = Math.min(soon, r.at + RETRY[r.tries - 1] - now);
        }
        sig.push(`${f.id}.${f.size}.${f.mtime}.${valid ? r.state : ''}`);
      }
      s.sig = createHash('sha1').update(sig.join(' ')).digest('hex').slice(0, 16);
      const done = !need.length && s.files.every((f) => rows.get(f.id)?.sig === s.sig);
      total += s.files.length;
      if (done) looked += s.files.length;
      else todo.push({ id, s, need });
    }
    this.#st = { looked, total };
    if (!todo.length) return { wait: this.#seasons.size ? soon : 60_000 };
    todo.sort((x, y) => (this.#watched.get(y.id) ?? 0) - (this.#watched.get(x.id) ?? 0) || y.s.added - x.s.added);
    // A season with nothing left to read is decided at once, without a file that waits to be tried again.
    // A library takes hours to read, and its first season must not wait for the last.
    const t = todo.find((x) => !x.need.length) ?? todo[0];
    return t.need.length ? { file: t.need[0], season: t.id } : { season: t.id };
  }

  // the files of each season that has at least two, and the iids of each file
  #plan() {
    const db = this.#db;
    this.#dirty = false;
    db.exec('DELETE FROM intros WHERE file NOT IN (SELECT id FROM files)');
    const rows = db.prepare(`SELECT f.id, f.path, f.size, f.mtime, json_extract(f.info, '$.duration') AS dur, group_concat(i.iid) AS iids, min(a.at) AS added
      FROM files f JOIN file_items i ON i.file = f.id LEFT JOIN added a ON a.iid = i.iid
      WHERE f.error IS NULL AND f.info IS NOT NULL AND json_array_length(f.info, '$.audio') > 0 GROUP BY f.id ORDER BY f.id`).all();
    const seasons = new Map(), taken = new Set();
    for (const r of rows) {
      const iids = r.iids.split(',');
      const of = new Set(iids.map((i) => this.#season(i)));
      // the versions of an episode are one episode, and a double episode is one file
      if (of.size !== 1 || !of.values().next().value || iids.some((i) => taken.has(i))) continue;
      iids.forEach((i) => taken.add(i));
      const s = seasons.get([...of][0]) ?? seasons.set([...of][0], { files: [], added: 0 }).get([...of][0]);
      s.files.push({ id: r.id, path: r.path, size: r.size, mtime: r.mtime, dur: r.dur ?? 0 });
      s.added = Math.max(s.added, r.added ?? 0);
    }
    this.#seasons = seasons;
  }

  async #print(f) {
    const ac = new AbortController();
    const stop = () => ac.abort();
    this.#ac.signal.addEventListener('abort', stop, { once: true });
    // a viewer who starts, or a scan, ends the read: the share is theirs
    const t = setInterval(() => this.#busy() && ac.abort(), 1000);
    const put = (state, tries, fp = null) => this.#db.prepare(`INSERT INTO intros (file, size, mtime, state, tries, at, fp) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(file) DO UPDATE SET size = excluded.size, mtime = excluded.mtime, state = excluded.state, tries = excluded.tries, at = excluded.at, fp = excluded.fp, sig = NULL, start = NULL, end = NULL`)
      .run(f.id, f.size, f.mtime, state, tries, Date.now(), fp);
    try {
      const fp = await this.#read(f.path, { duration: f.dur, signal: ac.signal });
      // a file with no sound, or too little, gives an empty print and is not read again
      put('print', 0, blob(fp));
    } catch (e) {
      if (ac.signal.aborted) return; // not a failure of the file
      const tries = (this.#db.prepare('SELECT tries FROM intros WHERE file = ? AND size = ? AND mtime = ?').get(f.id, f.size, f.mtime)?.tries ?? 0) + 1;
      put(tries >= RETRY.length ? 'fail' : 'away', tries);
      this.#log(`intro: ${f.path} was not read (${tries})`, e);
    } finally {
      clearInterval(t);
      this.#ac.signal.removeEventListener('abort', stop);
    }
  }

  // decides the intros of a season from the fingerprints that were kept
  #settle(id) {
    const db = this.#db, s = this.#seasons.get(id);
    const rows = db.prepare('SELECT file, fp FROM intros WHERE file IN (SELECT value FROM json_each(?)) AND state = ?').all(JSON.stringify(s.files.map((f) => f.id)), 'print');
    const got = decide(rows.map((r) => unblob(r.fp)));
    db.exec('BEGIN');
    try {
      const up = db.prepare('UPDATE intros SET sig = ?, start = ?, end = ? WHERE file = ?');
      rows.forEach((r, i) => up.run(s.sig, got[i]?.start ?? null, got[i]?.end ?? null, r.file));
      // files that did not give a print count as looked at, with the season
      db.prepare("UPDATE intros SET sig = ? WHERE file IN (SELECT value FROM json_each(?)) AND state != 'print'").run(s.sig, JSON.stringify(s.files.map((f) => f.id)));
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    this.#dirty = false;
  }
}
