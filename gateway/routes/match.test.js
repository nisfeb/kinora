import assert from 'node:assert/strict';
import { test } from 'node:test';
import { call, item, makeCtx } from '../routes-testkit.js';
import match from './match.js';

const boss = { pid: 'owner', owner: true };

function setup() {
  const ctx = makeCtx({ items: [item('film0001', { title: 'Harbor' }), item('film0002', { title: 'Other' })], visible: { owner: new Set() }, profiles: { owner: { owner: true } } });
  const asked = [];
  ctx.scanner = { scan: async () => {} };
  ctx.tmdb = {
    on: true,
    search: async (kind, q) => (q === 'Harbor' ? [{ id: 7, title: 'Harbor', year: 2001, summary: '', poster: '/abc_1.jpg' }, { id: 8, title: 'Harbor', year: 1950, summary: '', poster: null }] : [{ id: 9, title: 'Other', year: 1999, summary: '', poster: '/zzz.jpg' }]),
    image: async (p) => (asked.push(p), Buffer.from([0xff, 0xd8, 1, 2])),
    pick: async () => ({}),
  };
  return { ctx, asked, routes: match(ctx) };
}
const poster = (routes, iid, path) => call(routes, 'GET', `/api/admin/items/${iid}/match/poster?path=${encodeURIComponent(path)}`, { who: boss, res: { setHeader() {}, writeHead() {}, end(b) { this.body = b; } } });

test('the results have the poster that TMDB named, and a poster is fetched through the gateway for those only', async () => {
  const { routes, asked } = setup();
  // nothing has been offered yet, so nothing is fetched
  assert.equal((await poster(routes, 'film0001', '/abc_1.jpg')).status, 400);
  const r = await call(routes, 'GET', '/api/admin/items/film0001/match', { who: boss });
  assert.deepEqual(r.body.results.map((h) => h.poster), ['/abc_1.jpg', null]);
  assert.equal((await poster(routes, 'film0001', '/abc_1.jpg')).status, 200);
  assert.deepEqual(asked, ['tmdb:w185/abc_1.jpg']);
  // not a path of TMDB's answer, not a path at all, or one of another title
  for (const p of ['/other.jpg', '/zzz.jpg', '../abc_1.jpg', '/abc_1.jpg?x=1', 'https://evil.example/abc_1.jpg', '/abc_1.png', '']) assert.equal((await poster(routes, 'film0001', p)).status, 400, p);
  assert.equal(asked.length, 1);
  assert.equal((await poster(routes, 'nothere1', '/abc_1.jpg')).status, 404);
});

test('a new search replaces what may be fetched', async () => {
  const { routes } = setup();
  await call(routes, 'GET', '/api/admin/items/film0001/match', { who: boss });
  await call(routes, 'GET', '/api/admin/items/film0001/match?query=Other', { who: boss });
  assert.equal((await poster(routes, 'film0001', '/abc_1.jpg')).status, 400);
  assert.equal((await poster(routes, 'film0001', '/zzz.jpg')).status, 200);
});

test('the poster route is for the owner', () => {
  const { routes } = setup();
  assert.equal(routes.find(([, p]) => p.endsWith('/poster'))[2], 'owner');
});

test('the poster route is for the owner only', () => {
  const { routes } = setup();
  assert.equal(routes.find(([m, p]) => m === 'GET' && p.endsWith('/match/poster'))[2], 'owner');
});
