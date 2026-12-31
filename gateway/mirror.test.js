import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from './db.js';
import { Ship } from './ship.js';
import { Mirror, Unavailable } from './mirror.js';
import { FakeShip, until } from './testing/fake-ship.js';

const item = (id, extra = {}) => ({ id, lib: 'movies', kind: 'movie', parent: null, title: id, labels: [], ...extra });

async function rig(t, seed) {
  const fake = await FakeShip.start();
  seed?.(fake.data);
  const db = openDb(join(mkdtempSync(join(tmpdir(), 'kmir-')), 'd'));
  const ship = new Ship({ url: fake.url, db, retry: 20 });
  const mirror = new Mirror(ship);
  t.after(async () => { await ship.stop(); await fake.stop(); db.close(); });
  ship.start();
  await until(() => ship.state === 'login');
  await ship.login(fake.code);
  await mirror.ready;
  await until(() => !(() => { try { mirror.all(); return false; } catch { return true; } })());
  return { fake, ship, mirror };
}

test('reads the catalog, shelves, libraries and profiles', async (t) => {
  const { mirror } = await rig(t, (d) => {
    d.libs.movies = { name: 'Movies', kind: 'movie' };
    d.items.set('show00001', item('show00001', { kind: 'show', lib: 'tv' }));
    d.items.set('epi000001', item('epi000001', { kind: 'episode', lib: 'tv', parent: 'show00001' }));
    d.items.set('film0001a', item('film0001a'));
    d.shelves['~pel'] = { state: 'live', libs: { films: { name: 'Films', kind: 'movie' } }, items: [item('friend001', { lib: 'films' })] };
  });
  assert.equal(mirror.item('~fed:film0001a').title, 'film0001a');
  assert.equal(mirror.item('~fed:film0001a').ship, '~fed');
  assert.equal(mirror.item('~pel:friend001').ref, '~pel:friend001');
  assert.equal(mirror.item('~fed:nope0000'), null);
  assert.equal(mirror.item('../../x'), null);
  assert.deepEqual(mirror.children('~fed:show00001').map((i) => i.id), ['epi000001']);
  assert.equal(mirror.all().length, 4);
  assert.deepEqual(mirror.libs().map((l) => l.ref), ['~fed:movies', '~pel:films']);
  assert.equal(mirror.profiles().owner.owner, true);
});

test('hostile ids from a friend are dropped', async (t) => {
  const { mirror } = await rig(t, (d) => {
    d.shelves['~pel'] = { state: 'live', libs: { '../x': { name: 'x', kind: 'movie' } }, items: [item('../../etc'), item('good00001')] };
  });
  assert.deepEqual(mirror.all().map((i) => i.id), ['good00001']);
  assert.deepEqual(mirror.libs(), []);
});

test('facts update items, shelves and emit changed', async (t) => {
  const { fake, ship, mirror } = await rig(t);
  let changed = 0;
  mirror.on('changed', () => changed++);
  await ship.poke({ items: { set: [item('film0001a')], del: [] } });
  await until(() => mirror.item('~fed:film0001a'));
  await ship.poke({ items: { set: [], del: ['film0001a'] } });
  await until(() => !mirror.item('~fed:film0001a'));
  fake.fact({ shelf: { ship: '~pel', shelf: { state: 'live', libs: {}, items: [item('friend001')] } } });
  await until(() => mirror.item('~pel:friend001'));
  fake.fact({ shelf: { ship: '~pel', shelf: null } });
  await until(() => !mirror.item('~pel:friend001'));
  assert.ok(changed >= 4);
});

test('visible is cached, and a catalog change voids it', async (t) => {
  const { ship, mirror } = await rig(t, (d) => d.items.set('film0001a', item('film0001a')));
  let scries = 0;
  const orig = ship.scry.bind(ship);
  ship.scry = (p) => { if (p.startsWith('/visible')) scries++; return orig(p); };
  assert.deepEqual([...(await mirror.visible('owner'))], ['~fed:film0001a']);
  await mirror.visible('owner');
  assert.equal(scries, 1);
  await ship.poke({ items: { set: [item('film0002b')], del: [] } });
  await until(() => mirror.item('~fed:film0002b'));
  assert.equal((await mirror.visible('owner')).size, 2);
  assert.equal(scries, 2);
  assert.equal((await mirror.visible('nobody')).size, 0);
  assert.equal((await mirror.visible('../x')).size, 0);
});

test('visible and may follow the agent policy', async (t) => {
  const { ship, mirror } = await rig(t, (d) => {
    d.items.set('film0001a', item('film0001a'));
    d.items.set('scary0001', item('scary0001', { labels: ['horror'] }));
  });
  await ship.poke({ profile: { pid: 'kid', profile: { name: 'Kid', color: '#aabbcc', owner: false, limits: { block: ['horror'] } } } });
  await until(() => mirror.profiles().kid);
  assert.deepEqual([...(await mirror.visible('kid'))], ['~fed:film0001a']);
  assert.deepEqual(await mirror.may('kid', '~fed:film0001a', 'play'), { ok: true, height: null });
  assert.deepEqual(await mirror.may('kid', '~fed:scary0001', 'play'), { ok: false, reason: 'missing' });
  assert.deepEqual(await mirror.may('kid', '~fed:film0001a/../x', 'play'), { ok: false, reason: 'missing' });
  assert.deepEqual(await mirror.may('kid', '~fed:film0001a', 'rm'), { ok: false, reason: 'missing' });
});

test('watch state follows facts, lists are cached', async (t) => {
  const { ship, mirror } = await rig(t);
  assert.equal((await mirror.watch('owner')).size, 0);
  const seen = [];
  mirror.on('watch', (e) => seen.push(e.ref));
  await ship.poke({ progress: { pid: 'owner', ref: '~fed:film0001a', pos: 5000, duration: 90000 } });
  await until(() => seen.length);
  assert.equal((await mirror.watch('owner')).get('~fed:film0001a').pos, 5000);
  assert.deepEqual(await mirror.lists('owner'), { later: [], playlists: {} });
});

test('a lists fact drops the cached lists of that profile', async (t) => {
  const { fake, mirror } = await rig(t);
  assert.deepEqual(await mirror.lists('owner'), { later: [], playlists: {} });
  fake.data.lists.owner = { later: ['~fed:film0001a'], playlists: {} };
  assert.deepEqual((await mirror.lists('owner')).later, [], 'still cached');
  const seen = [];
  mirror.on('lists', (e) => seen.push(e.pid));
  fake.fact({ lists: { pid: 'owner' } });
  await until(() => seen.length);
  assert.deepEqual((await mirror.lists('owner')).later, ['~fed:film0001a']);
});

test('it throws Unavailable while the subscription is down and recovers', async (t) => {
  const { fake, mirror, ship } = await rig(t, (d) => d.items.set('film0001a', item('film0001a')));
  await mirror.visible('owner');
  await fake.stop();
  await until(() => !ship.up);
  assert.throws(() => mirror.item('~fed:film0001a'), Unavailable);
  assert.throws(() => mirror.all(), Unavailable);
  await assert.rejects(mirror.visible('owner'), Unavailable);
  await assert.rejects(mirror.may('owner', '~fed:film0001a', 'play'), Unavailable);
  await fake.start();
  await until(() => ship.up);
  assert.equal(mirror.item('~fed:film0001a').id, 'film0001a');
});

test('a new subscription reads everything again', async (t) => {
  const { fake, mirror, ship } = await rig(t, (d) => d.items.set('film0001a', item('film0001a')));
  fake.data.items.set('film0002b', item('film0002b'));
  fake.killChannels();
  await until(() => !ship.up);
  await until(() => ship.up);
  await until(() => { try { return mirror.item('~fed:film0002b'); } catch { return false; } });
  assert.equal(mirror.all().length, 2);
});

test('a shelf delta changes items and libraries, and a stale one is ignored', async (t) => {
  const { fake, mirror } = await rig(t, (d) => {
    d.shelves['~pel'] = { state: 'live', rev: 3, libs: { films: { name: 'Films', kind: 'movie' } }, items: [item('friend001', { lib: 'films' })] };
  });
  let changed = 0;
  mirror.on('changed', () => changed++);
  const part = (rev, set, del) => ({ 'shelf-part': { ship: '~pel', rev, libs: { tv: { name: 'TV', kind: 'show' } }, set, del } });
  fake.fact(part(4, [item('friend002', { lib: 'tv' })], ['friend001']));
  await until(() => mirror.item('~pel:friend002'));
  assert.equal(mirror.item('~pel:friend001'), null);
  assert.deepEqual(mirror.libs().map((l) => l.ref), ['~pel:tv']);
  assert.equal(changed, 1);
  fake.fact(part(4, [item('friend003')], []));
  fake.fact(part(5, [item('friend004')], []));
  await until(() => mirror.item('~pel:friend004'));
  assert.equal(mirror.item('~pel:friend003'), null);
});

test('a gap in the shelf revs reads the shelves again', async (t) => {
  const { fake, mirror } = await rig(t, (d) => {
    d.shelves['~pel'] = { state: 'live', rev: 3, libs: {}, items: [item('friend001')] };
  });
  fake.data.shelves['~pel'] = { state: 'live', rev: 9, libs: {}, items: [item('friend001'), item('friend009')] };
  fake.fact({ 'shelf-part': { ship: '~pel', rev: 8, libs: {}, set: [], del: [] } });
  await until(() => { try { return mirror.item('~pel:friend009'); } catch { return false; } });
  assert.equal(mirror.item('~pel:friend001').ship, '~pel');
});

test('a fact that was too large to take reads everything again', async (t) => {
  const { fake, ship, mirror } = await rig(t);
  fake.data.shelves['~pel'] = { state: 'live', rev: 1, libs: {}, items: [item('friend009')] };
  ship.emit('missed');
  await until(() => { try { return mirror.item('~pel:friend009'); } catch { return false; } });
});

test('a profile that is removed while everything is read again stays removed', async (t) => {
  const { ship, mirror } = await rig(t);
  await ship.poke({ profile: { pid: 'kid', profile: { name: 'Kid', color: '#aabbcc', owner: false, limits: {} } } });
  await until(() => mirror.profiles().kid);
  const scry = ship.scry.bind(ship), slow = Promise.withResolvers();
  let old = 0;
  ship.scry = async (p) => { const r = await scry(p); if (p === '/profiles') old++; if (p === '/catalog') await slow.promise; return r; };
  ship.emit('missed');
  await until(() => old === 1); // the read has the list with the profile in it
  await ship.poke({ 'drop-profile': { pid: 'kid' } });
  await until(() => old === 2);
  slow.resolve();
  await until(() => { try { mirror.all(); return !mirror.profiles().kid; } catch { return false; } });
  assert.equal(mirror.profiles().kid, undefined);
});

test('a profile that is made again does not inherit the old watch state and lists', async (t) => {
  const { fake, ship, mirror } = await rig(t);
  const kid = { name: 'Kid', color: '#aabbcc', owner: false, limits: {} };
  await ship.poke({ profile: { pid: 'kid', profile: kid } });
  await until(() => mirror.profiles().kid);
  await ship.poke({ progress: { pid: 'kid', ref: '~fed:film0001a', pos: 5000, duration: 90000 } });
  await until(async () => (await mirror.watch('kid')).size === 1);
  await mirror.lists('kid');
  delete fake.data.watch.kid;
  await ship.poke({ 'drop-profile': { pid: 'kid' } });
  await ship.poke({ profile: { pid: 'kid', profile: kid } });
  await until(async () => (await mirror.watch('kid')).size === 0);
});

test('it says changed when the stream comes back with nothing missed', async (t) => {
  const { fake, mirror, ship } = await rig(t, (d) => d.items.set('film0001a', item('film0001a')));
  await fake.stop();
  await until(() => !ship.up);
  let changed = 0;
  mirror.on('changed', () => changed++);
  await fake.start();
  await until(() => ship.up);
  await until(() => changed > 0);
  assert.equal(mirror.item('~fed:film0001a').id, 'film0001a');
});

test('an id that a delta both removes and sets stays, as in the agent', async (t) => {
  const { fake, mirror } = await rig(t, (d) => {
    d.shelves['~pel'] = { state: 'live', rev: 3, libs: {}, items: [item('friend001')] };
  });
  fake.fact({ 'shelf-part': { ship: '~pel', rev: 4, libs: {}, set: [item('friend001'), item('friend002')], del: ['friend001'] } });
  await until(() => mirror.item('~pel:friend002'));
  assert.ok(mirror.item('~pel:friend001'));
});

test('a change that fails while it is replayed after a read does not keep the catalog away', async () => {
  let go;
  const gate = new Promise((r) => { go = r; });
  const ship = Object.assign(new EventEmitter(), { name: '~fed', up: true, scry: async (p) => { await gate; return p === '/catalog' ? { items: [], libs: {} } : {}; } });
  const mirror = new Mirror(ship);
  mirror.once('changed', () => { throw new Error('once'); });
  ship.emit('up', true);
  ship.emit('fact', { catalog: { set: [], del: [], libs: {} } });
  go();
  await until(() => mirror.up);
});

test('a changed profile voids what was read for it, and a lists fact the lists', async (t) => {
  const { fake, ship, mirror } = await rig(t, (d) => {
    d.items.set('film0001a', item('film0001a'));
    d.items.set('scary0001', item('scary0001', { labels: ['horror'] }));
  });
  const kid = (block) => ({ profile: { pid: 'kid', profile: { name: 'Kid', color: '#aabbcc', owner: false, limits: { block } } } });
  await ship.poke(kid([]));
  await until(() => mirror.profiles().kid);
  const scries = [], orig = ship.scry.bind(ship);
  ship.scry = (p) => { if (/^\/(visible|watch|lists)\/kid$/.test(p)) scries.push(p); return orig(p); };
  const all = async () => [(await mirror.visible('kid')).size, (await mirror.watch('kid')).size, Object.keys(await mirror.lists('kid')).length];
  assert.deepEqual(await all(), [2, 0, 2]);
  await all();
  assert.equal(scries.length, 3, 'the second look reads nothing');
  await ship.poke(kid(['horror']));
  await until(() => mirror.profiles().kid.limits.block.length);
  assert.deepEqual([...(await mirror.visible('kid'))], ['~fed:film0001a'], 'a narrowed profile is not told what it saw before');
  await all();
  assert.deepEqual(scries.sort(), ['/lists/kid', '/lists/kid', '/visible/kid', '/visible/kid', '/watch/kid', '/watch/kid']);
  scries.length = 0;
  fake.fact({ lists: { pid: 'kid' } });
  await until(async () => { await mirror.lists('kid'); return scries.includes('/lists/kid'); });
});

test('what was read of the visible films is read again after a minute', async (t) => {
  const { ship, mirror } = await rig(t, (d) => d.items.set('film0001a', item('film0001a')));
  let scries = 0;
  const orig = ship.scry.bind(ship);
  ship.scry = (p) => { if (p.startsWith('/visible')) scries++; return orig(p); };
  t.mock.timers.enable({ apis: ['Date'] });
  await mirror.visible('owner');
  t.mock.timers.tick(59_000);
  await mirror.visible('owner');
  assert.equal(scries, 1);
  t.mock.timers.tick(2_000);
  await mirror.visible('owner');
  assert.equal(scries, 2);
});

test('folders are read as the agent gives them, cached, and voided with what is visible', async (t) => {
  const row = (fid, extra = {}) => ({ fid, name: fid, parent: null, refs: [], ...extra });
  const { fake, ship, mirror } = await rig(t, (d) => {
    d.items.set('film0001a', item('film0001a'));
    d.profiles.kid = { name: 'Kid', color: '#aabbcc', owner: false, limits: {} };
    d.folders.kid = [row('aaaaaaaaaaa1', { refs: ['~fed:film0001a', '../x'] }), row('aaaaaaaaaaa2', { parent: 'aaaaaaaaaaa1' }),
      row('aaaaaaaaaaa3', { parent: 'aaaaaaaaaaa9' }), row('../../../x')];
  });
  const scries = [], orig = ship.scry.bind(ship);
  ship.scry = (p) => { if (/^\/(folders-for|visible)\//.test(p)) scries.push(p); return orig(p); };
  const both = async () => { await mirror.visible('kid'); return mirror.folders('kid'); };
  assert.deepEqual(await both(), [
    { fid: 'aaaaaaaaaaa1', name: 'aaaaaaaaaaa1', parent: null, refs: new Set(['~fed:film0001a']) },
    { fid: 'aaaaaaaaaaa2', name: 'aaaaaaaaaaa2', parent: 'aaaaaaaaaaa1', refs: new Set() },
    { fid: 'aaaaaaaaaaa3', name: 'aaaaaaaaaaa3', parent: null, refs: new Set() },
  ]);
  await both();
  assert.equal(scries.length, 2, 'the second look reads nothing');
  assert.deepEqual(await mirror.folders('nobody'), []);
  assert.deepEqual(await mirror.folders('../x'), []);

  // a folder is taken away: access alone is enough
  let told = 0;
  mirror.on('access', () => told++);
  fake.data.folders.kid = [];
  fake.data.profiles.kid.limits = { block: ['x'] };
  fake.data.items.get('film0001a').labels = ['x'];
  fake.fact({ access: { rev: 2 } });
  await until(() => told === 1);
  assert.deepEqual(await mirror.folders('kid'), []);
  assert.equal((await mirror.visible('kid')).size, 0);

  // and so are a new profile, a new title and a minute
  for (const [what, by] of [
    ['profiles', () => fake.fact({ profiles: { rev: 3 } })],
    ['changed', () => ship.poke({ items: { set: [item('film0002b')], del: [] } })],
  ]) {
    scries.length = 0;
    const heard = new Promise((r) => mirror.once(what, r));
    await by();
    await heard;
    await both();
    assert.deepEqual(scries.sort(), ['/folders-for/kid', '/visible/kid'], what);
  }
  scries.length = 0;
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  t.mock.timers.tick(61_000);
  await both();
  assert.equal(scries.length, 2);

  // what cannot be read is not a guess
  fake.data.folders.kid = { no: 1 };
  fake.fact({ access: { rev: 4 } });
  await until(() => told === 2);
  await assert.rejects(mirror.folders('kid'), Unavailable);
  fake.dropStreams();
  await until(() => !mirror.up);
  await assert.rejects(mirror.folders('kid'), Unavailable);
});

test('what is asked while the profiles are read again is not kept', async (t) => {
  const { fake, ship, mirror } = await rig(t, (d) => { d.profiles.kid = { name: 'Kid', color: '#aabbcc', owner: true, limits: {} }; d.items.set('epi000001', item('epi000001', { parent: 'gone00001' })); });
  const scries = [], held = [], orig = ship.scry.bind(ship);
  ship.scry = async (p) => {
    const r = await orig(p);
    if (/^\/(folders-for|visible)\//.test(p)) scries.push(p);
    if (p === '/profiles') await new Promise((go) => held.push(go));
    return r;
  };
  const both = () => Promise.all([mirror.visible('kid'), mirror.folders('kid')]);
  let told = 0;
  mirror.on('profiles', () => told++);
  const demote = (name) => { fake.data.profiles.kid = { name, color: '#aabbcc', owner: false, limits: {} }; fake.fact({ profiles: { rev: 2 } }); };
  demote('one');
  await until(() => held.length === 1);
  assert.equal(mirror.profiles().kid.owner, true, 'the old profiles are still there');
  await both();
  await both();
  assert.equal(scries.length, 2);
  assert.ok((await mirror.visible('kid')).has('~fed:epi000001'), 'an owner sees also what has no parent');
  held[0]();
  await until(() => told === 1);
  assert.equal(mirror.profiles().kid.owner, false);
  await both();
  assert.equal(scries.length, 4, 'both are asked again');
  assert.equal((await mirror.visible('kid')).size, 0, 'who is no owner any more keeps no title of the owner');

  // two changes, and the answer to the first comes last
  demote('two');
  await until(() => held.length === 2);
  demote('three');
  await until(() => held.length === 3);
  held[2]();
  await until(() => told === 2);
  held[1]();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(mirror.profiles().kid.name, 'three');
  assert.equal(told, 2);
});

test('an access fact that comes while everything is read again waits for the end', async (t) => {
  const { fake, ship, mirror } = await rig(t);
  let go;
  const held = new Promise((r) => (go = r)), orig = ship.scry.bind(ship);
  ship.scry = async (p) => { const r = await orig(p); if (p === '/catalog') await held; return r; };
  const heard = [];
  mirror.on('access', () => heard.push('access'));
  mirror.on('changed', () => heard.push('changed'));
  fake.kick();
  await until(() => !mirror.up);
  await until(() => [...fake.channels.values()].some((c) => c.sub !== null));
  fake.fact({ access: { rev: 2 } });
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(heard, []);
  go();
  await until(() => mirror.up);
  assert.deepEqual(heard, ['access', 'changed']);
});
