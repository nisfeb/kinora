import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, utimesSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Intros, decide, findIntros, fingerprint, hashes, withIntro } from './intros.js';
import { testDb } from './testdb.js';
import { statSync } from 'node:fs';
import { probe } from './media/probe.js';
import { local } from './media/open.js';
import { clip, tmp } from './media/kit.js';

// ---- sounds: notes from a fixed seed, so that a theme is the same in every episode ----

const RATE = 8000, LEN = 240; // s of an episode: the first 60 s are read
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function melody(seed, secs) {
  const r = rng(seed), out = new Float32Array(secs * RATE);
  for (let i = 0; i < out.length;) {
    const f = 200 + r() * 1600, n = Math.floor((0.2 + r() * 0.3) * RATE);
    for (let k = 0; k < n && i < out.length; k++, i++) out[i] = Math.sin(k * 2 * Math.PI * f / RATE) * 0.5 * Math.sin(Math.PI * k / n) ** 0.5 + Math.sin(k * 4 * Math.PI * f / RATE) * 0.15 + (r() - 0.5) * 0.03;
  }
  return out;
}
const still = (secs) => new Float32Array(secs * RATE);
const hum = (secs) => Float32Array.from({ length: secs * RATE }, (_, i) => 0.3 * Math.sin((i * 2 * Math.PI * 440) / RATE));
function join_(...parts) { const o = new Float32Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { o.set(p, at); at += p.length; } return o; }

const dir = mkdtempSync(join(tmpdir(), 'kintro-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
let count = 0;
// writes the sound as a file; ext and args make the codec
function file(pcm, ext = 'wav', args = []) {
  const raw = join(dir, `${++count}.raw`), out = join(dir, `${count}.${ext}`);
  writeFileSync(raw, Buffer.from(Int16Array.from(pcm, (x) => Math.max(-32767, Math.min(32767, Math.round(x * 32767)))).buffer));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 's16le', '-ar', String(RATE), '-ac', '1', '-i', raw, ...args, out]);
  return out;
}
// an episode: what came before the theme, the theme, and a body of its own
function episode(n, { cold = 0, theme = 1, at = 0, len = 25, ...more } = {}) {
  const own = (s) => melody(1000 + n * 7 + s, s);
  const parts = [cold ? own(cold) : still(0), theme ? melody(theme, len) : own(len), own(LEN - cold - len)];
  return file(join_(...parts), more.ext, more.args);
}
const at = (r, start, end = start + 25_000, slack = 1500) => {
  assert.ok(r.start !== null, JSON.stringify(r));
  assert.ok(Math.abs(r.start - start) <= slack && Math.abs(r.end - end) <= slack, `${r.start}-${r.end} is not ${start}-${end}`);
};
const none = (r) => assert.deepEqual([r.start, r.end], [null, null]);
const find = (files) => findIntros(files, { durations: files.map(() => LEN * 1000) });

test('the same theme at other places of each episode is found in each', async () => {
  const files = [0, 4, 12, 20, 7, 15].map((c, n) => episode(n, { cold: c }));
  const got = await find(files);
  [0, 4, 12, 20, 7, 15].forEach((c, n) => at(got[n], c * 1000));
});

test('an episode without the theme gets none, and its neighbours keep theirs', async () => {
  const files = [0, 6, 3, 9].map((c, n) => episode(n, { cold: c }));
  files.push(episode(9, { theme: 0 }));
  const got = await find(files);
  none(got[4]);
  at(got[1], 6000);
  at(got[3], 9000);
});

test('episodes that share nothing get none', async () => {
  const got = await find([0, 1, 2, 3, 4].map((n) => episode(n, { theme: 0 })));
  got.forEach(none);
});

test('silence gets none', async () => {
  const got = await find([0, 1, 2, 3].map(() => file(still(LEN))));
  got.forEach(none);
});

test('a steady hum gets none', async () => {
  const got = await find([0, 1, 2, 3].map(() => file(hum(LEN))));
  got.forEach(none);
});

test('a logo of 5 seconds and a sound under the whole episode get none', async () => {
  const logo = await find([0, 1, 2, 3].map((n) => episode(n, { theme: 99, len: 5, cold: n * 3 })));
  logo.forEach(none);
  // the same music under every episode, for all of what is read
  const bed = melody(55, LEN);
  const through = await find([0, 1, 2, 3].map((n) => file(bed.map((x, i) => x + (i % 7 ? 0 : 0.01 * (n + 1))))));
  through.forEach(none);
});

test('a season with two themes finds each, and one with a single episode of a theme finds none for it', async () => {
  const a = [0, 4, 8, 2].map((c, n) => episode(n, { cold: c, theme: 11 }));
  const b = [0, 3, 6, 10].map((c, n) => episode(n + 20, { cold: c, theme: 12 }));
  const got = await find([...a, ...b]);
  [0, 4, 8, 2, 0, 3, 6, 10].forEach((c, n) => at(got[n], c * 1000));
  const lone = await find([0, 4, 8, 2, 5, 6, 7, 1].map((c, n) => episode(n, { cold: c, theme: n === 7 ? 13 : 0 })));
  none(lone[7]);
});

test('a season of two needs a long stretch, and one file never gets an intro', async () => {
  const two = await find([episode(1, { cold: 3 }), episode(2, { cold: 9 })]);
  at(two[0], 3000); at(two[1], 9000);
  const short = await find([episode(3, { cold: 3, len: 17 }), episode(4, { cold: 9, len: 17 })]);
  short.forEach(none);
  none((await find([episode(5)]))[0]);
});

test('a theme that was encoded again in another codec, rate, bitrate and volume is found', async () => {
  const codec = [
    ['wav', []], ['mp3', ['-ar', '44100', '-b:a', '64k']], ['ogg', ['-c:a', 'libvorbis', '-ar', '48000', '-b:a', '48k', '-af', 'volume=0.4']],
    ['m4a', ['-c:a', 'aac', '-ar', '44100', '-b:a', '96k', '-af', 'volume=2']], ['opus', ['-c:a', 'libopus', '-b:a', '32k']], ['flac', ['-af', 'volume=0.25']],
  ];
  const got = await find(codec.map(([ext, args], n) => episode(n, { cold: n * 2, ext, args })));
  codec.forEach((_, n) => at(got[n], n * 2000, n * 2000 + 25_000, 2000));
});

test('a file that cannot be read gets null and the others are still decided', async () => {
  const files = [0, 5, 2].map((c, n) => episode(n, { cold: c }));
  const got = await findIntros([...files, join(dir, 'missing.mkv')], { durations: [LEN * 1000, LEN * 1000, LEN * 1000, LEN * 1000] });
  at(got[1], 5000);
  assert.ok(got[3].error);
});

test('the cost of one file and of one season', async (t) => {
  const f = episode(1, { cold: 5 });
  let at0 = performance.now();
  const one = await fingerprint(f, { duration: 600_000 * 4 }); // a window of 10 minutes does not fit in a 4 minute file: it reads the file
  const ms = performance.now() - at0;
  const long = file(melody(1, 600));
  at0 = performance.now();
  const ten = await fingerprint(long, { duration: 2_400_000 });
  const msTen = performance.now() - at0;
  const fps = await Promise.all([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => fingerprint(episode(n, { cold: n }), { duration: LEN * 1000 })));
  at0 = performance.now();
  decide(fps);
  // a season of 24 episodes of ten minutes: random hashes, and a theme of 60 s at a place of its own, with 10% of the bits flipped
  const r = rng(5), rand = (n) => Uint32Array.from({ length: n }, () => (r() * 4294967296) >>> 0), th = rand(240);
  const season = Array.from({ length: 24 }, (_, n) => { const p = rand(2400); p.set(th.map((h) => { let x = h; for (let b = 0; b < 32; b++) if (r() < 0.1) x ^= 1 << b; return x >>> 0; }), 20 + n * 13); return p; });
  at0 = performance.now();
  const found = decide(season);
  const msSeason = performance.now() - at0;
  found.forEach((x, n) => assert.ok(x && Math.abs(x.start - (20 + n * 13) * 250) <= 1000 && Math.abs(x.end - (260 + n * 13) * 250) <= 1000, JSON.stringify(x)));
  t.diagnostic(`decide of 24 files of ten minutes ${msSeason.toFixed(0)} ms`);
  t.diagnostic(`fingerprint of ${one.length} steps ${ms.toFixed(0)} ms, of ten minutes (${ten.length} steps) ${msTen.toFixed(0)} ms, decide of 12 files ${(performance.now() - at0).toFixed(0)} ms, ${(ten.byteLength / 1024).toFixed(1)} KiB kept for ten minutes`);
});

// ---- the chapters ----

test('the intro becomes chapters where the file has none of its own', () => {
  assert.deepEqual(withIntro([], { start: 20_000, end: 80_000 }), [{ at: 0, title: 'Cold open' }, { at: 20_000, title: 'Intro' }, { at: 80_000, title: 'Episode' }]);
  assert.deepEqual(withIntro([], { start: 1000, end: 61_000 }), [{ at: 1000, title: 'Intro' }, { at: 61_000, title: 'Episode' }]);
  const own = [{ at: 0, title: 'Opening' }, { at: 90_000, title: 'Story' }];
  assert.equal(withIntro(own, { start: 20_000, end: 80_000 }), own, 'its own chapter wins');
  const inside = [{ at: 0, title: 'Chapter 1' }, { at: 50_000, title: 'Chapter 2' }];
  assert.equal(withIntro(inside, { start: 20_000, end: 80_000 }), inside, 'a chapter inside it: left as it is');
  assert.deepEqual(withIntro([{ at: 0, title: 'Chapter 1' }, { at: 80_500, title: 'Chapter 2' }, { at: 900_000, title: 'Chapter 3' }], { start: 20_000, end: 80_000 }).map((c) => [c.at, c.title]),
    [[0, 'Chapter 1'], [20_000, 'Intro'], [80_500, 'Chapter 2'], [900_000, 'Chapter 3']], 'a chapter at its end ends it');
  assert.deepEqual(withIntro([{ at: 0, title: 'Chapter 1' }], { start: 100, end: 60_000 }).map((c) => c.title), ['Intro', 'Episode']);
});

// ---- the job ----

// a season of n files in a database, read by a fake that counts
function rig(n, over = {}) {
  const db = testDb();
  const reads = [], files = [];
  const add = (i) => {
    db.prepare("INSERT INTO files (id, lid, path, size, mtime, info) VALUES (?, 'l', ?, ?, ?, ?)").run(i, `/x/${i}.mkv`, 100 + i, 5000 + i, JSON.stringify({ duration: LEN * 1000, audio: [{}] }));
    db.prepare('INSERT INTO file_items VALUES (?, ?)').run(i, `e${i}`);
    files.push(i);
  };
  for (let i = 1; i <= n; i++) add(i);
  // the same sound for each, so that a season has an intro at 5 s
  const theme = melody(1, 25);
  const fake = async (path) => {
    reads.push(path);
    const i = Number(/(\d+)\.mkv/.exec(path)[1]);
    if (over.fail?.(path, reads.filter((p) => p === path).length)) throw new Error('away');
    const pcm = join_(melody(1000 + i, 5), theme, melody(2000 + i, 50));
    return await hashes(Int16Array.from(pcm, (x) => Math.round(x * 32767)));
  };
  const job = new Intros({ db, season: (iid) => (over.season ? over.season(iid) : 's1'), poll: 10, idle: 50, read: fake, busy: over.busy, enabled: over.enabled, log: () => {} });
  return { db, reads, job, add, files };
}
const until = async (f, ms = 15000) => { for (const t = Date.now(); !f(); await new Promise((r) => setTimeout(r, 20))) if (Date.now() - t > ms) throw new Error('timeout'); };
const intro = (db, id) => db.prepare('SELECT start, end, sig FROM intros WHERE file = ?').get(id);

test('the job reads each file of a season once, decides, and keeps the answer', async () => {
  const { db, reads, job } = rig(4);
  job.start();
  await until(() => job.status().looked === 4);
  assert.equal(reads.length, 4);
  for (let i = 1; i <= 4; i++) assert.ok(Math.abs(intro(db, i).start - 5000) <= 1500 && Math.abs(intro(db, i).end - 30_000) <= 1500, JSON.stringify(intro(db, i)));
  assert.equal(job.chapters({ id: 2, size: 102, mtime: 5002 }, [], LEN * 1000).find((c) => c.title === 'Intro').at, intro(db, 2).start);
  assert.deepEqual(job.chapters({ id: 2, size: 102, mtime: 9999 }, [], 0), [], 'a file that changed gets none');
  await job.stop();
});

test('unchanged files are not read again, after a restart too, not even when nothing was found or the read failed', async () => {
  const none_ = rig(3, { fail: (p) => p.includes('/3.') });
  none_.job.start();
  await until(() => none_.job.status().looked === 3 && none_.reads.length >= 3);
  await none_.job.stop();
  // at most the three tries of the file that cannot be read, and they wait
  const was = none_.reads.length;
  assert.equal(none_.reads.filter((p) => p.includes('/3.')).length, 1);
  const again = new Intros({ db: none_.db, season: () => 's1', poll: 10, idle: 30, read: async (p) => { none_.reads.push(p); throw new Error('x'); }, log: () => {} });
  again.start();
  await new Promise((r) => setTimeout(r, 400));
  await again.stop();
  assert.equal(none_.reads.length, was, 'a restart reads nothing: the failed file waits its time');

  const lone = rig(2, { season: (iid) => 's' + iid }); // two seasons of one file: nothing to find
  lone.job.start();
  await until(() => lone.job.status().looked === 2);
  const n = lone.reads.length;
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(lone.reads.length, n);
  await lone.job.stop();
});

test('a file that fails is read three times at most, with waits between', async () => {
  const r = rig(3, { fail: (p) => p.includes('/2.') });
  r.job.start();
  await until(() => r.job.status().looked === 3);
  assert.equal(r.reads.filter((p) => p.includes('/2.')).length, 1);
  await r.job.stop();
  // the waits are minutes: move its time back and start again, twice
  for (let k = 2; k <= 4; k++) {
    r.db.prepare('UPDATE intros SET at = at - 7 * 3600000 WHERE file = 2').run();
    const j = new Intros({ db: r.db, season: () => 's1', poll: 10, idle: 30, read: async (p) => { r.reads.push(p); throw new Error('away'); }, log: () => {} });
    j.start();
    await new Promise((res) => setTimeout(res, 300));
    await j.stop();
  }
  assert.equal(r.reads.filter((p) => p.includes('/2.')).length, 3);
  assert.equal(r.db.prepare('SELECT state FROM intros WHERE file = 2').get().state, 'fail');
});

test('a new episode is read alone, and the season is decided again from the kept prints', async () => {
  const r = rig(3);
  r.job.start();
  await until(() => r.job.status().looked === 3);
  r.add(4);
  r.job.kick();
  await until(() => r.job.status().looked === 4);
  assert.deepEqual(r.reads.filter((p) => p.includes('/4.')).length, 1);
  assert.equal(r.reads.length, 4);
  assert.ok(intro(r.db, 4).start !== null);
  await r.job.stop();
});

test('a changed file is read again, and a file that went leaves no row', async () => {
  const r = rig(3);
  r.job.start();
  await until(() => r.job.status().looked === 3);
  r.db.prepare('UPDATE files SET mtime = mtime + 1 WHERE id = 1').run();
  r.db.prepare('DELETE FROM files WHERE id = 3').run();
  r.job.kick();
  await until(() => r.reads.length === 4);
  await until(() => r.job.status().looked === 2);
  assert.equal(r.db.prepare('SELECT count(*) AS n FROM intros WHERE file = 3').get().n, 0);
  await r.job.stop();
});

test('nothing is read while anything plays or a scan runs, and the work goes on after', async () => {
  let busy = true;
  const r = rig(3, { busy: () => busy });
  r.job.start();
  await new Promise((res) => setTimeout(res, 300));
  assert.equal(r.reads.length, 0);
  busy = false;
  await until(() => r.job.status().looked === 3);
  await r.job.stop();
});

test('a play that starts ends the read that runs', async () => {
  let busy = false, aborted = false;
  const r = rig(2, { busy: () => busy });
  const job = new Intros({
    db: r.db, season: () => 's1', poll: 10, idle: 30, busy: () => busy, log: () => {},
    read: (p, { signal }) => new Promise((res, rej) => { signal.addEventListener('abort', () => { aborted = true; rej(signal.reason); }); setTimeout(() => (busy = true), 50); }),
  });
  job.start();
  await until(() => aborted, 5000);
  await job.stop();
  assert.equal(r.db.prepare('SELECT count(*) AS n FROM intros').get().n, 0, 'an interrupted read is not a failure');
});

test('switched off, the job reads nothing', async () => {
  const r = rig(3, { enabled: () => false });
  r.job.start();
  await new Promise((res) => setTimeout(res, 300));
  assert.equal(r.reads.length, 0);
  await r.job.stop();
});

test('a double episode is one file, and the versions of an episode are one episode', async () => {
  const r = rig(3);
  r.db.prepare("INSERT INTO file_items VALUES (1, 'e1b')").run(); // one file, two items
  r.add(4);
  r.db.prepare('UPDATE file_items SET iid = ? WHERE file = 4').run('e2'); // a second version of e2
  r.job.start();
  await until(() => r.job.status().total === 3 && r.job.status().looked === 3);
  assert.equal(r.reads.length, 3);
  assert.ok(!r.reads.some((p) => p.includes('/4.')));
  await r.job.stop();
});

test('the seasons that are watched go first, then the newest', async () => {
  const r = rig(4, { season: (iid) => (['e1', 'e2'].includes(iid) ? 'old' : 'new') });
  r.db.prepare("INSERT INTO added VALUES ('e1', 'l', 10, NULL), ('e2', 'l', 10, NULL), ('e3', 'l', 99, NULL), ('e4', 'l', 99, NULL)").run();
  r.job.watch('e1');
  r.job.start();
  await until(() => r.reads.length >= 2);
  assert.ok(r.reads.slice(0, 2).every((p) => /\/[12]\./.test(p)), r.reads.join());
  await until(() => r.job.status().looked === 4);
  await r.job.stop();
  const r2 = rig(4, { season: (iid) => (['e1', 'e2'].includes(iid) ? 'old' : 'new') });
  r2.db.prepare("INSERT INTO added VALUES ('e1', 'l', 10, NULL), ('e2', 'l', 10, NULL), ('e3', 'l', 99, NULL), ('e4', 'l', 99, NULL)").run();
  r2.job.start();
  await until(() => r2.reads.length >= 2);
  assert.ok(r2.reads.slice(0, 2).every((p) => /\/[34]\./.test(p)), r2.reads.join());
  await r2.job.stop();
});

test('a season is decided when its last file is read, not when the whole library is', async () => {
  const early = [];
  const r = rig(4, { season: (iid) => (['e1', 'e2'].includes(iid) ? 'old' : 'new'), fail: () => { if (r.reads.length === 3) early.push(intro(r.db, 1)?.start, intro(r.db, 2)?.start); } });
  r.job.watch('e1');
  r.job.start();
  await until(() => r.job.status().looked === 4);
  assert.ok(early.length === 2 && early.every((n) => n > 0), JSON.stringify(early));
  await r.job.stop();
});

test('stop ends the job at once', async () => {
  const r = rig(3, { busy: () => true });
  r.job.start();
  const t = Date.now();
  await r.job.stop();
  assert.ok(Date.now() - t < 500);
  mkdirSync(dir, { recursive: true });
  utimesSync(dir, new Date(), new Date());
});

test('a play answer has the intro as chapters, and a viewer is told to the job', async () => {
  const d = tmp('kintro-open-');
  const path = clip(d, 'ep.mkv', { v: 4, a: 4 });
  const info = await probe(path), st = statSync(path), db = testDb();
  db.prepare("INSERT INTO files (id, lid, path, size, mtime, info, keyframes, subs) VALUES (1, 'l', ?, ?, ?, ?, '[0]', '[]')").run(path, st.size, Math.floor(st.mtimeMs), JSON.stringify(info));
  db.prepare("INSERT INTO file_items VALUES (1, 'abcdefgh1234')").run();
  db.prepare("INSERT INTO intros (file, size, mtime, state, start, end) VALUES (1, ?, ?, 'print', 500, 3000)").run(st.size, Math.floor(st.mtimeMs));
  const seen = [];
  const ctx = { config: { data: d }, db, log() {}, intros: { watch: (iid) => seen.push(iid), chapters: (f, ch, dur) => new Intros({ db, season: () => null }).chapters(f, ch, dur) } };
  const m = local(ctx);
  const o = await m.open('abcdefgh1234', { caps: { h264: 5.1, aac: true, maxHeight: 2160 } });
  assert.deepEqual(o.play.chapters.map((c) => c.title), ['Intro', 'Episode']);
  assert.deepEqual(seen, ['abcdefgh1234']);
  assert.equal(m.busy(), true, 'an open play holds the job back');
  o.release();
  assert.equal(m.busy(), false);
  db.prepare('UPDATE intros SET mtime = 1').run();
  const p = await m.open('abcdefgh1234', { caps: { h264: 5.1, aac: true, maxHeight: 2160 } });
  assert.deepEqual(p.play.chapters, info.chapters, 'the intro of another file is not used');
  p.release();
  rmSync(d, { recursive: true, force: true });
});
