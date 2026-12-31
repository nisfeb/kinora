// A move copies what the owner did from one id to another. It must never undo what series.js protects: an episode that
// is hidden stays hidden, a film does not get the id of an episode, and a show that is split keeps its limits.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import * as fsp from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Scanner } from './scan.js';
import { testDb } from './testdb.js';

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'kmovs-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = testDb();
  db.prepare('INSERT INTO libraries VALUES (?, ?, ?)').run('l', 'Films', 'movie');
  db.prepare('INSERT INTO paths VALUES (?, ?)').run('l', dir);
  const raw = new Map(), edits = new Map(), moves = [];
  let n = 0;
  const eff = (iid) => (raw.has(iid) ? { ...raw.get(iid), ...edits.get(iid) } : null);
  const s = {
    db, dir, raw, edits, moves,
    // each file has a size and a time of its own, as real files have
    put(rel) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      writeFileSync(join(dir, rel), 'x'.repeat(++n));
      utimesSync(join(dir, rel), 1e9 + n, 1e9 + n);
    },
    move: (a, b) => (mkdirSync(dirname(join(dir, b)), { recursive: true }), renameSync(join(dir, a), join(dir, b))),
    eff,
    of: (kind) => [...raw.keys()].map(eff).filter((i) => i.kind === kind),
    hide: (iid) => edits.set(iid, { labels: ['adult'] }),
    // the items that a file belongs to
    at: (rel) => db.prepare("SELECT iid FROM file_items JOIN files ON id = file WHERE path = ? ORDER BY iid").all(join(dir, rel)).map((r) => r.iid),
    // the file is shown to someone who may not see 'adult'
    shown: (rel) => s.at(rel).filter((i) => { for (let x = eff(i); x; x = eff(x.parent)) if (x.labels?.includes('adult')) return false; return true; }),
    parent: (rel) => eff(s.at(rel)[0]).parent,
    scanner: new Scanner({
      db, soon: 20, keyframes: async () => [0],
      fs: { ...fsp, readdir: async (p, o) => { if (s.dead === p) throw Object.assign(new Error('x'), { code: 'EIO' }); return fsp.readdir(p, o); } },
      probe: async (f) => (s.bad && f.includes(s.bad) ? Promise.reject(new Error('no probe')) : { container: 'mkv', duration: 90000, size: 0, bitrate: 0, video: { index: 0, codec: 'h264', width: 640, height: 480 }, audio: [], subs: [], chapters: [] }),
      have: () => (iid) => eff(iid), edits: async () => (s.noEdits ? null : Object.fromEntries(edits)),
      push: async (a) => {
        if (s.down?.(a)) throw new Error('the ship does not answer');
        if (a.moved) {
          moves.push(a.moved);
          // the agent: the edit goes to the new id once, and only when that has none
          if (!raw.has(a.moved.to) && edits.has(a.moved.from) && !edits.has(a.moved.to)) edits.set(a.moved.to, edits.get(a.moved.from));
          return;
        }
        a.set?.forEach((i) => raw.set(i.id, i));
        a.del?.forEach((i) => raw.delete(i));
      },
    }),
    scan: async () => { const st = await s.scanner.scan('l'); assert.deepEqual(st.errors, []); },
  };
  t.after(() => s.scanner.stop());
  return s;
}
const twice = async (s) => { await s.scan(); await s.scan(); };
const ep = (show, n, more = '') => `${show}/${show} - S01E0${n}${more}.mkv`;

test('an episode renamed while its show is renamed with it is still hidden, and the history follows it', async (t) => {
  const s = setup(t);
  s.put('Other (2001).mkv');
  for (const n of [1, 2, 3]) s.put(ep('Lodgers (2008)', n));
  await twice(s);
  const hidden = s.at(ep('Lodgers (2008)', 2))[0];
  assert.equal(s.eff(hidden).kind, 'episode');
  s.hide(hidden);
  s.moves.length = 0;
  for (const n of [1, 2, 3]) s.move(ep('Lodgers (2008)', n), ep('Lodger Tales (2008)', n, n === 2 ? ' - The Cellar' : ''));
  await twice(s);
  const now = ep('Lodger Tales (2008)', 2, ' - The Cellar');
  assert.deepEqual(s.shown(now), [], 'the hidden episode is shown to someone who may not see it');
  assert.ok(s.at(now).length > 0 && s.at(now).every((i) => s.eff(i).kind === 'episode'));
  // the other two are as they were: shown
  assert.equal(s.shown(ep('Lodger Tales (2008)', 1)).length, 1);
  // a move goes only from an id that is gone to a new one of the same kind
  for (const m of s.moves) assert.ok(!s.raw.has(m.from) && s.eff(m.to).kind === 'episode', JSON.stringify(m));
});

test('a renamed hidden episode, and a renamed hidden film, stay hidden and keep their one item', async (t) => {
  const s = setup(t);
  s.put('Harbor Lights (2001).mkv');
  for (const n of [1, 2]) s.put(ep('Lodgers (2008)', n));
  await twice(s);
  const e = s.at(ep('Lodgers (2008)', 2))[0], f = s.at('Harbor Lights (2001).mkv')[0];
  s.hide(e);
  s.hide(f);
  s.moves.length = 0;
  s.move(ep('Lodgers (2008)', 2), ep('Lodgers (2008)', 2, ' - The Cellar'));
  s.move('Harbor Lights (2001).mkv', 'Harbor Redux (2002).mkv');
  await twice(s);
  assert.deepEqual(s.shown(ep('Lodgers (2008)', 2, ' - The Cellar')), []);
  assert.deepEqual(s.shown('Harbor Redux (2002).mkv'), []);
  assert.deepEqual(s.moves.map((m) => m.from), [f], 'the film moved, and the episode kept its id');
  assert.equal(s.of('episode').filter((i) => i.index === 2).length, 1);
});

test('a film renamed in the scan that turns its old neighbours into episodes is not told as a move onto the id of an episode', async (t) => {
  const s = setup(t);
  s.put('Lodgers (2008).mkv');
  s.put('Other (2001).mkv');
  await twice(s);
  const f = s.at('Lodgers (2008).mkv')[0];
  s.hide(f);
  s.moves.length = 0;
  s.move('Lodgers (2008).mkv', 'Lodgers Redux (2009).mkv');
  for (const n of [1, 2]) s.put(`Lodgers (2008) - S01E0${n}.mkv`); // the name of the film is now that of a show
  await twice(s);
  const all = (rel) => s.at(rel);
  // whatever has the old id is an episode and keeps the limits, and no film has it
  assert.ok(s.of('movie').every((i) => i.id !== f));
  for (const n of [1, 2]) assert.ok(all(`Lodgers (2008) - S01E0${n}.mkv`).length > 0);
  for (const i of s.of('episode').filter((i) => i.id === f)) assert.ok(i.labels.includes('adult'));
  // a move onto an episode, or from an id that is still sent, is never told
  for (const m of s.moves) assert.ok(!s.raw.has(m.from) && s.eff(m.to).kind === 'movie', JSON.stringify(m));
  // the renamed film is one film item, and is not an episode
  assert.deepEqual(all('Lodgers Redux (2009).mkv').map((i) => s.eff(i).kind), ['movie']);
  // who sees what: the hidden film does not become visible by its new name, and the episodes are not the film
  assert.deepEqual(s.shown('Lodgers Redux (2009).mkv'), [], 'the hidden film is shown under its new name');
});

test('a ship that is down or loses an answer after the move, and a restart of the scanner, give the film its history once', async (t) => {
  for (const where of ['moved', 'set']) {
    const s = setup(t);
    s.put('Harbor Lights (2001).mkv');
    s.put('Other (2001).mkv');
    await twice(s);
    const f = s.at('Harbor Lights (2001).mkv')[0];
    s.hide(f);
    s.move('Harbor Lights (2001).mkv', 'Harbor Redux (2002).mkv');
    // the poke that is lost: the agent took it, and the answer did not come
    let lost = 1;
    s.down = (a) => {
      if (lost <= 0 || !(where === 'moved' ? a.moved : a.set?.length)) return false;
      lost--;
      if (a.moved) { if (!s.edits.has(a.moved.to)) s.edits.set(a.moved.to, s.edits.get(a.moved.from)); } else a.set.forEach((i) => s.raw.set(i.id, i));
      return true;
    };
    await s.scanner.scan('l'); // the answer is lost: this scan has an error
    // the scanner is made again
    const fresh = new Scanner({ db: s.db, keyframes: async () => [0], probe: async () => ({ container: 'mkv', duration: 90000, size: 0, bitrate: 0, video: { index: 0, codec: 'h264', width: 640, height: 480 }, audio: [], subs: [], chapters: [] }), have: () => (iid) => s.eff(iid), edits: async () => Object.fromEntries(s.edits), push: async (a) => { if (a.moved) s.moves.push(a.moved); a.set?.forEach((i) => s.raw.set(i.id, i)); a.del?.forEach((i) => s.raw.delete(i)); } });
    t.after(() => fresh.stop());
    for (let i = 0; i < 2; i++) assert.deepEqual((await fresh.scan('l')).errors, []);
    assert.deepEqual(s.shown('Harbor Redux (2002).mkv'), [], where);
    assert.ok(s.moves.length <= 2, where + ' ' + s.moves.length);
    assert.equal(s.of('movie').length, 2, where);
  }
});

test('an episode of a hidden show or season that moves to another show, old or new, stays hidden', async (t) => {
  for (const level of ['show', 'season']) for (const into of ['Tenants (2010)', 'Newcomers (2012)']) {
    const s = setup(t);
    for (const n of [1, 2, 3]) s.put(ep('Lodgers (2008)', n));
    s.put(ep('Tenants (2010)', 1));
    await twice(s);
    const up = s.parent(ep('Lodgers (2008)', 2));
    s.hide(level === 'show' ? s.eff(up).parent : up);
    const tenant = s.shown(ep('Tenants (2010)', 1)).length;
    s.move(ep('Lodgers (2008)', 2), ep(into, 2));
    await twice(s);
    assert.deepEqual(s.shown(ep(into, 2)), [], `${level} ${into}: the episode is shown`);
    // and again while the ship is away
    s.move(ep(into, 2), ep(into, 4));
    s.down = () => { throw new Error('the ship does not answer'); };
    await s.scanner.scan('l');
    s.down = null;
    await twice(s);
    assert.deepEqual(s.shown(ep(into, 4)), [], `${level} ${into} after the ship was away: the episode is shown`);
    assert.equal(s.shown(ep('Tenants (2010)', 1)).length, tenant, 'the other show is as it was');
    assert.equal(s.shown(ep('Lodgers (2008)', 1)).length, 0, 'the rest of the hidden ' + level + ' stays hidden');
  }
});

test('a hidden film renamed into an episode of a show, and a hidden episode renamed into a film, stay hidden', async (t) => {
  for (const down of [false, true]) {
    const s = setup(t);
    s.put('Harbor Lights (2001).mkv');
    for (const n of [1, 2]) s.put(ep('Lodgers (2008)', n));
    await twice(s);
    s.hide(s.at('Harbor Lights (2001).mkv')[0]);
    s.hide(s.at(ep('Lodgers (2008)', 2))[0]);
    s.move('Harbor Lights (2001).mkv', ep('Lodgers (2008)', 3));
    s.move(ep('Lodgers (2008)', 2), 'Cellar (2005).mkv');
    if (down) { s.down = () => { throw new Error('the ship does not answer'); }; await s.scanner.scan('l'); s.down = null; }
    await twice(s);
    assert.deepEqual(s.shown(ep('Lodgers (2008)', 3)), [], 'the film is an episode and is shown');
    assert.deepEqual(s.shown('Cellar (2005).mkv'), [], 'the episode is a film and is shown');
    assert.equal(s.shown(ep('Lodgers (2008)', 1)).length, 1);
    assert.deepEqual(s.moves, [], 'no move is told between a film and an episode');
  }
});

test('a title that moves to a name with limits of its own is not told as a move, or its edit would take them away', async (t) => {
  const s = setup(t);
  s.put('Harbor Lights (2001).mkv');
  s.put('Other (2001).mkv');
  await twice(s);
  s.hide(s.at('Harbor Lights (2001).mkv')[0]);
  s.move('Harbor Lights (2001).mkv', 'Gory Redux (2002).mkv');
  writeFileSync(join(s.dir, 'Gory Redux (2002).nfo'), '<movie><title>x</title><tag>gore</tag></movie>');
  await twice(s);
  const [id] = s.at('Gory Redux (2002).mkv');
  assert.deepEqual([...s.eff(id).labels].sort(), ['adult', 'gore'], 'the limits of both hold');
  assert.deepEqual(s.moves, []);
});

test('a file that moved and was removed before it was read does not hold the old title for ever', async (t) => {
  const s = setup(t);
  s.put('Old Film (2001).mkv');
  await s.scan();
  const [iid] = s.at('Old Film (2001).mkv');
  s.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(`moved.l.${iid}`, JSON.stringify({ from: iid, path: join(s.dir, 'New Film (2001).mkv'), size: 1, mtime: 1, fp: { d: 90, v: [640, 480], a: [] }, many: false, tries: 0, at: Date.now() }));
  rmSync(join(s.dir, 'Old Film (2001).mkv'));
  s.put('Other Film (2002).mkv');
  await twice(s);
  assert.ok(!s.raw.has(iid), 'the old film is gone');
  assert.equal(s.db.prepare("SELECT count(*) n FROM settings WHERE key LIKE 'moved.%'").get().n, 0);
});

// files that are alike in size and time, as copies are
const same = (s, rels, n = 777) => rels.forEach((rel) => { mkdirSync(dirname(join(s.dir, rel)), { recursive: true }); writeFileSync(join(s.dir, rel), 'x'.repeat(n)); utimesSync(join(s.dir, rel), 1.1e9, 1.1e9); });
const FP = { d: 90, v: [640, 480], a: [] };

test('a file that went and two that came with its size and time are no move', async (t) => {
  const s = setup(t);
  same(s, ['Old Film (2001).mkv']);
  await s.scan();
  rmSync(join(s.dir, 'Old Film (2001).mkv'));
  same(s, ['New One (2002).mkv', 'New Two (2003).mkv']);
  await twice(s);
  assert.deepEqual(s.moves, []);
});

test('two files that went and one that came with their size and time are no move', async (t) => {
  const s = setup(t);
  same(s, ['Old One (2001).mkv', 'Old Two (2002).mkv']);
  await s.scan();
  rmSync(join(s.dir, 'Old One (2001).mkv'));
  rmSync(join(s.dir, 'Old Two (2002).mkv'));
  same(s, ['New Film (2003).mkv']);
  await twice(s);
  assert.deepEqual(s.moves, []);
});

test('a move is not told for a title that still has its file, or when the old file had no probe info', async (t) => {
  const s = setup(t);
  s.put('Stays (2001).mkv');
  s.put('Other (2002).mkv');
  await s.scan();
  const [iid] = s.at('Stays (2001).mkv');
  s.put('Newcomer (2003).mkv');
  const st = (await import('node:fs')).statSync(join(s.dir, 'Newcomer (2003).mkv'));
  s.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(`moved.l.${iid}`, JSON.stringify({ from: iid, path: join(s.dir, 'Newcomer (2003).mkv'), size: st.size, mtime: st.mtimeMs, fp: FP, many: false, tries: 0, at: Date.now() }));
  await twice(s);
  assert.deepEqual(s.moves, [], 'the title has its file');
  // the old file had no info: it has no fp, and the row is void
  const [other] = s.at('Other (2002).mkv');
  rmSync(join(s.dir, 'Other (2002).mkv'));
  s.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(`moved.l.${other}`, JSON.stringify({ from: other, path: join(s.dir, 'Newcomer (2003).mkv'), size: st.size, mtime: st.mtimeMs, many: false, tries: 0, at: Date.now() }));
  await twice(s);
  assert.deepEqual(s.moves, [], 'the row has no fp');
});

// who sees a title, and what the agent took over by a move

test('an episode of a hidden show or season that is renamed with it gets its edit and history by a move, and stays hidden', async (t) => {
  for (const level of ['show', 'season']) {
    const s = setup(t);
    s.put('Other (2001).mkv');
    for (const n of [1, 2, 3]) s.put(ep('Lodgers (2008)', n));
    await twice(s);
    const up = s.parent(ep('Lodgers (2008)', 2));
    s.hide(level === 'show' ? s.eff(up).parent : up);
    const edited = s.at(ep('Lodgers (2008)', 2))[0];
    s.edits.set(edited, { tags: ['mine'] });
    s.moves.length = 0;
    for (const n of [1, 2, 3]) s.move(ep('Lodgers (2008)', n), ep('Lodger Tales (2008)', n));
    await twice(s);
    assert.ok(s.moves.some((m) => m.from === edited), `${level}: the edited episode is told as a move`);
    assert.deepEqual(s.edits.get(s.at(ep('Lodger Tales (2008)', 2))[0])?.tags, ['mine'], `${level}: its edit follows`);
    for (const n of [1, 2, 3]) assert.deepEqual(s.shown(ep('Lodger Tales (2008)', n)), [], `${level}: episode ${n} is shown`);
  }
});

test('a nfo with a rating only does not stop a move, and a nfo with a tag does when the owner had hidden the title', async (t) => {
  const s = setup(t);
  s.put('Plain (2001).mkv');
  s.put('Hidden (2002).mkv');
  s.put('Other (2003).mkv');
  await twice(s);
  const plain = s.at('Plain (2001).mkv')[0], hid = s.at('Hidden (2002).mkv')[0];
  s.edits.set(plain, { tags: ['mine'] });
  s.hide(hid);
  s.move('Plain (2001).mkv', 'Plain Redux (2001).mkv');
  s.move('Hidden (2002).mkv', 'Hidden Redux (2002).mkv');
  writeFileSync(join(s.dir, 'Plain Redux (2001).nfo'), '<movie><title>x</title><mpaa>R</mpaa></movie>');
  writeFileSync(join(s.dir, 'Hidden Redux (2002).nfo'), '<movie><title>x</title><tag>gore</tag></movie>');
  await twice(s);
  assert.ok(s.moves.some((m) => m.from === plain), 'rating only: told');
  assert.ok(!s.moves.some((m) => m.from === hid), 'the owner had hidden it and the nfo has a tag: not told');
  assert.deepEqual([...s.eff(s.at('Hidden Redux (2002).mkv')[0]).labels].sort(), ['adult', 'gore']);
});

test('a rating the owner cleared is no reason to hold a move for an unrated new title, but is for one with a rating of its own', async (t) => {
  const s = setup(t);
  s.put('One (2001).mkv');
  s.put('Two (2002).mkv');
  s.put('Other (2003).mkv');
  await twice(s);
  const one = s.at('One (2001).mkv')[0], two = s.at('Two (2002).mkv')[0];
  s.edits.set(one, { clear: ['rating'] });
  s.edits.set(two, { clear: ['rating'] });
  s.move('One (2001).mkv', 'One Redux (2001).mkv');
  s.move('Two (2002).mkv', 'Two Redux (2002).mkv');
  writeFileSync(join(s.dir, 'Two Redux (2002).nfo'), '<movie><title>x</title><mpaa>R</mpaa></movie>');
  await twice(s);
  assert.ok(s.moves.some((m) => m.from === one), 'no rating of its own: told');
  assert.ok(!s.moves.some((m) => m.from === two), 'a rating of its own: not told');
  assert.equal(s.eff(s.at('Two Redux (2002).mkv')[0]).rating, 'R');
});

test('edits that cannot be read hold a move, then it is told', async (t) => {
  const s = setup(t);
  s.put('One (2001).mkv');
  s.put('Other (2003).mkv');
  await twice(s);
  const one = s.at('One (2001).mkv')[0];
  s.edits.set(one, { tags: ['mine'] });
  s.move('One (2001).mkv', 'One Redux (2001).mkv');
  s.noEdits = true;
  assert.ok((await s.scanner.scan('l')).errors.length, 'the scan says that it waits');
  assert.deepEqual(s.moves, []);
  assert.ok(s.raw.has(one), 'the old title waits');
  s.noEdits = false;
  await twice(s);
  assert.equal(s.moves.length, 1);
  assert.ok(!s.raw.has(one));
});

test('an episode loose in the root that is renamed and moved into a season folder keeps its edit, history and limits', async (t) => {
  const s = setup(t);
  s.put('Other (2001).mkv');
  s.put('Lodgers (2008) - S01E01.mkv');
  s.put('Lodgers (2008) - S01E02.mkv');
  await twice(s);
  const first = s.at('Lodgers (2008) - S01E01.mkv')[0];
  s.hide(s.eff(first).parent);
  s.edits.set(first, { ...s.edits.get(first), tags: ['mine'] });
  s.moves.length = 0;
  s.move('Lodgers (2008) - S01E01.mkv', 'Lodgers (2008)/Season 1/Lodgers (2008) - S01E01 - Pilot.mkv');
  s.move('Lodgers (2008) - S01E02.mkv', 'Lodgers (2008)/Season 1/Lodgers (2008) - S01E02.mkv');
  await twice(s);
  const now = 'Lodgers (2008)/Season 1/Lodgers (2008) - S01E01 - Pilot.mkv';
  assert.deepEqual(s.at(now), [first], 'the episode keeps its id, so its edit and history stay with it');
  assert.deepEqual(s.edits.get(first)?.tags, ['mine']);
  assert.ok(s.eff(first).art?.thumb, 'and its picture');
  assert.deepEqual(s.shown(now), [], 'hidden still');
});

test('a double episode that becomes one episode, or one episode that becomes a double, is no move', async (t) => {
  for (const [from, to] of [['Lodgers (2008)/Lodgers (2008) - S01E05-E06.mkv', 'Newcomers (2012)/Newcomers (2012) - S01E05.mkv'], ['Lodgers (2008)/Lodgers (2008) - S01E05.mkv', 'Newcomers (2012)/Newcomers (2012) - S01E05-E06.mkv']]) {
    const s = setup(t);
    s.put('Other (2001).mkv');
    s.put(from);
    s.put('Lodgers (2008)/Lodgers (2008) - S01E01.mkv');
    await twice(s);
    for (const i of s.at(from)) s.edits.set(i, { tags: ['mine'] });
    s.moves.length = 0;
    s.move(from, to);
    await twice(s);
    assert.deepEqual(s.moves, [], `${from} to ${to}`);
  }
});

test('one title with two files that are renamed to two titles keeps its edit for both', async (t) => {
  const s = setup(t);
  s.put('Other (2001).mkv');
  s.put('Twice (2002).mkv');
  s.put('Twice (2002) - copy.mkv');
  await twice(s);
  const id = s.at('Twice (2002).mkv')[0];
  assert.deepEqual(s.at('Twice (2002) - copy.mkv'), [id], 'one title');
  s.edits.set(id, { tags: ['mine'] });
  s.move('Twice (2002).mkv', 'Once (2003).mkv');
  s.move('Twice (2002) - copy.mkv', 'Again (2004).mkv');
  await twice(s);
  assert.deepEqual(s.edits.get(s.at('Once (2003).mkv')[0])?.tags, ['mine']);
  assert.deepEqual(s.edits.get(s.at('Again (2004).mkv')[0])?.tags, ['mine']);
});

test('an old edit with a rating does not take over a rating that the nfo of the new name has', async (t) => {
  const s = setup(t);
  s.put('Rated (2001).mkv');
  s.put('Other (2003).mkv');
  await twice(s);
  s.edits.set(s.at('Rated (2001).mkv')[0], { rating: 'PG' });
  s.move('Rated (2001).mkv', 'Rated Redux (2001).mkv');
  writeFileSync(join(s.dir, 'Rated Redux (2001).nfo'), '<movie><title>x</title><mpaa>R</mpaa></movie>');
  await twice(s);
  assert.deepEqual(s.moves, []);
  assert.equal(s.eff(s.at('Rated Redux (2001).mkv')[0]).rating, 'R');
});

test('a film renamed in the scan that brings episodes of its old name keeps its edit, and the episodes do not take it', async (t) => {
  const s = setup(t);
  s.put('Lodgers (2008).mkv');
  s.put('Other (2001).mkv');
  await twice(s);
  const f = s.at('Lodgers (2008).mkv')[0];
  s.edits.set(f, { labels: ['adult'], tags: ['mine'] });
  s.move('Lodgers (2008).mkv', 'Lodgers Redux (2009).mkv');
  for (const n of [1, 2]) s.put(`Lodgers (2008) - S01E0${n}.mkv`);
  await twice(s);
  const [now] = s.at('Lodgers Redux (2009).mkv');
  assert.deepEqual(s.edits.get(now)?.tags, ['mine'], 'the film keeps its edit');
  for (const n of [1, 2]) for (const i of s.at(`Lodgers (2008) - S01E0${n}.mkv`)) assert.ok(!s.edits.get(i)?.tags, 'an episode has the edit of the film');
  assert.deepEqual(s.shown('Lodgers Redux (2009).mkv'), []);
});

test('a move row waits for its file in a folder that cannot be read, and the edit goes with it when the folder is back', async (t) => {
  const s = setup(t);
  s.put('Alpha (2001).mkv');
  s.put('Other (2002).mkv');
  await twice(s);
  const a = s.at('Alpha (2001).mkv')[0];
  s.edits.set(a, { labels: ['adult'], tags: ['mine'] });
  s.moves.length = 0;
  s.move('Alpha (2001).mkv', 'Z/Beta (2002).mkv');
  s.down = () => { throw new Error('the ship does not answer'); };
  await s.scanner.scan('l'); // the row waits
  s.down = null;
  s.dead = join(s.dir, 'Z');
  await s.scanner.scan('l'); // the folder cannot be read
  s.dead = null;
  await twice(s);
  assert.deepEqual(s.moves.map((m) => m.from), [a]);
  assert.deepEqual(s.edits.get(s.at('Z/Beta (2002).mkv')[0])?.tags, ['mine']);
});

test('a scan that waits for the edits is scanned again by itself, and a library with no ready move rows is not held', async (t) => {
  const s = setup(t);
  for (const n of [1, 2, 3]) s.put(ep('Lodgers (2008)', n));
  s.put('Other (2001).mkv');
  await twice(s);
  s.hide(s.eff(s.parent(ep('Lodgers (2008)', 1))).parent);
  for (const n of [1, 2, 3]) s.move(ep('Lodgers (2008)', n), ep('Lodger Tales (2008)', n));
  s.noEdits = true;
  s.put('New (2003).mkv');
  assert.ok((await s.scanner.scan('l')).errors.length, 'it waits');
  s.noEdits = false;
  await new Promise((r) => setTimeout(r, 400));
  assert.ok(s.at('New (2003).mkv').length, 'the film is sent by the retry');
  assert.equal(s.moves.length, 3, 'and the three moves');
  // no move row: the edits are not read, and a scan goes on as usual
  s.noEdits = true;
  s.put('Newer (2004).mkv');
  assert.deepEqual((await s.scanner.scan('l')).errors, []);
  assert.ok(s.raw.size && [...s.raw.values()].some((i) => i.title === 'Newer'));
});

test('a new title with a rating that was not sure, "NR / PG", takes the PG of the old edit, and no other', async (t) => {
  // [edit of the owner, rating of the nfo of the new name, is the move told]
  for (const [edit, nfo, told] of [[{ rating: 'PG' }, 'NR / PG', true], [{ rating: 'PG' }, 'NR / R', false], [{ clear: ['rating'] }, 'NR / PG', false]]) {
    const s = setup(t);
    s.put('Rated (2001).mkv');
    s.put('Other (2003).mkv');
    await twice(s);
    s.edits.set(s.at('Rated (2001).mkv')[0], edit);
    s.move('Rated (2001).mkv', 'Rated Redux (2001).mkv');
    writeFileSync(join(s.dir, 'Rated Redux (2001).nfo'), `<movie><title>x</title><mpaa>${nfo}</mpaa></movie>`);
    await twice(s);
    assert.equal(s.moves.length, told ? 1 : 0, JSON.stringify([edit, nfo]));
  }
});

test('an episode that waits for its moved file keeps its season and show, so that it is not left without a parent', async (t) => {
  const s = setup(t);
  s.put(ep('Alpha (2008)', 1));
  s.put('Other (2002).mkv');
  await twice(s);
  const e = s.at(ep('Alpha (2008)', 1))[0];
  s.hide(e);
  s.move(ep('Alpha (2008)', 1), 'Z/Beta (2008) - S01E01.mkv');
  s.bad = 'Beta'; // the new file cannot be read yet, so the old episode waits for it
  await s.scanner.scan('l');
  await s.scanner.scan('l');
  //console.log('DBG', [...s.raw.values()].map((i) => i.kind + ':' + i.title), s.db.prepare("SELECT key FROM settings WHERE key LIKE 'moved%'").all());
  assert.ok(raw(s, e), 'the episode waits');
  for (let x = s.eff(e); x.parent && x.parent !== '0'.repeat(16); x = s.eff(x.parent)) assert.ok(s.raw.has(x.parent), 'its parent is there');
});
const raw = (s, iid) => s.raw.has(iid);
