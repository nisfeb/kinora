import { EventEmitter } from 'node:events';
import { Unavailable } from './ship.js';

export { Unavailable };

// Everything here comes from the agent. Friends' shelves are hostile input, so
// ids are checked before they can reach a scry path or a URL.
const IID = /^[a-z0-9]{8,32}$/;
const LID = /^[a-z0-9][a-z0-9-]{0,31}$/;
const SHIP = /^~[a-z-]{3,60}$/;
const REF = /^(~[a-z-]{3,60}):([a-z0-9]{8,32})$/;
const PID = /^[a-z0-9][a-z0-9-]{0,31}$/;
const FID = /^[a-z0-9]{12}$/;
const VISIBLE_MS = 60_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms).unref());

// A copy of the agent's catalog and the shelves of friends, kept current by
// facts. It reads everything after each new subscription. While the
// subscription is down, or before the first read ends, every question throws
// Unavailable: the gateway never answers from a cache it cannot trust.
//
// Items are the agent's items plus `ref` and `ship`.
export class Mirror extends EventEmitter {
  ready;
  #ship; #log;
  #live = false;
  #gen = 0;
  #buf = null;
  #own = new Map(); #ownLibs = new Map();
  #shelves = new Map();                 // ship -> {libs: Map, items: Map}
  #profiles = {};
  #all = null; #kids = null;
  #vis = new Map(); #folders = new Map(); #watch = new Map(); #lists = new Map();
  #resolve;
  #loaded = false;
  #asked = 0;

  constructor(ship, log = () => {}) {
    super();
    this.#ship = ship;
    this.#log = log;
    this.ready = new Promise((r) => (this.#resolve = r));
    ship.on('up', (fresh) => {
      if (fresh) return this.#start();
      this.#live = this.#loaded;
      // facts may have been missed while the stream was down: tell the listeners
      if (this.#live) this.emit('changed');
    });
    ship.on('missed', () => this.#start());
    ship.on('down', () => (this.#live = false));
    ship.on('fact', (f) => this.#fact(f));
  }

  get up() { return this.#live; }

  #need() {
    if (!this.#live) throw new Unavailable();
  }

  item(ref) {
    this.#need();
    const m = REF.exec(ref);
    if (!m) return null;
    return (m[1] === this.#ship.name ? this.#own : this.#shelves.get(m[1])?.items)?.get(ref) ?? null;
  }

  children(ref) {
    this.#need();
    if (!this.#kids) {
      this.#kids = new Map();
      for (const i of this.all()) {
        if (!i.parent) continue;
        const k = `${i.ship}:${i.parent}`;
        (this.#kids.get(k) ?? this.#kids.set(k, []).get(k)).push(i);
      }
    }
    return this.#kids.get(ref) ?? [];
  }

  all() {
    this.#need();
    this.#all ??= [...this.#own.values(), ...[...this.#shelves.values()].flatMap((s) => [...s.items.values()])];
    return this.#all;
  }

  // [{ref, ship, lid, name, kind}], ours first
  libs() {
    this.#need();
    const out = [];
    const add = (ship, libs) => libs.forEach((l, lid) => out.push({ ref: `${ship}:${lid}`, ship, lid, ...l }));
    add(this.#ship.name, this.#ownLibs);
    for (const [ship, s] of this.#shelves) add(ship, s.libs);
    return out;
  }

  profiles() {
    this.#need();
    return this.#profiles;
  }

  // A Set of refs the profile may see, as the agent says. Cached until the
  // catalog, a shelf, the profiles, a folder or a group change, or for 60 seconds.
  visible(pid) {
    return this.#minute(this.#vis, pid, `/visible/${pid}`, (r) => {
      const out = new Set(refs(r.refs));
      // The agent leaves out what has no parent, also for the owner, who must be able to find and edit it.
      if (this.#profiles?.[pid]?.owner) for (const ref of this.#own.keys()) out.add(ref);
      return out;
    }, () => new Set());
  }

  // [{fid, name, parent, refs: Set}], the folders the profile may see with the
  // titles in them that it may see, as the agent says. Cached like visible().
  folders(pid) {
    return this.#minute(this.#folders, pid, `/folders-for/${pid}`, folderRows, () => []);
  }

  async #minute(cache, pid, path, shape, empty) {
    this.#need();
    if (!PID.test(pid)) return empty();
    let e = cache.get(pid);
    if (!e || Date.now() - e.at > VISIBLE_MS) {
      e = { at: Date.now(), p: this.#scry(path, shape, empty) };
      cache.set(pid, e);
      e.p.catch(() => cache.get(pid) === e && cache.delete(pid));
    }
    return e.p;
  }

  async may(pid, ref, what) {
    this.#need();
    const m = REF.exec(ref);
    if (!PID.test(pid) || !m || (what !== 'play' && what !== 'load')) return { ok: false, reason: 'missing' };
    return this.#scry(`/may/${pid}/${m[1]}/${m[2]}/${what}`, (r) => {
      if (r.ok === true) return { ok: true, height: Number.isInteger(r.height) ? r.height : null };
      if (r.ok === false && typeof r.reason === 'string') return { ok: false, reason: r.reason };
      throw new Error('bad answer');
    }, () => ({ ok: false, reason: 'missing' }));
  }

  // A Map of ref -> {ref, pos, duration, done, plays, at}
  watch(pid) {
    const shape = (r) => new Map(r.map((w) => [w.ref, w]));
    return this.#cached(this.#watch, pid, `/watch/${pid}`, shape, []);
  }

  lists(pid) {
    return this.#cached(this.#lists, pid, `/lists/${pid}`, (r) => r, { later: [], playlists: {} });
  }

  // An unknown profile has nothing, which is also what the agent says.
  async #cached(cache, pid, path, shape, empty) {
    this.#need();
    if (!PID.test(pid)) return shape(empty);
    let p = cache.get(pid);
    if (!p) {
      p = this.#scry(path, shape, () => shape(empty));
      cache.set(pid, p);
      p.catch(() => cache.get(pid) === p && cache.delete(pid));
    }
    return p;
  }

  // Anything the agent gives that we cannot read means we cannot be sure.
  async #scry(path, shape, onMissing) {
    try {
      return shape(await this.#ship.scry(path));
    } catch (e) {
      if (e.status === 404) return onMissing();
      throw e instanceof Unavailable ? e : new Unavailable('the agent sent something unreadable');
    }
  }

  // ---- reading and following the agent

  async #start() {
    const gen = ++this.#gen;
    this.#live = this.#loaded = false;
    this.#buf = [];
    this.#watch.clear();
    this.#lists.clear();
    for (let wait = 500; gen === this.#gen; wait = Math.min(wait * 2, 10_000)) {
      try {
        this.#buf ??= []; // gone when the replay below failed
        const mark = this.#buf.length;
        const [cat, shelves, profiles] = await Promise.all([
          this.#ship.scry('/catalog'), this.#ship.scry('/shelves'), this.#ship.scry('/profiles'),
        ]);
        if (gen !== this.#gen) return;
        this.#install(cat, shelves, profiles);
        const later = this.#buf.slice(mark);
        this.#buf = null;
        for (const f of later) this.#apply(f);
        if (gen !== this.#gen) return; // a gap in the replay started another read
        this.#loaded = true;
        this.#live = this.#ship.up;
        this.#resolve();
        this.emit('changed');
        return;
      } catch (e) {
        if (!(e instanceof Unavailable) && e.status !== 404) this.#log('the catalog could not be read', e);
        await sleep(wait);
      }
    }
  }

  #install(cat, shelves, profiles) {
    if (!Array.isArray(cat.items) || !cat.libs || typeof cat.libs !== 'object') throw new Error('bad catalog');
    if (!profiles || typeof profiles !== 'object' || !shelves || typeof shelves !== 'object') throw new Error('bad state');
    const me = this.#ship.name;
    this.#own = new Map();
    this.#ownLibs = libMap(cat.libs);
    for (const i of cat.items) this.#put(this.#own, me, i);
    this.#shelves = new Map();
    for (const [ship, s] of Object.entries(shelves)) this.#shelf(ship, s);
    this.#profiles = profiles;
    this.#touch();
  }

  #put(map, ship, i) {
    if (!i || !IID.test(i.id) || (i.parent != null && !IID.test(i.parent)) || !LID.test(i.lib)) return;
    map.set(`${ship}:${i.id}`, { ...i, ref: `${ship}:${i.id}`, ship });
  }

  #shelf(ship, s) {
    if (!SHIP.test(ship) || !s || typeof s !== 'object') return;
    const items = new Map();
    for (const i of Array.isArray(s.items) ? s.items : []) this.#put(items, ship, i);
    this.#shelves.set(ship, { libs: libMap(s.libs ?? {}), items, rev: Number.isSafeInteger(s.rev) ? s.rev : 0 });
  }

  #touch() {
    this.#all = this.#kids = null;
    this.#rights();
  }

  // who may see what is to be asked again
  #rights() {
    this.#vis.clear();
    this.#folders.clear();
  }

  #fact(f) {
    if (!f || typeof f !== 'object') return;
    if (this.#buf && (f.catalog || f.shelf || f['shelf-part'] || f.profiles || f.access)) {
      this.#buf.push(f);
      if (!f.profiles) return; // a removed profile is gone at once, and again after the read
    }
    this.#apply(f);
  }

  #apply(f) {
    const me = this.#ship.name;
    if (f.catalog) {
      const c = f.catalog;
      this.#ownLibs = libMap(c.libs ?? {});
      for (const id of c.del ?? []) this.#own.delete(`${me}:${id}`);
      for (const i of c.set ?? []) this.#put(this.#own, me, i);
      this.#touch();
      this.emit('changed');
    } else if (f.shelf) {
      if (f.shelf.shelf) this.#shelf(f.shelf.ship, f.shelf.shelf);
      else this.#shelves.delete(f.shelf.ship);
      this.#touch();
      this.emit('changed');
    } else if (f['shelf-part']) {
      const { ship, rev, libs, set, del } = f['shelf-part'];
      const sh = this.#shelves.get(ship);
      if (sh && rev <= sh.rev) return; // already in the read
      // a gap means a fact was lost, so read it all again
      if (!sh || rev !== sh.rev + 1) return void this.#start();
      sh.rev = rev;
      sh.libs = libMap(libs ?? {});
      // in the agent's order: an id in both stays
      for (const id of Array.isArray(del) ? del : []) sh.items.delete(`${ship}:${id}`);
      for (const i of Array.isArray(set) ? set : []) this.#put(sh.items, ship, i);
      this.#touch();
      this.emit('changed');
    } else if (f.access) {
      this.#rights();
      this.emit('access');
    } else if (f.profiles) {
      this.#rights();
      this.#watch.clear();
      this.#lists.clear();
      const n = ++this.#asked;
      this.#ship.scry('/profiles').then((p) => {
        if (n !== this.#asked) return; // a later fact asked again
        this.#profiles = p;
        this.#rights(); // what was answered in between came from the old profiles
        this.emit('profiles');
      }, () => this.#start());
    } else if (f.shares !== undefined) {
      this.emit('shares');
    } else if (f.watch) {
      const { pid, ref, watch } = f.watch;
      this.#watch.get(pid)?.then((m) => (watch ? m.set(ref, { ref, ...watch }) : m.delete(ref)), () => {});
      this.emit('watch', f.watch);
    } else if (f.lists) {
      this.#lists.delete(f.lists.pid);
      this.emit('lists', f.lists);
    } else if (f.serve || f.answer || f.revoke || f.stop) {
      const k = Object.keys(f)[0];
      this.emit(k, f[k]);
    }
  }
}

const libMap = (o) =>
  new Map(Object.entries(o).filter(([lid, l]) => LID.test(lid) && l && typeof l === 'object'));

function folderRows(a) {
  if (!Array.isArray(a)) throw new Error('bad folders');
  const ok = a.filter((f) => f && FID.test(f.fid) && typeof f.name === 'string');
  const ids = new Set(ok.map((f) => f.fid));
  return ok.map((f) => ({ fid: f.fid, name: f.name, parent: ids.has(f.parent) ? f.parent : null, refs: new Set(refs(f.refs)) }));
}

function refs(a) {
  if (!Array.isArray(a)) throw new Error('bad refs');
  return a.filter((r) => typeof r === 'string' && REF.test(r));
}
