import assert from 'node:assert/strict';
import { test } from 'node:test';
import { core } from './browse.js';
import { call, item, makeCtx } from '../routes-testkit.js';
import { Tmdb } from '../tmdb.js';
import health, { ranges } from './health.js';
import match from './match.js';

const kid = { pid: 'kid', owner: false, device: { id: 'tv' } };
const boss = { pid: 'owner', owner: true, device: { id: 'phone' } };
const film = (id, over = {}) => item(id, { title: id, ...over });
const show = (id, over = {}) => item(id, { kind: 'show', title: id, ...over });
const season = (id, parent, index) => item(id, { kind: 'season', parent, index, title: `Season ${index}` });
const episode = (id, parent, index, over = {}) => item(id, { kind: 'episode', parent, index, title: `Episode ${index}`, ...over });

// The TMDB that is kept in the database, as the scan left it, with nothing to ask.
function setup({ items, shown = null, on = true, rows = {}, titles = {}, files = [] } = {}) {
  const refs = new Set((items ?? []).map((i) => `~fed:${i.id}`));
  const ctx = makeCtx({
    items, visible: { owner: refs, kid: new Set(shown ?? refs) },
    profiles: { owner: { name: 'Sam', owner: true }, kid: { name: 'Juniper', owner: false } },
    libs: [{ ship: '~fed', lid: 'movies', name: 'Films' }],
  });
  ctx.db.exec("INSERT INTO settings VALUES ('tmdb', '" + on + "')");
  ctx.tmdb = new Tmdb({ db: ctx.db, key: 'k'.repeat(32), now: () => Date.now() });
  for (const [k, v] of Object.entries(rows)) ctx.db.prepare('INSERT INTO tmdb VALUES (?, ?, ?)').run(k, Date.now(), JSON.stringify(v));
  for (const [iid, id] of Object.entries(titles)) ctx.db.prepare('INSERT INTO titles (iid, tmdb, picked) VALUES (?, ?, ?)').run(iid, id, id === null ? 1 : 0);
  files.forEach((f, i) => {
    ctx.db.prepare('INSERT INTO files (id, lid, path, size, info, error) VALUES (?, ?, ?, ?, ?, ?)').run(i + 1, f.lid ?? 'movies', f.path, f.size ?? 1e9, f.error ? null : JSON.stringify({ duration: f.ms ?? 0, video: { height: f.h ?? 1080, width: 1920 } }), f.error ?? null);
    if (f.iid) ctx.db.prepare('INSERT INTO file_items VALUES (?, ?)').run(i + 1, f.iid);
  });
  return { ctx, routes: health(ctx) };
}
const opened = async (routes) => (await call(routes, 'GET', '/api/admin/health', { who: boss })).body;
const MIN = 60_000;

test('the routes: a report is for any profile, and everything else is for the owner', () => {
  const { routes } = setup({ items: [film('film0001')] });
  assert.deepEqual(Object.fromEntries(routes.map(([m, p, n]) => [`${m} ${p}`, n])), {
    'POST /api/report': 'profile', 'GET /api/admin/reports': 'owner', 'DELETE /api/admin/reports/:iid': 'owner', 'GET /api/admin/health': 'owner',
  });
});

test('a profile reports a film that it may see, and the report keeps who and when', async () => {
  const { ctx, routes } = setup({ items: [film('film0001'), show('show0001')] });
  for (const ref of ['~fed:film0001', '~fed:show0001']) assert.equal((await call(routes, 'POST', '/api/report', { who: kid, body: { ref } })).status, 200);
  const rows = ctx.db.prepare('SELECT iid, who, at FROM reports ORDER BY iid').all();
  assert.deepEqual(rows.map((r) => [r.iid, r.who]), [['film0001', 'Juniper'], ['show0001', 'Juniper']]);
  assert.ok(Math.abs(rows[0].at - Date.now()) < 5000);
});

test('a title that this profile may not see, a friend\'s, an episode and a bad ref are all one 404 and leave no report', async () => {
  const items = [film('film0001'), film('film0002'), show('show0001'), season('seas0001', 'show0001', 1), episode('epis0001', 'seas0001', 1), film('frnd0001', { ship: '~pel' })];
  const { ctx, routes } = setup({ items, shown: ['~fed:film0001', '~fed:show0001', '~fed:epis0001', '~pel:frnd0001'] });
  const refs = ['~fed:film0002', '~pel:frnd0001', '~pel:film0001', '~fed:epis0001', '~fed:seas0001', '~fed:nothere1', 'film0001', '', 5, null, '~fed:FILM0001'];
  const answers = [];
  for (const ref of refs) {
    const r = await call(routes, 'POST', '/api/report', { who: { ...kid, device: { id: 'd' + answers.length } }, body: { ref } });
    answers.push([r.status, r.error]);
  }
  assert.deepEqual(answers, refs.map(() => [404, 'missing']));
  assert.equal(ctx.db.prepare('SELECT COUNT(*) n FROM reports').get().n, 0);
  // a body that is not an object is refused too
  assert.equal((await call(routes, 'POST', '/api/report', { who: kid, body: [] })).status, 400);
});

test('a title is reported once, and the first report keeps its name and time', async () => {
  const { ctx, routes } = setup({ items: [film('film0001')] });
  await call(routes, 'POST', '/api/report', { who: kid, body: { ref: '~fed:film0001' } });
  ctx.db.prepare("UPDATE reports SET at = 5, who = 'first'").run();
  const again = await call(routes, 'POST', '/api/report', { who: { ...boss, pid: 'owner' }, body: { ref: '~fed:film0001' } });
  assert.equal(again.status, 200);
  assert.deepEqual(ctx.db.prepare('SELECT who, at FROM reports').all().map((r) => ({ ...r })), [{ who: 'first', at: 5 }]);
});

test('only so many reports are kept, and one that is there already is still answered', async () => {
  const items = Array.from({ length: 205 }, (_, i) => film('film' + String(i).padStart(4, '0')));
  const { ctx, routes } = setup({ items });
  const ins = ctx.db.prepare('INSERT INTO reports VALUES (?, ?, ?)');
  for (let i = 0; i < 200; i++) ins.run('film' + String(i).padStart(4, '0'), 'x', 1);
  const full = await call(routes, 'POST', '/api/report', { who: kid, body: { ref: '~fed:film0201' } });
  assert.deepEqual([full.status, full.error], [409, 'full']);
  assert.equal((await call(routes, 'POST', '/api/report', { who: kid, body: { ref: '~fed:film0005' } })).status, 200);
  // a report of a title that is gone makes room
  ctx.db.prepare("UPDATE reports SET iid = 'gone0001' WHERE iid = 'film0000'").run();
  assert.equal((await call(routes, 'POST', '/api/report', { who: kid, body: { ref: '~fed:film0201' } })).status, 200);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) n FROM reports').get().n, 200);
});

test('one device can send only so many reports in a minute, another device is not held up', async () => {
  const items = Array.from({ length: 10 }, (_, i) => film('film000' + i));
  const { routes } = setup({ items });
  const codes = [];
  for (let i = 0; i < 8; i++) codes.push((await call(routes, 'POST', '/api/report', { who: kid, body: { ref: '~fed:film000' + i } })).status);
  assert.deepEqual(codes, [200, 200, 200, 200, 200, 200, 429, 429]);
  const other = await call(routes, 'POST', '/api/report', { who: { ...kid, device: { id: 'phone' } }, body: { ref: '~fed:film0009' } });
  assert.equal(other.status, 200);
});

test('the owner closes a report, and a new match closes it as well', async () => {
  const { ctx, routes } = setup({ items: [film('film0001'), film('film0002')] });
  for (const i of ['film0001', 'film0002']) await call(routes, 'POST', '/api/report', { who: { ...kid, device: { id: i } }, body: { ref: '~fed:' + i } });
  assert.equal((await call(routes, 'GET', '/api/admin/reports', { who: boss })).body.count, 2);
  await call(routes, 'DELETE', '/api/admin/reports/film0001', { who: boss });
  assert.deepEqual(ctx.db.prepare('SELECT iid FROM reports').all().map((r) => r.iid), ['film0002']);
  // the match route: any choice answers the report
  ctx.scanner = { scan: async () => {} };
  ctx.tmdb = { on: true, pick: async () => ({}) };
  const m = match(ctx);
  assert.equal((await call(m, 'PUT', '/api/admin/items/film0002/match', { who: boss, body: { id: 7 } })).status, 200);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) n FROM reports').get().n, 0);
});

test('the page lists reports, with who and when', async () => {
  const { routes } = setup({ items: [film('film0001', { title: 'Wrong One', year: 1999 })] });
  await call(routes, 'POST', '/api/report', { who: kid, body: { ref: '~fed:film0001' } });
  const h = await opened(routes);
  assert.equal(h.reported.count, 1);
  assert.deepEqual([h.reported.items[0].title, h.reported.items[0].who, h.reported.items[0].library, h.reported.items[0].ref], ['Wrong One', 'Juniper', 'Films', '~fed:film0001']);
});

test('no match: titles without a row, and not the ones that the owner said none of these to', async () => {
  const items = [film('film0001'), film('film0002'), film('film0003'), show('show0001'), film('film0004', { ship: '~pel' })];
  const { routes } = setup({ items, titles: { film0002: null, film0003: 5 } });
  const h = await opened(routes);
  assert.deepEqual(h.nomatch.items.map((i) => i.id).sort(), ['film0001', 'show0001']);
  assert.equal(h.tmdb, true);
});

test('with the lookup off nothing is listed as unmatched or missing, and the rest still is', async () => {
  const { routes } = setup({ items: [film('film0001')], on: false, files: [{ path: '/m/bad.mkv', error: 'no media info' }] });
  const h = await opened(routes);
  assert.equal(h.tmdb, false);
  assert.equal(h.nomatch.count, 0);
  assert.equal(h.missing.count, 0);
  assert.equal(h.damaged.files.count, 1);
});

test('a list is cut, and says how many there are', async () => {
  const items = Array.from({ length: 150 }, (_, i) => film('film' + String(i).padStart(4, '0')));
  const { routes } = setup({ items });
  const h = await opened(routes);
  assert.deepEqual([h.nomatch.count, h.nomatch.items.length], [150, 100]);
});

test('several copies: one TMDB id in one library, with a note when the running times differ by over 3 minutes', async () => {
  const items = [film('film0001', { title: 'Twice' }), film('film0002', { title: 'Twice' }), film('film0003', { title: 'Same' }), film('film0004', { title: 'Same' }), film('film0005', { title: 'Away', lib: 'other' }), film('film0006', { title: 'Away' }), film('film0007', { title: 'Two versions' }), film('film0008', { title: 'Alone' })];
  const files = [
    { iid: 'film0001', path: '/m/a/Twice.mkv', ms: 100 * MIN, h: 2160, size: 9e9 }, { iid: 'film0002', path: '/m/b/Twice.mkv', ms: 100 * MIN + 2 * MIN },
    { iid: 'film0003', path: '/m/a/Same.mkv', ms: 90 * MIN }, { iid: 'film0004', path: '/m/b/Same.mkv', ms: 95 * MIN },
    { iid: 'film0005', path: '/o/Away.mkv', ms: 90 * MIN }, { iid: 'film0006', path: '/m/Away.mkv', ms: 90 * MIN },
    { iid: 'film0007', path: '/m/v/One.mkv', ms: 80 * MIN }, { iid: 'film0007', path: '/m/v/One 720.mkv', ms: 80 * MIN, h: 720 },
    { iid: 'film0008', path: '/m/Alone.mkv', ms: 80 * MIN },
  ];
  const { routes } = setup({ items, files, titles: { film0001: 11, film0002: 11, film0003: 12, film0004: 12, film0005: 13, film0006: 13, film0007: null, film0008: 14 } });
  const h = await opened(routes);
  const by = Object.fromEntries(h.copies.items.map((c) => [c.title, c]));
  assert.deepEqual(Object.keys(by).sort(), ['Same', 'Twice', 'Two versions']); // Away is in two libraries. A film with no match is grouped by its own item
  assert.equal(by.Twice.differ, false);
  assert.equal(by.Same.differ, true);
  assert.deepEqual(by.Twice.files.map((f) => [f.path, f.height, f.ms, f.size]), [['/m/a/Twice.mkv', 2160, 100 * MIN, 9e9], ['/m/b/Twice.mkv', 1080, 102 * MIN, 1e9]]);
});

test('two files of one film that was not matched are copies too', async () => {
  const items = [film('film0007', { title: 'Two versions' })];
  const files = [{ iid: 'film0007', path: '/m/v/One.mkv', ms: 80 * MIN }, { iid: 'film0007', path: '/m/v/One 720.mkv', ms: 80 * MIN, h: 720 }];
  const { routes } = setup({ items, files });
  assert.equal((await opened(routes)).copies.count, 1);
});

test('damaged files: the scan error, and a file much shorter than the film on TMDB', async () => {
  const items = [film('film0001', { title: 'Cut off' }), film('film0002', { title: 'Whole' }), film('film0003', { title: 'Unknown' }), film('film0004', { title: 'Tiny on TMDB' })];
  const files = [
    { iid: 'film0001', path: '/m/cut.mkv', ms: 40 * MIN }, { iid: 'film0002', path: '/m/whole.mkv', ms: 118 * MIN }, { iid: 'film0003', path: '/m/unknown.mkv', ms: 5 * MIN },
    { iid: 'film0004', path: '/m/tiny.mkv', ms: 3 * MIN }, { path: '/m/broken.mkv', error: 'no media info', size: 12 },
  ];
  const rows = { 'by|movie|1': { runtime: 120 }, 'by|movie|2': { runtime: 120 }, 'by|movie|4': { runtime: 4 } };
  const { routes } = setup({ items, files, rows, titles: { film0001: 1, film0002: 2, film0004: 4 } });
  const h = await opened(routes);
  assert.deepEqual(h.damaged.short.items.map((i) => [i.title, i.path, i.ms, i.runtime]), [['Cut off', '/m/cut.mkv', 40 * MIN, 120 * MIN]]);
  assert.deepEqual(h.damaged.files.items.map((f) => [f.path, f.error, f.library]), [['/m/broken.mkv', 'no media info', 'Films']]);
});

const aired = (...ns) => Object.fromEntries(ns.map((n) => [n, { aired: '2020-01-01' }]));
const tv = (n, extra = {}) => ({ eps: { ...aired(...Array.from({ length: n }, (_, i) => i + 1)), ...extra } });

test('missing episodes by season, with double episodes, future ones and seasons that are not there at all', async () => {
  const eps = [1, 2, 3, 6].map((k) => episode('ep1e000' + k, 'seas0001', k));
  const items = [show('show0001', { title: 'Gaps' }), season('seas0001', 'show0001', 1), ...eps, season('seas0002', 'show0001', 2), ...[1, 2, 3, 4].map((k) => episode('ep2e000' + k, 'seas0002', k)),
    season('seas0000', 'show0001', 0), episode('ep0e0001', 'seas0000', 1)];
  const files = [{ iid: 'ep1e0003', path: '/tv/Gaps/Gaps.S01E03E04.mkv' }];
  const rows = {
    'by|show|100': { seasons: [{ n: 1, eps: 10, aired: '2020-01-01' }, { n: 2, eps: 5, aired: '2020-01-01' }, { n: 3, eps: 8, aired: '2022-01-01' }, { n: 4, eps: 8, aired: '2023-01-01' }, { n: 5, eps: 8, aired: '2999-01-01' }] },
    'season|100|1': tv(10), 'season|100|2': tv(4, { 5: { aired: '2999-01-01' }, 6: { aired: '' } }), 'season|100|0': tv(3),
  };
  const { routes } = setup({ items, files, rows, titles: { show0001: 100 } });
  const h = await opened(routes);
  assert.deepEqual(h.missing.items.map((s) => [s.title, s.lines, s.total]), [['Gaps', ['Season 1: 5, 7 to 10', 'Seasons 3, 4: not there at all'], 5 + 16]]);
  assert.equal(h.missing.misfit.count, 0);
});

test('a show that does not fit TMDB is said once, and its episodes are not listed', async () => {
  const many = Array.from({ length: 30 }, (_, i) => episode('anim' + String(i).padStart(4, '0'), 'seas0001', i + 1));
  const dated = Array.from({ length: 5 }, (_, i) => episode('date' + String(i).padStart(4, '0'), 'seas0002', null, { title: '2021-03-0' + (i + 1) }));
  const items = [show('show0001', { title: 'Absolute' }), season('seas0001', 'show0001', 1), ...many, show('show0002', { title: 'By date' }), season('seas0002', 'show0002', 1), ...dated];
  const rows = { 'season|100|1': tv(12), 'season|101|1': tv(200) };
  const { routes } = setup({ items, rows, titles: { show0001: 100, show0002: 101 } });
  const h = await opened(routes);
  assert.equal(h.missing.count, 0);
  assert.deepEqual(h.missing.misfit.items.map((s) => s.title), ['Absolute', 'By date']);
});

test('a show whose seasons TMDB was not asked for yet is neither missing nor a misfit', async () => {
  const items = [show('show0001'), season('seas0001', 'show0001', 1), episode('epis0001', 'seas0001', 1)];
  const { routes } = setup({ items, titles: { show0001: 100 } });
  const h = await opened(routes);
  assert.deepEqual([h.missing.count, h.missing.misfit.count], [0, 0]);
});

test('ranges', () => {
  assert.equal(ranges([4, 7, 8, 9]), '4, 7 to 9');
  assert.equal(ranges([1, 2]), '1, 2');
  assert.equal(ranges([1, 2, 3, 5, 6, 7, 9]), '1 to 3, 5 to 7, 9');
});

test('a made-up library of the live size is read in short turns', async () => {
  const items = [];
  const files = [], rows = {}, titles = {};
  for (let i = 0; i < 745; i++) {
    const id = 'film' + String(i).padStart(5, '0');
    items.push(film(id, { title: 'Film ' + i }));
    titles[id] = i % 10 === 0 ? undefined : 1000 + (i % 700); // some copies
    if (titles[id] === undefined) delete titles[id];
    files.push({ iid: id, path: `/m/${id}.mkv`, ms: 100 * MIN });
    if (i % 10) rows['by|movie|' + (1000 + (i % 700))] = { runtime: 100, people: Array.from({ length: 40 }, (_, k) => ({ name: 'Person ' + k, role: 'x'.repeat(30) })) };
  }
  for (let s = 0; s < 148; s++) {
    const sid = 'show' + String(s).padStart(5, '0');
    items.push(show(sid, { title: 'Show ' + s }));
    titles[sid] = 5000 + s;
    const seasons = [];
    for (let n = 1; n <= 4; n++) {
      seasons.push({ n, eps: 19, aired: '2020-01-01' });
      items.push(season(`${sid}s${n}`, sid, n));
      const all = Array.from({ length: 19 }, (_, k) => k + 1);
      // a gap in every season
      for (const k of all) if (k !== 5 && (s * 7 + n * 13 + k) % 30 !== 0) items.push(episode(`${sid}s${n}e${k}`, `${sid}s${n}`, k));
      rows[`season|${5000 + s}|${n}`] = { summary: 's'.repeat(800), eps: Object.fromEntries(all.map((k) => [k, { title: 'Episode ' + k, summary: 'z'.repeat(400), aired: '2020-01-01', people: Array.from({ length: 10 }, (_, q) => ({ name: 'Guest ' + q, role: 'r' })) }])) };
    }
    rows['by|show|' + (5000 + s)] = { seasons };
  }
  // the live library has 10,988 episodes, so the made-up one has just as many
  for (let x = 0; items.filter((i) => i.kind === 'episode').length < 10988; x++) items.push(episode(`extra${x}`, 'show00000s1', 30 + x));
  while (items.filter((i) => i.kind === 'episode').length > 10988) items.splice(items.findLastIndex((i) => i.kind === 'episode'), 1);
  assert.equal(items.filter((i) => i.kind === 'episode').length, 10988);
  const { ctx, routes } = setup({ items, files, rows, titles });
  const b0 = performance.now();
  await core(ctx).ix(); // the index of the catalog is built for every page, and not by this code
  console.log(`index of ${items.length} items: ${(performance.now() - b0).toFixed(0)} ms`);
  // the longest stretch in which nothing else could run
  let worst = 0, last = performance.now(), stop = false;
  const tick = () => { const n = performance.now(); worst = Math.max(worst, n - last); last = n; if (!stop) setImmediate(tick); };
  setImmediate(tick);
  const t0 = performance.now();
  const h = await opened(routes);
  const took = performance.now() - t0;
  stop = true;
  console.log(`health of ${items.length} items: ${took.toFixed(0)} ms, longest turn ${worst.toFixed(0)} ms`);
  assert.ok(h.missing.count > 100);
  assert.ok(took < 5000, `took ${took} ms`);
  assert.ok(worst < 200, `a turn of ${worst} ms`);
  assert.ok(ctx);
});
