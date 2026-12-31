import assert from 'node:assert/strict';
import { test } from 'node:test';
import { call, item, makeCtx } from '../routes-testkit.js';
import folders from './folders.js';

const F = (n) => 'f'.repeat(11) + n; // a folder id
const ref = (i) => `~fed:m${String(i).padStart(7, '0')}`;
const films = Array.from({ length: 450 }, (_, i) => item(`m${String(i).padStart(7, '0')}`, { title: `Film ${i}`, art: i < 6 ? { poster: 'abc123' + i } : {} }));
const row = (fid, name, parent, refs) => ({ fid, name, parent, refs: new Set(refs) });

function setup({ stored = {}, rows = {}, hidden = [] } = {}) {
  const all = new Set(films.map((f) => `~fed:${f.id}`));
  for (const h of hidden) all.delete(h);
  const ctx = makeCtx({
    items: films, folders: rows, visible: { owner: all, kid: new Set([ref(0), ref(1), ref(2)]) },
    profiles: { owner: { owner: true }, kid: { owner: false } },
  });
  const old = ctx.ship.scry;
  ctx.ship.scry = async (p) => (p === '/access' ? { folders: stored, groups: {}, profiles: {}, ships: {} } : old(p));
  return { ctx, routes: folders(ctx) };
}
const kid = { pid: 'kid', owner: false };

test('only the list is for profiles, every change is for the owner', () => {
  const { routes } = setup();
  const need = Object.fromEntries(routes.map(([m, p, n]) => [`${m} ${p}`, n]));
  assert.deepEqual(need, {
    'GET /api/folders': 'profile', 'POST /api/folders': 'owner', 'PUT /api/folders/:fid': 'owner',
    'DELETE /api/folders/:fid': 'owner', 'POST /api/folders/:fid/items': 'owner',
  });
});

test('the list counts and shows only titles that this profile may see', async () => {
  const rows = { kid: [row(F('a'), 'Cozy', null, [ref(0), ref(300)]), row(F('b'), 'Inner', F('a'), [ref(1), ref(301)])] };
  const { routes } = setup({ rows });
  const r = await call(routes, 'GET', '/api/folders', { who: kid });
  // ref(300) is in the folder but not visible to the kid: not counted, no poster
  assert.deepEqual(r.body.map((f) => [f.name, f.count]), [['Cozy', 2], ['Inner', 1]]);
  assert.deepEqual(r.body[0].art, ['/api/art/~fed:m0000000/poster/abc1230', '/api/art/~fed:m0000001/poster/abc1231']);
  assert.ok(!JSON.stringify(r.body).includes('m0000300'));
});

test('a folder with only hidden titles still gives no hint of them', async () => {
  const rows = { kid: [row(F('a'), 'Odd', null, [ref(300), ref(301)])] };
  const { routes } = setup({ rows });
  const r = await call(routes, 'GET', '/api/folders', { who: kid });
  assert.equal(r.body[0].count, 0);
  assert.deepEqual(r.body[0].art, []);
});

test('ref says whether the title is in each folder, for visible titles only', async () => {
  const rows = { kid: [row(F('a'), 'A', null, [ref(0), ref(300)]), row(F('b'), 'B', null, [ref(1)])] };
  const { routes } = setup({ rows });
  const has = async (r) => (await call(routes, 'GET', `/api/folders?ref=${r}`, { who: kid })).body.map((f) => f.has);
  assert.deepEqual(await has(ref(0)), [true, false]);
  assert.deepEqual(await has(ref(300)), [false, false], 'a hidden title is in no folder');
  assert.equal((await call(routes, 'GET', '/api/folders?ref=x', { who: kid })).status, 400);
});

test('make a folder', async () => {
  const { ctx, routes } = setup({ stored: { [F('a')]: { name: 'A', parent: null, items: [] } } });
  const r = await call(routes, 'POST', '/api/folders', { body: { name: '  Kids ', parent: F('a') } });
  assert.equal(r.status, 200);
  assert.match(r.body.fid, /^[a-z0-9]{12}$/);
  assert.deepEqual(ctx.pokes.at(-1), { folder: { fid: r.body.fid, name: 'Kids', parent: F('a') } });
  const top = await call(routes, 'POST', '/api/folders', { body: { name: 'Top' } });
  assert.equal(top.body.parent, null);
  for (const body of [{}, { name: '' }, { name: ' ' }, { name: 'x'.repeat(101) }, { name: 5 }, { name: 'a', parent: F('z') }, { name: 'a', parent: 'nope' }, { name: 'a', parent: 7 }, []]) {
    assert.equal((await call(routes, 'POST', '/api/folders', { body })).status, 400, JSON.stringify(body));
  }
  assert.equal(ctx.pokes.length, 2);
});

test('folders go 8 levels deep and no deeper', async () => {
  const stored = {};
  for (let i = 1; i <= 8; i++) stored[F(i)] = { name: 'L' + i, parent: i > 1 ? F(i - 1) : null, items: [] };
  const { ctx, routes } = setup({ stored });
  assert.equal((await call(routes, 'POST', '/api/folders', { body: { name: 'x', parent: F(8) } })).status, 409);
  assert.equal((await call(routes, 'POST', '/api/folders', { body: { name: 'x', parent: F(7) } })).status, 200);
  // moving the whole tree under a folder of its own would make it 9 deep
  stored[F('t')] = { name: 'T', parent: null, items: [] };
  assert.equal((await call(routes, 'PUT', '/api/folders/' + F(1), { body: { parent: F('t') } })).status, 409);
  assert.equal(ctx.pokes.length, 1);
});

test('rename and move keep what is not sent, and refuse a loop', async () => {
  const stored = { [F('a')]: { name: 'A', parent: null, items: [] }, [F('b')]: { name: 'B', parent: F('a'), items: [] }, [F('c')]: { name: 'C', parent: F('b'), items: [] } };
  const { ctx, routes } = setup({ stored });
  await call(routes, 'PUT', '/api/folders/' + F('b'), { body: { name: 'Bee' } });
  assert.deepEqual(ctx.pokes.at(-1), { folder: { fid: F('b'), name: 'Bee', parent: F('a') } });
  await call(routes, 'PUT', '/api/folders/' + F('b'), { body: { parent: null } });
  assert.deepEqual(ctx.pokes.at(-1), { folder: { fid: F('b'), name: 'B', parent: null } });
  const n = ctx.pokes.length;
  for (const p of [F('a'), F('b'), F('c')]) assert.equal((await call(routes, 'PUT', '/api/folders/' + F('a'), { body: { parent: p } })).status, 400, 'into itself or below');
  assert.equal((await call(routes, 'PUT', '/api/folders/' + F('zz'), { body: { name: 'x' } })).status, 404);
  assert.equal((await call(routes, 'PUT', '/api/folders/nope', { body: { name: 'x' } })).status, 404);
  assert.equal(ctx.pokes.length, n);
});

test('delete a folder', async () => {
  const { ctx, routes } = setup({ stored: { [F('a')]: { name: 'A', parent: null, items: [] } } });
  assert.equal((await call(routes, 'DELETE', '/api/folders/' + F('a'))).status, 200);
  assert.deepEqual(ctx.pokes.at(-1), { 'drop-folder': { fid: F('a') } });
  assert.equal((await call(routes, 'DELETE', '/api/folders/' + F('b'))).status, 404);
  assert.equal(ctx.pokes.length, 1);
});

test('titles go in and out, in pokes of 200', async () => {
  const stored = { [F('a')]: { name: 'A', parent: null, items: [ref(449)] } };
  const { ctx, routes } = setup({ stored });
  const add = films.slice(0, 350).map((f) => `~fed:${f.id}`);
  const r = await call(routes, 'POST', `/api/folders/${F('a')}/items`, { body: { add, del: [ref(449), '~pel:abcdefgh'] } });
  assert.equal(r.status, 200);
  assert.deepEqual(ctx.pokes.map((p) => p['folder-items'].add.length + p['folder-items'].del.length), [200, 152]);
  assert.deepEqual(ctx.pokes.flatMap((p) => p['folder-items'].add), add);
  assert.deepEqual(ctx.pokes.flatMap((p) => p['folder-items'].del), [ref(449), '~pel:abcdefgh']);
});

test('a title that may not be seen or is not a title of a folder is refused whole', async () => {
  const stored = { [F('a')]: { name: 'A', parent: null, items: [] } };
  const ep = item('e0000001', { kind: 'episode', parent: 'm0000000' });
  const { ctx, routes } = setup({ stored, hidden: [ref(5)] });
  ctx.mirror.all = async () => [...films, ep];
  const post = (add) => call(routes, 'POST', `/api/folders/${F('a')}/items`, { body: { add } });
  assert.equal((await post([ref(1), ref(5)])).status, 404, 'hidden');
  const named = await post([ref(1), ref(5), '~fed:zzzzzzzz', ref(2)]);
  assert.deepEqual([named.error, named.refs], ['missing', [ref(5), '~fed:zzzzzzzz']], 'the answer names them, and does not tell them apart');
  assert.equal((await post([ref(1), '~fed:zzzzzzzz'])).status, 404, 'unknown');
  assert.equal((await post(['~fed:e0000001'])).status, 404, 'an episode that is not visible');
  for (const body of [{}, { add: [] }, { add: 'x' }, { add: ['nope'] }, { del: [1] }]) {
    assert.equal((await call(routes, 'POST', `/api/folders/${F('a')}/items`, { body })).status, 400, JSON.stringify(body));
  }
  assert.equal((await call(routes, 'POST', `/api/folders/${F('b')}/items`, { body: { add: [ref(1)] } })).status, 404);
  assert.equal(ctx.pokes.length, 0, 'nothing was sent');
});

test('only films, shows, artists and albums are filed', async () => {
  const stored = { [F('a')]: { name: 'A', parent: null, items: [] } };
  const ep = item('e0000001', { kind: 'episode', parent: 'm0000000' });
  const { ctx, routes } = setup({ stored });
  ctx.mirror.all = async () => [...films, ep];
  ctx.mirror.visible = async () => new Set(['~fed:e0000001', ref(1)]);
  assert.equal((await call(routes, 'POST', `/api/folders/${F('a')}/items`, { body: { add: ['~fed:e0000001'] } })).status, 400);
  assert.equal(ctx.pokes.length, 0);
});

test('a refusal by the agent is told, and a stopped ship too', async () => {
  const { ctx, routes } = setup({ stored: { [F('a')]: { name: 'A', parent: null, items: [] } } });
  ctx.nack = true;
  assert.equal((await call(routes, 'DELETE', '/api/folders/' + F('a'))).status, 409);
  ctx.nack = false;
  ctx.ship.up = false;
  assert.equal((await call(routes, 'DELETE', '/api/folders/' + F('a'))).status, 503);
});

test('when a later poke fails, the answer says which titles went in and which did not', async () => {
  const stored = { [F('a')]: { name: 'A', parent: null, items: [] } };
  const { ctx, routes } = setup({ stored });
  const first = ctx.ship.poke;
  ctx.ship.poke = async (a) => { if (ctx.pokes.length >= 1) throw new Error('nack'); return first(a); };
  const add = films.slice(0, 201).map((f) => `~fed:${f.id}`);
  const r = await call(routes, 'POST', `/api/folders/${F('a')}/items`, { body: { add } });
  assert.equal(r.status, 409);
  assert.equal(r.error, 'partial');
  assert.match(r.message, /Done: Film 0, Film 1, Film 2, Film 3, Film 4, 195 more\. Not done: Film 200\./);
  // a first poke that fails changes nothing, and says only that
  ctx.pokes.length = 0;
  ctx.ship.poke = async () => { throw new Error('nack'); };
  assert.equal((await call(routes, 'POST', `/api/folders/${F('a')}/items`, { body: { add } })).error, 'refused');
});

test('a poke of unknown outcome is not called refused, and the answer counts what went in', async () => {
  const stored = { [F('a')]: { name: 'A', parent: null, items: [] } };
  const { ctx, routes } = setup({ stored });
  const first = ctx.ship.poke;
  const unknown = () => Object.assign(new Error('timeout'), { code: 'unknown' });
  ctx.ship.poke = async (a) => { if (ctx.pokes.length >= 1) throw unknown(); return first(a); };
  const add = films.slice(0, 450).map((f) => `~fed:${f.id}`);
  const r = await call(routes, 'POST', `/api/folders/${F('a')}/items`, { body: { add } });
  assert.equal(r.error, 'partial');
  assert.match(r.message, /200 of 450 went in\./);
  assert.match(r.message, /Not known, the ship may have applied them: Film 200, /);
  assert.match(r.message, /Not done: Film 400, /);
  // the first poke of all is unknown: the plain answer says the change may be in
  ctx.pokes.length = 0;
  ctx.ship.poke = async () => { throw unknown(); };
  const p = await call(routes, 'POST', `/api/folders/${F('a')}/items`, { body: { add } });
  assert.equal(p.error, 'unknown');
  assert.match(p.message, /may have applied/);
});
