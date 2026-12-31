import assert from 'node:assert/strict';
import { test } from 'node:test';
import { call, item, makeCtx } from './routes-testkit.js';
import edit from './routes/edit.js';

const F = (n) => 'f'.repeat(11) + n;
const G = (n) => 'g'.repeat(11) + n;
const asked = (p) => JSON.parse(Buffer.from(p.slice('/would/'.length), 'hex').reverse().toString());
const none = { count: 0, refs: [] };

function setup(n = 3) {
  const items = Array.from({ length: n }, (_, i) => item('m' + String(i + 1).padStart(7, '0'), { title: 'T' + i }));
  const ctx = makeCtx({
    items, visible: { owner: new Set(items.map((i) => '~fed:' + i.id)) },
    libs: [{ ref: '~fed:movies', ship: '~fed', lid: 'movies', name: 'Movies', kind: 'movie' }],
    profiles: { owner: { name: 'O', color: '#111111', owner: true, limits: {} }, kid: { name: 'Kid', color: '#222222', owner: false, limits: { age: 8 } } },
    shares: { '~pel': { limits: {}, comet: false } },
  });
  const old = ctx.ship.scry;
  const seen = [];
  ctx.ship.scry = async (p) => {
    if (p === '/access') return { folders: { [F('a')]: { name: 'A', parent: null, items: [] } }, groups: { [G('a')]: { name: 'G', pids: [], ships: [], libs: [], folders: [], age: null, unrated: false, block: [] } }, profiles: {}, ships: {} };
    if (p.startsWith('/would/')) { seen.push(asked(p)); return { profiles: { kid: { gain: { count: 1, refs: ['~fed:' + items[0].id] }, lose: none } }, ships: {} }; }
    return old(p);
  };
  return { ctx, routes: edit(ctx), seen, ref: (i) => '~fed:' + items[i].id };
}
const would = (routes, actions, who) => call(routes, 'POST', '/api/admin/would', { body: { actions }, who });

test('actions are asked in order, each as its own route would check it, with the caller naming new ids', async () => {
  const { ctx, routes, seen, ref } = setup();
  const r = await would(routes, [
    { folder: { fid: F('b'), name: ' New ', parent: F('a') } },
    { 'folder-items': { fid: F('b'), add: [ref(0)], del: [] } },
    { group: { gid: G('a'), group: { folders: [F('b')], age: 12 } } },
    { profile: { pid: 'kid', profile: { limits: { age: null } } } },
    { share: { ship: '~pel', limits: { age: 6 } } },
    { unshare: { ship: '~pel' } },
    { 'drop-group': { gid: G('a') } },
  ]);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.profiles.kid.gain.titles, [{ ref: ref(0), title: 'T0' }]);
  const a = seen[0];
  assert.deepEqual(a.map((x) => Object.keys(x)[0]), ['folder', 'folder-items', 'group', 'profile', 'share', 'unshare', 'drop-group']);
  assert.deepEqual(a[0], { folder: { fid: F('b'), name: 'New', parent: F('a') } });
  assert.equal(a[2].group.group.age, 12);
  assert.equal(a[2].group.group.name, 'G', 'a group change keeps the fields it does not name');
  assert.equal(a[3].profile.profile.limits.age, null);
  assert.equal(a[3].profile.profile.name, 'Kid');
  assert.equal(ctx.pokes.length, 0, 'asking changes nothing');
});

test('a grant of a folder is judged against the folders as the list leaves them, so its order matters', async () => {
  const { routes, seen } = setup();
  const give = { group: { gid: G('a'), group: { folders: [F('b')] } } };
  // the folder is made after the grant: that is not a folder yet
  assert.equal((await would(routes, [give, { folder: { fid: F('b'), name: 'N', parent: null } }])).status, 400);
  assert.equal(seen.length, 0);
  assert.equal((await would(routes, [{ folder: { fid: F('b'), name: 'N', parent: null } }, give])).status, 200);
  // and a folder that is dropped is no longer there for a filing
  assert.equal((await would(routes, [{ 'drop-folder': { fid: F('a') } }, { 'folder-items': { fid: F('a'), add: [], del: ['~fed:m0000001'] } }])).status, 404);
});

test('what a real route refuses is refused here and nothing is asked', async () => {
  const { routes, seen, ref } = setup();
  const bads = [
    [{ folder: { fid: 'x', name: 'N', parent: null } }],
    [{ folder: { fid: F('a'), name: 'N', parent: F('a') } }],
    [{ folder: { fid: F('b'), name: '', parent: null } }],
    [{ folder: { fid: F('b'), name: 'N', parent: F('z') } }],
    [{ 'folder-items': { fid: F('a'), add: [], del: [] } }],
    [{ 'folder-items': { fid: F('a'), add: ['~fed:nothere1'], del: [] } }],
    [{ 'folder-items': { fid: F('z'), add: [ref(0)], del: [] } }],
    [{ group: { gid: G('z'), group: { name: 'N', pids: ['owner'] } } }],
    [{ group: { gid: G('z'), group: { name: 'N', age: 200 } } }],
    [{ group: { gid: 'short', group: { name: 'N' } } }],
    [{ 'drop-group': { gid: G('z') } }],
    [{ profile: { pid: 'nobody', profile: {} } }],
    [{ profile: { pid: 'owner', profile: { owner: false } } }],
    [{ profile: { pid: 'kid', profile: { limits: { age: 'x' } } } }],
    [{ share: { ship: '~fed', limits: {} } }],
    [{ share: { ship: 'pel', limits: {} } }],
    [{ share: { ship: '~pel--nec', limits: {} } }],
    [{ unshare: { ship: '~nec' } }],
    [{ folder: { fid: F('b'), name: 'N' }, group: {} }],
    [{ 'drop-library': {} }],
    [], 'x', Array(21).fill({ unshare: { ship: '~pel' } }),
  ];
  for (const b of bads) assert.ok([400, 404].includes((await would(routes, b)).status), JSON.stringify(b).slice(0, 60));
  assert.equal(seen.length, 0);
});

test('only the owner may ask, and the actions come alone', async () => {
  const { routes, seen } = setup();
  assert.ok(routes.every(([, , need]) => need === 'owner'));
  const r = await call(routes, 'POST', '/api/admin/would', { body: { actions: [{ unshare: { ship: '~pel' } }], iid: 'm0000001' } });
  assert.equal(r.status, 400);
  assert.equal(seen.length, 0);
});

test('a refusal, a missing answer and a ship that is away are errors and never an empty answer', async () => {
  const { ctx, routes } = setup();
  const old = ctx.ship.scry;
  const one = [{ unshare: { ship: '~pel' } }];
  ctx.ship.scry = async (p) => (p.startsWith('/would/') ? { error: 'refused' } : old(p));
  assert.equal((await would(routes, one)).status, 409);
  ctx.ship.scry = async (p) => { if (p.startsWith('/would/')) throw Object.assign(new Error('x'), { status: 404 }); return old(p); };
  assert.equal((await would(routes, one)).status, 502);
  ctx.ship.up = false;
  assert.equal((await would(routes, one)).status, 503);
});

test('a long filing is asked in parts that are added up, and a long list of other changes is too big', async () => {
  const { routes, seen, ref } = setup(300);
  const refs = Array.from({ length: 300 }, (_, i) => ref(i));
  const r = await would(routes, [{ 'folder-items': { fid: F('a'), add: refs, del: [] } }]);
  assert.equal(r.status, 200);
  assert.ok(seen.length > 1);
  assert.deepEqual(seen.flat().flatMap((x) => x['folder-items'].add), refs, 'every title is asked once');
  assert.equal(r.body.profiles.kid.gain.count, seen.length);
  const two = await would(routes, [{ 'folder-items': { fid: F('a'), add: refs, del: [] } }, { unshare: { ship: '~pel' } }]);
  assert.equal(two.status, 400);
  assert.equal(two.error, 'too-big');
});

test('a show is never split from its episodes, a part that fails fails the whole answer, and few parts run at once', async () => {
  const { ctx, routes, seen } = setup(0);
  const kids = Array.from({ length: 60 }, (_, i) => item('e' + String(i).padStart(7, '0'), { title: 'E' + i, kind: 'show', parent: 'm0000000' }));
  const films = Array.from({ length: 700 }, (_, i) => item('f' + String(i).padStart(7, '0'), { title: 'F' + i }));
  const all = [item('m0000000', { title: 'Show', kind: 'show' }), ...kids, ...films];
  const ctx2 = makeCtx({ items: all, visible: { owner: new Set(all.map((i) => '~fed:' + i.id)) }, profiles: { owner: { owner: true }, kid: { owner: false, limits: {} } } });
  const cur = { now: 0, most: 0 };
  const parts = [];
  ctx2.ship.scry = async (p) => {
    if (p === '/access') return { folders: { [F('a')]: { name: 'A', parent: null, items: [] } }, groups: {}, profiles: {}, ships: {} };
    if (p === '/shares') return {};
    if (p.startsWith('/would/')) {
      const a = asked(p)[0]['folder-items'].add;
      parts.push(a);
      const mine = parts.length;
      cur.now++; cur.most = Math.max(cur.most, cur.now);
      await new Promise((r) => setTimeout(r, 5));
      cur.now--;
      if (ctx2.failAt && mine === ctx2.failAt) throw new Error('down');
      return { profiles: { kid: { gain: { count: a.length, refs: a.slice(0, 20) }, lose: none } }, ships: {} };
    }
    throw new Error('no scry ' + p);
  };
  const r2 = edit(ctx2);
  const refs = [all[0], ...films, ...kids].map((i) => '~fed:' + i.id);
  const r = await would(r2, [{ 'folder-items': { fid: F('a'), add: refs, del: [] } }]);
  assert.equal(r.status, 200);
  assert.ok(parts.length > 3);
  assert.equal(r.body.profiles.kid.gain.count, refs.length, 'every title is counted once');
  assert.ok(cur.most <= 3, 'at most three at a time');
  const home = parts.filter((p) => p.includes('~fed:m0000000'));
  assert.equal(home.length, 1);
  assert.ok(kids.every((k) => home[0].includes('~fed:' + k.id)), 'the show and its episodes are one part');
  // one part fails: an error for all, never a partial count
  parts.length = 0;
  ctx2.failAt = 2;
  await assert.rejects(would(r2, [{ 'folder-items': { fid: F('a'), add: refs, del: [] } }]), /down/);
  return;
  void ctx; void routes; void seen;
});

test('a title that is gone is named in the refusal, so the caller can leave it out and ask again', async () => {
  const { routes, seen, ref } = setup();
  const r = await would(routes, [{ 'folder-items': { fid: F('a'), add: [ref(0), '~fed:gonegone1', '~fed:gonegone2'], del: [] } }]);
  assert.equal(r.status, 404);
  assert.deepEqual(r.refs, ['~fed:gonegone1', '~fed:gonegone2']);
  assert.equal(seen.length, 0, 'nothing was asked of the ship');
});

test('a person who gains in two parts and in more than 20 titles is counted in full, and 20 are named', async () => {
  const { ctx, routes, seen, ref } = setup(300);
  const old = ctx.ship.scry;
  ctx.ship.scry = async (p) => {
    if (!p.startsWith('/would/')) return old(p);
    const add = asked(p)[0]['folder-items'].add;
    seen.push(asked(p));
    return { profiles: { kid: { gain: { count: add.length, refs: add.slice(0, 20) }, lose: { count: add.length, refs: add.slice(0, 20) } } }, ships: {} };
  };
  const refs = Array.from({ length: 300 }, (_, i) => ref(i));
  const r = await would(routes, [{ 'folder-items': { fid: F('a'), add: refs, del: [] } }]);
  assert.equal(r.status, 200);
  assert.ok(seen.length > 1);
  assert.equal(r.body.profiles.kid.gain.count, 300);
  assert.equal(r.body.profiles.kid.gain.titles.length, 20);
  assert.equal(new Set(r.body.profiles.kid.gain.titles.map((t) => t.ref)).size, 20);
  assert.equal(r.body.profiles.kid.lose.count, 300, 'what is lost is added up too');
  assert.equal(r.body.profiles.kid.lose.titles.length, 20);
});

test('twenty changes are asked and twenty-one are refused, and nothing is asked for them', async () => {
  const { routes, seen } = setup();
  const one = { share: { ship: '~pel', limits: { age: 6 } } };
  assert.equal((await would(routes, Array(20).fill(one))).status, 200);
  assert.equal(seen.length, 1);
  assert.equal((await would(routes, Array(21).fill(one))).status, 400);
  assert.equal(seen.length, 1);
});

test('a long filing that also takes titles out is too big, and is not asked in parts', async () => {
  const { routes, seen, ref } = setup(300);
  const add = Array.from({ length: 300 }, (_, i) => ref(i));
  const r = await would(routes, [{ 'folder-items': { fid: F('a'), add, del: [ref(0)] } }]);
  assert.equal(r.status, 400);
  assert.equal(r.error, 'too-big');
  assert.equal(seen.length, 0);
});

test('a list that depends on itself is asked as it is left: a folder made, filled, given to a group, and the group dropped', async () => {
  const { routes, seen, ref } = setup();
  const make = { folder: { fid: F('b'), name: 'New', parent: null } };
  const fill = { 'folder-items': { fid: F('b'), add: [ref(0)], del: [] } };
  const give = { group: { gid: G('a'), group: { folders: [F('b')] } } };
  const drop = { 'drop-group': { gid: G('a') } };
  assert.equal((await would(routes, [make, fill, give, drop])).status, 200);
  assert.deepEqual(seen[0].map((x) => Object.keys(x)[0]), ['folder', 'folder-items', 'group', 'drop-group']);
  const before = seen.length;
  // each step needs the one before it
  for (const bad of [[fill, make], [make, give, drop, give, drop], [make, drop, drop], [make, fill, { 'drop-folder': { fid: F('b') } }, fill], [make, { 'drop-folder': { fid: F('b') } }, give]]) {
    assert.ok([400, 404].includes((await would(routes, bad)).status), JSON.stringify(bad.map((x) => Object.keys(x)[0])));
  }
  assert.equal(seen.length, before, 'none of these is asked');
  // a share and a profile are tracked the same way
  const share = { share: { ship: '~new-ship', limits: { age: 6 } } };
  assert.equal((await would(routes, [share, { unshare: { ship: '~new-ship' } }])).status, 200);
  assert.equal((await would(routes, [share, { unshare: { ship: '~new-ship' } }, { unshare: { ship: '~new-ship' } }])).status, 404);
  assert.equal((await would(routes, [{ unshare: { ship: '~pel' } }, { unshare: { ship: '~pel' } }])).status, 404);
});

test('a group, a profile and the titles of a folder are tracked through the list too', async () => {
  const { routes, seen } = setup();
  // a group made in the list can be dropped in it
  assert.equal((await would(routes, [{ group: { gid: G('z'), group: { name: 'New' } } }, { 'drop-group': { gid: G('z') } }])).status, 200);
  // a profile keeps what an earlier change of the list gave it
  await would(routes, [{ profile: { pid: 'kid', profile: { limits: { age: 6 } } } }, { profile: { pid: 'kid', profile: { limits: { block: ['gore'] } } } }]);
  const second = seen.at(-1)[1].profile.profile.limits;
  assert.deepEqual([second.age, second.block], [6, ['gore']]);
});

test('a folder that the list fills up is full for the next filing of the list', async () => {
  const { routes, seen, ref } = setup(5001);
  const fill = { 'folder-items': { fid: F('a'), add: Array.from({ length: 5000 }, (_, i) => ref(i)), del: [] } };
  const r = await would(routes, [fill, { 'folder-items': { fid: F('a'), add: [ref(5000)], del: [] } }]);
  assert.equal(r.status, 409);
  assert.equal(seen.length, 0);
});
