import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { clip, tmp } from './media/kit.js';
import { tune as seg } from './media/play.js';
import { parseName } from './names.js';
import { pair } from './testing/pair.js';
import { Saves, nfoOf, placeOf, safe, tune } from './saves.js';
import { Scanner } from './scan.js';
import { parseNfo } from './nfo.js';
import { call } from './routes-testkit.js';
import routes from './routes/saves.js';

tune.spare = 0; // the disk of the tests may be small
const dir = tmp('ksave-');
const trash = [dir];
after(() => { for (const d of trash) rmSync(d, { recursive: true, force: true }); });
const plain = clip(dir, 'plain.mkv', { v: 14, a: 14 });
const film = join(dir, 'film.mkv');
writeFileSync(join(dir, 's.srt'), '1\n00:00:01,000 --> 00:00:03,000\nHello there\n');
execFileSync('ffmpeg', ['-v', 'error', '-i', plain, '-i', join(dir, 's.srt'), '-map', '0', '-map', '1', '-c', 'copy', '-c:s', 'srt', '-metadata:s:s:0', 'language=eng', film]);
let last, logs;
// gives up early when nothing in the list will change any more
const wait = async (f, ms = 15_000) => {
  for (let t0 = Date.now(), still = t0; !(await f());) {
    if (last?.list().some((j) => j.state !== 'done' && j.state !== 'failed')) still = Date.now();
    if (Date.now() - t0 > ms || Date.now() - still > 3000) throw new Error(`waited in vain for ${f}: ${JSON.stringify(last?.list())} ${logs}`);
    await new Promise((r) => setTimeout(r, 10));
  }
};

const ID = 'abcdefgh1234';
const base = { lib: 'm', parent: null, index: null, rating: 'PG-13', labels: ['horror'], genres: ['Drama'], people: [{ name: 'Ann <B>', role: 'Cook', job: 'actor' }], collections: [], art: {}, summary: 'A & B', year: 2001 };
const movie = { ...base, id: ID, kind: 'movie', title: 'Harbor/Lights' };

async function home(t, items = [movie], { libs = [['films', 'movie']] } = {}) {
  const p = await pair(t, Object.fromEntries(items.filter((i) => i.kind === 'movie' || i.kind === 'episode').map((i) => { const f = join(dir, `${i.id}.mkv`); copyFileSync(film, f); return [i.id, f]; })));
  const { v, h } = p;
  logs = v.logs;
  trash.push(v.config.data, h.config.data);
  for (const [lid, kind] of libs) v.db.prepare('INSERT INTO libraries VALUES (?, ?, ?)').run(lid, lid, kind);
  const all = new Map(items.map((i) => [`~fed:${i.id}`, { ...i, ship: '~fed', ref: `~fed:${i.id}` }]));
  p.may = { ok: true, height: null };
  Object.assign(v.mirror, { item: (r) => all.get(r) ?? null, all: () => [...all.values()], children: (r) => [...all.values()].filter((i) => `${i.ship}:${i.parent}` === r), may: async () => p.may, visible: async () => new Set(all.keys()) });
  // the scanner puts what it finds among our own titles
  v.scanner = new Scanner({ db: v.db, have: () => (iid) => all.get(`~pel:${iid}`) ?? null, push: async ({ set = [], del = [] }) => { for (const i of set) all.set(`~pel:${i.id}`, { ...i, ship: '~pel', ref: `~pel:${i.id}` }); for (const id of del) all.delete(`~pel:${id}`); } });
  const make = () => (last = v.saves = new Saves(v));
  make();
  t.after(async () => { await v.saves.stop(); await v.scanner.stop(); });
  const ours = (kind) => [...all.values()].filter((i) => i.ship === '~pel' && i.kind === kind);
  return { ...p, p, all, make, ours, root: join(v.config.data, 'saved') };
}
const files = (d) => (existsSync(d) ? readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(d.length + 1)).sort() : []);
const states = (v) => v.saves.list().map((j) => j.state);
const slow = (t) => { const was = { ...seg }, w2 = { ...tune }; Object.assign(seg, { target: 1000, min: 500 }); Object.assign(tune, { noteMs: 0, retryMs: 100 }); t.after(() => { Object.assign(seg, was); Object.assign(tune, w2); }); };
// stops the work once n parts are written
const until = (v, n) => wait(() => { const j = v.saves.list()[0]; return j.part * 14 >= n; });
// each part takes a moment, so that a test can come in between
const drag = (v, ms = 120) => { const open = v.remote.open; v.remote.open = async (a) => { const o = await open(a), s = o.handle.seg; o.handle.seg = async (...x) => { await new Promise((r) => setTimeout(r, ms)); return s(...x); }; return o; }; };

test('the place of a title stays in its folder, and the scanner reads the same from it', () => {
  for (const title of ['../../etc/passwd', '..', '', '.hidden', 'a\0b\nc', 'Ünï "x": <y>|?*', 'é'.repeat(300), '字'.repeat(300), 'Trailer', 'The Trailer', 'Sample', 'Scenes', '1917', '2001: A Space Odyssey']) {
    for (const year of [1999, null]) {
      const rel = placeOf({ kind: 'movie', title, year });
      assert.ok(rel.split('/').every((p) => p && p[0] !== '.' && Buffer.byteLength(p) < 230) && rel.split('/').length === 2 && !/[\p{C}]/u.test(rel), rel);
      const p = parseName(rel, 'movie');
      assert.ok(p, rel);
      if (year) assert.equal(p.year, year, rel);
      for (const [no, index] of [[1, 2], [0, 5], [12, 104]]) {
        const e = placeOf({ kind: 'episode', title, index }, { index: no }, { title: 'Show', year });
        const q = parseName(e, 'show');
        assert.deepEqual([q.show, q.year, q.season, q.eps], ['Show', year, no, [index]], e);
      }
    }
  }
  assert.equal(placeOf(movie), 'Harbor Lights (2001)/Harbor Lights (2001).mp4');
  assert.equal(safe('a/b'), 'a b');
});

test('the text of a title comes back from its NFO, and cannot break out of a tag', () => {
  const n = parseNfo(nfoOf({ ...movie, title: 'A </title><mpaa>G</mpaa> & "B"' }, 'movie'));
  assert.deepEqual([n.title, n.rating, n.labels, n.summary, n.people[0].name], ['A </title><mpaa>G</mpaa> & "B"', 'PG-13', ['horror'], 'A & B', 'Ann <B>']);
});

test('a friend\'s film becomes one of our own, with its subtitles, rating and labels', async (t) => {
  const { v, h, ours, root, net } = await home(t);
  const r = await call(routes(v), 'POST', '/api/admin/saves', { body: { ref: `~fed:${ID}` } });
  assert.deepEqual(r.body, { queued: 1, had: 0, library: 'films' });
  assert.equal(r.need, 'owner');
  assert.equal((await v.saves.add({ ref: `~fed:${ID}`, pid: 'owner' })).queued, 0, 'it is in the list already');
  await wait(() => ours('movie').length);
  assert.deepEqual(states(v), ['done']);
  const n = 'Harbor Lights (2001)';
  assert.deepEqual(files(root), [`films/${n}/${n}.eng.vtt`, `films/${n}/${n}.mp4`, `films/${n}/${n}.nfo`]);
  assert.match(readFileSync(join(root, `films/${n}/${n}.eng.vtt`), 'utf8'), /Hello there/);
  const m = ours('movie')[0];
  assert.deepEqual([m.title, m.year, m.rating, m.labels, m.lib], ['Harbor/Lights', 2001, 'PG-13', ['horror'], 'films']);
  assert.ok(Math.abs(m.duration - 14_000) < 200);
  const o = await v.local.open(m.id, { caps: { h264: 5.1, aac: true } }, {});
  assert.equal(o.mode, 'direct');
  assert.equal(o.play.subs.length, 1);
  o.release();
  assert.equal(execFileSync('ffmpeg', ['-v', 'error', '-i', join(root, `films/${n}/${n}.mp4`), '-f', 'null', '-'], { stdio: 'pipe' }).toString(), '');
  assert.ok(net.asks.filter((a) => a.open).every((a) => a.open.what === 'load'));
  await wait(() => h.host.list().length === 0);
  // once more: nothing is overwritten
  await v.saves.add({ ref: `~fed:${ID}`, pid: 'owner' });
  await wait(() => states(v)[0] === 'failed');
  assert.equal(v.saves.list()[0].why, 'exists');
});

test('a save goes on where it was after the gateway ends, and leaves nothing behind', async (t) => {
  slow(t);
  const { v, make, ours, root } = await home(t);
  drag(v);
  await v.saves.add({ ref: `~fed:${ID}`, pid: 'owner' });
  await until(v, 5);
  await v.saves.stop();
  assert.deepEqual(files(root).map((f) => f.slice(-5)), ['.part']);
  const had = JSON.parse(v.db.prepare("SELECT value FROM settings WHERE key = 'saves'").get().value)[0].n;
  assert.ok(had >= 2);
  writeFileSync(join(root, '.part', 'old.part'), 'x');
  make();
  const asked = [];
  const open = v.remote.open;
  v.remote.open = async (a) => { const o = await open(a), s = o.handle.seg; o.handle.seg = (n, ...x) => (asked.push(n), s(n, ...x)); return o; };
  await v.saves.start();
  await wait(() => ours('movie').length);
  assert.equal(asked[0], had, 'the parts that were there are not asked for again');
  assert.ok(Math.abs(ours('movie')[0].duration - 14_000) < 200);
  const packets = (f) => execFileSync('ffprobe', ['-v', 'error', '-count_packets', '-select_streams', 'v', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', f]).toString().trim();
  assert.equal(packets(join(root, files(root).find((f) => f.endsWith('.mp4')))), packets(film), 'no part is missing or twice');
  assert.deepEqual(files(join(root, '.part')), []);
});

test('a share that ends, or a save that is taken off the list, leaves nothing in the library', async (t) => {
  slow(t);
  for (const how of ['revoke', 'cancel']) {
    const { v, h, root } = await home(t);
    drag(v);
    await v.saves.add({ ref: `~fed:${ID}`, pid: 'owner' });
    await until(v, 3);
    if (how === 'revoke') {
      v.mirror.emit('revoke', { ship: '~fed' });
      await wait(() => states(v)[0] === 'failed');
      assert.equal(v.saves.list()[0].why, 'revoked');
    }
    await v.saves.remove(v.saves.list()[0].id);
    assert.deepEqual([files(root), v.saves.list()], [[], []], how);
    if (how === 'cancel') await wait(() => h.host.list().length === 0);
  }
});

test('stop all ends the one that runs and those that wait', async (t) => {
  slow(t);
  const { v, h, root, ours } = await home(t, [movie, { ...movie, id: 'zzzzefgh1234', title: 'Second' }]);
  drag(v);
  await v.saves.add({ ref: `~fed:${ID}`, pid: 'owner' });
  await v.saves.add({ ref: '~fed:zzzzefgh1234', pid: 'owner' });
  await until(v, 3);
  assert.equal((await call(routes(v), 'DELETE', '/api/admin/saves')).status, 200);
  assert.deepEqual([files(root), v.saves.list(), ours('movie')], [[], [], []]);
  await wait(() => h.host.list().length === 0);
});

test('bytes that are not a film are never opened as something else', async (t) => {
  const { v, root, ours } = await home(t);
  const open = v.remote.open, fake = join(dir, 'fake'), none = join(dir, 'none');
  writeFileSync(fake, `ffconcat version 1.0\nfile 'file:${film}'\n`);
  writeFileSync(none, '');
  v.remote.open = async (a) => { const o = await open(a); o.handle.init = async () => fake; o.handle.seg = async () => none; return o; };
  await v.saves.add({ ref: `~fed:${ID}`, pid: 'owner' });
  await wait(() => states(v)[0] === 'failed');
  assert.deepEqual([files(root).filter((f) => !f.startsWith('.part')), ours('movie')], [[], []]);
});

test('who wants to watch goes first, and the save goes on later', async (t) => {
  slow(t);
  const { v, h, ours } = await home(t);
  drag(v);
  await v.saves.add({ ref: `~fed:${ID}`, pid: 'owner' });
  await until(v, 3);
  assert.equal(await v.saves.yield('~nec'), false);
  assert.equal(await v.saves.yield('~fed'), true);
  assert.equal(h.host.list().length, 0, 'the friend has the place back');
  assert.equal(v.saves.list()[0].why, 'yield');
  await wait(() => ours('movie').length);
});

test('a friend who is away, and a disk that is full, are waited for', async (t) => {
  slow(t);
  const { v, net, ours } = await home(t);
  net.refuse = 'offline';
  await v.saves.add({ ref: `~fed:${ID}`, pid: 'owner' });
  await wait(() => v.saves.list()[0].why === 'offline');
  net.refuse = null;
  tune.spare = 2 ** 60;
  await wait(() => v.saves.list()[0].why === 'space');
  tune.spare = 0;
  await wait(() => ours('movie').length);
});

test('refusals: no downloads, no library, our own title, a library that must be named', async (t) => {
  const h = await home(t, [movie], { libs: [['tv', 'show']] });
  const ask = async (body) => { const r = await call(routes(h.v), 'POST', '/api/admin/saves', { body }); return [r.status, r.error]; };
  const ref = `~fed:${ID}`;
  assert.deepEqual(await ask({ ref }), [409, 'no-library']);
  for (const l of ['a', 'b']) h.v.db.prepare("INSERT INTO libraries VALUES (?, ?, 'movie')").run(l, l);
  assert.deepEqual(await ask({ ref }), [409, 'which']);
  assert.deepEqual(await ask({ ref, lid: 'tv' }), [404, 'missing']);
  assert.deepEqual(await ask({ ref, lid: '../x' }), [400, 'bad-request']);
  h.p.may = { ok: false, reason: 'downloads' };
  assert.deepEqual(await ask({ ref, lid: 'a' }), [403, 'downloads']);
  h.p.may = { ok: true };
  h.all.set(`~pel:${ID}`, { ...movie, ship: '~pel', ref: `~pel:${ID}` });
  assert.deepEqual(await ask({ ref: `~pel:${ID}`, lid: 'a' }), [404, 'missing']);
  assert.deepEqual(h.v.saves.list(), []);
});

test('a show is saved by its episodes, without those that we have', async (t) => {
  const e = (n, no, over) => ({ ...base, id: `episode0${no}${n}`, kind: 'episode', parent: `season000${no}`, index: n, title: `Part ${n}`, year: null, labels: [], rating: '', ...over });
  const items = [
    { ...base, id: 'showshow1', kind: 'show', title: 'Far Show' },
    { ...base, id: 'season0000', kind: 'season', parent: 'showshow1', index: 0, title: 'Specials', year: null },
    { ...base, id: 'season0001', kind: 'season', parent: 'showshow1', index: 1, title: 'Season 1', year: null },
    e(1, 0), e(3, 1), e(1, 1), e(2, 1),
  ];
  const { v, all, ours, root } = await home(t, items, { libs: [['tv', 'show']] });
  const mine = (i) => all.set(`~pel:${i.id}`, { ...i, lib: 'tv', ship: '~pel', ref: `~pel:${i.id}` });
  mine(items[2]); mine({ ...items[0], title: 'The Far Show' }); mine(items[6]);
  const r = await v.saves.add({ ref: '~fed:showshow1', pid: 'owner' });
  assert.deepEqual(r, { queued: 3, had: 1, library: 'tv' });
  assert.deepEqual(v.saves.list().map((j) => j.title), ['Far Show (2001) - S01E01 - Part 1', 'Far Show (2001) - S01E03 - Part 3', 'Far Show (2001) - S00E01 - Part 1']);
  for (const id of ['showshow1', 'season0001', 'episode012']) all.delete(`~pel:${id}`);
  await wait(() => states(v).every((s) => s === 'done') && ours('episode').length === 3);
  assert.ok(existsSync(join(root, 'tv/Far Show (2001)/tvshow.nfo')));
  assert.deepEqual(ours('show').map((s) => [s.title, s.year, s.rating, s.labels]), [['Far Show', 2001, 'PG-13', ['horror']]]);
});
