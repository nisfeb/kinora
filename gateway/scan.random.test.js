// Random sequences of ordinary events in a library, with a look at every id and at who sees what after each scan.
// SEEDS=1-2000 runs those seeds, and SEEDS=17 LOG=1 tells what happens in one. A failure names its seed and its events.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as fsp from 'node:fs/promises';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ageOf } from './ages.js';
import { parseName } from './names.js';
import { Scanner } from './scan.js';
import { testDb } from './testdb.js';

const random = (n) => () => { n = (n + 0x6D2B79F5) | 0; let t = Math.imul(n ^ (n >>> 15), 1 | n); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
const INFO = { container: 'matroska', duration: 1_500_000, size: 0, bitrate: 0, video: { index: 0, codec: 'h264', width: 1920, height: 1080 }, audio: [], subs: [], chapters: [] };
const NAMES = ['Amber Harbor', 'Hollow Crown', 'Paper Moon Club'];
const reached = { shared: 0, freed: 0, edited: 0, lost: 0, broken: 0, aborted: 0, scans: 0 };

async function sequence(seed, t) {
  const R = random(seed), int = (n) => Math.floor(R() * n), pick = (a) => a[int(a.length)], chance = (p) => R() < p;
  const root = mkdtempSync(join(tmpdir(), 'krandom-')), db = testDb(), log = [];
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const kind = chance(0.8) ? 'movie' : 'show';
  db.prepare('INSERT INTO libraries VALUES (?, ?, ?)').run('l', 'L', kind);
  db.prepare('INSERT INTO paths VALUES (?, ?)').run('l', root);
  const say = (m) => { log.push(m); if (process.env.LOG) console.log(m); };
  const check = (ok, m) => { if (!ok) assert.fail(`seed ${seed}: ${m}\n${log.join('\n')}`); };

  // ---- the disk. A title is a film or an episode, and each of its files is one of its names.
  const files = new Map(), titles = new Map(); // path: title. title: { nfo, edited }
  const names = (title) => {
    const [n, code] = title.split('|');
    // in a folder of their own, since a single episode beside the film of its name is an extra of that one
    if (!code.startsWith('S')) return [`Films/${n} (${code}).mkv`, `Films/${n} (${code})/${n} (${code}) - 1080p.mkv`, `Films/${n} (${code})/${n} (${code}).mp4`];
    return [`${n} (2008) - ${code}.mkv`, `${n} (2008)/${n} (2008) - ${code}.mkv`, `${n} (2008)/${n} ${code}.mkv`, `${n} (2008)/${n} (2008) - ${code} - Pilot.mkv`, `${n} (2008)/Season 1/${n} - ${code}.mkv`];
  };
  const nfo = (rel) => rel.replace(/\.\w+$/, '.nfo');
  const add = (title) => {
    const rel = pick(names(title).filter((r) => !files.has(r) && !existsSync(join(root, nfo(r)))));
    if (!rel) return;
    if (!titles.has(title)) titles.set(title, { nfo: { rating: pick([null, null, 'R']), labels: pick([[], [], ['gore']]) }, edited: false });
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), 'x'.repeat(1 + int(5000)));
    const { rating, labels } = titles.get(title).nfo, tag = title.includes('|S') ? 'episodedetails' : 'movie';
    if (rating || labels.length) writeFileSync(join(root, nfo(rel)), `<${tag}><title>x</title>${rating ? `<mpaa>${rating}</mpaa>` : ''}${labels.map((l) => `<tag>${l}</tag>`).join('')}</${tag}>`);
    files.set(rel, title);
    return rel;
  };
  const remove = (rel) => { rmSync(join(root, rel)); rmSync(join(root, nfo(rel)), { force: true }); files.delete(rel); };
  const some = () => pick([...files.keys()]);
  const title = () => (kind === 'movie' && chance(0.3) ? `${pick(NAMES)}|${pick([2001, 2008])}` : `${pick(NAMES.slice(0, 2))}|${pick(['S01E01', 'S01E02', 'S01E03-E04', 'S01E05-E06'])}`);

  // ---- the agent, which keeps an edit when its item goes
  const raw = new Map(), edits = new Map(), view = new Map();
  const agent = { up: true, answer: 'yes' };
  const show = (i) => (raw.has(i) ? view.set(i, { ...raw.get(i), ...edits.get(i) }) : view.delete(i));
  const push = async (a) => {
    if (a.library) return;
    if (agent.answer === 'no') throw new Error('nack');
    a.set.forEach((i) => (raw.set(i.id, i), show(i.id)));
    a.del.forEach((i) => (raw.delete(i), show(i)));
    if (agent.answer === 'lost') { reached.lost++; throw new Error('no answer'); }
  };
  const sees = (id, who) => {
    const line = [];
    for (let i = view.get(id); i; i = view.get(i.parent)) { line.push(i); if (!i.parent) break; }
    if (!line.length || line.at(-1).parent || line.some((i) => i.labels.includes(who.block))) return false;
    const rating = line.find((i) => i.rating)?.rating;
    return who.age == null || (!!rating && (ageOf(rating) ?? 99) <= who.age);
  };

  // ---- the scanner
  const dead = new Set();
  let scanner, stopAt = 0, missing = false;
  const step = () => { if (stopAt && !--stopAt) { reached.aborted++; scanner.stop(); } };
  const start = () => {
    scanner = new Scanner({
      db, push, soon: 5, keyframes: async () => [0], have: () => (agent.up ? (i) => view.get(i) ?? null : null),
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
      for (const l of [...x.nfo.labels, ...(x.edited ? ['adult'] : [])]) check(!sees(i, { block: l }), `${is} (${i}) is seen in spite of ${l}`);
      if (x.edited || x.nfo.rating) check(!sees(i, { age: 13 }), `${is} (${i}) is seen by a child`);
    }
    before = now;
  };
  const was = new Map(); // path: title, also of those that are gone
  const scan = async (first) => {
    for (const [r, x] of files) was.set(r, x);
    reached.scans++;
    const st = await scanner.scan('l');
    say(`scan ${st.errors}`);
    if (process.env.LOG) console.log(db.prepare('SELECT f.path, i.iid, p.key FROM file_items i JOIN files f ON f.id = i.file LEFT JOIN pushed p ON p.iid = i.iid').all().map((r) => `    ${r.path.slice(root.length + 1)}: ${r.iid} ${r.key} ${JSON.stringify(view.get(r.iid)?.labels)}`).join('\n'));
    look(first);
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
    }
    before = links();
    if (chance(0.6)) edit();
  }
  // The owner puts the strictest limits on an item, and so on every title that it is. A file of two episodes has two items,
  // and hiding one of those says nothing of the other, so the owner hides both.
  function edit() {
    const id = pick([...new Set([...links().values()].flat())].filter((i) => view.has(i)));
    if (!id) return;
    reached.edited++;
    const all = new Set([id, ...[...links()].filter(([rel]) => bound.get(id).has(was.get(rel))).flatMap(([, ids]) => ids)].filter((i) => view.has(i)));
    for (const i of all) {
      edits.set(i, { rating: 'R', labels: ['adult', ...new Set([...bound.get(i)].flatMap((x) => titles.get(x).nfo.labels))] });
      show(i);
      // a title counts as hidden when each of its items is
      for (const x of bound.get(i)) if ([...bound].every(([o, set]) => !set.has(x) || !view.has(o) || all.has(o))) titles.get(x).edited = true;
    }
    say(`edit ${id} ${[...bound.get(id)]}`);
  }
  await scan(old);
  for (let n = 3 + int(5); n--;) {
    for (let k = 1 + int(2); k--;) {
      const rel = some(), e = pick(['add', 'add', 'copy', 'remove', 'remove', 'remove', 'rename', 'rename', 'edit', 'edit', 'dead', 'missing', 'away', 'restart']);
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
        const to = pick(names(files.get(rel)).filter((r) => !files.has(r) && !existsSync(join(root, nfo(r)))));
        if (!to) continue;
        mkdirSync(dirname(join(root, to)), { recursive: true });
        renameSync(join(root, rel), join(root, to));
        if (existsSync(join(root, nfo(rel)))) renameSync(join(root, nfo(rel)), join(root, nfo(to)));
        files.set(to, files.get(rel));
        files.delete(rel);
        say(`rename ${rel} to ${to}`);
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
    if (i.kind === 'movie' || i.kind === 'episode') check(here.delete(i.id), `${i.title} is left behind`);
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
