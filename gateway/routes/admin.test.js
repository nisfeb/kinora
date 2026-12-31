import { parseNfo } from '../nfo.js';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { call, item, makeCtx } from '../routes-testkit.js';
import admin from './admin.js';

const setup = (over = {}) => {
  const ctx = makeCtx({
    items: [item('m0000001', { title: 'Mine' })], visible: { owner: new Set(['~fed:m0000001']) },
    profiles: { owner: { name: 'Owner', color: '#112233', owner: true, limits: {} }, kid: { name: 'Kid', color: '#aabbcc', owner: false, limits: {} } },
    ...over,
  });
  return { ctx, routes: admin(ctx) };
};
const tmp = () => mkdtempSync(join(tmpdir(), 'kinora-admin-'));

test('every route is owner only', () => {
  const { routes } = setup();
  assert.equal(routes.length, 26);
  for (const [, p, need] of routes) assert.ok(p.startsWith('/api/admin/') && need === 'owner', p);
});

test('libraries: add, rename, scan, remove', async () => {
  const { ctx, routes } = setup();
  const dir = tmp();
  const a = await call(routes, 'POST', '/api/admin/libraries', { body: { name: 'Home Movies', kind: 'movie', paths: [dir, dir] } });
  assert.equal(a.status, 200);
  assert.equal(a.body.lid, 'home-movies');
  assert.equal(a.body.paths.length, 1);
  assert.deepEqual(ctx.pokes.at(-1), { library: { lid: 'home-movies', library: { name: 'Home Movies', kind: 'movie' } } });
  assert.deepEqual(ctx.calls.at(-1), ['scan', 'home-movies'], 'a new library is read at once');
  const b = await call(routes, 'POST', '/api/admin/libraries', { body: { name: 'Home Movies', kind: 'show', paths: [tmp()] } });
  assert.equal(b.body.lid, 'home-movies-2');
  const m = await call(routes, 'POST', '/api/admin/libraries', { body: { name: 'Songs', kind: 'music', paths: [tmp()] } });
  assert.equal(m.body.kind, 'music');
  assert.deepEqual(ctx.pokes.at(-1).library.library, { name: 'Songs', kind: 'music' });
  assert.equal((await call(routes, 'POST', '/api/admin/libraries', { body: { name: 'Again', kind: 'movie', paths: [dir] } })).status, 409);
  assert.equal((await call(routes, 'GET', '/api/admin/libraries')).body.length, 3);

  const r = await call(routes, 'PUT', '/api/admin/libraries/home-movies', { body: { name: 'Films' } });
  assert.equal(r.body.name, 'Films');
  assert.equal(r.body.kind, 'movie');
  assert.deepEqual(ctx.pokes.at(-1).library.library, { name: 'Films', kind: 'movie' });

  const scans = ctx.calls.length;
  await call(routes, 'PUT', '/api/admin/libraries/home-movies', { body: { name: 'Films' } });
  assert.equal(ctx.calls.length, scans, 'a new name needs no scan');
  await call(routes, 'PUT', '/api/admin/libraries/home-movies', { body: { paths: [tmp()] } });
  assert.deepEqual(ctx.calls.at(-1), ['scan', 'home-movies']);
  assert.equal(ctx.calls.length, scans + 1);

  assert.equal((await call(routes, 'POST', '/api/admin/scan', { body: { lid: 'home-movies' } })).status, 200);
  assert.deepEqual(ctx.calls.at(-1), ['scan', 'home-movies']);
  assert.equal((await call(routes, 'POST', '/api/admin/scan', { body: { lid: 'nope' } })).status, 404);
  // the real scanner starts a moment after it was asked
  let running = false;
  ctx.scanner.status = () => ({ running });
  ctx.scanner.scan = async () => { await null; running = true; };
  assert.equal((await call(routes, 'POST', '/api/admin/scan', { body: {} })).body.running, true, 'not the state of the last scan');
  assert.equal((await call(routes, 'POST', '/api/admin/scan', { body: {} })).status, 409);
  assert.equal((await call(routes, 'GET', '/api/admin/scan')).body.running, true);

  ctx.db.prepare("INSERT INTO files (id, lid, path) VALUES (1, 'home-movies', '/x')").run();
  ctx.db.prepare("INSERT INTO file_items VALUES (1, 'abcdefgh')").run();
  ctx.db.prepare("INSERT INTO pushed (iid, lid, hash) VALUES ('abcdefgh', 'home-movies', 'h')").run();
  ctx.db.prepare("INSERT INTO art VALUES ('abcdefgh', 'poster', 't', '/p')").run();
  ctx.db.prepare("INSERT INTO settings VALUES ('like.home-movies', '{}'), ('was.home-movies', '{}'), ('gone.home-movies', '{}'), ('sent.home-movies', '[]'), ('pairs.home-movies', '{}'), ('moved.home-movies.abc', '{}'), ('moved.home-movies-2.abc', '{}')").run();
  assert.equal((await call(routes, 'DELETE', '/api/admin/libraries/home-movies')).status, 200);
  assert.deepEqual(ctx.pokes.at(-1), { 'drop-library': { lid: 'home-movies' } });
  for (const t of ['libraries', 'paths', 'files', 'file_items', 'pushed', 'art']) {
    const n = ctx.db.prepare(`SELECT count(*) AS n FROM ${t} WHERE ${t === 'libraries' || t === 'paths' ? "lid = 'home-movies'" : '1'}`).get().n;
    assert.equal(n, 0, t);
  }
  assert.equal(ctx.db.prepare("SELECT count(*) AS n FROM settings WHERE key IN ('like.home-movies', 'was.home-movies', 'gone.home-movies', 'sent.home-movies', 'pairs.home-movies', 'moved.home-movies.abc')").get().n, 0);
  assert.equal(ctx.db.prepare("SELECT count(*) AS n FROM settings WHERE key = 'moved.home-movies-2.abc'").get().n, 1, 'the moves of another library stay');
  assert.equal((await call(routes, 'GET', '/api/admin/libraries')).body.length, 2);
  assert.equal((await call(routes, 'DELETE', '/api/admin/libraries/home-movies')).status, 404);
});

test('a library only the agent knows can be given folders again, or removed', async () => {
  const lib = (lid, name, ship = '~fed') => ({ ref: `${ship}:${lid}`, ship, lid, name, kind: 'movie' });
  const { ctx, routes } = setup({
    libs: [lib('films', 'Films'), lib('old', 'Old'), lib('theirs', 'Theirs', '~pel')],
    items: [item('m0000001', { ref: '~fed:m0000001', lib: 'films' }), item('m0000002', { ref: '~fed:m0000002', lib: 'old' })],
  });
  const names = async () => (await call(routes, 'GET', '/api/admin/libraries')).body.map((l) => [l.lid, l.paths.length]);
  assert.deepEqual(await names(), [['films', 0], ['old', 0]]);
  const a = await call(routes, 'POST', '/api/admin/libraries', { body: { name: 'Films', kind: 'show', paths: [tmp()] } });
  assert.equal(a.body.lid, 'films-2', 'a library of another kind does not take over a lost one');

  assert.equal((await call(routes, 'PUT', '/api/admin/libraries/films', { body: { name: 'X' } })).status, 400, 'it needs folders');
  const r = await call(routes, 'PUT', '/api/admin/libraries/films', { body: { paths: [tmp()] } });
  assert.deepEqual([r.status, r.body.name, r.body.kind, r.body.paths.length], [200, 'Films', 'movie', 1]);
  assert.deepEqual(ctx.calls.at(-1), ['scan', 'films']);
  assert.deepEqual(ctx.db.prepare('SELECT iid, lid, hash FROM pushed').all().map((x) => ({ ...x })), [{ iid: 'm0000001', lid: 'films', hash: '' }], 'the scan will clean up');

  const same = setup({ libs: [lib('old', 'Old')], items: [item('m0000002', { ref: '~fed:m0000002', lib: 'old' })] });
  const again = await call(same.routes, 'POST', '/api/admin/libraries', { body: { name: 'Old', kind: 'movie', paths: [tmp()] } });
  assert.equal(again.body.lid, 'old', 'the same name and kind is the lost library');
  assert.equal(same.ctx.db.prepare('SELECT count(*) AS n FROM pushed').get().n, 1);

  assert.equal((await call(routes, 'DELETE', '/api/admin/libraries/old')).status, 200);
  assert.deepEqual(ctx.pokes.at(-1), { 'drop-library': { lid: 'old' } });
  assert.deepEqual(await names(), [['films-2', 1], ['films', 1]], 'gone, though the mirror still has it');
  assert.equal((await call(routes, 'DELETE', '/api/admin/libraries/theirs')).status, 404);
  ctx.mirror.libs = async () => { throw new Error('ship down'); };
  assert.equal((await names()).length, 2);
});

test('library fields are validated and a refused poke leaves nothing behind', async () => {
  const { ctx, routes } = setup();
  const dir = tmp();
  const file = join(dir, 'f.txt');
  writeFileSync(file, 'x');
  const post = (body) => call(routes, 'POST', '/api/admin/libraries', { body });
  for (const body of [
    null, {}, { name: '', kind: 'movie', paths: [dir] }, { name: 'x'.repeat(81), kind: 'movie', paths: [dir] },
    { name: 'A', kind: 'radio', paths: [dir] }, { name: 'A', kind: 'movie' }, { name: 'A', kind: 'movie', paths: [] },
    { name: 'A', kind: 'movie', paths: ['relative'] }, { name: 'A', kind: 'movie', paths: [dir + '/missing'] },
    { name: 'A', kind: 'movie', paths: [file] }, { name: 'A', kind: 'movie', paths: [dir + '\0x'] }, { name: 7, kind: 'movie', paths: [dir] },
  ]) assert.equal((await post(body)).status, 400, JSON.stringify(body));
  mkdirSync(join(dir, 'in'));
  ctx.db.prepare('INSERT INTO paths VALUES (?, ?)').run('other', join(dir, 'in'));
  assert.equal((await post({ name: 'A', kind: 'movie', paths: [dir] })).status, 409);
  ctx.db.prepare('UPDATE paths SET path = ?').run(dir);
  assert.equal((await post({ name: 'A', kind: 'movie', paths: [join(dir, 'in')] })).status, 409);
  ctx.db.prepare('DELETE FROM paths').run();
  ctx.nack = true;
  assert.equal((await post({ name: 'A', kind: 'movie', paths: [dir] })).status, 409);
  assert.equal(ctx.db.prepare('SELECT count(*) AS n FROM libraries').get().n, 0);
  assert.equal(ctx.db.prepare('SELECT count(*) AS n FROM paths').get().n, 0);
  assert.equal((await call(routes, 'PUT', '/api/admin/libraries/..%2Fx', { body: {} })).status, 404);
});

test('the folder picker lists directories only', async () => {
  const { routes } = setup();
  const dir = tmp();
  mkdirSync(join(dir, 'b'));
  mkdirSync(join(dir, 'a'));
  mkdirSync(join(dir, '.hidden'));
  writeFileSync(join(dir, 'file.mkv'), 'x');
  symlinkSync(join(dir, 'a'), join(dir, 'link'));
  symlinkSync(join(dir, 'file.mkv'), join(dir, 'filelink'));
  const r = await call(routes, 'GET', '/api/admin/folders?path=' + encodeURIComponent(dir));
  assert.deepEqual(r.body.dirs, ['a', 'b', 'link']);
  assert.equal(r.body.parent, join(dir, '..').replace(/\/$/, '') || '/');
  assert.equal((await call(routes, 'GET', '/api/admin/folders?path=' + encodeURIComponent(dir + '/file.mkv'))).status, 400);
  assert.equal((await call(routes, 'GET', '/api/admin/folders?path=relative')).status, 400);
  assert.equal((await call(routes, 'GET', '/api/admin/folders?path=%00')).status, 400);
  assert.equal((await call(routes, 'GET', '/api/admin/folders?path=/')).body.parent, null);
});

test('edits go to the agent and are validated', async () => {
  const { ctx, routes } = setup();
  const put = (id, body) => call(routes, 'PUT', '/api/admin/items/' + id, { body });
  assert.equal((await put('m0000001', { title: ' New ', rating: 'PG-13', labels: ['a', 'a', 'b'], year: 1999 })).status, 200);
  assert.deepEqual(ctx.pokes.at(-1), { edit: { iid: 'm0000001', edit: {
    title: 'New', sort: 'm0000001', year: 1999, rating: 'PG-13', labels: ['a', 'b'] } } });
  assert.equal((await put('m0000001', { labels: [] })).body.ok, true);
  assert.equal((await put('zzzzzzzz', { title: 'x' })).status, 404);
  assert.equal((await put('BAD', { title: 'x' })).status, 404);
  const n = ctx.pokes.length;
  for (const body of [null, [], { title: '' }, { title: 5 }, { year: 1.5 }, { year: 10 }, { rating: 'x'.repeat(25) }, { labels: 'a' }, { labels: [1] },
    { labels: Array(201).fill('a').map((a, i) => a + i) }, { genres: [''] }, { summary: 'x'.repeat(10001) }, { collections: {} }]) {
    assert.equal((await put('m0000001', body)).status, 400, JSON.stringify(body)?.slice(0, 40));
  }
  assert.equal(ctx.pokes.length, n);
});

test('an edit names only the fields of the request, so the agent keeps the rest, and null undoes one', async () => {
  const { ctx, routes } = setup();
  const put = async (body) => {
    assert.equal((await call(routes, 'PUT', '/api/admin/items/m0000001', { body })).status, 200);
    return ctx.pokes.at(-1).edit.edit;
  };
  assert.deepEqual(await put({ year: 1999 }), { year: 1999 });
  assert.deepEqual(await put({ rating: null }), { rating: null });
  assert.deepEqual(await put({ labels: [] }), { labels: [] });
  assert.deepEqual(await put({ title: null }), { title: null, sort: null }); // its place goes back with the title
});

test('what a scan can find can be saved again as an edit, and blocked by its label', async () => {
  const { ctx, routes } = setup();
  const tags = (t, n) => Array.from({ length: n }, (_, i) => `<${t}>${i} ${'long '.repeat(40)}</${t}>`).join('');
  const { title, year, rating, labels, genres, collections, summary } = parseNfo(`<movie><title>${'t'.repeat(400)}</title><year>1999</year>
    <mpaa>Not Rated Unrated Edition of 1999</mpaa>${tags('tag', 60)}${tags('genre', 30)}<set><name>${'s'.repeat(400)}</name></set><plot>${'p'.repeat(5000)}</plot></movie>`);
  assert.ok(labels[0].length > 90 && labels.length === 60);
  const r = await call(routes, 'PUT', '/api/admin/items/m0000001', { body: { title, year, rating, labels, genres, collections, summary } });
  assert.equal(r.status, 200, r.message);
  assert.deepEqual(ctx.pokes.at(-1).edit.edit.labels, labels);
  assert.equal((await call(routes, 'POST', '/api/admin/profiles', { body: { name: 'Kid', limits: { block: [labels[0]] } } })).status, 200);
});

test('profiles: create, change, pin, remove', async () => {
  const { ctx, routes } = setup();
  const post = (body) => call(routes, 'POST', '/api/admin/profiles', { body });
  const r = await post({ name: 'Little One', color: '#AABBCC', limits: { age: 7, libs: ['~fed:movies'], block: ['horror'] }, pin: '1234' });
  assert.equal(r.status, 200);
  assert.equal(r.body.id, 'little-one');
  assert.deepEqual(ctx.calls[0], ['dropProfile', 'little-one']); // nothing is left of an older one
  assert.deepEqual(ctx.pokes.at(-1), { profile: { pid: 'little-one', profile: {
    name: 'Little One', color: '#aabbcc', owner: false,
    limits: { libs: ['~fed:movies'], items: [], age: 7, unrated: false, allow: [], block: ['horror'], downloads: false, height: null, streams: null, until: null, folders: [] } } } });
  assert.deepEqual(ctx.calls.at(-1), ['setPin', 'little-one', '1234']);

  // A new profile is closed: no libraries.
  await post({ name: 'Closed' });
  assert.deepEqual(ctx.pokes.at(-1).profile.profile.limits.libs, []);

  // A change keeps what it does not name, and a missing pin is left alone.
  const n = ctx.calls.length;
  const put = await call(routes, 'PUT', '/api/admin/profiles/kid', { body: { name: 'Kid 2', limits: { age: 10 } } });
  assert.equal(put.body.name, 'Kid 2');
  assert.equal(ctx.pokes.at(-1).profile.profile.color, '#aabbcc');
  assert.equal(ctx.pokes.at(-1).profile.profile.limits.age, 10);
  // folders too, so a page that does not know them takes none away
  await call(routes, 'PUT', '/api/admin/profiles/kid', { body: { limits: { folders: ['aaaaaaaaaaa1', 'aaaaaaaaaaa1'] } } });
  assert.deepEqual(ctx.pokes.at(-1).profile.profile.limits.folders, ['aaaaaaaaaaa1']);
  assert.equal(ctx.calls.length, n);
  await call(routes, 'PUT', '/api/admin/profiles/kid', { body: { pin: null } });
  assert.deepEqual(ctx.calls.at(-1), ['setPin', 'kid', null]);

  assert.equal((await post({ id: 'kid', name: 'Again' })).status, 409);
  assert.equal((await post({ id: 'constructor', name: 'x' })).status, 200);
  assert.equal((await call(routes, 'PUT', '/api/admin/profiles/toString', { body: {} })).status, 404);
  assert.equal((await call(routes, 'PUT', '/api/admin/profiles/owner', { body: { owner: false } })).status, 400);
  assert.equal((await call(routes, 'DELETE', '/api/admin/profiles/owner')).status, 400);
  assert.equal((await call(routes, 'DELETE', '/api/admin/profiles/nobody')).status, 404);
  const gone = [];
  ctx.plays = { drop: (id) => gone.push(id) };
  ctx.auth.devices = () => [{ id: 'd1', profile: 'kid' }, { id: 'd2', profile: 'other' }];
  assert.equal((await call(routes, 'DELETE', '/api/admin/profiles/kid')).status, 200);
  assert.deepEqual(gone, ['d1'], 'what the profile was playing stops');
  assert.deepEqual(ctx.pokes.at(-1), { 'drop-profile': { pid: 'kid' } });
  assert.deepEqual(ctx.calls.at(-1), ['dropProfile', 'kid']);
});

test('profile fields are validated before anything happens', async () => {
  const { ctx, routes } = setup();
  const n = ctx.pokes.length;
  const ok = { name: 'A' };
  for (const body of [
    null, {}, { name: '' }, { name: 'a'.repeat(61) }, { ...ok, color: 'red' }, { ...ok, color: '#12345' }, { ...ok, owner: 'yes' },
    { ...ok, pin: 12 }, { ...ok, pin: '12' }, { ...ok, id: 'Bad Id' }, { ...ok, limits: 'x' },
    { ...ok, limits: { age: -1 } }, { ...ok, limits: { age: 1.5 } }, { ...ok, limits: { age: '13' } }, { ...ok, limits: { libs: ['movies'] } },
    { ...ok, limits: { libs: 'all' } }, { ...ok, limits: { items: ['~fed:x'] } }, { ...ok, limits: { unrated: 1 } }, { ...ok, limits: { allow: [''] } },
    { ...ok, limits: { block: [5] } }, { ...ok, limits: { downloads: 'no' } }, { ...ok, limits: { height: -5 } }, { ...ok, limits: { streams: 101 } },
    { ...ok, limits: { until: 'soon' } },
    { ...ok, limits: { folders: null } }, { ...ok, limits: { folders: ['aaaaaaaaaaa'] } }, { ...ok, limits: { folders: ['aaaaaaaaaaa1/'] } }, { ...ok, limits: { folders: [5] } },
    { ...ok, limits: { folders: Array(201).fill('aaaaaaaaaaa1') } },
  ]) assert.equal((await call(routes, 'POST', '/api/admin/profiles', { body })).status, 400, JSON.stringify(body));
  assert.equal(ctx.pokes.length, n);
  assert.equal(ctx.calls.length, 0);
});

test('profile list shows who has a pin', async () => {
  const { ctx, routes } = setup();
  ctx.db.prepare("INSERT INTO pins VALUES ('kid', 'h', 0, 0)").run();
  const r = (await call(routes, 'GET', '/api/admin/profiles')).body;
  assert.deepEqual(r.map((p) => [p.id, p.pin]), [['owner', false], ['kid', true]]);
  assert.ok(!JSON.stringify(r).includes('"h"'));
});

test('shares: set, change, preview and remove', async () => {
  const lim = { libs: ['~fed:movies'], items: [], age: 13, unrated: false, allow: [], block: [], downloads: false, height: 720, streams: 2, until: null, folders: ['aaaaaaaaaaa1'] };
  const { ctx, routes } = setup({ shares: { '~pel': { limits: lim, accepted: true, comet: false, since: 5 } } });
  assert.equal((await call(routes, 'GET', '/api/admin/shares')).body[0].ship, '~pel');
  await call(routes, 'PUT', '/api/admin/shares/~pel', { body: { limits: { age: 16 } } });
  assert.deepEqual(ctx.pokes.at(-1), { share: { ship: '~pel', limits: { ...lim, age: 16 }, comet: false } });
  await call(routes, 'PUT', '/api/admin/shares/~new-ship', { body: { comet: true } });
  assert.equal(ctx.pokes.at(-1).share.comet, true);
  assert.deepEqual(ctx.pokes.at(-1).share.limits.libs, []);
  const comet = '~dasrul-nimpet-tarlyn-marfen--ricnex-sorsep-lanlev-dibwyt';
  await call(routes, 'PUT', '/api/admin/shares/' + comet, { body: { comet: true } });
  assert.equal(ctx.pokes.at(-1).share.ship, comet);
  for (const [u, b] of [['/api/admin/shares/~fed', {}], ['/api/admin/shares/pel', {}], ['/api/admin/shares/~Pel', {}], ['/api/admin/shares/~pel', { comet: 'x' }], ['/api/admin/shares/~pel', { limits: { age: 'x' } }]]) {
    assert.equal((await call(routes, 'PUT', u, { body: b })).status, 400, u);
  }
  ctx.preview = ['~fed:m0000001', '~fed:gone0000'];
  const pv = (await call(routes, 'GET', '/api/admin/shares/~pel/preview')).body;
  assert.deepEqual([pv.total, pv.items[0].id], [1, 'm0000001']);
  assert.equal((await call(routes, 'GET', '/api/admin/shares/..%2F..%2Fx/preview')).status, 400);
  await call(routes, 'DELETE', '/api/admin/shares/~pel');
  assert.deepEqual(ctx.pokes.at(-1), { unshare: { ship: '~pel' } });
});

test('a preview lists a show once, and an episode alone only without its show', async () => {
  const items = [item('show0001', { kind: 'show' }), item('seas0001', { kind: 'season', parent: 'show0001' }), item('epis0001', { kind: 'episode', parent: 'seas0001' })];
  const { ctx, routes } = setup({ items });
  const see = async (...ids) => {
    ctx.preview = ids.map((i) => `~fed:${i}`);
    const { total, items: got } = (await call(routes, 'GET', '/api/admin/shares/~pel/preview')).body;
    return [total, got.map((c) => c.id).join()];
  };
  assert.deepEqual(await see('show0001', 'seas0001', 'epis0001'), [1, 'show0001']);
  assert.deepEqual(await see('epis0001'), [1, 'epis0001']);
});

test('friends accept or leave', async () => {
  const { ctx, routes } = setup();
  await call(routes, 'POST', '/api/admin/friends/~pel', { body: { accept: true } });
  await call(routes, 'POST', '/api/admin/friends/~pel', { body: { accept: false } });
  assert.deepEqual(ctx.pokes, [{ accept: { ship: '~pel' } }, { leave: { ship: '~pel' } }]);
  assert.equal((await call(routes, 'POST', '/api/admin/friends/~pel', { body: { accept: 'yes' } })).status, 400);
  assert.equal((await call(routes, 'POST', '/api/admin/friends/x', { body: { accept: true } })).status, 400);
  assert.deepEqual((await call(routes, 'GET', '/api/admin/friends')).body, []);
});

test('devices: approve a pairing code and remove a device', async () => {
  const { ctx, routes } = setup();
  const pair = (body) => call(routes, 'POST', '/api/admin/pair', { body });
  assert.equal((await pair({ code: 'k7q2mx', name: 'Tablet', profiles: ['kid'] })).status, 200);
  assert.deepEqual(ctx.calls.at(-1), ['approve', 'k7q2mx', { name: 'Tablet', profiles: ['kid'] }]);
  const n = ctx.calls.length;
  for (const body of [{ code: 'K7Q2M', name: 'T', profiles: ['kid'] }, { code: 'K7Q2MX', name: '', profiles: ['kid'] }, { code: 'K7Q2MX', name: 'T', profiles: [] },
    { code: 'K7Q2MX', name: 'T', profiles: ['ghost'] }, { code: 'K7Q2MX', name: 'T', profiles: ['owner'] }, { code: 'K7Q2MX', name: 'T', profiles: 'kid' }, { code: 'K7Q2MX', name: 'T', profiles: ['constructor'] }]) {
    assert.equal((await pair(body)).status, 400, JSON.stringify(body));
  }
  assert.equal(ctx.calls.length, n);
  ctx.auth.approve = () => { throw Object.assign(new Error('none'), { status: 404, error: 'missing' }); };
  assert.equal((await pair({ code: 'K7Q2MX', name: 'T', profiles: ['kid'] })).status, 404);
  assert.deepEqual((await call(routes, 'GET', '/api/admin/devices')).body, []);
  const gone = [];
  ctx.plays = { drop: (id) => gone.push(id) };
  await call(routes, 'DELETE', '/api/admin/devices/abc_123');
  assert.deepEqual(ctx.calls.at(-1), ['remove', 'abc_123']);
  assert.deepEqual(gone, ['abc_123'], 'its streams are closed');
  assert.equal((await call(routes, 'DELETE', '/api/admin/devices/a%20b')).status, 404);
});

test('streams: friends are stopped with a poke, local ones through plays', async () => {
  const { ctx, routes } = setup({ streams: [{ ship: '~pel', sid: 's1', iid: 'x', what: 'play', since: 1, last: 2 }] });
  const stopped = [];
  ctx.plays = { list: () => [{ id: 'p9', ref: '~fed:m0000001', pid: 'kid', mode: 'remux', since: 3, path: '/secret/file.mkv' }], stop: (id) => stopped.push(id) };
  const s = (await call(routes, 'GET', '/api/admin/streams')).body;
  assert.deepEqual(s.map((x) => x.id), ['p9', '~pel:s1']);
  assert.ok(!JSON.stringify(s).includes('secret'));
  await call(routes, 'DELETE', '/api/admin/streams/~pel:s1');
  assert.deepEqual(ctx.pokes.at(-1), { stop: { ship: '~pel', sid: 's1' } });
  await call(routes, 'DELETE', '/api/admin/streams/p9');
  assert.deepEqual(stopped, ['p9']);
  assert.equal((await call(routes, 'DELETE', '/api/admin/streams/a%20b')).status, 404);
});

test('settings have defaults, validate, and never show the key', async () => {
  const { ctx, routes } = setup();
  ctx.config.tmdbKey = 'SECRETKEY';
  const g = (await call(routes, 'GET', '/api/admin/settings')).body;
  assert.deepEqual(g, { cacheGiB: 20, encoder: 'auto', tmdb: false, tmdbKey: true });
  const p = await call(routes, 'PUT', '/api/admin/settings', { body: { cacheGiB: 5, encoder: 'vaapi', tmdb: true } });
  assert.deepEqual(p.body, { cacheGiB: 5, encoder: 'vaapi', tmdb: true, tmdbKey: true });
  assert.ok(!JSON.stringify(p.body).includes('SECRETKEY'));
  const scans = () => ctx.calls.filter((c) => c[0] === 'scan').length;
  assert.equal(scans(), 1, 'switching the lookup on starts a scan');
  await call(routes, 'PUT', '/api/admin/settings', { body: { cacheGiB: 6, tmdb: true } });
  assert.equal(scans(), 1, 'saving it again does not');
  await call(routes, 'PUT', '/api/admin/settings', { body: { tmdb: false } });
  assert.equal(scans(), 2, 'switching it off does');
  const n = ctx.db.prepare('SELECT count(*) AS n FROM settings').get().n;
  for (const body of [null, { cacheGiB: 0 }, { cacheGiB: 'big' }, { cacheGiB: 1.5 }, { cacheGiB: '' }, { cacheGiB: true }, { encoder: 'rm -rf' }, { tmdb: 'yes' }]) {
    assert.equal((await call(routes, 'PUT', '/api/admin/settings', { body })).status, 400, JSON.stringify(body));
  }
  assert.equal(ctx.db.prepare('SELECT count(*) AS n FROM settings').get().n, n);
});

test('status reports the ship and tolerates missing parts', async () => {
  const { ctx, routes } = setup();
  ctx.ship.scry = async () => { throw new Error('no agent'); };
  ctx.wire = { check: async () => 'no-wire' };
  const s = (await call(routes, 'GET', '/api/admin/status')).body;
  assert.equal(s.wire, 'no-wire');
  assert.deepEqual([s.ship, s.agent, s.encoder, s.disk, s.cache.bytes], [{ name: '~fed', up: true }, null, 'auto', null, 0]);
  ctx.ship.up = false;
  assert.equal((await call(routes, 'GET', '/api/admin/shares')).status, 503);
});

test('a new title moves an item to its new place', async () => {
  const { ctx, routes } = setup({ items: [
    item('m0000001', { ref: '~fed:m0000001', title: 'The Harbor', sort: 'harbor' }),
    item('e0000002', { ref: '~fed:e0000002', kind: 'episode', index: 2, title: 'Old', sort: '00002 old' }),
    item('m0000003', { ref: '~fed:m0000003', title: 'Alien Two', sort: 'aliens 02' }),
  ] });
  const sort = async (id, body) => { assert.equal((await call(routes, 'PUT', '/api/admin/items/' + id, { body })).status, 200); return ctx.pokes.at(-1).edit.edit.sort; };
  assert.equal(await sort('m0000001', { title: 'A Lighthouse' }), 'lighthouse');
  assert.equal(await sort('m0000001', { title: 'The Harbor' }), 'harbor');
  assert.equal(await sort('e0000002', { title: 'New' }), '00002 new');
  assert.equal(await sort('m0000003', { title: 'Another' }), 'aliens 02', 'a place that was chosen stays');
  assert.equal(await sort('m0000001', { title: 'B', sort: 'zz' }), 'zz');
  assert.equal(await sort('m0000001', { labels: [] }), undefined, 'the agent keeps the place it has');
});

test('profiles whose names give the same id are two profiles', async () => {
  const p = { name: 'x', color: '#aabbcc', owner: false, limits: {} };
  const { ctx, routes } = setup({ profiles: { owner: { ...p, owner: true }, zoe: p, profile: p } });
  for (const [name, pid] of [['Zo\u00eb', 'zoe-2'], ['\u041c\u0430\u0448\u0430', 'profile-2']]) {
    assert.equal((await call(routes, 'POST', '/api/admin/profiles', { body: { name, color: '#aabbcc' } })).status, 200);
    assert.equal(ctx.pokes.at(-1).profile.pid, pid);
  }
  assert.equal((await call(routes, 'POST', '/api/admin/profiles', { body: { id: 'zoe', name: 'Z', color: '#aabbcc' } })).status, 409);
});

test('a comet needs the switch, and the owner is told so', async () => {
  const { ctx, routes } = setup();
  const r = await call(routes, 'PUT', '/api/admin/shares/~dasrul-nimpet-tarlyn-marfen--ricnex-sorsep-lanlev-dibwyt', { body: {} });
  assert.equal(r.status, 400);
  assert.match(r.message, /comet/);
  assert.equal(ctx.pokes.length, 0);
});

test('F17 a pin keeps its spaces, so it is checked as it was typed', async () => {
  const { ctx, routes } = setup();
  const r = await call(routes, 'PUT', '/api/admin/profiles/kid', { body: { pin: ' 1234 ' } });
  assert.equal(r.status, 200);
  assert.deepEqual(ctx.calls.at(-1), ['setPin', 'kid', ' 1234 ']);
  assert.equal((await call(routes, 'PUT', '/api/admin/profiles/kid', { body: { pin: '    ' } })).status, 400);
  assert.equal((await call(routes, 'PUT', '/api/admin/profiles/kid', { body: { pin: 'abc' } })).status, 400);
  assert.equal((await call(routes, 'PUT', '/api/admin/profiles/kid', { body: { pin: '   a' } })).status, 400, 'spaces do not count toward the four');
});

test('F43 two folders of one library may not hold each other', async () => {
  const { routes } = setup();
  const dir = tmp();
  const inner = join(dir, 'Sci-fi');
  mkdirSync(inner);
  const r = await call(routes, 'POST', '/api/admin/libraries', { body: { name: 'Shows', kind: 'show', paths: [dir, inner] } });
  assert.equal(r.status, 409);
  const sibling = join(dir, 'Sci-fi-2');
  mkdirSync(sibling);
  assert.equal((await call(routes, 'POST', '/api/admin/libraries', { body: { name: 'Shows', kind: 'show', paths: [inner, sibling] } })).status, 200);
});
