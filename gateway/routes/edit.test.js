import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseNfo } from '../nfo.js';
import { call, item, makeCtx } from '../routes-testkit.js';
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
  assert.deepEqual(r.body, { scanned: { id: 'm0000001' }, edit: { rating: 'R' } });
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

// what the agent is asked, read back from the path
const asked = (p) => JSON.parse(Buffer.from(p.slice('/would/'.length), 'hex').reverse().toString());
const answer = (gain, lose = { count: 0, refs: [] }) => ({ profiles: { kid: { gain, lose } }, ships: {} });

test('the question who sees more goes to the agent, with the same checks as the write, and names the titles', async () => {
  const { ctx, routes } = setup({ items: [item('m0000001', { title: 'Mine' })] });
  const seen = [];
  ctx.ship.scry = async (p) => { seen.push(p); return answer({ count: 1, refs: ['~fed:m0000001'] }); };
  const r = await call(routes, 'POST', '/api/admin/would/items/m0000001', { body: { rating: 'PG' } });
  assert.equal(r.need, 'owner');
  assert.deepEqual(asked(seen[0]), { edit: { iid: 'm0000001', edit: { rating: 'PG' } } });
  assert.deepEqual(r.body, { covers: 'ours', ships: {}, profiles: { kid: { gain: { count: 1, titles: [{ ref: '~fed:m0000001', title: 'Mine' }] }, lose: { count: 0, titles: [] } } } });
  for (const [u, body] of [['m0000001', { year: 10 }], ['m0000009', { year: 1999 }], ['m0000001', { aired: [''] }]]) {
    assert.ok([400, 404].includes((await call(routes, 'POST', '/api/admin/would/items/' + u, { body })).status), u);
  }
  assert.equal(seen.length, 1, 'a request that is not valid is not asked');
  assert.equal(ctx.pokes.length, 0, 'asking changes nothing');
});

test('a tag request is asked in parts and the answers are added', async () => {
  const items = Array.from({ length: 100 }, (_, i) => item('m' + String(i).padStart(7, '0'), { title: 'T' + i }));
  const { ctx, routes } = setup({ items });
  const seen = [];
  ctx.ship.scry = async (p) => { seen.push(asked(p).tag.iids); return answer({ count: seen.at(-1).length, refs: seen.at(-1).slice(0, 20).map((x) => '~fed:' + x) }); };
  const refs = items.map((i) => '~fed:' + i.id);
  const r = await call(routes, 'POST', '/api/admin/would/tags', { body: { refs, add: ['Heist'] } });
  assert.deepEqual(seen.map((x) => x.length), [40, 40, 20]);
  assert.equal(r.body.profiles.kid.gain.count, 100);
  assert.equal(r.body.profiles.kid.gain.titles.length, 20, 'twenty are named');
  assert.equal((await call(routes, 'POST', '/api/admin/would/tags', { body: { refs: [...refs, '~pel:m0000001'], add: ['x'] } })).status, 404);
  const big = Array.from({ length: 401 }, (_, i) => item('n' + String(i).padStart(7, '0')));
  const w = setup({ items: big });
  assert.equal((await call(w.routes, 'POST', '/api/admin/would/tags', { body: { refs: big.map((i) => '~fed:' + i.id), add: ['x'] } })).error, 'too-big');
});

test('when the ship cannot say, it says so and does not answer nothing changes', async () => {
  const { ctx, routes } = setup();
  const ask = (body = { rating: 'G' }) => call(routes, 'POST', '/api/admin/would/items/m0000001', { body });
  ctx.ship.scry = async () => { throw Object.assign(new Error('x'), { status: 404 }); };
  assert.deepEqual([(await ask()).status, (await ask()).error], [502, 'cannot-tell']);
  ctx.ship.scry = async () => { throw Object.assign(new Error('x'), { name: 'Unavailable' }); };
  assert.equal((await ask()).status, 503);
  ctx.ship.scry = async () => ({ error: 'refused' });
  assert.equal((await ask()).status, 409);
  ctx.ship.scry = async () => answer({ count: 0, refs: [] });
  assert.equal((await ask({ rating: 'x'.repeat(100) })).status, 400);
});
