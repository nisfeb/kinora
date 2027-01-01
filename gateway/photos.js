// Photo libraries, kept by the gateway alone (docs/PHOTOS.md). This is the guard, the lists and the search, and the
// owner's libraries. The background work is in photo-scan.js, the AI in photo-vec.js.
//
// The one rule: `may(who)` gives the ids of the libraries that a profile may see, and every query that a viewer starts
// holds them in its WHERE. What is hidden is then not counted, not ranked and not found: it is not there.
import { EventEmitter } from 'node:events';
import { randomBytes } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import { isAbsolute, sep } from 'node:path';
import { openFile } from './db.js';
import { Work } from './photo-scan.js';
import { DIM, Vec } from './photo-vec.js';

export const fail = (status, error, message) => Object.assign(new Error(message), { status, error });
const bad = (m) => fail(400, 'bad-request', m);
const missing = () => fail(404, 'missing', 'That is not here.');

const steps = [`
  CREATE TABLE libs (id TEXT PRIMARY KEY, name TEXT NOT NULL, saver TEXT NOT NULL DEFAULT 'best', at INTEGER);
  CREATE TABLE roots (lib TEXT NOT NULL REFERENCES libs (id) ON DELETE CASCADE, path TEXT NOT NULL, PRIMARY KEY (lib, path));
  CREATE TABLE allowed (lib TEXT NOT NULL REFERENCES libs (id) ON DELETE CASCADE, pid TEXT NOT NULL, level TEXT NOT NULL DEFAULT 'all', PRIMARY KEY (lib, pid));
  CREATE TABLE photos (id TEXT PRIMARY KEY, lib TEXT NOT NULL REFERENCES libs (id) ON DELETE CASCADE, path TEXT NOT NULL UNIQUE,
                       album TEXT NOT NULL, name TEXT NOT NULL, size INTEGER, mtime INTEGER, taken INTEGER, w INTEGER, h INTEGER,
                       tag TEXT NOT NULL, error TEXT, vec BLOB, cam INTEGER NOT NULL DEFAULT 0, best INTEGER NOT NULL DEFAULT 0, pick INTEGER);
  CREATE INDEX photos_taken ON photos (lib, taken) WHERE w IS NOT NULL;
  CREATE INDEX photos_album ON photos (lib, album, taken) WHERE w IS NOT NULL;
  CREATE INDEX photos_best ON photos (lib, taken) WHERE w IS NOT NULL AND best = 1;
  CREATE INDEX photos_best_album ON photos (lib, album, taken) WHERE w IS NOT NULL AND best = 1;
  CREATE TABLE guide (hash TEXT NOT NULL, kind TEXT NOT NULL, n INTEGER NOT NULL, vec BLOB NOT NULL);
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
  CREATE INDEX photos_todo ON photos (lib) WHERE w IS NULL AND error IS NULL;
  CREATE INDEX photos_novec ON photos (lib) WHERE w IS NOT NULL AND vec IS NULL;
`, `
  CREATE TABLE picks (lib TEXT NOT NULL REFERENCES libs (id) ON DELETE CASCADE, id TEXT NOT NULL, v INTEGER NOT NULL, PRIMARY KEY (lib, id));
  INSERT INTO picks SELECT lib, id, pick FROM photos WHERE pick IS NOT NULL;
`, `
  ALTER TABLE photos ADD COLUMN lewd INTEGER;
  UPDATE photos SET vec = NULL, best = COALESCE(pick, 0) WHERE vec IS NOT NULL;
`];

// A search shows a picture when its vector is close enough to the words. Right hits of SigLIP 2 score 0.06
// ("car") to 0.16, unrelated pictures 0.02 (median), and a thing that is in no picture mostly under 0.06. The best
// comes first, so one wrong picture at the end costs less than a right one that is not found. The knob is CUT.
const CUT = 0.06;

// The last folder is the name of an album. Phones sort into 2024/05, and there "05" alone would say nothing.
export function albumName(album) {
  const m = /(?:^|\/)((?:19|20)\d\d)\/(0[1-9]|1[0-2])$/.exec(album);
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1)).toLocaleDateString('en', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : album.slice(album.lastIndexOf('/') + 1);
}
const SLICE = 1000; // rows of a search between two turns of the event loop
const MONTHS = ['january jan', 'february feb', 'march mar', 'april apr', 'may', 'june jun', 'july jul', 'august aug', 'september sep sept', 'october oct', 'november nov', 'december dec'];
const ID = /^[a-z0-9-]{1,32}$/;
const LEVELS = ['all', 'best'];

const tx = (db, f) => {
  db.exec('BEGIN');
  try { const r = f(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
};
const json = (l) => JSON.stringify(l);
const holds = (a, b) => a === b || b.startsWith(a.endsWith(sep) ? a : a + sep);
export const url = (p, size) => `/api/photos/${p.id}/${p.tag}/${size}`;
const card = (p, owner) => ({
  id: p.id, lib: p.lib, album: p.album, name: p.name, taken: p.taken, w: p.w, h: p.h, thumb: url(p, 'thumb'), view: url(p, 'view'),
  ...(owner && { best: p.best === 1, pick: p.pick === null ? null : p.pick === 1 }),
});
// The one guard. `see` is {all: [lib ids seen whole], best: [lib ids of which only the best ones are seen]}, and this is
// its WHERE. Every query of a viewer holds it, so what is hidden is not counted, ranked, found or made.
const guard = ({ all, best }, args) => {
  const parts = [];
  if (all.length) { parts.push('lib IN (SELECT value FROM json_each(?))'); args.push(json(all)); }
  if (best.length) { parts.push('(best = 1 AND lib IN (SELECT value FROM json_each(?)))'); args.push(json(best)); }
  return parts.length ? `(${parts.join(' OR ')})` : '0';
};

export class Photos extends EventEmitter {
  #profiles; #pruned = 0;

  // dir: the data folder. profiles(): {pid: {owner}} of the ship, which throws Unavailable when it cannot say.
  // ai: options of Vec. busy(): true while anything plays or a media scan runs. every: ms between looks at the folders.
  constructor({ dir, profiles, busy, log = () => {}, every = 0, ai = {}, work = {} }) {
    super();
    this.dir = dir;
    this.db = openFile(dir, 'photos.db', steps);
    this.db.exec('PRAGMA foreign_keys = ON');
    this.#profiles = profiles;
    this.vec = new Vec({ dir, log, ...ai });
    this.work = new Work({ db: this.db, dir, vec: this.vec, busy, log, every, emit: (e, d) => this.emit(e, d), ...work });
  }

  start() { this.work.start(); }
  async stop() {
    this.vec.stop();
    await this.work.stop();
  }
  close() { this.db.close(); }

  // ---- the guard

  // Which libraries this profile may see, and how much: everything for an owner, what the owner let it into (all or only
  // the best) for the rest, nothing for one the ship does not know. Asked again for each request, so that a change holds at once.
  access(who) {
    const ps = this.#profiles();
    this.#prune(ps);
    const me = Object.hasOwn(ps, who.pid) ? ps[who.pid] : null;
    if (!me) return { all: [], best: [], owner: false };
    if (me.owner) return { all: this.db.prepare('SELECT id FROM libs').all().map((r) => r.id), best: [], owner: true };
    const rows = this.db.prepare('SELECT lib, level FROM allowed WHERE pid = ?').all(who.pid);
    return { all: rows.filter((r) => r.level === 'all').map((r) => r.lib), best: rows.filter((r) => r.level === 'best').map((r) => r.lib), owner: false };
  }
  // `best` false leaves out the libraries that the profile sees only the good ones of, for a change that is not of the good ones
  may(who, best = true) { const a = this.access(who); return best ? [...a.all, ...a.best] : a.all; }

  // A profile that is gone must not leave its access to one that is made again with the same id
  forget(pid) { this.db.prepare('DELETE FROM allowed WHERE pid = ?').run(pid); }
  #prune(ps) {
    if (!Object.keys(ps).length || Date.now() - this.#pruned < 1000) return;
    this.#pruned = Date.now();
    this.db.prepare('DELETE FROM allowed WHERE pid NOT IN (SELECT key FROM json_each(?))').run(json(ps));
  }
  prune() { try { this.#pruned = 0; this.#prune(this.#profiles()); } catch { /* the ship is away: nothing is known */ } }

  // what to look in: the library asked for, if it may be seen, else all that may be. `saver` keeps those for the
  // screensaver, and a library that lets it show the best ones alone is then seen as best.
  #scope(who, lib, saver) {
    let { all, best, owner } = this.access(who);
    if (lib !== undefined) {
      if (!all.includes(lib) && !best.includes(lib)) throw missing();
      [all, best] = [all.filter((i) => i === lib), best.filter((i) => i === lib)];
    }
    if (saver) {
      const s = Object.fromEntries(this.db.prepare('SELECT id, saver FROM libs').all().map((r) => [r.id, r.saver]));
      best = [...best, ...all.filter((i) => s[i] === 'best')].filter((i) => s[i] !== 'off');
      all = all.filter((i) => s[i] === 'all');
    }
    return { all, best, owner };
  }

  // ---- what viewers read

  libraries(who) {
    const { all, best, owner } = this.access(who);
    const out = [];
    for (const l of this.db.prepare('SELECT id, name FROM libs WHERE id IN (SELECT value FROM json_each(?))').all(json([...all, ...best]))) {
      const only = best.includes(l.id) ? ' AND best = 1' : '';
      const count = this.db.prepare(`SELECT count(*) AS n FROM photos WHERE lib = ? AND w IS NOT NULL${only}`).get(l.id).n;
      if (!count && !owner) continue;
      const c = this.db.prepare(`SELECT id, tag FROM photos WHERE lib = ? AND w IS NOT NULL${only} ORDER BY taken DESC, id LIMIT 1`).get(l.id);
      out.push({ id: l.id, name: l.name, count, cover: c ? url(c, 'thumb') : null });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }

  albums(who, lib) {
    const see = this.#scope(who, lib);
    const only = see.best.length ? ' AND best = 1' : '';
    const name = this.db.prepare('SELECT name FROM libs WHERE id = ?').get(lib).name;
    return this.db.prepare(`SELECT album, count(*) AS count, min(taken) AS "from", max(taken) AS "to",
        (SELECT id || ' ' || tag FROM photos p WHERE p.lib = ?1 AND p.album = g.album AND p.w IS NOT NULL${only.replace('best', 'p.best')} ORDER BY p.taken DESC, p.id LIMIT 1) AS c
      FROM photos g WHERE lib = ?1 AND w IS NOT NULL${only} GROUP BY album ORDER BY max(taken) DESC, album`).all(lib)
      .map((r) => {
        const [id, tag] = r.c.split(' ');
        return { album: r.album, name: r.album ? albumName(r.album) : name, count: r.count, cover: url({ id, tag }, 'thumb'), from: r.from, to: r.to };
      });
  }

  // q: {lib, album, year, q, sort, dir, saver, at, offset, limit}, all checked by the route
  async list(who, q) {
    const see = this.#scope(who, q.lib, q.saver);
    if (q.best === 0 && !see.owner) throw fail(403, 'forbidden', 'Only the owner sees the others.');
    const args = [];
    let where = `${guard(see, args)} AND w IS NOT NULL`;
    if (q.best !== undefined) where += ` AND best = ${q.best}`;
    if (q.album !== undefined) { where += ' AND album = ?'; args.push(q.album); }
    const db = this.db;
    // the years that the library and the album have, before the year or a search narrows them
    const years = [];
    const top = db.prepare(`SELECT min(taken) AS a, max(taken) AS b FROM photos WHERE ${where}`).get(...args);
    if (top.a !== null) {
      const probe = db.prepare(`SELECT 1 FROM photos WHERE ${where} AND taken >= ? AND taken < ? LIMIT 1`);
      for (let y = new Date(top.b).getUTCFullYear(); y >= new Date(top.a).getUTCFullYear(); y--) {
        if (probe.get(...args, Date.UTC(y, 0, 1), Date.UTC(y + 1, 0, 1))) years.push(y);
      }
    }
    await new Promise(setImmediate); // each step below is one query: the loop is free between them
    if (q.year !== undefined) { where += ' AND taken >= ? AND taken < ?'; args.push(Date.UTC(q.year, 0, 1), Date.UTC(q.year + 1, 0, 1)); }
    if (q.q) {
      const r = await this.#search(who, q, where, args);
      return { ...r, items: r.items.map((p) => card(p, see.owner)), years, months: [] };
    }
    await new Promise(setImmediate);
    const cols = 'id, lib, album, name, taken, w, h, tag, best, pick';
    const total = db.prepare(`SELECT count(*) AS n FROM photos WHERE ${where}`).get(...args).n;
    const asc = q.dir === 'asc';
    const rows = q.sort === 'random'
      ? db.prepare(`SELECT ${cols} FROM photos WHERE ${where} ORDER BY random() LIMIT ?`).all(...args, q.limit)
      : db.prepare(`SELECT ${cols} FROM photos WHERE ${where} ORDER BY taken ${asc ? 'ASC' : 'DESC'}, id LIMIT ? OFFSET ?`).all(...args, q.limit, q.offset);
    await new Promise(setImmediate);
    // the place of one picture in this list: how many come before it. A picture that is not in the list, or not for
    // this profile, is not found by the same query, and is null.
    let at = null;
    if (q.at !== undefined && q.sort !== 'random') {
      const p = db.prepare(`SELECT taken, id FROM photos WHERE ${where} AND id = ?`).get(...args, q.at);
      if (p) at = db.prepare(`SELECT count(*) AS n FROM photos WHERE ${where} AND (taken ${asc ? '<' : '>'} ? OR (taken = ? AND id < ?))`).get(...args, p.taken, p.taken, p.id).n;
    }
    await new Promise(setImmediate);
    // photos per month, for the headings: one pass over the rows. Odd dates (1971, 2099) cost no more than others.
    const months = [];
    if (q.sort !== 'random' && q.offset === 0 && total) {
      const r = db.prepare(`SELECT strftime('%Y-%m', taken / 1000, 'unixepoch') AS m, count(*) AS n FROM photos WHERE ${where} GROUP BY m ORDER BY m ${asc ? 'ASC' : 'DESC'}`).all(...args);
      for (const x of r) months.push([x.m, x.n]);
    }
    return { total, items: rows.map((p) => card(p, see.owner)), years, months, at, ai: false };
  }

  // The best first. The words of the search must be in the name, the album or the date (those come first), or the
  // picture must look like the words to the AI. The access is asked again at the end: the slices take a while.
  async #search(who, q, where, args) {
    const words = q.q.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 || /\d/.test(w)).slice(0, 8);
    let qv = null;
    if (this.vec.state() === 'on') {
      // a search does not wait for a model that is slow to load: the words alone answer then
      qv = await Promise.race([this.vec.ask({ text: q.q.slice(0, 200) }), new Promise((r) => setTimeout(r, 10_000).unref())]).catch(() => null);
      if (qv) qv = new Int8Array(qv.buffer, qv.byteOffset, DIM);
    }
    const sql = this.db.prepare(`SELECT rowid AS r, id, lib, album, name, taken, w, h, tag, best, pick, vec FROM photos WHERE ${where} AND rowid > ? ORDER BY rowid LIMIT ${SLICE}`);
    const hits = [];
    let at = 0, looked = false;
    for (;;) {
      const rows = sql.all(...args, at);
      if (!rows.length) break;
      at = rows.at(-1).r;
      for (const p of rows) {
        let cos = 0;
        if (qv && p.vec?.length === DIM) {
          const v = new Int8Array(p.vec.buffer, p.vec.byteOffset, DIM);
          let s = 0;
          for (let i = 0; i < DIM; i++) s += v[i] * qv[i];
          cos = s / 16129;
          looked = true;
        }
        const d = new Date(p.taken);
        const hay = `${p.name} ${p.album} ${d.getUTCFullYear()} ${MONTHS[d.getUTCMonth()]}`.toLowerCase();
        const text = words.length > 0 && words.every((w) => hay.includes(w));
        if (text || cos >= CUT) hits.push({ s: (text ? 2 : 0) + cos, p });
      }
      if (hits.length > 2000) { hits.sort((a, b) => b.s - a.s || a.p.taken - b.p.taken || (a.p.id < b.p.id ? -1 : 1)); hits.length = 400; }
      await new Promise(setImmediate);
    }
    // an allowed change during the slices holds: what may not be seen now is dropped
    const now = this.#scope(who, q.lib, q.saver), all = new Set(now.all), only = new Set(now.best);
    const best = hits.filter((h) => all.has(h.p.lib) || (only.has(h.p.lib) && h.p.best === 1)).sort((a, b) => b.s - a.s || (a.p.id < b.p.id ? -1 : 1)).slice(0, 200).map((h) => h.p);
    const i = q.at === undefined ? -1 : best.findIndex((p) => p.id === q.at);
    return { total: best.length, items: best.slice(q.offset, q.offset + q.limit), at: i < 0 ? null : i, ai: qv !== null && looked };
  }

  // The file of a picture that this profile may see, made now if it is not there. Access comes first, in the WHERE.
  async file(who, id, tag, size) {
    const args = [id, tag];
    const row = this.db.prepare(`SELECT id, lib, tag, path FROM photos WHERE id = ? AND tag = ? AND w IS NOT NULL AND ${guard(this.#scope(who), args)}`).get(...args);
    if (!row) throw missing();
    return this.work.image(row, size === 'thumb' ? 480 : 1920);
  }

  // ---- the owner's side

  #out(l) {
    const n = (w) => this.db.prepare(`SELECT count(*) AS n FROM photos WHERE lib = ? AND ${w}`).get(l.id).n;
    return {
      id: l.id, name: l.name, saver: l.saver,
      paths: this.db.prepare('SELECT path FROM roots WHERE lib = ? ORDER BY path').all(l.id).map((r) => r.path),
      profiles: Object.fromEntries(this.db.prepare('SELECT pid, level FROM allowed WHERE lib = ? ORDER BY pid').all(l.id).map((r) => [r.pid, r.level])),
      count: n('w IS NOT NULL'), best: n('w IS NOT NULL AND best = 1'), failed: n('error IS NOT NULL'),
    };
  }

  async status() {
    return {
      vips: await this.work.hasVips(), ai: this.vec.state(),
      libs: this.db.prepare('SELECT * FROM libs ORDER BY name').all().map((l) => this.#out(l)),
      scan: this.work.status(),
    };
  }

  // The folders of a library, checked: real folders, and none that holds or lies in a folder of another library.
  async #roots(v, id) {
    if (!Array.isArray(v) || !v.length || v.length > 20 || v.some((p) => typeof p !== 'string' || p.length > 4095 || p.includes('\0') || !isAbsolute(p))) throw bad('paths must be 1 to 20 absolute folders.');
    const real = new Set();
    for (const p of v) {
      const r = await realpath(p).catch(() => null);
      if (!r || !(await stat(r)).isDirectory()) throw bad('One of the folders is not a folder.');
      real.add(r);
    }
    const all = [...real];
    // our own thumbnails are pictures too: a folder that holds the data folder or lies in it would read them, and grow at each scan
    const data = await realpath(this.dir);
    if (all.some((a) => holds(a, data) || holds(data, a))) throw fail(409, 'conflict', 'A photo folder may not hold or lie in the data folder of kinora.');
    const others = this.db.prepare('SELECT path FROM roots WHERE lib != ?').all(id ?? '').map((r) => r.path);
    if (all.some((a) => others.some((o) => holds(a, o) || holds(o, a)) || all.some((b) => a !== b && holds(a, b)))) {
      throw fail(409, 'conflict', 'A photo folder may not hold or lie in another photo folder.');
    }
    return all;
  }

  // b: {name, paths, profiles, saver}. With an id the keys that are not given stay.
  async save(id, b) {
    const old = id === null ? null : this.db.prepare('SELECT * FROM libs WHERE id = ?').get(id);
    if (id !== null && !old) throw missing();
    let name = old?.name;
    if ('name' in b || !old) {
      if (typeof b.name !== 'string' || !b.name.trim() || b.name.length > 80) throw bad('name must be 1 to 80 characters.');
      name = b.name.trim();
    }
    const paths = 'paths' in b || !old ? await this.#roots(b.paths, id) : null;
    let pids = null;
    if ('profiles' in b) {
      const v = b.profiles;
      if (!v || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).length > 50 || Object.entries(v).some(([p, l]) => !ID.test(p) || !LEVELS.includes(l))) throw bad('profiles must map profile ids to all or best.');
      const ps = this.#profiles();
      if (Object.keys(v).some((p) => !Object.hasOwn(ps, p))) throw bad('Pick profiles that exist.');
      pids = Object.entries(v);
    }
    let saver = old ? old.saver : 'best';
    if ('saver' in b) {
      if (!['best', 'all', 'off'].includes(b.saver)) throw bad('saver must be best, all or off.');
      saver = b.saver;
    }
    id ??= randomBytes(6).toString('hex');
    tx(this.db, () => {
      if (old) this.db.prepare('UPDATE libs SET name = ?, saver = ? WHERE id = ?').run(name, saver, id);
      else this.db.prepare('INSERT INTO libs (id, name, saver, at) VALUES (?, ?, ?, ?)').run(id, name, saver, Date.now());
      if (paths) {
        this.db.prepare('DELETE FROM roots WHERE lib = ?').run(id);
        for (const p of paths) this.db.prepare('INSERT INTO roots (lib, path) VALUES (?, ?)').run(id, p);
      }
      if (pids) {
        this.db.prepare('DELETE FROM allowed WHERE lib = ?').run(id);
        for (const [p, l] of pids) this.db.prepare('INSERT INTO allowed (lib, pid, level) VALUES (?, ?, ?)').run(id, p, l);
      }
    });
    if (paths) this.work.kick(id, true);
    this.emit('changed', { lib: id });
    return this.#out(this.db.prepare('SELECT * FROM libs WHERE id = ?').get(id));
  }

  // Forgets a library and deletes its copies. The pictures themselves are not touched. In slices.
  async remove(id) {
    if (!this.db.prepare('SELECT 1 FROM libs WHERE id = ?').get(id)) throw missing();
    this.emit('changed', { lib: id }); // before the library is gone, so that those who could see it are told
    for (;;) {
      const rows = this.db.prepare('SELECT id, tag FROM photos WHERE lib = ? LIMIT 2000').all(id);
      if (!rows.length) break;
      this.db.prepare('DELETE FROM photos WHERE id IN (SELECT value FROM json_each(?))').run(json(rows.map((r) => r.id)));
      await this.work.forget(rows.map((r) => r.tag));
    }
    this.db.prepare('DELETE FROM libs WHERE id = ?').run(id);
    return { ok: true };
  }

  // The owner's choice for one picture: true, false, or null for back to the guess. Answers the picture.
  pick(lib, id, v) {
    if (![true, false, null].includes(v)) throw bad('pick must be true, false or null.');
    const row = this.db.prepare('SELECT * FROM photos WHERE id = ? AND lib = ? AND w IS NOT NULL').get(id, lib);
    if (!row) throw missing();
    const pick = v === null ? null : v ? 1 : 0, best = pick ?? this.work.guess(row);
    // the choice is kept by the id of the picture, which a sweep of its row does not touch: a file that is away for a scan gets it back
    tx(this.db, () => {
      this.db.prepare('UPDATE photos SET pick = ?, best = ? WHERE id = ?').run(pick, best, id);
      if (pick === null) this.db.prepare('DELETE FROM picks WHERE lib = ? AND id = ?').run(lib, id);
      else this.db.prepare('INSERT OR REPLACE INTO picks (lib, id, v) VALUES (?, ?, ?)').run(lib, id, pick);
    });
    this.emit('changed', { lib, best: row.best === 1 || best === 1 });
    return card({ ...row, pick, best }, true);
  }

  scan(id) {
    if (id !== undefined && !this.db.prepare('SELECT 1 FROM libs WHERE id = ?').get(id)) throw missing();
    this.work.kick(id, true);
    return { ok: true };
  }
}
