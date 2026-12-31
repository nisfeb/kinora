// Random sequences of ordinary events in a library, with a look at every id and at who sees what after each scan.
// SEEDS=1-2000 runs those seeds, and SEEDS=17 LOG=1 tells what happens in one. A failure names its seed and its events.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as fsp from 'node:fs/promises';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ageOf } from './ages.js';
import { parseName } from './names.js';
import { Scanner } from './scan.js';
import { testDb } from './testdb.js';

const random = (n) => () => { n = (n + 0x6D2B79F5) | 0; let t = Math.imul(n ^ (n >>> 15), 1 | n); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
const INFO = { container: 'matroska', duration: 1_500_000, size: 0, bitrate: 0, video: { index: 0, codec: 'h264', width: 1920, height: 1080 }, audio: [], subs: [], chapters: [] };
const NAMES = ['Amber Harbor', 'Hollow Crown', 'Paper Moon Club'];
const reached = { moved: 0, retitled: 0, hid: 0, one: 0, shared: 0, freed: 0, edited: 0, lost: 0, broken: 0, aborted: 0, scans: 0 };

async function sequence(seed, t) {
  const R = random(seed), int = (n) => Math.floor(R() * n), pick = (a) => a[int(a.length)], chance = (p) => R() < p;
  const root = mkdtempSync(join(tmpdir(), 'krandom-')), db = testDb(), log = [];
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const kind = chance(0.8) ? 'movie' : 'show';
  db.prepare('INSERT INTO libraries VALUES (?, ?, ?)').run('l', 'L', kind);
  db.prepare('INSERT INTO paths VALUES (?, ?)').run('l', root);
  const say = (m) => { log.push(m); if (process.env.LOG) console.log(m); };
  // HIDE=1 looks only at what the owner hid (the checks that are made with hide = true)
  const check = (ok, m, hide) => { if (!ok && (hide || !process.env.HIDE)) assert.fail(`seed ${seed}: ${m}\n${log.join('\n')}`); };

  // ---- the disk. A title is a film or an episode, and each of its files is one of its names.
  const files = new Map(), titles = new Map(); // path: title. title: { nfo, edited }
  const uid = new Map(), hidden = new Set(); // path: the file that is there (it keeps its number when it moves). hidden: files that the owner hid, with the title or with a show or season of it
  let nuid = 0;
  const names = (title) => {
    const [n, code] = title.split('|');
    // in a folder of their own, since a single episode beside the film of its name is an extra of that one
    if (!code.startsWith('S')) return [`Films/${n} (${code}).mkv`, `Films/${n} (${code})/${n} (${code}) - 1080p.mkv`, `Films/${n} (${code})/${n} (${code}).mp4`];
    return [`${n} (2008) - ${code}.mkv`, `${n} (2008)/${n} (2008) - ${code}.mkv`, `${n} (2008)/${n} ${code}.mkv`, `${n} (2008)/${n} (2008) - ${code} - Pilot.mkv`, `${n} (2008)/Season 1/${n} - ${code}.mkv`];
  };
  const nfo = (rel) => rel.replace(/\.\w+$/, '.nfo');
  const free = (title) => names(title).filter((r) => !files.has(r) && !existsSync(join(root, nfo(r))));
  const note = (rel, title) => {
    if (!titles.has(title)) titles.set(title, { nfo: { rating: pick([null, null, 'R']), labels: pick([[], [], ['gore']]) }, edited: false });
    const { rating, labels } = titles.get(title).nfo, tag = title.includes('|S') ? 'episodedetails' : 'movie';
    if (rating || labels.length) writeFileSync(join(root, nfo(rel)), `<${tag}><title>x</title>${rating ? `<mpaa>${rating}</mpaa>` : ''}${labels.map((l) => `<tag>${l}</tag>`).join('')}</${tag}>`);
  };
  const add = (title) => {
    const rel = pick(free(title));
    if (!rel) return;
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), 'x'.repeat(1 + int(5000)));
    note(rel, title);
    files.set(rel, title);
    uid.set(rel, ++nuid);
    return rel;
  };
  const remove = (rel) => { rmSync(join(root, rel)); rmSync(join(root, nfo(rel)), { force: true }); files.delete(rel); uid.delete(rel); };
  // a file that goes to another name, and is another title there when to is of one
  const unsure = new Map(); // files that came with another time: a title that they may be, and not surely. With the age of what they were.
  const shift = (rel, to, title) => {
    mkdirSync(dirname(join(root, to)), { recursive: true });
    renameSync(join(root, rel), join(root, to));
    if (title) { rmSync(join(root, nfo(rel)), { force: true }); note(to, title); } else if (existsSync(join(root, nfo(rel)))) renameSync(join(root, nfo(rel)), join(root, nfo(to)));
    if (title && chance(0.4)) { utimesSync(join(root, to), 1e6 + int(1e6), 1e6 + int(1e6)); unsure.set(uid.get(rel), Math.max(-1, ...(links().get(rel) ?? []).map(least))); hidden.delete(uid.get(rel)); } // not surely the same file
    files.set(to, title ?? files.get(rel));
    files.delete(rel);
    uid.set(to, uid.get(rel));
    uid.delete(rel);
  };
  const some = () => pick([...files.keys()]);
  const title = () => (kind === 'movie' && chance(0.3) ? `${pick(NAMES)}|${pick([2001, 2008])}` : `${pick(NAMES.slice(0, 2))}|${pick(['S01E01', 'S01E02', 'S01E03-E04', 'S01E05-E06'])}`);

  // ---- the agent, which keeps an edit when its item goes
  const raw = new Map(), edits = new Map(), view = new Map();
  const agent = { up: true, answer: 'yes' };
  const show = (i) => (raw.has(i) ? view.set(i, { ...raw.get(i), ...edits.get(i) }) : view.delete(i));
  const push = async (a) => {
    if (a.library) return;
    if (agent.answer === 'no') throw Object.assign(new Error('nack'), { code: 'nack' });
    if (a.moved) {
      // ++moved of the agent: nothing when the new item is there already, else its edit goes to it unless it has one
      const { from, to } = a.moved;
      reached.moved++;
      if (from !== to && !raw.has(to) && edits.has(from) && !edits.has(to)) edits.set(to, edits.get(from));
      if (agent.answer === 'lost') throw new Error('no answer');
      return;
    }
    a.set.forEach((i) => (raw.set(i.id, i), show(i.id)));
    a.del.forEach((i) => (raw.delete(i), show(i)));
    if (agent.answer === 'lost') { reached.lost++; throw new Error('no answer'); }
  };
  const sees = (id, who) => {
    const line = [];
    for (let i = view.get(id); i; i = view.get(i.parent)) { line.push(i); if (!i.parent) break; }
    if (!line.length || line.at(-1).parent || line.some((i) => i.labels.includes(who.block))) return false;
    const rating = line.find((i) => i.rating)?.rating;
    return who.age == null || (who.unrated ? least(id) <= who.age : !!rating && (ageOf(rating) ?? 99) <= who.age);
  };
  // As the desk reads it: the highest age of the parts that are known, up to the first item of which all are. -1: none is.
  const least = (id) => {
    let age = -1;
    for (let i = view.get(id); i; i = view.get(i.parent)) {
      if (i.rating) age = Math.max(age, ...i.rating.split('/').map((r) => ageOf(r.trim()) ?? -1));
      if (i.rating && ageOf(i.rating) !== null) break;
    }
    return age;
  };

  // ---- the scanner
  const dead = new Set();
  let scanner, stopAt = 0, missing = false;
  const step = () => { if (stopAt && !--stopAt) { reached.aborted++; scanner.stop(); } };
  const start = () => {
    scanner = new Scanner({
      db, push, soon: 5, keyframes: async () => [0], have: () => (agent.up ? (i) => view.get(i) ?? null : null), edits: async () => (agent.up ? Object.fromEntries(edits) : null),
      probe: async () => (step(), INFO),
      fs: { stat: fsp.stat,
        realpath: async (p) => { if (missing && p === root) throw Object.assign(new Error('x'), { code: 'ENOENT' }); return fsp.realpath(p); },
        readdir: async (p, o) => { step(); if (dead.has(p)) { reached.broken++; throw Object.assign(new Error('x'), { code: 'EIO' }); } return fsp.readdir(p, o); } },
    });
  };
  start();

  // ---- what an id is, and what holds after each scan
  const bound = new Map(); // id: the titles that it may be. Several only while they are copies of one film.
  let before = new Map(); // path: ids
  const links = () => {
    const m = new Map();
    for (const r of db.prepare('SELECT path, iid FROM file_items JOIN files ON id = file ORDER BY iid').all()) (m.get(r.path.slice(root.length + 1)) ?? m.set(r.path.slice(root.length + 1), []).get(r.path.slice(root.length + 1))).push(r.iid);
    return m;
  };
  const look = (first) => {
    const now = links(), at = new Map(), had = new Map();
    for (const [rel, ids] of before) for (const i of ids) (had.get(was.get(rel)) ?? had.set(was.get(rel), new Set()).get(was.get(rel))).add(i);
    for (const [rel, ids] of now) for (const i of ids) (at.get(i) ?? at.set(i, new Set()).get(i)).add(was.get(rel));
    const ever = new Map([...bound]); // before this scan
    for (const [i, set] of at) {
      check(set.size === 1, `${i} is ${[...set]}`);
      const [is] = set;
      check(!bound.has(i) || bound.get(i).has(is), `${i} was ${[...(bound.get(i) ?? [])]} and is ${is}`);
      bound.set(i, new Set([is]));
    }
    for (const [rel, ids] of before) {
      if (!now.has(rel)) continue;
      // The first scan makes episodes of films: one of the copies has the id, and the others get new ones.
      if (first) for (const i of ids) check(at.has(i), `${i} of ${rel} is lost`);
      else check(String(ids) === String(now.get(rel)), `${rel} had ${ids} and has ${now.get(rel)}`);
    }
    // After the first scan the name of an episode decides, however its file is called. Until then its file name did.
    if (!first) for (const [rel, ids] of now) {
      const h = had.get(was.get(rel));
      if (h && !before.has(rel) && ![...now].some(([r, x]) => r !== rel && was.get(r) === was.get(rel) && x.some((i) => h.has(i)))) check(ids.some((i) => h.has(i) || ever.get(i)?.has(was.get(rel))), `${was.get(rel)} had ${[...h]} and has ${ids}`);
    }
    for (const [i, [is]] of at) {
      const x = titles.get(is), item = view.get(i);
      if (!item) continue;
      for (const l of [...x.nfo.labels, ...(x.edited ? ['adult'] : [])]) check(!sees(i, { block: l }), `${is} (${i}) is seen in spite of ${l}`, x.edited);
      if (x.edited || x.nfo.rating) for (const unrated of [false, true]) check(!sees(i, { age: 13, unrated }), `${is} (${i}) is seen by a child${unrated ? ' who may see what has no rating' : ''}`, x.edited);
    }
    // What the owner hid stays hidden when its file is renamed, moved or regrouped, unless it joins a title that anyone saw.
    for (const [rel, ids] of now) if (hidden.has(uid.get(rel)) && !unsure.has(uid.get(rel))) for (const i of ids) check(!view.has(i) || seen.has(i) || !sees(i, { block: 'adult' }), `${rel} was hidden and ${i} is seen`, true);
    // An unrated title that is not surely the old one stays unrated, and is no milder than it: "NR / R".
    for (const [rel, ids] of now) if (unsure.has(uid.get(rel)) && !hidden.has(uid.get(rel))) for (const i of ids) { const x = titles.get(was.get(rel)); if ([...now.values()].flat().filter((j) => j === i).length === 1 && x && !ever.has(i) && !x.edited && !x.nfo.rating && !x.nfo.labels.length && view.has(i)) check(!view.get(i).rating || (/^NR \/ /.test(view.get(i).rating) && least(i) >= unsure.get(uid.get(rel))), `${rel} has no rating and is not surely a title of ${unsure.get(uid.get(rel))} years, and has ${view.get(i).rating}`, true); }
    for (const i of view.keys()) if (sees(i, { block: 'adult' })) seen.add(i);
    before = now;
  };
  const seen = new Set(); // ids that somebody could see
  const later = new Set(); // titles of which one item was hidden
  const was = new Map(); // path: title, also of those that are gone
  const scan = async (first) => {
    for (const [r, x] of files) was.set(r, x);
    reached.scans++;
    const stops = reached.aborted;
    const st = await scanner.scan('l');
    say(`scan ${st.errors}`);
    const done = !st.errors.length && reached.aborted === stops;
    if (process.env.LOG) console.log(db.prepare('SELECT f.path, i.iid, p.key FROM file_items i JOIN files f ON f.id = i.file LEFT JOIN pushed p ON p.iid = i.iid').all().map((r) => `    ${r.path.slice(root.length + 1)}: ${r.iid} ${r.key} ${JSON.stringify(view.get(r.iid)?.labels)}`).join('\n'));
    if (done && agent.up && agent.answer === 'yes') for (const x of later) { titles.get(x).edited = true; later.delete(x); }
    look(first);
    // known by its new time from here on
    for (const r of db.prepare('SELECT path, mtime FROM files').all()) if (existsSync(r.path) && Math.floor(statSync(r.path).mtimeMs) === r.mtime && before.has(r.path.slice(root.length + 1))) unsure.delete(uid.get(r.path.slice(root.length + 1)));
  };

  // ---- the library, and for most of the film ones what the scanner sent that knew no series
  for (let n = 2 + int(5); n--;) say(`has ${add(title())}`);
  const old = kind === 'movie' && chance(0.8);
  if (old) {
    const all = new Map();
    for (const [rel, x] of files) {
      const p = parseName(rel, 'movie'), id = createHash('sha256').update(`l\0m|${p.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}|${p.year ?? ''}`).digest('hex').slice(0, 16);
      const st = statSync(join(root, rel)), { lastInsertRowid } = db.prepare('INSERT INTO files (lid, path, size, mtime, info, subs, seen) VALUES (?, ?, ?, ?, ?, ?, ?)').run('l', join(root, rel), st.size, Math.floor(st.mtimeMs), JSON.stringify(INFO), '[]', 1);
      db.prepare('INSERT INTO file_items VALUES (?, ?)').run(lastInsertRowid, id);
      was.set(rel, x);
      (all.get(id) ?? all.set(id, new Set()).get(id)).add(x);
    }
    for (const [id, set] of all) {
      if (set.size > 1) reached.shared++;
      bound.set(id, set);
      db.prepare("INSERT INTO pushed (iid, lid, hash) VALUES (?, 'l', 'old')").run(id);
      raw.set(id, { id, lib: 'l', kind: 'movie', parent: null, title: 'old', rating: null, labels: [], added: 1 });
      show(id);
      if (sees(id, { block: 'adult' })) seen.add(id);
    }
    before = links();
    if (chance(0.6)) edit();
  }
  // The owner puts the strictest limits on an item, and so on every title that it is. A file of two episodes has two items,
  // and hiding one of those says nothing of the other, so the owner hides both.
  // It may be a season or a show, and then every file below it is hidden.
  function edit() {
    const leafs = [...new Set([...links().values()].flat())].filter((i) => view.has(i) && bound.has(i));
    const up = [...view.values()].filter((i) => i.kind === 'show' || i.kind === 'season').map((i) => i.id);
    const id = pick(chance(0.4) && up.length ? up : leafs);
    if (!id) return;
    reached.edited++;
    const below = (i) => { for (let x = view.get(i); x; x = view.get(x.parent)) if (x.id === id) return true; return false; };
    const sub = [...view.keys()].filter(below);
    const leaf = bound.has(id);
    // The owner may hide only one of two items of an episode. The other one is hidden after the next scan that can be done.
    const one = leaf && kind === 'movie' && bound.get(id).size === 1 && /\|S01E\d+$/.test([...bound.get(id)][0]) && view.get(id).kind === 'episode' && chance(0.5);
    if (one) { later.add([...bound.get(id)][0]); reached.one++; }
    const all = new Set(one ? [id] : leaf ? [id, ...[...links()].filter(([rel]) => bound.get(id).has(was.get(rel))).flatMap(([, ids]) => ids)].filter((i) => view.has(i)) : [id]);
    for (const i of all) {
      edits.set(i, { rating: 'R', labels: ['adult', ...new Set([...(bound.get(i) ?? [])].flatMap((x) => titles.get(x).nfo.labels))] });
      show(i);
      // a title counts as hidden when each of its items is
      for (const x of bound.get(i) ?? []) if ([...bound].every(([o, set]) => !set.has(x) || !view.has(o) || all.has(o))) titles.get(x).edited = true;
    }
    for (const [rel, ids] of links()) if (ids.some((i) => sub.includes(i) || all.has(i))) { hidden.add(uid.get(rel)); reached.hid++; }
    for (const i of new Set([...sub, ...all])) seen.delete(i);
    say(`edit ${id} ${view.get(id).kind} ${[...(bound.get(id) ?? [])]}`);
  }
  await scan(old);
  for (let n = 3 + int(5); n--;) {
    for (let k = 1 + int(2); k--;) {
      const rel = some(), e = pick(['add', 'add', 'copy', 'remove', 'remove', 'remove', 'rename', 'rename', 'retitle', 'retitle', 'edit', 'edit', 'dead', 'missing', 'away', 'restart']);
      if (e === 'add') say(`add ${add(title())}`);
      else if (e === 'edit') edit();
      else if (e === 'missing') { missing = true; say('the library is missing'); }
      else if (e === 'away') { agent.up = !agent.up; say(`agent ${agent.up}`); }
      else if (e === 'restart') { await scanner.stop(); start(); say('restart'); }
      else if (!rel) continue;
      else if (e === 'copy') say(`copy ${add(files.get(rel))} of ${rel}`);
      else if (e === 'dead') { dead.add(dirname(join(root, rel))); say(`cannot read the folder of ${rel}`); }
      else if (e === 'remove') { if ([...bound.values()].some((s) => s.has(files.get(rel)))) reached.freed++; remove(rel); say(`remove ${rel}`); }
      else {
        const other = e === 'retitle' ? title() : null; // a film that is a film or an episode of another show
        const to = pick(free(other ?? files.get(rel)));
        if (!to || other === files.get(rel)) continue;
        if (other) { reached.retitled++; for (const i of before.get(rel) ?? []) bound.delete(i); }
        shift(rel, to, other);
        say(`${other ? 'retitle' : 'rename'} ${rel} to ${to}`);
      }
    }
    agent.answer = pick(['yes', 'yes', 'yes', 'yes', 'no', 'lost']);
    stopAt = chance(0.15) ? 1 + int(4) : 0;
    say(`answer ${agent.answer}, stop at ${stopAt}`);
    await scan();
    if (stopAt === 0) { await scanner.stop(); start(); }
    missing = false;
    stopAt = 0;
    if (chance(0.5)) dead.clear();
  }
  // all is well again: the agent has what is on the disk, and nothing else
  dead.clear();
  Object.assign(agent, { up: true, answer: 'yes' });
  await scanner.stop();
  start();
  if (!files.size) add(title()); // an empty library is kept as it was
  await scan();
  await scan();
  await scanner.stop();
  check(String([...before.keys()].sort()) === String([...files.keys()].sort()), 'a file has no item');
  const here = new Set([...before.values()].flat());
  for (const i of view.values()) {
    if (i.kind === 'movie' || i.kind === 'episode') check(here.delete(i.id), `${i.kind} ${i.title} (${i.id}) is left behind`);
    else check([...view.values()].some((x) => x.parent === i.id), `${i.kind} ${i.title} is empty`);
  }
  check(!here.size, `${[...here]} was not sent`);
}

test('no event moves an id to another title, loses an item, leaves one behind or opens one', async (t) => {
  const [from, to = from] = (process.env.SEEDS ?? '1-400').split('-').map(Number);
  for (let n = from; n <= to; n++) await sequence(n, t);
  t.diagnostic(`${to - from + 1} sequences ${JSON.stringify(reached)}`);
  if (to - from >= 50) for (const [k, n] of Object.entries(reached)) assert.ok(n > 5, `${k} was not reached`);
});
