import test from 'node:test';
import assert from 'node:assert/strict';
import * as fsp from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, symlinkSync, chmodSync, appendFileSync, renameSync, utimesSync, truncateSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { ageOf } from './ages.js';
import { Scanner, subsIn } from './scan.js';
import { testDb } from './testdb.js';

const info = (extra = {}) => ({
  container: 'matroska', duration: 90000, size: 0, bitrate: 0,
  video: { index: 0, codec: 'h264', width: 1920, height: 1080 }, audio: [], subs: [], chapters: [], ...extra,
});

function setup(kind = 'movie', opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'kscan-'));
  const root = join(dir, 'lib');
  mkdirSync(root);
  const db = testDb();
  db.prepare('INSERT INTO libraries VALUES (?, ?, ?)').run('l', 'L', kind);
  db.prepare('INSERT INTO paths VALUES (?, ?)').run('l', root);
  const s = { dir, root, db, pushes: [], probed: [], items: new Map() };
  let size = 1; // two files of one size and time would be copies
  s.put = (rel, text = 'x'.repeat(++size)) => {
    const p = join(root, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, text);
    return p;
  };
  s.scanner = new Scanner({
    db,
    push: async (a) => {
      if (a.library) return void (s.libs ??= []).push(a.library);
      if (opts.pushFails?.()) throw new Error('nack');
      s.pushes.push(a);
      a.set.forEach((i) => s.items.set(i.id, i));
      a.del.forEach((i) => s.items.delete(i));
    },
    probe: 'probe' in opts ? opts.probe : async (p) => (s.probed.push(p), info()),
    keyframes: opts.keyframes ?? (async () => [0, 6000]),
    ...(opts.limit ? { limit: opts.limit } : {}),
    ...(opts.soon ? { soon: opts.soon } : {}),
    ...(opts.fs ? { fs: opts.fs } : {}),
    ...(opts.have ? { have: (lid) => opts.have(s, lid) } : {}),
  });
  s.byTitle = (t, kind) => [...s.items.values()].find((i) => i.title === t && (!kind || i.kind === kind));
  s.done = () => rmSync(dir, { recursive: true, force: true });
  return s;
}

test('films with several versions share one item, extras and samples are left out', async (t) => {
  const s = setup();
  t.after(s.done);
  s.put('Harbor Lights (2001)/Harbor Lights (2001) - 1080p.mkv');
  s.put('Harbor Lights (2001)/Harbor Lights (2001) - 4K.mkv');
  s.put('Harbor Lights (2001)/Extras/Making of.mkv');
  s.put('Harbor Lights (2001)/Harbor Lights-sample.mkv');
  s.put('Other.Film.1999.720p.mkv');
  s.put('Harbor Lights (2001)/notes.txt');
  const st = await s.scanner.scan('l');
  assert.deepEqual(st.errors, []);
  assert.equal(s.items.size, 2);
  const m = s.byTitle('Harbor Lights');
  assert.equal(m.year, 2001);
  assert.equal(m.lib, 'l');
  assert.match(m.id, /^[a-z0-9]{8,32}$/);
  assert.equal(m.duration, 90000);
  assert.equal(m.height, 1080);
  assert.equal(m.sort, 'harbor lights');
  assert.equal(db(s).prepare('SELECT count(*) c FROM file_items WHERE iid = ?').get(m.id).c, 2);
  assert.equal(s.probed.length, 3);
});
const db = (s) => s.db;

test('shows, seasons, episodes, doubles, dates, specials and loose files', async (t) => {
  const s = setup('show');
  t.after(s.done);
  s.put('Show (2010)/Season 1/Show - S01E01 - Pilot.mkv');
  s.put('Show (2010)/Season 1/Show - S01E02-E03.mkv');
  s.put('Show (2010)/Season 02/Show.2x01.mkv');
  s.put('Show (2010)/Specials/Show - S00E01 - Bonus.mkv');
  s.put('Daily/Daily.2020.03.04.Guest.mkv');
  s.put('Loose.mkv');
  await s.scanner.scan('l');
  const all = [...s.items.values()];
  const show = s.byTitle('Show', 'show');
  assert.equal(show.year, 2010);
  assert.equal(show.parent, null);
  const seasons = all.filter((i) => i.parent === show.id);
  assert.deepEqual(seasons.map((i) => [i.title, i.index]).sort(), [['Season 1', 1], ['Season 2', 2], ['Specials', 0]]);
  const s1 = seasons.find((i) => i.index === 1);
  const eps = all.filter((i) => i.parent === s1.id).sort((a, b) => a.index - b.index);
  assert.deepEqual(eps.map((i) => i.index), [1, 2, 3]);
  assert.equal(eps[0].title, 'Pilot');
  // double episode: two items, one file
  const rows = db(s).prepare('SELECT file FROM file_items WHERE iid IN (?, ?)').all(eps[1].id, eps[2].id);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].file, rows[1].file);
  // dates
  const daily = s.byTitle('Daily', 'show');
  const dseason = all.find((i) => i.parent === daily.id);
  assert.equal(dseason.index, 2020);
  assert.equal(all.find((i) => i.parent === dseason.id).aired, '2020-03-04');
  // loose
  const loose = s.byTitle('Loose', 'show');
  assert.equal(all.find((i) => i.parent === loose.id).title, 'Specials');
  // parents come before children
  const order = s.pushes.flatMap((p) => p.set.map((i) => i.id));
  for (const i of all) if (i.parent) assert.ok(order.indexOf(i.parent) < order.indexOf(i.id));
});

test('ids are stable across scans, and do not depend on the version or the folder', async (t) => {
  const s = setup();
  t.after(s.done);
  s.put('A/Film (2001).mkv');
  await s.scanner.scan('l');
  const id = s.byTitle('Film').id;
  s.put('B/Film (2001) 4K.mkv');
  renameSync(join(s.root, 'A'), join(s.root, 'C'));
  await s.scanner.scan('l');
  assert.equal(s.items.size, 1);
  assert.equal(s.byTitle('Film').id, id);
});

test('a rescan of an unchanged library probes and pushes nothing', async (t) => {
  const s = setup();
  t.after(s.done);
  s.put('Film (2001)/Film (2001).mkv');
  s.put('Film (2001)/Film (2001).nfo', '<movie><title>Film</title></movie>');
  await s.scanner.scan('l');
  const [probes, pushes] = [s.probed.length, s.pushes.length];
  await s.scanner.scan('l');
  assert.equal(s.probed.length, probes);
  assert.equal(s.pushes.length, pushes);
  // a changed file is probed again and its item is sent again
  s.put('Film (2001)/Film (2001).mkv', 'longer');
  utimesSync(join(s.root, 'Film (2001)/Film (2001).mkv'), 1e9, 1e9);
  await s.scanner.scan('l');
  assert.equal(s.probed.length, probes + 1);
  assert.equal(s.pushes.length, pushes + 1);
  // an edited nfo changes the item
  s.put('Film (2001)/Film (2001).nfo', '<movie><title>Renamed</title></movie>');
  await s.scanner.scan('l');
  assert.equal(s.pushes.length, pushes + 2);
  assert.ok(s.byTitle('Renamed'));
});

test('removing a file deletes its item, and a failed push is sent again', async (t) => {
  let fail = false;
  const s = setup('movie', { pushFails: () => fail });
  t.after(s.done);
  const a = s.put('A (2001).mkv');
  s.put('B (2002).mkv');
  await s.scanner.scan('l');
  assert.equal(s.items.size, 2);
  rmSync(a);
  fail = true;
  const st = await s.scanner.scan('l');
  assert.match(st.errors.join(), /push: nack/);
  assert.equal(s.items.size, 2);
  fail = false;
  await s.scanner.scan('l');
  assert.deepEqual([...s.items.values()].map((i) => i.title), ['B']);
  assert.equal(db(s).prepare('SELECT count(*) c FROM files').get().c, 1);
});

test('a vanished mount or an empty folder that had files deletes nothing', async (t) => {
  const s = setup();
  t.after(s.done);
  s.put('A (2001).mkv');
  s.put('Sub/B (2002).mkv');
  await s.scanner.scan('l');
  const away = join(s.dir, 'away');
  renameSync(s.root, away);
  let st = await s.scanner.scan('l');
  assert.match(st.errors.join(), /library kept/);
  mkdirSync(s.root); // the mountpoint is still there but empty
  st = await s.scanner.scan('l');
  assert.match(st.errors.join(), /no files found/);
  assert.equal(s.pushes.at(-1).del.length, 0);
  assert.equal(s.items.size, 2);
  assert.equal(db(s).prepare('SELECT count(*) c FROM files').get().c, 2);
  renameSync(away, join(s.dir, 'x'));
  renameSync(join(s.dir, 'x'), s.root + '2');
  rmSync(s.root, { recursive: true });
  renameSync(s.root + '2', s.root);
  st = await s.scanner.scan('l');
  assert.deepEqual(st.errors, []);
  assert.equal(s.items.size, 2);
});

test('one of two folders that is empty now keeps the whole library', async (t) => {
  const s = setup();
  t.after(s.done);
  const second = join(s.dir, 'second');
  mkdirSync(second);
  s.db.prepare('INSERT INTO paths VALUES (?, ?)').run('l', second);
  s.put('A (2001).mkv');
  writeFileSync(join(second, 'B (2002).mkv'), 'x');
  await s.scanner.scan('l');
  assert.equal(s.items.size, 2);
  rmSync(join(second, 'B (2002).mkv')); // a drive that is gone leaves an empty mountpoint
  const st = await s.scanner.scan('l');
  assert.match(st.errors.join(), /no files found/);
  assert.equal(s.pushes.at(-1).del.length, 0);
  assert.equal(s.items.size, 2);
});

test('a sound track is not a film, and a sheet of stills with the name of the film is not its poster', async (t) => {
  const s = setup('movie', { probe: async (p) => (p.includes('track') ? info({ video: null, audio: [{ index: 0, codec: 'aac', channels: 2 }] }) : info()) });
  t.after(s.done);
  const jpeg = (w, h) => { const b = Buffer.from('ffd8ffc0001108000000000301220002110103110100', 'hex'); b.writeUInt16BE(h, 7); b.writeUInt16BE(w, 9); return b; };
  s.put('A (2001)/A (2001).mkv');
  s.put('A (2001)/Audio 2 ch/A audio track.mp4');
  s.put('A (2001)/A (2001).jpg', jpeg(850, 770));
  s.put('B (2002)/B (2002).mkv');
  s.put('B (2002)/B (2002).jpg', jpeg(334, 473));
  await s.scanner.scan('l');
  assert.equal(s.items.size, 2);
  const poster = (n) => db(s).prepare("SELECT path FROM art WHERE iid = ? AND kind = 'poster'").get(s.byTitle(n).id)?.path;
  assert.match(poster('A'), /^auto:/);
  assert.equal(poster('B'), join(s.root, 'B (2002)', 'B (2002).jpg'));
});

test('a picture over 25 MiB is not used', async (t) => {
  const s = setup();
  t.after(s.done);
  s.put('A (2001).mkv');
  s.put('B (2002).mkv');
  truncateSync(s.put('A (2001)-poster.jpg'), (25 << 20) + 1); // sparse, takes no disk
  truncateSync(s.put('B (2002)-poster.jpg'), 25 << 20);
  await s.scanner.scan('l');
  const poster = (n) => db(s).prepare("SELECT path FROM art WHERE iid = ? AND kind = 'poster'").get(s.byTitle(n).id)?.path;
  assert.notEqual(poster('A'), join(s.root, 'A (2001)-poster.jpg'));
  assert.equal(poster('B'), join(s.root, 'B (2002)-poster.jpg'));
});

test('an unreadable folder keeps the files that were in it', { skip: process.getuid?.() === 0 }, async (t) => {
  const s = setup();
  t.after(() => {
    chmodSync(join(s.root, 'Locked'), 0o755);
    s.done();
  });
  s.put('A (2001).mkv');
  s.put('Locked/B (2002).mkv');
  await s.scanner.scan('l');
  chmodSync(join(s.root, 'Locked'), 0);
  const st = await s.scanner.scan('l');
  assert.match(st.errors.join(), /Locked: EACCES/);
  assert.equal(s.items.size, 2);
  assert.equal(s.pushes.at(-1).del.length, 0);
});

test('films in a folder that cannot be read keep their rating and labels', { skip: process.getuid?.() === 0 }, async (t) => {
  const s = setup();
  t.after(() => { chmodSync(join(s.root, 'Locked'), 0o755); s.done(); });
  s.put('A (2001).mkv');
  s.put('Locked/B (2002).mkv');
  s.put('Locked/B (2002).nfo', '<movie><title>Bee</title><mpaa>R</mpaa><tag>grown-ups</tag></movie>');
  s.put('Locked/B (2002)-poster.jpg');
  await s.scanner.scan('l');
  const id = s.byTitle('Bee').id;
  const tag = db(s).prepare("SELECT tag FROM art WHERE iid = ? AND kind = 'poster'").get(id).tag;
  chmodSync(join(s.root, 'Locked'), 0);
  s.put('New (2003).mkv');
  await s.scanner.scan('l');
  assert.equal(s.items.size, 3);
  assert.equal(s.items.get(id).rating, 'R');
  assert.deepEqual(s.items.get(id).labels, ['grown-ups']);
  assert.equal(db(s).prepare("SELECT tag FROM art WHERE iid = ? AND kind = 'poster'").get(id).tag, tag);
});

test('a film whose file changed and cannot be probed stays, and is looked at again', async (t) => {
  let bad = false, asked = 0;
  const s = setup('movie', { probe: async () => { asked++; if (bad) throw new Error('timed out'); return info(); } });
  t.after(s.done);
  const p = s.put('A (2001).mkv');
  await s.scanner.scan('l');
  bad = true;
  appendFileSync(p, 'more');
  const st = await s.scanner.scan('l');
  assert.match(st.errors.join(), /timed out/);
  assert.equal(s.items.size, 1);
  bad = false;
  assert.deepEqual((await s.scanner.scan('l')).errors, []);
  assert.equal(asked, 3);
});

test('a disk that does not answer deletes nothing, holds two calls at most, and is read again later', async (t) => {
  let hang = false, held = [], calls = 0;
  const stat = (...a) => (hang ? (calls++, new Promise((r) => held.push(r)).then(() => fsp.stat(...a))) : fsp.stat(...a));
  const s = setup('movie', { limit: 100, fs: { ...fsp, stat } });
  const alive = setInterval(() => {}, 1000);
  t.after(() => { clearInterval(alive); s.done(); });
  for (let i = 0; i < 9; i++) s.put(`F${i} (2001).mkv`);
  await s.scanner.scan('l');
  assert.equal(s.items.size, 9);
  hang = true;
  for (let i = 0; i < 3; i++) assert.match((await s.scanner.scan('l')).errors.join(), /does not answer, library kept/);
  assert.equal(s.items.size, 9);
  assert.equal(calls, 2);
  hang = false;
  held.forEach((r) => r());
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual((await s.scanner.scan('l')).errors, []);
});

test('an agent that was installed anew gets the library and its films again', async (t) => {
  let lost = false;
  const s = setup('movie', { have: (s) => (lost ? false : (iid) => s.items.has(iid)) });
  t.after(s.done);
  s.put('A (2001).mkv');
  await s.scanner.scan('l');
  const n = s.pushes.length;
  await s.scanner.scan('l');
  assert.equal(s.pushes.length, n);
  assert.equal(s.libs, undefined);
  lost = true;
  s.items.clear();
  await s.scanner.scan('l');
  assert.deepEqual(s.libs, [{ lid: 'l', library: { name: 'L', kind: 'movie' } }]);
  assert.equal(s.items.size, 1);
});

test('films and shows whose names are only symbols stay apart', async (t) => {
  for (const [kind, names] of [['movie', ['!!!.mkv', '???.mkv']], ['show', ['!!!/Season 1/S01E01.mkv', '???/Season 1/S01E01.mkv']]]) {
    const s = setup(kind);
    t.after(s.done);
    names.forEach((n) => s.put(n));
    await s.scanner.scan('l');
    assert.equal([...s.items.values()].filter((i) => i.kind === kind).length, 2, kind);
  }
});

test('links out of the folder are not followed, links inside are, and broken ones are ignored', async (t) => {
  const s = setup();
  t.after(s.done);
  const outside = join(s.dir, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'Secret (2000).mkv'), 'x');
  s.put('Real/Real (2001).mkv');
  symlinkSync(outside, join(s.root, 'Out'));
  symlinkSync(join(outside, 'Secret (2000).mkv'), join(s.root, 'Link (2000).mkv'));
  symlinkSync(join(s.root, 'Real'), join(s.root, 'Alias'));
  symlinkSync(s.root, join(s.root, 'Real', 'Loop'));
  symlinkSync(join(s.root, 'missing'), join(s.root, 'Broken.mkv'));
  const st = await s.scanner.scan('l');
  assert.deepEqual(st.errors.sort(), ['Link (2000).mkv', 'Out'].map((n) => `${n}: a link out of the library folder, not followed`));
  assert.deepEqual([...s.items.values()].map((i) => i.title), ['Real']);
  assert.equal(db(s).prepare('SELECT count(*) c FROM files').get().c, 1);
});

test('a file that fails to probe or changes during the scan is an error, not an item', async (t) => {
  let moved = 0;
  const s = setup('movie', {
    probe: async (p) => {
      if (p.includes('Bad')) throw new Error('moov atom not found');
      if (p.includes('Moving') && !moved++) appendFileSync(p, 'more');
      return info();
    },
  });
  t.after(s.done);
  s.put('Good (2001).mkv');
  s.put('Bad (2002).mkv');
  s.put('Moving (2003).mkv');
  const st = await s.scanner.scan('l');
  assert.deepEqual([...s.items.values()].map((i) => i.title), ['Good']);
  assert.equal(st.errors.length, 2);
  assert.match(st.errors.join(), /moov atom/);
  assert.match(st.errors.join(), /changed while scanning/);
  // they are tried again, and the moving one is stable now
  await s.scanner.scan('l');
  assert.deepEqual([...s.items.values()].map((i) => i.title).sort(), ['Good', 'Moving']);
});

test('at most four files are probed at once', async (t) => {
  let now = 0;
  let max = 0;
  const s = setup('movie', {
    probe: async () => {
      max = Math.max(max, ++now);
      await new Promise((r) => setTimeout(r, 5));
      now--;
      return info();
    },
  });
  t.after(s.done);
  for (let i = 0; i < 30; i++) s.put(`F${i} (2001).mkv`);
  await s.scanner.scan('l');
  assert.equal(max, 4);
});

test('metadata: NFO first, then names, then embedded tags, whose title is junk too often', async (t) => {
  const s = setup('movie', {
    probe: async (p) => info(p.includes('Tagged') ? { tags: { title: 'Tag Title', date: '2004-01-01', description: 'from tags', genre: 'Drama; Comedy' } } : {}),
  });
  t.after(s.done);
  s.put('Full (2001)/Full (2001).mkv');
  s.put('Full (2001)/Full (2001).nfo', '<movie><title>Nfo Title</title><year>2002</year><mpaa>Rated R</mpaa><genre>Horror</genre><tag>gory</tag></movie>');
  s.put('Tagged (2001).mkv');
  s.put('Named (2005).mkv');
  s.put('Wrong (2006).mkv');
  s.put('Wrong (2006).nfo', '<tvshow><title>Not a movie</title></tvshow>');
  s.put('Folder (2007)/movie.nfo', '<movie><title>Folder Nfo</title></movie>');
  s.put('Folder (2007)/x.mkv');
  await s.scanner.scan('l');
  const full = s.byTitle('Nfo Title');
  assert.deepEqual([full.year, full.rating, full.genres, full.labels], [2002, 'PG' && 'R', ['Horror'], ['gory']]);
  const tagged = s.byTitle('Tagged');
  assert.deepEqual([tagged.year, tagged.summary, tagged.genres], [2001, 'from tags', ['Drama', 'Comedy']]);
  assert.equal(s.byTitle('Named').year, 2005);
  assert.ok(s.byTitle('Wrong'));
  assert.ok(s.byTitle('Folder Nfo'));
});

test('the copies of a film or an episode have the strictest rating and all labels', async (t) => {
  const s = setup();
  t.after(s.done);
  const nfo = (r, ...tags) => `<movie><title>T</title><mpaa>${r}</mpaa>${tags.map((x) => `<tag>${x}</tag>`).join('')}</movie>`;
  for (const [film, a, b] of [['A', nfo('PG-13', 'x'), nfo('NC-17', 'x', 'adult')], ['B', nfo('PG'), nfo('Unrated')], ['C', nfo('PG'), nfo('')], ['D', nfo('PG'), null]]) {
    s.put(`${film} (2001) - 1.mkv`);
    s.put(`${film} (2001) - 1.nfo`, a.replace('>T<', `>${film}<`));
    s.put(`${film} (2001) - 2.mkv`);
    if (b) s.put(`${film} (2001) - 2.nfo`, b);
  }
  await s.scanner.scan('l');
  assert.equal(s.items.size, 4);
  assert.deepEqual([s.byTitle('A').rating, s.byTitle('A').labels], ['NC-17', ['x', 'adult']]);
  assert.equal(ageOf(s.byTitle('B').rating), null); // one part is unknown, so all of it is
  assert.equal(s.byTitle('C').rating, 'PG');
  assert.equal(s.byTitle('D').rating, 'PG');

  const e = setup('show');
  t.after(e.done);
  const ep = (r) => `<episodedetails><title>E</title><mpaa>${r}</mpaa></episodedetails>`;
  e.put('Show/Show S01E01 720p.mkv');
  e.put('Show/Show S01E01 720p.nfo', ep('TV-PG'));
  e.put('Show/Show S01E01 uncut.mkv');
  e.put('Show/Show S01E01 uncut.nfo', ep('TV-MA'));
  await e.scanner.scan('l');
  assert.equal(e.byTitle('E').rating, 'TV-MA');
});

test('a folder with several films lends its name to none of the others, and they are as strict as its NFO', async (t) => {
  const s = setup();
  t.after(s.done);
  for (const n of ['Saga', 'Saga 2', 'Elsewhere']) s.put(`Saga (1999)/${n}.mkv`);
  s.put('Saga (1999)/movie.nfo', '<movie><title>Saga</title><mpaa>G</mpaa></movie>');
  s.put('Film (2001)/flm-cd1.mkv');
  s.put('Film (2001)/flm-cd2.mkv');
  s.put('Gore (2010)/Gore.mkv');
  s.put('Gore (2010)/Gag Reel.mkv');
  s.put('Gore (2010)/movie.nfo', '<movie><title>Gore</title><mpaa>R</mpaa><tag>gore</tag></movie>');
  s.put('Gore (2010)/poster.jpg');
  await s.scanner.scan('l');
  assert.deepEqual([...s.items.values()].map((i) => [i.title, i.year, i.rating]).sort(),
    [['Elsewhere', null, 'NR / G'], ['Film', 2001, null], ['Gag Reel', null, 'NR / R'], ['Gore', 2010, 'R'], ['Saga 2', null, 'NR / G'], ['Saga', 1999, 'G']]);
  assert.equal(ageOf('NR / G'), null);
  assert.deepEqual([s.byTitle('Gore').labels, s.byTitle('Gag Reel').labels], [['gore'], ['gore']]);
  const poster = (n) => s.db.prepare("SELECT path FROM art WHERE iid = ? AND kind = 'poster'").get(s.byTitle(n).id).path;
  assert.match(poster('Gore'), /poster\.jpg$/);
  assert.match(poster('Gag Reel'), /^auto:/);
});

test('a library that is removed during its scan leaves nothing behind', async (t) => {
  let s;
  const drop = () => ['libraries', 'paths', 'files', 'pushed'].forEach((n) => s.db.prepare(`DELETE FROM ${n} WHERE lid = 'l'`).run());
  s = setup('movie', { probe: async () => (drop(), info()) });
  t.after(s.done);
  s.put('A (2001).mkv');
  const st = await s.scanner.scan('l');
  assert.deepEqual(st.errors, []);
  assert.equal(s.db.prepare('SELECT count(*) c FROM files').get().c, 0);
  assert.equal(s.pushes.length, 0);
});

test('a folder that moves to another library brings its films there', async (t) => {
  const s = setup();
  t.after(s.done);
  s.put('a/A (2001).mkv');
  s.put('b/B (2001).mkv');
  await s.scanner.scan('l');
  s.db.prepare("INSERT INTO libraries VALUES ('n', 'N', 'movie')").run();
  s.db.prepare("DELETE FROM paths").run();
  s.db.prepare("INSERT INTO paths VALUES ('n', ?), ('l', ?)").run(join(s.root, 'a'), join(s.root, 'b'));
  await s.scanner.scan('n');
  assert.ok([...s.items.values()].some((i) => i.title === 'A' && i.lib === 'n'));
  await s.scanner.scan('l');
  assert.deepEqual(s.db.prepare('SELECT f.lid, count(i.iid) n FROM files f LEFT JOIN file_items i ON i.file = f.id GROUP BY f.id ORDER BY f.lid').all().map((r) => [r.lid, r.n]), [['l', 1], ['n', 1]]);
});

test('artwork: files beside the media, with an automatic fallback', async (t) => {
  const s = setup('show');
  t.after(s.done);
  s.put('Show/tvshow.nfo', '<tvshow><title>Show Name</title><plot>About</plot></tvshow>');
  s.put('Show/poster.jpg', 'img');
  s.put('Show/fanart.png', 'img');
  s.put('Show/season01-poster.jpg', 'img');
  s.put('Show/Season 1/Show - S01E01.mkv');
  s.put('Show/Season 1/Show - S01E01-thumb.jpg', 'img');
  s.put('Show/Season 2/Show - S02E01.mkv');
  await s.scanner.scan('l');
  const all = [...s.items.values()];
  const show = s.byTitle('Show Name', 'show');
  assert.equal(show.summary, 'About');
  assert.deepEqual(Object.keys(show.art).sort(), ['backdrop', 'poster']);
  const art = (iid, kind) => db(s).prepare('SELECT * FROM art WHERE iid = ? AND kind = ?').get(iid, kind);
  assert.equal(art(show.id, 'poster').path, join(s.root, 'Show', 'poster.jpg'));
  assert.match(show.art.poster, /^[0-9a-f]{12}$/);
  const s1 = all.find((i) => i.title === 'Season 1');
  assert.equal(art(s1.id, 'poster').path, join(s.root, 'Show', 'season01-poster.jpg'));
  const e1 = all.find((i) => i.parent === s1.id);
  assert.equal(art(e1.id, 'thumb').path, join(s.root, 'Show', 'Season 1', 'Show - S01E01-thumb.jpg'));
  const s2 = all.find((i) => i.title === 'Season 2');
  const e2 = all.find((i) => i.parent === s2.id);
  assert.match(art(e2.id, 'thumb').path, /^auto:/);
  assert.equal(s2.art.poster, e2.art.thumb);
});

test('subtitle files beside a video are recorded', async (t) => {
  const s = setup();
  t.after(s.done);
  s.put('Film (2001)/Film (2001).mkv');
  s.put('Film (2001)/Film (2001).en.srt');
  s.put('Film (2001)/Film (2001).deu.forced.ass');
  s.put('Film (2001)/Other.srt');
  await s.scanner.scan('l');
  const subs = JSON.parse(db(s).prepare('SELECT subs FROM files').get().subs);
  assert.deepEqual(subs.map((x) => [x.path, x.lang, x.forced, x.kind]), [['Film (2001).deu.forced.ass', 'deu', true, 'text'], ['Film (2001).en.srt', 'en', false, 'text']]);
});

test('a pushed list has at most 200 items a poke', async (t) => {
  const s = setup();
  t.after(s.done);
  for (let i = 0; i < 450; i++) s.put(`F${i} (2001).mkv`);
  await s.scanner.scan('l');
  assert.deepEqual(s.pushes.map((p) => p.set.length), [200, 200, 50]);
});

test('a scan with nothing new also tells that it began', async (t) => {
  const s = setup();
  t.after(s.done);
  s.put('Harbor Lights (2001).mkv');
  await s.scanner.scan('l');
  const seen = [];
  s.scanner.on('scan', (e) => seen.push([e.running, e.lid]));
  await s.scanner.scan('l');
  assert.deepEqual(seen, [[true, 'l'], [false, 'l']]);
});

test('stop ends a running scan and refuses new ones', async (t) => {
  const s = setup('movie', { probe: async () => (await new Promise((r) => setTimeout(r, 20)), info()) });
  t.after(s.done);
  for (let i = 0; i < 100; i++) s.put(`F${i} (2001).mkv`);
  const p = s.scanner.scan('l');
  await new Promise((r) => setTimeout(r, 50));
  await s.scanner.stop();
  const st = await p;
  assert.equal(st.running, false);
  assert.equal(s.pushes.length, 0);
  assert.equal(s.scanner.status().running, false);
});

test('5000 files scan in seconds, and a rescan is quick', async (t) => {
  const s = setup();
  t.after(s.done);
  for (let d = 0; d < 50; d++) for (let i = 0; i < 100; i++) s.put(`Dir${d}/Film ${d}-${i} (${1950 + (i % 70)}).mkv`, '');
  let t0 = Date.now();
  let st = await s.scanner.scan('l');
  const first = Date.now() - t0;
  assert.deepEqual(st.errors, []);
  assert.equal(s.items.size, 5000);
  t0 = Date.now();
  const pushes = s.pushes.length;
  await s.scanner.scan('l');
  const second = Date.now() - t0;
  assert.equal(s.pushes.length, pushes);
  assert.ok(first < 10000, `first scan ${first} ms`);
  assert.ok(second < 3000, `rescan ${second} ms`);
});

test('added is when a file was first seen, and a show takes its newest episode', async (t) => {
  const s = setup('show', { have: (s) => (id) => s.items.get(id) ?? null });
  t.after(s.done);
  const old = new Date('2001-02-03T00:00:00Z');
  const a = s.put('Show/Season 1/Show S01E01.mkv');
  utimesSync(a, old, old);
  await s.scanner.scan('l');
  assert.equal(s.byTitle('Show', 'show').added, old.getTime()); // a first scan uses the file time
  const before = Date.now();
  const b = s.put('Show/Season 1/Show S01E02.mkv');
  utimesSync(b, old, old); // an old file that is only now copied in
  await s.scanner.scan('l');
  assert.equal(s.byTitle('Episode 1').added, old.getTime());
  assert.ok(s.byTitle('Episode 2').added >= before);
  assert.equal(s.byTitle('Season 1').added, s.byTitle('Episode 2').added);
  assert.equal(s.byTitle('Show', 'show').added, s.byTitle('Episode 2').added);
});

test('a file that moves keeps the date it was added', async (t) => {
  const s = setup();
  t.after(s.done);
  const old = new Date('2001-02-03T00:00:00Z');
  const from = s.put('Harbor Lights (2001).mkv');
  utimesSync(from, old, old);
  await s.scanner.scan('l');
  rmSync(from);
  utimesSync(s.put('Harbor Lights (2001)/Harbor Lights (2001).mkv'), old, old);
  await s.scanner.scan('l');
  assert.equal(s.byTitle('Harbor Lights').added, old.getTime());
});

test('a file dated before 1970 counts as added at 0, since the ship takes no negative number', async (t) => {
  const old = new Date('1965-02-03T00:00:00Z');
  for (const [s, f, title] of [[setup(), 'Harbor Lights (1965).mkv', 'Harbor Lights'], [music(), 'Ann/One/01 Song.flac', 'Song']]) {
    t.after(s.done);
    utimesSync(s.put(f), old, old);
    await s.scanner.scan('l');
    assert.equal(s.byTitle(title).added, 0);
    assert.ok([...s.items.values()].every((i) => i.added >= 0));
  }
});

test('a first scan that was cut off, and a folder that was away for a while, do not make old films new', async (t) => {
  const old = new Date('2005-01-01T00:00:00Z');
  let n = 0, s;
  const probe = async () => { if (++n === 150) s.scanner.stop(); return info(); };
  s = setup('movie', { probe });
  t.after(s.done);
  for (let i = 0; i < 300; i++) utimesSync(s.put(`${i % 2 ? 'A' : 'B'}/Film ${i} (1950).mkv`, 'x'.repeat(i + 1)), old, old);
  await s.scanner.scan('l').catch(() => {});
  assert.ok(s.db.prepare('SELECT count(*) AS n FROM files').get().n < 300);
  // the gateway starts again
  const items = new Map();
  const two = new Scanner({
    db: s.db, probe: async () => info(), keyframes: async () => [0],
    push: async (a) => { if (!a.library) { a.set.forEach((i) => items.set(i.id, i)); a.del.forEach((i) => items.delete(i)); } },
  });
  const dates = () => [...new Set([...items.values()].map((i) => i.added))];
  await two.scan('l');
  assert.equal(items.size, 300);
  assert.deepEqual(dates(), [old.getTime()]);
  renameSync(join(s.root, 'B'), join(s.dir, 'away'));
  await two.scan('l');
  assert.equal(items.size, 150);
  renameSync(join(s.dir, 'away'), join(s.root, 'B'));
  await two.scan('l');
  assert.equal(items.size, 300);
  assert.deepEqual(dates(), [old.getTime()]);
  // a better copy under another name is the same film
  rmSync(join(s.root, 'A/Film 1 (1950).mkv'));
  s.put('A/Film 1 (1950) 2160p.mkv', 'better'.repeat(200));
  await two.scan('l');
  assert.equal(items.size, 300);
  assert.deepEqual(dates(), [old.getTime()]);
  // what comes after that is new
  utimesSync(s.put('A/Late (1950).mkv', 'late'.repeat(200)), old, old);
  await two.scan('l');
  assert.ok([...items.values()].find((i) => i.title === 'Late').added > old.getTime());
});

test('accents are dropped from sort keys and ids, not split into words', async (t) => {
  const s = setup();
  t.after(s.done);
  s.put('Amélie (2001).mkv');
  await s.scanner.scan('l');
  assert.equal(s.byTitle('Amélie').sort, 'amelie');
});

test('a keyframe probe that runs out of time is killed, and the file is still offered', async (t) => {
  let killed = 0;
  const s = setup('movie', {
    limit: 40,
    keyframes: (p, i, sig) => new Promise((_, rej) => sig.addEventListener('abort', () => { killed++; rej(new Error('aborted')); })),
  });
  t.after(s.done);
  s.put('Film (2001).mkv');
  const st = await s.scanner.scan('l');
  assert.equal(killed, 1);
  assert.deepEqual(st.errors, []);
  assert.equal(s.byTitle('Film').duration, 90000);
  assert.equal(s.db.prepare('SELECT keyframes, error FROM files').get().keyframes, null); // so it is transcoded until it works
  await s.scanner.scan('l');
  assert.equal(killed, 2, 'the next scan tries the keyframes again');
});

test('F29 keyframes that failed once are read at a later scan', async (t) => {
  let calls = 0;
  const s = setup('movie', { keyframes: async () => { if (++calls === 1) throw new Error('slow disk'); return [0, 5000]; } });
  t.after(s.done);
  s.put('Film (2001).mkv');
  await s.scanner.scan('l');
  assert.equal(s.db.prepare('SELECT keyframes FROM files').get().keyframes, null);
  await s.scanner.scan('l');
  assert.equal(calls, 2);
  assert.equal(s.db.prepare('SELECT keyframes FROM files').get().keyframes, '[0,5000]');
  await s.scanner.scan('l');
  assert.equal(calls, 2, 'and then left alone');
});

test('F29 a film whose keyframes nobody needs is read once', async (t) => {
  let probes = 0;
  const info = { container: 'avi', duration: 6e6, size: 0, bitrate: 0, video: { index: 0, codec: 'mpeg4' }, audio: [], subs: [], chapters: [] };
  const s = setup('movie', { probe: async () => { probes++; return info; }, keyframes: async () => assert.fail('not wanted') });
  t.after(s.done);
  s.put('Old (1999).avi');
  await s.scanner.scan('l');
  await s.scanner.scan('l');
  assert.equal(probes, 1);
});

test('a probe that runs out of time is told to stop', async (t) => {
  let sig;
  const s = setup('movie', { limit: 40, probe: (p, x) => { sig = x; return new Promise(() => {}); } });
  t.after(s.done);
  s.put('Film (2001).mkv');
  const st = await s.scanner.scan('l');
  assert.ok(sig.aborted);
  assert.match(st.errors[0], /timed out/);
});

test('a film whose end is slow to read is still added', async (t) => {
  const bin = mkdtempSync(join(tmpdir(), 'kinora-bin-'));
  writeFileSync(join(bin, 'ffprobe'), `#!/bin/sh
case "$*" in
  *show_streams*) echo '{"format":{"format_name":"avi","duration":"7200"},"streams":[{"index":0,"codec_type":"video","codec_name":"mpeg4","width":640,"height":480,"avg_frame_rate":"24/1"}]}';;
  *) exec sleep 20;;
esac
`, { mode: 0o755 });
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  const s = setup('movie', { limit: 1500, probe: undefined });
  t.after(() => { process.env.PATH = path; rmSync(bin, { recursive: true }); return s.done(); });
  s.put('Big Film (2001).avi');
  const st = await s.scanner.scan('l');
  assert.deepEqual(st.errors, []);
  assert.equal(JSON.parse(s.db.prepare('SELECT info FROM files').get().info).duration, 7200000);
});

// ---------- music ----------
// tags: relative path -> tags of that file. A test changes the map and the file to rescan.
function music(tags = {}, extra = {}) {
  const s = setup('music', {
    probe: async (p) => {
      const rel = p.slice(s.root.length + 1);
      return { container: 'flac', duration: 24000, size: 0, bitrate: 0, video: null, audio: [{ index: 0, codec: 'flac', channels: 2 }], subs: [], chapters: [], tags: tags[rel], ...extra[rel] };
    },
    keyframes: async () => { throw new Error('music has no keyframes'); },
  });
  s.tags = tags;
  s.of = (kind) => [...s.items.values()].filter((i) => i.kind === kind);
  s.kids = (i) => [...s.items.values()].filter((k) => k.parent === i.id).sort((a, b) => (a.sort < b.sort ? -1 : 1));
  return s;
}

test('music from the path alone: artist, album, two discs, order', async (t) => {
  const s = music();
  t.after(s.done);
  s.put('Aurora/Glass (2019)/CD2/01 - Wind.flac');
  s.put('Aurora/Glass (2019)/CD1/02 - Shadow.flac');
  s.put('Aurora/Glass (2019)/CD1/01 - Light.flac');
  s.put('Aurora/Glass (2019)/cover.jpg');
  s.put('Aurora/Glass (2019)/movie.mkv');
  const st = await s.scanner.scan('l');
  assert.deepEqual(st.errors, []);
  const [ar] = s.of('artist');
  const [al] = s.of('album');
  assert.equal(s.items.size, 5);
  assert.deepEqual([ar.title, ar.parent, ar.index, ar.height, ar.lib], ['Aurora', null, null, 0, 'l']);
  assert.deepEqual([al.title, al.year, al.parent, al.index, al.sort, al.duration, al.height], ['Glass', 2019, ar.id, null, '2019 glass', 72000, 0]);
  const ts = s.kids(al);
  assert.deepEqual(ts.map((x) => [x.title, x.index, x.duration]), [['Light', 1, 24000], ['Shadow', 2, 24000], ['Wind', 1, 24000]]);
  assert.match(ts[0].sort, /^0001 0001 /);
  assert.match(ts[2].sort, /^0002 0001 /);
  assert.deepEqual(ts.map((x) => x.kind), ['track', 'track', 'track']);
  assert.ok(al.art.poster && ar.art.poster === al.art.poster);
  assert.deepEqual(ts[0].art, {});
  // parents come before children in a push
  assert.deepEqual(s.pushes[0].set.map((i) => i.kind), ['artist', 'album', 'track', 'track', 'track']);
  assert.equal(s.db.prepare('SELECT count(*) c FROM file_items').get().c, 3);
});

test('tags win over the path, and bad tags are tamed', async (t) => {
  const s = music({
    'x/y/01.flac': { title: 'T\u0007it\nle', artist: 'Ann', albumArtist: 'Ann', album: 'Real Album', track: '3/12', disc: '2/2', date: '2001-05-04', genre: 'Rock; Pop', publisher: 'Lab' },
    'x/y/02.flac': { title: 'Z'.repeat(5000), artist: 'Ann', albumArtist: 'Ann', album: 'Real Album', track: '99999999999', disc: 'junk', date: 'unknown' },
    'x/y/03.flac': { artist: 'Ann', album: 'Real Album', track: 'abc' },
  });
  t.after(s.done);
  s.put('x/y/01.flac');
  s.put('x/y/02.flac');
  s.put('x/y/03.flac');
  assert.deepEqual((await s.scanner.scan('l')).errors, []);
  const al = s.of('album')[0];
  assert.deepEqual([s.of('artist')[0].title, al.title, al.year, al.studio, al.genres], ['Ann', 'Real Album', 2001, 'Lab', ['Rock', 'Pop']]);
  const ts = Object.fromEntries(s.kids(al).map((x) => [x.title.slice(0, 5), x]));
  assert.equal(ts['T it ']?.index, 3);
  assert.match(ts['T it '].sort, /^0002 0003 /);
  assert.equal(ts.ZZZZZ.title.length, 200);
  assert.equal(ts.ZZZZZ.index, 2); // the number in the tag is too big, so the file name's is used
  assert.match(ts.ZZZZZ.sort, /^0001 0002 /);
  assert.equal(ts['03'].index, 3); // the title and number come from the file name when the tag is junk
});

test('ids are stable, and a change in another album does not move them', async (t) => {
  const s = music({
    'A/One/01.flac': { title: 'a1', artist: 'A', album: 'One', track: '1' },
    'B/Two/01.flac': { title: 'b1', artist: 'B', album: 'Two', track: '1' },
  });
  t.after(s.done);
  s.put('A/One/01.flac');
  s.put('B/Two/01.flac');
  await s.scanner.scan('l');
  const before = new Map([...s.items].map(([k, v]) => [v.title, k]));
  s.pushes.length = 0;
  await s.scanner.scan('l');
  assert.equal(s.pushes.length, 0); // nothing changed, nothing sent
  s.tags['B/Two/01.flac'] = { title: 'b1', artist: 'Other', album: 'Two', track: '1', date: '1990' };
  s.put('B/Two/01.flac', 'changed');
  await s.scanner.scan('l');
  for (const k of ['A', 'One', 'a1']) assert.equal(s.byTitle(k)?.id, before.get(k));
  assert.equal(s.byTitle('B'), undefined); // the artist of the album moved
  assert.equal(s.byTitle('Other', 'artist').kind, 'artist');
});

test('one title by two artists, a compilation, and the album artist', async (t) => {
  const s = music({
    'p/Hits/01.flac': { title: 'p1', artist: 'Pat', album: 'Hits' },
    'q/Hits/01.flac': { title: 'q1', artist: 'Quin', album: 'Hits' },
    'v/Mix/01.flac': { title: 'm1', artist: 'Pat', album: 'Mix' },
    'v/Mix/02.flac': { title: 'm2', artist: 'Quin', album: 'Mix' },
    'w/Duets/01.flac': { title: 'd1', artist: 'Pat', albumArtist: 'Wen', album: 'Duets' },
    'w/Duets/02.flac': { title: 'd2', artist: 'Wen', album: 'Duets' },
  });
  t.after(s.done);
  for (const k of Object.keys(s.tags)) s.put(k);
  await s.scanner.scan('l');
  const hits = s.of('album').filter((a) => a.title === 'Hits');
  assert.equal(hits.length, 2);
  assert.notEqual(hits[0].id, hits[1].id);
  assert.notEqual(hits[0].parent, hits[1].parent);
  const mix = s.byTitle('Mix');
  assert.equal(s.items.get(mix.parent).title, 'Various Artists');
  assert.deepEqual(s.byTitle('m1').people, [{ name: 'Pat', role: '', job: 'artist' }]);
  assert.equal(s.items.get(s.byTitle('Duets').parent).title, 'Wen');
  assert.deepEqual(s.byTitle('d1').people, [{ name: 'Pat', role: '', job: 'artist' }]);
  assert.deepEqual(s.byTitle('d2').people, []);
  assert.deepEqual(s.byTitle('p1').people, []);
});

test('two songs with one number stay two, and two files of one song are one', async (t) => {
  const s = music({
    'a/b/01 - Same.flac': { title: 'Same', artist: 'A', album: 'B', track: '1' },
    'a/b/01 - Other.flac': { title: 'Other', artist: 'A', album: 'B', track: '1' },
    'a/b/01 - Same.mp3': { title: 'Same', artist: 'A', album: 'B', track: '1' },
  });
  t.after(s.done);
  for (const k of Object.keys(s.tags)) s.put(k);
  await s.scanner.scan('l');
  assert.deepEqual(s.of('track').map((x) => x.title).sort(), ['Other', 'Same']);
  const same = s.byTitle('Same');
  assert.equal(s.db.prepare('SELECT count(*) c FROM file_items WHERE iid = ?').get(same.id).c, 2);
});

test('a file with nothing is filed, never lost', async (t) => {
  const s = music();
  t.after(s.done);
  s.put('Untagged.wav');
  s.put('Sample.mp3');
  s.put('Other/Extras/Song.mp3');
  await s.scanner.scan('l');
  assert.deepEqual(s.of('artist').map((x) => x.title).sort(), ['Other', 'Unknown Artist']);
  assert.deepEqual(s.of('album').map((x) => x.title).sort(), ['Extras', 'Unknown Album']);
  assert.deepEqual(s.of('track').map((x) => x.title).sort(), ['Sample', 'Song', 'Untagged']);
});

test('a file that changes album, and the last track, take the empty album and artist with them', async (t) => {
  const s = music({
    'a/b/01.flac': { title: 't1', artist: 'A', album: 'B', track: '1' },
    'a/b/02.flac': { title: 't2', artist: 'A', album: 'B', track: '2' },
  });
  t.after(s.done);
  s.put('a/b/01.flac');
  const two = s.put('a/b/02.flac');
  await s.scanner.scan('l');
  s.tags['a/b/02.flac'] = { title: 't2', artist: 'C', album: 'D', track: '2' };
  s.put('a/b/02.flac', 'moved');
  await s.scanner.scan('l');
  assert.deepEqual(s.of('album').map((x) => x.title).sort(), ['B', 'D']);
  assert.equal(s.items.get(s.byTitle('t2').parent).title, 'D');
  assert.equal(s.kids(s.byTitle('B')).length, 1);
  rmSync(two);
  rmSync(join(s.root, 'a/b/01.flac'));
  s.put('keep.mp3');
  await s.scanner.scan('l');
  assert.deepEqual([...s.items.values()].map((x) => x.kind).sort(), ['album', 'artist', 'track']);
  assert.equal(s.byTitle('keep').kind, 'track');
  assert.equal(s.db.prepare('SELECT count(*) c FROM pushed').get().c, 3);
});

test('pictures: beside the files, inside the first track, and none to make up', async (t) => {
  const s = music({
    'Ann/One/01.flac': { title: 'a', artist: 'Ann', album: 'One', date: '2000' },
    'Ann/Two/01.flac': { title: 'b', artist: 'Ann', album: 'Two', date: '2010' },
    'Ann/Three/01.flac': { title: 'c', artist: 'Ann', album: 'Three', date: '2020' },
    'Bob/Solo/01.flac': { title: 'd', artist: 'Bob', album: 'Solo' },
  }, { 'Ann/One/01.flac': { picture: true }, 'Ann/Two/01.flac': { picture: true }, 'Ann/Two/02.flac': { picture: true } });
  t.after(s.done);
  for (const k of Object.keys(s.tags)) s.put(k);
  s.put('Ann/One/folder.jpg');
  s.put('Ann/Two/FRONT.PNG', 'png');
  await s.scanner.scan('l');
  const art = (iid) => s.db.prepare('SELECT path FROM art WHERE iid = ?').all(iid).map((r) => r.path.slice(s.root.length));
  assert.deepEqual(art(s.byTitle('One').id), ['/Ann/One/folder.jpg']);
  assert.deepEqual(art(s.byTitle('Two').id), ['/Ann/Two/FRONT.PNG']);
  assert.deepEqual(art(s.byTitle('Three').id), []);
  assert.deepEqual(s.byTitle('Three').art, {});
  assert.deepEqual(art(s.byTitle('Solo').id), []);
  assert.equal(s.byTitle('Ann').art.poster, s.byTitle('Two').art.poster); // the newest album that has a picture
  assert.deepEqual(s.byTitle('Bob').art, {});
  // inside the file, only when the probe saw one
  const s2 = music({ 'a/b/01.flac': { title: 't', artist: 'a', album: 'b' } }, { 'a/b/01.flac': { picture: true } });
  t.after(s2.done);
  s2.put('a/b/01.flac');
  s2.put('cover.jpg'); // the library root is not an album folder
  await s2.scanner.scan('l');
  assert.match(s2.db.prepare('SELECT path FROM art WHERE iid = ?').get(s2.byTitle('b').id).path, /^auto:.*01\.flac$/);
});

test('an artist folder holds the artist picture, and an album.nfo can rate the album', async (t) => {
  const s = music({ 'Ann/One (1999)/01.flac': { title: 'a', artist: 'Ann', album: 'One' } });
  t.after(s.done);
  s.put('Ann/One (1999)/01.flac');
  s.put('Ann/artist.jpg');
  s.put('Ann/One (1999)/album.nfo', '<album><title>One</title><mpaa>R</mpaa></album>');
  await s.scanner.scan('l');
  assert.equal(s.db.prepare('SELECT path FROM art WHERE iid = ?').get(s.byTitle('Ann').id).path, join(s.root, 'Ann/artist.jpg'));
  assert.equal(s.byTitle('One').rating, 'R');
  assert.equal(s.byTitle('a').rating, null);
  assert.equal(s.byTitle('Ann').rating, null);
});

test('music libraries skip video, film libraries skip sound', async (t) => {
  const s = music();
  t.after(s.done);
  s.put('Film (2001).mkv');
  s.put('A/B/01 - x.opus');
  await s.scanner.scan('l');
  assert.deepEqual(s.of('track').map((x) => x.title), ['x']);
  assert.equal(s.items.size, 3);
  const f = setup();
  t.after(f.done);
  f.put('Song.flac');
  f.put('Film (2001).mkv');
  await f.scanner.scan('l');
  assert.deepEqual([...f.items.values()].map((x) => x.title), ['Film']);
});

test('a music file with moving pictures is sound, one with no sound is an error, and a cut title is whole text', async (t) => {
  const video = { index: 0, codec: 'h264', width: 178, height: 100 };
  const s = music({ 'A/B/01.m4b': { title: `${'x'.repeat(199)}\u{1F3B5}` } }, { 'A/B/01.m4b': { video }, 'A/B/02.m4a': { video, audio: [] } });
  t.after(s.done);
  s.put('A/B/01.m4b');
  s.put('A/B/02.m4a');
  const st = await s.scanner.scan('l');
  assert.equal(st.errors.length, 1);
  assert.match(st.errors[0], /02\.m4a: no sound/);
  assert.equal(JSON.parse(s.db.prepare("SELECT info FROM files WHERE path LIKE '%01.m4b'").get().info).video, null);
  assert.equal(s.of('track').length, 1);
  assert.ok(s.of('track')[0].title.isWellFormed());
});

test('names that are only symbols stay apart', async (t) => {
  const s = music({
    'x/a/01.flac': { title: '1', artist: '!!!', album: '???', albumArtist: '!!!' },
    'x/b/01.flac': { title: '2', artist: '÷', album: '???', albumArtist: '÷' },
  });
  t.after(s.done);
  for (const k of Object.keys(s.tags)) s.put(k);
  await s.scanner.scan('l');
  assert.equal(s.of('artist').length, 2);
  assert.equal(s.of('album').length, 2);
});

test('a scan that failed outside a library does not end the later ones', async (t) => {
  const s = setup();
  t.after(s.done);
  s.put('Film (2000).mkv');
  s.scanner.once('scan', () => { throw new Error('database is locked'); });
  await assert.rejects(s.scanner.scan());
  await s.scanner.scan();
  assert.equal(s.items.size, 1);
});

test('F37 an unreadable nfo file keeps the rating and labels', { skip: process.getuid?.() === 0 }, async (t) => {
  const s = setup();
  const nfo = join(s.root, 'B (2002).nfo');
  t.after(() => { chmodSync(nfo, 0o644); s.done(); });
  s.put('B (2002).mkv');
  s.put('B (2002).nfo', '<movie><title>Bee</title><mpaa>R</mpaa><tag>gore</tag></movie>');
  await s.scanner.scan('l');
  const id = s.byTitle('Bee').id;
  chmodSync(nfo, 0);
  s.put('New (2003).mkv');
  await s.scanner.scan('l');
  assert.equal(s.items.get(id).rating, 'R');
  assert.deepEqual(s.items.get(id).labels, ['gore']);
});

test('shows that an older gateway took for one are all as hidden as that one was', async (t) => {
  let up = false;
  const edits = new Map(), s = setup('show', { soon: 5, have: (s) => (up ? (id) => (s.items.has(id) ? { ...s.items.get(id), ...edits.get(id) } : null) : null) });
  t.after(s.done);
  const files = ['Amber', 'Birch'].map((n) => `Shows/${n}/Season 1/${n} - S01E01.mkv`);
  for (const f of files) s.put(f);
  s.put('Shows/Birch/tvshow.nfo', '<tvshow><title>Birch</title><mpaa>TV-G</mpaa></tvshow>');
  const old = ['s|shows|', 'n|shows||1', 'e|shows||1|e1'].map((k) => createHash('sha256').update(`l\0${k}`).digest('hex').slice(0, 16));
  old.forEach((id, n) => {
    s.db.prepare("INSERT INTO pushed (iid, lid, hash) VALUES (?, 'l', 'old')").run(id);
    s.items.set(id, { id, lib: 'l', kind: ['show', 'season', 'episode'][n], parent: old[n - 1] ?? null, title: 'old', rating: null, labels: [] });
    edits.set(id, { labels: [`no${n}`], ...(n === 0 && { rating: 'R' }) });
  });
  const labels = () => ['Amber', 'Birch'].map((n) => {
    const show = s.byTitle(n, 'show'), season = [...s.items.values()].find((i) => i.parent === show.id), ep = [...s.items.values()].find((i) => i.parent === season.id);
    return [show, season, ep].map((i) => edits.get(i.id)?.labels ?? i.labels);
  });
  await s.scanner.scan('l'); // the limits are not known without the ship, so nothing is sent
  assert.equal(s.items.size, 3);
  await new Promise((r) => setTimeout(r, 50));
  up = true;
  s.scanner.recheck(); // what the gateway does when the ship is there again
  for (let n = 0; n < 200 && s.items.size !== 6; n++) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(labels(), [[['no0'], ['no1'], ['no2']], [['no0'], ['no1'], ['no2']]]);
  assert.equal(s.byTitle('Birch', 'show').rating, 'R');
  await s.scanner.scan('l');
  let scans = 0;
  s.scanner.on('scan', () => scans++);
  s.scanner.recheck();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(scans, 0, 'and only once');
  // what the owner does later with one of them is not for the other, and they are kept while the disk is away
  edits.clear();
  edits.set(old[0], { labels: ['later'] });
  s.put('Shows/Cedar/Season 1/Cedar - S01E01.mkv');
  renameSync(join(s.root, 'Shows/Birch'), join(s.dir, 'away'));
  await s.scanner.scan('l');
  renameSync(join(s.dir, 'away'), join(s.root, 'Shows/Birch'));
  await s.scanner.scan('l');
  assert.deepEqual(labels(), [[['later'], [], []], [['no0'], ['no1'], ['no2']]]);
  assert.deepEqual(s.byTitle('Cedar', 'show').labels, []);
});

test('an episode that leaves a hidden show for one that was there already is still hidden', async (t) => {
  const s = setup('show', { have: (s) => (id) => s.items.get(id) ?? null });
  t.after(s.done);
  s.put('Amber/Season 1/Amber - S01E01.mkv');
  for (const n of [1, 2]) s.put(`Shows/Amber/Season 1/Amber - S01E0${n}.mkv`);
  s.put('Shows/Amber/Season 2/Amber - S02E01.mkv');
  s.put('Cedar/Season 3/Cedar - S03E01.mkv'); // its S01E02 was one item with that of the other show
  s.put('Shows/Cedar/Season 1/Cedar - S01E02.mkv');
  const [, , , hidden, first, , second] = sent(s, 's|amber|', 'n|amber||1', 'e|amber||1|e1', 's|shows|', 'n|shows||1', 'e|shows||1|e1', 'e|shows||1|e2', 'n|shows||2', 'e|shows||2|e1', 's|cedar|');
  s.items.set(hidden, { labels: ['adult'] });
  s.items.set(first, { labels: ['gore'] });
  s.items.set(second, { labels: ['war'] });
  await s.scanner.scan('l');
  const eps = (n) => [...s.items.values()].filter((i) => i.kind === 'episode' && s.items.get(s.items.get(i.parent).parent).title === n).map((i) => `${s.items.get(i.parent).index} ${i.index} ${i.labels}`).sort();
  assert.deepEqual(eps('Amber'), ['1 1 ', '1 2 adult,gore', '2 1 adult']);
  assert.deepEqual(eps('Cedar'), ['1 2 adult,war', '3 1 ']);
  assert.deepEqual([...s.items.values()].filter((i) => i.kind === 'show').map((i) => i.labels), [[], []]);
});

test('F56 a show poster is never a frame of a more restricted episode', async (t) => {
  const s = setup('show', { have: (s) => (id) => s.items.get(id) ?? null });
  t.after(s.done);
  s.put('Show (2010)/tvshow.nfo', '<tvshow><title>Show</title><mpaa>TV-Y</mpaa></tvshow>');
  s.put('Show (2010)/Season 01/Show - S01E02 - Gory.mkv');
  s.put('Show (2010)/Season 01/Show - S01E02 - Gory.nfo', '<episodedetails><title>Gory</title><season>1</season><episode>2</episode><mpaa>TV-MA</mpaa><tag>gore</tag></episodedetails>');
  await s.scanner.scan('l');
  const gory = s.byTitle('Gory');
  assert.ok(gory.art.thumb);
  assert.equal(s.byTitle('Show').art.poster, undefined);
  assert.equal(s.byTitle('Season 1').art.poster, undefined);
  s.put('Show (2010)/Season 01/Show - S01E01 - Fine.mkv');
  await s.scanner.scan('l');
  assert.equal(s.byTitle('Show').art.poster, s.byTitle('Fine').art.thumb, 'a plain episode still gives its frame');
  assert.equal(s.byTitle('Season 1').art.poster, s.byTitle('Fine').art.thumb);
});

test('F16 a folder added during a scan is read by a scan asked for meanwhile', async (t) => {
  let gate;
  const held = new Promise((r) => (gate = r));
  const s = setup('movie', { probe: async (p) => { if (p.endsWith('Alpha (2001).mkv')) await held; return info(); } });
  t.after(s.done);
  s.put('Alpha (2001).mkv');
  const second = join(s.dir, 'second');
  mkdirSync(second);
  writeFileSync(join(second, 'Beta (2002).mkv'), 'x');
  const first = s.scanner.scan('l');
  while (s.scanner.status().total === 0) await new Promise((r) => setTimeout(r, 5));
  s.db.prepare('INSERT INTO paths VALUES (?, ?)').run('l', second);
  const again = s.scanner.scan('l');
  assert.notEqual(again, first);
  gate();
  await again;
  assert.ok(s.byTitle('Alpha'));
  assert.ok(s.byTitle('Beta'));
});

test('F14 titles that differ by a combining mark stay two films', async (t) => {
  const s = setup();
  t.after(s.done);
  for (const n of ['\u304b\u3056', '\u304b\u3055', '\u0e17\u0e35\u0e48', '\u0e17\u0e35']) s.put(`${n} (2000).mkv`);
  await s.scanner.scan('l');
  assert.equal(s.items.size, 4);
  assert.equal(s.byTitle('\u304b\u3056').sort, '\u304b\u3056'.normalize('NFKD'));
});

test('F14 a library scanned before keeps the ids of titles with marks', async (t) => {
  const s = setup();
  t.after(s.done);
  s.put('\u304b\u3056 (2000).mkv');
  s.put('Amélie (2001).mkv');
  // the id that the version before gave: that one saw only \u304b\u3055 in the title
  const old = createHash('sha256').update('l\0m|\u304b\u3055|2000').digest('hex').slice(0, 16);
  const kept = createHash('sha256').update('l\0m|amelie|2001').digest('hex').slice(0, 16);
  for (const id of [old, kept]) s.db.prepare("INSERT INTO pushed (iid, lid, hash) VALUES (?, 'l', 'x')").run(id);
  await s.scanner.scan('l');
  assert.equal(s.byTitle('\u304b\u3056').id, old);
  assert.equal(s.byTitle('Amélie').id, kept);
});

test('F44 a subtitle of a longer film name is not added to the shorter film', async (t) => {
  const s = setup();
  t.after(s.done);
  s.put('Alien (1979).mkv');
  s.put('Alien (1979).en.srt');
  s.put('Alien (1979).Directors Cut.mkv');
  s.put('Alien (1979).Directors Cut.en.srt');
  await s.scanner.scan('l');
  const subs = s.db.prepare('SELECT path, subs FROM files ORDER BY path').all().map((r) => [basename(r.path), JSON.parse(r.subs).map((x) => x.path)]);
  assert.deepEqual(subs, [['Alien (1979).Directors Cut.mkv', ['Alien (1979).Directors Cut.en.srt']], ['Alien (1979).mkv', ['Alien (1979).en.srt']]]);
});

test('F73 a film whose probe failed once is probed again when it has not changed', async (t) => {
  let calls = 0;
  const s = setup('movie', { probe: async () => { if (++calls === 1) throw new Error('disk hiccup'); return info(); } });
  t.after(s.done);
  s.put('Film (2001).mkv');
  const st = await s.scanner.scan('l');
  assert.equal(st.errors.length, 1);
  assert.equal(s.byTitle('Film'), undefined);
  assert.deepEqual((await s.scanner.scan('l')).errors, []);
  assert.ok(s.byTitle('Film'));
});

test('F74 hidden files and folders are not films', async (t) => {
  const s = setup();
  t.after(s.done);
  s.put('Film (2001).mkv');
  s.put('.Hidden (2002).mkv');
  s.put('.Trash/Gone (2003).mkv');
  await s.scanner.scan('l');
  assert.deepEqual([...s.items.values()].map((i) => i.title), ['Film']);
});

test('F74 a picture over 25 MB is not used', async (t) => {
  const s = setup();
  t.after(s.done);
  s.put('Film (2001).mkv');
  s.put('Film (2001)-poster.jpg');
  await fsp.truncate(join(s.root, 'Film (2001)-poster.jpg'), (25 << 20) + 1);
  await s.scanner.scan('l');
  assert.equal(s.db.prepare("SELECT count(*) c FROM art WHERE path LIKE '%poster.jpg'").get().c, 0);
  await fsp.truncate(join(s.root, 'Film (2001)-poster.jpg'), 25 << 20);
  await s.scanner.scan('l');
  assert.equal(s.db.prepare("SELECT count(*) c FROM art WHERE path LIKE '%poster.jpg'").get().c, 1);
});

test('F74 the list of errors stops at 100', async (t) => {
  const s = setup('movie', { probe: async () => { throw new Error('bad'); } });
  t.after(s.done);
  for (let i = 0; i < 150; i++) s.put(`Film ${i} (2001).mkv`);
  assert.equal((await s.scanner.scan('l')).errors.length, 100);
});

test('F74 a file dated in the future is added now at the latest', async (t) => {
  const s = setup();
  t.after(s.done);
  const p = s.put('Film (2001).mkv');
  const year = new Date(Date.now() + 365 * 86_400_000);
  utimesSync(p, year, year);
  await s.scanner.scan('l');
  assert.ok(s.byTitle('Film').added <= Date.now());
});

test('F74 a subtitle added later is recorded without a new probe', async (t) => {
  const s = setup();
  t.after(s.done);
  s.put('Film (2001).mkv');
  await s.scanner.scan('l');
  s.put('Film (2001).en.srt');
  await s.scanner.scan('l');
  assert.equal(s.probed.length, 1);
  assert.deepEqual(JSON.parse(s.db.prepare('SELECT subs FROM files').get().subs).map((x) => x.lang), ['en']);
});

test('F74 tag texts are cut', async (t) => {
  const s = setup('movie', { probe: async () => info({ tags: { comment: 'S'.repeat(5000) } }) });
  t.after(s.done);
  s.put('Film (2001).mkv');
  await s.scanner.scan('l');
  const it = [...s.items.values()][0];
  assert.equal(it.summary.length, 4000);
});

test('F15 an album keeps its id when a track changes the most common year', async (t) => {
  const s = music({
    'VA/Hits/01 a.flac': { title: 'A', artist: 'X', albumartist: 'VA', album: 'Hits', date: '1990' },
    'VA/Hits/02 b.flac': { title: 'B', artist: 'Y', albumartist: 'VA', album: 'Hits', date: '1991' },
  });
  t.after(s.done);
  s.put('VA/Hits/01 a.flac');
  s.put('VA/Hits/02 b.flac');
  await s.scanner.scan('l');
  const [al] = s.of('album');
  const tracks = s.kids(al).map((k) => k.id);
  s.tags['VA/Hits/03 c.flac'] = { title: 'C', artist: 'Z', albumartist: 'VA', album: 'Hits', date: '1991' };
  s.put('VA/Hits/03 c.flac');
  s.tags['VA/Hits/04 d.flac'] = { title: 'D', artist: 'Z', albumartist: 'VA', album: 'Hits', date: '1991' };
  s.put('VA/Hits/04 d.flac');
  await s.scanner.scan('l');
  assert.deepEqual(s.of('album').map((a) => a.id), [al.id]);
  assert.deepEqual(s.kids(s.of('album')[0]).map((k) => k.id).slice(0, 2), tracks);
});

test('G8 an nfo in UTF-16 is read, and one that cannot be read is reported', async (t) => {
  const s = setup();
  t.after(s.done);
  const text = '<movie><title>Wide</title><mpaa>R</mpaa><tag>gore</tag></movie>';
  s.put('Wide (2001).mkv');
  writeFileSync(join(s.root, 'Wide (2001).nfo'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]));
  s.put('Big (2002).mkv');
  s.put('Big (2002).nfo', `<movie><title>Big</title><mpaa>R</mpaa><plot>${'x'.repeat(300000)}</plot></movie>`);
  s.put('Broken (2003).mkv');
  s.put('Broken (2003).nfo', '<html><body>not an nfo</body></html>');
  s.put('Scene (2004).mkv');
  s.put('Scene (2004).nfo', 'ASCII art of a release group');
  const st = await s.scanner.scan('l');
  assert.equal(s.byTitle('Wide').rating, 'R');
  assert.deepEqual(s.byTitle('Wide').labels, ['gore']);
  assert.equal(st.errors.length, 2);
  assert.match(st.errors.join('\n'), /Big \(2002\)\.nfo: .*too big/);
  assert.match(st.errors.join('\n'), /Broken \(2003\)\.nfo: /);
});

test('G10 a zero-width non-joiner and joiner stay in a music title', async (t) => {
  const s = music({ 'a/b/01.flac': { title: 'می\u200cخواهم \u0915\u094d\u200d\u0937', artist: 'A', album: 'B', track: '1' } });
  t.after(s.done);
  s.put('a/b/01.flac');
  await s.scanner.scan('l');
  assert.equal(s.of('track')[0].title, 'می\u200cخواهم \u0915\u094d\u200d\u0937');
  s.tags['a/b/01.flac'] = { title: 'A\u202eB\u200bC', artist: 'A', album: 'B', track: '1' };
  s.put('a/b/01.flac', 'changed');
  await s.scanner.scan('l');
  assert.equal(s.of('track')[0].title, 'A B C', 'direction overrides and zero-width spaces still go');
});

test('G15 a sidecar is found when its name has another Unicode form', async (t) => {
  const s = setup();
  t.after(s.done);
  s.put('Ame\u0301lie (2001).mkv');
  s.put('Am\u00e9lie (2001).nfo', '<movie><title>Amelie</title><mpaa>R</mpaa><tag>adult</tag></movie>');
  s.put('Am\u00e9lie (2001)-poster.jpg');
  s.put('Am\u00e9lie (2001).en.srt');
  await s.scanner.scan('l');
  const it = [...s.items.values()][0];
  assert.equal(it.rating, 'R');
  assert.deepEqual(it.labels, ['adult']);
  assert.match(s.db.prepare('SELECT path FROM art WHERE iid = ? AND kind = ?').get(it.id, 'poster').path, /poster\.jpg$/);
  assert.equal(JSON.parse(s.db.prepare('SELECT subs FROM files').get().subs).length, 1);
});

test('G17 a name that is not UTF-8 is reported, not dropped without a word', async (t) => {
  const s = setup();
  t.after(s.done);
  s.put('Good (2002).mkv');
  writeFileSync(Buffer.concat([Buffer.from(s.root + '/'), Buffer.from([0x41, 0x6d, 0xe9, 0x6c, 0x69, 0x65]), Buffer.from(' (2001).mkv')]), 'x');
  const st = await s.scanner.scan('l');
  assert.deepEqual([...s.items.values()].map((i) => i.title), ['Good']);
  assert.equal(st.errors.length, 1);
  assert.match(st.errors[0], /not valid UTF-8/);
});

test('G23 subtitle names with a language name or a region give a language', async (t) => {
  const s = setup();
  t.after(s.done);
  s.put('Film (2001).mkv');
  for (const n of ['English.srt', 'pt-BR.srt', 'zh-Hans.ass', 'fr.forced.srt', 'Directors Cut.srt']) s.put(`Film (2001).${n}`);
  await s.scanner.scan('l');
  const subs = JSON.parse(s.db.prepare('SELECT subs FROM files').get().subs);
  assert.deepEqual(subs.map((x) => [x.path.slice(11), x.lang, x.title]), [
    ['.Directors Cut.srt', '', ''], ['.English.srt', '', 'English'], ['.fr.forced.srt', 'fr', ''], ['.pt-BR.srt', 'pt-br', ''], ['.zh-Hans.ass', 'zh-hans', ''],
  ]);
});

// Files with a length in minutes in their text. Gives the titles with their year and number of files.
async function titles(t, kind, files) {
  const s = setup(kind, { probe: async (p) => info({ duration: Number(await fsp.readFile(p, 'utf8')) * 60_000 }) });
  t.after(s.done);
  for (const [rel, min] of Object.entries(files)) s.put(rel, String(min));
  const st = await s.scanner.scan('l');
  assert.deepEqual(st.errors, []);
  s.list = (k) => [...s.items.values()].filter((i) => i.kind === k)
    .map((i) => [i.title, i.year, db(s).prepare('SELECT count(*) c FROM file_items WHERE iid = ?').get(i.id).c]).sort((a, b) => (`${a}` < `${b}` ? -1 : 1));
  return s;
}

test('copies of a film with slightly different names are one item', async (t) => {
  const s = await titles(t, 'movie', {
    'Shoreline (1980)/Shoreline.1980.1080p.mkv': 120, 'Shoreline.mp4': 143, // another cut
    "Mara's Castle (2004).mkv": 176, 'Maras.Castle.2004.720p.mkv': 119, 'Maras.Castle.2005.DVDRip.mp4': 119,
    'Phantom of the Pier 2004.mp4': 141, 'The Phantom of the Pier.mp4': 141,
  });
  assert.deepEqual(s.list('movie'), [["Mara's Castle", 2004, 3], ['Phantom of the Pier', 2004, 2], ['Shoreline', 1980, 2]]);
});

test('remakes, sequels and films of another length stay apart', async (t) => {
  const s = await titles(t, 'movie', {
    'Ghost Harbor (1995).mkv': 83, 'Ghost Harbor (2017).mkv': 107, 'Ghost Harbor.mp4': 95, // neither of the two
    'Tide (1960).mkv': 109, 'Tide (1961).mkv': 90, // a year apart, and not the same length
    'Lantern (1984).mkv': 90, 'Lantern.mp4': 150,
    'Mutants.mp4': 104, 'Mutants 2.mp4': 104,
  });
  assert.equal(s.list('movie').length, 9);
});

test('a copy without a year goes to the one of several films that has its length', async (t) => {
  const s = await titles(t, 'movie', { 'Ghost Harbor (1995).mkv': 83, 'Ghost Harbor (2017).mkv': 107, 'Ghost Harbor.mp4': 107 });
  assert.deepEqual(s.list('movie'), [['Ghost Harbor', 1995, 1], ['Ghost Harbor', 2017, 2]]);
});

test('a sample beside its film is no film, and a film with that word in its name is', async (t) => {
  const s = await titles(t, 'movie', {
    'Harbor Lights (1998)/Harbor Lights.mkv': 120, 'Harbor Lights (1998)/harbor-lights-sample.mkv': 1, 'Harbor Lights (1998)/vlc-record-2019-01-02.mp4': 0.5,
    'Blood Sample (2011)/Blood Sample.mkv': 95, // whole
    'Little Films/The Sample.mkv': 2, 'Little Films/Rain.mkv': 9, // no whole film beside it
    'Free Sample.mkv': 1, 'Long One (1990).mkv': 100, // not in a folder of its own
  });
  assert.ok(!s.list('movie').some((m) => /harbor lights sample|vlc/i.test(m[0])), JSON.stringify(s.list('movie')));
  assert.equal(s.list('movie').reduce((n, m) => n + m[2], 0), 6, JSON.stringify(s.list('movie')));
});

test('the clip of a release group is no film, and other short films are', async (t) => {
  const s = await titles(t, 'movie', {
    'Spyglass.2015.1080p.x264-GRPX/Spyglass.2015.1080p.x264-GRPX.mkv': 120, 'Spyglass.2015.1080p.x264-GRPX/GRPX.com.mp4': 0.3,
    'Summer 2019/Summer 2019.mp4': 40, 'Summer 2019/beach.mp4': 0.3, 'Trip-beach/beach day.mp4': 0.5,
  });
  assert.ok(!s.byTitle('GRPX.com') && !s.byTitle('GRPX'));
  assert.equal(s.list('movie').reduce((n, m) => n + m[2], 0), 4);
});

test('a show in several folders is one show', async (t) => {
  const s = await titles(t, 'show', {
    'The Reach/The.Reach.S01E01.mkv': 42,
    'The REACH - Complete Season 2 S02 (2017) - 720p/The REACH - S02 E01 - Safe.mp4': 43,
    'Gate/Season 1/Gate SG-1 - s01e01.mp4': 44, 'Gate SG-1 DVD Boxset Seasons 1-10/Season 1/Gate SG-1 Season 1 Episode 01 - Start.avi': 44,
  });
  assert.deepEqual(s.list('show').map((x) => x[0]), ['Gate', 'The Reach']);
  assert.deepEqual(s.list('season').map((x) => x[0]), ['Season 1', 'Season 1', 'Season 2']);
  assert.deepEqual(s.list('episode').map((x) => x[2]).sort(), [1, 1, 2]);
});

test('two shows whose files have one name stay apart', async (t) => {
  const s = await titles(t, 'show', {
    'Desk/Desk S01E01.mkv': 29, 'Desk US/Desk S01E01.mkv': 22, // one name, another length
    'Star (1978)/Star S01E01.mkv': 48, 'Star (2003)/Star S01E01.mkv': 48,
    'Gate/Gate S01E01.mkv': 44, 'Gate Atlantis/Gate Atlantis S01E01.mkv': 44,
  });
  assert.equal(s.list('show').length, 6);
});

test('a show in several folders has the strictest rating and the labels of them all', async (t) => {
  const s = setup('show');
  t.after(s.done);
  s.put('Reach (2015)/Reach S01E01.mkv');
  s.put('Reach (2015)/tvshow.nfo', '<tvshow><mpaa>TV-G</mpaa><tag>a</tag></tvshow>');
  s.put('Reach/Reach S02E01.mkv');
  s.put('Reach/tvshow.nfo', '<tvshow><mpaa>TV-MA</mpaa><tag>b</tag></tvshow>');
  await s.scanner.scan('l');
  const shows = [...s.items.values()].filter((i) => i.kind === 'show');
  assert.equal(shows.length, 1);
  assert.equal(ageOf(shows[0].rating), ageOf('TV-MA'));
  assert.deepEqual(shows[0].labels.sort(), ['a', 'b']);
});

test('F37 one unreadable nfo does not stop the others', { skip: process.getuid?.() === 0 }, async (t) => {
  const s = setup();
  const nfo = join(s.root, 'Bad (2001).nfo');
  t.after(() => { chmodSync(nfo, 0o644); s.done(); });
  s.put('Good (2000).mkv');
  s.put('Bad (2001).mkv');
  s.put('Bad (2001).nfo', '<movie><title>Bad</title><mpaa>R</mpaa></movie>');
  chmodSync(nfo, 0);
  const st = await s.scanner.scan('l');
  assert.ok(s.byTitle('Good'), 'the film beside it is shown');
  assert.ok(!s.byTitle('Bad'), 'the film with the unreadable nfo waits');
  assert.ok(st.errors.some((e) => e.includes('Bad (2001).nfo')), JSON.stringify(st.errors));
  chmodSync(nfo, 0o644);
  await s.scanner.scan('l');
  assert.equal(s.byTitle('Bad').rating, 'R');
});
test('F44 a folder of many films is scanned in linear time', { timeout: 60000 }, async (t) => {
  const s = setup();
  t.after(s.done);
  for (let i = 0; i < 6000; i++) s.put(`Film number ${i} (2000).mkv`);
  s.put('Film number 0 (2000).en.srt');
  const at = Date.now();
  await s.scanner.scan('l');
  assert.equal(s.items.size, 6000);
  assert.ok(Date.now() - at < 4000, `took ${Date.now() - at} ms`);
});

test('G10 a title of joiners only falls back to the path', async (t) => {
  const s = music({ 'a/b/01.flac': { title: '\u200d', artist: 'A', album: 'B', track: '1' } });
  t.after(s.done);
  s.put('a/b/01.flac');
  await s.scanner.scan('l');
  assert.equal(s.of('track')[0].title, '01');
});

test('F15 a remaster does not take the id of the album with one shared year', async (t) => {
  const tag = (d, n) => ({ title: n, artist: 'X', albumartist: 'X', album: 'Abbey', date: d });
  const s = music({
    'X/Abbey/01 a.flac': tag('1975', 'a'), 'X/Abbey/02 b.flac': tag('1975', 'b'),
    'X/Abbey (Remaster)/01 a.flac': tag('2011', 'a'), 'X/Abbey (Remaster)/02 b.flac': tag('2011', 'b'), 'X/Abbey (Remaster)/03 c.flac': tag('1975', 'c'),
  });
  t.after(s.done);
  s.put('X/Abbey/01 a.flac');
  s.put('X/Abbey/02 b.flac');
  await s.scanner.scan('l');
  const [al] = s.of('album');
  for (const n of ['01 a', '02 b', '03 c']) s.put(`X/Abbey (Remaster)/${n}.flac`);
  await s.scanner.scan('l');
  assert.equal(s.of('album').length, 2);
  assert.ok(s.of('album').some((a) => a.id === al.id && s.kids(a).length === 2), 'the first keeps its id and its two tracks');
});


// ids made with the keys of an older version, as if the library was sent with it
const sent = (s, ...keys) => keys.map((k) => {
  const id = createHash('sha256').update(`l\0${k}`).digest('hex').slice(0, 16);
  s.db.prepare("INSERT INTO pushed (iid, lid, hash) VALUES (?, 'l', 'x')").run(id);
  return id;
});
const ids = (s, kind) => [...s.items.values()].filter((i) => i.kind === kind).map((i) => i.id).sort();

test('folders of seasons make a show with the plain title, whose ids stay when one goes', async (t) => {
  const s = await titles(t, 'show', { 'The.Reach.S01.1080p.BluRay/The.Reach.S01E01.mkv': 42, 'The.Reach.S02.1080p.BluRay/The.Reach.S02E01.mkv': 43 });
  assert.deepEqual(s.list('show').map((x) => x[0]), ['The Reach']);
  const was = [ids(s, 'show'), ids(s, 'season'), ids(s, 'episode')];
  rmSync(join(s.root, 'The.Reach.S01.1080p.BluRay'), { recursive: true });
  await s.scanner.scan('l');
  assert.deepEqual(s.list('show').map((x) => x[0]), ['The Reach']);
  assert.deepEqual(ids(s, 'show'), was[0]);
  assert.ok(was[1].includes(ids(s, 'season')[0]) && was[2].includes(ids(s, 'episode')[0]));
});

test('seasons that were shows of their own keep the ids of their episodes', async (t) => {
  const s = setup('show', { have: (s) => (id) => s.items.get(id) ?? null });
  t.after(s.done);
  s.put('The.Reach.S01.1080p.BluRay/The.Reach.S01E01.mkv');
  s.put('The.Reach.S02.1080p.BluRay/The.Reach.S02E01.mkv');
  const [show] = sent(s, 's|the reach s01|');
  const eps = sent(s, 'e|the reach s01||1|e1', 'e|the reach s02||2|e1');
  sent(s, 's|the reach s02|');
  await s.scanner.scan('l');
  assert.deepEqual(ids(s, 'show'), [show]);
  assert.deepEqual(ids(s, 'episode'), eps.sort());
});

test('a film keeps its id when a copy with another spelling comes', async (t) => {
  const s = await titles(t, 'movie', { 'The Phantom of the Pier (2004).mkv': 141 });
  const was = ids(s, 'movie');
  s.put('Phantom of the Pier (2004).mp4', '141');
  await s.scanner.scan('l');
  assert.deepEqual(ids(s, 'movie'), was);
  assert.equal(s.list('movie')[0][2], 2);
});

test('an episode without a number keeps the id from before its year was read', async (t) => {
  const s = setup('show', { have: (s) => (id) => s.items.get(id) ?? null });
  t.after(s.done);
  s.put('Reach/Specials/Behind 1999 Scenes.mkv');
  s.put('Reach/Specials/Behind.mkv'); // the id is that of this one now
  s.put('Reach/Specials/Party 2001 Cut.mkv');
  const [taken, party] = sent(s, 'e|reach||0|tbehind', 'e|reach||0|tparty');
  await s.scanner.scan('l');
  assert.equal(ids(s, 'episode').length, 3);
  assert.equal(s.byTitle('Behind').id, taken);
  assert.ok(ids(s, 'episode').includes(party));
});

test('shows in a folder for a kind of show stay apart', async (t) => {
  const s = await titles(t, 'show', {
    'Kids/Bluey/Season 1/Bluey - S01E01.mkv': 7, 'Kids/Peppa/Season 1/Peppa - S01E01.mkv': 7, 'Kids/Peppa/Peppa - S02E01.mkv': 7,
    'Reach/East/Reach - S01E01.mkv': 42, // a part of the show has a folder
  });
  assert.deepEqual(s.list('show').map((x) => x[0]), ['Bluey', 'Peppa', 'Reach']);
  assert.equal(s.list('episode').length, 4);
});

test('a folder of films with subtitles is read in time that grows with its size', async () => {
  const names = Array.from({ length: 6000 }, (_, i) => `Film number ${i} (2001)`);
  const t0 = performance.now();
  const got = subsIn(names, { subs: names.flatMap((n) => [`${n}.en.srt`, `${n}.fr.srt`]) });
  assert.ok(performance.now() - t0 < 1500);
  assert.ok([...got.values()].every((x) => x.length === 2));
});

test('a subtitle of a film with a Turkish name has its language', async (t) => {
  const s = setup();
  t.after(s.done);
  s.put('İstanbul (2010).mkv');
  s.put('İstanbul (2010).en.srt');
  await s.scanner.scan('l');
  assert.equal(JSON.parse(s.db.prepare('SELECT subs FROM files').get().subs)[0].lang, 'en');
});

test('two artists whose names once had one key stay two', async (t) => {
  const s = music();
  t.after(s.done);
  s.put('かさ/One/01 - A.flac');
  s.put('がざ/Two/01 - B.flac');
  const [id] = sent(s, 'r|かさ');
  await s.scanner.scan('l');
  assert.equal(s.of('artist').length, 2);
  assert.ok(s.of('artist').some((a) => a.id === id && a.title === 'かさ'));
});

test('an older id stays with the show that got it when another show could claim it too', async (t) => {
  const s = setup('show', { have: (s) => (id) => s.items.get(id) ?? null });
  t.after(s.done);
  s.put('Kids/Bluey/Season 1/Bluey - S01E01.mkv');
  s.put('Kids/Peppa/Season 1/Peppa - S01E01.mkv');
  const [old] = sent(s, 's|kids|');
  await s.scanner.scan('l');
  assert.equal(s.byTitle('Bluey').id, old);
  const peppa = s.byTitle('Peppa').id;
  s.put('Kids/Alpha/Season 1/Alpha - S01E01.mkv');
  s.put('Kids/Season 1/Kids - S01E01.mkv'); // a show whose own id that would be
  await s.scanner.scan('l');
  assert.equal(s.byTitle('Bluey').id, old);
  assert.equal(s.byTitle('Peppa').id, peppa);
  assert.equal(new Set(ids(s, 'show')).size, 4);
  const all = ids(s, 'show');
  await s.scanner.scan('l');
  assert.deepEqual(ids(s, 'show'), all);
});

test('a show keeps the id of its first season folder when that folder goes', async (t) => {
  const s = setup('show');
  t.after(s.done);
  s.put('The.Reach.S01.1080p.BluRay/The.Reach.S01E01.mkv');
  s.put('The.Reach.S02.1080p.BluRay/The.Reach.S02E01.mkv');
  const [show] = sent(s, 's|the reach s01|');
  await s.scanner.scan('l');
  assert.deepEqual(ids(s, 'show'), [show]);
  rmSync(join(s.root, 'The.Reach.S01.1080p.BluRay'), { recursive: true });
  await s.scanner.scan('l');
  assert.deepEqual(ids(s, 'show'), [show]);
});

test('a season folder that fits two shows keeps its own name', async (t) => {
  const s = await titles(t, 'show', {
    'Doctor Who (2005)/Season 3/Doctor Who - S03E02.mkv': 44, 'Doctor Who S01 (2005)/Doctor Who S01E01.mkv': 44, 'Doctor Who (2010)/Doctor.Who.S01E01.mkv': 44,
  });
  assert.deepEqual(s.list('show').map((x) => x[0]).sort(), ['Doctor Who', 'Doctor Who', 'Doctor Who S01']);
});

test('an item whose push had no answer is deleted when its file is gone by the next scan', async (t) => {
  let lost = false;
  const s = setup('movie', { pushFails: () => false });
  t.after(s.done);
  s.put('Harbor Lights (2001).mkv');
  await s.scanner.scan('l');
  const push = async (a) => {
    a.set.forEach((i) => s.items.set(i.id, i));
    a.del.forEach((i) => s.items.delete(i));
    if (lost) throw new Error('no answer');
  };
  const scan = () => new Scanner({ db: s.db, push, probe: async () => info(), keyframes: async () => [0] }).scan('l'); // each a restart
  const p = s.put('Rain (1996).mkv');
  s.put('Harbor Lights (2001).nfo', '<movie><mpaa>R</mpaa></movie>');
  lost = true;
  await scan();
  assert.equal(s.items.size, 2);
  lost = false;
  rmSync(p);
  rmSync(join(s.root, 'Harbor Lights (2001).nfo'));
  await scan();
  // the one that changed is sent again, though it is as it was before that push
  assert.deepEqual([...s.items.values()].map((i) => [i.title, i.rating]), [['Harbor Lights', null]]);
});

test('a library whose folder was changed for an empty one is kept', async (t) => {
  const s = setup();
  t.after(s.done);
  s.put('Harbor Lights (2001).mkv');
  await s.scanner.scan('l');
  mkdirSync(join(s.dir, 'other'));
  s.db.prepare('UPDATE paths SET path = ?').run(join(s.dir, 'other'));
  assert.match((await s.scanner.scan('l')).errors.join(), /library kept/);
  assert.equal(s.items.size, 1);
  assert.equal(s.db.prepare('SELECT count(*) AS n FROM files').get().n, 1);
});

test('an id that was sent without its key gets the key at the next scan, though nothing else changed', async (t) => {
  const s = setup('show');
  t.after(s.done);
  s.put('Kids/Bluey/Season 1/Bluey - S01E01.mkv');
  const [old] = sent(s, 's|kids|');
  await s.scanner.scan('l');
  s.db.exec('UPDATE pushed SET key = NULL');
  await s.scanner.scan('l');
  s.put('Kids/Alpha/Season 1/Alpha - S01E01.mkv'); // sorts first and gives the same older key
  await s.scanner.scan('l');
  assert.equal(s.byTitle('Bluey').id, old);
});

test('disks that do not answer never hold all threads of the pool, and are free again when they do', async (t) => {
  let out = 0, most = 0, dead = true;
  const free = [];
  const held = (f) => (...a) => {
    if (!dead) return f(...a);
    most = Math.max(most, ++out);
    return new Promise((r) => free.push(() => (out--, r(f(...a)))));
  };
  const s = setup('movie', { limit: 150, fs: { readdir: fsp.readdir, realpath: fsp.realpath, stat: held(fsp.stat) } });
  t.after(s.done);
  for (let i = 0; i < 6; i++) {
    const root = join(s.dir, `disk${i}`);
    mkdirSync(root);
    for (const n of ['One', 'Two', 'Three']) writeFileSync(join(root, `${n} ${i} (2001).mkv`), 'x');
    s.db.prepare('INSERT INTO libraries VALUES (?, ?, ?)').run(`l${i}`, 'L', 'movie');
    s.db.prepare('INSERT INTO paths VALUES (?, ?)').run(`l${i}`, root);
  }
  for (let i = 0; i < 3; i++) await s.scanner.scan();
  assert.ok(most > 0 && most < (Number(process.env.UV_THREADPOOL_SIZE) || 4), `${most} held`);
  dead = false;
  free.splice(1).forEach((f) => f());
  await new Promise((r) => setTimeout(r, 10));
  assert.match((await s.scanner.scan('l0')).errors.join(), /does not answer/); // one of its two calls is still out
  free[0]();
  await new Promise((r) => setTimeout(r, 10));
  await s.scanner.scan();
  assert.equal(s.items.size, 18);
});

test('the looks at the files after a probe hold one thread when the disk dies then', async (t) => {
  let probed = false, out = 0;
  const s = setup('movie', { limit: 150, probe: async () => (probed = true, info()), fs: { readdir: fsp.readdir, realpath: fsp.realpath, stat: (...a) => (probed ? (out++, new Promise(() => {})) : fsp.stat(...a)) } });
  t.after(s.done);
  for (let i = 0; i < 8; i++) s.put(`Film ${i} (2001).mkv`);
  await s.scanner.scan('l');
  assert.equal(out, 1);
});

test('a show whose first push failed waits as a whole while a part of it cannot be read', { skip: process.getuid?.() === 0 }, async (t) => {
  let fail = true;
  const s = setup('show', { pushFails: () => fail, have: (s) => (id) => s.items.get(id) ?? null });
  t.after(s.done);
  s.put('Lodgers/Season 1/Lodgers - S01E01.mkv');
  const p = s.put('Lodgers/Season 2/Lodgers - S02E01.mkv');
  await s.scanner.scan('l');
  fail = false;
  chmodSync(dirname(p), 0);
  await s.scanner.scan('l').finally(() => chmodSync(dirname(p), 0o755));
  assert.equal(s.items.size, 0); // an episode without its show is seen by nobody
  await s.scanner.scan('l');
  assert.equal(s.items.size, 5);
});
