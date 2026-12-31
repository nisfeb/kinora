import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import * as fsp from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ageOf } from './ages.js';
import { heldLimits, Scanner, sharedLabels } from './scan.js';
import { episodesIn } from './series.js';
import { testDb } from './testdb.js';
import { until } from './testing/fake-ship.js';

const film = (title, year = '') => createHash('sha256').update(`l\0m|${title}|${year}`).digest('hex').slice(0, 16);
const NFO = (tag, inner) => `<${tag}>${inner}</${tag}>`;

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'kseries-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = testDb();
  db.prepare('INSERT INTO libraries VALUES (?, ?, ?)').run('l', 'Films', 'movie');
  db.prepare('INSERT INTO paths VALUES (?, ?)').run('l', dir);
  // sent: what the scanner sent. items: that with the owner's edits, as the agent tells it.
  const raw = new Map(), items = new Map(), edits = new Map();
  const show = (iid) => {
    if (!raw.has(iid)) return items.delete(iid);
    const { tags = [], ...e } = edits.get(iid) ?? {}, i = { ...raw.get(iid), ...e };
    items.set(iid, { ...i, labels: [...new Set([...i.labels, ...tags])] });
  };
  let size = 1; // two files of one size and time would be copies
  const s = {
    db, items, raw, up: true, blink: 0, pushes: [],
    edit: (iid, e) => (e ? edits.set(iid, e) : edits.delete(iid), show(iid)),
    ep: (n) => s.of('episode').find((e) => e.index === n),
    put(rel, text = 'x'.repeat(++size)) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
    },
    // as if a gateway from before had sent these films
    sent: (...ids) => ids.forEach((i) => {
      db.prepare('INSERT INTO pushed (iid, lid, hash) VALUES (?, ?, ?)').run(i, 'l', 'old');
      raw.set(i, { id: i, lib: 'l', kind: 'movie', parent: null, title: 'old', rating: null, labels: [] });
      show(i);
    }),
    // and had read this file for it
    had: (rel, id) => {
      s.put(rel);
      if (!raw.has(id)) s.sent(id);
      const { id: file } = db.prepare("INSERT INTO files (lid, path, size, mtime, info, seen) VALUES ('l', ?, ?, 1, '{}', 1) RETURNING id").get(join(dir, rel), size);
      db.prepare('INSERT INTO file_items (file, iid) VALUES (?, ?)').run(file, id);
    },
    remove: (rel) => rmSync(join(dir, rel)),
    move: (rel, to) => (mkdirSync(dirname(join(dir, to)), { recursive: true }), renameSync(join(dir, rel), join(dir, to))),
    lock: (rel, mode) => chmodSync(join(dir, rel), mode),
    age: (rel) => utimesSync(join(dir, rel), 1000, 1000), // a copy has the size and time of the first one
    scanner: (over) => new Scanner({
      db, soon: 20, keyframes: async () => [0],
      probe: async () => ({ container: 'avi', duration: 90000, size: 0, bitrate: 0, video: { index: 0, codec: 'h264', width: 640, height: 480 }, audio: [], subs: [], chapters: [] }),
      have: () => (s.up && s.blink-- !== 1 ? (iid) => items.get(iid) ?? null : null),
      edits: async () => (s.up && !s.blind ? Object.fromEntries(edits) : null),
      push: async (a) => {
        if (s.nack) throw new Error('nack');
        s.pushes.push(a);
        a.set?.forEach((i) => (raw.set(i.id, i), show(i.id)));
        a.del?.forEach((i) => (raw.delete(i), show(i)));
      },
      ...over,
    }),
    async scan(errors = 0, scanner = s.scanner()) {
      const st = await scanner.scan('l');
      assert.equal(st.errors.length, errors, st.errors.join());
    },
    of: (kind) => [...items.values()].filter((i) => i.kind === kind),
    // "Show/season/episode" of every episode
    tree: () => s.of('episode').map((e) => {
      const n = items.get(e.parent);
      return `${items.get(n.parent).title}/${n.index}/${e.index}`;
    }).sort(),
  };
  return s;
}

test('a series in a film library is one show, whatever the case of its names', async (t) => {
  const s = setup(t), top = 'The Odd Lodgers 1964 Complete [DVDRip]-GRP';
  s.put(`${top}/The Odd Lodgers 1964 season 1/The Odd Lodgers S01E01.avi`);
  s.put(`${top}/The Odd Lodgers 1964 season 1/The Odd Lodgers S01E02.avi`);
  s.put(`${top}/The Odd Lodgers 1964 season 2/the odd lodgers s02e23.avi`);
  s.put(`${top}/poster.jpg`);
  s.put('Harbor Lights (2001)/Harbor Lights.mkv');
  await s.scan();
  assert.deepEqual(s.of('show').map((i) => [i.title, i.year, i.lib]), [['The Odd Lodgers', 1964, 'l']]);
  assert.deepEqual(s.tree(), ['The Odd Lodgers/1/1', 'The Odd Lodgers/1/2', 'The Odd Lodgers/2/23']);
  assert.ok([...s.items.values()].every((i) => i.lib === 'l'));
  assert.deepEqual(s.of('movie').map((i) => i.id), [film('harbor lights', 2001)]);
  assert.match(s.db.prepare("SELECT path FROM art WHERE iid = ? AND kind = 'poster'").get(s.of('show')[0].id).path, /poster\.jpg$/);
});

test('seasons with a year each are one show, and the film beside them stays a film', async (t) => {
  const s = setup(t), top = 'The Reeds by the River - Complete Collection (DVDRip XviD)';
  s.put(`${top}/The Reeds by the River 1984 - Series 1/The Reeds by the River S01E01 The Weir.avi`);
  s.put(`${top}/The Reeds by the River 1984 - Series 1/The Reeds by the River S01E02 The Barge.avi`);
  s.put(`${top}/The Reeds by the River 1985 - Series 2/The Reeds by the River S02E01 The Lock.avi`);
  s.put(`${top}/The Reeds by the River 1983/The Reeds by the River.avi`);
  await s.scan();
  assert.deepEqual(s.of('show').map((i) => [i.title, i.year]), [['The Reeds by the River', 1984]]);
  assert.deepEqual(s.tree(), ['The Reeds by the River/1/1', 'The Reeds by the River/1/2', 'The Reeds by the River/2/1']);
  assert.ok(s.of('episode').some((e) => e.title === 'The Weir'));
  assert.deepEqual(s.of('movie').map((i) => i.id), [film('the reeds by the river', 1983)]);
});

test('films beside a folder of episodes stay films, and a 16x9 is no episode', async (t) => {
  const s = setup(t), top = 'Baker and Hound Film Collection';
  s.put(`${top}/Baker and Hound in A Near Miss.avi`);
  s.put(`${top}/Baker and Hound in The Wrong Socks 16x9.avi`);
  s.put(`${top}/Bakers World Of Gadgets/Baker.And.Hounds.World.Of.Gadgets.S01E01.Nature.Calls.HDTV.XviD.avi`);
  await s.scan();
  assert.deepEqual(s.of('show').map((i) => i.title), ['Baker And Hounds World Of Gadgets']);
  assert.deepEqual(s.of('episode').map((i) => i.title), ['Nature Calls']);
  assert.deepEqual(s.of('movie').map((i) => i.id).sort(), [film('baker and hound in a near miss'), film('baker and hound in the wrong socks 16x9')].sort());
});

test('two series of one name in folders of their own stay two', async (t) => {
  const s = setup(t);
  s.put('Star Barge 1978/Star Barge S01E01.avi');
  s.put('Star Barge 2004/Star Barge S01E01.avi');
  await s.scan();
  assert.deepEqual(s.of('show').map((i) => i.year).sort(), [1978, 2004]);
});

test('an episode that was sent as a film keeps its id, and so do the marks and edits on it', async (t) => {
  const s = setup(t);
  const one = film('lodgers s01e01'), two = film('lodgers s01e02e03');
  s.sent(one, two);
  s.put('Lodgers/S1/Lodgers S01E01.avi');
  s.put('Lodgers/S1/Lodgers S01E02E03.avi');
  s.put('Lodgers/S1/Lodgers S01E04E05.avi');
  await s.scan();
  const ids = () => s.of('episode').map((e) => [e.index, e.id]).sort((a, b) => a[0] - b[0]);
  const was = ids();
  assert.deepEqual(was.slice(0, 2), [[1, one], [2, two]]);
  // The file that was sent is one item still. A second one would lack the owner's edits.
  assert.deepEqual(was.map((e) => e[0]), [1, 2, 4, 5]);
  await s.scan();
  assert.deepEqual(ids(), was);
});

test('an episode never takes the id of a film that is still there', async (t) => {
  const s = setup(t), id = film('lodgers', 1984);
  s.sent(id);
  s.put('A/Lodgers 1984/Lodgers S01E01.avi'); // was sent under the name of its folder
  s.put('B/Lodgers (1984).avi');
  await s.scan();
  assert.equal(s.items.get(id).kind, 'movie');
  assert.equal(s.of('episode').length, 1);
});

test('two episodes that were sent as one film stay two', async (t) => {
  const s = setup(t), id = film('lodgers', 1984);
  s.sent(id);
  s.put('A/Lodgers 1984/Lodgers S01E01.avi');
  s.put('B/Lodgers 1984/Lodgers S01E02.avi');
  await s.scan();
  assert.deepEqual(s.of('episode').map((e) => e.index).sort(), [1, 2]);
  assert.ok(s.items.has(id));
});

test('what an NFO said about the films still holds for the episodes and their show', async (t) => {
  const s = setup(t);
  for (const n of [1, 2]) s.put(`Gore Hour/Gore Hour S01E0${n}.avi`);
  s.put('Gore Hour/Gore Hour S01E01.nfo', NFO('movie', '<mpaa>R</mpaa><tag>gore</tag>'));
  s.put('Gore Hour/Gore Hour S01E02.nfo', NFO('episodedetails', '<title>Two</title>'));
  s.put('Gore Hour/Gore Hour.mkv');
  s.put('Gore Hour/movie.nfo', NFO('movie', '<mpaa>R</mpaa><tag>gore</tag>'));
  await s.scan();
  const [a, b] = s.of('episode').sort((x, y) => x.index - y.index);
  assert.deepEqual([a.rating, a.labels, b.title, b.rating, b.labels], ['R', ['gore'], 'Two', 'NR / R', ['gore']]);
  // or a profile that may see no episode would learn the name of the show
  for (const up of [...s.of('show'), ...s.of('season')]) assert.deepEqual([up.rating, up.labels], ['R', ['gore']]);
});

test('a new show waits while a season cannot be read, since its limits are not known', { skip: process.getuid?.() === 0 }, async (t) => {
  const s = setup(t), ids = [film('gore hour s01e01'), film('gore hour s02e01')];
  for (const n of [1, 2]) {
    s.put(`Gore Hour/S${n}/Gore Hour S0${n}E01.avi`);
    s.put(`Gore Hour/S${n}/Gore Hour S0${n}E01.nfo`, NFO('movie', '<mpaa>R</mpaa><tag>gore</tag>'));
  }
  await s.scan();
  // back to what an older gateway had sent
  s.db.exec('DELETE FROM pushed');
  s.items.clear();
  s.raw.clear();
  s.sent(...ids);
  s.db.exec('DELETE FROM file_items'); // its files had these films
  ids.forEach((id, n) => s.db.prepare("INSERT INTO file_items SELECT id, ? FROM files WHERE path LIKE ?").run(id, `%S0${n + 1}E01.avi`));
  s.lock('Gore Hour/S2', 0);
  await s.scan(1).finally(() => s.lock('Gore Hour/S2', 0o755));
  assert.deepEqual([...s.items.values()].map((i) => [i.kind, i.title]), [['movie', 'old'], ['movie', 'old']]);
  await s.scan();
  assert.deepEqual(s.tree(), ['Gore Hour/1/1', 'Gore Hour/2/1']);
  assert.deepEqual(s.of('episode').map((e) => e.id).sort(), ids.sort());
  assert.deepEqual(s.of('show').map((i) => [i.rating, i.labels]), [['R', ['gore']]]);
});

// who may see what, as desk/lib/kinora-policy.hoon has it
function sees(s, { age, unrated = true, block = [], allow = [] }) {
  const ok = (i) => {
    let rating = null;
    const labels = [], line = [];
    for (let p = i; p; p = p.parent ? s.items.get(p.parent) : null) line.unshift(p);
    if (line[0].parent) return false;
    for (const p of line) {
      labels.push(...p.labels.map((l) => l.toLowerCase()));
      if (p.rating) rating = !rating || ageOf(p.rating) !== null ? p.rating : `${rating} / ${p.rating}`;
    }
    if (block.some((l) => labels.includes(l)) || (allow.length && !allow.some((l) => labels.includes(l)))) return false;
    if (age === undefined) return true;
    if (!rating) return unrated;
    const known = Math.max(0, ...rating.split(' / ').map((r) => ageOf(r) ?? 0));
    return known <= age && (unrated || ageOf(rating) !== null);
  };
  return new Set([...s.items.values()].filter(ok).map((i) => i.id));
}
const WHO = [undefined, 5, 13, 18].flatMap((age) => [true, false].flatMap((unrated) => [[], ['a'], ['b'], ['a', 'b']].flatMap((l) => [{ age, unrated, block: l }, { age, unrated, allow: l }])));
// each item by itself, as a film is
const asFilms = (s, ids) => ({ items: new Map(ids.map((i) => [i, { ...s.items.get(i), parent: null }])) });
const poster = (s, i) => s.db.prepare("SELECT path FROM art WHERE iid = ? AND kind = 'poster'").get(i.id)?.path;

test('whoever may see no episode sees no show, whatever the owner edited, and nobody gains an episode', async (t) => {
  const s = setup(t), own = [{}, { rating: 'R' }, { rating: 'PG' }, { labels: ['a'] }, { labels: ['A', 'b'] }, { labels: ['b'], rating: 'R' }, { rating: 'NR / R' }, { labels: ['a'], rating: 'PG' }];
  for (const n of ['S01E01', 'S01E02', 'S02E03']) s.put(`Lodgers/Lodgers ${n}.avi`);
  await s.scan();
  const ids = s.of('episode').map((e) => e.id);
  let shows = 0, films = 0;
  for (const a of own) for (const b of own) for (const c of own) {
    [a, b, c].forEach((e, i) => s.edit(ids[i], e));
    await s.scan();
    s.of('show').length ? shows++ : films++;
    const alone = asFilms(s, ids);
    for (const who of WHO) {
      const got = sees(s, who), said = JSON.stringify([a, b, c, who]);
      for (const i of s.of('show')) if (got.has(i.id)) assert.ok(ids.some((e) => got.has(e)), said);
      for (const i of s.of('season')) if (got.has(i.id)) assert.ok(s.of('episode').some((e) => e.parent === i.id && got.has(e.id)), said);
      const film = sees(alone, who);
      for (const e of ids) if (got.has(e)) assert.ok(film.has(e), said);
      if (s.of('show').length) for (const e of ids) if (film.has(e)) assert.ok(got.has(e), `lost ${said}`);
    }
  }
  assert.ok(shows > 100 && films > 20, `${shows} ${films}`);
  for (const i of ids) assert.deepEqual([s.raw.get(i).rating, s.raw.get(i).labels], [null, []]); // an edit is never sent back
});

test('what an NFO says of the show makes no episode visible that was not so as a film', async (t) => {
  const s = setup(t), ids = [1, 2].map((n) => film(`lodgers s01e0${n}`)), kid = { age: 5, unrated: false };
  s.sent(...ids);
  s.put('Lodgers/tvshow.nfo', NFO('tvshow', '<title>Lodgers</title><mpaa>TV-G</mpaa><tag>kids</tag>'));
  for (const n of [1, 2]) s.put(`Lodgers/Lodgers S01E0${n}.avi`);
  for (let n = 0; n < 2; n++) {
    await s.scan();
    assert.equal(s.of('episode').length, 2);
    assert.equal(sees(s, kid).size, 0);
    assert.equal(sees(s, { allow: ['kids'] }).size, 0);
  }
  // once the episodes say so themselves, they and their show are there
  for (const i of ids) s.edit(i, { rating: 'TV-G', labels: ['kids'] });
  await s.scan();
  assert.equal(sees(s, { ...kid, allow: ['kids'] }).size, 4);
});

test('with an NFO of the show too, nobody gains an episode or learns of a show with none', async (t) => {
  const own = [{}, { rating: 'R' }, { rating: 'PG' }, { labels: ['a'] }, { labels: ['A', 'b'] }, { rating: 'NR / R' }, { labels: ['a'], rating: 'PG' }];
  for (const inner of ['<mpaa>TV-G</mpaa>', '<mpaa>R</mpaa>', '<mpaa>Not Rated</mpaa>', '<tag>a</tag>', '<mpaa>TV-G</mpaa><tag>a</tag><tag>b</tag>']) {
    const s = setup(t);
    s.put('Lodgers/tvshow.nfo', NFO('tvshow', `<title>Lodgers</title>${inner}`));
    for (const n of ['S01E01', 'S01E02', 'S02E03']) s.put(`Lodgers/Lodgers ${n}.avi`);
    await s.scan();
    const ids = s.of('episode').map((e) => e.id);
    let shows = 0;
    for (const a of own) for (const b of own) for (const c of own) {
      [a, b, c].forEach((e, i) => s.edit(ids[i], e));
      await s.scan();
      shows += s.of('show').some((i) => !i.parent);
      const alone = asFilms(s, ids);
      for (const who of WHO) {
        const got = sees(s, who), said = JSON.stringify([inner, a, b, c, who]), film = sees(alone, who);
        for (const e of ids) if (got.has(e)) assert.ok(film.has(e), said);
        for (const i of s.of('show')) if (got.has(i.id)) assert.ok(ids.some((e) => got.has(e)), said);
        for (const i of s.of('season')) if (got.has(i.id)) assert.ok(s.of('episode').some((e) => e.parent === i.id && got.has(e.id)), said);
      }
    }
    assert.ok(shows > 50, `${inner} ${shows}`);
  }
});

test('an extra beside its film is no show, and a series beside a film of its name is one', async (t) => {
  const s = setup(t);
  s.put('Heat (1995)/Heat (1995).mkv');
  s.put('Heat (1995)/Heat S01E02 behind the scenes.mkv');
  s.put('Rain (1996)/Rain (1996).mkv');
  s.put('Rain (1996)/Rain (1996) S01E02 behind the scenes.mkv');
  s.put('Lodgers/Lodgers.mkv');
  for (const n of [1, 2]) s.put(`Lodgers/Lodgers S01E0${n}.avi`);
  s.put('Barge/Season 1/Barge S01E01.avi'); // one episode alone, and a film of that name in another folder
  s.put('Barge/Barge.mkv');
  await s.scan();
  assert.deepEqual(s.of('show').map((i) => i.title).sort(), ['Barge', 'Lodgers']);
  // the ids that they had as films
  assert.deepEqual(s.of('movie').map((i) => i.id).sort(), [film('heat', 1995), film('heat s01e02 behind the scenes'), film('rain', 1996), film('lodgers'), film('barge')].sort());
  assert.equal(s.db.prepare('SELECT count(*) AS n FROM file_items WHERE iid = ?').get(film('rain', 1996)).n, 2);
});

test('an episode beside a film keeps its id when the other one goes and comes back', async (t) => {
  for (const first of ['episode', 'film']) for (const top of ['Lodgers', 'Lodgers (1984)']) {
    const s = setup(t), one = `${top}/Lodgers S01E01.avi`, two = `${top}/Lodgers S01E02.avi`;
    if (first === 'film') s.sent(film('lodgers s01e01'), film('lodgers s01e02'));
    for (const f of [`${top}/Lodgers.mkv`, one, two]) s.put(f);
    const iid = () => s.db.prepare("SELECT iid FROM file_items JOIN files ON id = file WHERE path LIKE '%/' || ?").all(one).map((r) => r.iid);
    const twice = async () => { await s.scan(); await s.scan(); return iid(); };
    const was = await twice();
    assert.equal(s.of('episode').length, 2);
    if (first === 'film') assert.deepEqual(was, [film('lodgers s01e01')]);
    s.remove(two);
    assert.deepEqual(await twice(), was, `${first} ${top}, gone`);
    s.put(two);
    assert.deepEqual(await twice(), was, `${first} ${top}, back`);
    assert.equal(s.of('episode').length, 2);
    assert.equal(s.pushes.flatMap((p) => p.del ?? []).filter((i) => was.includes(i)).length, 0);
  }
});

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
// the scanner of a gateway that runs on, and how many times it has read the folders and made the items
async function living(t) {
  const s = setup(t), sc = s.scanner(), runs = { scans: 0 };
  sc.on('scan', (st) => { runs.scans += !st.running; });
  t.after(() => sc.stop());
  for (const n of [1, 2]) s.put(`Lodgers/Lodgers S01E0${n}.avi`);
  return { s, sc, runs };
}

test('an edit of an episode reaches its show soon, once for several, and without a look at the disk', async (t) => {
  const { s, sc, runs } = await living(t);
  s.put('Lodgers/tvshow.nfo', NFO('tvshow', '<title>The Lodgers</title>'));
  await s.scan(0, sc);
  const ups = () => [...s.of('show'), ...s.of('season')], [a, b] = s.of('episode').map((e) => e.id);
  sc.recheck();
  await pause(60);
  const n = s.pushes.length;
  assert.ok(poster(s, s.of('show')[0]));
  s.lock('Lodgers', 0); // nothing can be read there
  s.edit(a, { labels: ['gore'] });
  sc.recheck();
  s.edit(b, { labels: ['gore'] });
  sc.recheck();
  await until(() => ups().every((i) => i.labels.length)).finally(() => s.lock('Lodgers', 0o755));
  assert.deepEqual(ups().map((i) => [i.labels, poster(s, i)]), Array(2).fill([['gore'], undefined]));
  assert.equal(s.of('show')[0].title, 'The Lodgers');
  assert.equal(s.pushes.length, n + 1);
  // what was sent for it, and any other news of the agent, starts nothing
  for (let i = 0; i < 3; i++) {
    sc.recheck();
    await pause(40);
  }
  assert.deepEqual([s.pushes.length, runs.scans], [n + 1, 1]);
});

test('an edit before the first scan of this gateway leads to a scan', async (t) => {
  const { s, sc, runs } = await living(t);
  await s.scan();
  sc.recheck(); // the agent is there
  s.edit(s.of('episode')[0].id, { labels: ['gore'] });
  s.edit(s.of('episode')[1].id, { labels: ['gore'] });
  sc.recheck();
  await until(() => s.of('show')[0].labels.includes('gore') && runs.scans === 1);
});

test('limits that could not be sent after an edit are sent at the next news of the agent', async (t) => {
  const { s, sc } = await living(t);
  await s.scan(0, sc);
  for (const e of s.of('episode')) s.edit(e.id, { labels: ['gore'] });
  s.nack = true;
  sc.recheck();
  await pause(60);
  assert.deepEqual(s.of('show')[0].labels, []);
  s.nack = false;
  sc.recheck();
  await until(() => s.of('show')[0].labels.includes('gore'));
});

test('a film that a broken scan found is not sent without its NFO by an edit', async (t) => {
  const { s } = await living(t), st = { broken: false };
  const sc = s.scanner({ tmdb: { title: () => { if (st.broken) throw new Error('broken'); }, art: () => null, season: () => null, fill: async () => ({}) } });
  t.after(() => sc.stop());
  await s.scan(0, sc);
  s.put('New (2020)/New (2020).mkv');
  s.put('New (2020)/movie.nfo', NFO('movie', '<mpaa>R</mpaa>'));
  st.broken = true;
  await s.scan(1, sc);
  st.broken = false;
  s.edit(s.of('episode')[0].id, { labels: ['gore'] });
  sc.recheck();
  await until(() => s.items.has(film('new', 2020)));
  for (const i of s.pushes.flatMap((p) => p.set ?? [])) if (i.id === film('new', 2020)) assert.equal(i.rating, 'R');
});

test('a show that cannot be made anew opens no episode that lost its limits', { skip: process.getuid?.() === 0 }, async (t) => {
  for (const [all, one, who] of [[{ labels: ['a'] }, { labels: [] }, { allow: ['a'] }], [{ rating: 'R' }, null, { age: 18, unrated: false }]]) {
    const s = setup(t);
    for (const n of ['1/Lodgers S01E01', '1/Lodgers S01E02', '2/Lodgers S02E01']) s.put(`Lodgers/${n}.avi`);
    await s.scan();
    const ids = s.of('episode').map((e) => e.id);
    for (const i of ids) s.edit(i, all);
    await s.scan();
    assert.equal(sees(s, who).size, 6);
    s.edit(ids[0], one);
    s.lock('Lodgers/2', 0);
    await s.scan(1).finally(() => s.lock('Lodgers/2', 0o755));
    assert.ok(!sees(s, who).has(ids[0]), JSON.stringify(who));
    await s.scan();
    assert.ok(!sees(s, who).has(ids[0]) && sees(s, who).has(ids[1]));
  }
});

test('when the agent was away for a moment in a scan, the series is made anew soon', async (t) => {
  const { s, sc } = await living(t);
  await s.scan(0, sc);
  for (const e of s.of('episode')) s.edit(e.id, { labels: ['gore'] });
  s.blink = 3;
  await s.scan(0, sc);
  assert.deepEqual(s.of('show')[0].labels, []);
  await until(() => s.of('show')[0].labels.includes('gore')); // nothing else tells of it
  // away for longer: as soon as it is back
  for (const e of s.of('episode')) s.edit(e.id, null);
  s.up = false;
  await s.scan(0, sc);
  await pause(60);
  assert.deepEqual(s.of('show')[0].labels, ['gore']);
  s.up = true;
  sc.recheck();
  await until(() => !s.of('show')[0].labels.length);
});

test('limits by the owner hold on every scan, and go when the edits go', async (t) => {
  const s = setup(t), ids = [1, 2].map((n) => film(`lodgers s01e0${n}`));
  s.sent(...ids);
  for (const i of ids) s.edit(i, { labels: ['gore'], rating: 'R' });
  for (const n of [1, 2]) s.put(`Lodgers/Lodgers S01E0${n}.avi`);
  const ups = () => [...s.of('show'), ...s.of('season')].map((i) => [i.rating, i.labels, poster(s, i) ?? null]);
  for (let n = 0; n < 3; n++) {
    await s.scan();
    assert.deepEqual(ups(), Array(2).fill(['R', ['gore'], null]));
  }
  // it was never sent without them
  for (const i of s.pushes.flatMap((p) => p.set ?? [])) if (i.kind === 'show' || i.kind === 'season') assert.deepEqual([i.rating, i.labels], ['R', ['gore']]);
  const n = s.pushes.length;
  await s.scan();
  assert.equal(s.pushes.length, n);
  s.edit(ids[1], null);
  await s.scan();
  assert.deepEqual(ups().map((u) => u.slice(0, 2)), Array(2).fill([null, []]));
  for (const u of ups()) assert.match(u[2], /S01E02/); // never a frame of the stricter one
  s.edit(ids[0], null);
  await s.scan();
  assert.deepEqual(ids.map((i) => s.raw.get(i).labels), [[], []]);
});

test('without the agent nothing of a series is sent, and the films beside it are', async (t) => {
  const s = setup(t), id = film('lodgers s01e01');
  s.sent(id);
  s.edit(id, { labels: ['gore'] });
  s.put('Lodgers/Lodgers S01E01.avi');
  s.put('Harbor Lights (2001).avi');
  // soon: nothing is made anew before the look at it, and no timer asks for the agent meanwhile
  s.up = false;
  await s.scan(0, s.scanner({ soon: 60_000 }));
  assert.deepEqual([...s.items.values()].map((i) => i.title).sort(), ['Harbor Lights', 'old']);
  s.up = true;
  await s.scan();
  assert.deepEqual(s.of('show').map((i) => i.labels), [['gore']]);
  s.edit(id, null);
  s.up = false;
  await s.scan(0, s.scanner({ soon: 60_000 }));
  assert.deepEqual(s.of('show').map((i) => i.labels), [['gore']]);
  // gone for a moment while the items are made: what was not seen then is not taken for no limits
  s.up = true;
  s.blink = 3;
  const n = s.pushes.length;
  await s.scan(0, s.scanner({ soon: 60_000 }));
  assert.equal(s.pushes.length, n);
  await s.scan();
  assert.deepEqual(s.of('show').map((i) => i.labels), [[]]);
});

test('files that were versions of one film keep the limits that the owner put on it', async (t) => {
  const s = setup(t), id = film('lodgers', 1984);
  s.sent(id);
  s.edit(id, { labels: ['gore'] });
  for (const n of [1, 2]) s.put(`Lodgers (1984)/Lodgers - S01E0${n}.avi`); // both had the name of the folder
  await s.scan();
  assert.equal(s.ep(1).id, id);
  assert.deepEqual([s.ep(2).labels, s.of('show')[0].labels], [['gore'], ['gore']]);
  s.edit(id, null);
  await s.scan();
  assert.deepEqual([s.ep(1).labels, s.ep(2).labels, s.of('show')[0].labels], [[], [], []]);
});

test('a film id from the key of the films still matches, for a film and for an episode', async (t) => {
  // written out, so that this fails when the key or the way that spellings are joined changes
  const s = setup(t), ids = [film('howl s harbor', 2001), film('howl s lodgers s01e01'), film('lodgers', 1964)];
  for (const n of ["Howl's Harbor (2001).avi", 'Howls Harbor (2001).mkv', "Howl's Lodgers S01E01.avi", 'Howls Lodgers S01E01.mkv', 'Lodgers 1964/Lodgers S01E02.avi']) s.put(n);
  s.sent(...ids);
  await s.scan();
  assert.deepEqual(s.of('movie').map((i) => i.id), [ids[0]]);
  for (const i of ids.slice(1)) assert.equal(s.items.get(i)?.kind, 'episode');
  assert.deepEqual(s.pushes.flatMap((p) => p.del ?? []), []);
});

test('limits of the show itself are not lost when its episodes no longer agree', async (t) => {
  const s = setup(t);
  for (const n of [1, 2]) s.put(`Lodgers/Lodgers S01E0${n}.avi`);
  await s.scan();
  const show = s.of('show')[0].id, eps = s.of('episode').map((e) => e.id), all = { block: [] };
  s.edit(show, { labels: ['x'] });
  s.edit(eps[0], { labels: ['a'] });
  s.edit(eps[1], { labels: ['b'] });
  for (let n = 0; n < 3; n++) {
    await s.scan();
    assert.deepEqual([...sees(s, all)], []);
    assert.equal(s.of('episode').length, 2); // the owner still has them
  }
  s.edit(eps[1], { labels: ['a'] });
  await s.scan();
  assert.equal(sees(s, all).size, 4);
  assert.equal(sees(s, { block: ['x'] }).size, 0);
  // without limits of its own, the series becomes films, and the limits that the scanner had put on it do not hide it
  s.edit(show, null);
  await s.scan();
  assert.deepEqual(s.of('show')[0].labels, ['a']);
  s.edit(eps[1], { labels: ['b'] });
  await s.scan();
  assert.deepEqual([s.of('show').length, s.of('movie').length], [0, 2]);
  assert.deepEqual([...sees(s, { block: ['a'] })], [eps[1]]);
});

test('a new episode is hidden until the agent has told of it', async (t) => {
  const s = setup(t);
  s.put('Lodgers/tvshow.nfo', NFO('tvshow', '<title>Lodgers</title><mpaa>R</mpaa>'));
  s.put('Lodgers/Lodgers S01E01.avi');
  await s.scan();
  s.put('Lodgers/Lodgers S01E02.avi');
  await s.scan();
  const n = s.pushes.flatMap((p) => p.set ?? []).filter((i) => i.index === 2);
  assert.equal(n.length, 2);
  assert.ok(!s.items.has(n[0].parent));
  assert.equal(n[1].parent, s.of('season')[0].id);
  assert.ok(!sees(s, { age: 13 }).size);
});

test('a show that cannot be made anew is hidden when its episodes got stricter', async (t) => {
  const s = setup(t);
  for (const n of ['1/Lodgers S01E01', '1/Lodgers S01E02', '2/Lodgers S02E01', '2/Lodgers S02E02']) s.put(`Lodgers/${n}.avi`);
  await s.scan();
  const eps = s.of('episode'), frame = poster(s, s.of('show')[0]), all = { block: [] };
  s.lock('Lodgers/2', 0);
  // the frame goes when its episode gets a limit
  const of = eps.find((e) => frame.includes(`S0${s.items.get(e.parent).index}E0${e.index}`));
  s.edit(of.id, { labels: ['gore'] });
  await s.scan(1).finally(() => s.lock('Lodgers/2', 0o755));
  assert.equal(poster(s, s.of('show')[0]), undefined);
  assert.ok(sees(s, all).has(s.of('show')[0].id));
  for (const e of eps) s.edit(e.id, { labels: ['gore'] });
  for (let n = 0; n < 2; n++) {
    s.lock('Lodgers/2', 0);
    await s.scan(1).finally(() => s.lock('Lodgers/2', 0o755));
    assert.ok(![...s.of('show'), ...s.of('season')].some((i) => sees(s, { block: ['gore'] }).has(i.id)));
  }
  await s.scan();
  assert.equal(sees(s, all).size, 7);
  assert.equal(sees(s, { block: ['gore'] }).size, 0);
});

// ---------- where the ids of films and those of episodes meet ----------
const lodgers = (...eps) => eps.map((n) => film(`lodgers ${n}`));
// two scans, since an id must also stay when nothing changes
const twice = async (s) => { await s.scan(); await s.scan(); };
const at = (s, rel) => s.db.prepare("SELECT iid FROM file_items JOIN files ON id = file WHERE path LIKE '%/' || ? ORDER BY iid").all(rel).map((r) => r.iid);
const gone = (s) => s.pushes.flatMap((p) => p.del ?? []);

test('an episode that was sent as a film keeps its id and limits when it moves and is renamed', async (t) => {
  const s = setup(t), ids = lodgers('s01e01', 's01e02e03');
  s.sent(...ids);
  for (const i of ids) s.edit(i, { labels: ['gore'], rating: 'R' });
  s.put('Lodgers S01E01.avi');
  s.put('Lodgers S01E02E03.avi');
  await twice(s);
  s.remove('Lodgers S01E01.avi');
  s.remove('Lodgers S01E02E03.avi');
  s.put('Lodgers/Season 1/Lodgers - S01E01 - The Attic.mkv');
  s.put('Lodgers/Season 1/Lodgers - S01E02E03 - The Cellar.mkv'); // one item still: a second would lack the limits
  await twice(s);
  assert.deepEqual(s.of('episode').map((e) => [e.index, e.id, e.title, e.labels, e.rating]).sort((a, b) => a[0] - b[0]), [[1, ids[0], 'The Attic', ['gore'], 'R'], [2, ids[1], 'The Cellar', ['gore'], 'R']]);
  assert.deepEqual(gone(s), []);
});

test('two copies of an episode that were two films keep both ids, also when one goes', async (t) => {
  const s = setup(t), [a, b] = lodgers('s01e01', 's01e01 the attic');
  s.sent(a, b);
  s.edit(b, { labels: ['gore'] });
  s.put('Lodgers/Lodgers S01E01.avi');
  s.put('Lodgers/Lodgers S01E01 The Attic.mkv');
  await twice(s);
  assert.deepEqual([at(s, 'Lodgers/Lodgers S01E01.avi'), at(s, 'Lodgers/Lodgers S01E01 The Attic.mkv')], [[a], [b]]);
  s.put('Lodgers/Lodgers S01E01 A New Copy.mkv'); // sorts first and has no limits
  await twice(s);
  assert.deepEqual([at(s, 'Lodgers/Lodgers S01E01.avi'), at(s, 'Lodgers/Lodgers S01E01 The Attic.mkv')], [[a], [b]]);
  assert.deepEqual(at(s, 'Lodgers/Lodgers S01E01 A New Copy.mkv'), [b]); // a version of the one that has the key of the episode, not a third item
  assert.deepEqual(gone(s), []);
  s.remove('Lodgers/Lodgers S01E01.avi');
  await twice(s);
  assert.deepEqual(at(s, 'Lodgers/Lodgers S01E01 The Attic.mkv'), [b]);
  assert.deepEqual([s.items.get(b).labels, gone(s)], [['gore'], [a]]);
});

test('a copy that was a film keeps its id beside an episode that was always one', async (t) => {
  const s = setup(t), [b] = lodgers('s01e01 the attic');
  s.put('Lodgers/Lodgers S01E01.avi');
  await s.scan();
  const [a] = at(s, 'Lodgers/Lodgers S01E01.avi');
  s.had('Lodgers/Lodgers S01E01 The Attic.mkv', b);
  s.edit(b, { labels: ['gore'] });
  await twice(s);
  assert.deepEqual([at(s, 'Lodgers/Lodgers S01E01.avi'), at(s, 'Lodgers/Lodgers S01E01 The Attic.mkv'), gone(s)], [[a], [b], []]);
  assert.deepEqual(s.items.get(b).labels, ['gore']);
});

test('the ids of a series stay when an earlier season comes with another year and goes again', async (t) => {
  const s = setup(t), first = 'Lodgers/Lodgers 1984/Lodgers S01E01.avi', all = () => ['show', 'season', 'episode'].map((k) => s.of(k).filter((i) => k !== 'season' || i.index === 2).filter((i) => k !== 'episode' || s.items.get(i.parent).index === 2).map((i) => i.id));
  s.put('Lodgers/Lodgers 1985/Lodgers S02E01.avi');
  await twice(s);
  const was = all();
  s.put(first);
  await twice(s);
  assert.equal(s.of('show')[0].year, 1984);
  assert.deepEqual(all(), was);
  s.remove(first);
  await twice(s);
  assert.equal(s.of('show')[0].year, 1985);
  assert.deepEqual(all(), was);
});

test('a film that comes later takes neither the id nor the limits of the episode that was sent under its name', async (t) => {
  const s = setup(t), id = film('lodgers', 1984);
  s.sent(id);
  s.put('A/Lodgers 1984/Lodgers S01E01.avi'); // was sent under the name of its folder
  await twice(s);
  s.put('B/Lodgers (1984).avi');
  await twice(s);
  assert.equal(s.items.get(id).kind, 'episode');
  const [m] = s.of('movie');
  assert.notEqual(m.id, id);
  s.edit(m.id, { rating: 'R' });
  await twice(s);
  assert.deepEqual([s.items.get(id).rating, s.of('movie').map((i) => i.id), gone(s)], [null, [m.id], []]);
});

test('a new episode that sorts before the one with the id of their film has the limits of that film', async (t) => {
  const s = setup(t), id = film('lodgers', 1984);
  s.sent(id);
  s.edit(id, { labels: ['gore'] });
  for (const n of [2, 3]) s.put(`Lodgers (1984)/Lodgers - S01E0${n}.avi`); // all have the name of the folder
  await twice(s);
  s.put('Lodgers (1984)/Lodgers - S01E01.avi');
  await twice(s);
  assert.equal(s.ep(2).id, id);
  assert.deepEqual([s.ep(1).labels, s.ep(3).labels, s.of('show')[0].labels], [['gore'], ['gore'], ['gore']]);
  assert.deepEqual(gone(s), []);
});

test('a series that began with two seasons of a year each keeps its ids when the earlier one goes', async (t) => {
  const s = setup(t), first = 'Lodgers/Lodgers 1984/Lodgers S01E01.avi';
  s.put(first);
  s.put('Lodgers/Lodgers 1985/Lodgers S02E01.avi');
  await twice(s);
  const later = s.of('season').find((i) => i.index === 2), was = [s.of('show')[0].id, later.id, s.of('episode').find((e) => e.parent === later.id).id];
  s.remove(first);
  await twice(s);
  assert.deepEqual([...s.of('show'), ...s.of('season'), ...s.of('episode')].map((i) => i.id), was);
  assert.equal(s.of('show')[0].year, 1985);
});

test('a later copy of an episode without the year or with an article is the same item, with its limits', async (t) => {
  for (const copy of ['New/Lodgers S01E01.avi', 'New/The Lodgers (2008) S01E01.avi']) {
    const s = setup(t), first = 'Lodgers (2008) - S01E01.mkv';
    s.put(first);
    await twice(s);
    const [id] = at(s, first);
    s.edit(id, { labels: ['adult'] });
    s.put(copy);
    await twice(s);
    assert.deepEqual([at(s, first), at(s, copy), s.of('show').length], [[id], [id], 1], copy);
    s.remove(first); // the copy keeps the item under its own name
    await twice(s);
    assert.deepEqual([at(s, copy), s.items.get(id).labels, gone(s)], [[id], ['adult'], []], copy);
    s.put(first);
    await twice(s);
    assert.deepEqual([at(s, first), at(s, copy), gone(s)], [[id], [id], []], copy);
  }
});

test('two shows of one name that the agent has stay two when a third goes', async (t) => {
  const s = setup(t), rel = 'New/Lodgers S01E01.avi';
  s.put(rel);
  for (const y of [1984, 2004]) s.put(`Lodgers (${y})/Lodgers (${y}) S01E01.avi`);
  await twice(s);
  const was = at(s, rel);
  assert.equal(s.of('show').length, 3);
  s.edit(was[0], { labels: ['adult'] });
  s.remove('Lodgers (2004)/Lodgers (2004) S01E01.avi');
  await twice(s);
  assert.deepEqual([at(s, rel), s.items.get(was[0]).labels, s.of('show').length], [was, ['adult'], 2]);
});

test('an episode of another length without a year is of another show', () => {
  const file = (name, ms) => ({ root: '/m', dir: '/m', path: `/m/${name}`, ms, p: { title: name } });
  const years = (ms) => [...episodesIn([file('Lodgers (2008) S01E01.avi', 1500_000), file('Lodgers S01E01.avi', ms)], () => false).values()].map((e) => e.year);
  assert.deepEqual([years(1450_000), years(2700_000)], [[2008, 2008], [2008, null]]);
});

test('a new show that is maybe one that the agent has starts with the limits of that one', async (t) => {
  // its name, and whether it may be the same show. 1: the owner hid the episode, 2: the show
  const long = { probe: async (p) => ({ container: 'avi', duration: /The|Lodgers S01/.test(p) ? 180000 : 90000, size: 0, bitrate: 0, video: null, audio: [], subs: [], chapters: [] }) };
  for (const [name, maybe] of [['The Lodgers (2008)', true], ['Lodgers', true], ['Lodgers (2009)', true], ['Lodgers (2007)', true], ['Lodgers (2012)', false], ['Lodgers US (2008)', false]]) for (const what of ['episode', 'show']) {
    const s = setup(t), first = 'Lodgers (2008) - S01E01.mkv', scan = async () => { for (let i = 0; i < 2; i++) await s.scan(0, s.scanner(long)); };
    s.put(first);
    await scan();
    s.edit(s.of(what)[0].id, { labels: ['adult'] });
    s.put(`${name} S01E01.avi`);
    if (what === 'show') s.put(`${name} S01E02.avi`);
    await scan();
    assert.equal(s.of('show').length, 2, name);
    const [id] = at(s, `${name} S01E01.avi`), more = what === 'show' ? [at(s, `${name} S01E02.avi`)[0]] : [];
    for (const i of [id, ...more]) assert.deepEqual(s.items.get(i).labels, maybe ? ['adult'] : [], `${name} ${what}`);
    s.edit(id, { labels: [] }); // the owner can still open it
    await scan();
    assert.deepEqual(s.items.get(id).labels, []);
  }
});

test('a new show that is maybe one that the agent has takes no more limits than those of the same episode, season and show', async (t) => {
  const long = { probe: async (p) => ({ container: 'avi', duration: /The/.test(p) ? 180000 : 90000, size: 0, bitrate: 0, video: null, audio: [], subs: [], chapters: [] }) };
  for (const [what, want] of [['episode', [true, false, false]], ['season', [true, true, false]], ['show', [true, true, true]], ['later', [true, true, true]], ['together', [false, false, false]]]) {
    const s = setup(t), scan = async () => { for (let i = 0; i < 2; i++) await s.scan(0, s.scanner(long)); };
    const news = ['S01E01', 'S01E02', 'S02E01'].map((c) => `The Lodgers (2008) ${c}.avi`), first = 'Lodgers (2008) - S01E01.mkv';
    const hides = () => { for (let i = s.items.get(at(s, first)[0]); i; i = s.items.get(i.parent)) if (i.kind === (['later', 'together'].includes(what) ? 'show' : what)) return s.edit(i.id, { labels: ['adult'] }); };
    for (const f of [first, 'Lodgers (2008) - S01E03.mkv', 'Lodgers (2008) - S02E01.mkv']) s.put(f);
    if (what !== 'together') await scan();
    if (what !== 'later' && what !== 'together') hides();
    for (const f of news) s.put(f);
    await scan();
    if (what === 'later' || what === 'together') { hides(); await scan(); } // one that came later still follows the first
    const hidden = news.map((f) => { for (let i = s.items.get(at(s, f)[0]); i; i = s.items.get(i.parent)) if (i.labels.length) return true; return false; });
    assert.deepEqual(hidden, want, what);
  }
});

test('a show that is maybe the same makes a rating stricter, and leaves an episode without one unrated', async (t) => {
  const long = { probe: async (p) => ({ container: 'avi', duration: /The/.test(p) ? 180000 : 90000, size: 0, bitrate: 0, video: null, audio: [], subs: [], chapters: [] }) };
  const s = setup(t), scan = async () => { for (let i = 0; i < 2; i++) await s.scan(0, s.scanner(long)); };
  const first = 'Lodgers (2008) - S01E01.mkv', of = (n) => s.items.get(at(s, `The Lodgers (2008) S01E0${n}.avi`)[0]);
  s.put(first);
  await scan();
  s.edit(at(s, first)[0], { rating: 'TV-MA', labels: ['adult'] });
  for (const n of [1, 2]) s.put(`The Lodgers (2008) S01E0${n}.avi`);
  s.put('The Lodgers (2008) S01E02.nfo', '<movie><title>x</title><mpaa>PG</mpaa></movie>');
  const check = (said) => {
    assert.deepEqual([of(1).rating, of(1).labels], ['NR / TV-MA', ['adult']], said); // unrated, and no milder
    assert.deepEqual([of(2).rating, of(2).labels], ['TV-MA', ['adult']], said);
  };
  await scan();
  check('new');
  s.remove(first);
  await scan();
  check('the first one went');
});

test('a new episode does not take the id and limits of a film that goes in the same scan', async (t) => {
  const s = setup(t), of = film('lodgers', 2008);
  s.put('Films/Lodgers (2008).mkv');
  await twice(s);
  assert.deepEqual(at(s, 'Films/Lodgers (2008).mkv'), [of]);
  s.edit(of, { rating: 'G' }); // anybody may see the film
  s.remove('Films/Lodgers (2008).mkv');
  s.put('Lodgers (2008) - S01E01.mkv');
  await twice(s);
  assert.notEqual(at(s, 'Lodgers (2008) - S01E01.mkv')[0], of);
  assert.equal(s.ep(1).rating, 'NR / G');
});

test('an episode that may have been a film that went starts with what hid that film', async (t) => {
  const s = setup(t), of = film('lodgers', 2015), to = 'Shows/Lodgers (2015)/Season 2/Lodgers (2015) - S02E04.mkv';
  s.put('Lodgers (1990).mkv');
  s.put('Lodgers (2015) - S02E04.mkv'); // an extra beside a film of its name
  await twice(s);
  assert.deepEqual(at(s, 'Lodgers (2015) - S02E04.mkv'), [of]);
  s.edit(of, { rating: 'G', labels: ['adult'] });
  s.remove('Lodgers (2015) - S02E04.mkv');
  s.put(to);
  const check = () => {
    const i = s.items.get(at(s, to)[0]);
    assert.deepEqual([i.kind, i.rating, i.labels], ['episode', 'NR / G', ['adult']]); // a G alone would show it to more people
  };
  await twice(s);
  check();
  await twice(s);
  check();
});

test('a rating that is not sure stays one when it is carried on, and goes when the file or the owner gives one', async (t) => {
  const s = setup(t), of = film('lodgers', 2015);
  let f = 'Lodgers (2015) - S02E04.mkv';
  const go = (to) => { s.move(f, to); f = to; };
  const is = async (want, said) => { await twice(s); assert.deepEqual([itemAt(s, f).kind, itemAt(s, f).rating], ['episode', want], said); };
  s.put('Lodgers (1990).mkv');
  s.put(f);
  await twice(s);
  s.edit(of, { rating: 'PG' });
  s.remove(f);
  s.put(f = 'Shows/Lodgers (2015)/Season 2/Lodgers (2015) - S02E04.mkv');
  await is('NR / PG', 'new');
  go('Shows/Reeds/Season 1/Reeds - S01E01.mkv');
  await is('NR / PG', 'another name');
  go('Shows/Weir/Season 1/Weir - S01E01.mkv');
  await is('NR / PG', 'a third name');
  const said = f.replace('.mkv', '.nfo'), rated = (r) => s.put(said, `<episodedetails><title>x</title><mpaa>${r}</mpaa></episodedetails>`);
  rated('R');
  await is('R', 'the file says R');
  rated('G');
  await is('PG', 'the file says less than what hid it');
  s.remove(said);
  await is('NR / PG', 'the file says nothing any more');
  s.edit(at(s, f)[0], { rating: 'PG-13' });
  await is('PG-13', 'the owner says it');
  go('Shows/Barge/Season 1/Barge - S01E01.mkv');
  await is('PG-13', 'and another name keeps that');
  s.edit(at(s, f)[0], { rating: 'NR / R' });
  go('Shows/Lock/Season 1/Lock - S01E01.mkv');
  s.put(f.replace('.mkv', '.nfo'), NFO('episodedetails', '<title>x</title><mpaa>R</mpaa>'));
  await is('NR / R', 'an owner who says unrated means it');
});

for (const said of [['PG', 'R'], ['R', 'PG']]) test(`two matches that are not sure, ${said.join(' and then ')}, leave an episode unrated and at least as strict as both`, async (t) => {
  const s = setup(t), old = [2007, 2009].map((y) => `Lodgers (${y}) - S01E01.mkv`), file = 'Lodgers (2008) - S01E01.mkv';
  const likes = () => JSON.parse(s.db.prepare("SELECT value FROM settings WHERE key = 'like.l'").get().value)[at(s, file)[0]];
  for (const f of old) s.put(f);
  await twice(s);
  const ids = old.map((f) => at(s, f)[0]);
  assert.notEqual(ids[0], ids[1]);
  ids.forEach((id, n) => s.edit(id, { rating: said[n] }));
  await twice(s);
  s.put(file); // each of the two may be its show, and neither surely is
  const check = () => {
    assert.ok(!ids.includes(at(s, file)[0]));
    assert.deepEqual(likes().filter((l) => ids.includes(l.from)).map((l) => [l.from, l.rating, !!l.sure]).sort((a, b) => ids.indexOf(a[0]) - ids.indexOf(b[0])), ids.map((id, n) => [id, said[n], false]));
    assert.equal(itemAt(s, file).rating, 'NR / R');
  };
  await s.scan();
  check();
  await twice(s);
  check();
  for (const f of old) s.remove(f); // and when both went
  await twice(s);
  assert.ok(likes().length > 1 && likes().every((l) => !l.sure));
  assert.equal(itemAt(s, file).rating, 'NR / R');
});

test('a renamed file does not take the id of another episode that is still there by its name as a film', async (t) => {
  const s = setup(t), one = 'Shows/Lodgers (2008)/Season 1/Lodgers (2008) - S01E01.mkv', now = 'Lodgers (2008) - S01E01.mkv', five = 'Lodgers (2008) - S01E05.mkv';
  s.put('Lodgers.2010.BluRay.x264-GRP.mkv');
  await s.scan();
  s.put('Lodgers (2008)/Season 1/Lodgers (2008) S01E05.mp4');
  s.put(five);
  s.put(one);
  s.put(one.replace('.mkv', '.nfo'), NFO('movie', '<title>x</title><mpaa>TV-MA</mpaa>'));
  await twice(s);
  const id = at(s, five);
  s.up = false;
  const sc = s.scanner({ soon: 60_000 });
  s.move(one, now);
  s.move(one.replace('.mkv', '.nfo'), now.replace('.mkv', '.nfo'));
  await sc.scan('l');
  await sc.stop();
  s.up = true;
  await twice(s);
  assert.deepEqual(at(s, five), id);
});

for (const renamed of [false, true]) test(`a copy under another year has what the owner set on an episode that ${renamed ? 'was renamed while the ship does not have it' : 'the ship does not have at the moment'}`, async (t) => {
  const s = setup(t), a = 'Lodgers (2015)/Season 1/Lodgers (2015) - S01E05.mkv', b = 'Lodgers (2014)/Season 1/Lodgers (2014) - S01E05.mkv';
  s.put('Harbor Lights (2001)/Harbor Lights (2001).mkv');
  s.put(a);
  await twice(s);
  const id = at(s, a)[0];
  s.edit(id, { rating: 'R', labels: ['adult'] });
  await twice(s);
  s.move(a, 'x.txt');
  await twice(s);
  assert.ok(!s.items.has(id));
  s.move('x.txt', a); // it comes back while the ship is away
  const away = async () => { s.up = false; const sc = s.scanner({ soon: 60_000 }); await sc.scan('l'); await sc.stop(); s.up = true; };
  await away();
  const c = renamed ? a.replace('.mkv', ' 1080p.mkv') : a;
  if (renamed) s.move(a, c), await away();
  s.put(b);
  await away();
  await twice(s);
  assert.notEqual(at(s, b)[0], id);
  assert.deepEqual([at(s, c), itemAt(s, c).rating, itemAt(s, c).labels], [[id], 'R', ['adult']]);
  assert.deepEqual([itemAt(s, b).rating, itemAt(s, b).labels], ['NR / R', ['adult']]);
});

for (const how of ['away', 'away until after the undo', 'refusing']) test(`an episode that came back opens when the owner takes back the edit, also with a copy under another year (ship ${how})`, async (t) => {
  const s = setup(t), a = 'Lodgers (2015)/Season 1/Lodgers (2015) - S01E05.mkv', b = 'Lodgers (2014)/Season 1/Lodgers (2014) - S01E05.mkv';
  s.put('Harbor Lights (2001)/Harbor Lights (2001).mkv');
  s.put(a);
  await twice(s);
  const id = at(s, a)[0];
  s.edit(id, { rating: 'R', labels: ['adult'] });
  await twice(s);
  s.move(a, 'x.txt');
  await twice(s);
  s.move('x.txt', a);
  const bad = async () => {
    s[how === 'refusing' ? 'nack' : 'up'] = how === 'refusing';
    const sc = s.scanner({ soon: 60_000 });
    await sc.scan('l');
    await sc.stop();
    Object.assign(s, { nack: false, up: true });
  };
  await bad();
  s.put(b);
  await bad();
  if (how === 'away until after the undo') s.edit(id, null), await bad();
  else {
    await twice(s);
    assert.deepEqual([itemAt(s, a).rating, itemAt(s, a).labels], ['R', ['adult']]);
    assert.deepEqual([itemAt(s, b).rating, itemAt(s, b).labels], ['NR / R', ['adult']]);
    s.edit(id, null);
  }
  await twice(s);
  assert.deepEqual([at(s, a), itemAt(s, a).rating, itemAt(s, a).labels], [[id], null, []]);
});

test('a new episode starts with what hides the film of its name that is still there', async (t) => {
  const s = setup(t), of = film('lodgers', 2008);
  s.put('Films/Lodgers (2008).mkv');
  await twice(s);
  s.edit(of, { labels: ['adult'] });
  s.put('Lodgers (2008) - S01E01.mkv');
  await twice(s);
  assert.deepEqual(at(s, 'Films/Lodgers (2008).mkv'), [of]);
  assert.deepEqual(s.items.get(at(s, 'Lodgers (2008) - S01E01.mkv')[0]).labels, ['adult']);
});

test('a hide on a film that became an episode is undone for a new file of it too', async (t) => {
  for (const which of [0, 1]) {
    const s = setup(t), W = film('lodgers', 2015), both = ['Lodgers (2015) - S01E02.mkv', 'Lodgers (2015)/Lodgers (2015) S01E02 720p.mkv'];
    s.put('Lodgers (2001).mkv');
    s.put(both[0]);
    await twice(s); // a film, until the second file says that there is a series
    assert.deepEqual([at(s, both[0]), s.items.get(W).kind], [[W], 'movie']);
    s.put(both[1]);
    await twice(s);
    assert.deepEqual(both.map((f) => itemAt(s, f).kind), ['episode', 'episode']);
    assert.notEqual(at(s, both[1])[0], W);
    const id = at(s, both[which])[0], labels = () => both.map((f) => itemAt(s, f).labels);
    s.edit(id, { labels: ['adult'] });
    await twice(s);
    assert.deepEqual(labels(), [['adult'], ['adult']]);
    s.edit(id, null);
    await twice(s);
    await twice(s);
    assert.deepEqual(labels(), [[], []], both[which]);
  }
});

// main: one of two items of an episode, as an older gateway sent them. The other one is hidden by the owner.
const other = async (t) => {
  const s = setup(t), main = 'Lodgers (2008) - S01E01.mkv', second = 'Lodgers (2008)/Season 1/Lodgers - S01E01.mkv';
  s.had(main, film('lodgers', 2008));
  s.had(second, film('lodgers s01e01'));
  s.put('Harbor Lights (2001).mkv');
  await twice(s);
  return { s, main, second, hide: () => s.edit(at(s, second)[0], { labels: ['adult'] }) };
};

test('a new file of an episode starts with what hides its other item, also when that goes in the same scan', async (t) => {
  const { s, main, second, hide } = await other(t);
  s.remove(main);
  await twice(s);
  hide();
  s.remove(second);
  s.put(main);
  await twice(s);
  assert.deepEqual(s.items.get(at(s, main)[0]).labels, ['adult']);
});

test('a new file of an episode starts with what hid its other item that went before', async (t) => {
  const { s, main, second, hide } = await other(t);
  s.remove(main);
  await twice(s);
  hide();
  await twice(s);
  s.remove(second);
  await twice(s);
  s.put(main);
  await twice(s);
  assert.deepEqual(s.items.get(at(s, main)[0]).labels, ['adult']);
});

test('two items of one episode are both hidden when the owner hides either, and both open when that is undone', async (t) => {
  const HIDE = [{ labels: ['adult'] }, { labels: [] }], TAG = [{ tags: ['adult'] }, { tags: [] }], UNDO = [{ labels: ['adult'] }, null];
  for (const n of [0, 1]) for (const [hide, lift] of [HIDE, TAG, UNDO]) {
    const { s, main, second } = await other(t);
    const ids = [at(s, main)[0], at(s, second)[0]], labels = () => ids.map((i) => s.items.get(i).labels), [a, b] = n ? [ids[1], ids[0]] : ids;
    assert.notEqual(...ids);
    s.edit(a, hide);
    for (let i = 0; i < 3; i++) { await s.scan(); assert.deepEqual(labels(), [['adult'], ['adult']]); }
    assert.deepEqual([at(s, main)[0], at(s, second)[0]], ids); // each keeps its id, and so its history
    s.edit(a, lift);
    await s.scan();
    assert.deepEqual(labels(), [[], []]);
    s.edit(a, hide);
    s.edit(b, hide);
    await twice(s);
    s.edit(a, lift);
    await twice(s);
    assert.deepEqual(s.items.get(b).labels, ['adult']);
    assert.deepEqual(s.items.get(a).labels, lift?.labels ? [] : ['adult']); // the owner's own labels win. Without those it has what hides the other
    s.edit(b, lift);
    await twice(s);
    assert.deepEqual(labels(), [[], []]);
  }
});

test('a tag on an episode hides a new file of it, and taking the tag off opens both', async (t) => {
  const { s, main, second } = await other(t);
  s.remove(main);
  await twice(s);
  const id = at(s, second)[0];
  s.edit(id, { tags: ['adult'] });
  s.put(main);
  await twice(s);
  const now = () => [main, second].map((f) => s.items.get(at(s, f)[0]).labels);
  assert.deepEqual(now(), [['adult'], ['adult']]);
  assert.deepEqual(sharedLabels(s.db, at(s, main)[0]), [{ label: 'adult', from: id }]);
  assert.deepEqual(sharedLabels(s.db, id), []);
  s.edit(id, null);
  await twice(s);
  assert.deepEqual(now(), [[], []]);
  assert.deepEqual(sharedLabels(s.db, at(s, main)[0]), []);
});

test('a hidden file stays hidden under another name when its old name has another file by then', async (t) => {
  const s = setup(t), first = 'Amber Harbor (2001).mkv', to = 'Silver Lane (2010).mkv';
  s.put(first);
  s.put('Harbor Lights (1999).mkv');
  await twice(s);
  s.edit(at(s, first)[0], { rating: 'R', labels: ['adult'] });
  s.move(first, to);
  s.put(first);
  await twice(s);
  assert.deepEqual([to].map((f) => s.items.get(at(s, f)[0])).map((i) => [i.kind, i.rating, i.labels]), [['movie', 'R', ['adult']]]); // the same file, so with its rating
});

test('a hidden file that joins an item which nobody has seen yet stays hidden', async (t) => {
  for (const up of [true, false]) {
    const s = setup(t), was = 'Amber Harbor (2008) - S01E02.mkv', first = 'Hollow Crown (2008) - S01E01.mkv', to = 'Hollow Crown (2008)/Hollow Crown - S01E01.mkv';
    s.put(was);
    await twice(s);
    s.edit(at(s, was)[0], { labels: ['adult'] });
    s.put(first);
    s.nack = true;
    await s.scan(1);
    assert.ok(at(s, first)[0] && !s.items.has(at(s, first)[0])); // made, and never sent
    s.move(was, to);
    s.up = up;
    s.nack = !up;
    await s.scanner().scan('l'); // with the ship away it fails
    s.up = true;
    s.nack = false;
    await twice(s);
    assert.deepEqual(at(s, to), at(s, first));
    assert.deepEqual(s.items.get(at(s, to)[0]).labels, ['adult']);
  }
});

test('a hidden file that was a version of an open title for a while is hidden again when it leaves that', async (t) => {
  const s = setup(t), one = 'Amber Harbor (2008) - S01E01.mkv', open = 'Silver Lane (2010).mkv', by = 'Silver Lane (2010)/Silver Lane (2010) - 1080p.mkv', to = 'Paper Moon Club (2001).mkv';
  s.put(one);
  s.put(open);
  await twice(s);
  s.edit(at(s, one)[0], { labels: ['adult'] });
  s.move(one, by);
  await twice(s);
  assert.deepEqual([at(s, by), s.items.get(at(s, open)[0]).labels], [at(s, open), []]); // that title is there already
  s.move(by, to);
  await twice(s);
  assert.deepEqual(s.items.get(at(s, to)[0]).labels, ['adult']);
});

test('a file that the owner opened after it got another name stays open under the next name', async (t) => {
  const s = setup(t), names = ['Amber Harbor (2008).mkv', 'Silver Lane (2010).mkv', 'Paper Moon Club (2001).mkv'];
  s.put(names[0]);
  s.put('Harbor Lights (1999).mkv');
  await twice(s);
  s.edit(at(s, names[0])[0], { labels: ['adult'] });
  s.move(names[0], names[1]);
  await twice(s);
  assert.deepEqual(s.items.get(at(s, names[1])[0]).labels, ['adult']);
  s.edit(at(s, names[1])[0], { labels: [] });
  s.move(names[1], names[2]);
  await twice(s);
  assert.deepEqual(s.items.get(at(s, names[2])[0]).labels, []);
});

test('no file of an episode stays with the film that an older gateway put it with', async (t) => {
  const s = setup(t), film = 'Films/Amber Harbor (2008)/Amber Harbor (2008) - 1080p.mkv', a = 'Amber Harbor (2008) - S01E03-E04.mkv', b = 'Amber Harbor (2008)/Amber Harbor (2008) - S01E03-E04 - Pilot.mkv', c = 'Amber Harbor (2008)/Season 1/Amber Harbor - S01E03-E04.mkv';
  const id = (k) => createHash('sha256').update(`l\0${k}`).digest('hex').slice(0, 16), one = id('m|amber harbor|2008');
  for (const f of [film, a, b]) s.had(f, one);
  s.had(c, id('m|amber harbor s01e03 e04|'));
  await twice(s);
  assert.deepEqual(at(s, film), [one]);
  for (const f of [a, b, c]) assert.ok(at(s, f).every((i) => i !== one), f);
});

test('a hidden file that joins an episode which still waits for its show stays hidden', async (t) => {
  const s = setup(t), was = 'Amber Harbor (2008) - S01E02.mkv', first = 'Hollow Crown (2008) - S01E01.mkv', to = 'Hollow Crown (2008)/Hollow Crown - S01E01.mkv';
  s.put(was);
  await twice(s);
  s.edit(at(s, was)[0], { labels: ['adult'] });
  s.put(first);
  const lost = s.scanner({ push: async (a) => { a.set.forEach((i) => (s.raw.set(i.id, i), s.edit(i.id))); throw new Error('no answer'); } });
  await s.scan(1, lost);
  await lost.stop();
  const i = s.items.get(at(s, first)[0]);
  assert.ok(i.parent && !s.items.has(i.parent)); // the ship has it, and shows it to nobody
  s.move(was, to);
  await twice(s);
  assert.deepEqual(at(s, to), at(s, first));
  assert.deepEqual(s.items.get(at(s, to)[0]).labels, ['adult']);
});

test('a hidden file that joins an episode of a show that nobody sees for now stays hidden', async (t) => {
  const s = setup(t), was = 'Amber Harbor (2008) - S01E02.mkv', first = 'Hollow Crown (2008) - S01E01.mkv', to = 'Hollow Crown (2008)/Hollow Crown - S01E01.mkv';
  s.put(was);
  s.put(first);
  await twice(s);
  s.edit(at(s, was)[0], { labels: ['adult'] });
  // its season is there, but the show was sent below a parent that is not, as settle does while the limits change
  const show = s.of('show').find((i) => i.title === 'Hollow Crown').id;
  s.raw.set(show, { ...s.raw.get(show), parent: '0'.repeat(16) });
  s.edit(show);
  s.db.prepare("UPDATE pushed SET hash = '' WHERE iid = ?").run(show);
  s.move(was, to);
  await twice(s);
  assert.deepEqual(at(s, to), at(s, first));
  assert.equal(s.items.get(show).parent, null);
  assert.deepEqual(s.items.get(at(s, to)[0]).labels, ['adult']);
});

test('a start reads the disk only when the owner changed a limit meanwhile, and what two items share needs no disk', async (t) => {
  for (const disk of ['there', 'away']) for (const how of ['start', 'scan']) {
    const { s, main, second } = await other(t), [a, b] = [main, second].map((f) => at(s, f)[0]);
    let reads = 0;
    const fs = { ...fsp, readdir: (...x) => (reads++, disk === 'away' ? Promise.reject(new Error('EIO')) : fsp.readdir(...x)) };
    const idle = s.scanner({ fs });
    idle.recheck();
    await new Promise((r) => setTimeout(r, 100));
    await idle.stop();
    assert.equal(reads, 0); // nothing changed
    for (const labels of [['adult'], []]) {
      s.edit(b, { labels });
      const sc = s.scanner({ fs });
      if (how === 'start') sc.recheck(); else await sc.scan('l'); // the ship is there
      await until(() => String(s.items.get(a).labels) === String(labels));
      assert.deepEqual(sharedLabels(s.db, a), labels.map((label) => ({ label, from: b })));
      await sc.stop();
    }
  }
});

test('two items share limits also while the folder of one cannot be read', async (t) => {
  const { s, main, second } = await other(t), [a, b] = [main, second].map((f) => at(s, f)[0]), now = () => s.items.get(b).labels;
  s.put(second.replace('.mkv', '.nfo'), NFO('episodedetails', '<title>x</title><tag>gore</tag>'));
  await twice(s);
  s.lock('Lodgers (2008)', 0);
  try {
    for (const [labels, all] of [[['adult'], ['gore', 'adult']], [[], ['gore']]]) {
      await s.scan(1);
      s.edit(a, { labels });
      for (let i = 0; i < 2; i++) await s.scan(1);
      assert.deepEqual(now(), all); // with what its own NFO says, which cannot be read now
    }
    const sc = s.scanner(); // and at once in a gateway that runs
    await s.scan(1, sc);
    s.edit(a, { labels: ['adult'] });
    sc.recheck();
    await until(() => now().includes('adult'));
    await sc.stop();
    // the first scan after an update knows nothing of the one that it cannot read
    s.db.exec("DELETE FROM settings WHERE key = 'pairs.l'");
    for (let i = 0; i < 2; i++) await s.scan(1);
    assert.deepEqual(now(), ['gore', 'adult']);
  } finally {
    s.lock('Lodgers (2008)', 0o755);
  }
});

test('shared limits are sent again after an answer that was lost', async (t) => {
  const { s, main, second } = await other(t), [a, b] = [main, second].map((f) => at(s, f)[0]);
  const away = { fs: { ...fsp, readdir: async () => { throw new Error('EIO'); } } };
  const lost = s.scanner({ ...away, push: async (x) => { x.set.forEach((i) => (s.raw.set(i.id, i), s.edit(i.id))); throw new Error('no answer'); } });
  s.edit(b, { labels: ['adult'] });
  await lost.scan('l');
  assert.deepEqual(s.items.get(a).labels, ['adult']);
  s.edit(b, { labels: [] });
  await s.scanner(away).scan('l');
  assert.deepEqual(s.items.get(a).labels, []);
});

// No timed scan and no news of the agent: what failed is sent again all the same.
for (const kind of ['movie', 'show']) test(`a send that failed is tried again by itself, each time later, in a library of the kind ${kind}`, async (t) => {
  const s = setup(t), waits = [], real = setTimeout;
  s.db.prepare('UPDATE libraries SET kind = ?').run(kind);
  s.put('Reeds/Season 1/Reeds S01E01.avi');
  if (kind === 'movie') s.put('Harbor Lights (2001).avi');
  const sc = s.scanner({ soon: 2000, limit: 1 << 20 }); // so that no other timer has such a wait
  t.after(() => sc.stop());
  t.mock.method(globalThis, 'setTimeout', (f, ms, ...a) => (ms >= 2000 && ms <= 300_000 && waits.push(ms), real(f, ms >= 2000 && ms <= 300_000 ? 0 : ms, ...a)));
  s.nack = true;
  await s.scan(1, sc);
  await until(() => waits.length > 9);
  assert.deepEqual(waits.slice(0, 10), [2000, 4000, 8000, 16_000, 32_000, 64_000, 128_000, 256_000, 300_000, 300_000]);
  s.nack = false;
  await until(() => s.of('episode').length === 1);
  await pause(30);
  const n = waits.length;
  await pause(30);
  assert.equal(waits.length, n, 'no more once all is sent');
  s.nack = true;
  s.put('Reeds/Season 1/Reeds S01E02.avi');
  waits.length = 0;
  await s.scan(1, sc);
  assert.equal(waits[0], 2000, 'the next one starts with a short wait');
});

test('a hide that could not be sent is tried again by itself, also when the disk is away, and never after a stop', async (t) => {
  const { s, main, second } = await other(t), [a, b] = [main, second].map((f) => at(s, f)[0]);
  const sc = s.scanner({ fs: { ...fsp, readdir: async () => { throw new Error('EIO'); } } });
  t.after(() => sc.stop());
  await sc.scan('l');
  s.edit(b, { labels: ['adult'] });
  s.nack = true;
  sc.recheck();
  await pause(60);
  assert.deepEqual(s.items.get(a).labels, []);
  s.nack = false;
  await until(() => s.items.get(a).labels.includes('adult'));
  s.nack = true;
  s.edit(b, { labels: [] });
  sc.recheck();
  await pause(30);
  await sc.stop();
  s.nack = false;
  s.pushes.length = 0;
  await pause(300);
  assert.deepEqual(s.pushes, []);
});

test('news of the agent ends a long wait after a send that failed', async (t) => {
  const { s, sc } = await living(t), waits = [], real = setTimeout;
  await s.scan(0, sc);
  for (const e of s.of('episode')) s.edit(e.id, { labels: ['gore'] });
  // the second wait would never end by itself
  t.mock.method(globalThis, 'setTimeout', (f, ms, ...a) => (ms === 40 ? (waits.push(ms), real(() => {}, 0)) : real(f, ms, ...a)));
  s.nack = true;
  sc.recheck();
  await until(() => waits.length);
  s.nack = false;
  sc.recheck();
  await until(() => s.of('show')[0].labels.includes('gore'));
});

for (const away of [false, true]) test(`a shared limit that failed alone is sent again without news of it${away ? ', also after the ship was away' : ''}`, async (t) => {
  const { s, main, second } = await other(t), [a, b] = [main, second].map((f) => at(s, f)[0]);
  let lose = false;
  const sc = s.scanner({ push: async (x) => {
    if (lose && x.set.some((i) => i.id === b)) { lose = false; s.up = !away; throw new Error('nack'); }
    x.set.forEach((i) => (s.raw.set(i.id, i), s.edit(i.id, i.id === a ? { labels: ['adult'] } : null)));
  } });
  t.after(() => sc.stop());
  s.lock('Lodgers (2008)', 0); // so that only the shared part sends the second item
  try {
    await s.scan(1, sc);
    s.edit(a, { labels: ['adult'] });
    lose = true;
    sc.recheck();
    await until(() => !lose);
    assert.deepEqual(s.items.get(b).labels, []);
    if (away) await pause(150); // some tries meanwhile
    s.up = true;
    await until(() => s.items.get(b).labels.includes('adult'));
  } finally {
    s.lock('Lodgers (2008)', 0o755);
  }
});

test('a gateway that ended while a show waited for the ship goes on with it at the next start', async (t) => {
  const s = setup(t);
  s.put('Lodgers/Lodgers S01E01.avi');
  await twice(s);
  s.put('Lodgers/tvshow.nfo', NFO('tvshow', '<title>The Lodgers</title>'));
  s.put('Lodgers/Lodgers S01E01.nfo', NFO('episodedetails', '<title>The Attic</title>'));
  let n = 0;
  const sc = s.scanner({ push: async (a) => { n++; a.set.forEach((i) => s.raw.set(i.id, i)); } }); // the ship has it, and does not tell yet
  const run = sc.scan('l');
  await until(() => n);
  await pause(60);
  await sc.stop();
  await run;
  for (const i of s.raw.keys()) s.edit(i); // now it tells, and the limits are those that the scan went by
  assert.deepEqual([s.ep(1).title, s.of('show')[0].title], ['The Attic', 'Lodgers']);
  const next = s.scanner();
  t.after(() => next.stop());
  next.recheck();
  await until(() => s.of('show')[0].title === 'The Lodgers');
});

test('a film that an older gateway sent under an older form of its name keeps its id', async (t) => {
  const s = setup(t), old = film('か さ', 2001); // voicing marks did not count then
  s.had('がさ (2001).mkv', old);
  s.edit(old, { rating: 'R' });
  await twice(s);
  assert.deepEqual(s.of('movie').map((i) => [i.id, i.rating]), [[old, 'R']]);
});

for (const kind of ['movie', 'show']) for (const blind of [false, true]) test(`a file that leaves an item keeps what hid it there, also when another file stays (${kind}, ${blind ? 'edits not known' : 'edits known'})`, async (t) => {
  const s = setup(t), dir = 'Lodgers/Season 1/Lodgers';
  s.db.prepare('UPDATE libraries SET kind = ?').run(kind);
  s.put(`${dir} S01E01.mkv`);
  s.put(`${dir} S01E01 b.mkv`);
  s.put(`${dir} S01E01 b.nfo`, NFO('episodedetails', '<title>x</title><mpaa>R</mpaa><tag>gore</tag>'));
  await twice(s);
  assert.deepEqual(s.of('episode').map((e) => [e.rating, e.labels]), [['R', ['gore']]]);
  s.move(`${dir} S01E01 b.mkv`, `${dir} S01E02.mkv`); // without its NFO
  s.blind = blind;
  await s.scan();
  s.blind = false;
  await twice(s);
  await s.scan();
  assert.deepEqual([s.ep(2).rating, s.ep(2).labels], ['R', ['gore']]);
  s.edit(s.ep(2).id, { rating: null, labels: [] }); // the owner can open it
  await twice(s);
  assert.deepEqual([s.ep(2).rating, s.ep(2).labels], [null, []]);
});

test('what was sent is written down only when the ship took all of it, else a start scans', async (t) => {
  const row = (s) => s.db.prepare("SELECT value FROM settings WHERE key = 'sent.l'").get()?.value;
  // starts a gateway, and says whether it read the disk
  const start = async (s) => {
    let reads = 0;
    const next = s.scanner({ fs: { ...fsp, readdir: (...x) => (reads++, fsp.readdir(...x)) } });
    next.recheck();
    await new Promise((r) => setTimeout(r, 60));
    await next.scan('none'); // after what it began
    await next.stop();
    return reads > 0;
  };
  for (const how of ['refused', 'in part', 'stopped', 'away', 'missing', 'broken']) {
    const { s, main } = await other(t), seen = [];
    for (let n = 1; n <= 450; n++) s.put(`Big/Films ${n} (1999)/Film ${n} Harbor (1999).mkv`);
    await twice(s);
    assert.ok(row(s) && !(await start(s)), how);
    for (let n = 1; n <= 450; n++) s.put(`Big/Films ${n} (1999)/Film ${n} Harbor (1999).nfo`, NFO('movie', '<title>x</title><tag>gore</tag>'));
    s.put(main.replace('.mkv', '.nfo'), NFO('episodedetails', '<title>x</title><tag>gore</tag>'));
    let n = 0;
    const take = (a) => a.set.forEach((i) => (s.raw.set(i.id, i), s.edit(i.id)));
    const sc = s.scanner({ soon: 60_000, push: async (a) => {
      seen.push(row(s));
      if (how === 'refused' || (how === 'in part' && ++n > 1)) throw new Error('nack');
      take(a);
      if (how === 'stopped') await new Promise(() => {}); // the ship has it, and the gateway ends here
    } });
    if (how === 'away') s.up = false;
    const run = sc.scan('l');
    if (how === 'stopped') await until(() => seen.length); else await run;
    s.up = true;
    assert.ok(seen.every((x) => x === undefined), how); // never while it sends
    if (how === 'missing') s.db.exec("DELETE FROM settings WHERE key = 'sent.l'");
    else if (how === 'broken') s.db.exec("UPDATE settings SET value = '[[' WHERE key = 'sent.l'");
    else assert.equal(row(s), undefined, how);
    if (how !== 'stopped') await sc.stop();
    assert.ok(await start(s), how);
    assert.ok(row(s) && s.items.get(at(s, main)[0]).labels.includes('gore'), how);
    assert.ok(s.of('movie').every((i) => i.labels.includes('gore') || i.title === 'Harbor Lights'), how);
  }
});

test('what an NFO says of one of two items holds for both for as long as it says so', async (t) => {
  const { s, main, second } = await other(t), nfo = second.replace('.mkv', '.nfo'), now = () => [main, second].map((f) => s.items.get(at(s, f)[0])).map((i) => [i.rating, i.labels]);
  s.put(nfo, '<movie><title>x</title><mpaa>R</mpaa><tag>gore</tag></movie>');
  await twice(s);
  assert.deepEqual(now(), [['NR / R', ['gore']], ['R', ['gore']]]); // one without a rating stays unrated
  s.remove(nfo);
  await twice(s);
  assert.deepEqual(now(), [[null, []], [null, []]]);
});

test('a hidden item of an episode goes, and the other one stays hidden until the owner opens it', async (t) => {
  for (const soon of [true, false, 'during the scan']) {
    const { s, main, second } = await other(t), id = at(s, main)[0], hide = (i = at(s, second)[0]) => s.edit(i, { tags: ['adult'] });
    if (soon !== 'during the scan') hide();
    if (!soon) await twice(s); // else it goes before a scan saw it hidden
    s.remove(second);
    if (soon === 'during the scan') await s.scan(0, s.scanner({ fs: { ...fsp, readdir: (...x) => (at(s, second)[0] && hide(), fsp.readdir(...x)) } }));
    for (let i = 0; i < 3; i++) { await s.scan(); assert.deepEqual(s.items.get(id).labels, ['adult'], `${soon} ${i}`); }
    s.edit(id, { labels: [] });
    await twice(s);
    assert.deepEqual(s.items.get(id).labels, []);
  }
});

test('nothing opens while the edits of the owner cannot be read', async (t) => {
  const { s, main, second } = await other(t), both = [main, second].map((f) => at(s, f)[0]);
  s.edit(both[1], { tags: ['adult'] });
  await twice(s);
  s.blind = true;
  s.edit(both[1], { tags: [] });
  await twice(s);
  assert.deepEqual(s.items.get(both[0]).labels, ['adult']);
  s.blind = false;
  await twice(s);
  assert.deepEqual(both.map((i) => s.items.get(i).labels), [[], []]);
});

test('an extra with the name of a hidden episode is hidden too, and one of another show or number is not', async (t) => {
  const s = setup(t), first = 'Lodgers (2015) - S01E02.mkv';
  s.put(first);
  await twice(s);
  s.edit(at(s, first)[0], { labels: ['adult'] });
  s.put('Bits/Lodgers (2014).mkv');
  s.put('Bits/Lodgers - S01E02.mkv'); // beside a film of its name
  s.put('Lodgers (1990)/Lodgers (1990) - S01E02.mkv');
  await twice(s);
  const of = (rel) => s.items.get(at(s, rel)[0]);
  assert.equal(of('Bits/Lodgers - S01E02.mkv').kind, 'movie');
  assert.deepEqual(of('Bits/Lodgers - S01E02.mkv').labels, ['adult']);
  assert.deepEqual(of('Lodgers (1990)/Lodgers (1990) - S01E02.mkv').labels, []);
  assert.deepEqual(of('Bits/Lodgers (2014).mkv').labels, []);
});

test('in a library of shows, another file of what was hidden is hidden under another spelling of the show', async (t) => {
  const kids = (s, i) => !i.labels.length && (!i.parent || kids(s, s.items.get(i.parent)));
  for (const [name, other, hides = true] of [['The Reeds', 'Reeds'], ["Reed's", 'Reeds'], ['Reeds (1984)', 'Reeds'], ['Reeds (1985)', 'Reeds (1984)'], ['The Reeds', 'Reeds S01 (1978)'], ['The Reeds Boxset', 'Reeds'], ['Reeds (2004)', 'Reeds (1978)', false], ['Barges', 'Reeds', false]]) {
    for (const level of [0, 1, 2]) for (const gone of [false, true]) {
      const s = setup(t);
      s.db.exec("UPDATE libraries SET kind = 'show'");
      s.put(`${other}/Season 1/${other} S01E01.avi`);
      s.put(`${other}/Season 1/${other} S01E02.avi`);
      s.put(`${other}/Season 2/${other} S02E01.avi`);
      const probe = async (path) => ({ container: 'avi', duration: path.includes(`/${other}/`) ? 90000 : 30000, size: 0, bitrate: 0, video: { index: 0, codec: 'h264', width: 640, height: 480 }, audio: [], subs: [], chapters: [] });
      const scan = () => s.scan(0, s.scanner({ probe })); // of another length, so a show of its own
      await scan();
      let i = s.of('episode').find((e) => e.index === 1 && s.items.get(e.parent).index === 1);
      for (let n = 0; n < level; n++) i = s.items.get(i.parent);
      s.edit(i.id, { labels: ['adults'] });
      const old = new Set(s.items.keys());
      if (gone) s.remove(`${other}/Season 1/${other} S01E01.avi`);
      const says = name.replace(' Boxset', '');
      s.put(`${name}/Season 1/${says} S01E01.avi`);
      s.put(`${name}/Season 1/${says} S01E02.avi`);
      s.put(`${name}/Season 2/${says} S02E01.avi`);
      await scan();
      const seen = s.of('episode').filter((e) => !old.has(e.id) && kids(s, e)).map((e) => `${s.items.get(e.parent).index}/${e.index}`).sort();
      const all = ['1/1', '1/2', '2/1'];
      assert.deepEqual(seen, hides ? all.slice(level ? level + 1 : 1) : all, `${other} > ${name}, level ${level}, ${gone}`);
      // the owner opens it at one place
      if (level === 2 && hides) {
        s.edit(s.of('show').find((x) => !old.has(x.id)).id, { labels: [] });
        await scan();
        assert.equal(s.of('episode').filter((e) => !old.has(e.id) && kids(s, e)).length, 3);
      }
    }
  }
});

test('a second copy that comes back is hidden when the episode was hidden meanwhile', async (t) => {
  const s = setup(t), main = 'Lodgers (2008) - S01E01.mkv', second = 'Lodgers (2008)/Season 1/Lodgers - S01E01.mkv';
  s.had(main, film('lodgers', 2008));
  s.had(second, film('lodgers s01e01'));
  await twice(s);
  const [id] = at(s, second);
  assert.notEqual(id, at(s, main)[0]); // each has its own limits
  s.remove(second);
  await twice(s);
  s.edit(at(s, main)[0], { labels: ['adult'] });
  s.put(second);
  await twice(s);
  assert.deepEqual(s.items.get(at(s, second)[0]).labels, ['adult']);
});

test('a second copy of an episode keeps its id and the edits of it when it moves', async (t) => {
  const s = setup(t), main = 'Lodgers (2008) - S01E01.mkv', second = 'Lodgers (2008)/Season 1/Lodgers - S01E01.mkv', moved = 'New/Lodgers - S01E01.mkv';
  s.had(main, film('lodgers', 2008));
  s.had(second, film('lodgers s01e01'));
  await twice(s);
  const [id] = at(s, second);
  s.edit(at(s, main)[0], { labels: ['gore'] });
  await twice(s);
  assert.deepEqual(s.items.get(id).labels, ['gore']); // what hides one hides the other
  s.edit(id, { labels: ['adult'] });
  s.remove(second);
  s.put(moved);
  await twice(s);
  assert.deepEqual(at(s, moved), [id]);
  assert.deepEqual(s.items.get(id).labels, ['adult']);
});

// ---------- a title that keeps its file never changes its id because another one went ----------
const lodger = (n, more = '') => `Lodgers (2008) - S01E0${n}${more}.mkv`;
test('no episode takes the id, history and edits of another one that went or was renamed', async (t) => {
  for (const how of ['gone', 'renamed']) for (const keys of ['known', 'forgotten']) {
    const s = setup(t), id = film('lodgers', 2008), said = `${how} ${keys}`;
    for (const n of [1, 2, 3]) s.had(lodger(n), id); // all three were copies of it
    s.edit(id, { rating: 'R', labels: ['gore'] });
    await twice(s);
    assert.deepEqual(at(s, lodger(1)), [id]);
    const was = [2, 3].map((n) => at(s, lodger(n)));
    if (keys === 'forgotten') s.db.exec('UPDATE pushed SET key = NULL');
    if (how === 'renamed') s.move(lodger(1), lodger(7));
    else s.remove(lodger(1));
    await twice(s);
    assert.deepEqual([2, 3].map((n) => at(s, lodger(n))), was, said);
    assert.ok(!gone(s).includes(was[0][0]) && !gone(s).includes(was[1][0]), said);
    // what hid them as copies of that film still does
    for (const i of s.of('episode')) assert.deepEqual([i.rating, i.labels], ['R', ['gore']], `${said} ${i.index}`);
  }
});

test('an episode that is renamed while the one with the id of their film goes keeps its own id', async (t) => {
  const s = setup(t);
  s.sent(film('lodgers', 2008));
  for (const n of [1, 2]) s.put(lodger(n));
  await twice(s);
  const was = at(s, lodger(2));
  s.remove(lodger(1));
  s.remove(lodger(2));
  s.put(lodger(2, ' - The Cellar'));
  await twice(s);
  assert.deepEqual(at(s, lodger(2, ' - The Cellar')), was);
});

test('a file with two episodes keeps the label that hides it when another file with the id of their film goes', async (t) => {
  for (const copy of [false, true]) {
    const s = setup(t), id = film('hollow crown', 2008), crown = (e, dir = '') => `${dir}Hollow Crown (2008) - ${e}.mkv`;
    s.sent(id);
    s.put(crown('S01E05-E06'));
    await twice(s);
    assert.deepEqual(at(s, crown('S01E05-E06')), [id]);
    s.put(crown('S01E02-E03'));
    if (copy) s.put(crown('S01E02-E03', 'Hollow Crown (2008)/'));
    await twice(s);
    const was = at(s, crown('S01E02-E03'));
    assert.ok(was.length && !was.includes(id));
    for (const i of was) s.edit(i, { rating: 'PG', labels: ['adult'] });
    s.remove(crown('S01E05-E06'));
    await twice(s);
    assert.deepEqual(at(s, crown('S01E02-E03')), was);
    for (const e of s.of('episode')) assert.deepEqual([e.rating, e.labels], ['PG', ['adult']]);
    assert.equal(sees(s, { block: ['adult'] }).size, 0);
  }
});

test('the limits of a film that went hold for what was a copy of it, and the owner can lift them until then', async (t) => {
  const s = setup(t), id = film('lodgers', 2008), said = (n) => [s.ep(n).rating, s.ep(n).labels];
  s.sent(id);
  s.edit(id, { labels: ['gore'] });
  for (const n of [1, 2, 3]) s.put(lodger(n));
  await twice(s);
  s.edit(id, { labels: ['a'] });
  await twice(s);
  assert.deepEqual(said(2), [null, ['a', 'gore']]); // the other label is about the first one only
  s.remove(lodger(1));
  await twice(s);
  assert.deepEqual(said(2), [null, ['a', 'gore']]);
  // a disk that was away: the item goes and comes back
  s.remove(lodger(3));
  await twice(s);
  s.put(lodger(3));
  await twice(s);
  assert.deepEqual(said(3), [null, ['a', 'gore']]);
  // a film that comes later under that id lifts nothing
  s.edit(id, null);
  s.put('B/Lodgers (2008).mkv');
  await twice(s);
  assert.deepEqual([said(2), said(3)], Array(2).fill([null, ['a', 'gore']]));
});

test('a film never comes in with the edits of an episode that had its id, at once or much later', async (t) => {
  const child = { age: 13, unrated: false }, noGore = { block: ['gore'] };
  // the second one is a copy with another name, which goes by the key of its film
  for (const second of [false, true]) for (const when of ['at once', 'later', 'half a year later']) {
    const s = setup(t), year = second ? 2012 : 2008, id = film('lodgers', year), said = `${second} ${when}`, new_ = `B/Lodgers (${year}).mkv`;
    const [one, ep] = second ? ['Lodgers/Lodgers (2008) - S01E01.mkv', 'Lodgers/Lodgers (2012) - S01E01.mkv'] : [null, lodger(1)];
    s.sent(...(second ? [film('lodgers', 2008), id] : [id]));
    s.put('Other (2001).mkv'); // an empty library is not scanned
    if (one) s.put(one);
    s.put(ep);
    await twice(s);
    assert.deepEqual([at(s, ep), s.items.get(id).kind], [[id], 'episode'], said);
    assert.equal(s.db.prepare('SELECT key FROM pushed WHERE iid = ?').get(id).key[0], second ? 'm' : 'e', said);
    s.edit(id, { rating: 'PG', labels: [] }); // the owner opens the episode
    await twice(s);
    const add = () => (s.put(new_), s.put(new_.replace('mkv', 'nfo'), NFO('movie', '<title>x</title><mpaa>R</mpaa><tag>gore</tag>')));
    s.remove(ep);
    if (when === 'at once') add();
    await twice(s);
    if (when === 'half a year later') s.db.prepare('UPDATE added SET gone = 1 WHERE gone > 0').run();
    if (when !== 'at once') await twice(s);
    if (when !== 'at once') add();
    await twice(s);
    const m = s.of('movie').find((i) => i.year !== 2001);
    assert.ok(m, said);
    assert.notEqual(m.id, id, said);
    assert.deepEqual([m.rating, m.labels, sees(s, child).has(m.id), sees(s, noGore).has(m.id)], ['R', ['gore'], false, false], said);
    // it is a film like any other from then on, also when it was away
    s.edit(m.id, { labels: ['gore', 'a'] });
    s.remove(new_);
    await twice(s);
    add();
    await twice(s);
    assert.deepEqual(at(s, new_), [m.id], said);
    // and an episode that comes back has its id and edits again
    s.put(ep);
    await twice(s);
    assert.deepEqual([at(s, new_), at(s, ep), sees(s, noGore).has(m.id)], [[m.id], [second ? film('lodgers', 2008) : id], false], said);
  }
});

test('a film that one of a year later would share an item with does not get the id of an episode either', async (t) => {
  const s = setup(t), id = film('lodgers', 2009);
  s.sent(id);
  s.put('Lodgers (2009) - S01E01.mkv');
  s.put('Other (2001).mkv');
  await twice(s);
  assert.equal(s.items.get(id).kind, 'episode');
  s.edit(id, { rating: 'PG' });
  s.remove('Lodgers (2009) - S01E01.mkv');
  await twice(s);
  for (const y of [2008, 2009]) s.put(`B/Lodgers (${y})/Lodgers (${y}).mkv`); // one film, with the later year as its older key
  await twice(s);
  const got = s.of('movie').filter((i) => i.year !== 2001);
  assert.ok(got.length && got.every((i) => i.id !== id && i.rating === null), JSON.stringify(got));
});

test('a new copy of an episode that was a film is a version of it, so what the owner hid stays hidden', async (t) => {
  for (const code of ['S01E05', 'S01E05-E06']) for (const when of ['before the first scan', 'later']) {
    const s = setup(t), id = film('lodgers', 2008), said = `${code} ${when}`;
    s.sent(id);
    s.edit(id, { labels: ['adult'] });
    s.put(`Lodgers (2008)/Lodgers (2008) - ${code}.mkv`);
    if (when === 'later') await twice(s);
    s.put(`Lodgers (2008)/Lodgers ${code}.mkv`); // as a film it would have another name
    await twice(s);
    assert.deepEqual(at(s, `Lodgers ${code}.mkv`), [id], said);
    assert.equal(sees(s, { block: ['adult'] }).size, 0, said);
  }
});

// What a gateway from before had sent has no key. Files that changed before the first scan of this one tell what it was.
test('an episode keeps its item, and what hides it, when its files changed before the first scan', async (t) => {
  const in_ = 'Lodgers S01 (2008)', two = 'Lodgers - S01E03-E04 - Two.mkv', one = 'Lodgers - S01E05.mkv';
  for (const [said, old, id, change, now] of [
    ['renamed', 'Lodgers/Lodgers - S01E05 - Pilot.mkv', film('lodgers s01e05 pilot'), (s) => (s.remove('Lodgers/Lodgers - S01E05 - Pilot.mkv'), s.put('Lodgers/Lodgers.S01E05.mkv')), 'Lodgers.S01E05.mkv'],
    ['a copy beside it', `${in_}/${two}`, film('lodgers s01', 2008), (s) => s.put(`${in_}/Lodgers - S01E03-E04.mkv`), two],
    ['another episode beside it', `${in_}/${one}`, film('lodgers s01', 2008), (s) => s.put(`${in_}/Lodgers - S01E01.mkv`), one],
  ]) {
    const s = setup(t);
    s.had(old, id);
    s.edit(id, { labels: ['adult'] });
    change(s);
    await twice(s);
    assert.deepEqual(at(s, now), [id], said);
    assert.equal(s.items.get(id).kind, 'episode', said);
    assert.ok(!sees(s, { block: ['adult'] }).has(id), said);
  }
});

test('an item that an older gateway sent and did not write down is not left behind', async (t) => {
  for (const stays of [true, false]) {
    const s = setup(t), id = film('lodgers', 2008), rel = 'Lodgers (2008)/Lodgers (2008) S01E05.mkv';
    s.had(rel, id);
    s.put('Other (2001).mkv');
    s.db.exec('DELETE FROM pushed');
    if (!stays) s.remove(rel);
    await twice(s);
    assert.equal(s.items.has(id), stays);
    if (stays) assert.deepEqual(at(s, 'Lodgers (2008) S01E05.mkv'), [id]);
  }
});

test('no other episode gets the item of one that went before the first scan', async (t) => {
  for (const stays of [true, false]) {
    const s = setup(t), id = film('lodgers', 2008);
    s.had('Lodgers (2008)/Lodgers (2008) S01E05.mkv', id);
    s.edit(id, { rating: 'G' }); // for this one only
    s.put(lodger(1));
    if (!stays) s.remove('Lodgers (2008)/Lodgers (2008) S01E05.mkv');
    await twice(s);
    assert.notDeepEqual(at(s, lodger(1)), [id]);
    if (stays) assert.deepEqual(at(s, 'Lodgers (2008) S01E05.mkv'), [id]);
  }
});

test('episodes that were one film are all as hidden as it was, also when the film would have another name now', async (t) => {
  const s = setup(t), id = film('lodgers s01', 2008);
  for (const n of [1, 2, 3]) s.had(`Lodgers S01 (2008)/Lodgers S01E0${n}.mkv`, id);
  s.edit(id, { labels: ['adult'] });
  s.remove('Lodgers S01 (2008)/Lodgers S01E01.mkv');
  s.put('Lodgers S01 (2008)/Lodgers - S01E04 - Two.mkv');
  await twice(s);
  assert.deepEqual(at(s, 'Lodgers S01E02.mkv'), [id]);
  const seen = sees(s, { block: ['adult'] });
  for (const n of [2, 3]) assert.ok(!seen.has(at(s, `Lodgers S01E0${n}.mkv`)[0]), `${n}`);
});

test('a second copy that is an item of its own keeps it when its film would have another name', async (t) => {
  const s = setup(t), a = film('lodgers', 2008), b = film('lodgers s01', 2008);
  const one = 'Lodgers (2008) - S01E01.mkv', two = 'Lodgers S01 (2008)/Lodgers S01E01 b.mkv';
  s.had(one, a);
  s.had(two, b);
  s.edit(b, { labels: ['adult'] });
  await twice(s);
  assert.deepEqual([at(s, one), at(s, 'Lodgers S01E01 b.mkv')], [[a], [b]]);
  s.put('Lodgers S01 (2008)/Lodgers - S01E03 - Two.mkv');
  await twice(s);
  assert.deepEqual([at(s, one), at(s, 'Lodgers S01E01 b.mkv')], [[a], [b]]);
});

test('two copies that were films of their own are two items still when a third comes beside one', async (t) => {
  const dir = 'Lodgers S02 (2008)/Lodgers - S02E04', one = `${dir} - Pilot.mkv`, two = 'Lodgers Season 2 (2008)/Lodgers S02E04 BluRay.mkv';
  for (const early of [true, false]) for (const swap of [true, false]) {
    const s = setup(t), a = film('lodgers s02', 2008), b = film('lodgers season 2', 2008);
    for (const [rel, id] of swap ? [[two, b], [one, a]] : [[one, a], [two, b]]) s.had(rel, id);
    for (const id of [a, b]) s.edit(id, { labels: ['adult'] });
    if (!early) await twice(s);
    s.put(`${dir} - Two.mkv`);
    await twice(s);
    assert.deepEqual([at(s, one), at(s, two)], [[a], [b]], `${early} ${swap}`);
    assert.ok(!sees(s, { block: ['adult'] }).size);
  }
});

test('a film that was one item with an episode keeps the id, and both are as hidden as it was', async (t) => {
  const s = setup(t), id = film('lodgers', 2008), rel = 'Lodgers (2008)/Lodgers (2008).mkv', ep = 'Lodgers (2008)/Lodgers (2008) S01E01.mkv';
  for (const f of [ep, 'Lodgers (2008)/Lodgers (2008) S01E02.mkv', rel]) s.had(f, id);
  s.edit(id, { labels: ['adult'] });
  await twice(s);
  assert.deepEqual(at(s, rel), [id]);
  assert.notDeepEqual(at(s, ep), [id]);
  assert.deepEqual(s.items.get(at(s, ep)[0]).labels, ['adult']);
});

test('a second copy of a file with several episodes is a version of it, also when it had another name', async (t) => {
  const s = setup(t), id = film('lodgers s01', 2008), one = 'Lodgers S01 (2008)/Lodgers S01E01-E02.mkv', two = 'Lodgers/Lodgers - S01E01-E02.mkv';
  s.had(one, id);
  s.edit(id, { labels: ['adult'] });
  s.put(two);
  await twice(s);
  assert.deepEqual([at(s, one), at(s, two)], [[id], [id]]);
});

test('the episodes of one file keep their items when the answer to the first scan was lost', async (t) => {
  const s = setup(t), rel = 'Lodgers (2008)/Lodgers (2008) - S01E01-E02.mkv';
  s.put(rel);
  await s.scan();
  const ids = at(s, rel);
  assert.equal(ids.length, 2);
  s.db.exec('DELETE FROM pushed');
  await twice(s);
  assert.deepEqual(at(s, rel), ids);
});

test('an extra of a film that becomes an episode keeps its item when the film goes', async (t) => {
  const s = setup(t), main = 'Lodgers (2008)/Lodgers (2008).mkv', extra = 'Lodgers (2008)/Lodgers S01E02 Behind.mkv';
  s.put(main);
  s.put(extra);
  await twice(s);
  const id = at(s, extra)[0];
  assert.equal(s.items.get(id).kind, 'movie');
  s.edit(id, { labels: ['adult'] });
  s.remove(main);
  await twice(s);
  assert.deepEqual([at(s, extra), s.items.get(id).kind], [[id], 'episode']);
});

test('two copies of an extra with several numbers are one episode when it becomes one', async (t) => {
  const s = setup(t), extra = 'Lodgers (2008)/Lodgers S01E02-E03.mkv', copy = 'Lodgers (2008)/Lodgers S01E02-E03 b.mkv';
  s.put('Lodgers (2008)/Lodgers (2008).mkv');
  s.put(extra);
  await twice(s);
  const id = at(s, extra)[0];
  s.edit(id, { labels: ['adult'] });
  s.put(copy);
  s.put('Lodgers (2008)/Lodgers S01E04.mkv');
  s.pushes.length = 0;
  await s.scan();
  assert.deepEqual([at(s, extra), at(s, copy)], [[id], [id]]);
  assert.deepEqual(s.pushes.flatMap((p) => p.set ?? []).filter((i) => i.index === 3 && i.kind === 'episode'), []); // it would not be hidden
});

test('an episode that was away has the limits again that the owner put on it', async (t) => {
  const s = setup(t), id = film('lodgers', 2008);
  s.sent(id);
  for (const n of [1, 2]) s.put(lodger(n));
  await twice(s);
  s.edit(id, { rating: 'R', labels: ['adult'] });
  s.edit(at(s, lodger(2))[0], { labels: [] });
  s.remove(lodger(1));
  await twice(s);
  s.put(lodger(1));
  await twice(s);
  assert.deepEqual(at(s, lodger(1)), [id]);
  assert.ok(!sees(s, { block: ['adult'] }).has(id));
});

test('an episode that stays a film has the rating and labels of its own NFO, and of no other', async (t) => {
  const s = setup(t), of = (title) => s.of('movie').find((i) => i.id === film(title));
  s.put('Heat/Heat.mkv');
  s.put('Heat/Heat S01E02 behind the scenes.mkv');
  s.put('Heat/Heat S01E02 behind the scenes.nfo', NFO('episodedetails', '<title>x</title><mpaa>R</mpaa><tag>adult</tag>'));
  s.put('Heat/movie.nfo', NFO('episodedetails', '<title>y</title><tag>gore</tag>'));
  await s.scan();
  const [extra, heat] = [of('heat s01e02 behind the scenes'), of('heat')];
  assert.deepEqual([extra.rating, extra.labels, heat.rating, heat.labels], ['R', ['adult'], null, []]);
  assert.notEqual(extra.title, 'x');
});

test('an id of an older gateway goes to no other title, since the owner may have opened it', async (t) => {
  const id = (k) => createHash('sha256').update(`l\0${k}`).digest('hex').slice(0, 16);
  for (const [kind, other, file, old] of [
    // the folder gave the name, and the file that had the item is gone
    ['movie', 'Other (2001).mkv', 'Tin Whistle S01/Tin Whistle S01E05.mkv', ['m|tin whistle s01|']],
    ['show', 'Other/Season 1/Other - S01E01.mkv', 'Shows/Paper Moon/Season 1/Paper Moon - S01E01.mkv', ['s|shows|', 'n|shows||1', 'e|shows||1|e1']],
  ]) {
    const s = setup(t), was = old.map(id);
    s.db.prepare('UPDATE libraries SET kind = ?').run(kind);
    s.had(other, id(kind === 'movie' ? 'm|other|2001' : 'e|other||1|e1'));
    s.sent(...was);
    for (const i of was) s.edit(i, { rating: 'G' });
    s.put(file);
    await twice(s);
    const [ep] = at(s, file), season = s.items.get(ep).parent, show = s.items.get(season).parent;
    for (const i of [ep, season, show]) {
      assert.ok(!was.includes(i), `${kind}: ${s.items.get(i).kind} has the id of another title`);
      assert.equal(s.items.get(i).rating, kind === 'show' ? 'NR / G' : null, `${kind}: ${s.items.get(i).kind}`);
    }
  }
});

test('an episode that leaves a film keeps what hid that film, also when the id goes to a milder one', async (t) => {
  const s = setup(t), id = film('lodgers', 1984), files = [1, 2].map((n) => `Lodgers (1984)/Lodgers - S01E0${n}`);
  for (const f of files) {
    s.had(`${f}.avi`, id);
    s.put(`${f}.nfo`, NFO('episodedetails', '<mpaa>TV-Y</mpaa>'));
  }
  Object.assign(s.raw.get(id), { rating: 'R', labels: ['xmas'] }); // what a file that is gone said
  s.edit(id, { tags: ['mine'] });
  for (let n = 0; n < 3; n++) {
    await s.scan();
    const e = s.of('episode').find((i) => i.id !== id);
    assert.deepEqual([e.rating, [...e.labels].sort()], ['R', ['mine', 'xmas']], `scan ${n}`);
  }
  // what the owner said there is followed, so it goes with the edit
  s.edit(id, null);
  await s.scan();
  assert.deepEqual(s.of('episode').find((i) => i.id !== id).labels, ['xmas']);
});

test('an episode that leaves a film follows the edits of the owner on it, and keeps none of them', async (t) => {
  const s = setup(t), id = film('lodgers', 1984);
  for (const n of [1, 2]) s.had(`Lodgers (1984)/Lodgers - S01E0${n}.avi`, id);
  s.edit(id, { rating: 'R', labels: ['gore'] });
  await twice(s);
  const other = () => { const e = s.of('episode').find((i) => i.id !== id); return [e.rating, e.labels]; };
  assert.deepEqual(other(), ['R', ['gore']]);
  s.edit(id, null);
  await twice(s);
  assert.deepEqual(other(), [null, []]);
});

// A film of an older gateway that is three episodes by now. The first one has its id, and with that the edit of the owner.
const splitFilm = async (t, edit) => {
  const s = setup(t), id = film('lodgers', 1984), files = [1, 2, 3].map((n) => `Lodgers (1984)/Lodgers - S01E0${n}.avi`);
  for (const f of files) { s.had(f, id); s.put(f.replace('.avi', '.nfo'), NFO('episodedetails', '<title>x</title><mpaa>G</mpaa>')); }
  s.edit(id, edit);
  await twice(s);
  assert.equal(s.items.get(id).index, 1);
  return { s, id, files, said: () => files.map((f) => [itemAt(s, f).rating, itemAt(s, f).labels.join()]) };
};

test('another limit on the episode that has the id of the old film opens no other one, and taking it back opens all', async (t) => {
  for (const [first, then, one, others] of [
    [{ rating: 'R' }, { rating: 'PG' }, ['PG', ''], ['R', '']],
    [{ labels: ['adult'] }, { labels: ['new'] }, ['G', 'new'], ['G', 'new,adult']],
    [{ labels: ['adult'] }, { labels: [] }, ['G', ''], ['G', 'adult']],
    [{ tags: ['adult'] }, { tags: ['new'] }, ['G', 'new'], ['G', 'new,adult']],
    [{ rating: 'R', labels: ['adult'] }, { rating: 'PG', labels: [] }, ['PG', ''], ['R', 'adult']],
    [{ rating: 'R', labels: ['adult'] }, { labels: ['adult'] }, ['G', 'adult'], ['G', 'adult']], // only the rating is taken back
  ]) {
    const { s, id, files, said } = await splitFilm(t, first), what = JSON.stringify([first, then]);
    s.edit(id, then);
    await twice(s);
    assert.deepEqual(said(), [one, others, others], what);
    // the owner opens one of them by itself, and then takes the edit on the old id back
    s.edit(at(s, files[1])[0], { rating: 'G', labels: [] });
    await twice(s);
    assert.deepEqual(said(), [one, ['G', ''], others], what);
    s.edit(id, null);
    await twice(s);
    assert.deepEqual(said(), Array(3).fill(['G', '']), what);
  }
});

test('a hide after the split holds for the others until it is taken back or changed', async (t) => {
  for (const undo of [null, { rating: 'PG', labels: [] }]) {
    const { s, id, said } = await splitFilm(t, null);
    s.edit(id, { rating: 'R', labels: ['adult'] });
    await twice(s);
    assert.deepEqual(said(), Array(3).fill(['R', 'adult']));
    s.edit(id, undo);
    await twice(s);
    assert.deepEqual(said(), Array(3).fill(undo ? ['PG', ''] : ['G', '']));
  }
});

test('what the old film had is remembered over a failed send, a folder that cannot be read and edits that are not known', { skip: process.getuid?.() === 0 }, async (t) => {
  const { s, id, files, said } = await splitFilm(t, { rating: 'R', labels: ['adult'] });
  s.edit(id, { rating: 'PG', labels: [] });
  const sc = s.scanner({ soon: 60_000 });
  s.nack = true;
  await sc.scan('l');
  await sc.stop();
  s.nack = false;
  s.blind = true;
  await s.scan().catch(() => {});
  s.blind = false;
  s.lock('Lodgers (1984)', 0);
  await s.scan(1).catch(() => {});
  s.lock('Lodgers (1984)', 0o755);
  await twice(s); // each scan is by a new scanner, as after a restart
  assert.deepEqual(said(), [['PG', ''], ['R', 'adult'], ['R', 'adult']]);
  s.move(files[2], 'Lodgers (1984)/Season 1/Lodgers - S01E03.avi');
  files[2] = 'Lodgers (1984)/Season 1/Lodgers - S01E03.avi';
  await twice(s);
  assert.deepEqual(said()[2], ['R', 'adult']);
});

test('an id of an older gateway stays with its title when the file is another copy or has moved', async (t) => {
  const id = (k) => createHash('sha256').update(`l\0${k}`).digest('hex').slice(0, 16);
  const start = (keys) => {
    const s = setup(t);
    s.db.exec("UPDATE libraries SET kind = 'show'");
    s.had('Other/Season 1/Other - S01E01.mkv', id('e|other||1|e1'));
    s.sent(...keys.map(id));
    return s;
  };
  const ids = (s, file) => { const [e] = at(s, file), n = s.items.get(e).parent; return [s.items.get(n).parent, n, e]; };
  // a better copy under the name of the title itself, while the first one is gone
  const own = ['s|birch|', 'n|birch||1', 'e|birch||1|e1'], a = start(own);
  a.put('Birch/Season 1/Birch - S01E01 1080p.mkv');
  await twice(a);
  assert.deepEqual(ids(a, 'Birch - S01E01 1080p.mkv'), own.map(id));
  // the same file in another place, moved while the gateway was being replaced
  const old = ['s|shows|', 'n|shows||1', 'e|shows||1|e1'], b = start(old), from = 'Shows/Birch/Season 1/Birch - S01E01.mkv', to = 'Shows/Birch/S01/Birch - S01E01.mkv';
  b.had(from, id(old[2]));
  const { path } = b.db.prepare("SELECT path FROM files WHERE path LIKE '%Birch%'").get(), st = statSync(path);
  b.db.prepare('UPDATE files SET mtime = ?, info = ? WHERE path = ?').run(Math.floor(st.mtimeMs), JSON.stringify({ duration: 90000 }), path);
  b.move(from, to);
  await twice(b);
  assert.deepEqual(ids(b, to), old.map(id));
});

const itemAt = (s, rel) => s.items.get(at(s, rel)[0]);
const lineAt = (s, rel) => { const line = []; for (let i = itemAt(s, rel); i; i = s.items.get(i.parent)) line.push(i); return line; };

test('an id of an older gateway goes to no other title when all files that were there went at once', async (t) => {
  const old = ['s|shows|', 'n|shows||1', 'e|shows||1|e1'].map((k) => createHash('sha256').update(`l\0${k}`).digest('hex').slice(0, 16));
  const s = setup(t), a = 'Other/Season 1/Other - S01E01.mkv', b = 'Shows/Paper Moon/Season 1/Paper Moon - S01E01.mkv';
  s.db.prepare("UPDATE libraries SET kind = 'show'").run();
  s.sent(...old);
  s.had(a, createHash('sha256').update('l\0e|other||1|e1').digest('hex').slice(0, 16));
  for (const i of old) s.edit(i, { rating: 'G' });
  s.remove(a);
  s.put(b);
  await twice(s);
  for (const i of lineAt(s, b)) assert.ok(!old.includes(i.id), i.kind);
});

// Amber and Birch, which an older gateway sent as one show without a name. The owner gave that one an R.
test('each show of a joint one of an older gateway has the rating that hid it', async (t) => {
  const old = ['s|shows|', 'n|shows||1', 'e|shows||1|e1'].map((k) => createHash('sha256').update(`l\0${k}`).digest('hex').slice(0, 16));
  for (const [records, more, want] of [
    [true, false, ['R', 'R']],
    [true, true, ['R', 'NR / R']], // a new file that nobody saw under it: unrated, and no milder
    [false, false, ['R', 'NR / R']], // the first one has the id and with it the edit
  ]) {
    const s = setup(t), files = ['Amber', 'Birch'].map((n) => `Shows/${n}/Season 1/${n} - S01E01.mkv`);
    s.db.prepare("UPDATE libraries SET kind = 'show'").run();
    s.sent(...old);
    old.forEach((id, n) => {
      Object.assign(s.raw.get(id), { kind: ['show', 'season', 'episode'][n], parent: old[n - 1] ?? null });
      s.edit(id, n ? null : { rating: 'R' });
    });
    for (const f of files) records ? s.had(f, old[2]) : s.put(f);
    if (more) s.put('Shows/Birch/Season 1/Birch - S01E02.mkv');
    await twice(s);
    assert.notEqual(lineAt(s, files[0]).at(-1).id, lineAt(s, files[1]).at(-1).id);
    // without a rating it would be seen by those who may see what has none
    assert.deepEqual(files.map((f) => lineAt(s, f).at(-1).rating), want, `${records} ${more}`);
  }
});

test('what hid a file goes with it to any other name, also what hid its season or show', async (t) => {
  const F = 'Rain (1996).avi', E = 'Lodgers/Lodgers S01E01.avi';
  for (const [kind, from, to] of [
    ['movie', F, 'Harbor Lights (2001).avi'], ['movie', F, E], ['movie', E, 'Reeds/Reeds S02E03.avi'], ['movie', E, F],
    ['show', 'Lodgers/Season 1/Lodgers - S01E01.avi', 'Reeds/Season 2/Reeds - S02E03.avi'],
  ]) for (const level of from === F ? [0] : [0, 1, 2]) {
    const s = setup(t), said = `${from} to ${to}, level ${level}`;
    s.db.prepare('UPDATE libraries SET kind = ?').run(kind);
    s.put('Other/Season 1/Other - S01E01.avi');
    s.put(from);
    await twice(s);
    s.edit(lineAt(s, from)[level].id, { labels: ['gore'] });
    s.move(from, to);
    for (let n = 0; n < 3; n++) {
      await s.scan();
      assert.ok(lineAt(s, to).some((i) => i.labels.includes('gore')), `${said}, scan ${n}`);
    }
    // the owner opens it again, and a scan or another name does not undo that
    for (const i of lineAt(s, to)) s.edit(i.id, { labels: [] });
    await twice(s);
    assert.deepEqual(lineAt(s, to).flatMap((i) => i.labels), [], said);
  }
});

test('a copy of a hidden file is hidden too, also while the folder of the first one cannot be read', { skip: process.getuid?.() === 0 }, async (t) => {
  for (const locked of [false, true]) {
    const s = setup(t), a = 'A/Rain (1996).avi', b = 'B/Harbor Lights (2001).avi', c = 'B/Reeds (1990).avi';
    s.put(a, 'same');
    s.age(a);
    await twice(s);
    s.edit(at(s, a)[0], { labels: ['gore'] });
    s.put(b, 'same');
    s.put(c, 'also');
    s.age(b);
    s.age(c);
    if (locked) s.lock('A', 0);
    // c has the size and time of it, but is another film by its length
    const sc = s.scanner({ probe: async (p) => ({ container: 'avi', duration: p.endsWith('(1990).avi') ? 80000 : 90000, size: 0, bitrate: 0, video: { index: 0, codec: 'h264', width: 640, height: 480 }, audio: [], subs: [], chapters: [] }) });
    await s.scan(locked ? 1 : 0, sc).finally(() => s.lock('A', 0o755));
    assert.deepEqual([itemAt(s, b).labels, itemAt(s, c).labels], [['gore'], []], `locked ${locked}`);
  }
});

test('a hidden file stays hidden when the scan that saw it go could not send', async (t) => {
  for (const how of ['refused', 'away']) {
    const s = setup(t), a = 'Rain (1996).avi', b = 'Harbor Lights (2001).avi';
    s.put(a);
    s.put('Other (2000).avi');
    await twice(s);
    s.edit(at(s, a)[0], { labels: ['gore'] });
    s.move(a, b);
    if (how === 'away') s.up = false; else s.nack = true;
    const sc = s.scanner({ soon: 60_000 });
    await sc.scan('l');
    await sc.stop();
    s.up = true;
    s.nack = false;
    await twice(s);
    assert.deepEqual(itemAt(s, b).labels, ['gore'], how);
  }
});

test('what hid a file that went is kept for half a year, and nothing is kept of one that was open', async (t) => {
  for (const [days, labels] of [[179, ['gore']], [181, []]]) {
    const s = setup(t), a = 'Rain (1996).avi', b = 'Harbor Lights (2001).avi', open = 'Open (2002).avi';
    const row = () => JSON.parse(s.db.prepare("SELECT value FROM settings WHERE key = 'gone.l'").get().value);
    for (const f of [a, open, 'Other (2000).avi']) s.put(f);
    s.age(a);
    await twice(s);
    s.edit(at(s, a)[0], { labels: ['gore'] });
    await twice(s);
    const size = statSync(s.db.prepare("SELECT path FROM files WHERE path LIKE '%Rain%'").get().path).size;
    s.remove(a);
    s.remove(open);
    for (let n = 0; n < 3; n++) await s.scan();
    const was = row();
    assert.deepEqual(Object.values(was).map((x) => x.path.split('/').at(-1)), [a]);
    for (const x of Object.values(was)) x.at = Date.now() - days * 86_400_000;
    s.db.prepare("UPDATE settings SET value = ? WHERE key = 'gone.l'").run(JSON.stringify(was));
    await s.scan();
    s.put(b, 'x'.repeat(size));
    s.age(b);
    await twice(s);
    assert.deepEqual(itemAt(s, b).labels, labels, `${days} days`);
    // the owner can open it
    s.edit(at(s, b)[0], { labels: [] });
    await twice(s);
    assert.deepEqual(itemAt(s, b).labels, []);
  }
});

test('a new item takes a rating only when each of its files had one', async (t) => {
  for (const later of [false, true]) {
    const s = setup(t), a = 'Harbor Lights (2001).avi', b = 'Rain (1996).avi', b2 = 'Rain (1996).mkv';
    s.put(a);
    s.put('Other (2000).avi');
    await twice(s);
    s.edit(at(s, a)[0], { rating: 'G' });
    s.move(a, b);
    if (later) {
      s.nack = true; // made, and seen by nobody
      const sc = s.scanner({ soon: 60_000 });
      await sc.scan('l');
      await sc.stop();
      s.nack = false;
    }
    s.put(b2); // nobody said anything of this one
    await twice(s);
    assert.equal(at(s, b)[0], at(s, b2)[0]);
    assert.equal(itemAt(s, b).rating, 'NR / G', `later ${later}`);
  }
});

test('nothing of a series is sent before the edits of the owner on two items of one episode are known', async (t) => {
  const s = setup(t), ids = [film('lodgers s01e01'), film('lodgers s01e01 the attic')], files = ['Lodgers/Lodgers S01E01.avi', 'Lodgers/Lodgers S01E01 The Attic.mkv'];
  files.forEach((f, n) => s.had(f, ids[n]));
  s.edit(ids[1], { tags: ['gore'] });
  s.blind = true;
  await twice(s);
  assert.deepEqual([...s.items.values()].map((i) => i.kind), ['movie', 'movie']);
  s.blind = false;
  await twice(s);
  assert.deepEqual(ids.map((i) => [s.items.get(i).kind, s.items.get(i).labels]), Array(2).fill(['episode', ['gore']]));
});

test('the owner can open one of two items of an episode while the other one stays hidden', async (t) => {
  const { s, main, second } = await other(t), [a, b] = [main, second].map((f) => at(s, f)[0]);
  s.edit(b, { tags: ['adult'] });
  await twice(s);
  assert.deepEqual(s.items.get(a).labels, ['adult']);
  s.edit(a, { labels: [] });
  await twice(s);
  assert.deepEqual([a, b].map((i) => s.items.get(i).labels), [[], ['adult']]);
});

test('an episode is as hidden as the one in a season folder that fits two shows, when no file names its show', async (t) => {
  const s = setup(t), a = 'Reeds S01 (2005)/S01E01.avi', b = 'Reeds (2005)/Season 1/S01E01.avi';
  s.db.exec("UPDATE libraries SET kind = 'show'");
  for (const f of [a, 'Reeds (2005)/Season 3/S03E02.avi', 'Reeds (2010)/Season 1/S01E01.avi']) s.put(f);
  await twice(s);
  s.edit(at(s, a)[0], { labels: ['gore'] });
  s.put(b);
  await twice(s);
  assert.notEqual(at(s, a)[0], at(s, b)[0]);
  assert.deepEqual(itemAt(s, b).labels, ['gore']);
});

// What hides an episode at any place: on itself, its season or its show.
const hides = (s, rel) => [...new Set(lineAt(s, rel).flatMap((i) => [i.rating, ...i.labels]).filter(Boolean))].sort();
for (const kind of ['movie', 'show']) for (const now of ['S01E06', 'S02E05']) test(`an episode with another number has no limit from its own by way of its season (${kind} library, now ${now})`, async (t) => {
  const s = setup(t), dir = 'Lodgers (2008)/Season', a = `${dir} 1/Lodgers (2008) - S01E05.mkv`, b = `${dir} ${now[2]}/Lodgers (2008) - ${now}.mkv`;
  s.db.prepare('UPDATE libraries SET kind = ?').run(kind);
  s.put(a);
  await twice(s);
  s.edit(at(s, a)[0], { rating: 'R', labels: ['adult'] });
  await twice(s);
  s.move(a, b);
  await twice(s);
  assert.deepEqual(hides(s, b), ['R', 'adult']);
  s.edit(at(s, b)[0], { labels: ['later'] });
  await twice(s);
  assert.deepEqual(hides(s, b).includes('later'), true);
  s.edit(at(s, b)[0], null);
  await twice(s);
  assert.deepEqual(hides(s, b), ['R', 'adult']);
});

test('an episode that was a film for a moment has no limit from its own by way of its season', async (t) => {
  const s = setup(t), a = 'Lodgers (2008) - S01E05.mkv', b = 'Shows/Lodgers (2008)/Season 1/Lodgers (2008) - S01E05 - Two.mkv';
  s.put('Lodgers (2001).mkv');
  s.put(a);
  await twice(s);
  s.put(b);
  await twice(s);
  s.edit(at(s, a)[0], { labels: ['adult'] });
  await twice(s);
  s.move(b, 'x.txt');
  s.nack = true; // so the season stays there
  const sc = s.scanner({ soon: 60_000 });
  await sc.scan('l');
  await sc.scan('l');
  await sc.stop();
  s.nack = false;
  s.move('x.txt', b);
  await twice(s);
  assert.deepEqual([itemAt(s, a).kind, hides(s, a)], ['episode', ['adult']]);
  s.edit(at(s, a)[0], { labels: ['later'] });
  await twice(s);
  assert.deepEqual([a, b].map((r) => hides(s, r).includes('later')), [true, true]);
  s.edit(at(s, a)[0], null);
  await twice(s);
  assert.deepEqual([a, b].map((r) => hides(s, r)), [['adult'], ['adult']]);
});

for (const kind of ['movie', 'show']) for (const which of ['season', 'show']) test(`an episode with another number is hidden by what the owner set on its ${which}, until that is undone (${kind} library)`, async (t) => {
  const s = setup(t), dir = 'Lodgers (2008)/Season 1/Lodgers (2008) - ', a = `${dir}S01E05.mkv`, b = `${dir}S01E06.mkv`;
  s.db.prepare('UPDATE libraries SET kind = ?').run(kind);
  s.put(kind === 'movie' ? 'Harbor Lights (2001)/Harbor Lights (2001).mkv' : 'Harbor Lights/Season 1/Harbor Lights - S01E01.mkv');
  s.put(a);
  await twice(s);
  const id = lineAt(s, a).find((i) => i.kind === which).id;
  s.edit(id, { rating: 'R', labels: ['adult'] });
  await twice(s);
  s.move(a, b);
  await twice(s);
  assert.deepEqual(hides(s, b), ['R', 'adult']);
  // a disk that is away once takes the item and brings it back
  s.move(b, 'x.txt');
  await twice(s);
  s.move('x.txt', b);
  await twice(s);
  assert.deepEqual(hides(s, b), ['R', 'adult']);
  s.edit(id, null);
  await twice(s);
  assert.deepEqual(hides(s, b), []);
});

test('an episode with another number keeps nothing that its show has by a file, when that file does not say it any more', async (t) => {
  const s = setup(t), dir = 'Lodgers (2008)/Season 1/Lodgers (2008) - ', a = `${dir}S01E05.mkv`, b = `${dir}S01E06.mkv`, nfo = 'Lodgers (2008)/tvshow.nfo';
  s.db.prepare("UPDATE libraries SET kind = 'show'").run();
  s.put(nfo, NFO('tvshow', '<title>Lodgers</title><mpaa>R</mpaa>'));
  s.put(a);
  await twice(s);
  s.move(a, b);
  await twice(s);
  assert.deepEqual(hides(s, b), ['R']);
  s.put(nfo, NFO('tvshow', '<title>Lodgers</title>'));
  await twice(s);
  assert.deepEqual(hides(s, b), []);
});

test('a library that is removed at any moment of its scan leaves no row of what it had', async (t) => {
  const left = [];
  for (let n = 0, more = true; more; n++) {
    const s = setup(t), a = 'Lodgers (2008) - S01E05.mkv', b = 'Shows/Lodgers (2008)/Season 1/Lodgers (2008) - S01E05 - Two.mkv';
    s.put('Harbor Lights (2001).mkv');
    for (const f of n % 2 ? [a, b] : []) s.put(f);
    if (n % 2) await twice(s), s.edit(at(s, a)[0], { rating: 'R' });
    if (n % 2) s.remove('Harbor Lights (2001).mkv'), s.move(b, 'x.mkv'), s.put('Paper Moon (1999).mkv');
    let i = 0;
    const drop = () => {
      if (i++ !== n >> 1) return;
      for (const q of ['art', 'file_items']) s.db.prepare(`DELETE FROM ${q}`).run();
      for (const q of ['files', 'pushed', 'added', 'paths', 'libraries']) s.db.prepare(`DELETE FROM ${q} WHERE lid = 'l'`).run();
      s.db.prepare("DELETE FROM settings WHERE key LIKE '%.l'").run();
    };
    const sc = s.scanner({ soon: 60_000, probe: async () => (drop(), { container: 'avi', duration: 90000, size: 0, bitrate: 0, video: { index: 0, codec: 'h264', width: 640, height: 480 }, audio: [], subs: [], chapters: [] }),
      edits: async () => (drop(), {}),
      push: async (x) => { drop(); x.set?.forEach((y) => s.items.set(y.id, y)); x.del?.forEach((y) => s.items.delete(y)); drop(); } });
    const run = sc.scan('l');
    drop(); // while its folders are read
    await run;
    await sc.stop();
    const rows = s.db.prepare("SELECT key FROM settings WHERE key LIKE '%.l'").all().map((r) => r.key);
    if (i > n >> 1 && rows.length) left.push(`${n % 2 ? 'later' : 'first'} scan, moment ${n >> 1}: ${rows}`);
    more = i > n >> 1 || !(n % 2);
  }
  assert.deepEqual(left, []);
});

for (const later of [false, true]) test(`a library that is removed while the folders of its ${later ? 'next' : 'first'} scan are read leaves no row either`, async (t) => {
  const s = setup(t), sc = s.scanner({ soon: 60_000 });
  s.put('Harbor Lights (2001).mkv');
  s.put('Paper Moon (1999).mkv');
  if (later) await twice(s), s.remove('Paper Moon (1999).mkv');
  const run = sc.scan('l');
  await new Promise(setImmediate);
  for (const q of ['art', 'file_items', 'files', 'pushed', 'added', 'paths', 'libraries']) s.db.prepare(`DELETE FROM ${q}`).run();
  s.db.prepare("DELETE FROM settings WHERE key LIKE '%.l'").run();
  await run;
  await sc.stop();
  assert.deepEqual(s.db.prepare("SELECT key FROM settings WHERE key LIKE '%.l'").all(), []);
});

// Runs a scan again and again, and does something at another one of its rests each time. Before it an episode got
// another number, so it is a new item, one came and one went. Gives false when the scan has no rest left.
const atRest = async (t, kind, k, act, over = {}) => {
  const s = setup(t);
  s.db.prepare('UPDATE libraries SET kind = ?').run(kind);
  s.name = ['Lodgers (2008) - S01E01.mkv', 'Lodgers (2008) - S01E07.mkv'].map((x) => `Lodgers (2008)/Season 1/${x}`);
  for (const f of [s.name[0], 'Lodgers (2008)/Season 1/Lodgers (2008) - S01E02.mkv', 'Paper Moon (1999)/Season 1/Paper Moon (1999) - S01E01.mkv']) s.put(f);
  await twice(s);
  s.id = at(s, s.name[0])[0];
  s.move(...s.name);
  s.remove('Paper Moon (1999)/Season 1/Paper Moon (1999) - S01E01.mkv');
  s.put('Harbor Lights (2001)/Season 1/Harbor Lights (2001) - S01E01.mkv');
  let n = 0;
  const sc = s.scanner({ soon: 60_000, slice: 0, pause: async () => { if (n++ === k) await act(s, sc); }, ...over });
  await sc.scan('l');
  await act.after?.(s, sc);
  await sc.stop();
  return n > k && s;
};
// all that the ship and the database have, but for the times, and for the hashes of a path in a temporary folder
const all = (s) => JSON.stringify([[...s.raw].sort(), ['pushed', 'art', 'file_items', "settings WHERE key NOT LIKE 'gone.%'"].map((q) => s.db.prepare(`SELECT * FROM ${q} ORDER BY 1, 2`).all().map((r) => (r.value ? { ...r, value: JSON.parse(r.value) } : r)))],
  (k, v) => (['tag', 'added', 'at'].includes(k) ? undefined : k === 'hash' ? !!v : k === 'path' ? v.split('/').at(-1) : k === 'art' ? Object.keys(v) : v));

for (const kind of ['movie', 'show']) {
  test(`a limit that the owner sets at any rest of a scan of a ${kind} library holds for the renamed file`, async (t) => {
    let k = 0;
    const act = (w) => { if ((w.there = w.items.has(w.id))) w.edit(w.id, { rating: 'R', labels: ['gore'] }); };
    for (let s; (s = await atRest(t, kind, k, act)) && s.there; k++) { // later rests are after the send, when the old item is gone
      assert.notEqual(at(s, s.name[1])[0], s.id);
      assert.deepEqual(hides(s, s.name[1]), ['R', 'gore'], `rest ${k}`);
    }
    assert.ok(k > 20, `${k} rests`);
  });

  test(`a stop at any rest of a scan of a ${kind} library writes no more, and the next scan does all of it`, async (t) => {
    const whole = all(await atRest(t, kind, 0, async () => {}));
    let k = 0;
    for (let s; (s = await atRest(t, kind, k, (w, sc) => { sc.stop(); w.at = all(w); }, {}));) {
      assert.ok(all(s) === s.at, `rest ${k}`);
      await s.scan();
      assert.ok(all(s) === whole, `rest ${k}`);
      k++;
    }
    assert.ok(k > 20, `${k} rests`);
  });

  test(`a scan that is asked for, or news of the ship, at any rest of a scan of a ${kind} library changes nothing`, async (t) => {
    let k = 0, more;
    const act = (w, sc) => { more = sc.scan('l'); sc.recheck(); };
    act.after = () => more;
    const none = () => {};
    none.after = (w, sc) => sc.scan('l');
    const whole = all(await atRest(t, kind, 0, none));
    for (let s; (s = await atRest(t, kind, k, act)); k++) assert.ok(all(s) === whole, `rest ${k}`);
  });

  test(`a ${kind} library that is removed at any rest of its scan gets no row again`, async (t) => {
    let k = 0;
    const tables = ['art', 'file_items', 'files', 'pushed', 'added', 'paths', 'libraries'];
    for (let s; (s = await atRest(t, kind, k, (w) => {
      for (const q of tables) w.db.prepare(`DELETE FROM ${q}`).run();
      w.db.prepare("DELETE FROM settings WHERE key LIKE '%.l%'").run();
      w.sentBefore = w.pushes.length;
    })); k++) {
      for (const q of [...tables, 'settings']) assert.deepEqual(s.db.prepare(`SELECT * FROM ${q}`).all(), [], `rest ${k}, ${q}`);
      assert.equal(s.pushes.length, s.sentBefore, `rest ${k}`);
    }
  });
}

// The library goes as the admin route removes it, at a rest in the loop that writes down what moved.
for (const kind of ['movie', 'show']) test(`a ${kind} library that is removed while its moves are written down leaves no row of them`, async (t) => {
  const s = setup(t);
  s.db.prepare('UPDATE libraries SET kind = ?').run(kind);
  const name = (n, x = '') => `Lodgers${x} (2008)/Season 1/Lodgers${x} (2008) - S01E0${n}.mkv`;
  for (const n of [1, 2, 3]) s.put(name(n));
  await twice(s);
  for (const n of [1, 2, 3]) s.move(name(n), name(n, ' Two'));
  const rows = () => s.db.prepare("SELECT key FROM settings WHERE key LIKE 'moved.l.%'").all().length;
  let found = 0, later = 0;
  const sc = s.scanner({ soon: 60_000, slice: 0, pause: async () => {
    if (found) return void later++;
    if (!(found = rows())) return;
    for (const q of ['art WHERE iid IN (SELECT iid FROM pushed)', 'file_items', 'files', 'pushed', 'added', "settings WHERE key LIKE '%.l' OR key LIKE 'moved.l.%'", 'paths', 'libraries']) s.db.prepare(`DELETE FROM ${q}`).run();
  } });
  await sc.scan('l');
  await sc.stop();
  assert.equal(found, 1); // in the loop: one of three was written
  assert.equal(later, 0); // it ends there
  assert.deepEqual(s.db.prepare("SELECT key FROM settings WHERE key LIKE '%.l%'").all(), []);
});

test('a scan of many episodes does not hold the gateway for long at a time', async (t) => {
  const s = setup(t);
  for (let i = 0; i < 2000; i++) s.put(`Show ${i % 40} (2001)/Season 1/Show ${i % 40} S01E${String(Math.floor(i / 40) + 1).padStart(2, '0')}.avi`);
  // the longest time that nothing else ran, as a page or a part of a video that waits
  let last = performance.now(), longest = 0, on = true;
  const from = last;
  (function tick() {
    const at = performance.now();
    longest = Math.max(longest, at - last);
    last = at;
    if (on) setImmediate(tick);
  })();
  await s.scan();
  await new Promise(setImmediate);
  on = false;
  assert.equal(s.of('episode').length, 2000);
  // A part of the same run, so a slow machine does not matter. It was 0.8 before there were rests, and is 0.15 with them.
  assert.ok(longest < (last - from) / 2, `${Math.round(longest)} of ${Math.round(last - from)} ms`);
});

test('a limit that a copy left behind is let go of for good, and a scan brings back nothing', async (t) => {
  const { s, main, second } = await other(t), [a, b] = [main, second].map((f) => at(s, f)[0]), harbor = at(s, 'Harbor Lights (2001).mkv')[0];
  s.edit(b, { labels: ['adult'] });
  s.edit(a, { rating: 'R' });
  s.edit(harbor, { labels: ['mine'] });
  await twice(s);
  const sc = s.scanner(), mine = { rating: null, labels: ['adult'] };
  assert.equal(await sc.release(a, mine), 0, 'one that follows a copy that is there stays');
  assert.deepEqual(heldLimits(s.db, a), [{ from: b, twin: true, rating: null, labels: ['adult'] }]);
  s.remove(second);
  await twice(s);
  assert.deepEqual([s.items.get(a).labels, s.items.get(a).rating], [['adult'], 'R'], 'what hid it stays when the copy goes');
  assert.deepEqual(heldLimits(s.db, a), [{ from: null, twin: false, rating: null, labels: ['adult'] }]);
  assert.equal(await sc.release(a, { rating: null, labels: ['other'] }), 0, 'only the limit that was named');
  assert.equal(await sc.release(harbor, mine), 0, 'only of the item that was named');
  assert.equal(await sc.release(a, mine), 1);
  for (let i = 0; i < 3; i++) await twice(s);
  assert.deepEqual([s.items.get(a).labels, s.items.get(a).rating, s.items.get(harbor).labels], [[], 'R', ['mine']], 'a scan opens nothing else and does not bring it back');
  assert.deepEqual(heldLimits(s.db, a), []);
  s.put(second); // a new file of the same name is another item, and holds nothing of the one that was
  await twice(s);
  assert.deepEqual([s.items.get(a).labels, heldLimits(s.db, a)], [[], []]);
  await sc.stop();
});

// A scan reads the limits of a file that is gone, rests, and then keeps them for when the file is back.
test('a release at any rest of the scan that finds the file gone does not say it let go of a limit that comes back', async (t) => {
  let k = 0;
  for (let more = true; more; k++) {
    const { s, main, second } = await other(t), a = at(s, main)[0], held = { rating: null, labels: ['adult'] };
    s.edit(at(s, second)[0], { labels: ['adult'] });
    await twice(s);
    s.remove(second);
    await twice(s);
    assert.deepEqual(s.items.get(a).labels, ['adult']);
    s.put('Paper Moon (1999).mkv');
    s.move(main, 'Quiet Harbor (2003).mkv');
    let n = 0, freed;
    const sc = s.scanner({ soon: 60_000, slice: 0, pause: async () => { if (n++ === k) freed = sc.release(a, held); } });
    await sc.scan('l');
    if ((more = n > k)) {
      const count = await freed;
      await sc.scan('l');
      const now = s.items.get(at(s, 'Quiet Harbor (2003).mkv')[0]).labels;
      assert.deepEqual(now, count ? [] : ['adult'], `rest ${k}, let go of ${count}`);
    }
    await sc.stop();
  }
  assert.ok(k > 10, `${k} rests`);
});
