import assert from 'node:assert/strict';
import { test } from 'node:test';
import { call, item, makeCtx } from '../routes-testkit.js';
import browse, { core, within1 } from './browse.js';

const OWNER = { pid: 'owner', owner: true };
const KID = { pid: 'kid', owner: false };
const F = '~fed:';

function world() {
  const items = [
    item('m0000001', { title: 'Harbor Lights', genres: ['Drama'], people: [{ name: 'Ann Example', role: 'Mara', job: 'actor' }], art: { poster: 'abc123' }, added: 5000 }),
    item('m0000002', { title: 'Café Noir', genres: ['Crime'], collections: ['Noir Pack'], year: 1999, rating: 'R', added: 4000, people: [{ name: 'Ann Example', role: '', job: 'actor' }] }),
    item('m0000003', { title: 'Secret Horror', genres: ['Horror'], labels: ['horror'], added: 9000, people: [{ name: 'Zed Hidden', role: '', job: 'actor' }] }),
    item('s0000001', { lib: 'tv', kind: 'show', title: 'Starlight Show', genres: ['Drama'], added: 100 }),
    item('se000001', { lib: 'tv', kind: 'season', parent: 's0000001', index: 1, title: 'Season 1' }),
    ...[1, 2, 3].map((i) => item(`e000000${i}`, { lib: 'tv', kind: 'episode', parent: 'se000001', index: i, title: `Ep ${i}`, added: 6000 + i })),
    item('f0000001', { ship: '~pel', title: 'Friend Film', added: 7000 }),
  ];
  const all = new Set(items.map((i) => `${i.ship ?? '~fed'}:${i.id}`));
  const kid = new Set([...all].filter((r) => !r.endsWith('m0000003') && !r.includes('~pel')));
  return {
    items, visible: { owner: all, kid },
    profiles: { owner: { owner: true }, kid: { owner: false } },
    libs: [
      { ship: '~fed', lid: 'movies', name: 'Movies', kind: 'movie' },
      { ship: '~fed', lid: 'tv', name: 'TV', kind: 'show' },
      { ship: '~fed', lid: 'horror', name: 'Horror Only', kind: 'movie' },
      { ship: '~pel', lid: 'movies', name: 'Pel Movies', kind: 'movie' },
    ],
  };
}
const setup = (over = {}) => {
  const ctx = makeCtx({ ...world(), ...over });
  return { ctx, routes: browse(ctx) };
};

test('every route declares a need and is wrapped', () => {
  const { routes } = setup();
  assert.ok(routes.length >= 13);
  for (const [m, p, need, f] of routes) assert.ok(m && p.startsWith('/api/') && need === 'profile' && typeof f === 'function');
});

test('a hidden item looks like a missing one everywhere', async () => {
  const { ctx, routes } = setup();
  const get = (u) => call(routes, 'GET', u, { who: KID });
  const a = await get('/api/items/~fed:m0000003');
  const b = await get('/api/items/~fed:zzzzzzzz');
  const c = await get('/api/items/garbage');
  assert.deepEqual([a.status, a.error, a.message], [404, 'missing', b.message]);
  assert.deepEqual([b.status, b.error, b.message], [c.status, c.error, c.message]);

  const list = await get('/api/items');
  assert.equal(list.body.total, 3);
  assert.ok(!list.body.genres.includes('Horror'));
  assert.ok(!JSON.stringify(list.body).includes('m0000003'));
  assert.equal((await get('/api/items?genre=Horror')).body.total, 0);
  assert.equal((await get('/api/items?label=horror')).body.total, 0);

  const libs = (await get('/api/libraries')).body;
  assert.deepEqual(libs.map((l) => l.ref), ['~fed:movies', '~fed:tv']);
  assert.equal(libs[0].count, 2);
  // The owner still sees an empty local library.
  const ol = (await call(routes, 'GET', '/api/libraries', { who: OWNER })).body;
  assert.ok(ol.some((l) => l.ref === '~fed:horror' && l.count === 0));

  const s = (await get('/api/search?q=secret horror')).body;
  assert.deepEqual(s, { items: [], people: [] });
  assert.deepEqual((await get('/api/search?q=zed')).body.people, []);
  assert.deepEqual((await get('/api/person?name=Zed Hidden')).body.items, []);
  assert.equal((await get('/api/art/~fed:m0000003/poster/abc123')).status, 404);

  assert.equal((await call(routes, 'POST', '/api/watched', { who: KID, body: { refs: [F + 'm0000003'], done: true } })).status, 404);
  assert.equal((await call(routes, 'POST', '/api/later', { who: KID, body: { ref: F + 'm0000003', on: true } })).status, 404);
  const put = await call(routes, 'PUT', '/api/lists/p1', { who: KID, body: { name: 'x', items: [F + 'm0000001', F + 'm0000003'] } });
  assert.equal(put.status, 404);
  assert.equal(ctx.pokes.length, 0);
});

test('hidden items leave no trace in detail, home, lists and history', async () => {
  const { routes } = setup({
    watch: { kid: { [F + 'm0000003']: { pos: 50000, duration: 90000, done: false, plays: 1, at: 9 } } },
    lists: { kid: { later: [F + 'm0000003', F + 'm0000001'], playlists: { p1: { name: 'P', at: 1, items: [F + 'm0000003', F + 'm0000002'] } } } },
  });
  const get = async (u) => (await call(routes, 'GET', u, { who: KID })).body;
  const all = JSON.stringify([await get('/api/home'), await get('/api/lists'), await get('/api/history'), await get('/api/items/~fed:m0000001'), await get('/api/items/~fed:s0000001')]);
  assert.ok(!all.includes('m0000003'));
  assert.ok(!all.includes('Secret'));
  assert.deepEqual((await get('/api/lists')).later.map((c) => c.ref), [F + 'm0000001']);
  assert.deepEqual((await get('/api/lists')).playlists[0].items.map((c) => c.ref), [F + 'm0000002']);
});

test('an edited playlist keeps the items that are hidden for now, and does not tell', async () => {
  const { ctx, routes } = setup({ lists: { kid: { later: [], playlists: { p1: { name: 'P', at: 0, items: [F + 'm0000003', F + 'm0000002', F + 'm0000001'] } } } } });
  const r = await call(routes, 'PUT', '/api/lists/p1', { who: KID, body: { name: 'P', items: [F + 'm0000001'] } });
  assert.deepEqual(r.body, { ok: true });
  assert.deepEqual(ctx.pokes[0].playlist.playlist.items, [F + 'm0000001', F + 'm0000003']);
});

test('watched takes 200 refs and no more', async () => {
  const { routes } = setup();
  const watched = (n) => call(routes, 'POST', '/api/watched', { who: KID, body: { refs: Array(n).fill(F + 'm0000001'), done: true } });
  assert.equal((await watched(200)).status, 200);
  assert.equal((await watched(201)).status, 400);
});

test('a profile holds 100 playlists, and one of them can still be edited', async () => {
  const playlists = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`p${i}`, { name: 'P' + i, at: 0, items: [] }]));
  const { routes } = setup({ lists: { kid: { later: [], playlists } } });
  const put = (id) => call(routes, 'PUT', '/api/lists/' + id, { who: KID, body: { name: 'N', items: [] } });
  assert.equal((await put('new')).status, 409);
  assert.equal((await put('p5')).status, 200);
});

test('a full playlist refuses one more, and loses nothing that is hidden', async () => {
  const items = Array.from({ length: 1001 }, (_, i) => item('q' + String(i).padStart(7, '0'))), refs = items.map((i) => F + i.id);
  const { ctx, routes } = setup({ items, visible: { owner: new Set(refs), kid: new Set(refs.slice(0, 1000)) }, lists: { kid: { later: [], playlists: { p1: { name: 'P', at: 0, items: [refs[1000]] } } } } });
  const put = (who, n) => call(routes, 'PUT', '/api/lists/p1', { who, body: { name: 'P', items: refs.slice(0, n) } });
  assert.equal((await put(KID, 1000)).error, 'full');
  assert.equal((await put(OWNER, 1001)).error, 'full');
  assert.equal(ctx.pokes.length, 0);
  assert.equal((await put(KID, 999)).status, 200);
  assert.equal(ctx.pokes[0].playlist.playlist.items.at(-1), refs[1000]);
});

test('an episode the profile cannot see is not counted or listed', async () => {
  const w = world();
  w.visible.kid.delete(F + 'e0000003');
  const { routes } = setup(w);
  const show = (await call(routes, 'GET', '/api/items/~fed:s0000001', { who: KID })).body;
  assert.equal(show.unwatched, 2);
  assert.equal(show.children[0].unwatched, 2);
  const season = (await call(routes, 'GET', '/api/items/~fed:se000001', { who: KID })).body;
  assert.deepEqual(season.children.map((c) => c.id), ['e0000001', 'e0000002']);
  assert.deepEqual(season.parents.map((c) => c.id), ['s0000001']);
});

test('item detail has parents, children, next and related', async () => {
  const { routes } = setup();
  const ep = (await call(routes, 'GET', '/api/items/~fed:e0000001')).body;
  assert.equal(ep.next.id, 'e0000002');
  assert.deepEqual(ep.parents.map((p) => p.id), ['s0000001', 'se000001']);
  const film = (await call(routes, 'GET', '/api/items/~fed:m0000001')).body;
  assert.equal(film.art.poster, '/api/art/~fed:m0000001/poster/abc123');
  assert.equal(film.from, null);
  assert.ok(film.related.some((r) => r.id === 'm0000002'));
  assert.ok(!film.related.some((r) => r.id === 'm0000001'));
  const friend = (await call(routes, 'GET', '/api/items/~pel:f0000001')).body;
  assert.deepEqual([friend.from, friend.ref], ['~pel', '~pel:f0000001']);
});

test('detail says whether a download is allowed, and a show never is', async () => {
  const { routes, ctx } = setup();
  const get = async (r) => (await call(routes, 'GET', '/api/items/' + r)).body;
  assert.equal((await get('~fed:m0000001')).download, false, 'no answer is no');
  const asked = [];
  ctx.mirror.may = async (pid, ref, what) => { asked.push(what); return { ok: ref.endsWith('m0000001') }; };
  assert.equal((await get('~fed:m0000001')).download, true);
  assert.equal((await get('~fed:m0000002')).download, false);
  assert.equal((await get('~fed:s0000001')).download, false);
  assert.ok(asked.length && asked.every((w) => w === 'load'));
  ctx.mirror.may = async () => { throw new Error('x'); };
  assert.equal((await get('~fed:m0000001')).download, false);
});

test('only the owner can save, only what is a friend\'s, and only with a yes', async () => {
  const { routes, ctx } = setup();
  const save = async (r, who) => (await call(routes, 'GET', '/api/items/' + r, { who })).body.save;
  const boss = { pid: 'owner', owner: true };
  ctx.mirror.may = async () => ({ ok: true });
  assert.equal(await save('~pel:f0000001', boss), true);
  assert.equal(await save('~fed:m0000001', boss), undefined);
  assert.equal(await save('~pel:f0000001', { ...boss, owner: false }), undefined);
  ctx.mirror.may = async () => ({ ok: false, reason: 'downloads' });
  assert.equal(await save('~pel:f0000001', boss), undefined);
});

test('home rows', async () => {
  const { routes } = setup({
    watch: {
      owner: {
        [F + 'm0000001']: { pos: 1000, duration: 90000, done: false, plays: 1, at: 50 }, // about 1 percent
        [F + 'm0000002']: { pos: 45000, duration: 90000, done: false, plays: 1, at: 60 },
        [F + 'e0000002']: { pos: 30000, duration: 90000, done: false, plays: 1, at: 70 },
        [F + 'e0000001']: { pos: 0, duration: 90000, done: true, plays: 1, at: 40 },
      },
    },
    lists: { owner: { later: [F + 'm0000001'], playlists: {} } },
  });
  const rows = (await call(routes, 'GET', '/api/home')).body.rows;
  const row = (id) => rows.find((r) => r.id === id);
  assert.deepEqual(row('continue').items.map((c) => c.id), ['e0000002', 'm0000002']);
  assert.equal(row('next'), undefined, 'the show is already in continue');
  assert.match(row('recent-movies').title, /^Recently added in ./);
  const at = (id) => row(id).items.map((c) => c.id);
  assert.deepEqual([...at('recent-movies'), ...at('recent-tv')].sort(), ['m0000001', 'm0000002', 'm0000003', 's0000001']);
  assert.deepEqual(at('recent-movies').filter((i) => i[0] === 'm'), ['m0000003', 'm0000001', 'm0000002']);
  assert.deepEqual(at('played'), ['m0000001'], 'not what goes on in the row above');
  assert.deepEqual(row('later').items.map((c) => c.id), ['m0000001']);
  assert.deepEqual(row('friend-~pel').items.map((c) => c.id), ['f0000001']);
  assert.equal(row('continue').items[0].watch.pos, 30000);
});

test('recently played counts an episode for its show, and never names a show that is hidden', async () => {
  const w = world();
  const watch = { [F + 'e0000001']: { pos: 0, duration: 90000, done: true, plays: 1, at: 40 }, [F + 'e0000002']: { pos: 0, duration: 90000, done: true, plays: 1, at: 50 }, [F + 'm0000001']: { pos: 0, duration: 90000, done: true, plays: 1, at: 45 } };
  const played = async (who, over) => (await call(setup({ ...w, watch: { owner: watch, kid: watch }, ...over }).routes, 'GET', '/api/home', { who })).body.rows.find((r) => r.id === 'played')?.items ?? [];
  const all = await played(OWNER);
  assert.ok(all.every((c) => c.kind !== 'episode'));
  assert.ok(all.some((c) => c.id === 'm0000001'));
  const kid = new Set([...w.visible.kid].filter((r) => r !== '~fed:s0000001'));
  assert.ok(!JSON.stringify(await played(KID, { visible: { ...w.visible, kid } })).includes('Starlight'));
});

test('an episode card names its show and season, unless the show is hidden', async () => {
  const w = world();
  const get = async (who, over) => (await call(setup({ ...w, ...over }).routes, 'GET', '/api/items/~fed:e0000002', { who })).body;
  const ep = await get(OWNER);
  assert.deepEqual([ep.show, ep.season, ep.next.show, ep.next.season], ['Starlight Show', 1, 'Starlight Show', 1]);
  const kid = new Set([...w.visible.kid].filter((r) => r !== '~fed:s0000001'));
  const hid = await get(KID, { visible: { ...w.visible, kid } });
  assert.deepEqual([hid.show, hid.season], [null, null]);
  assert.ok(!JSON.stringify(hid).includes('Starlight'));
});

test('specials come after the seasons, and a new show starts at its first real episode', async () => {
  const w = world();
  w.items.push(
    item('se000000', { lib: 'tv', kind: 'season', parent: 's0000001', index: 0, title: 'Specials' }),
    item('x0000001', { lib: 'tv', kind: 'episode', parent: 'se000000', index: 1, title: 'Special 1' }),
  );
  w.visible.owner = new Set(w.items.map((i) => `${i.ship ?? '~fed'}:${i.id}`));
  const watched = (...ids) => ({ owner: Object.fromEntries(ids.map((id, i) => [F + id, { pos: 100, duration: 100, at: i + 1, done: true }])) });
  const next = async (...ids) => {
    const { routes } = setup({ ...w, watch: watched(...ids) });
    const show = (await call(routes, 'GET', '/api/items/~fed:s0000001', { who: OWNER })).body;
    assert.deepEqual(show.children.map((c) => c.index), [1, 0]);
    const row = (await call(routes, 'GET', '/api/home', { who: OWNER })).body.rows.find((r) => r.id === 'next');
    if (ids.length && ids.length < 4) assert.equal(row?.items[0].id, show.next?.id);
    else assert.equal(row, undefined);
    return show.next?.id;
  };
  const after = async (id) => (await call(setup(w).routes, 'GET', `/api/items/~fed:${id}`, { who: OWNER })).body.next?.id;
  assert.deepEqual([await after('e0000002'), await after('e0000003')], ['e0000003', undefined], 'the last episode does not run on into the specials');
  assert.equal(await next(), 'e0000001');
  assert.equal(await next('x0000001'), 'e0000001');
  assert.equal(await next('e0000001', 'x0000001'), 'e0000002');
  assert.equal(await next('e0000001', 'e0000002', 'e0000003'), 'x0000001');
  assert.equal(await next('e0000001', 'e0000002', 'e0000003', 'x0000001'), 'e0000001', 'all watched: Play starts over');
});

test('a season has something to play too', async () => {
  const done = { pos: 0, duration: 90000, done: true, plays: 1, at: 10 };
  const next = async (watch) => (await call(setup({ watch: { owner: watch } }).routes, 'GET', '/api/items/~fed:se000001', { who: OWNER })).body;
  const all = (await next({})).children.map((c) => c.id);
  assert.equal((await next({})).next?.id, all[0]);
  assert.equal((await next({ [F + all[0]]: done })).next?.id, all[1]);
  assert.equal((await next(Object.fromEntries(all.map((id) => [F + id, done])))).next?.id, all[0]);
});

test('next up is the first unwatched episode after the last watched', async () => {
  const done = (at) => ({ pos: 0, duration: 90000, done: true, plays: 1, at });
  const { routes } = setup({ watch: { owner: { [F + 'e0000001']: done(10), [F + 'e0000003']: done(5) } } });
  const next = (await call(routes, 'GET', '/api/home')).body.rows.find((r) => r.id === 'next');
  // Last watched by time is e1, so e2 is next even though e3 was seen.
  assert.deepEqual(next.items.map((c) => c.id), ['e0000002']);
  const none = setup({ watch: { owner: {} } });
  assert.equal((await call(none.routes, 'GET', '/api/home')).body.rows.find((r) => r.id === 'next'), undefined);
});

test('items list filters, sorts and pages', async () => {
  const { routes } = setup();
  const get = async (u) => (await call(routes, 'GET', u)).body;
  assert.deepEqual((await get('/api/items?lib=~fed:tv')).items.map((c) => c.id), ['s0000001']);
  assert.deepEqual((await get('/api/items?lib=~fed:movies&sort=year&dir=asc')).items.map((c) => c.id), ['m0000002', 'm0000001', 'm0000003']);
  assert.deepEqual((await get('/api/items?sort=added&limit=2')).items.map((c) => c.id), ['m0000003', 'f0000001']);
  assert.deepEqual((await get('/api/items?sort=added&limit=2&offset=2')).items.map((c) => c.id), ['m0000001', 'm0000002']);
  assert.equal((await get('/api/items?collection=Noir Pack')).total, 1);
  assert.equal((await get('/api/items?year=1999')).total, 1);
  assert.equal((await get('/api/items')).total, 5);
  assert.equal((await get('/api/items?sort=title')).items[0].id, 'f0000001');
  for (const bad of ['sort=nope', 'dir=up', 'limit=0', 'limit=9999', 'offset=-1', 'year=abc']) {
    assert.equal((await call(routes, 'GET', '/api/items?' + bad)).status, 400, bad);
  }
});

test('unwatched filter', async () => {
  const done = { pos: 0, duration: 1, done: true, plays: 1, at: 1 };
  const { routes } = setup({ watch: { owner: { [F + 'm0000001']: done, [F + 'e0000001']: done, [F + 'e0000002']: done, [F + 'e0000003']: done } } });
  const ids = (await call(routes, 'GET', '/api/items?unwatched=1&lib=~fed:movies')).body.items.map((c) => c.id);
  assert.deepEqual(ids.sort(), ['m0000002', 'm0000003']);
  assert.equal((await call(routes, 'GET', '/api/items?unwatched=1&lib=~fed:tv')).body.total, 0);
});

test('search ranks, ignores accents and case, and allows one typo', async () => {
  const items = [
    item('a0000001', { title: 'The Starfish', genres: ['Drama'] }),
    item('a0000002', { title: 'Star Wars Story', collections: ['Space'] }),
    item('a0000003', { title: 'Cafe Society', people: [{ name: 'Zoë Müller', role: '', job: 'actor' }] }),
    item('a0000004', { title: 'Wonderland', genres: ['Fantasy'] }),
    item('a0000005', { title: 'Starlight', genres: ['Star'] }),
  ];
  const visible = { owner: new Set(items.map((i) => F + i.id)) };
  const { routes } = setup({ items, visible, profiles: { owner: { owner: true } } });
  const q = async (s) => (await call(routes, 'GET', '/api/search?q=' + encodeURIComponent(s))).body;
  assert.equal((await q('star')).items.length, 3);
  // prefix of the whole title beats a word match inside the title
  assert.equal((await q('star')).items[0].title, 'Star Wars Story');
  assert.equal((await q('STAR WARS')).items[0].id, 'a0000002');
  assert.equal((await q('CAFÉ')).items[0].id, 'a0000003');
  assert.equal((await q('muller')).people[0].name, 'Zoë Müller');
  assert.equal((await q('muller')).people[0].items[0].id, 'a0000003');
  assert.equal((await q('wonderlnd')).items[0].id, 'a0000004', 'one missing letter in a long word');
  assert.equal((await q('wondreland')).items[0].id, 'a0000004', 'one swap');
  assert.equal((await q('wxnderlxnd')).items.length, 0, 'two typos');
  assert.equal((await q('stra')).items.length, 0, 'no typo in short words');
  assert.equal((await q('fantasy')).items[0].id, 'a0000004', 'genre');
  assert.equal((await q('space')).items[0].id, 'a0000002', 'collection');
  assert.deepEqual(await q('   '), { items: [], people: [] });
});

test('search over 10,000 items answers in under 50 ms', async () => {
  const items = [];
  const names = ['Harbor', 'Lights', 'Midnight', 'Garden', 'Winter', 'Silent', 'Ocean', 'River', 'Mountain', 'Shadow'];
  for (let i = 0; i < 10000; i++) {
    items.push(item('x' + String(i).padStart(7, '0'), {
      title: `${names[i % 10]} ${names[(i * 7) % 10]} ${i}`, genres: ['Drama', 'Crime'], collections: ['C' + (i % 50)],
      people: [{ name: `Actor ${i % 3000}`, role: '', job: 'actor' }, { name: `Person ${(i * 13) % 4000}`, role: '', job: 'actor' }],
    }));
  }
  const visible = { owner: new Set(items.map((i) => F + i.id)) };
  const { routes } = setup({ items, visible, profiles: { owner: { owner: true } } });
  const q = (s) => call(routes, 'GET', '/api/search?q=' + encodeURIComponent(s));
  const cold = performance.now();
  await q('harbor');
  const coldMs = performance.now() - cold;
  let worst = 0;
  for (const s of ['harbor', 'midnigt garden', 'actor 12', 'persn 33', 'zzzzzzzz', 'silent oc']) {
    const t = performance.now();
    await q(s);
    worst = Math.max(worst, performance.now() - t);
  }
  assert.ok(worst < 50, `worst ${worst.toFixed(1)} ms`);
  assert.ok(coldMs < 500, `cold ${coldMs.toFixed(1)} ms`);
});

test('person lists visible items only', async () => {
  const { routes } = setup();
  const b = (await call(routes, 'GET', '/api/person?name=ann example', { who: KID })).body;
  assert.deepEqual(b.items.map((c) => c.id), ['m0000001', 'm0000002']);
});

test('art is sent only for the matching tag, with a scaled size on request', async () => {
  const { routes } = setup();
  const res = { setHeader() {} };
  await call(routes, 'GET', '/api/art/~fed:m0000001/poster/abc123?w=300', { res });
  assert.deepEqual(res.sent, ['/tmp/abc123-300.png', 'image/png']);
  const res2 = { setHeader() {} };
  await call(routes, 'GET', '/api/art/~fed:m0000001/poster/abc123', { res: res2 });
  assert.deepEqual(res2.sent, ['/tmp/abc123.jpg', 'image/jpeg']);
  for (const u of ['/api/art/~fed:m0000001/poster/other', '/api/art/~fed:m0000001/backdrop/abc123', '/api/art/~fed:m0000001/poster/abc123?w=99999']) {
    const r = await call(routes, 'GET', u);
    assert.ok(r.status === 404 || r.status === 400, u);
  }
});

test('watched, later and lists poke the agent for the signed-in profile', async () => {
  const { ctx, routes } = setup();
  await call(routes, 'POST', '/api/watched', { who: KID, body: { refs: [F + 'm0000001'], done: true } });
  await call(routes, 'POST', '/api/later', { who: KID, body: { ref: F + 'm0000001', on: true } });
  await call(routes, 'PUT', '/api/lists/p1', { who: KID, body: { name: ' Friday ', items: [F + 'm0000001'] } });
  await call(routes, 'DELETE', '/api/lists/p1', { who: KID });
  assert.deepEqual(ctx.pokes, [
    { watched: { pid: 'kid', refs: [F + 'm0000001'], done: true } },
    { later: { pid: 'kid', ref: F + 'm0000001', on: true } },
    { playlist: { pid: 'kid', id: 'p1', playlist: { name: 'Friday', items: [F + 'm0000001'], at: 0 } } },
    { 'drop-playlist': { pid: 'kid', id: 'p1' } },
  ]);
  const bad = [
    ['POST', '/api/watched', { refs: [], done: true }], ['POST', '/api/watched', { refs: ['x'], done: true }],
    ['POST', '/api/watched', { refs: [F + 'm0000001'], done: 'yes' }], ['POST', '/api/watched', 'str'],
    ['POST', '/api/later', { ref: F + 'm0000001' }], ['PUT', '/api/lists/P!', { name: 'a', items: [] }],
    ['PUT', '/api/lists/p1', { name: '', items: [] }], ['PUT', '/api/lists/p1', { name: 'a', items: [F + 'm0000001', F + 'm0000001'] }],
  ];
  for (const [m, u, body] of bad) assert.ok([400, 404].includes((await call(routes, m, u, { body })).status), u + JSON.stringify(body));
  ctx.nack = true;
  assert.equal((await call(routes, 'POST', '/api/later', { body: { ref: F + 'm0000001', on: true } })).status, 409);
  ctx.nack = false;
  ctx.ship.up = false;
  assert.equal((await call(routes, 'POST', '/api/later', { body: { ref: F + 'm0000001', on: true } })).status, 503);
});

test('history is newest first', async () => {
  const { routes } = setup({
    watch: { owner: { [F + 'm0000001']: { pos: 5, duration: 9, done: false, plays: 0, at: 1 }, [F + 'm0000002']: { pos: 0, duration: 9, done: true, plays: 1, at: 2 }, [F + 'm0000003']: { pos: 0, duration: 9, done: false, plays: 0, at: 3 } } },
  });
  const h = (await call(routes, 'GET', '/api/history')).body;
  assert.deepEqual(h.map((e) => [e.at, e.done, e.item.id]), [[2, true, 'm0000002'], [1, false, 'm0000001']]);
});

test('an unreachable agent answers 503', async () => {
  const { routes } = setup({ visible: {} });
  for (const u of ['/api/home', '/api/items', '/api/search?q=abc', '/api/items/~fed:m0000001', '/api/libraries']) {
    assert.equal((await call(routes, 'GET', u)).status, 503, u);
  }
});

test('the index follows the mirror', async () => {
  const w = world();
  const { ctx, routes } = setup(w);
  assert.equal((await call(routes, 'GET', '/api/items')).body.total, 5);
  const extra = item('m0000009', { title: 'New One' });
  w.items.push(extra);
  w.visible.owner.add(F + 'm0000009');
  assert.equal((await call(routes, 'GET', '/api/items')).body.total, 5);
  ctx.mirror.emit('changed');
  assert.equal((await call(routes, 'GET', '/api/items')).body.total, 6);
});

test('a failed index build is not cached', async () => {
  const { ctx, routes } = setup();
  const all = ctx.mirror.all;
  let fails = 1;
  ctx.mirror.all = async () => {
    if (fails-- > 0) throw Object.assign(new Error('blip'), { name: 'Unavailable' });
    return all();
  };
  assert.equal((await call(routes, 'GET', '/api/items', { who: OWNER })).status, 503);
  assert.equal((await call(routes, 'GET', '/api/items', { who: OWNER })).status, 200);
});

test('the rating sort follows the age, with unknown ratings last either way', async () => {
  // Text order would be 12, G, NR, PG, R, TV-14. Age order is G, PG, 12, TV-14, R.
  const rate = (id, rating) => item(id, { title: id, rating });
  const items = [rate('mr000001', 'R'), rate('mg000001', 'G'), rate('mn000001', 'NR'), rate('mt000001', 'TV-14'),
    rate('mp000001', 'PG'), rate('m1200001', '12'), rate('mu000001', null), rate('mx000001', 'PG / Banana')];
  const all = new Set(items.map((i) => F + i.id));
  const { routes } = setup({ items, visible: { owner: all }, profiles: { owner: { owner: true } } });
  const ids = async (q) => (await call(routes, 'GET', '/api/items?sort=rating' + q)).body.items.map((c) => c.id);
  assert.deepEqual(await ids('&dir=asc'), ['mg000001', 'mp000001', 'm1200001', 'mt000001', 'mr000001', 'mn000001', 'mu000001', 'mx000001']);
  assert.deepEqual(await ids('&dir=desc'), ['mr000001', 'mt000001', 'm1200001', 'mp000001', 'mg000001', 'mn000001', 'mu000001', 'mx000001']);
  assert.equal((await ids('')).at(-1), 'mx000001');
});

test('titles with the same value run A to Z whichever way the list is sorted', async () => {
  const items = ['Delta', 'Alpha', 'Charlie', 'Bravo'].map((title, i) => item('t000000' + i, { title, sort: title.toLowerCase(), year: title === 'Bravo' ? 2001 : 2000, added: 5, duration: 60_000, rating: 'PG' }));
  const { routes } = setup({ items, visible: { owner: new Set(items.map((i) => F + i.id)) }, profiles: { owner: { owner: true } } });
  const titles = async (q) => (await call(routes, 'GET', '/api/items?sort=' + q)).body.items.map((c) => c.title).join(' ');
  for (const sort of ['added', 'duration', 'rating']) for (const dir of ['asc', 'desc']) assert.equal(await titles(`${sort}&dir=${dir}`), 'Alpha Bravo Charlie Delta', sort + ' ' + dir);
  assert.equal(await titles('year'), 'Bravo Alpha Charlie Delta');
  assert.equal(await titles('year&dir=asc'), 'Alpha Charlie Delta Bravo');
  assert.equal(await titles('title&dir=desc'), 'Delta Charlie Bravo Alpha');
});

// ---------- music ----------
function songs() {
  const m = (id, kind, o) => item(id, { lib: 'music', kind, height: 0, rating: null, year: null, ...o });
  const items = [
    m('ar000001', 'artist', { title: 'Aurora', sort: 'aurora', added: 10 }),
    m('al000001', 'album', { title: 'Glass', parent: 'ar000001', sort: '2019 glass', year: 2019, added: 10, art: { poster: 'cafe01' } }),
    m('al000002', 'album', { title: 'Early', parent: 'ar000001', sort: '2001 early', year: 2001, added: 30 }),
    m('tr000001', 'track', { title: 'D2T1', parent: 'al000001', index: 1, sort: '0002 0001 d2t1', added: 10 }),
    m('tr000002', 'track', { title: 'D1T2', parent: 'al000001', index: 2, sort: '0001 0002 d1t2', added: 10, people: [{ name: 'Guest Singer', role: '', job: 'artist' }] }),
    m('tr000003', 'track', { title: 'D1T1', parent: 'al000001', index: 1, sort: '0001 0001 d1t1', added: 10 }),
    m('ar000002', 'artist', { title: 'Secret Band', sort: 'secret band', rating: 'R', added: 20 }),
    m('al000003', 'album', { title: 'Hidden Album', parent: 'ar000002', sort: '2020 hidden album', added: 20 }),
    m('tr000004', 'track', { title: 'Hidden Song', parent: 'al000003', index: 1, sort: '0001 0001 hidden song', added: 20 }),
    m('ar000003', 'artist', { ship: '~pel', title: 'Friend Artist', sort: 'friend artist' }),
    m('al000004', 'album', { ship: '~pel', title: 'Friend Album', parent: 'ar000003', sort: '2000 friend album', added: 40 }),
    item('m0000001', { title: 'Glass Film', added: 5 }),
  ];
  const all = new Set(items.map((i) => `${i.ship ?? '~fed'}:${i.id}`));
  const kid = new Set([...all].filter((r) => !/ar000002|al000003|tr000004/.test(r) && !r.includes('~pel')));
  return setup({
    items, visible: { owner: all, kid },
    profiles: { owner: { owner: true }, kid: { owner: false } },
    libs: [{ ship: '~fed', lid: 'music', name: 'Music', kind: 'music' }, { ship: '~fed', lid: 'movies', name: 'Movies', kind: 'movie' }, { ship: '~pel', lid: 'music', name: 'Pel', kind: 'music' }],
    watch: { owner: { [F + 'tr000001']: { pos: 12000, duration: 24000, done: false, plays: 0, at: 9 } } },
  });
}

test('music lists stay out of the film lists unless asked for', async () => {
  const { routes } = songs();
  const get = async (u, who) => (await call(routes, 'GET', u, { who })).body;
  assert.deepEqual((await get('/api/items')).items.map((c) => c.id), ['m0000001']);
  assert.deepEqual((await get('/api/items?lib=~fed:music')).items.map((c) => c.id).sort(), ['ar000001', 'ar000002']);
  assert.deepEqual((await get('/api/items?kind=album&lib=~fed:music')).items.map((c) => c.id), ['al000002', 'al000001', 'al000003']);
  // the year of an album and the number of a track order them on their own page only
  const titles = async (kind) => (await get('/api/items?kind=' + kind)).items.map((c) => c.title);
  assert.deepEqual(await titles('album'), ['Early', 'Friend Album', 'Glass', 'Hidden Album']);
  assert.deepEqual(await titles('track'), ['D1T1', 'D1T2', 'D2T1', 'Hidden Song']);
  assert.equal((await get('/api/items?kind=track')).total, 4);
  assert.equal((await get('/api/items?kind=album')).total, 4);
  assert.equal((await get('/api/items?lib=~fed:movies')).total, 1);
  assert.equal((await call(routes, 'GET', '/api/items?kind=season')).status, 400);
  const libs = (await get('/api/libraries')).find((l) => l.ref === '~fed:music');
  assert.deepEqual([libs.kind, libs.count], ['music', 2]);
});

test('a profile sees no music that the agent did not allow, anywhere', async () => {
  const { routes } = songs();
  const get = async (u) => (await call(routes, 'GET', u, { who: KID })).body;
  assert.deepEqual((await get('/api/items?lib=~fed:music')).items.map((c) => c.id), ['ar000001']);
  assert.deepEqual((await get('/api/items?kind=album')).items.map((c) => c.id).sort(), ['al000001', 'al000002']);
  assert.equal((await get('/api/items?kind=track')).total, 3);
  assert.equal((await call(routes, 'GET', '/api/items/~fed:tr000004', { who: KID })).status, 404);
  assert.equal((await call(routes, 'GET', '/api/items/~fed:al000003', { who: KID })).status, 404);
  assert.equal((await get('/api/libraries')).find((l) => l.ref === '~fed:music').count, 1);
  const all = JSON.stringify([await get('/api/home'), await get('/api/search?q=hidden'), await get('/api/search?q=secret'), await get('/api/items/~fed:ar000001')]);
  assert.ok(!/Hidden|Secret|ar000002|al000003|tr000004/.test(all));
  assert.equal((await call(routes, 'GET', '/api/art/~fed:al000003/poster/x', { who: KID })).status, 404);
});

test('an artist holds albums, an album holds tracks in disc order, and a track can be downloaded', async () => {
  const { routes, ctx } = songs();
  ctx.mirror.may = async (pid, ref, what) => ({ ok: what === 'load' && ref.includes('tr0') });
  const get = async (r) => (await call(routes, 'GET', '/api/items/' + r)).body;
  assert.deepEqual((await get('~fed:ar000001')).children.map((c) => c.id), ['al000002', 'al000001']);
  const al = await get('~fed:al000001');
  assert.deepEqual(al.children.map((c) => c.id), ['tr000003', 'tr000002', 'tr000001']);
  assert.deepEqual([al.related, al.download, al.parents.map((p) => p.id)], [[], false, ['ar000001']]);
  const tr = await get('~fed:tr000001');
  assert.deepEqual([tr.download, tr.parents.map((p) => p.id), tr.related, tr.next], [true, ['ar000001', 'al000001'], [], null]);
  assert.equal(al.art.poster, '/api/art/~fed:al000001/poster/cafe01');
});

test('home has a row of new albums, a friend gets a row of albums, and a song in progress is not continued', async () => {
  const { routes } = songs();
  const rows = (await call(routes, 'GET', '/api/home')).body.rows;
  const row = (id) => rows.find((r) => r.id === id);
  assert.deepEqual(row('recent-music').items.map((c) => c.id), ['al000002', 'al000003', 'al000001']);
  assert.equal(row('recent-music').title, 'Recently added music');
  assert.deepEqual(row('recent-movies').items.map((c) => c.id), ['m0000001']);
  assert.deepEqual(row('friend-~pel').items.map((c) => c.id), ['al000004']);
  assert.equal(row('continue'), undefined);
});

test('search finds artists before albums before tracks, and track artists are not people', async () => {
  const items = [
    item('t0000001', { kind: 'track', lib: 'music', title: 'Blue', sort: 'blue', parent: 'b0000001', people: [{ name: 'Blue Guest', role: '', job: 'artist' }] }),
    item('b0000001', { kind: 'album', lib: 'music', title: 'Blue', sort: 'blue', parent: 'a0000001' }),
    item('a0000001', { kind: 'artist', lib: 'music', title: 'Blue', sort: 'blue' }),
  ];
  const { routes } = setup({ items, visible: { owner: new Set(items.map((i) => F + i.id)) } });
  const r = (await call(routes, 'GET', '/api/search?q=blue')).body;
  assert.deepEqual(r.items.map((c) => c.kind), ['artist', 'album', 'track']);
  assert.deepEqual(r.people, []);
  assert.deepEqual((await call(routes, 'GET', '/api/person?name=Blue Guest')).body.items, []);
});

test('playlists come by name', async () => {
  const p = (name) => ({ name, at: 0, items: [] });
  const { routes } = setup({ lists: { kid: { later: [], playlists: { p1: p('mix 10'), p2: p('Rainy day'), p3: p('Mix 2'), p4: p('autumn') } } } });
  const { playlists } = (await call(routes, 'GET', '/api/lists', { who: KID })).body;
  assert.deepEqual(playlists.map((l) => l.name), ['autumn', 'Mix 2', 'mix 10', 'Rainy day']);
});

test('one edit apart is what a plain definition says', () => {
  const near = (a) => {
    const all = new Set([a]);
    for (let i = 0; i <= a.length; i++) {
      const l = a.slice(0, i), r = a.slice(i);
      all.add(l + r.slice(1));
      for (const c of 'ab') all.add(l + c + r).add(l + c + r.slice(1));
      if (r.length > 1) all.add(l + r[1] + r[0] + r.slice(2));
    }
    return all;
  };
  const list = [''];
  for (let i = 0; list[i].length < 5; i++) list.push(list[i] + 'a', list[i] + 'b');
  for (const a of list) for (const b of list) assert.equal(within1(a, a.length, b), near(a).has(b), `${a} ${b}`);
  assert.ok(within1('wonderlands', 9, 'wondreland'.slice(0, 9)), 'only the first letters count');
});

test('a friend with endless titles does not hold up a search', async () => {
  const long = (i) => Array.from({ length: 2500 }, (_, k) => 'w' + (i * 7 + k).toString(36).padStart(5, 'x')).join(' ');
  const items = Array.from({ length: 1000 }, (_, i) => item('a' + String(i).padStart(9, '0'), { ship: '~pel', title: long(i), genres: [long(i)] }));
  const { routes } = setup({ items, visible: { owner: new Set(items.map((i) => '~pel:' + i.id)) }, profiles: { owner: { owner: true } } });
  await call(routes, 'GET', '/api/search?q=a');
  const at = performance.now();
  await call(routes, 'GET', '/api/search?q=' + Array.from({ length: 14 }, (_, k) => 'abcde' + 'fghijk'[k % 6]).join('+'));
  assert.ok(performance.now() - at < 1500, `${Math.round(performance.now() - at)} ms`);
});

// A hidden film shares a genre with a visible one, and a hidden episode lies
// between a watched and an unwatched one. Each list must leave them out.
function hidden(extra = {}) {
  const items = [
    item('m0000001', { title: 'Harbor Lights', genres: ['Drama'], added: 5000 }),
    item('m0000003', { title: 'Secret Drama', genres: ['Drama'], labels: ['adult'], added: 9000 }),
    item('s0000001', { lib: 'tv', kind: 'show', title: 'Starlight Show', added: 100 }),
    item('se000001', { lib: 'tv', kind: 'season', parent: 's0000001', index: 1, title: 'Season 1' }),
    ...[1, 2, 3].map((i) => item(`e000000${i}`, { lib: 'tv', kind: 'episode', parent: 'se000001', index: i, title: `Ep ${i} Hidden`, added: 6000 + i })),
    item('s0000002', { lib: 'tv', kind: 'show', title: 'Blocked Show', added: 100 }),
    item('se000002', { lib: 'tv', kind: 'season', parent: 's0000002', index: 1, title: 'Season 1' }),
    item('e0000010', { lib: 'tv', kind: 'episode', parent: 'se000002', index: 1, title: 'Lone Episode', added: 8000 }),
  ];
  const all = new Set(items.map((i) => `~fed:${i.id}`));
  const kid = new Set([...all].filter((r) => !r.endsWith('m0000003') && !r.endsWith('e0000002') && !r.endsWith('s0000002')));
  const ctx = makeCtx({ items, visible: { owner: all, kid }, profiles: { owner: { owner: true }, kid: { owner: false } }, libs: [{ ship: '~fed', lid: 'movies', name: 'M', kind: 'movie' }, { ship: '~fed', lid: 'tv', name: 'TV', kind: 'show' }], ...extra });
  return browse(ctx);
}
const seen = async (r, u) => { const x = await call(r, 'GET', u, { who: KID }); assert.equal(x.status, 200, u); return JSON.stringify(x.body); };

test('related never names a hidden film', async () => {
  assert.ok(!(await seen(hidden(), '/api/items/~fed:m0000001')).includes('Secret'));
});

test('next up and next never name a hidden episode', async () => {
  const r = hidden({ watch: { kid: { [F + 'e0000001']: { pos: 1, duration: 1, done: true, plays: 1, at: 9 } } } });
  assert.ok(!(await seen(r, '/api/home')).includes('Ep 2'));
  assert.ok(!(await seen(r, '/api/items/~fed:s0000001')).includes('Ep 2'));
  assert.ok(!(await seen(r, '/api/items/~fed:e0000001')).includes('Ep 2'));
});

test('recently added never names a hidden show', async () => {
  const home = await seen(hidden(), '/api/home');
  assert.ok(home.includes('Lone Episode'));
  assert.ok(!home.includes('Blocked Show'));
});

test('a title is continued from 2% to 92% of its length, and at most 12 are related', async () => {
  const pos = [19, 20, 920, 921];
  const items = [...pos, ...Array(11).fill(0)].map((p, i) => item(`c00000${10 + i}`, { title: `Film ${10 + i}`, genres: ['Drama'] }));
  const watch = { owner: Object.fromEntries(pos.map((p, i) => [F + items[i].id, { pos: p, duration: 1000, done: false, plays: 1, at: i + 1 }])) };
  const { routes } = setup({ items, visible: { owner: new Set(items.map((i) => F + i.id)) }, watch });
  const get = async (u) => (await call(routes, 'GET', u, { who: OWNER })).body;
  const row = (await get('/api/home')).rows.find((r) => r.id === 'continue');
  assert.deepEqual(row.items.map((i) => i.title), ['Film 12', 'Film 11']);
  assert.equal((await get('/api/items/~fed:c0000010')).related.length, 12);
});

test('folder and label filters show nothing that the profile may not see', async () => {
  const row = (fid, parent, ...ids) => ({ fid, name: fid, parent, refs: new Set(ids.map((i) => F + i)) });
  const top = row('kidsfolder001', null, 'm0000001'), sub = row('kidssub00001', 'kidsfolder001', 'm0000002', 'm0000003'); // m3 is hidden: a leak the route must not pass on
  const secret = row('secretfolder', null, 'm0000003');
  const { routes } = setup({ folders: { kid: [top, sub], owner: [top, sub, secret] } });
  const get = (u, who = KID) => call(routes, 'GET', u, { who });
  const ids = async (u, who) => (await get(u, who)).body.items.map((i) => i.id);

  assert.deepEqual(await ids('/api/items?folder=kidsfolder001&deep=0'), ['m0000001']);
  assert.deepEqual((await ids('/api/items?folder=kidsfolder001')).sort(), ['m0000001', 'm0000002'], 'the folders inside count, as in /api/folders');
  assert.deepEqual((await ids('/api/items?folder=kidsfolder001&deep=1')).sort(), ['m0000001', 'm0000002']);
  assert.deepEqual(await ids('/api/items?folder=secretfolder', OWNER), ['m0000003']);
  const hidden = await get('/api/items?folder=secretfolder'), unknown = await get('/api/items?folder=nosuchfolder');
  assert.deepEqual([hidden.status, hidden.error, hidden.message], [404, 'missing', unknown.message]);
  assert.equal(unknown.status, 404);

  const two = await get('/api/items?label=horror&label=other', OWNER);
  assert.equal(two.body.total, 0);
  assert.equal((await get('/api/items?label=horror', OWNER)).body.total, 1);
  assert.deepEqual((await get('/api/items')).body.labels, []);
  assert.deepEqual((await get('/api/items', OWNER)).body.labels, ['horror']);
});

test('a folder lists every kind that can be filed, and its total is the count of /api/folders', async () => {
  const items = [
    item('m0000001', { title: 'Film' }), item('a0000001', { lib: 'music', kind: 'artist', title: 'Band' }),
    item('b0000001', { lib: 'music', kind: 'album', parent: 'a0000001', title: 'Record' }), item('t0000001', { lib: 'music', kind: 'track', parent: 'b0000001', title: 'Song' }),
    item('a0000002', { lib: 'music', kind: 'artist', title: 'Hidden Band' }),
  ];
  const all = new Set(items.map((i) => F + i.id)), kid = new Set([...all].filter((r) => !r.endsWith('a0000002')));
  const fold = { fid: 'mixedfolder01', name: 'Mixed', parent: null, refs: new Set(['m0000001', 'a0000001', 'b0000001', 'a0000002'].map((i) => F + i)) };
  const ctx = makeCtx({ items, visible: { owner: all, kid }, profiles: { owner: { owner: true }, kid: { owner: false } }, libs: [], folders: { kid: [fold], owner: [fold] } });
  const r = (await call(browse(ctx), 'GET', '/api/items?folder=mixedfolder01', { who: KID })).body;
  assert.deepEqual(r.items.map((i) => i.id).sort(), ['a0000001', 'b0000001', 'm0000001']);
  assert.equal(r.total, 3, 'the hidden artist is not counted, and the track was never in the folder');
});

// ---- TMDB data: related titles, cast pictures and person pages. Rows are in the shape that gateway/tmdb.js keeps.
import { Tmdb } from '../tmdb.js';

const KEY = '0123456789abcdef0123456789abcdef';
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const row = (id, over = {}) => ({ v: 2, id, faces: [], recs: [], coll: null, ...over });

function webWorld(o = {}) {
  const w = world();
  w.items = [
    item('m0000001', { title: 'Harbor Lights', year: 2001, people: [{ name: 'Ann Example', role: 'Mara', job: 'actor' }, { name: 'Typed Name', role: '', job: 'actor' }] }),
    item('m0000002', { title: 'Cafe Noir', year: 1999 }),
    item('m0000003', { title: 'Secret Horror', year: 2005, people: [{ name: 'Ann Example', role: '', job: 'actor' }] }),
    item('m0000004', { title: 'Plain', year: 2010 }),
    item('m0000005', { title: 'Folder Mate', year: 2011 }),
  ];
  const all = new Set(w.items.map((i) => F + i.id));
  w.visible = { owner: all, kid: new Set([...all].filter((r) => !r.endsWith('m0000003'))) };
  const ctx = makeCtx({ ...w, folders: o.folders ?? {} });
  ctx.db.exec("INSERT INTO settings VALUES ('tmdb', 'true')");
  ctx.tmdb = new Tmdb({ db: ctx.db, key: KEY, api: 'http://127.0.0.1:1/3', img: 'http://127.0.0.1:1/t/p', now: () => 1e12 });
  // a title is its id in titles, and what TMDB said about it is kept by that id
  const put = (iid, d) => {
    ctx.db.prepare('INSERT OR REPLACE INTO tmdb VALUES (?, ?, ?)').run(`by|movie|${d.id}`, 1e12, JSON.stringify(d));
    ctx.db.prepare('INSERT OR REPLACE INTO titles (iid, tmdb) VALUES (?, ?)').run(iid, d.id);
  };
  put('m0000001', row(7, { faces: [{ name: 'Ann Example', id: 31, photo: '/ann.jpg' }], recs: [8], coll: 99 }));
  put('m0000002', row(8, { coll: 99 }));
  put('m0000003', row(9, { faces: [{ name: 'Ann Example', id: 32, photo: '/ann.jpg' }, { name: 'Zed Hidden', id: 77, photo: '/zed.jpg' }], recs: [7] }));
  put('m0000004', row(10, { recs: [] }));
  ctx.tmdb.person = async (id) => (id === 31 ? { id: 31, bio: 'Ann is an actor.', born: '1970-01-02', died: '', place: 'Pier', photo: '/ann.jpg' } : null);
  ctx.tmdb.image = async (p) => { ctx.shot = p; return JPG; };
  return { ctx, routes: browse(ctx), tag: (p) => ctx.tmdb.tag(p) };
}
const ids = (b) => b.related.map((i) => i.id);

test('copies of one film are one card, by what the viewer may see and has watched', async () => {
  const { ctx, routes } = webWorld();
  const as = (who) => async (u) => (await call(routes, 'GET', u, { who })).body;
  const own = as(OWNER), kid = as(KID);
  const shown = async (get, q = '') => (await get('/api/items' + q)).items.map((i) => i.id);
  assert.equal((await shown(own)).length, 5);
  // 1, 2 and the hidden 3 are the same film now, and 2 is the best of them
  const match = (iid, id) => ctx.db.prepare('INSERT OR REPLACE INTO titles (iid, tmdb) VALUES (?, ?)').run(iid, id);
  for (const i of ['m0000001', 'm0000002', 'm0000003']) match(i, 7);
  ctx.titlesRev = 1;
  const x = await core(ctx).ix();
  x.byRef.get(F + 'm0000002').it.height = 2160;
  const r = await own('/api/items');
  assert.deepEqual([r.total, r.items.find((i) => i.copies).id, r.items.find((i) => i.copies).copies.sort()], [3, 'm0000002', [F + 'm0000001', F + 'm0000003']]);
  assert.equal((await own('/api/libraries'))[0].count, 3);
  assert.deepEqual((await own('/api/search?q=harbor')).items.map((i) => i.id), ['m0000001'], 'found by the name of either copy');
  assert.equal((await own('/api/home')).rows.find((w) => w.id === 'recent-movies').items.length, 3);
  const d = await own('/api/items/~fed:m0000001');
  assert.deepEqual(d.versions.map((v) => [v.ref, v.height]).slice(0, 1), [[F + 'm0000002', 2160]]);
  assert.equal(d.versions.length, 3);
  assert.ok(!d.related.some((i) => ['m0000002', 'm0000003'].includes(i.id)), 'no copy is its own related title');
  // the copies of a film of a series are one film there, and none is in "More like this"
  const saga = ['m0000001', 'm0000002', 'm0000004'].map((i) => x.byRef.get(F + i).it);
  for (const it of saga) it.collections = ['Saga'];
  const s4 = await own('/api/items/~fed:m0000004');
  assert.deepEqual(s4.series.items.map((i) => i.id), ['m0000002']);
  assert.ok(!s4.related.some((i) => ['m0000001', 'm0000002'].includes(i.id)));
  assert.deepEqual((await own('/api/items/~fed:m0000001')).series.items.map((i) => i.id), ['m0000004'], 'not its own copy');
  for (const it of saga) delete it.collections;
  // a hidden copy is not told of
  assert.ok(!JSON.stringify([await kid('/api/items'), await kid('/api/items/~fed:m0000001'), await kid('/api/home')]).includes('m0000003'));
  assert.equal((await kid('/api/items/~fed:m0000001')).versions.length, 2);
  // one watched copy makes the film watched, and stands for it
  ctx.mirror.watch = async () => new Map([[F + 'm0000001', { pos: 0, duration: 1, done: true, at: 5 }]]);
  assert.ok((await shown(own)).includes('m0000001'));
  assert.deepEqual((await shown(own, '?unwatched=1')).sort(), ['m0000004', 'm0000005']);
});

test('related titles use TMDB data, and never name or rank by a hidden title', async () => {
  const { ctx, routes } = webWorld();
  const get = (u, who = KID) => call(routes, 'GET', u, { who });
  // the owner sees the hidden film, which recommends this one, so it ranks first
  assert.deepEqual(ids((await get('/api/items/~fed:m0000001', OWNER)).body).slice(0, 2), ['m0000002', 'm0000003']);
  const kid = (await get('/api/items/~fed:m0000001')).body;
  assert.deepEqual(ids(kid), ['m0000002']);
  assert.ok(!JSON.stringify(kid).includes('m0000003') && !JSON.stringify(kid).includes('Zed'));
  // a title that only the hidden one recommends has nothing related for the kid
  assert.deepEqual(ids((await get('/api/items/~fed:m0000004')).body), []);
  // without the lookup the data is not used
  ctx.db.exec("UPDATE settings SET value = 'false'");
  const off = (await call(routes, 'GET', '/api/items/~fed:m0000001', { who: KID })).body;
  assert.ok(Array.isArray(off.related));
  assert.equal(off.faces, undefined);
});

test('a folder that the viewer may not see gives no points, and one that it may see does', async () => {
  const f = (fid, ...i) => ({ fid, name: fid, parent: null, refs: new Set(i.map((x) => F + x)) });
  const mate = f('matefolder001', 'm0000004', 'm0000005');
  const { routes } = webWorld({ folders: { kid: [mate], owner: [mate, f('hiddenfold001', 'm0000001', 'm0000005')] } });
  const kidSees = ids((await call(routes, 'GET', '/api/items/~fed:m0000004', { who: KID })).body);
  assert.deepEqual(kidSees, ['m0000005']);
  // m1 and m5 share only a folder that the kid cannot see: nothing for the kid, 3 points for the owner
  assert.ok(!ids((await call(routes, 'GET', '/api/items/~fed:m0000001', { who: KID })).body).includes('m0000005'));
  assert.ok(ids((await call(routes, 'GET', '/api/items/~fed:m0000001', { who: OWNER })).body).includes('m0000005'));
});

test('cast pictures come only for names that TMDB lists, and the page names no other', async () => {
  const { routes, tag } = webWorld();
  const d = (await call(routes, 'GET', '/api/items/~fed:m0000001', { who: KID })).body;
  assert.deepEqual(d.faces, { 'Ann Example': `/api/person/photo/${tag('/ann.jpg')}` });
  assert.ok(!('Typed Name' in d.faces), 'a typed name has no picture');
  assert.ok(!JSON.stringify(d).includes('ann.jpg'), 'no TMDB path goes to the client');
  assert.ok(!JSON.stringify(d).includes(KEY));
});

test('a person page shows what TMDB says only for the titles the viewer sees, and says nothing of hidden ones', async () => {
  const { routes } = webWorld();
  const get = (n, who = KID) => call(routes, 'GET', '/api/person?name=' + encodeURIComponent(n), { who });
  const p = (await get('Ann Example')).body;
  assert.deepEqual(p.items.map((i) => i.id), ['m0000001']);
  assert.deepEqual([p.bio, p.born, p.place, p.died], ['Ann is an actor.', '1970-01-02', 'Pier', null]);
  assert.match(p.photo, /^\/api\/person\/photo\/[0-9a-f]{12}$/);
  assert.equal((await get('Ann Example', OWNER)).body.items.length, 2);
  assert.equal((await get("Ann Example", OWNER)).body.bio, null, "the hidden film names another id, which only the owner sees");
  // a name that only a hidden title has looks like a name that nobody has
  const hidden = (await get('Zed Hidden')).body, none = (await get('Nobody At All')).body;
  assert.deepEqual({ ...hidden, name: '' }, { ...none, name: '' });
  assert.deepEqual(hidden.items, []);
  // a name that the owner typed, and TMDB does not list, has no page of TMDB's
  const typed = (await get('Typed Name')).body;
  assert.deepEqual([typed.bio, typed.photo, typed.items.length], [null, null, 1]);
});

test('two TMDB ids under one name give no biography', async () => {
  const { ctx, routes } = webWorld();
  ctx.db.prepare('INSERT OR REPLACE INTO tmdb VALUES (?, ?, ?)').run('by|movie|10', 1e12 + 1, JSON.stringify(row(10, { faces: [{ name: 'Ann Example', id: 32, photo: '/other.jpg' }] })));
  ctx.mirror.emit('changed');
  const items = ctx.mirror.all;
  ctx.mirror.all = async () => (await items()).map((i) => (i.id === 'm0000004' ? { ...i, people: [{ name: 'Ann Example', role: '', job: 'actor' }] } : i));
  ctx.mirror.emit('changed');
  const p = (await call(routes, 'GET', '/api/person?name=Ann Example', { who: KID })).body;
  assert.deepEqual([p.items.length, p.bio, p.photo], [2, null, null]);
});

test('a person photo is served only to a viewer who may see a title with that person', async () => {
  const { ctx, routes, tag } = webWorld();
  const get = async (u, who = KID) => {
    const res = { h: {}, setHeader(k, v) { this.h[k] = v; }, end(b) { this.body = b; } };
    const r = await call(routes, 'GET', u, { who, res });
    return { ...r, res };
  };
  const ok = await get(`/api/person/photo/${tag('/ann.jpg')}?w=300`);
  assert.equal(ok.status, 200);
  assert.equal(ctx.shot, 'tmdb:h632/ann.jpg');
  assert.deepEqual(ok.res.body, JPG);
  assert.equal(ok.res.h['Content-Type'], 'image/jpeg');
  const hidden = await get(`/api/person/photo/${tag('/zed.jpg')}`), unknown = await get('/api/person/photo/000000000000'), bad = await get('/api/person/photo/..%2Fx');
  for (const r of [hidden, unknown, bad]) assert.deepEqual([r.status, r.error, r.message], [404, 'missing', 'That item is not here.']);
  assert.equal((await get(`/api/person/photo/${tag('/zed.jpg')}`, OWNER)).status, 200);
  // the lookup switched off: nothing is served
  ctx.db.exec("UPDATE settings SET value = 'false'");
  ctx.mirror.emit('changed');
  assert.equal((await get(`/api/person/photo/${tag('/ann.jpg')}`)).status, 404);
});

test('without a TMDB key the page and the person are plain and without errors', async () => {
  const w = world();
  const ctx = makeCtx(w);
  ctx.tmdb = new Tmdb({ db: ctx.db, key: '' });
  const routes = browse(ctx);
  const d = (await call(routes, 'GET', '/api/items/~fed:m0000001', { who: KID })).body;
  assert.equal(d.faces, undefined);
  const p = (await call(routes, 'GET', '/api/person?name=Ann Example', { who: KID })).body;
  assert.deepEqual([p.bio, p.born, p.died, p.place, p.photo], [null, null, null, null, null]);
  assert.equal((await call(routes, 'GET', '/api/person/photo/000000000000', { who: KID })).status, 404);
});

test('a pick of the owner shows on the page at once, and a stale cache is not used after it', async () => {
  const { ctx, routes } = webWorld();
  const rel = async () => ids((await call(routes, 'GET', '/api/items/~fed:m0000004', { who: OWNER })).body);
  assert.deepEqual(await rel(), []); // the page was built, and is kept for a minute
  // the owner says that Plain is TMDB 8, the film that m0000002 is: the same collection and a recommendation
  ctx.db.prepare('INSERT OR REPLACE INTO tmdb VALUES (?, ?, ?)').run('by|movie|7', 1e12 + 1, JSON.stringify(row(7, { recs: [8] })));
  ctx.db.prepare('INSERT OR REPLACE INTO titles VALUES (?, 7, 1)').run('m0000004');
  assert.deepEqual(await rel(), [], 'still the old page until it is told');
  ctx.titlesRev = 1;
  assert.ok((await rel()).includes('m0000002'));
});

test('the match goes by the id kept for the title, not by its name, so an edited title or a missing year still has its faces', async () => {
  const { ctx, routes } = webWorld();
  const items = ctx.mirror.all;
  // by hand: another title and no year. The row that the name would have found is another film's.
  ctx.mirror.all = async () => (await items()).map((i) => (i.id === 'm0000001' ? { ...i, title: 'Cafe Noir', year: null } : i));
  ctx.mirror.emit('changed');
  const d = (await call(routes, 'GET', '/api/items/~fed:m0000001', { who: KID })).body;
  assert.deepEqual(Object.keys(d.faces ?? {}), ['Ann Example'], 'its own cast, not the cast of the film that its name is now');
  assert.ok(ids(d).includes('m0000002'), 'its own recommendation');
});

test('a library of 12,000 titles with 20 people each never holds up the loop for long, and a page is quick when warm', async () => {
  const N = 12_000;
  const people = (n) => Array.from({ length: 20 }, (_, k) => ({ name: `Person ${(n * 7 + k) % 3000}`, role: '', job: 'actor' }));
  const items = Array.from({ length: N }, (_, n) => item(`m${String(n).padStart(7, '0')}`, { title: `Film ${n}`, year: 1950 + (n % 70), genres: [`G${n % 20}`], people: people(n) }));
  const all = new Set(items.map((i) => F + i.id));
  const ctx = makeCtx({ items, visible: { owner: all }, profiles: { owner: { owner: true } }, libs: [] });
  ctx.db.exec("INSERT INTO settings VALUES ('tmdb', 'true')");
  ctx.tmdb = new Tmdb({ db: ctx.db, key: KEY, api: 'http://127.0.0.1:1/3', img: 'http://127.0.0.1:1/t/p', now: () => 1e12 });
  ctx.db.exec('BEGIN');
  const ins = ctx.db.prepare('INSERT INTO tmdb VALUES (?, ?, ?)'), it = ctx.db.prepare('INSERT INTO titles (iid, tmdb) VALUES (?, ?)');
  items.forEach((i, n) => {
    const faces = Array.from({ length: 20 }, (_, k) => ({ name: `Person ${(n * 7 + k) % 3000}`, id: 1000 + ((n * 7 + k) % 3000), photo: `/f${(n * 7 + k) % 3000}.jpg` }));
    ins.run(`by|movie|${n + 1}`, 1e12, JSON.stringify(row(n + 1, { faces, recs: [(n + 5) % N + 1], coll: n % 500 })));
    it.run(i.id, n + 1);
  });
  ctx.db.exec('COMMIT');
  const routes = browse(ctx);
  let worst = 0, last = performance.now(), run = true;
  const beat = () => { const t = performance.now(); worst = Math.max(worst, t - last); last = t; if (run) setImmediate(beat); };
  setImmediate(beat);
  // the index of the titles is the router's, and is made first: what is timed is what this lane adds
  await core(ctx).ix();
  worst = 0;
  last = performance.now();
  const t0 = performance.now();
  const d = (await call(routes, 'GET', '/api/items/~fed:m0000010', { who: OWNER })).body;
  const cold = performance.now() - t0;
  assert.ok(Object.keys(d.faces).length > 0);
  // the mirror says something changed, and TMDB did not: no rebuild from nothing
  ctx.mirror.emit('changed');
  await core(ctx).ix();
  last = performance.now();
  const t1 = performance.now();
  await call(routes, 'GET', '/api/items/~fed:m0000011', { who: OWNER });
  const changed = performance.now() - t1;
  const t2 = performance.now();
  await call(routes, 'GET', '/api/items/~fed:m0000012', { who: OWNER });
  const warm = performance.now() - t2;
  // who is in which title is built when a page or a search asks, in turns
  ctx.mirror.emit('changed');
  assert.equal((await core(ctx).ix()).pp, undefined);
  last = performance.now();
  assert.ok((await call(routes, 'GET', '/api/search?q=person%2012', { who: OWNER })).body.people.length > 0);
  assert.ok((await core(ctx).ix()).pp);
  run = false;
  console.log(`# 12,000 titles: first page ${cold.toFixed(0)} ms, after a change ${changed.toFixed(0)} ms, warm ${warm.toFixed(0)} ms, longest block of the loop ${worst.toFixed(0)} ms`);
  assert.ok(worst < 100, `the loop was held up for ${worst} ms`);
  assert.ok(warm < 40, `a warm page took ${warm} ms`);
});

test('a search says a name as a visible title spells it, and builds who is in which title only when it is asked', async () => {
  const items = [
    item('m0000001', { title: 'Hidden One', people: [{ name: 'ZED SECRET', role: '', job: 'actor' }] }),
    item('m0000002', { title: 'Open Two', people: [{ name: 'Zed Secret', role: '', job: 'actor' }] }),
  ];
  const all = new Set(items.map((i) => F + i.id));
  const ctx = makeCtx({ items, visible: { owner: all, kid: new Set([F + 'm0000002']) }, profiles: { owner: { owner: true }, kid: { owner: false } }, libs: [] });
  const routes = browse(ctx);
  assert.equal((await core(ctx).ix()).pp, undefined);
  const r = (await call(routes, 'GET', '/api/search?q=zed', { who: KID })).body;
  assert.deepEqual(r.people.map((p) => p.name), ['Zed Secret']);
  assert.ok((await core(ctx).ix()).pp);
});

// ---- series and trailers
function seriesWorld() {
  const d = (id, title, year, over = {}) => item(id, { title, year, genres: ['Drama'], collections: ['Harbor'], ...over });
  const items = [
    d('m0000001', 'Harbor Lights', 2001), d('m0000002', 'Harbor Dawn', 1999), d('m0000003', 'Harbor Secret', 2005),
    d('m0000004', 'Harbor Late', 2010, { aired: '2010-09-01' }), d('m0000005', 'Harbor Early', 2010, { aired: '2010-02-01' }),
    d('m0000006', 'Other Drama', 2003, { collections: [] }), d('m0000007', 'Alone Drama', 2004, { collections: ['Only Me'] }),
  ];
  const all = new Set(items.map((i) => F + i.id));
  const ctx = makeCtx({ items, visible: { owner: all, kid: new Set([...all].filter((r) => !r.endsWith('m0000003'))) }, profiles: { owner: { owner: true }, kid: { owner: false } } });
  return { ctx, routes: browse(ctx) };
}
const names = (l) => l.map((i) => i.title);

test('a film page lists the series that this viewer may see in release order, and "more like this" does not repeat it', async () => {
  const { routes } = seriesWorld();
  const get = (u, who) => call(routes, 'GET', u, { who }).then((r) => r.body);
  const owner = await get('/api/items/~fed:m0000001', OWNER);
  assert.deepEqual([owner.series.name, names(owner.series.items)], ['Harbor', ['Harbor Dawn', 'Harbor Secret', 'Harbor Early', 'Harbor Late']]);
  assert.deepEqual(names(owner.related), ['Other Drama', 'Alone Drama']);
  const kid = await get('/api/items/~fed:m0000001', KID);
  assert.deepEqual(names(kid.series.items), ['Harbor Dawn', 'Harbor Early', 'Harbor Late']);
  assert.ok(!JSON.stringify(kid).includes('Secret'), 'a hidden film leaves no trace, not even a count');
  assert.ok(!names(kid.related).some((n) => n.startsWith('Harbor')));
  // a film that is the only one of its series that the viewer sees has no row
  assert.equal((await get('/api/items/~fed:m0000007', KID)).series, undefined);
  assert.equal((await get('/api/items/~fed:m0000006', KID)).series, undefined);
});

test('a collection lists its films by release day, not by title', async () => {
  const { routes } = seriesWorld();
  const list = (await call(routes, 'GET', '/api/items?collection=Harbor&sort=year&dir=asc', { who: OWNER })).body.items;
  assert.deepEqual(names(list), ['Harbor Dawn', 'Harbor Lights', 'Harbor Secret', 'Harbor Early', 'Harbor Late']);
});

test('a trailer goes only to a profile with no age limit, its own or a group\'s, and never when the agent cannot say', async () => {
  const { ctx, routes } = webWorld();
  ctx.db.prepare('UPDATE tmdb SET data = ? WHERE key = ?').run(JSON.stringify(row(7, { trailer: 'dQw4w9WgXcQ' })), 'by|movie|7');
  const scry = ctx.ship.scry;
  const access = (profiles) => { ctx.ship.scry = async (p) => (p === '/access' ? { profiles } : scry(p)); };
  const at = async (pid, owner = false) => (await call(routes, 'GET', '/api/items/~fed:m0000001', { who: { pid, owner } })).body.trailer;
  access({ owner: { age: null }, kid: { age: 10 } });
  assert.equal(await at('owner', true), 'dQw4w9WgXcQ');
  assert.equal(await at('kid'), undefined, 'an age limit, whether it is the profile\'s own or a group\'s, says no');
  const fresh = webWorld();
  fresh.ctx.db.prepare('UPDATE tmdb SET data = ? WHERE key = ?').run(JSON.stringify(row(7, { trailer: 'dQw4w9WgXcQ' })), 'by|movie|7');
  // the agent cannot be asked: no trailer, also for the owner
  assert.equal((await call(fresh.routes, 'GET', '/api/items/~fed:m0000001', { who: OWNER })).body.trailer, undefined);
});

test('a random draw never names a title that the profile may not see, and keeps the other sorts in order', async () => {
  const mins = (m) => m * 60000;
  const items = [
    item('m0000001', { title: 'Short One', genres: ['Comedy'], duration: mins(80) }),
    item('m0000002', { title: 'Secret Short', genres: ['Comedy'], duration: mins(70) }),
    item('m0000003', { title: 'Long One', genres: ['Comedy'], duration: mins(150) }),
    item('m0000004', { title: 'Middle One', genres: ['Drama'], duration: mins(100) }),
  ];
  const all = new Set(items.map((i) => F + i.id));
  const kid = new Set([...all].filter((r) => !r.endsWith('m0000002')));
  const { routes } = setup({ items, visible: { owner: all, kid } });
  const draw = async (who, u) => (await call(routes, 'GET', '/api/items?sort=random&limit=4&' + u, { who })).body;
  for (let i = 0; i < 30; i++) {
    const b = await draw(KID, 'maxDuration=120&genre=Comedy');
    assert.deepEqual(b.items.map((c) => c.id), ['m0000001']);
    assert.ok(!(await draw(KID, '')).items.some((c) => c.id === 'm0000002'));
  }
  assert.deepEqual((await draw(OWNER, 'maxDuration=90')).items.map((c) => c.id).sort(), ['m0000001', 'm0000002']);
  assert.equal((await draw(KID, 'maxDuration=10')).total, 0);
  assert.equal((await call(routes, 'GET', '/api/items?sort=random&maxDuration=x', { who: KID })).status, 400);
  // the order is really random: four titles in more than one order
  const orders = new Set();
  for (let i = 0; i < 40; i++) orders.add((await draw(OWNER, '')).items.map((c) => c.id).join());
  assert.ok(orders.size > 1);
  // the other sorts still page
  const page = async (o) => (await call(routes, 'GET', '/api/items?sort=title&limit=2&offset=' + o, { who: OWNER })).body.items.map((c) => c.id);
  assert.deepEqual([...await page(0), ...await page(2)].sort(), ['m0000001', 'm0000002', 'm0000003', 'm0000004']);
});
