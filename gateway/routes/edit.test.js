import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseNfo } from '../nfo.js';
import { call, item, makeCtx } from '../routes-testkit.js';
import browse from './browse.js';
import edit from './edit.js';

const setup = (over = {}) => {
  const ctx = makeCtx({ items: [item('m0000001', { title: 'Mine' })], visible: { owner: new Set(['~fed:m0000001']) }, ...over });
  return { ctx, routes: edit(ctx) };
};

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


test('what a scan can find can be saved again as an edit', async () => {
  const { ctx, routes } = setup();
  const tags = (t, n) => Array.from({ length: n }, (_, i) => `<${t}>${i} ${'long '.repeat(40)}</${t}>`).join('');
  const { title, year, rating, labels, genres, collections, summary } = parseNfo(`<movie><title>${'t'.repeat(400)}</title><year>1999</year>
    <mpaa>Not Rated Unrated Edition of 1999</mpaa>${tags('tag', 60)}${tags('genre', 30)}<set><name>${'s'.repeat(400)}</name></set><plot>${'p'.repeat(5000)}</plot></movie>`);
  assert.ok(labels[0].length > 90 && labels.length === 60);
  const r = await call(routes, 'PUT', '/api/admin/items/m0000001', { body: { title, year, rating, labels, genres, collections, summary } });
  assert.equal(r.status, 200, r.message);
  assert.deepEqual(ctx.pokes.at(-1).edit.edit.labels, labels);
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


test('the owner reads both the scanned item and the edit', async () => {
  const { ctx, routes } = setup();
  const seen = [];
  ctx.ship.scry = async (p) => { seen.push(p); if (p.endsWith('m0000001')) return { scanned: { id: 'm0000001' }, edit: { rating: 'R' } }; throw Object.assign(new Error('x'), { status: 404 }); };
  const r = await call(routes, 'GET', '/api/admin/items/m0000001');
  assert.deepEqual(r.body, { scanned: { id: 'm0000001' }, edit: { rating: 'R' }, held: [] });
  assert.deepEqual(seen, ['/item/m0000001']);
  assert.equal((await call(routes, 'GET', '/api/admin/items/m0000009')).status, 404);
  assert.equal((await call(routes, 'GET', '/api/admin/items/BAD')).status, 404);
});

test('the new fields, clearing and going back', async () => {
  const { ctx, routes } = setup();
  const put = async (body) => {
    assert.equal((await call(routes, 'PUT', '/api/admin/items/m0000001', { body })).status, 200);
    return ctx.pokes.at(-1).edit.edit;
  };
  const people = [{ name: 'Ann', role: 'Mara', job: 'actor' }, { name: 'Bo', role: '', job: 'director' }];
  assert.deepEqual(await put({ people, studio: 'Fjord', tagline: '', aired: '1999-02-03' }), { people, studio: 'Fjord', tagline: '', aired: '1999-02-03' });
  assert.deepEqual(await put({ people: [], aired: '' }), { people: [], aired: '' }, 'empty is a value that clears');
  assert.deepEqual(await put({ studio: null, people: null, aired: null }), { studio: null, people: null, aired: null }, 'null goes back to the scan');
  // per field: a form that names only the year must not touch the rating
  assert.deepEqual(await put({ clear: { year: true } }), { clear: { year: true } }, 'stale clear: only the named field');
  assert.deepEqual(await put({ clear: { rating: false } }), { clear: { rating: false } });
  assert.deepEqual(await put({ clear: ['rating'] }), { clear: { year: false, rating: true } }, 'a list names both fields');
  assert.deepEqual(await put({ clear: null }), { clear: { year: false, rating: false } });
  assert.deepEqual(await put({ clear: { year: true }, year: null }), { clear: { year: true }, year: null });
  assert.deepEqual(Object.keys(await put({ tags: ['x'], art: { poster: 'a' }, title: 'T' })).sort(), ['sort', 'title'], 'tags and art have pokes of their own');
  const n = ctx.pokes.length;
  for (const body of [{ clear: ['year'], year: 1999 }, { clear: { rating: true }, rating: 'R' }, { clear: ['title'] }, { clear: 'year' }, { clear: {} }, { clear: { title: true } }, { clear: { year: 1 } },
    { aired: ['1999-01-01'] }, { aired: ['', ''] }, { title: 'a\0b' }, { title: 'a\ud800' }, { labels: ['  '] }, { labels: ['x', '\n'] }, { genres: ['\0'] }, { people: [{ name: 'a\ud800', role: '', job: 'actor' }] }, { aired: '1999' }, { aired: '1999-2-3' },
    { people: [{ name: '', role: '', job: 'actor' }] }, { people: [{ name: 'A', role: '', job: 'boss' }] }, { people: [{ name: 'A', role: 'x'.repeat(301), job: 'actor' }] },
    { people: Array(101).fill({ name: 'A', role: '', job: 'actor' }) }, { people: 'x' }, { people: [null] }, { studio: 'x'.repeat(301) }, { tagline: 5 }]) {
    assert.equal((await call(routes, 'PUT', '/api/admin/items/m0000001', { body })).status, 400, JSON.stringify(body).slice(0, 50));
  }
  assert.equal(ctx.pokes.length, n);
});

test('a tag is added or removed, and the labels of the edit are never in the poke', async () => {
  const { ctx, routes } = setup({ items: [item('m0000001'), item('m0000002'), item('m0000003', { ship: '~pel' })] });
  const tag = (body) => call(routes, 'POST', '/api/admin/tags', { body });
  const r = await tag({ refs: ['~fed:m0000001', '~fed:m0000002', '~fed:m0000001'], add: ['Heist', 'Heist'], del: ['Old'] });
  assert.deepEqual(r.body, { changed: ['~fed:m0000001', '~fed:m0000002'], unchanged: [], unknown: [], missing: [], error: null });
  assert.deepEqual(ctx.pokes, [{ tag: { iids: ['m0000001', 'm0000002'], add: ['Heist'], del: ['Old'] } }]);
  assert.deepEqual((await tag({ refs: ['~fed:m0000001'], add: ['x'] })).body.changed, ['~fed:m0000001'], 'del may be left out');
  assert.equal(Object.keys(ctx.pokes.at(-1).tag).includes('labels'), false);
});

test('a tag request that is not valid changes nothing', async () => {
  const { ctx, routes } = setup({ items: [item('m0000001'), item('m0000003', { ship: '~pel' })] });
  const tag = (body) => call(routes, 'POST', '/api/admin/tags', { body });
  const good = '~fed:m0000001';
  for (const [body, status] of [[{ refs: [good, '~pel:m0000003'], add: ['a'] }, 404], [{ refs: [good, 5], add: ['a'] }, 400],
    [{ refs: [], add: ['a'] }, 400], [{ refs: [good] }, 400], [{ refs: [good], add: [] }, 400], [{ refs: [good], add: [''] }, 400], [{ refs: [good], add: ['x'.repeat(101)] }, 400],
    [{ refs: [good], add: Array.from({ length: 51 }, (_, i) => 't' + i) }, 400], [{ refs: [good], del: 'a' }, 400], [{ add: ['a'] }, 400], [null, 400]]) {
    assert.equal((await tag(body)).status, status, JSON.stringify(body)?.slice(0, 60));
  }
  assert.deepEqual(ctx.pokes, []);
});

const many = (n) => {
  const items = Array.from({ length: n }, (_, i) => item('m' + String(i).padStart(7, '0')));
  return { items, refs: items.map((i) => '~fed:' + i.id), ...setup({ items }) };
};
const tagAll = (routes, refs) => call(routes, 'POST', '/api/admin/tags', { body: { refs, add: ['Heist'] } });

test('one title that the agent refuses is found by halving and the others are tagged', async () => {
  const { ctx, routes, refs } = many(450);
  const real = ctx.ship.poke;
  ctx.ship.poke = async (a) => { if (a.tag.iids.includes('m0000300')) throw new Error('nack'); return real(a); };
  const r = await tagAll(routes, refs);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.unchanged, [refs[300]]);
  assert.equal(r.body.changed.length, 449);
  assert.ok(!r.body.changed.includes(refs[300]));
  assert.match(r.body.error, /did not accept/);
  assert.deepEqual([r.body.unknown, r.body.missing], [[], []]);
});

test('an unknown outcome is not a refusal: nothing is halved, nothing more is tried, and the titles say so', async () => {
  const { ctx, routes, refs } = many(450);
  const real = ctx.ship.poke;
  let n = 0;
  ctx.ship.poke = async (a) => { if (++n === 2) throw Object.assign(new Error('gone'), { code: 'unknown' }); return real(a); };
  const r = await tagAll(routes, refs);
  assert.deepEqual(r.body.changed, refs.slice(0, 200));
  assert.deepEqual(r.body.unknown, refs.slice(200, 400));
  assert.deepEqual(r.body.unchanged, refs.slice(400));
  assert.match(r.body.error, /may have applied/);
  assert.equal(n, 2, 'no poke after the unknown one');
});

test('a title that has gone is reported, and the rest is tagged', async () => {
  const { ctx, routes } = setup({ items: [item('m0000001'), item('m0000002')] });
  const r = await tagAll(routes, ['~fed:m0000001', '~fed:m0000009', '~fed:m0000002']);
  assert.deepEqual(r.body, { changed: ['~fed:m0000001', '~fed:m0000002'], unchanged: [], unknown: [], missing: ['~fed:m0000009'], error: null });
  assert.deepEqual(ctx.pokes[0].tag.iids, ['m0000001', 'm0000002']);
  const none = await tagAll(routes, ['~fed:m0000009']);
  assert.deepEqual([none.body.changed, none.body.missing, ctx.pokes.length], [[], ['~fed:m0000009'], 1]);
});

test('every route is for the owner, and a ship that is away is a 503 and not a refusal', async () => {
  const { ctx, routes } = setup();
  assert.deepEqual(routes.map(([, p, need]) => [p.startsWith('/api/admin/'), need]), routes.map(() => [true, 'owner']));
  ctx.ship.up = false;
  ctx.ship.scry = async () => { throw Object.assign(new Error('x'), { name: 'Unavailable' }); };
  for (const [m, u, body] of [['GET', '/api/admin/items/m0000001'], ['PUT', '/api/admin/items/m0000001', { title: 'x' }]]) {
    const r = await call(routes, m, u, { body });
    assert.equal(r.status, 503, m);
  }
  const t = await tagAll(routes, ['~fed:m0000001']);
  assert.deepEqual([t.status, t.body.unchanged], [200, ['~fed:m0000001']]);
  assert.match(t.body.error, /not running/);
});

test('the ship being down changes nothing of a tag request, and says so', async () => {
  const { ctx, routes } = setup();
  ctx.ship.up = false;
  const r = await call(routes, 'POST', '/api/admin/tags', { body: { refs: ['~fed:m0000001'], add: ['a'] } });
  assert.deepEqual([r.body.changed, r.body.unchanged.length], [[], 1]);
});

// what the agent is asked, read back from the path: a list of actions
const asked = (p) => JSON.parse(Buffer.from(p.slice('/would/'.length), 'hex').reverse().toString());
const answer = (gain, lose = { count: 0, refs: [] }) => ({ profiles: { kid: { gain, lose } }, ships: {} });
const would = (routes, body) => call(routes, 'POST', '/api/admin/would', { body });

test('the question who sees more goes to the agent, with the same checks as the write, and names the titles', async () => {
  const { ctx, routes } = setup({ items: [item('m0000001', { title: 'Mine' })] });
  const seen = [];
  ctx.ship.scry = async (p) => { seen.push(p); return answer({ count: 1, refs: ['~fed:m0000001'] }); };
  const r = await would(routes, { iid: 'm0000001', edit: { rating: 'PG' } });
  assert.equal(r.need, 'owner');
  assert.deepEqual(asked(seen[0]), [{ edit: { iid: 'm0000001', edit: { rating: 'PG' } } }]);
  assert.deepEqual(r.body, { ships: {}, profiles: { kid: { gain: { count: 1, titles: [{ ref: '~fed:m0000001', title: 'Mine' }] }, lose: { count: 0, titles: [] } } } });
  for (const body of [{ iid: 'm0000001', edit: { year: 10 } }, { iid: 'm0000009', edit: { year: 1999 } }, { iid: 'm0000001', edit: { aired: [''] } }, {}, { tags: { refs: ['~fed:m0000001'] } }]) {
    assert.ok([400, 404].includes((await would(routes, body)).status), JSON.stringify(body));
  }
  assert.equal(seen.length, 1, 'a request that is not valid is not asked');
  assert.equal(ctx.pokes.length, 0, 'asking changes nothing');
});

test('a title of a friend is named with the friend', async () => {
  const { ctx, routes } = setup({ items: [item('m0000001', { title: 'Mine' }), item('m0000003', { ship: '~pel', title: 'Theirs' })] });
  ctx.ship.scry = async () => answer({ count: 2, refs: ['~fed:m0000001', '~pel:m0000003'] });
  const r = await would(routes, { iid: 'm0000001', edit: { rating: 'PG' } });
  assert.deepEqual(r.body.profiles.kid.gain.titles.map((t) => t.title), ['Mine', 'Theirs (from ~pel)']);
});

test('the fields and the tags of one save reach the agent as one question, in order', async () => {
  const { ctx, routes } = setup();
  const seen = [];
  ctx.ship.scry = async (p) => { seen.push(asked(p)); return answer({ count: 0, refs: [] }); };
  const r = await would(routes, { iid: 'm0000001', edit: { rating: 'PG' }, tags: { refs: ['~fed:m0000001'], del: ['adult'] } });
  assert.equal(r.status, 200);
  assert.deepEqual(seen[0], [{ edit: { iid: 'm0000001', edit: { rating: 'PG' } } }, { tag: { iids: ['m0000001'], add: [], del: ['adult'] } }]);
  assert.equal(seen.filter((x) => x.length === 2).length, 1, 'only one question holds both');
});

test('the part that opens fewer titles is saved first', async () => {
  const { ctx, routes } = setup();
  const asks = async (gainOf) => {
    ctx.ship.scry = async (p) => { const a = asked(p); return answer({ count: gainOf(a), refs: [] }); };
    return (await would(routes, { iid: 'm0000001', edit: { rating: 'PG' }, tags: { refs: ['~fed:m0000001'], del: ['adult'] } })).body.order;
  };
  // each alone opens nothing, or the edit alone opens one: the tags go first
  assert.deepEqual(await asks((a) => (a.length === 1 && a[0].edit ? 1 : 0)), ['tags', 'edit']);
  assert.deepEqual(await asks((a) => (a.length === 1 && a[0].tag ? 1 : 0)), ['edit', 'tags']);
});

test('a friend who gains is shown, and counts for which part goes first', async () => {
  const { ctx, routes } = setup();
  const side = (count) => ({ gain: { count, refs: count ? ['~fed:m0000001'] : [] }, lose: { count: 0, refs: [] } });
  const asks = async (gainOf) => {
    ctx.ship.scry = async (p) => { const a = asked(p); return { profiles: {}, ships: { '~pel': side(gainOf(a)) } }; };
    return would(routes, { iid: 'm0000001', edit: { rating: 'PG' }, tags: { refs: ['~fed:m0000001'], del: ['adult'] } });
  };
  const r = await asks((a) => (a.length === 1 && a[0].edit ? 1 : 0));
  assert.deepEqual(r.body.order, ['tags', 'edit'], 'only a friend gains from the edit, so the tags go first');
  assert.equal((await asks((a) => (a.length === 1 && a[0].tag ? 1 : 0))).body.order[0], 'edit');
  const both = await asks((a) => (a.length === 2 ? 1 : 0));
  assert.deepEqual(both.body.ships['~pel'].gain.titles, [{ ref: '~fed:m0000001', title: 'Mine' }], 'the friend is named in the answer');
  assert.deepEqual(both.body.profiles, {});
});

test('tags that cannot affect each other are asked in parts, and a family is never split', async () => {
  const items = [
    ...Array.from({ length: 380 }, (_, i) => item('m' + String(i).padStart(7, '0'), { title: 'T' + i })),
    item('show0001', { kind: 'show' }), item('seas0001', { kind: 'season', parent: 'show0001' }), item('epis0001', { kind: 'episode', parent: 'seas0001' }),
  ];
  const { ctx, routes } = setup({ items });
  const seen = [];
  ctx.ship.scry = async (p) => { const a = asked(p); seen.push(a); return answer({ count: a[0].tag.iids.length, refs: [] }); };
  // the members of the family are far apart in the selection
  const refs = [items[380], ...items.slice(0, 380), items[381], items[382]].map((i) => '~fed:' + i.id);
  const r = await would(routes, { tags: { refs, add: ['Heist'] } });
  assert.equal(r.status, 200, r.message);
  assert.ok(seen.length > 1, 'it did not fit in one path');
  const fam = seen.filter((a) => a[0].tag.iids.some((x) => ['show0001', 'seas0001', 'epis0001'].includes(x)));
  assert.equal(fam.length, 1, 'the show, its season and its episode are in one question');
  assert.deepEqual(fam[0][0].tag.iids.filter((x) => /^(show|seas|epis)/.test(x)).sort(), ['epis0001', 'seas0001', 'show0001']);
  assert.equal(seen.flatMap((a) => a[0].tag.iids).length, 383, 'every title once');
  assert.equal(r.body.profiles.kid.gain.count, 383);
  assert.equal((await would(routes, { tags: { refs: [...refs, '~pel:m0000001'], add: ['x'] } })).status, 404);
});
test('a family that does not fit in a path, and too many titles, cannot be told', async () => {
  const items = [item('show0001', { kind: 'show' }), ...Array.from({ length: 400 }, (_, i) => item('e' + String(i).padStart(7, '0'), { kind: 'episode', parent: 'show0001' }))];
  const { ctx, routes } = setup({ items });
  ctx.ship.scry = async () => answer({ count: 0, refs: [] });
  const one = (list) => would(routes, { tags: { refs: list.map((i) => '~fed:' + i.id), add: ['x'] } });
  assert.equal((await one(items)).error, 'too-big');
  const big = Array.from({ length: 401 }, (_, i) => item('n' + String(i).padStart(7, '0')));
  assert.equal((await would(setup({ items: big }).routes, { tags: { refs: big.map((i) => '~fed:' + i.id), add: ['x'] } })).error, 'too-big');
});

test('when the ship cannot say, it says so and does not answer nothing changes', async () => {
  const { ctx, routes } = setup();
  const ask = (edit = { rating: 'G' }) => would(routes, { iid: 'm0000001', edit });
  ctx.ship.scry = async () => { throw Object.assign(new Error('x'), { status: 404 }); };
  assert.deepEqual([(await ask()).status, (await ask()).error], [502, 'cannot-tell']);
  ctx.ship.scry = async () => { throw Object.assign(new Error('x'), { name: 'Unavailable' }); };
  assert.equal((await ask()).status, 503);
  ctx.ship.scry = async () => ({ error: 'refused' });
  assert.equal((await ask()).status, 409);
  ctx.ship.scry = async () => answer({ count: 0, refs: [] });
  assert.equal((await ask({ rating: 'x'.repeat(100) })).status, 400);
});


// Limits that an item holds from others, as the scanner keeps them: a copy that is gone has from null.
const hold = (ctx, iid, entries) => {
  ctx.db.prepare('INSERT INTO pushed VALUES (?, ?, ?)').run(iid, 'l', 'h');
  ctx.db.prepare('INSERT INTO settings VALUES (?, ?)').run('like.l', JSON.stringify({ [iid]: entries }));
};
const held0 = (over = {}) => {
  const items = [item('m0000001', { title: 'Mine' }), item('m0000002', { title: 'Other copy' })];
  const { ctx, routes } = setup({ items, visible: { owner: new Set(items.map((i) => `~fed:${i.id}`)) }, ...over });
  ctx.ship.scry = async (p) => {
    if (p === '/item/m0000001') return { scanned: { id: 'm0000001', rating: 'NR / R', labels: ['zzheldzz', 'own'] }, edit: { labels: null, rating: null, clear: [], tags: [] } };
    if (p.startsWith('/would/')) return answer({ count: 1, refs: ['~fed:m0000001'] });
    throw new Error('no scry ' + p);
  };
  return { ctx, routes };
};
const GONE = { from: null, twin: false, rating: 'R', labels: ['zzheldzz'] };

test('the owner reads where the limits of an item come from, once for each source', async () => {
  const { ctx, routes } = held0();
  hold(ctx, 'm0000001', [GONE, GONE, { from: 'm0000002', twin: true, rating: 'PG', labels: ['a', 'b'], only: ['b'] }, { from: 'm0000002', twin: false, rating: null, labels: [] }]);
  const r = await call(routes, 'GET', '/api/admin/items/m0000001');
  assert.equal(r.need, 'owner');
  assert.deepEqual(r.body.held, [
    { kind: 'title', rating: 'R', labels: ['zzheldzz'], gone: true, ref: null, title: null },
    { kind: 'copy', rating: null, labels: ['b'], gone: false, ref: '~fed:m0000002', title: 'Other copy' },
  ]);
});

test('what an item holds is told on no route but the owner one', async () => {
  const { ctx } = held0();
  hold(ctx, 'm0000001', [GONE]);
  const routes = browse(ctx);
  for (const who of [{ pid: 'owner', owner: true }, { pid: 'kid', owner: false }]) {
    for (const u of ['/api/items', '/api/items/~fed:m0000001', '/api/search?q=Mine']) {
      const r = await call(routes, 'GET', u, { who }).catch((e) => ({ body: String(e) }));
      assert.ok(!/held|zzheldzz/.test(JSON.stringify(r.body)), u);
    }
  }
  assert.ok(edit(ctx).every(([, p, need]) => need === 'owner' && p.startsWith('/api/admin/')));
});

test('a limit from a copy that is gone is let go of, and the item is scanned anew', async () => {
  const { ctx, routes } = held0();
  hold(ctx, 'm0000001', [GONE]);
  const r = await call(routes, 'POST', '/api/admin/items/m0000001/release', { body: { rating: 'R', labels: ['zzheldzz'] } });
  assert.deepEqual([r.need, r.status, r.body], ['owner', 200, { ok: true, released: 1 }]);
  assert.deepEqual(ctx.calls, [['release', 'm0000001', { rating: 'R', labels: ['zzheldzz'] }], ['scan', 'movies']]);
});

test('a limit that follows a title that is still there is not let go of, and nothing that is not held is', async () => {
  const { ctx, routes } = held0();
  hold(ctx, 'm0000001', [GONE, { from: 'm0000002', twin: false, rating: 'PG', labels: ['live'] }, { from: 'm0000002', twin: true, rating: 'PG', labels: ['c'], only: ['c'] }]);
  const rel = (body, url = '/api/admin/items/m0000001/release') => call(routes, 'POST', url, { body });
  assert.deepEqual((await rel({ rating: 'PG', labels: ['live'] })).status, 409);
  assert.deepEqual((await rel({ rating: null, labels: ['c'] })).status, 409);
  for (const body of [{ rating: 'R', labels: [] }, {}, { rating: 'PG', labels: ['x'] }]) assert.equal((await rel(body)).status, 404, JSON.stringify(body));
  for (const body of [null, [], { rating: 5 }, { labels: 'a' }]) assert.equal((await rel(body)).status, 400, JSON.stringify(body));
  assert.equal((await rel({ rating: 'R', labels: ['zzheldzz'] }, '/api/admin/items/m0000009/release')).status, 404);
  assert.equal((await rel({ rating: 'R', labels: ['zzheldzz'] }, '/api/admin/items/m0000002/release')).status, 404, 'an item that holds nothing');
  assert.deepEqual(ctx.calls, [], 'nothing was let go of');
});

test('letting go is asked as a change of the limits, with only what the held limit gives', async () => {
  const { ctx, routes } = held0();
  hold(ctx, 'm0000001', [GONE, { from: 'm0000002', twin: false, rating: 'PG', labels: ['live'] }]);
  const seen = [];
  const scry = ctx.ship.scry;
  ctx.ship.scry = async (p) => (p.startsWith('/would/') && seen.push(p), scry(p));
  const r = await would(routes, { release: { iid: 'm0000001', rating: 'R', labels: ['zzheldzz'] } });
  assert.equal(r.status, 200, r.message);
  assert.deepEqual(asked(seen[0]), [{ edit: { iid: 'm0000001', edit: { labels: ['own'], rating: 'NR' } } }]);
  assert.deepEqual(r.body.profiles.kid.gain, { count: 1, titles: [{ ref: '~fed:m0000001', title: 'Mine' }] });
  assert.equal((await would(routes, { release: { iid: 'm0000001', rating: 'PG', labels: ['live'] } })).status, 409);
  assert.equal((await would(routes, { release: { iid: 'm0000001', rating: 'R', labels: ['zzheldzz'] }, tags: { refs: [] } })).status, 400);
  assert.equal(seen.length, 1);
  assert.equal(ctx.calls.length, 0, 'asking lets go of nothing');
});

test('a limit that the owner already overrides opens nothing, and no question is asked', async () => {
  const { ctx, routes } = held0();
  hold(ctx, 'm0000001', [GONE]);
  const scry = ctx.ship.scry;
  ctx.ship.scry = async (p) => p === '/item/m0000001' ? { scanned: { id: 'm0000001', rating: 'R', labels: ['zzheldzz'] }, edit: { labels: ['zzheldzz'], rating: 'R', clear: [], tags: [] } } : scry(p);
  const r = await would(routes, { release: { iid: 'm0000001', rating: 'R', labels: ['zzheldzz'] } });
  assert.deepEqual(r.body, { profiles: {}, ships: {} });
});

test('a rating that nothing is left of is not asked as unrated, since the file may say a part of it', async () => {
  // the file says PG and the held limit is PG / R: the scan sent PG / R, and what is left after the release is PG
  for (const [scanned, held] of [[{ rating: 'PG / R', labels: [] }, { rating: 'PG / R', labels: [] }], [{ rating: 'R', labels: ['x'] }, { rating: 'R', labels: ['x'] }]]) {
    const { ctx, routes } = held0();
    hold(ctx, 'm0000001', [{ from: null, twin: false, ...held }]);
    const seen = [];
    ctx.ship.scry = async (p) => {
      if (p === '/item/m0000001') return { scanned, edit: { labels: null, rating: null, clear: [], tags: [] } };
      seen.push(p);
      return answer({ count: 1, refs: ['~fed:m0000001'] });
    };
    const r = await would(routes, { release: { iid: 'm0000001', ...held } });
    assert.deepEqual([r.status, r.error, seen.length], [502, 'cannot-tell', 0], JSON.stringify(held));
  }
  // with a part left the answer is asked, for the part that is left
  const { ctx, routes } = held0();
  hold(ctx, 'm0000001', [{ from: null, twin: false, rating: 'R', labels: [] }]);
  const seen = [];
  ctx.ship.scry = async (p) => (p === '/item/m0000001' ? { scanned: { rating: 'PG / R', labels: [] }, edit: { labels: null, rating: null, clear: [], tags: [] } } : (seen.push(p), answer({ count: 0, refs: [] })));
  assert.equal((await would(routes, { release: { iid: 'm0000001', rating: 'R', labels: [] } })).status, 200);
  assert.deepEqual(asked(seen[0]), [{ edit: { iid: 'm0000001', edit: { rating: 'PG' } } }]);
  // and when the owner's own edit decides the rating, nothing is asked
  const o = held0();
  hold(o.ctx, 'm0000001', [{ from: null, twin: false, rating: 'R', labels: [] }]);
  o.ctx.ship.scry = async (p) => ({ scanned: { rating: 'R', labels: [] }, edit: { labels: null, rating: 'R', clear: [], tags: [] } });
  assert.deepEqual((await would(o.routes, { release: { iid: 'm0000001', rating: 'R', labels: [] } })).body, { profiles: {}, ships: {} });
});

test('a question about an episode in a film library has what its season and its show get from it', async () => {
  const hid = { rating: null, labels: ['adult'] };
  const items = [
    item('m0000001', { kind: 'show', ...hid }), item('m0000002', { kind: 'season', parent: 'm0000001', index: 1, ...hid }),
    item('m0000003', { kind: 'episode', parent: 'm0000002', index: 1, ...hid }), item('m0000004', { kind: 'episode', parent: 'm0000002', index: 2, ...hid }),
  ];
  const run = async (kind, body, over = {}) => {
    const { ctx, routes } = setup({ items, visible: { owner: new Set(items.map((i) => `~fed:${i.id}`)) } });
    ctx.db.prepare('INSERT OR REPLACE INTO libraries VALUES (?, ?, ?)').run(items[0].lib, 'x', kind);
    let seen = null;
    ctx.ship.scry = async (p) => {
      if (p.startsWith('/would/')) { seen = asked(p); return answer({ count: 0, refs: [] }); }
      return { scanned: { rating: null, labels: p.endsWith('3') ? [] : ['adult'] }, edit: { labels: null, rating: null, clear: [], tags: [], ...over[p.slice(-1)] } };
    };
    const r = await would(routes, body);
    return r.status === 200 ? seen.map((a) => a.edit ?? a.tag) : r.error;
  };
  const free = { iid: 'm0000003', edit: { labels: null } }, up = (iid, labels) => ({ iid, edit: { labels } });
  // one of the two is free: the season and the show open, and the other episode keeps its own label
  assert.deepEqual(await run('movie', free), [free, up('m0000002', []), up('m0000001', [])]);
  assert.deepEqual(await run('show', free), [free], 'a library of shows has no such rule');
  assert.deepEqual(await run('movie', free, { 1: { labels: ['adult'] } }), [free, up('m0000002', [])], 'what the owner set on the show stays');
  assert.deepEqual(await run('movie', free, { 3: { tags: ['adult'] } }), [free], 'the tag still hides it');
  assert.deepEqual(await run('movie', { iid: 'm0000003', edit: { title: 'New' } }).then((l) => l.length), 1);
  assert.deepEqual((await run('movie', { tags: { refs: ['~fed:m0000003', '~fed:m0000004'], add: ['kids'] } })).slice(1), [up('m0000002', ['adult', 'kids']), up('m0000001', ['adult', 'kids'])]);
  assert.equal(await run('movie', { iid: 'm0000003', edit: { rating: 'R', labels: [] } }), 'cannot-tell', 'they would be films again');
});
