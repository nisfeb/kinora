import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { B, G, HASH, LEWD, N, guess, margin } from './photo-good.js';
import { Photos } from './photos.js';
import { DIM } from './photo-vec.js';

const FIX = new URL('./testing/photos/', import.meta.url).pathname;
const STUB = new URL('./testing/photo-ai-stub.js', import.meta.url).pathname;
const T = { skip: spawnSync('vips', ['--version']).status !== 0 && 'libvips is not installed' };
const made = [], live = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'best-')); made.push(d); return d; };
after(async () => { for (const p of live) await p.stop().catch(() => {}); for (const d of made) rmSync(d, { recursive: true, force: true }); });

const OWNER = { pid: 'owner', owner: true }, KID = { pid: 'kid', owner: false }, TV = { pid: 'tv', owner: false };
const ps = { owner: { owner: true }, kid: { owner: false }, tv: { owner: false } };
const put = (dir, name, from = 'big.jpg') => { mkdirSync(dir, { recursive: true }); copyFileSync(join(FIX, from), join(dir, name)); };
const list = (p, who, q = {}) => p.list(who, { sort: 'taken', dir: 'desc', offset: 0, limit: 100, ...q });
const shape = async (f) => { try { await f(); return 'ok'; } catch (e) { return `${e.status} ${e.error} ${e.message}`; } };

// Phone pictures: two that a camera named, and four that are not good whatever the AI says
async function world(ai) {
  const data = tmp(), a = tmp();
  put(a, 'IMG_20250101_120000_123.jpg'); put(join(a, 'Camera'), 'PXL_20240615_101500.jpg');
  put(a, 'Screenshot_20250102.jpg'); put(a, 'IMG_20250103_010101.jpg', 'small.jpg'); put(a, 'IMG_20250104_010101.jpg', 'wide.jpg');
  put(a, 'IMG_20250105_010101.png', 'base.png'); put(a, 'holiday plan.jpg');
  const p = new Photos({ dir: data, profiles: () => ps, work: { first: 0, poll: 20 }, ai });
  p.start(); live.push(p);
  const A = (await p.save(null, { name: 'Phone', paths: [a], profiles: { kid: 'best', tv: 'all' } })).id;
  await p.work.settled();
  return { p, data, a, A };
}
const names = (r) => r.items.map((i) => i.name).sort();

test('without the AI a camera name or EXIF is good, a screenshot and the wrong shapes are not', T, async () => {
  const { p, A } = await world();
  const all = await list(p, OWNER, { lib: A });
  assert.equal(all.total, 7);
  assert.deepEqual(names(await list(p, OWNER, { lib: A, best: 1 })), ['IMG_20250101_120000_123', 'PXL_20240615_101500']);
  assert.equal((await list(p, OWNER, { lib: A, best: 0 })).total, 5);
  const one = all.items.find((i) => i.name === 'IMG_20250101_120000_123');
  assert.equal(one.taken, Date.UTC(2025, 0, 1, 12, 0, 0), 'the date is from the name when EXIF is gone');
  assert.equal(one.best, true);
  assert.equal(one.pick, null);
  assert.equal((await p.status()).libs[0].best, 2);
});

test('a profile with best sees only the good ones, in every count', T, async () => {
  const { p, data, A } = await world();
  const mine = await list(p, KID);
  assert.equal(mine.total, 2);
  assert.ok(mine.items.every((i) => !('best' in i) && !('pick' in i)), 'only the owner is told');
  assert.deepEqual(mine.years, [2025, 2024]);
  assert.deepEqual(mine.months.map((m) => m[0]), ['2025-01', '2024-06']);
  assert.equal((await p.libraries(KID))[0].count, 2);
  assert.equal((await p.albums(KID, A)).reduce((n, a) => n + a.count, 0), 2);
  assert.equal((await list(p, TV)).total, 7, 'the other profile sees all');
  assert.equal(await shape(() => list(p, KID, { best: 0 })), "403 forbidden Only the owner sees the others.");
  // what is not good is not there: file, place, search, cover
  const shot = (await list(p, OWNER, { lib: A })).items.find((i) => i.name === 'Screenshot_20250102');
  const none = await shape(() => p.file(KID, '0123456789abcdef', 'abcabcabcabc', 'view'));
  assert.equal(await shape(() => p.file(KID, shot.id, shot.thumb.split('/')[4], 'view')), none);
  assert.match(none, /^404/);
  assert.equal((await list(p, KID, { at: shot.id })).at, null);
  assert.equal((await list(p, KID, { at: '0123456789abcdef' })).at, null);
  assert.equal((await list(p, KID, { q: 'screenshot' })).total, 0);
  assert.equal((await list(p, TV, { q: 'screenshot' })).total, 1);
  assert.deepEqual((await p.libraries(KID))[0].cover.includes(shot.id), false);
  // the copy of what is not good is never made for them
  assert.ok(!(await import('node:fs')).existsSync(join(data, 'photos', shot.thumb.split('/')[4].slice(0, 2), `${shot.thumb.split('/')[4]}-1920.jpg`)));
});

test('the pick of the owner wins, holds at once and can be taken back', T, async () => {
  const { p, A } = await world();
  const shot = (await list(p, OWNER, { lib: A })).items.find((i) => i.name === 'Screenshot_20250102');
  const r = p.pick(A, shot.id, true);
  assert.deepEqual([r.best, r.pick], [true, true]);
  assert.equal((await list(p, KID)).total, 3, 'at once');
  assert.ok((await list(p, KID, { at: shot.id })).at !== null);
  assert.equal(p.pick(A, shot.id, null).best, false, 'back to the guess');
  assert.equal((await list(p, KID)).total, 2);
  const cam = (await list(p, OWNER, { lib: A, best: 1 })).items[0];
  assert.equal(p.pick(A, cam.id, false).best, false);
  assert.equal((await list(p, KID)).total, 1);
  assert.equal((await list(p, OWNER, { lib: A, best: 0 })).total, 6);
  assert.throws(() => p.pick(A, cam.id, 'yes'), { status: 400 });
  assert.throws(() => p.pick(A, '0123456789abcdef', true), { status: 404 });
  assert.throws(() => p.pick('ffffffffffff', cam.id, true), { status: 404 });
});

test('the pick stays when the file changes', T, async () => {
  const { p, a, A } = await world();
  const shot = (await list(p, OWNER, { lib: A })).items.find((i) => i.name === 'Screenshot_20250102');
  p.pick(A, shot.id, true);
  copyFileSync(join(FIX, 'small.jpg'), join(a, 'Screenshot_20250102.jpg'));
  p.scan(A); await p.work.settled();
  const now = (await list(p, OWNER, { lib: A })).items.find((i) => i.id === shot.id);
  assert.equal(now.pick, true);
  assert.equal(now.best, true);
});

test('the pick stays when the file is away for a scan, and goes with the library', T, async () => {
  const { p, a, A } = await world();
  const f = (await list(p, OWNER, { lib: A })).items.find((i) => i.name === 'PXL_20240615_101500');
  p.pick(A, f.id, false);
  // a folder below the root that turns empty, as a nested mount that dropped does
  renameSync(join(a, 'Camera'), join(a, 'Camera.away'));
  mkdirSync(join(a, 'Camera'));
  p.scan(A); await p.work.settled();
  assert.equal((await list(p, OWNER, { lib: A })).items.some((i) => i.id === f.id), false, 'the row is swept');
  rmSync(join(a, 'Camera'), { recursive: true });
  renameSync(join(a, 'Camera.away'), join(a, 'Camera'));
  p.scan(A); await p.work.settled();
  const now = (await list(p, OWNER, { lib: A })).items.find((i) => i.id === f.id);
  assert.equal(now.pick, false, 'it has its pick again');
  assert.equal(now.best, false, 'and the guess does not win over it');
  assert.equal(p.db.prepare('SELECT count(*) AS n FROM picks').get().n, 1);
  await p.remove(A);
  assert.equal(p.db.prepare('SELECT count(*) AS n FROM picks').get().n, 0, 'only removing the library clears it');
});

test('the screensaver shows the good ones, all, or nothing, as each library says', T, async () => {
  const { p, A } = await world();
  assert.equal((await list(p, OWNER, { saver: true })).total, 2, 'best is the start');
  await p.save(A, { saver: 'all' });
  assert.equal((await list(p, OWNER, { saver: true })).total, 7);
  assert.equal((await list(p, KID, { saver: true })).total, 2, 'a profile with best stays with best');
  await p.save(A, { saver: 'off' });
  assert.equal((await list(p, OWNER, { saver: true })).total, 0);
  assert.equal((await list(p, OWNER)).total, 7);
  await assert.rejects(p.save(A, { saver: true }), { status: 400 });
  await assert.rejects(p.save(A, { profiles: ['kid'] }), { status: 400 });
  await assert.rejects(p.save(A, { profiles: { kid: 'some' } }), { status: 400 });
});

test('the good ones are found by the AI from the lists, and again when the lists change', T, async () => {
  const data = tmp(), a = tmp();
  put(a, 'one.jpg'); put(a, 'two.jpg');
  const ai = { cmd: [process.execPath, STUB, 'ok'] };
  const p = new Photos({ dir: data, profiles: () => ps, ai, work: { first: 0, poll: 20 } });
  p.start(); live.push(p);
  const A = (await p.save(null, { name: 'AI', paths: [a] })).id;
  await p.work.settled();
  const guide = p.db.prepare('SELECT kind, count(*) AS n FROM guide WHERE hash = ? GROUP BY kind ORDER BY kind').all(HASH).map((r) => [r.kind, r.n]);
  assert.deepEqual(guide, [['b', B.length], ['g', G.length], ['n', N.length]], 'the descriptions went through the worker once and are kept');
  assert.equal(p.db.prepare("SELECT value FROM meta WHERE key = 'best'").get().value, HASH);
  // a picture that looks like a good description is good: give one the vector of the first
  const g0 = p.db.prepare("SELECT vec FROM guide WHERE kind = 'g' AND n = 0").get().vec;
  const [x, y] = p.db.prepare('SELECT id FROM photos ORDER BY id').all().map((r) => r.id);
  p.db.prepare('UPDATE photos SET vec = ?, best = 0 WHERE id = ?').run(g0, x);
  p.db.prepare("UPDATE photos SET pick = 0 WHERE id = ?").run(y);
  // the lists changed: the next pass works it out again from the stored vectors, and not from the pictures
  p.db.prepare("DELETE FROM meta WHERE key = 'best'").run();
  put(a, 'three.jpg');
  p.scan(A); await p.work.settled();
  assert.equal(p.db.prepare('SELECT best FROM photos WHERE id = ?').get(x).best, 1);
  assert.equal(p.db.prepare('SELECT best FROM photos WHERE id = ?').get(y).best, 0, 'a pick is not moved by a guess');
  assert.equal(p.db.prepare("SELECT value FROM meta WHERE key = 'best'").get().value, HASH);
});

test('a picture that the AI cannot read is not best, whatever its name said before', T, async () => {
  const data = tmp(), a = tmp();
  put(a, 'Screenshot_1.jpg');
  const run = async (ai) => {
    const p = new Photos({ dir: data, profiles: () => ps, ai, work: { first: 0, poll: 20 } });
    p.start(); live.push(p);
    await p.work.settled();
    return p;
  };
  const one = await run({ cmd: [process.execPath, STUB, 'ok'] }); // the guide is made, and the guesses are current
  await one.save(null, { name: 'AI', paths: [a] });
  await one.work.settled();
  await one.stop();
  put(a, 'IMG_20250101_120000_123.jpg');
  const two = await run({}); // no AI: the camera name makes it good
  const row = (p) => p.db.prepare("SELECT best, length(vec) AS n FROM photos WHERE name LIKE 'IMG_%'").get();
  assert.equal(row(two).best, 1);
  await two.stop();
  const three = await run({ cmd: [process.execPath, STUB, 'error'] }); // the AI cannot read it
  await three.work.settled();
  assert.deepEqual({ ...row(three) }, { best: 0, n: 0 });
});

test('the chance of nudity is kept with the picture and keeps it out of the good ones', T, async () => {
  const a = tmp(); put(a, 'one.jpg');
  const p = new Photos({ dir: tmp(), profiles: () => ps, ai: { cmd: ['env', 'X=900', process.execPath, STUB, 'ok'] }, work: { first: 0, poll: 20 } });
  p.start(); live.push(p);
  const A = (await p.save(null, { name: 'AI', paths: [a], profiles: { kid: 'best' } })).id;
  await p.work.settled();
  assert.equal(p.db.prepare('SELECT lewd FROM photos').get().lewd, 900);
  // the vector of a good description does not help it
  p.db.prepare("UPDATE photos SET vec = (SELECT vec FROM guide WHERE kind = 'g' AND n = 0)").run();
  const again = async () => { p.db.prepare("DELETE FROM meta WHERE key = 'best'").run(); put(a, `${Math.random()}.jpg`); p.scan(A); await p.work.settled(); };
  await again();
  assert.equal((await list(p, KID)).total, 0);
  p.db.prepare("UPDATE photos SET lewd = 0 WHERE name = 'one'").run();
  await again();
  assert.equal((await list(p, KID)).total, 1);
});

test('margin and guess', () => {
  const vec = (k) => { const b = Buffer.alloc(DIM); b.writeInt8(127, k); return b; };
  const guide = { g: [new Int8Array(vec(1))], b: [new Int8Array(vec(2))], n: [new Int8Array(vec(4))] };
  const p = { name: 'x', album: '', path: '/a/x.jpg', w: 1000, h: 800, lewd: 0 };
  assert.equal(margin(vec(1), guide), 1);
  assert.equal(margin(vec(2), guide), -1);
  assert.equal(guess({ ...p, vec: vec(1) }, guide, true), 1);
  assert.equal(guess({ ...p, vec: vec(2) }, guide, true), 0);
  assert.equal(guess({ ...p, vec: vec(3) }, guide, true), 0, 'no lead is not good');
  assert.equal(guess({ ...p, vec: null }, guide, true), 0, 'not read yet is not good');
  assert.equal(guess({ ...p, vec: vec(1), path: '/a/x.png' }, guide, true), 0);
  assert.equal(guess({ ...p, vec: vec(1), name: 'Screenshot 1' }, guide, true), 0);
  assert.equal(guess({ ...p, vec: vec(1), h: 400 }, guide, true), 0);
  assert.equal(guess({ ...p, vec: vec(1), w: 2600, h: 1000 }, guide, true), 0);
  // what nobody wants on a shared TV
  for (const lewd of [null, undefined, LEWD, 1000]) assert.equal(guess({ ...p, vec: vec(1), lewd }, guide, true), 0, `lewd ${lewd}`);
  assert.equal(guess({ ...p, vec: vec(1), lewd: LEWD - 1 }, guide, true), 1);
  const both = vec(1); both.writeInt8(126, 4); // as near to a good description as to one of the third list
  assert.equal(margin(both, guide), 1);
  assert.equal(guess({ ...p, vec: both }, guide, true), 0);
  assert.equal(guess({ ...p, cam: 1 }, null, false), 1);
  assert.equal(guess({ ...p, name: 'IMG_20240101_101010' }, null, false), 1);
  assert.equal(guess({ ...p, name: 'plan' }, null, false), 0);
});
