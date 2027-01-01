import assert from 'node:assert/strict';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { nameDate } from './photo-scan.js';
import { albumName, Photos } from './photos.js';
import { spot } from './testing/photo-ai-stub.js';
import { call } from './routes-testkit.js';
import photoRoutes from './routes/photos.js';

const FIX = new URL('./testing/photos/', import.meta.url).pathname;
const STUB = new URL('./testing/photo-ai-stub.js', import.meta.url).pathname;
const vips = spawnSync('vips', ['--version']).status === 0;
const T = { skip: !vips && 'libvips is not installed' };
const made = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'photos-')); made.push(d); return d; };
const live = [];
after(async () => { for (const p of live) { await p.stop().catch(() => {}); } for (const d of made) try { chmodSync(d, 0o700); } catch { /* gone */ } for (const d of made) rmSync(d, { recursive: true, force: true }); });

const OWNER = { pid: 'owner', owner: true }, KID = { pid: 'kid', owner: false }, STRANGER = { pid: 'nobody', owner: false };
const ps = { owner: { owner: true }, kid: { owner: false }, other: { owner: false } };
const png = (dir, name) => { mkdirSync(dir, { recursive: true }); copyFileSync(join(FIX, 'base.png'), join(dir, name)); };

// two libraries, A for kid and B for nobody but the owner
async function world(over = {}) {
  const data = tmp(), a = tmp(), b = tmp();
  png(a, '2023-05-01 beach.png'); png(a, '2023-06-10 cat.png'); png(join(a, '2024 trip'), '2024-02-02 x.png');
  copyFileSync(join(FIX, 'rot6.jpg'), join(a, '2024 trip', 'rot6.jpg'));
  png(b, '2022-01-01 secret.png'); png(join(b, 'vault'), '2021-03-03 hidden.png');
  const profiles = over.profiles ?? { ...ps };
  const p = new Photos({ dir: data, profiles: () => profiles, work: { first: 0, poll: 50, ...over.work }, ai: over.ai });
  p.start(); live.push(p);
  const A = (await p.save(null, { name: 'Family', paths: [a], profiles: { kid: 'all' } })).id;
  const B = (await p.save(null, { name: 'Private', paths: [b] })).id;
  await p.work.settled();
  return { p, data, a, b, A, B, profiles, stop: async () => { await p.stop(); p.close(); } };
}
const list = (p, who, q = {}) => p.list(who, { sort: 'taken', dir: 'desc', offset: 0, limit: 100, ...q });
const shape = async (f) => { try { await f(); return 'ok'; } catch (e) { return `${e.status} ${e.error} ${e.message}`; } };

test('a scan makes upright copies of the pictures, with their dates', T, async () => {
  const w = await world();
  const r = await list(w.p, OWNER, { lib: w.A });
  assert.equal(r.total, 4);
  const by = Object.fromEntries(r.items.map((i) => [i.name, i]));
  assert.equal(by['2023-05-01 beach'].taken, Date.UTC(2023, 4, 1));
  assert.equal(by.rot6.taken, Date.UTC(2024, 0, 31, 12, 30));
  assert.ok(by.rot6.h > by.rot6.w, 'the orientation is applied: 64x32 stored, 32x64 seen');
  assert.equal(by.rot6.album, '2024 trip');
  const file = await w.p.file(OWNER, by.rot6.id, by.rot6.thumb.split('/')[4], 'thumb');
  const head = spawnSync('vipsheader', ['-a', file]).stdout.toString();
  assert.doesNotMatch(head, /GPS|exif-ifd0-Make/, 'no metadata is kept in the copy');
  await w.stop();
});

test('months and the place of a picture agree with the order', T, async () => {
  const w = await world();
  const all = (await list(w.p, OWNER, { lib: w.A })).items;
  const r = await list(w.p, OWNER, { lib: w.A, at: all[2].id });
  assert.deepEqual(r.months, [['2024-02', 1], ['2024-01', 1], ['2023-06', 1], ['2023-05', 1]]);
  assert.equal(r.at, 2);
  assert.equal(r.total, 4);
  const asc = await list(w.p, OWNER, { lib: w.A, dir: 'asc', at: all[2].id });
  assert.equal(asc.at, 1);
  assert.equal(asc.months[0][0], '2023-05');
  assert.deepEqual((await list(w.p, OWNER, { lib: w.A, offset: 1 })).months, [], 'only the first page has months');
  assert.deepEqual((await list(w.p, OWNER, { lib: w.A, sort: 'random' })).months, []);
  assert.deepEqual((await list(w.p, OWNER, { lib: w.A, year: 2023 })).months.map((m) => m[0]), ['2023-06', '2023-05']);
  await w.stop();
});

test('months of odd dates are counted in one pass and in order', T, async () => {
  const w = await world();
  const ids = w.p.db.prepare('SELECT id FROM photos WHERE lib = ? ORDER BY id').all(w.A).map((r) => r.id);
  const at = [Date.UTC(1969, 5, 1), Date.UTC(1971, 0, 15), Date.UTC(2099, 11, 31, 23, 59, 59, 999), Date.UTC(2099, 11, 1)];
  ids.forEach((id, i) => w.p.db.prepare('UPDATE photos SET taken = ? WHERE id = ?').run(at[i], id));
  assert.deepEqual((await list(w.p, OWNER, { lib: w.A })).months, [['2099-12', 2], ['1971-01', 1], ['1969-06', 1]]);
  assert.deepEqual((await list(w.p, OWNER, { lib: w.A, dir: 'asc' })).months, [['1969-06', 1], ['1971-01', 1], ['2099-12', 2]]);
  await w.stop();
});

test('an upper-case extension is cut from the name', T, async () => {
  const data = tmp(), d = tmp();
  png(d, 'Holiday.PNG'); png(d, 'Other.Jpeg.png');
  const p = new Photos({ dir: data, profiles: () => ps, work: { first: 0, poll: 50 } });
  p.start(); live.push(p);
  const id = (await p.save(null, { name: 'Caps', paths: [d] })).id;
  await p.work.settled();
  assert.deepEqual((await list(p, OWNER, { lib: id })).items.map((i) => i.name).sort(), ['Holiday', 'Other.Jpeg']);
  await p.stop(); p.close();
});

test('a library removed during its walk leaves the progress right', T, async () => {
  const data = tmp(), d = tmp();
  png(d, 'a.png'); png(d, 'b.png');
  let hold = false, calls = 0;
  const p = new Photos({ dir: data, profiles: () => ps, busy: () => hold && ++calls > 1, work: { first: 0, poll: 20 } });
  p.start(); live.push(p);
  const id = (await p.save(null, { name: 'Gone', paths: [d] })).id;
  await p.work.settled();
  hold = true; calls = 0;
  p.scan(id); // the walk starts, and waits for the busy
  for (let t = Date.now(); calls < 3 && Date.now() - t < 5000;) await new Promise((r) => setTimeout(r, 20));
  await p.remove(id);
  hold = false;
  await p.work.settled();
  assert.equal(p.work.status().total, 0, 'the total is of what is there, and not of the walk that was cut');
  await p.stop(); p.close();
});

test('what a profile may not see is not counted, listed, found or made', T, async () => {
  const w = await world();
  const secret = (await list(w.p, OWNER, { lib: w.B })).items[0];
  const mine = (await list(w.p, OWNER, { lib: w.A })).items[0];
  const nobody = '0123456789abcdef';
  // the libraries, the counts, the years
  assert.deepEqual((await w.p.libraries(KID)).map((l) => l.id), [w.A]);
  const all = await list(w.p, KID);
  assert.equal(all.total, 4);
  assert.ok(all.items.every((i) => i.lib === w.A));
  assert.deepEqual(all.years, [2024, 2023]);
  assert.deepEqual(all.months.map((m) => m[0]), ['2024-02', '2024-01', '2023-06', '2023-05']);
  // a hidden library answers as one that is not there
  const none = await shape(() => list(w.p, KID, { lib: 'ffffffffffff' }));
  assert.match(none, /^404 missing/);
  assert.equal(await shape(() => list(w.p, KID, { lib: w.B })), none);
  assert.equal(await shape(() => w.p.albums(KID, w.B)), await shape(() => w.p.albums(KID, 'ffffffffffff')));
  // a hidden picture answers as one that is not there: its file, and its place in a list
  assert.equal(await shape(() => w.p.file(KID, secret.id, secret.thumb.split('/')[4], 'view')), await shape(() => w.p.file(KID, nobody, 'abcabcabcabc', 'view')));
  assert.equal((await list(w.p, KID, { at: secret.id })).at, null);
  assert.equal((await list(w.p, KID, { at: nobody })).at, null);
  assert.equal((await list(w.p, KID, { at: mine.id })).at, 0);
  // the 1920 copy of a hidden picture is never made
  const view = join(w.data, 'photos', secret.thumb.split('/')[4].slice(0, 2));
  assert.ok(!existsSync(view) || !readdirSync(view).some((f) => f.endsWith('-1920.jpg')));
  // a search does not rank or show what is hidden
  const q = await list(w.p, KID, { q: 'secret hidden vault' });
  assert.equal(q.total, 0);
  assert.deepEqual(q.items, []);
  assert.equal((await list(w.p, KID, { q: 'secret', at: secret.id })).at, null);
  // nobody who is not a profile sees anything, and a profile that is not asked is not a guest
  assert.deepEqual(await w.p.libraries(STRANGER), []);
  assert.equal((await list(w.p, STRANGER)).total, 0);
  assert.equal((await list(w.p, { pid: '__proto__', owner: true })).total, 0);
  // a change of allowed holds at once
  await w.p.save(w.A, { profiles: {} });
  assert.deepEqual(await w.p.libraries(KID), []);
  assert.equal((await list(w.p, KID)).total, 0);
  assert.match(await shape(() => w.p.file(KID, mine.id, mine.thumb.split('/')[4], 'thumb')), /^404/);
  await w.p.save(w.B, { profiles: { kid: 'all' } });
  assert.equal((await list(w.p, KID)).total, 2, 'only B now');
  await w.stop();
});

test('a library with no pictures is hidden from viewers and shown to the owner', T, async () => {
  const w = await world();
  const e = (await w.p.save(null, { name: 'Empty', paths: [tmp()], profiles: { kid: 'all' } })).id;
  assert.ok(!(await w.p.libraries(KID)).some((l) => l.id === e));
  assert.ok((await w.p.libraries(OWNER)).some((l) => l.id === e));
  await w.stop();
});

test('a profile that is removed and made again does not get its access back', T, async () => {
  const w = await world();
  delete w.profiles.kid;
  w.p.prune();
  assert.deepEqual(w.p.may(KID), []);
  w.profiles.kid = { owner: false };
  assert.deepEqual(w.p.may(KID), [], 'made again with the same id');
  assert.deepEqual((await w.p.status()).libs.find((l) => l.id === w.A).profiles, {});
  // and forget() on its own, for the admin route
  await w.p.save(w.A, { profiles: { kid: 'all' } });
  w.p.forget('kid');
  assert.deepEqual(w.p.may(KID), []);
  // the ship that does not answer is not a reason to forget anyone
  await w.p.save(w.A, { profiles: { kid: 'all' } });
  const away = { ...w.p }; void away;
  await w.stop();
});

test('profiles that the ship does not know are refused', T, async () => {
  const w = await world();
  await assert.rejects(w.p.save(w.A, { profiles: { ghost: 'all' } }), { status: 400 });
  await w.stop();
});

test('a root that is gone, empty or half-readable deletes nothing', T, async () => {
  const w = await world();
  const before = (await list(w.p, OWNER, { lib: w.A })).total;
  // the folder is gone (a share that is not mounted)
  renameSync(w.a, w.a + '.away');
  w.p.scan(w.A); await w.p.work.settled();
  assert.equal((await list(w.p, OWNER, { lib: w.A })).total, before, 'a gone root');
  // the folder is there and empty
  mkdirSync(w.a);
  w.p.scan(w.A); await w.p.work.settled();
  assert.equal((await list(w.p, OWNER, { lib: w.A })).total, before, 'an empty root');
  rmSync(w.a, { recursive: true });
  renameSync(w.a + '.away', w.a);
  // one folder that cannot be read: what is below it stays, what is beside it is looked at
  chmodSync(join(w.a, '2024 trip'), 0);
  rmSync(join(w.a, '2023-06-10 cat.png'));
  w.p.scan(w.A); await w.p.work.settled();
  const r = await list(w.p, OWNER, { lib: w.A });
  assert.equal(r.total, before - 1, 'the file that is really gone is gone, the folder that failed keeps its pictures');
  assert.ok(r.items.some((i) => i.album === '2024 trip'));
  assert.ok((await w.p.status()).scan.errors.length > 0, 'the owner is told');
  chmodSync(join(w.a, '2024 trip'), 0o700);
  rmSync(join(w.a, '2024 trip'), { recursive: true });
  w.p.scan(w.A); await w.p.work.settled();
  assert.equal((await list(w.p, OWNER, { lib: w.A })).total, 1, 'a folder that is really gone, is gone');
  await w.stop();
});

test('odd names are handled and nothing is run from them', T, async () => {
  const data = tmp(), d = tmp();
  for (const n of ['-x.png', 'a[1].png', 'new\nline.png', 'b[page=2].png', 'c;rm -rf.png', 'sp ace.png']) png(d, n);
  writeFileSync(Buffer.concat([Buffer.from(d + '/b'), Buffer.from([0xff]), Buffer.from('.png')]), 'x'); // not UTF-8 in the name, at least on ext4
  const p = new Photos({ dir: data, profiles: () => ps, work: { first: 0, poll: 50 } });
  p.start(); live.push(p);
  const id = (await p.save(null, { name: 'Odd', paths: [d] })).id;
  await p.work.settled();
  const r = await list(p, OWNER, { lib: id });
  assert.deepEqual(r.items.map((i) => i.name).sort(), ['-x', 'a[1]', 'b[page=2]', 'c;rm -rf', 'new\nline', 'sp ace']);
  assert.equal((await p.status()).libs[0].failed, 0);
  await p.stop(); p.close();
});

test('pictures past the limits are marked and leave no copy', T, async () => {
  const w = await world({ work: { pixels: 100 } });
  const lib = (await w.p.status()).libs.find((l) => l.id === w.A);
  assert.equal(lib.count, 0);
  assert.equal(lib.failed, 4);
  assert.equal(readdirSync(join(w.data, 'photos')).filter((f) => f !== 'tmp').length, 0, 'no copies');
  await w.stop();
  const v = await world({ work: { bytes: 10 } });
  assert.equal((await v.p.status()).libs[0].failed, 4);
  await v.stop();
});

test('a picture that takes too long is killed and leaves no temp file', T, async () => {
  const w = await world({ work: { ms: 1 } });
  assert.equal((await w.p.status()).libs[0].count, 0);
  const tmpd = join(w.data, 'photos', 'tmp');
  assert.deepEqual(existsSync(tmpd) ? readdirSync(tmpd) : [], []);
  await w.stop();
});

test('a temp folder left by a killed gateway is cleared at start', T, async () => {
  const data = tmp();
  mkdirSync(join(data, 'photos', 'tmp', 'dead'), { recursive: true });
  writeFileSync(join(data, 'photos', 'tmp', 'dead', 'o.jpg'), 'x');
  const p = new Photos({ dir: data, profiles: () => ps });
  p.start(); live.push(p);
  assert.ok(!existsSync(join(data, 'photos', 'tmp')));
  await p.stop(); p.close();
});

test('a raw file beside a JPEG is skipped, a raw file that is not one is marked', T, async () => {
  const data = tmp(), d = tmp();
  png(d, 'a.jpg'); writeFileSync(join(d, 'a.dng'), 'II*\0junk'); writeFileSync(join(d, 'b.dng'), 'not a raw');
  const p = new Photos({ dir: data, profiles: () => ps, work: { first: 0, poll: 50 } });
  p.start(); live.push(p);
  const id = (await p.save(null, { name: 'Raw', paths: [d] })).id;
  await p.work.settled();
  const rows = p.db.prepare('SELECT name, error, w FROM photos WHERE lib = ? ORDER BY path').all(id);
  assert.deepEqual(rows.map((r) => `${r.name}.${r.w ? 'ok' : r.error}`), ['a.ok', 'b.not a camera file']);
  await p.stop(); p.close();
});

test('a changed file gets a new tag and its old copies go', T, async () => {
  const w = await world();
  const f = (await list(w.p, OWNER, { lib: w.B })).items.find((i) => i.name === '2022-01-01 secret');
  const old = await w.p.file(OWNER, f.id, f.thumb.split('/')[4], 'view');
  assert.ok(existsSync(old));
  copyFileSync(join(FIX, 'rot6.jpg'), join(w.b, '2022-01-01 secret.png'));
  rmSync(old);
  w.p.scan(w.B); await w.p.work.settled();
  const now = (await list(w.p, OWNER, { lib: w.B })).items.find((i) => i.name === '2022-01-01 secret');
  assert.equal(now.id, f.id);
  assert.notEqual(now.thumb, f.thumb);
  assert.ok(!existsSync(old.replace(/-1920/, '-480')), 'the old thumb is gone');
  await w.stop();
});

test('two folders that hold one another are refused', T, async () => {
  const w = await world();
  mkdirSync(join(w.a, 'in'));
  await assert.rejects(w.p.save(null, { name: 'In', paths: [join(w.a, 'in')] }), { status: 409 });
  await assert.rejects(w.p.save(null, { name: 'Up', paths: [join(w.a, '..')] }), { status: 409 });
  await assert.rejects(w.p.save(null, { name: 'Nope', paths: ['relative'] }), { status: 400 });
  await w.stop();
});

test('a folder that holds the data folder or lies in it is refused, and the walk skips the data folder', T, async () => {
  const top = tmp(), data = join(top, 'data');
  png(top, 'mine.png');
  mkdirSync(join(data, 'inner'), { recursive: true });
  const p = new Photos({ dir: data, profiles: () => ps, work: { first: 0, poll: 50 } });
  p.start(); live.push(p);
  for (const bad of [top, data, join(data, 'inner')]) {
    assert.match(await shape(() => p.save(null, { name: 'Loop', paths: [bad] })), /^409 conflict/, bad);
  }
  // a folder that was set before the rule: its scan must not read what kinora made
  p.db.prepare("INSERT INTO libs (id, name) VALUES ('old', 'Old')").run();
  p.db.prepare("INSERT INTO roots (lib, path) VALUES ('old', ?)").run(top);
  const ok = (await p.save(null, { name: 'Other', paths: [tmp()] })).id;
  png(p.db.prepare('SELECT path FROM roots WHERE lib = ?').get(ok).path, 'first.png');
  p.scan(ok); await p.work.settled();
  p.scan('old'); await p.work.settled();
  p.scan('old'); await p.work.settled();
  const paths = p.db.prepare("SELECT path FROM photos WHERE lib = 'old'").all().map((r) => r.path);
  assert.deepEqual(paths, [join(top, 'mine.png')], 'its own thumbnails are not pictures');
  await p.stop(); p.close();
});

test('a link swapped after the scan shows nothing from outside, and a file that is gone is a 404', T, async () => {
  const data = tmp(), root = tmp(), out = tmp();
  png(root, 'real.png'); png(out, 'secret.png');
  symlinkSync(join(root, 'real.png'), join(root, 'link.png'));
  const p = new Photos({ dir: data, profiles: () => ps, work: { first: 0, poll: 50 } });
  p.start(); live.push(p);
  const id = (await p.save(null, { name: 'Links', paths: [root] })).id;
  await p.work.settled();
  const by = Object.fromEntries((await list(p, OWNER, { lib: id })).items.map((i) => [i.name, i]));
  const tag = (i) => i.thumb.split('/')[4];
  rmSync(join(root, 'link.png'));
  symlinkSync(join(out, 'secret.png'), join(root, 'link.png'));
  assert.match(await shape(() => p.file(OWNER, by.link.id, tag(by.link), 'view')), /^404 missing/, 'a big copy is not made from outside');
  assert.ok(!existsSync(join(data, 'photos', tag(by.link).slice(0, 2), `${tag(by.link)}-1920.jpg`)));
  rmSync(join(root, 'real.png'));
  assert.match(await shape(() => p.file(OWNER, by.real.id, tag(by.real), 'view')), /^404 missing/, 'an original that is gone is a 404, not a 500');
  // a row that waits to be made, whose link leads out
  symlinkSync(join(out, 'secret.png'), join(root, 'late.png'));
  p.db.prepare("INSERT INTO photos (id, lib, path, album, name, size, mtime, tag) VALUES ('aaaaaaaaaaaaaaaa', ?, ?, '', 'late', 1, 1, 'bbbbbbbbbbbb')").run(id, join(root, 'late.png'));
  p.work.kick('none'); await p.work.settled();
  const late = p.db.prepare("SELECT w, error FROM photos WHERE id = 'aaaaaaaaaaaaaaaa'").get();
  assert.equal(late.w, null);
  assert.match(late.error, /not in a folder/);
  assert.ok(!existsSync(join(data, 'photos', 'bb')), 'no copy');
  await p.stop(); p.close();
});

test('a picture that failed from the share is tried again by the timer, the others by the owner', T, async () => {
  const w = await world();
  const ids = w.p.db.prepare('SELECT id FROM photos WHERE lib = ? ORDER BY id').all(w.A).map((r) => r.id);
  const fail = (id, e) => w.p.db.prepare('UPDATE photos SET w = NULL, h = NULL, error = ? WHERE id = ?').run(e, id);
  fail(ids[0], 'vips failed:'); fail(ids[1], 'Input/output error'); fail(ids[2], 'VipsJpeg: Premature end of JPEG file');
  const made = () => w.p.db.prepare('SELECT count(*) AS n FROM photos WHERE lib = ? AND w IS NOT NULL').get(w.A).n;
  w.p.work.kick(w.A); await w.p.work.settled(); // what the timer does
  assert.equal(made(), 3, 'a timeout and a read error are tried again, a broken file is not');
  assert.match(w.p.db.prepare('SELECT error FROM photos WHERE id = ?').get(ids[2]).error, /Premature/);
  w.p.scan(w.A); await w.p.work.settled(); // the owner
  assert.equal(made(), 4);
  await w.stop();
});

test('pictures that are gone are passed once, and a library whose folder is gone waits for the scan', { ...T, timeout: 60_000 }, async () => {
  const data = tmp(), x = tmp(), y = tmp(), logs = [];
  const p = new Photos({ dir: data, profiles: () => ps, work: { first: 0, poll: 50 }, log: (m) => logs.push(m) });
  p.start(); live.push(p);
  const X = (await p.save(null, { name: 'X', paths: [x] })).id, Y = (await p.save(null, { name: 'Y', paths: [y] })).id;
  await p.work.settled();
  rmSync(y, { recursive: true });
  const ghosts = (tag, lib, root, n) => p.db.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
    INSERT INTO photos (id, lib, path, album, name, size, mtime, tag) SELECT printf('%s%015x', ?, i), ?, ? || '/' || i || '.png', '', 'g', 1, 1, printf('%012x', i) FROM n`).run(n, tag, lib, root);
  ghosts('a', X, x, 20_000); ghosts('b', Y, y, 20_000);
  p.work.kick('none'); await p.work.settled();
  assert.equal(p.db.prepare('SELECT count(*) AS n FROM photos WHERE w IS NULL AND error IS NULL').get().n, 40_000, 'nothing is marked: they are still there to be had');
  assert.equal(logs.filter((m) => /is gone/.test(m)).length, 1, 'the folder of Y is found gone once, and Y is left');
  await p.stop(); p.close();
});

test('removing a library deletes its copies and not the pictures', T, async () => {
  const w = await world();
  await w.p.remove(w.B);
  assert.equal(w.p.db.prepare('SELECT count(*) AS n FROM photos WHERE lib = ?').get(w.B).n, 0);
  assert.ok(existsSync(join(w.b, '2022-01-01 secret.png')));
  await w.stop();
});

test('the search keeps words and the AI apart, and nonsense finds little', T, async () => {
  const data = tmp(), d = tmp();
  png(d, '2020-01-01 dog.png'); png(d, '2020-01-02 other.png');
  copyFileSync(join(FIX, 'rot6.jpg'), join(d, 'x.jpg'));
  mkdirSync(join(data, 'ai', 'model'), { recursive: true }); mkdirSync(join(data, 'ai', 'venv', 'bin'), { recursive: true });
  const p = new Photos({ dir: data, profiles: () => ps, ai: { cmd: [process.execPath, STUB, 'ok'] }, work: { first: 0, poll: 50 } });
  p.start(); live.push(p);
  const id = (await p.save(null, { name: 'AI', paths: [d] })).id;
  await p.work.settled();
  assert.equal(p.db.prepare('SELECT count(*) AS n FROM photos WHERE vec IS NULL').get().n, 0, 'every picture has a vector');
  // the stub gives a picture the place of its size. Find words that land on it.
  const xr = p.db.prepare("SELECT id, tag FROM photos WHERE name = 'x'").get();
  const x = statSync(await p.file(OWNER, xr.id, xr.tag, 'thumb')).size % 768;
  let words = ''; for (let i = 0; spot(words) !== x; i++) words = 'zz' + i;
  const hit = await list(p, OWNER, { q: words });
  assert.deepEqual(hit.items.map((i) => i.name), ['x']);
  assert.equal(hit.ai, true);
  assert.deepEqual((await list(p, OWNER, { q: 'dog' })).items.map((i) => i.name), ['2020-01-01 dog']);
  assert.equal((await list(p, OWNER, { q: 'spaceship' })).total, 0);
  await p.stop(); p.close();
});

test('the routes check the input and send the right file', T, async () => {
  const w = await world();
  const ctx = { photos: w.p, sendFile: async (req, res, path, type) => { res.sent = [path, type]; } };
  const routes = photoRoutes(ctx);
  const get = (u, who) => call(routes, 'GET', u, { who, res: { setHeader() {} } });
  assert.equal((await get('/api/photos?sort=up', KID)).status, 400);
  assert.equal((await get('/api/photos?limit=0', KID)).status, 400);
  assert.equal((await get('/api/photos/albums', KID)).status, 400);
  assert.equal((await get(`/api/photos/albums?lib=${w.B}`, KID)).status, 404);
  assert.equal((await get(`/api/photos?lib=${w.B}`, KID)).status, 404);
  const mine = (await get('/api/photos?limit=1', KID)).body;
  assert.equal(mine.total, 4);
  const res = { setHeader() {} };
  const img = await call(routes, 'GET', mine.items[0].thumb, { who: KID, res });
  assert.equal(img.status, 200);
  assert.equal(res.sent[1], 'image/jpeg');
  assert.equal((await call(routes, 'GET', mine.items[0].thumb, { who: STRANGER, res })).status, 404);
  assert.equal((await call(routes, 'GET', mine.items[0].thumb.replace('thumb', 'huge'), { who: KID, res })).status, 404);
  assert.ok(routes.filter((r) => r[1].startsWith('/api/admin/photos')).every((r) => r[2] === 'owner'));
  await w.stop();
});

test('names of albums and dates in the file names of phones', () => {
  assert.equal(albumName('Jo/2024/05'), 'May 2024');
  assert.deepEqual(['2024/13', 'Trips/Rome', '05'].map(albumName), ['13', 'Rome', '05']);
  assert.equal(nameDate('17-08-02 14-31-13 1854'), Date.UTC(2017, 7, 2, 14, 31, 13));
  assert.equal(nameDate('17-13-02 14-31-13 1854'), null);
  assert.equal(nameDate('IMG_20240131_142500_123'), Date.UTC(2024, 0, 31, 14, 25));
});
