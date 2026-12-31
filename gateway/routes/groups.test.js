import assert from 'node:assert/strict';
import { test } from 'node:test';
import { call, item, makeCtx } from '../routes-testkit.js';
import groups from './groups.js';

const G = (n) => 'g'.repeat(11) + n;
const F = (n) => 'f'.repeat(11) + n;
const kids = { name: 'Kids', pids: ['kid'], ships: ['~pel'], libs: ['~fed:movies'], folders: [F('a')], age: 10, unrated: false, block: ['gore'] };

function setup(stored = { [G('a')]: kids }) {
  const ctx = makeCtx({
    items: [item('m0000001', { title: 'Film' })], visible: { owner: new Set(['~fed:m0000001']) },
    libs: [{ ref: '~fed:movies', ship: '~fed', lid: 'movies', name: 'Movies', kind: 'movie' }, { ref: '~pel:films', ship: '~pel', lid: 'films', name: 'F', kind: 'movie' }],
    profiles: { owner: { owner: true }, kid: { owner: false }, teen: { owner: false } }, shares: { '~pel': { limits: {} } },
  });
  const old = ctx.ship.scry;
  ctx.ship.scry = async (p) => (p === '/access'
    ? { folders: { [F('a')]: { name: 'A', parent: null, items: ['~fed:m0000001', '~fed:gone0000'] } }, groups: stored, profiles: { kid: { items: [] } }, ships: {} }
    : old(p));
  return { ctx, routes: groups(ctx) };
}

test('every route is owner only', () => {
  for (const [, p, need] of setup().routes) assert.ok(p.startsWith('/api/admin/') && need === 'owner', p);
});

test('make, change and delete a group', async () => {
  const { ctx, routes } = setup();
  const a = await call(routes, 'POST', '/api/admin/groups', { body: { ...kids, name: ' Teens ', pids: ['teen', 'teen'], age: 15 } });
  assert.equal(a.status, 200);
  assert.match(a.body.gid, /^[a-z0-9]{12}$/);
  assert.deepEqual(ctx.pokes.at(-1), { group: { gid: a.body.gid, group: { ...kids, name: 'Teens', pids: ['teen'], age: 15 } } });
  const b = await call(routes, 'POST', '/api/admin/groups', { body: { name: 'Empty' } });
  assert.deepEqual(ctx.pokes.at(-1).group.group, { name: 'Empty', pids: [], ships: [], libs: [], folders: [], age: null, unrated: false, block: [] });
  assert.equal(b.status, 200);
  const c = await call(routes, 'PUT', '/api/admin/groups/' + G('a'), { body: { age: null } });
  assert.deepEqual(ctx.pokes.at(-1), { group: { gid: G('a'), group: { ...kids, age: null } } }, 'the rest is kept');
  assert.equal(c.status, 200);
  assert.equal((await call(routes, 'DELETE', '/api/admin/groups/' + G('a'))).status, 200);
  assert.deepEqual(ctx.pokes.at(-1), { 'drop-group': { gid: G('a') } });
  const l = await call(routes, 'GET', '/api/admin/groups');
  assert.deepEqual(l.body.map((g) => g.gid), [G('a')]);
});

test('a group is checked before it is sent', async () => {
  const { ctx, routes } = setup();
  const bads = [
    {}, { name: '' }, { name: 'x'.repeat(101) },
    { name: 'g', pids: ['owner'] }, // an owner cannot be in a group
    { name: 'g', pids: ['nobody'] }, { name: 'g', pids: ['constructor'] }, { name: 'g', pids: ['__proto__'] }, { name: 'g', pids: ['toString'] }, { name: 'g', pids: 'kid' }, { name: 'g', pids: Array.from({ length: 201 }, (_, i) => 'p' + i) },
    { name: 'g', ships: ['~nec'] }, { name: 'g', ships: ['pel'] }, // a ship needs a share
    { name: 'g', libs: ['~fed:none'] }, { name: 'g', libs: ['x'] },
    { name: 'g', folders: [F('z')] }, { name: 'g', folders: ['x'] },
    { name: 'g', age: -1 }, { name: 'g', age: '9' }, { name: 'g', age: 100 }, { name: 'g', unrated: 1 },
    { name: 'g', block: [''] }, { name: 'g', block: ['x'.repeat(101)] }, { name: 'g', block: Array.from({ length: 101 }, (_, i) => 'l' + i) },
  ];
  for (const body of bads) assert.equal((await call(routes, 'POST', '/api/admin/groups', { body })).status, 400, JSON.stringify(body).slice(0, 60));
  assert.equal((await call(routes, 'POST', '/api/admin/groups', { body: [] })).status, 400);
  assert.equal((await call(routes, 'PUT', '/api/admin/groups/' + G('a'), { body: { pids: ['owner'] } })).status, 400);
  assert.equal((await call(routes, 'PUT', '/api/admin/groups/' + G('b'), { body: { age: 3 } })).status, 404);
  assert.equal((await call(routes, 'PUT', '/api/admin/groups/nope', { body: { age: 3 } })).status, 404);
  assert.equal((await call(routes, 'DELETE', '/api/admin/groups/' + G('b'))).status, 404);
  assert.equal(ctx.pokes.length, 0);
});

test('a hundred groups is the most', async () => {
  const stored = Object.fromEntries(Array.from({ length: 100 }, (_, i) => ['x'.repeat(10) + String(i).padStart(2, '0'), kids]));
  const { routes } = setup(stored);
  assert.equal((await call(routes, 'POST', '/api/admin/groups', { body: { name: 'one more' } })).status, 409);
});

test('access names the titles of the folders, and only those', async () => {
  const { routes } = setup();
  const r = await call(routes, 'GET', '/api/admin/access');
  assert.deepEqual(r.body.titles, { '~fed:m0000001': { title: 'Film', lib: '~fed:movies', kind: 'movie' } });
  assert.ok(r.body.folders && r.body.groups && r.body.profiles && r.body.ships);
});

test('access can be asked about more titles, and only of the right shape', async () => {
  const { routes } = setup();
  const r = await call(routes, 'GET', '/api/admin/access?refs=~fed:m0000001,~fed:nothere00');
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.body.titles), ['~fed:m0000001']);
  assert.equal((await call(routes, 'GET', '/api/admin/access?refs=nonsense')).status, 400);
  assert.equal((await call(routes, 'GET', '/api/admin/access?refs=' + Array(201).fill('~fed:m0000001').join(','))).status, 400);
});
