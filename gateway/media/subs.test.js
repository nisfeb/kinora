// Downloaded subtitle tracks in a play: what ffmpeg is told to read, and how the list of tracks behaves.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { probe } from './probe.js';
import { decide } from './decide.js';
import { openPlay } from './play.js';
import { clip, tmp } from './kit.js';

const players = [];
after(() => { for (const p of players.splice(0)) p.close(); });

async function playOf(path, subs) {
  const info = await probe(path);
  const d = decide(info, { h264: 5.1, hevc: false, ac3: false }, { remote: true, sub: null });
  const p = openPlay({ path, info: { ...info, subs }, keyframes: [0], decision: d, dir: tmp('ksub-') });
  players.push(p);
  return p;
}

test('a downloaded file is read as SubRip and never as what its content says it is', async () => {
  const dir = tmp(), path = clip(dir, 'q.mkv', { v: 4, a: 4 });
  writeFileSync(join(dir, 'secret.srt'), '1\n00:00:01,000 --> 00:00:02,000\nTOP SECRET LINE\n');
  // passes the test for a cue, and ffmpeg alone takes it for a list of files to join
  const trick = '# 00:00:01,000 --> 00:00:02,000\nffconcat version 1.0\n';
  writeFileSync(join(dir, 'a.srt'), `ffconcat version 1.0\n${trick.split('\n')[0]}\nfile secret.srt\n`);
  const mine = await playOf(path, [{ path: join(dir, 'a.srt'), kind: 'text', format: 'srt' }]);
  const out = await mine.sub(0).then((f) => readFileSync(f, 'utf8'), () => '');
  assert.ok(!out.includes('TOP SECRET'), 'the other file was read: ' + out);
  // a file beside the film is guessed as before, as it may be ASS under an .srt name
  const beside = await playOf(path, [{ path: join(dir, 'a.srt'), kind: 'text' }]);
  const plain = await beside.sub(0).then((f) => readFileSync(f, 'utf8'), () => '');
  assert.ok(plain.includes('TOP SECRET'), 'the guess is kept for files beside the film, which is what this test needs to show');
});

// ---- the list of tracks of a play ----
import { DatabaseSync } from 'node:sqlite';
import { rmSync, statSync } from 'node:fs';
import { keyframes } from './keyframes.js';
import { local } from './open.js';
import { hashOf, offered, put } from '../substore.js';

const CUE = (t) => `1\n00:00:01,000 --> 00:00:02,000\n${t}\n`;
const CAPS = { h264: 5.1, aac: true, opus: true, ac3: false, maxHeight: 2160 };

async function world() {
  const dir = tmp('ksubw-'), data = tmp('ksubd-');
  const path = clip(dir, 'film.mkv', { v: 4, a: 4 });
  const info = await probe(path), st = statSync(path);
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE files (id INTEGER PRIMARY KEY, lid TEXT, path TEXT UNIQUE, size INTEGER, mtime INTEGER, info TEXT, keyframes TEXT, subs TEXT, error TEXT);
    CREATE TABLE file_items (file INTEGER, iid TEXT);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);`);
  db.prepare('INSERT INTO files VALUES (1, ?, ?, ?, ?, ?, ?, ?, NULL)').run('l', path, st.size, Math.floor(st.mtimeMs), JSON.stringify(info), JSON.stringify(await keyframes(path, info)), '[]');
  db.prepare('INSERT INTO file_items VALUES (1, ?)').run('abcdefgh1234');
  const ctx = { config: { data }, db, log() {} };
  const root = join(data, 'custom', 'subs');
  const hash = await hashOf(path, st.size, Math.floor(st.mtimeMs));
  const m = local(ctx);
  const opened = [];
  const open = async (remote = false) => { const o = await m.open('abcdefgh1234', { caps: CAPS }, { remote }); opened.push(o); return o; };
  return { dir, data, root, hash, path, m, open, add: (lang, file, t) => put(root, hash, lang, file, CUE(t)), close: () => { for (const o of opened.splice(0)) o.release(); m.close?.(); } };
}

test('online tracks come last, in the order they came, and a running play keeps its list', async () => {
  const w = await world();
  try {
    assert.equal((await w.open()).play.subs.length, 0);
    await w.add('en', 11, 'First');
    const a = await w.open();
    assert.deepEqual(a.play.subs.map((s) => [s.n, s.lang, s.title]), [[0, 'en', 'Online']]);
    await w.add('fr', 12, 'Second');
    const b = await w.open();
    assert.deepEqual(b.play.subs.map((s) => [s.n, s.lang]), [[0, 'en'], [1, 'fr']], 'the first keeps its number');
    assert.deepEqual(b.play.subs.map((s) => s.file), [11, 12], 'a track from the internet says its file, so a page can find it again');
    assert.equal(a.play.subs.length, 1, 'the play that was running keeps its list');
    assert.notEqual(a.handle, b.handle, 'a different list is a different play');
    assert.equal((await w.open()).handle, b.handle, 'and the same list shares one');
    assert.match(readFileSync(await b.handle.sub(1), 'utf8'), /^WEBVTT[\s\S]*Second/);
    assert.match(readFileSync(await b.handle.sub(0), 'utf8'), /First/);
  } finally { w.close(); }
});

test('a track that is removed while a play runs is missing, and the others still serve', async () => {
  const w = await world();
  try {
    await w.add('en', 11, 'First');
    await w.add('fr', 12, 'Second');
    const o = await w.open();
    rmSync(join(w.root, w.hash, 'en.11.srt'));
    await assert.rejects(o.handle.sub(0), { code: 'missing' });
    assert.match(readFileSync(await o.handle.sub(1), 'utf8'), /Second/);
    assert.deepEqual((await w.open()).play.subs.map((s) => s.lang), ['fr'], 'a new play lists what is left');
  } finally { w.close(); }
});

test('a viewer on another ship is offered no online track, until the one condition says so', async () => {
  const w = await world();
  try {
    await w.add('en', 11, 'First');
    assert.equal((await w.open(true)).play.subs.length, 0);
    assert.equal((await w.open(false)).play.subs.length, 1);
    assert.equal(offered({ remote: true }), false);
    assert.equal(offered({ remote: true }, true), true);
    assert.equal(offered({ remote: false }), true);
  } finally { w.close(); }
});

test('a downloaded track that is a list of files to join is not followed, through open', async () => {
  const w = await world();
  try {
    await put(w.root, w.hash, 'en', 11, 'ffconcat version 1.0\n# 00:00:01,000 --> 00:00:02,000\nfile secret.srt\n');
    writeFileSync(join(w.root, w.hash, 'secret.srt'), CUE('TOP SECRET LINE'));
    const o = await w.open();
    const out = await o.handle.sub(0).then((f) => readFileSync(f, 'utf8'), () => '');
    assert.ok(!out.includes('TOP SECRET'), out);
  } finally { w.close(); }
});
