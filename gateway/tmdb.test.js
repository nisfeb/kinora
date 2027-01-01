// The lookup against a local fake of TMDB. No test here sends anything out of this machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { utimesSync, renameSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Art } from './art.js';
import { openDb } from './db.js';
import { Scanner } from './scan.js';
import { EventEmitter } from 'node:events';
import match from './routes/match.js';
import { Tmdb } from './tmdb.js';

const KEY = '0123456789abcdef0123456789abcdef';
const DAY = 86_400_000;
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

const answers = () => ({
  '/3/search/movie': (q) => ({ results: {
    'Harbor Lights': [
      { id: 9, title: 'Harbor Lights Returns', release_date: '2001-01-01' },
      { id: 8, title: 'Harbor Lights', release_date: '1950-01-01' },
      { id: 7, title: 'Harbor Lights', release_date: '2001-03-04' }],
    Naughty: [{ id: 6, title: 'Naughty', adult: true, release_date: '2001-01-01' }],
  }[q.get('query')] ?? [] }),
  '/3/movie/7': () => ({
    id: 7, title: 'Harbor Lights', overview: 'A keeper\u0000 waits.', tagline: 'Wait.', release_date: '2001-03-04',
    genres: [{ name: 'Drama' }], production_companies: [{ name: 'Pier' }], poster_path: '/p7.jpg', backdrop_path: '/b7.jpg',
    credits: { cast: [{ name: 'Two', order: 5 }, { name: 'One', character: 'Keeper', order: 0 }], crew: [{ name: 'Dee', job: 'Director' }, { name: 'Gaf', job: 'Gaffer' }] },
    release_dates: { results: [{ iso_3166_1: 'US', release_dates: [{ certification: 'G' }] }] },
  }),
  '/3/search/tv': () => ({ results: [{ id: 5, name: 'Tide & Time', first_air_date: '2010-01-01' }] }),
  '/3/tv/5': () => ({ id: 5, name: 'Tide & Time', overview: 'Waves.', first_air_date: '2010-01-01', genres: [], networks: [{ name: 'Net' }], poster_path: '/p5.jpg', backdrop_path: null }),
  '/3/tv/5/season/1': () => ({ overview: 'The first.', poster_path: '/s1.jpg', episodes: [
    { episode_number: 1, name: 'Ebb', overview: 'Out it goes.', air_date: '2010-01-01', still_path: '/e1.jpg', crew: [], guest_stars: [] }] }),
  '/t/p/w780/p7.jpg': () => JPG,
  '/t/p/w1280/b7.jpg': () => Buffer.from('<html>'),
});

async function setup(t, { key = KEY, on = true, kind = 'movie' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ktmdb-'));
  const s = { dir, root: join(dir, 'lib'), asked: [], heads: [], answers: answers(), status: null, items: new Map(), time: 1e12 };
  const server = createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    s.asked.push(u.pathname + (u.searchParams.get('query') ? `?${u.searchParams.get('query')}` : ''));
    s.heads.push({ url: req.url, at: Date.now(), ...req.headers });
    if (s.hold) await s.hold;
    const st = s.status?.(u.pathname);
    if (st) return res.writeHead(st, { 'retry-after': '0.01' }).end('{}');
    const a = s.answers[u.pathname]?.(u.searchParams);
    if (!a) return res.writeHead(404).end('{}');
    res.end(Buffer.isBuffer(a) ? a : JSON.stringify(a));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  s.base = base;
  const db = s.db = openDb(join(dir, 'data'));
  s.on = (v) => db.prepare("INSERT OR REPLACE INTO settings VALUES ('tmdb', ?)").run(String(v));
  if (on) s.on(true);
  mkdirSync(s.root);
  db.prepare('INSERT INTO libraries VALUES (?, ?, ?)').run('l', 'L', kind);
  db.prepare('INSERT INTO paths VALUES (?, ?)').run('l', s.root);
  s.put = (rel, text = 'x') => {
    mkdirSync(dirname(join(s.root, rel)), { recursive: true });
    writeFileSync(join(s.root, rel), text);
  };
  s.tmdb = new Tmdb({ db, key, api: `${base}/3`, img: `${base}/t/p`, now: () => s.time, gap: 0 });
  s.art = new Art({ db, dataDir: join(dir, 'data'), tmdb: s.tmdb });
  s.pushes = [];
  s.get_ = (i) => (s.items.has(i) ? { ...s.items.get(i), ...s.edits.get(i) } : null);
  s.edits = new Map(); // what the owner did, by id: an edit, a tag, a picture
  s.info = { container: 'matroska', duration: 90000, video: { height: 1080 }, audio: [], subs: [], chapters: [] };
  s.scanner = new Scanner({
    db, tmdb: s.tmdb, have: () => s.get_, edits: async () => Object.fromEntries(s.edits), keyframes: async () => null, probe: async (p) => {
      if (s.badProbe?.(p)) throw new Error('unreadable');
      return s.infoOf?.(p) ?? s.info;
    },
    push: async (a) => {
      s.pushes.push(a);
      if (a.moved) {
        if (s.lost?.()) throw new Error('the ship does not answer'); // it may have arrived, and the answer was lost
        // the agent: it keeps what the owner did by the id, and copies it to a new id once
        if (!s.items.has(a.moved.to) && s.edits.has(a.moved.from) && !s.edits.has(a.moved.to)) s.edits.set(a.moved.to, s.edits.get(a.moved.from));
        if (s.nackMoved?.()) throw Object.assign(new Error('the agent refused the poke'), { code: 'nack' });
        return;
      }
      a.set.forEach((i) => s.items.set(i.id, i));
      a.del.forEach((i) => s.items.delete(i));
    },
  });
  s.get = (k) => [...s.items.values()].find((i) => i.kind === k);
  s.scan = () => s.scanner.scan('l');
  t.after(async () => {
    await s.scanner.stop();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return s;
}

test('without a key, or with the lookup off, nothing leaves the machine', async (t) => {
  for (const o of [{ key: '' }, { on: false }]) {
    const s = await setup(t, o);
    s.put('Harbor Lights (2001).mkv');
    assert.deepEqual((await s.scan()).errors, []);
    assert.equal(s.asked.length, 0);
    assert.equal(s.get('movie').summary, '');
    await assert.rejects(s.tmdb.image('tmdb:w780/p7.jpg'));
    assert.equal(s.asked.length, 0);
  }
});

test('a film gets its summary, people and pictures, but never a rating', async (t) => {
  const s = await setup(t);
  s.put('Harbor Lights (2001).mkv');
  assert.deepEqual((await s.scan()).errors, []);
  assert.equal(s.pushes[0].set[0].summary, '', 'the film is there before TMDB has answered');
  const m = s.get('movie');
  assert.equal(m.summary, 'A keeper  waits.');
  assert.deepEqual([m.tagline, m.genres, m.studio, m.aired, m.year], ['Wait.', ['Drama'], 'Pier', '2001-03-04', 2001]);
  assert.deepEqual(m.people, [{ name: 'One', role: 'Keeper', job: 'actor' }, { name: 'Two', role: '', job: 'actor' }, { name: 'Dee', role: '', job: 'director' }]);
  assert.equal(m.rating, null);
  assert.deepEqual(s.asked, ['/3/search/movie?Harbor Lights', '/3/movie/7']);
  assert.deepEqual(readFileSync(await s.art.file(m.art.poster)), JPG);
  assert.equal(await s.art.file(m.art.backdrop), null, 'what is not a picture is not kept');
  s.asked.length = s.pushes.length = 0;
  await s.scan();
  assert.equal(s.asked.length + s.pushes.length, 0, 'known titles are not asked for again');
});

test('what TMDB says wins from what is written inside the file', async (t) => {
  const s = await setup(t);
  s.info.tags = { title: '07 Harbor Lights - Comedy 2001 Eng Subs', comment: 'made by a group', genre: 'Junk' };
  s.put('Harbor Lights (2001).mkv');
  assert.deepEqual((await s.scan()).errors, []);
  const m = s.get('movie');
  assert.equal(m.title, 'Harbor Lights');
  assert.ok(m.summary && m.summary !== 'made by a group' && !m.genres.includes('Junk'));
});

test('NFO files and pictures beside the film win', async (t) => {
  const s = await setup(t);
  s.put('Harbor Lights (2001)/Harbor Lights (2001).mkv');
  s.put('Harbor Lights (2001)/movie.nfo', '<movie><title>Harbor Lights</title><plot>Mine.</plot><mpaa>R</mpaa></movie>');
  s.put('Harbor Lights (2001)/poster.jpg', 'mine');
  await s.scan();
  const m = s.get('movie');
  assert.deepEqual([m.summary, m.rating, m.tagline], ['Mine.', 'R', 'Wait.']);
  assert.equal(readFileSync(await s.art.file(m.art.poster), 'utf8'), 'mine');
});

test('a title that does not match exactly gets nothing, and neither does an adult film', async (t) => {
  const s = await setup(t);
  s.put('Harbor (2001).mkv');
  s.put('Harbor Lights (1980).mkv');
  s.put('Naughty (2001).mkv');
  s.answers['/3/search/movie'] = ((f) => (q) => (q.get('query') === 'Harbor' ? { results: [{ id: 7, title: 'Harbor Lights', release_date: '2001-01-01' }] } : f(q)))(s.answers['/3/search/movie']);
  await s.scan();
  assert.ok([...s.items.values()].every((i) => i.summary === ''));
  assert.ok(!s.asked.some((a) => a.startsWith('/3/movie/')));
});

test('a title with no year and more than one match gets nothing', async (t) => {
  const s = await setup(t);
  s.put('Harbor Lights.mkv');
  await s.scan();
  assert.ok([...s.items.values()].every((i) => i.summary === ''));
  assert.ok(!s.asked.some((a) => a.startsWith('/3/movie/')));
});

test('a name with words around the title, a missing article, or no year finds the well known title, and never a guess', async (t) => {
  const s = await setup(t);
  const film = (id, title, y, n) => ({ id, title, release_date: `${y}-01-01`, vote_count: n });
  const all = [film(11, 'Goldwater', 1964, 3000), film(12, 'The Pier Identity', 2002, 900), film(13, 'Casa', 1942, 5000), film(14, 'Casa', 1990, 40),
    film(15, 'Beast', 1991, 9000), film(16, 'Beast', 2017, 8000), film(17, 'Y-Men', 2000, 9000), film(18, 'The Brave', 1998, 150), film(19, 'Twelve Gulls', 1995, 4000), film(20, 'House II: The Cellar', 1987, 300),
    film(21, 'The Swift and the Serious', 2001, 9000), film(22, 'Swift and Serious', 2009, 2000), film(26, 'Swift and Serious', 1931, 1), film(23, 'The Great Dig', 1963, 3000), film(24, 'Great Dig', 2011, 3), film(25, 'Great Dig', 1920, 1)];
  s.answers['/3/search/movie'] = (q) => {
    const w = q.get('query').toLowerCase().split(/[^a-z0-9]+/);
    return { results: all.filter((f) => w.every((x) => ` ${f.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `.includes(` ${x} `)) || (f.id === 19 && w.join(' ') === '12 gulls')) };
  };
  for (const f of all) s.answers[`/3/movie/${f.id}`] = () => ({ ...f, overview: `is ${f.id}` });
  s.answers['/3/movie/19/alternative_titles'] = () => ({ titles: [{ title: '12 Gulls' }] });
  const want = {
    '007 John Bold Goldwater|1964': 11, 'Pier Identity|': 12, 'Casa|': 13, 'Beast|': null, 'Y Men 3|': null, 'The Brave Little Kettle M02 to the Rescue|1998': null,
    '12 Gulls|1995': 19, '02 House 2 The Cellar comedy|1987': null, '02 House II The Cellar comedy|1987': 20, 'John Bold Goldwater|1980': null, 'Swift and Serious|': null, 'Great Dig|': 23,
  };
  const wants = Object.keys(want).map((k) => ({ kind: 'movie', title: k.split('|')[0], year: +k.split('|')[1] || null }));
  await s.tmdb.fill(wants);
  assert.deepEqual(Object.fromEntries(wants.map((w) => [`${w.title}|${w.year ?? ''}`, s.tmdb.title('movie', w.title, w.year)?.id ?? null])), want);
  // a miss of an earlier version is asked again once
  s.db.prepare("DELETE FROM settings WHERE key = 'tmdb.match'").run();
  s.asked.length = 0;
  await s.tmdb.fill([{ kind: 'movie', title: 'Beast', year: null }]);
  assert.ok(s.asked.length > 0);
  s.asked.length = 0;
  await s.tmdb.fill([{ kind: 'movie', title: 'Beast', year: null }]);
  assert.deepEqual(s.asked, []);
});

test('shows, seasons and episodes', async (t) => {
  const s = await setup(t, { kind: 'show' });
  s.put('Tide and Time/Season 1/Tide and Time - S01E01.mkv');
  s.put('Tide and Time/Season 1/Tide and Time - S01E02.mkv');
  await s.scan();
  assert.deepEqual([s.get('show').summary, s.get('show').studio, s.get('season').summary, s.get('season').title], ['Waves.', 'Net', 'The first.', 'Season 1']);
  const eps = [...s.items.values()].filter((i) => i.kind === 'episode').sort((a, b) => a.index - b.index);
  assert.deepEqual(eps.map((e) => [e.title, e.summary]), [['Ebb', 'Out it goes.'], ['Episode 2', '']]);
  assert.match(s.db.prepare('SELECT path FROM art WHERE iid = ?').get(eps[0].id).path, /^tmdb:w300\/e1\.jpg$/);
  assert.match(s.db.prepare('SELECT path FROM art WHERE iid = ?').get(eps[1].id).path, /^auto:/);
  s.asked.length = 0;
  s.time += 8 * DAY;
  await s.scan();
  assert.deepEqual(s.asked, ['/3/tv/5/season/1'], 'only the season with an episode still unknown');
});

test('old data is asked for again, thrown away in the end, and at once when switched off', async (t) => {
  const s = await setup(t);
  s.put('Harbor Lights (2001).mkv');
  await s.scan();
  const tag = s.get('movie').art.poster;
  s.time += 110 * DAY;
  s.asked.length = 0;
  await s.scan();
  assert.equal(s.asked.length, 2);
  assert.notEqual(s.get('movie').art.poster, tag, 'the picture is fetched again too');
  s.status = () => 500;
  s.time += 110 * DAY;
  assert.match((await s.scan()).errors[0], /error 500/);
  assert.notEqual(s.get('movie').summary, '', 'still there when TMDB fails');
  s.time += 60 * DAY;
  await s.scan();
  assert.equal(s.get('movie').summary, '', 'not for longer than its terms allow');
  s.status = null;
  await s.scan();
  assert.notEqual(s.get('movie').summary, '');
  s.on(false);
  s.asked.length = 0;
  await s.scan();
  assert.equal(s.get('movie').summary, '');
  assert.equal(s.db.prepare('SELECT count(*) AS n FROM tmdb').get().n, 0);
  assert.equal(s.asked.length, 0);
});

test('a refused key ends the lookup with a text that does not show the key, and a busy server is waited for', async (t) => {
  for (const key of [KEY, 'a.long.token']) {
    const s = await setup(t, { key });
    for (let i = 0; i < 30; i++) s.put(`Film N${i} (2001).mkv`);
    s.status = () => 401;
    const { errors } = await s.scan();
    assert.deepEqual(errors, ['TMDB did not accept the key in the config file']);
    assert.ok(s.asked.length <= 4);
    assert.equal(s.items.size, 30, 'the films are there all the same');
    assert.equal(s.heads[0].authorization, key === KEY ? undefined : 'Bearer a.long.token');
    assert.equal(s.heads[0].url.includes(key), key === KEY);
  }
  const s = await setup(t);
  s.put('Harbor Lights (2001).mkv');
  let n = 0;
  s.status = () => (n++ < 2 ? 429 : null);
  assert.deepEqual((await s.scan()).errors, []);
  assert.notEqual(s.get('movie').summary, '');
});

test('one title that fails does not keep the others from being asked, and a server that is down is left alone', async (t) => {
  const s = await setup(t);
  for (let i = 0; i < 30; i++) s.put(`Film N${i} (2001).mkv`);
  s.answers['/3/search/movie'] = (q) => ({ results: [{ id: 100 + Number(q.get('query').slice(6)), title: q.get('query'), release_date: '2001-01-01' }] });
  for (let i = 0; i < 30; i++) s.answers[`/3/movie/${100 + i}`] = () => ({ id: 100 + i, title: `Film N${i}`, overview: 'Known.', release_date: '2001-01-01' });
  const known = () => [...s.items.values()].filter((i) => i.summary === 'Known.').length;
  s.status = (path) => (path === '/3/movie/109' ? 500 : null); // the first that is asked for
  assert.match((await s.scan()).errors.join(), /error 500/);
  assert.equal(known(), 29);
  s.status = null;
  assert.deepEqual((await s.scan()).errors, []);
  assert.equal(known(), 30, 'the failed one is asked again');

  s.time += 110 * DAY;
  s.asked.length = 0;
  s.status = () => 500;
  await s.scan();
  assert.ok(s.asked.length <= 8, `${s.asked.length} requests`);
  assert.equal(known(), 30, 'what was known stays');
});

// The shapes below are those of TMDB's public documentation (/movie/{id}/images, /person/{id}).
const IMAGES = () => ({ id: 7,
  backdrops: [{ aspect_ratio: 1.778, height: 1080, iso_639_1: null, file_path: '/bk1.jpg', vote_average: 5.1, vote_count: 3, width: 1920 }],
  posters: [
    { aspect_ratio: 0.667, height: 1500, iso_639_1: 'en', file_path: '/lo.jpg', vote_average: 1, vote_count: 1, width: 1000 },
    { aspect_ratio: 0.667, height: 1500, iso_639_1: 'en', file_path: '/hi.jpg', vote_average: 7, vote_count: 9, width: 1000 },
    { aspect_ratio: 0.667, height: 1500, iso_639_1: 'en', file_path: '/../evil.jpg', vote_average: 9, vote_count: 9, width: 1000 },
    { aspect_ratio: 0.667, height: 1500, iso_639_1: 'en', file_path: 'https://evil.example/x.jpg', vote_average: 9, vote_count: 9, width: 1000 }] });

test('images are asked for once, sorted, limited to TMDB paths, and not at all when the lookup is off', async (t) => {
  const s = await setup(t);
  s.answers['/3/movie/7/images'] = (q) => (s.lang = q.get('include_image_language'), IMAGES());
  const a = await s.tmdb.images('movie', 7, 'de');
  assert.equal(s.lang, 'de,null');
  assert.deepEqual(a.posters.map((p) => p.path), ['/hi.jpg', '/lo.jpg']);
  assert.deepEqual(a.backdrops, [{ path: '/bk1.jpg', w: 1920, h: 1080, lang: null }]);
  await s.tmdb.images('movie', 7, 'de');
  assert.equal(s.asked.length, 1, 'kept for a day');
  s.time += 2 * DAY;
  await s.tmdb.images('movie', 7, 'de');
  assert.equal(s.asked.length, 2);
  assert.equal(await s.tmdb.images('movie', '7'), null);
  assert.equal(await s.tmdb.images('film', 7), null);
  s.on(false);
  assert.equal(await s.tmdb.images('movie', 7), null);
  assert.equal(s.asked.length, 2);
});

test('a failed images request says so without the key, and the older list is used instead', async (t) => {
  const s = await setup(t);
  s.status = () => 500;
  await assert.rejects(s.tmdb.images('movie', 7), (e) => !e.message.includes(KEY) && /error 500/.test(e.message));
  s.status = null;
  s.answers['/3/movie/7/images'] = IMAGES;
  await s.tmdb.images('movie', 7);
  s.time += 2 * DAY;
  s.status = () => 500;
  assert.equal((await s.tmdb.images('movie', 7)).posters.length, 2);
});

test('a person is asked for once, with the id only, and a failure gives nothing and is not repeated at once', async (t) => {
  const s = await setup(t);
  s.answers['/3/person/31'] = () => ({ id: 31, name: 'One', biography: 'Born\u0000 young.', birthday: '1950-01-02', deathday: null, place_of_birth: 'Pier', profile_path: '/ph.jpg' });
  const [a, b] = await Promise.all([s.tmdb.person(31), s.tmdb.person(31)]);
  assert.deepEqual(a, { id: 31, bio: 'Born  young.', born: '1950-01-02', died: '', place: 'Pier', photo: '/ph.jpg' });
  assert.deepEqual(b, a);
  assert.deepEqual(s.asked, ['/3/person/31']);
  assert.equal(new URL(s.heads[0].url, 'http://x').search.replace(KEY, 'KEY'), '?api_key=KEY');
  assert.equal(await s.tmdb.person(32), null, 'an id that TMDB does not know');
  const n = s.asked.length;
  assert.equal(await s.tmdb.person(32), null);
  assert.equal(s.asked.length, n, 'a missing person is not asked for again');
  s.status = () => 500;
  assert.equal(await s.tmdb.person(33), null);
  assert.equal(await s.tmdb.person(34), null);
  assert.equal(s.asked.filter((x) => /\/person\/3[34]/.test(x)).length, 1, 'TMDB is left alone for a minute');
  assert.equal(await s.tmdb.person(0), null);
  s.on(false);
  assert.equal(await s.tmdb.person(31), null);
});

test('ids of cast, a collection and recommendations are kept, and old rows are asked for again', async (t) => {
  const s = await setup(t);
  s.answers['/3/movie/7'] = ((f) => (q) => (s.appended = q.get('append_to_response'), {
    ...f(q), belongs_to_collection: { id: 99, name: 'Lights' },
    credits: { cast: [{ id: 31, name: 'One', character: 'Keeper', order: 0, profile_path: '/ph.jpg' }, { name: 'No Id', order: 1 }], crew: [{ id: 32, name: 'Dee', job: 'Director', profile_path: null }] },
    recommendations: { results: [{ id: 5 }, { id: 'x' }, { id: 6 }] } }))(s.answers['/3/movie/7']);
  s.put('Harbor Lights (2001).mkv');
  await s.scan();
  assert.equal(s.appended, 'credits,recommendations,videos');
  const d = s.tmdb.title('movie', 'Harbor Lights', 2001);
  assert.deepEqual([d.coll, d.recs, d.faces], [99, [5, 6], [{ name: 'One', id: 31, photo: '/ph.jpg' }, { name: 'Dee', id: 32, photo: null }]]);
  assert.equal(s.tmdb.byId('movie', 7).id, 7, 'what the scan found is kept by its id, and the name only points at it');
  assert.equal(s.tmdb.byId('movie', 8), null);
  const key = 'by|movie|7';
  const old = JSON.parse(s.db.prepare('SELECT data FROM tmdb WHERE key = ?').get(key).data);
  delete old.v;
  s.db.prepare('UPDATE tmdb SET data = ? WHERE key = ?').run(JSON.stringify(old), key);
  s.asked.length = 0;
  await s.scan();
  assert.ok(s.asked.includes('/3/movie/7'), 'a row from before the ids is asked for again');
});

// three films of one series of TMDB, and a film alone in another
const seriesAnswers = (s) => {
  const f = (id, title, y, c, videos) => ({ id, title, release_date: `${y}-05-05`, belongs_to_collection: c, videos: { results: videos ?? [] } });
  const bond = { id: 50, name: 'Harbor Collection' }, lone = { id: 51, name: 'Solo Collection' };
  const all = [f(21, 'Alpha', 2001, bond, [{ site: 'Vimeo', type: 'Trailer', key: 'aaaaaaaaaaa' }, { site: 'YouTube', type: 'Teaser', key: 'bbbbbbbbbbb' },
    { site: 'YouTube', type: 'Trailer', key: 'ccccccccccc' }, { site: 'YouTube', type: 'Trailer', official: true, key: 'ddd-ddd_ddd' }, { site: 'YouTube', type: 'Trailer', official: true, key: 'x"><script>' }]),
  f(22, 'Beta', 2003, bond), f(23, 'Solo', 2005, lone, [{ site: 'YouTube', type: 'Trailer', key: '../../evil..' }]), f(24, 'Gamma', 2007, bond)];
  s.answers['/3/search/movie'] = (q) => ({ results: all.filter((m) => m.title === q.get('query')).map(({ id, title, release_date }) => ({ id, title, release_date })) });
  for (const m of all) s.answers[`/3/movie/${m.id}`] = () => m;
  return all;
};

test('a series of TMDB names the films of our library that are two or more, and the name of an NFO wins', async (t) => {
  const s = await setup(t);
  seriesAnswers(s);
  for (const n of ['Alpha (2001)', 'Beta (2003)', 'Solo (2005)', 'Gamma (2007)']) s.put(`${n}/${n}.mkv`);
  s.put('Gamma (2007)/movie.nfo', '<movie><title>Gamma</title><set><name>My Own</name></set></movie>');
  await s.scan();
  const by = (title) => [...s.items.values()].find((i) => i.title === title);
  assert.deepEqual(by('Alpha').collections, ['Harbor']);
  assert.deepEqual(by('Beta').collections, ['Harbor']);
  assert.deepEqual(by('Gamma').collections, ['My Own'], 'an NFO comes before TMDB');
  assert.deepEqual(by('Solo').collections, [], 'a series of one says nothing');
  // the name does not flap: the same again, and after a refresh of TMDB's data
  const hash = () => JSON.stringify([...s.items.values()].map((i) => i.collections));
  const was = hash();
  s.asked.length = s.pushes.length = 0;
  await s.scan();
  assert.equal(s.pushes.length, 0);
  s.time += 100 * DAY;
  await s.scan();
  assert.equal(hash(), was);
  // the others leave: the one that is left is no longer in a series
  for (const n of ['Beta (2003)', 'Gamma (2007)']) rmSync(join(s.root, n), { recursive: true });
  await s.scan();
  assert.deepEqual(by('Alpha').collections, []);
});

test('the best trailer is kept, only as a plain YouTube key, and a row of the older version is asked for by its id only', async (t) => {
  const s = await setup(t);
  seriesAnswers(s);
  s.put('Alpha (2001).mkv');
  s.put('Solo (2005).mkv');
  await s.scan();
  assert.equal(s.tmdb.title('movie', 'Alpha', 2001).trailer, 'ddd-ddd_ddd', 'the official one on YouTube, not a teaser, not Vimeo');
  assert.equal(s.tmdb.title('movie', 'Solo', 2005).trailer, null, 'a key that is not eleven plain characters is dropped');
  const key = 'by|movie|21';
  const old = JSON.parse(s.db.prepare('SELECT data FROM tmdb WHERE key = ?').get(key).data);
  s.db.prepare('UPDATE tmdb SET data = ? WHERE key = ?').run(JSON.stringify({ ...old, v: 2, trailer: undefined, collection: undefined }), key);
  assert.equal(s.tmdb.title('movie', 'Alpha', 2001).trailer, undefined);
  s.asked.length = 0;
  await s.scan();
  assert.deepEqual(s.asked.filter((a) => a.includes('Alpha') || a.endsWith('/21')), ['/3/movie/21'], 'no new search');
  assert.equal(s.tmdb.title('movie', 'Alpha', 2001).trailer, 'ddd-ddd_ddd');
  // TMDB down while a row is still of the older version: the row stays, and it is asked for again at the next scan
  s.db.prepare('UPDATE tmdb SET data = ? WHERE key = ?').run(JSON.stringify({ ...old, v: 2 }), key);
  s.status = () => 500;
  assert.match((await s.scan()).errors.join(), /error 500/);
  assert.equal(JSON.parse(s.db.prepare('SELECT data FROM tmdb WHERE key = ?').get(key).data).v, 2);
  assert.equal(s.tmdb.title('movie', 'Alpha', 2001).id, 21, 'the old row still answers');
  s.status = () => null;
  await s.scan();
  assert.equal(JSON.parse(s.db.prepare('SELECT data FROM tmdb WHERE key = ?').get(key).data).v, 4);
});

test('the key is not in the database, and no request carries more than the title, the year and ids', async (t) => {
  const s = await setup(t);
  s.put('Harbor Lights (2001).mkv');
  await s.scan();
  for (const r of s.db.prepare('SELECT key, data FROM tmdb').all()) assert.ok(!r.key.includes(KEY) && !r.data.includes(KEY));
  for (const h of s.heads) {
    const keys = [...new URL(h.url, 'http://x').searchParams.keys()].sort();
    assert.ok(keys.every((k) => ['api_key', 'query', 'year', 'first_air_date_year', 'append_to_response', 'include_image_language'].includes(k)), keys.join());
  }
});

test('a picture comes only from the picture host and only by a plain path', async (t) => {
  const s = await setup(t);
  await assert.rejects(s.tmdb.image('tmdb:w780/../p7.jpg'));
  await assert.rejects(s.tmdb.image('tmdb:w780//evil.example/p7.jpg'));
  await assert.rejects(s.tmdb.image('tmdb:w780/p7.png'));
  assert.deepEqual(s.asked, []);
  s.answers['/t/p/h632/ph.jpg'] = () => JPG;
  assert.deepEqual(await s.tmdb.image('tmdb:h632/ph.jpg'), JPG);
});

test('titles keeps which entry a film is, a pick wins, and a gone film leaves no row', async (t) => {
  const s = await setup(t);
  s.put('Harbor Lights (2001).mkv');
  s.put('Other Film (2002).mkv');
  await s.scan();
  const row = (iid) => s.db.prepare('SELECT tmdb, picked FROM titles WHERE iid = ?').get(iid);
  const h = [...s.items.values()].find((i) => i.title === 'Harbor Lights');
  assert.deepEqual({ ...row(h.id) }, { tmdb: 7, picked: 1 - 1 });
  const o = [...s.items.values()].find((i) => i.title === 'Other Film');
  assert.equal(row(o.id), undefined, 'no match, no row');
  // "none of these" is not looked up and keeps its row
  s.db.prepare('UPDATE titles SET tmdb = NULL, picked = 1 WHERE iid = ?').run(h.id);
  s.db.prepare('DELETE FROM tmdb').run();
  s.asked.length = 0;
  await s.scan();
  assert.deepEqual(s.asked.filter((q) => /Harbor|movie\/7/.test(q)), []);
  assert.deepEqual({ ...row(h.id) }, { tmdb: null, picked: 1 });
  // a film that is gone takes its row, but not the pick of the owner: the file may be back at the next scan
  s.db.prepare('UPDATE titles SET picked = 0, tmdb = 7 WHERE iid = ?').run(h.id);
  rmSync(join(s.root, 'Harbor Lights (2001).mkv'));
  await s.scan();
  assert.equal(row(h.id), undefined);
  s.put('Harbor Lights (2001).mkv');
  await s.scan();
  s.db.prepare('UPDATE titles SET tmdb = 8, picked = 1 WHERE iid = ?').run(h.id);
  rmSync(join(s.root, 'Harbor Lights (2001).mkv'));
  await s.scan();
  assert.deepEqual({ ...row(h.id) }, { tmdb: 8, picked: 1 }, 'a pick is kept for a file that is gone');
  s.put('Harbor Lights (2001).mkv');
  await s.scan();
  assert.deepEqual({ ...row(h.id) }, { tmdb: 8, picked: 1 }, 'and is there when it comes back with the same id');
  assert.equal([...s.items.values()].find((i) => i.title === 'Harbor Lights').id, h.id);
});

test('turning the lookup off and on again loses no pick, and the picked titles come back first and by their id', async (t) => {
  const s = await setup(t);
  s.put('Harbor Lights (2001).mkv');
  s.put('Tide & Time (2010)/Season 1/Tide & Time - S01E01.mkv');
  await s.scan();
  const rows = () => s.db.prepare('SELECT tmdb, picked FROM titles ORDER BY tmdb').all().map((r) => ({ ...r }));
  const h = s.get('movie').id;
  await s.tmdb.pick('movie', 7);
  s.db.prepare('UPDATE titles SET tmdb = 7, picked = 1 WHERE iid = ?').run(h);
  const before = rows();
  s.on(false);
  await s.scan();
  assert.equal(s.db.prepare('SELECT count(*) n FROM tmdb').get().n, 0, 'what TMDB said is thrown away');
  assert.deepEqual(rows(), before, 'the ids and the pick are kept');
  s.on(true);
  s.asked.length = 0;
  await s.scan();
  assert.ok(s.asked.includes('/3/movie/7'), 'asked again by its id');
  assert.ok(!s.asked.some((q) => q.startsWith('/3/search/movie?Harbor')), 'the pick is not searched for');
  assert.ok(s.asked.indexOf('/3/movie/7') < s.asked.indexOf('/3/search/tv?Tide & Time') || !s.asked.includes('/3/search/tv?Tide & Time'), 'the pick comes first');
  assert.equal(s.get('movie').summary, 'A keeper  waits.');
});

test('one file that went and one that came with the same size and time is a move, told before the new item', async (t) => {
  const s = await setup(t);
  s.put('Harbor Lights (2001).mkv');
  await s.scan();
  const from = s.get('movie').id;
  renameSync(join(s.root, 'Harbor Lights (2001).mkv'), join(s.root, 'Renamed Film (2005).mkv'));
  s.pushes.length = 0;
  await s.scan();
  const to = s.get('movie').id;
  const at = s.pushes.findIndex((p) => p.moved);
  assert.deepEqual(s.pushes[at].moved, { from, to });
  assert.ok(s.pushes.findIndex((p) => p.set?.some((i) => i.id === to)) > at);
  assert.equal(s.pushes.filter((p) => p.moved).length, 1);
});

test('a move is not told when it is in doubt', async (t) => {
  for (const [more, time] of [[false, 5], [true, 0]]) {
    const s = await setup(t);
    s.put('Harbor Lights (2001).mkv');
    s.put('Tide Film (2003).mkv');
    if (more) for (const f of ['Harbor Lights (2001).mkv', 'Tide Film (2003).mkv']) utimesSync(join(s.root, f), 1e9, 1e9);
    await s.scan();
    s.pushes.length = 0;
    renameSync(join(s.root, 'Harbor Lights (2001).mkv'), join(s.root, 'Renamed Film (2005).mkv'));
    if (time) utimesSync(join(s.root, 'Renamed Film (2005).mkv'), 1e9 + time, 1e9 + time); // not the same time
    if (more) renameSync(join(s.root, 'Tide Film (2003).mkv'), join(s.root, 'Tide Two (2004).mkv')); // two went
    if (more) for (const f of ['Renamed Film (2005).mkv', 'Tide Two (2004).mkv']) utimesSync(join(s.root, f), 1e9, 1e9); // and are alike
    await s.scan();
    assert.equal(s.pushes.filter((p) => p.moved).length, 0);
  }
});

const move = async (s) => {
  s.put('Harbor Lights (2001).mkv');
  await s.scan();
  const from = s.get('movie').id;
  renameSync(join(s.root, 'Harbor Lights (2001).mkv'), join(s.root, 'Renamed Film (2005).mkv'));
  s.pushes.length = 0;
  return from;
};
const moves = (s) => s.pushes.filter((p) => p.moved).map((p) => p.moved);
const left = (s) => s.db.prepare("SELECT value FROM settings WHERE key LIKE 'moved.l.%'").get();

test('a move that the ship refused is told again at the next scan, also by a new scanner, and once it arrived it is not kept', async (t) => {
  const s = await setup(t);
  const from = await move(s);
  let no = 1;
  s.nackMoved = () => no-- > 0;
  const st = await s.scan();
  assert.match(st.errors.join(), /push: nack/);
  assert.equal(s.pushes.some((p) => p.set?.length), false, 'the new item waits for it');
  assert.ok(left(s), 'it is kept');
  const fresh = new Scanner({ db: s.db, tmdb: s.tmdb, have: () => s.get_, edits: async () => Object.fromEntries(s.edits), keyframes: async () => null, probe: async () => s.info, push: s.scanner.constructor && (async (a) => { s.pushes.push(a); a.set?.forEach((i) => s.items.set(i.id, i)); a.del?.forEach((i) => s.items.delete(i)); }) });
  await fresh.scan('l'); // as after a restart
  await fresh.stop();
  const to = s.get('movie').id;
  assert.deepEqual(moves(s), [{ from, to }, { from, to }], 'told twice, the first one may have arrived');
  assert.equal(left(s), undefined);
  assert.equal(s.items.has(from), false);
  s.pushes.length = 0;
  await s.scan();
  assert.equal(moves(s).length, 0);
});

test('a move that the ship refuses for good does not stop the scan', async (t) => {
  const s = await setup(t);
  await move(s);
  s.nackMoved = () => true;
  await s.scan();
  await s.scan();
  assert.equal(s.get('movie').title, 'Harbor Lights', 'still waiting after two tries');
  const st = await s.scan();
  assert.match(st.errors.join(), /moved: given up/);
  assert.equal(s.get('movie').title, 'Renamed Film');
  assert.equal(left(s), undefined);
});

test('a pick that the owner made goes with a moved film', async (t) => {
  const s = await setup(t);
  await s.scan();
  s.put('Harbor Lights (2001).mkv');
  await s.scan();
  const from = s.get('movie').id;
  await s.tmdb.pick('movie', 7);
  s.db.prepare('UPDATE titles SET tmdb = 7, picked = 1 WHERE iid = ?').run(from);
  renameSync(join(s.root, 'Harbor Lights (2001).mkv'), join(s.root, 'Renamed Film (2005).mkv'));
  s.asked.length = 0;
  await s.scan();
  const to = s.get('movie').id;
  assert.deepEqual({ ...s.db.prepare('SELECT tmdb, picked FROM titles WHERE iid = ?').get(to) }, { tmdb: 7, picked: 1 });
  assert.equal(s.db.prepare('SELECT 1 FROM titles WHERE iid = ?').get(from), undefined);
  assert.equal(s.get('movie').summary, 'A keeper  waits.', 'the new item has what the pick says');
  assert.deepEqual(s.asked.filter((q) => q.startsWith('/3/search')), []);
});

test('a film renamed into a copy of another film does not take its pick or tell a move', async (t) => {
  const s = await setup(t);
  s.put('Harbor Lights (2001).mkv', 'aaaa');
  s.put('Other Film (2002).mkv', 'bb');
  await s.scan();
  const [a, b] = ['Harbor Lights', 'Other Film'].map((n) => [...s.items.values()].find((i) => i.title === n).id);
  s.db.prepare('INSERT OR REPLACE INTO titles (iid, tmdb, picked) VALUES (?, 7, 1), (?, 9, 1)').run(a, b);
  renameSync(join(s.root, 'Harbor Lights (2001).mkv'), join(s.root, 'Other Film (2002).mp4'));
  s.pushes.length = 0;
  await s.scan();
  assert.deepEqual(moves(s), [], 'the other film is there already');
  assert.deepEqual({ ...s.db.prepare('SELECT tmdb, picked FROM titles WHERE iid = ?').get(b) }, { tmdb: 9, picked: 1 });
});

test('a pick that lands while the scan looks the title up is not overwritten or deleted', async (t) => {
  const s = await setup(t);
  s.put('Harbor Lights (2001).mkv');
  s.put('Other Film (2002).mkv');
  await s.scan();
  s.db.prepare('DELETE FROM titles').run();
  const real = s.tmdb.title.bind(s.tmdb);
  s.tmdb.title = (kind, title, year) => {
    const got = real(kind, title, year);
    const iid = [...s.items.values()].find((i) => i.title === title)?.id;
    s.db.prepare('INSERT OR REPLACE INTO titles (iid, tmdb, picked) VALUES (?, 99, 1)').run(iid);
    return got;
  };
  await s.scan();
  s.db.prepare('DELETE FROM art').run();
  await s.scan();
  const rows = s.db.prepare('SELECT tmdb, picked FROM titles').all().map((r) => ({ ...r }));
  assert.deepEqual(rows, [{ tmdb: 99, picked: 1 }, { tmdb: 99, picked: 1 }]);
});

test('the owner puts a match right, says none of these, and the page shows it without a scan', async (t) => {
  const s = await setup(t);
  s.put('Harbor Lights (2001).mkv');
  await s.scan();
  const it = s.get('movie');
  const mirror = Object.assign(new EventEmitter(), { all: async () => [...s.items.values()] });
  const ctx = { db: s.db, tmdb: s.tmdb, mirror, ship: { name: '~fed' } };
  const [get, put] = match(ctx).map((r) => r[3]);
  const params = { iid: it.id };
  assert.deepEqual((await get({ params, query: new URLSearchParams() })).current, { id: 7, picked: false });
  assert.ok((await get({ params, query: new URLSearchParams() })).results.some((r) => r.id === 7));
  // an id that TMDB does not know, a show's id for a film, and a bad body
  await assert.rejects(put({ params, body: { id: 12345 } }), { status: 404, error: 'no-match' });
  await assert.rejects(put({ params, body: { id: 5 } }), { status: 404, error: 'no-match' });
  await assert.rejects(put({ params, body: { id: '7' } }), { status: 400 });
  await assert.rejects(put({ params: { iid: 'nonesuch1' }, body: { id: 7 } }), { status: 404 });
  assert.equal(s.db.prepare('SELECT picked FROM titles WHERE iid = ?').get(it.id).picked, 0, 'nothing was written');
  s.asked.length = 0;
  await put({ params, body: { id: 7 } });
  assert.deepEqual({ ...s.db.prepare('SELECT tmdb, picked FROM titles WHERE iid = ?').get(it.id) }, { tmdb: 7, picked: 1 });
  assert.equal(s.tmdb.byId('movie', 7).title, 'Harbor Lights');
  assert.equal(ctx.titlesRev, 1);
  await put({ params, body: { id: null } });
  assert.deepEqual({ ...s.db.prepare('SELECT tmdb, picked FROM titles WHERE iid = ?').get(it.id) }, { tmdb: null, picked: 1 });
  await put({ params, body: { auto: true } });
  assert.equal(s.db.prepare('SELECT 1 FROM titles WHERE iid = ?').get(it.id), undefined);
});

test('the match routes do nothing without a key', async (t) => {
  const s = await setup(t, { key: '' });
  s.put('Harbor Lights (2001).mkv');
  await s.scan();
  const mirror = Object.assign(new EventEmitter(), { all: async () => [...s.items.values()] });
  const [get, put] = match({ db: s.db, tmdb: s.tmdb, mirror, ship: { name: '~fed' } }).map((r) => r[3]);
  const params = { iid: s.get('movie').id };
  assert.deepEqual(await get({ params }), { on: false, current: null, results: [] });
  await assert.rejects(put({ params, body: { id: 7 } }), { status: 409 });
  assert.equal(s.asked.length, 0);
});

// ---- moves: several at once, episodes, a new file that cannot be read, a ship that does not answer

const titles = (s) => [...s.items.values()].filter((i) => i.kind === 'movie').map((i) => i.title).sort();
const idOf = (s, title) => [...s.items.values()].find((i) => i.title === title).id;

test('a folder of films renamed in one go: an edit, a tag and a chosen picture follow each of them', async (t) => {
  const s = await setup(t);
  const names = ['Alpha', 'Bravo', 'Charlie'];
  names.forEach((n, i) => s.put(`Pack/${n} Film (200${i}).mkv`, 'x'.repeat(i + 1))); // different sizes
  await s.scan();
  const from = Object.fromEntries(names.map((n) => [n, idOf(s, `${n} Film`)]));
  for (const n of names) s.edits.set(from[n], { title: `My ${n}`, tags: [`tag-${n}`], art: `pic-${n}` });
  mkdirSync(join(s.root, 'Pack Two'));
  names.forEach((n, i) => renameSync(join(s.root, `Pack/${n} Film (200${i}).mkv`), join(s.root, `Pack Two/${n} Part (201${i}).mkv`)));
  s.pushes.length = 0;
  await s.scan();
  assert.deepEqual(titles(s), names.map((n) => `${n} Part`));
  for (const n of names) {
    const to = idOf(s, `${n} Part`);
    assert.notEqual(to, from[n]);
    assert.deepEqual(s.edits.get(to), { title: `My ${n}`, tags: [`tag-${n}`], art: `pic-${n}` }, `${n} keeps what the owner did`);
  }
  assert.equal(moves(s).length, 3);
  assert.equal(left(s), undefined);
  // the new ids come after the move in each case
  for (const m of moves(s)) assert.ok(s.pushes.findIndex((p) => p.moved === m) < s.pushes.findIndex((p) => p.set?.some((i) => i.id === m.to)));
});

test('a rename of many files does not look through them once for each', async (t) => {
  const s = await setup(t);
  const N = 3000;
  for (let i = 0; i < N; i++) s.put(`F${i}/Film ${i} (2000).mkv`, 'x'.repeat(i % 7 + 1));
  await s.scan();
  for (let i = 0; i < N; i++) renameSync(join(s.root, `F${i}`), join(s.root, `G${i}`));
  const t0 = performance.now();
  await s.scan();
  assert.ok(performance.now() - t0 < 20_000, 'a scan of 3000 renamed folders ends');
  assert.equal(moves(s).length, 0, 'the same names, the same ids: nothing moved');
});

test('an episode whose show folder was renamed keeps its history, and the show and the season are left as they are', async (t) => {
  const s = await setup(t, { kind: 'show' });
  s.put('Tide & Time (2010)/Season 1/Tide & Time - S01E01.mkv', 'xx');
  s.put('Tide & Time (2010)/Season 1/Tide & Time - S01E02.mkv', 'xxx');
  await s.scan();
  const eps = () => [...s.items.values()].filter((i) => i.kind === 'episode').sort((a, b) => a.index - b.index);
  const [a, b] = eps().map((e) => e.id);
  s.edits.set(a, { title: 'mine' });
  renameSync(join(s.root, 'Tide & Time (2010)'), join(s.root, 'Wave & Time (2010)'));
  for (const n of [1, 2]) renameSync(join(s.root, `Wave & Time (2010)/Season 1/Tide & Time - S01E0${n}.mkv`), join(s.root, `Wave & Time (2010)/Season 1/Wave & Time - S01E0${n}.mkv`));
  s.pushes.length = 0;
  await s.scan();
  const [a2, b2] = eps().map((e) => e.id);
  assert.notEqual(a2, a);
  assert.deepEqual(moves(s).sort((x, y) => (x.from < y.from ? -1 : 1)), [{ from: a, to: a2 }, { from: b, to: b2 }].sort((x, y) => (x.from < y.from ? -1 : 1)));
  assert.deepEqual(s.edits.get(a2), { title: 'mine' });
});

test('a move whose new file cannot be read yet is kept, and its old title stays until it is told', async (t) => {
  const s = await setup(t);
  const from = await move(s);
  s.badProbe = (p) => p.includes('Renamed');
  await s.scan();
  assert.ok(left(s), 'not deleted, though it was never sent');
  assert.ok(s.items.has(from), 'the old title waits, with what the owner did');
  assert.equal(moves(s).length, 0);
  s.badProbe = null;
  await s.scan();
  const to = s.get('movie').id;
  assert.deepEqual(moves(s), [{ from, to }]);
  assert.equal(left(s), undefined);
  assert.equal(s.items.has(from), false);
});

test('a move that stays unread for a day is void: the old title goes, and the scan is as before', async (t) => {
  const s = await setup(t);
  const from = await move(s);
  s.badProbe = (p) => p.includes('Renamed');
  await s.scan();
  const row = left(s);
  const old = JSON.parse(row.value);
  s.db.prepare("UPDATE settings SET value = ? WHERE key LIKE 'moved.l.%'").run(JSON.stringify({ ...old, at: Date.now() - 2 * DAY }));
  await s.scan();
  assert.equal(left(s), undefined);
  assert.equal(s.items.has(from), false);
});

test('a ship that does not answer is asked again for ever, and a refusal is the only thing that counts as a try', async (t) => {
  const s = await setup(t);
  const from = await move(s);
  let n = 6;
  s.lost = () => n-- > 0;
  for (let i = 0; i < 6; i++) await s.scan();
  assert.ok(left(s), 'six scans with no answer, and it is still there');
  assert.equal(JSON.parse(left(s).value).tries, 0);
  assert.ok(s.items.has(from));
  const st = await s.scan();
  assert.doesNotMatch(st.errors.join(), /given up/);
  assert.deepEqual(moves(s).at(-1), { from, to: s.get('movie').id });
  assert.equal(left(s), undefined);
});

test('two moves that wait at the same time do not overwrite each other', async (t) => {
  const s = await setup(t);
  s.put('One Film (2001).mkv', 'x');
  s.put('Two Film (2002).mkv', 'xx');
  await s.scan();
  const [a, b] = [idOf(s, 'One Film'), idOf(s, 'Two Film')];
  renameSync(join(s.root, 'One Film (2001).mkv'), join(s.root, 'One Part (2001).mkv'));
  s.lost = () => true;
  await s.scan();
  renameSync(join(s.root, 'Two Film (2002).mkv'), join(s.root, 'Two Part (2002).mkv'));
  await s.scan();
  assert.equal(s.db.prepare("SELECT count(*) n FROM settings WHERE key LIKE 'moved.l.%'").get().n, 2);
  s.lost = null;
  await s.scan();
  assert.deepEqual(moves(s).slice(-2).map((m) => m.from).sort(), [a, b].sort());
  assert.equal(left(s), undefined);
});

// ---- the first scan with a key: parts, progress, and a new scan that does not have to wait

test('a long lookup is sent in parts, tells how far it is, and a scan that comes does not wait for the end', async (t) => {
  const s = await setup(t);
  for (let i = 0; i < 4; i++) s.put(`Film ${i} (200${i}).mkv`, 'x'.repeat(i + 1));
  const events = [];
  s.scanner.on('scan', (e) => events.push({ ...e }));
  s.hold = new Promise((r) => { s.release = r; });
  const first = s.scan();
  while (!s.asked.some((q) => q.startsWith('/3/search'))) await new Promise((r) => setTimeout(r, 10)); // lookups in flight, the answers held
  assert.ok(s.items.size >= 4, 'the films are there at once');
  assert.ok(events.some((e) => e.phase === 'tmdb'), 'the progress says that it is looking up titles');
  const second = s.scan();
  const early = await Promise.race([first.then(() => true), new Promise((r) => setTimeout(() => r(false), 3000))]);
  assert.ok(early, 'the first scan ended for the second, though TMDB did not answer');
  s.release();
  await second;
  assert.equal(s.status, null);
  assert.ok(!events.at(-1).phase && events.at(-1).running === false);
});

test('Tmdb.fill hands over what it has in parts, and what is not handed over at the end is told', async (t) => {
  const s = await setup(t);
  s.answers['/3/search/movie'] = (q) => ({ results: [{ id: 7, title: q.get('query'), release_date: '2001-03-04' }] });
  const wants = ['A', 'B', 'C', 'D', 'E'].map((x) => ({ kind: 'movie', title: x, year: 2001 }));
  const parts = [];
  const out = await s.tmdb.fill(wants, undefined, { part: async () => { parts.push(s.db.prepare("SELECT count(*) n FROM tmdb WHERE key LIKE 'movie|%'").get().n); } }, 2);
  assert.ok(parts.length >= 2, `parts: ${parts}`);
  assert.ok(parts[1] > parts[0]);
  assert.equal(out.error, null);
  // the picks of the owner (with an id) are asked for first
  s.asked.length = 0;
  await s.tmdb.fill([{ kind: 'movie', title: 'Z', year: 2001 }, { kind: 'movie', title: 'Y', year: 2001, id: 9 }], undefined, {}, 500);
  s.db.prepare('DELETE FROM tmdb').run();
  s.asked.length = 0;
  await s.tmdb.fill([{ kind: 'movie', title: 'Z', year: 2001 }, { kind: 'movie', title: 'Y', year: 2001, id: 9 }]);
  assert.match(s.asked[0], /movie\/9/);
});

test('a pick that the owner makes during the lookup is applied by the scan that follows, without another by hand', async (t) => {
  const s = await setup(t);
  s.put('Harbor Lights (2001).mkv');
  await s.scan();
  const iid = s.get('movie').id;
  s.answers['/3/movie/8'] = () => ({ id: 8, title: 'Harbor Lights', overview: 'The old one.', release_date: '1950-01-01' });
  s.db.prepare("DELETE FROM tmdb WHERE key = 'movie|harbor lights|2001'").run(); // so that the next scan looks again
  s.hold = new Promise((r) => { s.release = r; });
  const run = s.scan();
  while (!s.asked.some((q) => q.startsWith('/3/search'))) await new Promise((r) => setTimeout(r, 10));
  s.db.prepare('INSERT OR REPLACE INTO titles VALUES (?, 8, 1)').run(iid);
  const next = s.scan(); // what the route does after a PUT
  s.release();
  await Promise.all([run, next]);
  assert.equal(s.get('movie').summary, 'The old one.');
});

test('the credit, the key and the retry-after: a negative Retry-After is no wait, and an answer for another id is no pick', async (t) => {
  const s = await setup(t);
  s.answers['/3/movie/55'] = () => ({ id: 56, title: 'Another' });
  assert.equal(await s.tmdb.pick('movie', 55), null);
  s.answers['/3/movie/57'] = () => ({ title: 'No id' });
  assert.equal(await s.tmdb.pick('movie', 57), null);
  let n = 0;
  s.status = (p) => (p === '/3/movie/7' && n++ < 1 ? 429 : 0);
  const server = s.heads; // the fake answers 429 with a retry-after of 0.01, now a negative one
  const t0 = performance.now();
  assert.ok(await s.tmdb.pick('movie', 7));
  assert.ok(performance.now() - t0 < 5000);
  assert.ok(server.length > 0);
});

test('two different films with the same size and time are no move, and another probe of the same film still is', async (t) => {
  const s = await setup(t);
  s.put('Harbor Lights (2001).mkv', 'aaaa');
  utimesSync(join(s.root, 'Harbor Lights (2001).mkv'), 1e9, 1e9);
  await s.scan();
  const from = s.get('movie').id;
  rmSync(join(s.root, 'Harbor Lights (2001).mkv'));
  s.put('Tide Film (2003).mkv', 'bbbb');
  utimesSync(join(s.root, 'Tide Film (2003).mkv'), 1e9, 1e9);
  s.infoOf = () => ({ ...s.info, duration: 5400000 });
  s.pushes.length = 0;
  await s.scan();
  assert.deepEqual(moves(s), []);
  assert.equal(left(s), undefined);
  assert.equal(s.items.has(from), false);
  // the same film, probed again by another ffprobe: more fields, another order, a few ms more
  const two = s.get('movie').id;
  renameSync(join(s.root, 'Tide Film (2003).mkv'), join(s.root, 'Renamed Film (2005).mkv'));
  s.infoOf = () => ({ subs: [], audio: [], extra: 1, video: { height: 1080 }, duration: 5400300, container: 'mkv', chapters: [] });
  s.pushes.length = 0;
  await s.scan();
  assert.deepEqual(moves(s), [{ from: two, to: s.get('movie').id }]);
});

test('a file that replaces the one of a waiting move is no move, and a row of an earlier build is void', async (t) => {
  const s = await setup(t);
  const from = await move(s);
  s.badProbe = (p) => p.includes('Renamed');
  await s.scan();
  assert.ok(left(s));
  s.badProbe = null;
  s.put('Renamed Film (2005).mkv', 'another film, longer'); // another file, not the one that moved
  await s.scan();
  assert.deepEqual(moves(s), []);
  assert.equal(left(s), undefined);
  // a row without size, time and info
  const s2 = await setup(t);
  const f2 = await move(s2);
  s2.badProbe = (p) => p.includes('Renamed');
  await s2.scan();
  s2.badProbe = null;
  s2.db.prepare("INSERT OR REPLACE INTO settings VALUES (?, ?)").run(`moved.l.${f2}`, JSON.stringify({ from: f2, path: join(s2.root, 'Renamed Film (2005).mkv'), tries: 0, at: Date.now() }));
  await s2.scan();
  assert.deepEqual(moves(s2), []);
});

test('two renames in a row while the ship is away keep the history', async (t) => {
  const s = await setup(t);
  const from = await move(s);
  s.lost = () => true;
  await s.scan();
  assert.ok(left(s));
  renameSync(join(s.root, 'Renamed Film (2005).mkv'), join(s.root, 'Third Name (2007).mkv'));
  await s.scan();
  s.lost = null;
  s.pushes.length = 0;
  await s.scan();
  assert.deepEqual(moves(s), [{ from, to: s.get('movie').id }]);
  assert.equal(left(s), undefined);
  assert.equal(s.items.has(from), false);
});

test('only a 404 or 410 says that a picture is gone: an outage, a limit, a page or no key do not', async (t) => {
  const s = await setup(t);
  const say = (p) => s.tmdb.image(p).then(() => 'ok', (e) => e.message);
  assert.equal(await say('tmdb:w780/p7.jpg'), 'ok');
  assert.equal(await say('tmdb:w780/p8.jpg'), 'no such picture'); // 404 from the fake
  s.answers['/t/p/w780/p9.jpg'] = () => JPG;
  for (const [status, want] of [[410, 'no such picture'], [503, 'TMDB did not give the picture'], [429, 'TMDB did not give the picture'], [500, 'TMDB did not give the picture']]) {
    s.status = () => status;
    assert.equal(await say('tmdb:w780/p9.jpg'), want, String(status));
  }
  s.status = null;
  assert.equal(await say('tmdb:w1280/b7.jpg'), 'TMDB did not give the picture'); // 200 with a web page
  // no connection at all, and no key
  const dead = new Tmdb({ db: s.db, key: KEY, api: 'http://127.0.0.1:1/3', img: 'http://127.0.0.1:1/t/p', now: () => s.time, gap: 0 });
  const m = await dead.image('tmdb:w780/p7.jpg').then(() => 'ok', (e) => e.message);
  assert.notEqual(m, 'no such picture');
  const off = await setup(t, { on: false });
  assert.equal(await off.tmdb.image('tmdb:w780/p7.jpg').then(() => 'ok', (e) => e.message), 'TMDB is off');
});

test('requests start at least 100 ms apart, what the owner asks goes before a long run, and entries do not all run out on one day', async (t) => {
  const s = await setup(t);
  const base = s.heads.length;
  const slow = new Tmdb({ db: s.db, key: KEY, api: `${s.base}/3`, img: `${s.base}/t/p`, now: () => s.time });
  await Promise.all([1, 2, 3, 4, 5].map((i) => slow.search('movie', `gap ${i}`)));
  const at = s.heads.slice(base).map((h) => h.at);
  assert.equal(at.length, 5);
  for (let i = 1; i < at.length; i++) assert.ok(at[i] - at[i - 1] >= 80, `gap ${at[i] - at[i - 1]} ms`);
  // the owner asks while a run waits for the server
  s.asked.length = 0;
  let free;
  s.hold = new Promise((r) => { free = r; });
  const bulk = (n) => slow.fill(Array.from({ length: 12 }, (_, i) => ({ kind: 'movie', title: `Bulk ${n} ${i}`, year: 2001, seasons: new Map() })));
  const run = Promise.all([bulk(1), bulk(2)]); // eight lookups for four places
  while (s.asked.length < 4) await new Promise((r) => setTimeout(r, 5));
  const own = slow.search('movie', 'Owner');
  await new Promise((r) => setTimeout(r, 50));
  free();
  await Promise.all([run, own]);
  assert.ok(s.asked.indexOf('/3/search/movie?Owner') < 7, `the owner is number ${s.asked.indexOf('/3/search/movie?Owner')}`);
  // titles asked for on one day do not all expire on one day
  s.answers['/3/search/movie'] = (q) => ({ results: [{ id: 7, title: q.get('query'), release_date: '2001-03-04' }] });
  const wants = Array.from({ length: 12 }, (_, i) => ({ kind: 'movie', title: `Span ${i}`, year: 2001, seasons: new Map() }));
  await s.tmdb.fill(wants);
  s.time += 90 * DAY;
  s.asked.length = 0;
  await s.tmdb.fill(wants);
  const again = new Set(s.asked.filter((a) => a.startsWith('/3/search/movie'))).size;
  assert.ok(again > 0 && again < 12, `${again} of 12 asked again`);
});
