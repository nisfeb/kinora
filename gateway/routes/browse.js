import { ageOf } from '../ages.js';
import { filesOf } from '../media/open.js';

// Browsing routes. Every answer is built from mirror.visible(pid), so an
// item that is hidden looks exactly like one that does not exist.
const REF = /^~[a-z-]+:[a-z0-9]{8,32}$/;
const TAG = /^[a-z0-9]{1,64}$/;
const ID = /^[a-z0-9-]{1,32}$/;
const FOTO = /^[0-9a-f]{12}$/;
const TYPES = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

export const fail = (status, error, message) => Object.assign(new Error(message), { status, error });
const missing = () => fail(404, 'missing', 'That item is not here.');

export const guard = (fn) => async (a) => {
  try {
    return await fn(a);
  } catch (e) {
    if (e?.name === 'Unavailable') throw fail(503, 'unavailable', 'The ship cannot be reached right now.');
    throw e;
  }
};

export async function poke(ctx, action) {
  if (!ctx.ship.up) throw fail(503, 'ship-down', 'The ship is not running.');
  try {
    await ctx.ship.poke(action);
  } catch (e) {
    // the ship died or the channel broke before the answer, so the change may have gone in
    if (e?.code === 'unknown') throw fail(409, 'unknown', 'The ship may have applied this change. Look at the result before you try again.');
    throw fail(409, 'refused', 'The ship did not accept that change.');
  }
}

export const qs = (query) => (query?.get ? Object.fromEntries(query) : query || {});

export function int(v, def, min, max) {
  if (v === undefined || v === '') return def;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw fail(400, 'bad-request', 'A number is out of range.');
  return n;
}

export const obj = (b) => {
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw fail(400, 'bad-request', 'The body must be an object.');
  return b;
};

const norm = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const words = (s) => norm(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

// Is b one edit apart from the first n letters of a: a changed, missing or extra
// letter, or two swapped? A search asks this of every word, so it cuts no strings.
export function within1(a, n, b) {
  const m = b.length, min = Math.min(n, m);
  if (Math.abs(n - m) > 1) return false;
  let i = 0, k = 0; // letters alike at the start, and after those at the end
  while (i < min && a[i] === b[i]) i++;
  while (k < min - i && a[n - 1 - k] === b[m - 1 - k]) k++;
  const odd = Math.max(n, m) - i - k;
  return odd <= 1 || (odd === 2 && n === m && a[i] === b[i + 1] && a[i + 1] === b[i]);
}

// 0 exact word, 1 word prefix, 2 one typo, Infinity no match.
function tokScore(ws, tok) {
  let best = Infinity;
  for (const w of ws) {
    if (w === tok) return 0;
    if (w.startsWith(tok)) best = Math.min(best, 1);
    else if (tok.length >= 5 && best > 2 && (within1(w, w.length, tok) || (w.length > tok.length && within1(w, tok.length, tok)))) best = 2;
  }
  return best;
}

const allTok = (ws, toks) => {
  let m = 0;
  for (const t of toks) m = Math.max(m, tokScore(ws, t));
  return m;
};

const push = (m, k, v) => (m.get(k)?.push(v) ?? m.set(k, [v]));
const byIndex = (a, b) => (a.it.index ?? 0) - (b.it.index ?? 0) || cmpTitle(a, b);
const cmpTitle = (a, b) => (a.it.sort || a.t).localeCompare(b.it.sort || b.t);

// How a copy of a film differs from the others, as its file name tells.
const EDITION = /\b(despeciali[sz]ed|colou?ri[sz]ed|remastered|extended|unrated|uncut|theatrical|final[ ._-]cut|director'?s[ ._-]cut|special[ ._-]edition|imax|3d)\b/i;

const specials = (n) => (n === 0 ? 1 : 0); // season 0 goes after the others

// The first unwatched episode after the last watched one. Specials wait until the real seasons are through.
function upNext(list, watch) {
  for (const l of [list.filter((e) => e.season), list]) {
    let last = -1, at = 0;
    l.forEach((e, i) => {
      const w = watch.get(e.ref);
      if (w?.done && w.at >= at) { last = i; at = w.at; }
    });
    const n = l.slice(last + 1).find((e) => !watch.get(e.ref)?.done);
    if (n) return n;
  }
  return null;
}

const cores = new WeakMap();

// Release order: the day when there is one, else the year. A string, so that a day and a year sort together.
const when = (n) => n.it.aired || String(n.it.year ?? 0).padStart(4, '0');

// Who is in which title. It takes a while with many titles, so it is built when a search or a person asks, in small turns, and once for each index.
// A season has none, and a track's artist is no person.
const peopleOf = (x) => x.pp ??= (async () => {
  const people = new Map();
  let t = performance.now();
  for (const n of x.byRef.values()) {
    if (n.kind === 'season' || n.kind === 'track') continue;
    for (const p of (n.it.people ?? []).slice(0, 100)) {
      const k = norm(p.name);
      if (k) (people.get(k) ?? people.set(k, { k, name: p.name, w: words(p.name).slice(0, 20), ns: [] }).get(k)).ns.push(n);
    }
    if (performance.now() - t > 10) { await new Promise((r) => setImmediate(r)); t = performance.now(); }
  }
  return people;
})();

// The index and the card builder, shared with the admin preview.
export function core(ctx) {
  if (cores.has(ctx)) return cores.get(ctx);
  const self = () => ctx.ship.name;
  let cached = null;
  ctx.mirror.on('changed', () => { cached = null; });

  async function build() {
    const byRef = new Map();
    for (const it of await ctx.mirror.all()) {
      const ship = it.ship ?? self();
      byRef.set(`${ship}:${it.id}`, {
        it, ship, kind: it.kind, ref: `${ship}:${it.id}`, from: ship === self() ? null : ship,
        parent: it.parent ? `${ship}:${it.parent}` : null,
        t: norm(it.title), w: words(it.title).slice(0, 60),
      });
      const n = byRef.get(`${ship}:${it.id}`);
      // a friend may send any number of words, and every search goes through them
      n.wo = [...n.w, ...[...(it.genres ?? []), ...(it.collections ?? [])].slice(0, 100).flatMap(words)].slice(0, 100);
    }
    const kids = new Map(), eps = new Map();
    for (const n of byRef.values()) if (n.parent) push(kids, n.parent, n);
    for (const n of byRef.values()) {
      if (n.kind !== 'episode') continue;
      let root = n, hops = 0, season = 0;
      while (root.parent && byRef.has(root.parent) && hops++ < 4) {
        root = byRef.get(root.parent);
        if (root.kind === 'season') season = root.it.index ?? 0;
      }
      if (root.kind !== 'show') continue;
      n.show = root.ref;
      n.season = season;
      push(eps, root.ref, n);
    }
    for (const l of eps.values()) l.sort((a, b) => specials(a.season) - specials(b.season) || a.season - b.season || byIndex(a, b));
    return { byRef, kids, eps };
  }


  function card(x, n, st, vis) {
    const it = n.it;
    const art = {};
    for (const [k, tag] of Object.entries(it.art ?? {})) {
      if (TAG.test(tag) && /^[a-z]+$/.test(k)) art[k] = `/api/art/${n.ref}/${k}/${tag}`;
    }
    let eps = null;
    if (n.kind === 'show') eps = x.eps.get(n.ref) ?? [];
    else if (n.kind === 'season') eps = (x.kids.get(n.ref) ?? []).filter((k) => k.kind === 'episode');
    const w = st.watch.get(n.ref);
    return {
      ...it, ref: n.ref, ship: n.ship, from: n.from, art,
      parent: n.parent && vis.has(n.parent) ? it.parent : null,
      ...(n.kind === 'episode' && { show: vis.has(n.show) ? x.byRef.get(n.show).it.title : null, season: vis.has(n.show) ? n.season : null }),
      watch: w ? { pos: w.pos, duration: w.duration, done: w.done } : null,
      later: st.later.has(n.ref),
      unwatched: eps && eps.filter((e) => vis.has(e.ref) && !st.watch.get(e.ref)?.done).length,
    };
  }

  // a failed build is not kept, so one stream blip does not stay until the catalog changes
  const ix = () => {
    if (!cached) {
      const p = cached = build().catch((e) => {
        if (cached === p) cached = null;
        throw e;
      });
    }
    return cached;
  };
  const c = { ix, card };
  cores.set(ctx, c);
  return c;
}

export function browse(ctx) {
  const { ix, card } = core(ctx);

  // What every request needs: the index, what this profile may see, its marks.
  async function scope(who) {
    const [x, vis, watch, lists] = await Promise.all([
      ix(), ctx.mirror.visible(who.pid), ctx.mirror.watch(who.pid), ctx.mirror.lists(who.pid),
    ]);
    const st = { watch, later: new Set(lists?.later ?? []) };
    return { x, vis, st, lists, card: (n) => card(x, n, st, vis) };
  }

  // What TMDB gave for each of our own films and shows, as ids only: cast, collection, recommendations.
  // It tells nothing about who may see what. Every user of it asks `vis` first.
  // The match of a title is the id that the scan kept for it in `titles`, whatever the title is called now.
  // It is kept row by row: only a row that changed is read again, and the work is cut into short turns,
  // so that a large library never holds up the streams. A change of the mirror does not drop it.
  const idx = { meta: new Map(), byTag: new Map(), known: new Map(), applied: new Map() };
  const NONE = { meta: new Map(), byTag: new Map() };
  let done = null, building = null;
  const turn = () => new Promise((r) => setImmediate(r));
  async function refresh(x, t, a, b) {
    const picks = new Map(ctx.db.prepare('SELECT iid, tmdb FROM titles').all().map((r) => [r.iid, r.tmdb]));
    await turn();
    const at = new Map(ctx.db.prepare("SELECT key, at a FROM tmdb WHERE key LIKE 'by|%'").all().map((r) => [r.key, r.a]));
    const seen = new Set();
    let t0 = performance.now();
    for (const n of x.byRef.values()) {
      if (performance.now() - t0 > 10) { await turn(); t0 = performance.now(); }
      if (n.from || (n.kind !== 'movie' && n.kind !== 'show')) continue;
      seen.add(n.ref);
      const id = picks.get(n.it.id) ?? null; // "none of these" is a choice too
      const when = id && at.get(`by|${n.kind}|${id}`);
      const sig = `${id}@${when || 0}`;
      if (idx.known.get(n.ref) === sig) continue;
      idx.known.set(n.ref, sig);
      const d = when ? t.byId(n.kind, id) : null;
      if (!d) { idx.meta.delete(n.ref); continue; }
      idx.meta.set(n.ref, { id: d.id, coll: d.coll ?? null, trailer: d.trailer ?? null, recs: new Set(d.recs ?? []), faces: (d.faces ?? []).map((f) => ({ k: norm(f.name), id: f.id, path: f.photo, tag: null })) });
    }
    for (const ref of idx.known.keys()) if (!seen.has(ref)) { idx.known.delete(ref); idx.meta.delete(ref); }
    done = { x, a, b, at: Date.now() };
  }
  async function web(x) {
    const t = ctx.tmdb;
    if (!t?.on) return NONE;
    for (;;) {
      const a = ctx.titlesRev ?? 0, b = t.rev;
      if (done && done.x === x && done.a === a && done.b === b && Date.now() - done.at < 600_000) return idx;
      if (building) { await building.catch(() => {}); continue; }
      building = refresh(x, t, a, b).finally(() => { building = null; });
      await building;
    }
  }
  // Two files of one film can be two titles, since their names differ. The same TMDB film in one library is one film, and a
  // list shows one card for it. The titles stay as they are, so nothing that is kept for one of them is lost.
  const filmOf = (w, n) => { const id = n.kind === 'movie' && !n.from && w.meta.get(n.ref)?.id; return id ? `${n.it.lib} ${id}` : null; };
  // Keeps the order. The copy that was watched last stands for the film, and else the best one.
  function once(w, st, list) {
    const first = new Map(), out = [];
    const at = (n) => st.watch.get(n.ref)?.at ?? 0, v = (n, k) => n.it[k] ?? 0;
    for (const n of list) {
      const k = filmOf(w, n), i = k === null ? undefined : first.get(k), b = out[i];
      if (i === undefined) { if (k !== null) first.set(k, out.length); out.push(n); }
      else if ((at(n) - at(b) || v(n, 'height') - v(b, 'height') || v(n, 'duration') - v(b, 'duration')) > 0) out[i] = n;
    }
    return out;
  }
  // The addresses of pictures come from a hash of the path, so they are made when a page needs them.
  const photoUrl = (f) => (f.path ? `/api/person/photo/${(f.tag ??= ctx.tmdb.tag(f.path))}` : null);
  // tag to picture, for the photo route only, made from what changed since it was asked last
  async function tagged(x) {
    const w = await web(x);
    if (w === NONE) return w;
    let t0 = performance.now();
    const off = (ref, m) => { for (const f of m.faces) { const e = f.path && w.byTag.get(f.tag); e?.refs.delete(ref); if (e && !e.refs.size) w.byTag.delete(f.tag); } };
    for (const [ref, m] of w.meta) {
      if (w.applied.get(ref) === m) continue;
      if (performance.now() - t0 > 10) { await turn(); t0 = performance.now(); }
      if (w.applied.has(ref)) off(ref, w.applied.get(ref));
      w.applied.set(ref, m);
      for (const f of m.faces) if (f.path) { photoUrl(f); (w.byTag.get(f.tag) ?? w.byTag.set(f.tag, { path: f.path, refs: new Set() }).get(f.tag)).refs.add(ref); }
    }
    for (const [ref, m] of w.applied) if (w.meta.get(ref) !== m) { off(ref, m); w.applied.delete(ref); }
    return w;
  }

  const refOf = (v) => {
    if (typeof v !== 'string' || !REF.test(v)) throw missing();
    return v;
  };

  const isOwner = async (who) => (await ctx.mirror.profiles())?.[who.pid]?.owner === true;

  const home = async ({ who }) => {
    const { x, vis, st, card: c } = await scope(who);
    const rows = [], w = await web(x);
    const row = (id, title, kind, ns) => ns.length && rows.push({ id, title, kind, items: (kind === 'later' ? ns : once(w, st, ns)).slice(0, 20).map(c) });

    const cont = [];
    for (const [ref, w] of st.watch) {
      const n = x.byRef.get(ref);
      if (!n || n.kind === 'track' || w.done || !(w.duration > 0) || !vis.has(ref)) continue; // a position inside a song is not kept
      const pct = (w.pos / w.duration) * 100;
      if (pct >= 2 && pct <= 92) cont.push([w.at, n]);
    }
    cont.sort((a, b) => b[0] - a[0]);
    const shows = new Set(), cn = [];
    for (const [, n] of cont) {
      const k = n.show ?? n.ref;
      if (!shows.has(k)) { shows.add(k); cn.push(n); }
    }
    row('continue', 'Continue watching', 'continue', cn);

    const next = [];
    for (const [show, all] of x.eps) {
      if (shows.has(show)) continue;
      const list = all.filter((e) => vis.has(e.ref));
      const seen = list.map((e) => st.watch.get(e.ref)).filter((w) => w?.done);
      const n = seen.length && upNext(list, st.watch);
      if (n) next.push([Math.max(...seen.map((w) => w.at)), n]);
    }
    next.sort((a, b) => b[0] - a[0]);
    row('next', 'Next up', 'next', next.map((p) => p[1]));

    // What was played, newest first. An episode counts for its show, and what goes on in a row above is not told twice.
    const told = new Set([...cn, ...next.map((p) => p[1])].map((n) => n.show ?? n.ref)), played = new Map();
    for (const [ref, w] of st.watch) {
      const n = x.byRef.get(ref);
      if (!n || n.kind === 'track' || !vis.has(ref) || !(w.done || w.pos > 0 || w.plays > 0)) continue;
      const t = n.show && vis.has(n.show) ? x.byRef.get(n.show) : n;
      if (!told.has(n.show ?? n.ref) && !(played.get(t.ref)?.at >= w.at)) played.set(t.ref, { n: t, at: w.at });
    }
    row('played', 'Recently played', 'played', [...played.values()].sort((a, b) => b.at - a.at).map((g) => g.n));

    const recent = new Map(), friends = new Map(), music = [];
    for (const n of x.byRef.values()) {
      if (!vis.has(n.ref)) continue;
      if (!n.from && (n.kind === 'movie' || n.kind === 'episode')) {
        const t = n.kind === 'episode' && n.show && vis.has(n.show) ? x.byRef.get(n.show) : n;
        const g = recent.get(t.ref);
        if (!g || n.it.added > g.at) recent.set(t.ref, { n: t, at: n.it.added, lib: n.it.lib });
      }
      if (n.from && (n.kind === 'movie' || n.kind === 'show' || n.kind === 'album')) push(friends, n.from, n);
      if (!n.from && n.kind === 'album') music.push(n);
    }
    const byAdded = (a, b) => b.it.added - a.it.added;
    // one row for each library, in the order of the tabs, so that a new season does not push the films away
    const fresh = [...recent.values()].sort((a, b) => b.at - a.at);
    for (const l of await ctx.mirror.libs()) {
      if (l.ship === ctx.ship.name) row(`recent-${l.lid}`, `Recently added in ${l.name}`, 'recent', fresh.filter((g) => g.lib === l.lid).map((g) => g.n));
    }
    row('recent-music', 'Recently added music', 'recent', music.sort((a, b) => b.it.added - a.it.added));
    row('later', 'Watch later', 'later', [...st.later].map((r) => x.byRef.get(r)).filter((n) => n && vis.has(n.ref)));
    for (const [ship, ns] of [...friends].sort()) row(`friend-${ship}`, `From ${ship}`, 'friend', ns.sort(byAdded));
    return { rows };
  };

  const libraries = async ({ who }) => {
    const { x, vis, st } = await scope(who);
    const count = new Map();
    for (const n of once(await web(x), st, x.byRef.values().filter((n) => vis.has(n.ref)))) {
      if ((n.kind === 'movie' || n.kind === 'show' || n.kind === 'artist') && vis.has(n.ref)) count.set(`${n.ship}:${n.it.lib}`, (count.get(`${n.ship}:${n.it.lib}`) ?? 0) + 1);
    }
    const owner = await isOwner(who);
    const out = [];
    for (const l of await ctx.mirror.libs()) {
      const ref = `${l.ship}:${l.lid}`, n = count.get(ref) ?? 0;
      // A profile must not learn of a library it can see nothing in.
      if (n || (owner && l.ship === ctx.ship.name)) out.push({ ref, name: l.name, kind: l.kind, from: l.ship === ctx.ship.name ? null : l.ship, count: n });
    }
    return out;
  };

  // A trailer plays from YouTube, which is told of the viewer, so a profile with an age limit, its own or a group's, gets none.
  // What the agent cannot say is no.
  let ages = { at: 0, p: null };
  const mayTrailer = async (pid) => {
    if (Date.now() - ages.at > 60_000) ages = { at: Date.now(), p: ctx.ship.scry('/access').then((a) => a?.profiles ?? null, () => null) };
    const lim = (await ages.p)?.[pid];
    return Boolean(lim) && lim.age == null;
  };

  const items = async ({ who, query }) => {
    const q = qs(query);
    const dir = q.dir ?? null;
    if (dir && dir !== 'asc' && dir !== 'desc') throw fail(400, 'bad-request', 'dir is asc or desc.');
    const sort = q.sort ?? 'title';
    const keys = {
      // an album sorts by year and a track by its number, which is right only inside the artist or the album
      title: (n) => (n.kind === 'album' || n.kind === 'track' ? n.t.replace(/^(?:the|a|an) /, '') : n.it.sort || n.t), added: (n) => n.it.added, year: when, duration: (n) => n.it.duration ?? 0,
      rating: (n) => ageOf(n.it.rating), // null when unknown, and those go last
    };
    if (sort !== 'random' && !Object.hasOwn(keys, sort)) throw fail(400, 'bad-request', 'Unknown sort.');
    const year = int(q.year, null, 0, 3000), offset = int(q.offset, 0, 0, 1e7), limit = int(q.limit, 60, 1, 200);
    const { x, vis, st, card: c } = await scope(who);
    if (q.kind && !['movie', 'show', 'artist', 'album', 'track'].includes(q.kind)) throw fail(400, 'bad-request', 'Unknown kind.');
    // a folder holds films, shows, artists and albums, and its count in /api/folders has all of them
    const kinds = q.kind ? [q.kind] : q.lib ? ['movie', 'show', 'artist'] : q.folder !== undefined ? ['movie', 'show', 'artist', 'album'] : ['movie', 'show'];
    let list = [...x.byRef.values()].filter((n) => kinds.includes(n.kind) && vis.has(n.ref));
    if (q.lib) list = list.filter((n) => `${n.ship}:${n.it.lib}` === q.lib);
    if (q.folder !== undefined) {
      // Only a folder that this profile may see, and only its titles that it may see. A hidden folder is a missing one.
      const rows = await ctx.mirror.folders(who.pid);
      if (!rows.some((f) => f.fid === q.folder)) throw missing();
      const ids = new Set([q.folder]);
      if (q.deep !== '0') for (let grew = true; grew;) { grew = false; for (const f of rows) if (!ids.has(f.fid) && ids.has(f.parent)) grew = !!ids.add(f.fid); }
      const inside = new Set(rows.filter((f) => ids.has(f.fid)).flatMap((f) => [...f.refs]));
      list = list.filter((n) => inside.has(n.ref));
    }
    const facet = (f) => [...new Set(list.flatMap((n) => f(n.it) ?? []))];
    const genres = facet((i) => i.genres).sort(), collections = facet((i) => i.collections).sort(), labels = facet((i) => i.labels).sort();
    const years = facet((i) => (i.year ? [i.year] : [])).sort((a, b) => b - a);
    if (q.genre) list = list.filter((n) => n.it.genres?.includes(q.genre));
    for (const l of query?.getAll ? query.getAll('label').slice(0, 20) : [].concat(q.label ?? [])) list = list.filter((n) => n.it.labels?.includes(l));
    if (q.collection) list = list.filter((n) => n.it.collections?.includes(q.collection));
    if (year !== null) list = list.filter((n) => n.it.year === year);
    const w = await web(x), same = new Map(); // after the filters, which may fit one copy only, and before "unwatched", which one watched copy answers
    for (const n of list) { const k = filmOf(w, n); if (k) push(same, k, n.ref); }
    list = once(w, st, list);
    if (q.unwatched === '1') list = list.filter((n) => (n.kind === 'show' ? c(n).unwatched > 0 : !st.watch.get(n.ref)?.done));
    // Surprise me: films up to so many minutes. The same list as above, so the same visibility.
    if (q.maxDuration !== undefined) { const ms = int(q.maxDuration, 0, 1, 1e5) * 60000; list = list.filter((n) => n.it.duration > 0 && n.it.duration <= ms); }
    if (sort === 'random') { // a fresh order each time, so it is for the first page only
      for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
      return { total: list.length, items: list.slice(0, limit).map(c), genres, years, collections, labels };
    }
    const k = keys[sort], sign = (dir ?? (sort === 'title' ? 'asc' : 'desc')) === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      const x = k(a), y = k(b);
      if (x === null || y === null) return x === y ? cmpTitle(a, b) : x === null ? 1 : -1; // unknown last, either way
      return (x < y ? -1 : x > y ? 1 : 0) * sign || cmpTitle(a, b); // ties run A to Z, either way
    });
    // the other copies, so that what the owner does with selected cards is done to all of them
    const all = (n) => { const o = same.get(filmOf(w, n))?.filter((r) => r !== n.ref); return o?.length ? { ...c(n), copies: o } : c(n); };
    return { total: list.length, items: list.slice(offset, offset + limit).map(all), genres, years, collections, labels };
  };

  const detail = async ({ who, params }) => {
    const ref = refOf(params.ref);
    const s = await scope(who);
    const { x, vis, card: c } = s;
    const n = vis.has(ref) && x.byRef.get(ref);
    if (!n) throw missing();
    const parents = [];
    for (let p = n, i = 0; p.parent && i < 4; i++) {
      p = x.byRef.get(p.parent);
      if (!p) break;
      if (vis.has(p.ref)) parents.unshift(p);
    }
    const children = (x.kids.get(ref) ?? []).filter((k) => vis.has(k.ref)).sort(n.kind === 'album' ? cmpTitle : n.kind === 'show' ? (a, b) => specials(a.it.index) - specials(b.it.index) || byIndex(a, b) : byIndex); // discs, then tracks
    let next = null;
    const list = (n.kind === 'episode' ? x.eps.get(n.show) : n.kind === 'show' ? x.eps.get(ref) : n.kind === 'season' ? children.filter((k) => k.kind === 'episode') : null)?.filter((e) => vis.has(e.ref));
    if (list && n.kind === 'episode') next = list.slice(list.indexOf(n) + 1).find((e) => !e.season === !n.season) ?? null; // as in the player: no running on into the specials
    else if (list) next = upNext(list, s.st.watch) ?? list.find((e) => e.season) ?? list[0] ?? null; // all watched: from the start
    let related = [], inSeries = new Set(), faces = null, series = null, trailer = null, versions = null;
    if (n.kind === 'movie' || n.kind === 'show') {
      const w = await web(x);
      const me = w.meta.get(ref);
      const film = filmOf(w, n), twins = film ? [...x.byRef.values()].filter((o) => vis.has(o.ref) && filmOf(w, o) === film) : [];
      if (twins.length > 1) versions = twins.map((o) => {
        const f = filesOf(ctx.db, o.it.id)[0];
        return { ref: o.ref, height: o.it.height ?? 0, duration: o.it.duration ?? 0, size: f?.r.size ?? 0, edition: f ? EDITION.exec(f.r.path.split('/').slice(-2).join('/'))?.[1].toLowerCase().replace(/[._-]/g, ' ') ?? '' : '' };
      }).sort((a, b) => b.height - a.height || b.size - a.size);
      // only folders that this viewer may see give points, or the order would show the others
      const inFolder = new Map();
      for (const f of await ctx.mirror.folders(who.pid)) for (const r of f.refs) push(inFolder, r, f.fid);
      const mine = inFolder.get(ref) ?? [];
      // who is in both: counted from the people of this title, not by walking the names of all the others
      const together = new Map(), pp = await peopleOf(x);
      for (const k of new Set((n.it.people ?? []).map((p) => norm(p.name)))) for (const o of pp.get(k)?.ns ?? []) together.set(o, (together.get(o) ?? 0) + 1);
      // the films of the first series of this one that the viewer may see, in release order. "More like this" leaves them out.
      if (n.kind === 'movie') {
        for (const name of n.it.collections ?? []) {
          const all = [...x.byRef.values()].filter((o) => o !== n && !twins.includes(o) && o.kind === 'movie' && vis.has(o.ref) && o.it.collections?.includes(name))
            .sort((a, b) => (when(a) < when(b) ? -1 : when(a) > when(b) ? 1 : 0) || cmpTitle(a, b));
          if (all.length) { series = { name, items: once(w, s.st, all).slice(0, 60) }; inSeries = new Set(all); break; }
        }
      }
      if (me?.trailer && await mayTrailer(who.pid)) trailer = me.trailer;
      const scored = [];
      for (const o of x.byRef.values()) {
        if (twins.includes(o) || o === n || o.kind !== n.kind || !vis.has(o.ref) || inSeries.has(o)) continue;
        const both = (a, b) => (a ?? []).filter((v) => b?.includes(v)).length;
        const you = w.meta.get(o.ref);
        let sc = 0;
        if (both(n.it.collections, o.it.collections) || (me?.coll && me.coll === you?.coll)) sc += 5;
        if (me && you && (me.recs.has(you.id) || you.recs.has(me.id))) sc += 4;
        sc += 3 * both(mine, inFolder.get(o.ref));
        sc += 2 * (both(n.it.labels, o.it.labels) + both(n.it.genres, o.it.genres));
        sc += Math.min(3, together.get(o) ?? 0);
        if (sc) scored.push([sc, o]);
      }
      scored.sort((a, b) => b[0] - a[0] || cmpTitle(a[1], b[1]));
      related = once(w, s.st, scored.map((p) => p[1])).slice(0, 12);
      // a picture for each person that the page lists, by name, so that a name the owner typed never gets one by chance
      if (me) {
        for (const p of n.it.people ?? []) {
          const f = me.faces.find((g) => g.k === norm(p.name) && g.path);
          if (f) (faces ??= {})[p.name] = photoUrl(f);
        }
      }
    }
    // the agent decides, and only a yes or no is told
    let download = false, save = false;
    if (n.kind === 'movie' || n.kind === 'episode' || n.kind === 'track') {
      try { download = !!(await ctx.mirror.may(who.pid, ref, 'load')).ok; } catch { /* no answer is no */ }
    }
    // for the owner, a friend's film or show can go into our own library
    if (who.owner && n.from) {
      if (n.kind === 'movie' || n.kind === 'episode') save = download;
      else if (n.kind === 'show' || n.kind === 'season') save = !!(await ctx.mirror.may(who.pid, ref, 'load').catch(() => null))?.ok;
    }
    return {
      ...c(n), parents: parents.map(c), children: children.map(c), next: next && c(next), related: related.map(c), ...(series && { series: { name: series.name, items: series.items.map(c) } }), ...(trailer && { trailer }), ...(faces && { faces }), ...(versions && { versions }), download, ...(save && { save }),
    };
  };

  const search = async ({ who, query }) => {
    const q = norm(String(qs(query).q ?? '').slice(0, 100)).replace(/\s+/g, ' ').trim();
    const toks = words(q);
    if (!toks.length) return { items: [], people: [] };
    const { x, vis, st, card: c } = await scope(who);
    const hits = [];
    for (const n of x.byRef.values()) {
      if (n.kind === 'season' || !vis.has(n.ref)) continue;
      let s;
      const tm = allTok(n.w, toks);
      if (n.t === q) s = 0;
      else if (n.t.startsWith(q)) s = 1;
      else if (tm < Infinity) s = 2 + tm;
      else {
        const m = allTok(n.wo, toks);
        if (m === Infinity) continue;
        s = 6 + m;
      }
      hits.push([s + (n.kind === 'episode' ? 0.5 : 0), n]);
    }
    const rank = { artist: 0, album: 1, track: 2 };
    hits.sort((a, b) => a[0] - b[0] || (rank[a[1].kind] ?? 0) - (rank[b[1].kind] ?? 0) || cmpTitle(a[1], b[1]));
    const names = [];
    for (const p of (await peopleOf(x)).values()) {
      const s = allTok(p.w, toks);
      if (s < Infinity) names.push([s, p]);
    }
    names.sort((a, b) => a[0] - b[0] || a[1].name.localeCompare(b[1].name));
    const people = [], w = await web(x);
    for (const [, p] of names) {
      const ns = p.ns.filter((n) => vis.has(n.ref));
      // the first spelling that was seen may be of a title that is hidden: say it as a visible title does
      if (ns.length) people.push({ name: ns[0].it.people?.find((q) => norm(q.name) === p.k)?.name ?? p.name, items: once(w, st, ns.sort(cmpTitle)).slice(0, 20).map(c) });
      if (people.length === 10) break;
    }
    return { items: once(w, st, hits.map((h) => h[1])).slice(0, 40).map(c), people };
  };

  const person = async ({ who, query }) => {
    const name = String(qs(query).name ?? '').slice(0, 200);
    const { x, vis, st, card: c } = await scope(who);
    const w = await web(x);
    const ns = ((await peopleOf(x)).get(norm(name))?.ns ?? []).filter((n) => vis.has(n.ref));
    const out = { name, items: once(w, st, ns.sort(cmpTitle)).slice(0, 200).map(c), bio: null, born: null, died: null, place: null, photo: null };
    // Only the titles that this viewer sees name a TMDB id. One id gives a page, two give none.
    const key = norm(name), found = new Map();
    for (const n of ns) for (const f of w.meta.get(n.ref)?.faces ?? []) if (f.k === key) found.set(f.id, f);
    if (found.size !== 1) return out;
    const [[id, f]] = found;
    out.photo = photoUrl(f);
    const p = await ctx.tmdb.person(id).catch(() => null);
    if (p) Object.assign(out, { bio: p.bio || null, born: p.born || null, died: p.died || null, place: p.place || null });
    return out;
  };

  // The photo of a person who is in a title that this viewer may see. Any other tag is missing.
  const shots = new Map();
  const photo = async ({ req, res, who, params, query }) => {
    const { x, vis } = await scope(who);
    const e = typeof params.tag === 'string' && FOTO.test(params.tag) && (await tagged(x)).byTag.get(params.tag);
    if (!e || ![...e.refs].some((r) => vis.has(r))) throw missing();
    const w = int(qs(query).w, 185, 16, 4000);
    const at = `tmdb:${w <= 64 ? 'w45' : w <= 190 ? 'w185' : 'h632'}${e.path}`;
    let buf = shots.get(at);
    if (!buf) {
      buf = await ctx.tmdb.image(at).catch(() => { throw missing(); });
      if (shots.size >= 100) shots.delete(shots.keys().next().value);
      shots.set(at, buf);
    }
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader('Content-Type', 'image/jpeg');
    res.end(buf);
  };

  const art = async ({ req, res, who, params, query }) => {
    const { ref, kind, tag } = params;
    const { x, vis } = await scope(who);
    const n = typeof ref === 'string' && REF.test(ref) && vis.has(ref) && x.byRef.get(ref);
    if (!n || !/^[a-z]+$/.test(kind) || n.it.art?.[kind] !== tag) throw missing();
    const w = int(qs(query).w, null, 16, 4000);
    let file = await (n.from
      ? ctx.remote.art({ ship: n.from, iid: n.it.id, pid: who.pid, kind, tag, w }).catch((e) => { if (e.name === 'Unavailable') throw e; return null; })
      : w ? ctx.art.scaled(tag, w) : ctx.art.file(tag));
    // the owner's chosen picture that cannot be had now: the found one shows, for a short while only
    const stand = !file && !n.from && (file = await ctx.artFallback?.(n.it.id, kind, tag, w));
    if (!file) throw missing();
    const send = ctx.sendFile ?? (await import('../http.js')).sendFile;
    res.setHeader('Cache-Control', stand ? 'private, max-age=60' : 'private, max-age=31536000, immutable');
    await send(req, res, file, TYPES[file.slice(file.lastIndexOf('.')).toLowerCase()] ?? 'application/octet-stream');
  };

  const needVisible = async (who, refs) => {
    const vis = await ctx.mirror.visible(who.pid);
    for (const r of refs) if (!vis.has(refOf(r))) throw missing();
  };

  const watched = async ({ who, body }) => {
    const b = obj(body);
    if (!Array.isArray(b.refs) || !b.refs.length || b.refs.length > 200 || typeof b.done !== 'boolean') {
      throw fail(400, 'bad-request', 'Send refs and done.');
    }
    await needVisible(who, b.refs);
    await poke(ctx, { watched: { pid: who.pid, refs: b.refs, done: b.done } });
    return { ok: true };
  };

  const later = async ({ who, body }) => {
    const b = obj(body);
    if (typeof b.on !== 'boolean') throw fail(400, 'bad-request', 'Send ref and on.');
    await needVisible(who, [b.ref]);
    await poke(ctx, { later: { pid: who.pid, ref: b.ref, on: b.on } });
    return { ok: true };
  };

  const getLists = async ({ who }) => {
    const { x, vis, lists, card: c } = await scope(who);
    const cards = (refs) => (refs ?? []).map((r) => x.byRef.get(r)).filter((n) => n && vis.has(n.ref)).map(c);
    return {
      later: cards(lists?.later),
      playlists: Object.entries(lists?.playlists ?? {}).map(([id, p]) => ({ id, name: p.name, at: p.at, items: cards(p.items) }))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })), // the ship keeps them in no order
    };
  };

  const putList = async ({ who, params, body }) => {
    const b = obj(body);
    const name = typeof b.name === 'string' ? b.name.trim() : '';
    if (!ID.test(params.id) || !name || name.length > 100) throw fail(400, 'bad-request', 'Send an id and a name.');
    const full = () => fail(409, 'full', 'This playlist is full. It holds 1,000 items.');
    if (Array.isArray(b.items) && b.items.length > 1000) throw full();
    if (!Array.isArray(b.items) || new Set(b.items).size !== b.items.length) {
      throw fail(400, 'bad-request', 'Items must be a list of refs without repeats.');
    }
    await needVisible(who, b.items);
    // the client never sees items that are hidden from this profile now, so it cannot send them back
    const { vis, lists } = await scope(who);
    // the agent has the same limit
    const have = lists?.playlists ?? {};
    if (!Object.hasOwn(have, params.id) && Object.keys(have).length >= 100) throw fail(409, 'full', 'This profile has 100 playlists already. Delete one first.');
    const hidden = (lists?.playlists?.[params.id]?.items ?? []).filter((ref) => !vis.has(ref));
    const items = [...b.items, ...hidden];
    if (items.length > 1000) throw full(); // cutting would lose the hidden ones without a word
    await poke(ctx, { playlist: { pid: who.pid, id: params.id, playlist: { name, items, at: 0 } } });
    return { ok: true };
  };

  const dropList = async ({ who, params }) => {
    if (!ID.test(params.id)) throw fail(400, 'bad-request', 'Bad id.');
    await poke(ctx, { 'drop-playlist': { pid: who.pid, id: params.id } });
    return { ok: true };
  };

  const history = async ({ who }) => {
    const { x, vis, st, card: c } = await scope(who);
    const out = [];
    for (const [ref, w] of st.watch) {
      const n = x.byRef.get(ref);
      if (n && vis.has(ref) && (w.done || w.pos > 0 || w.plays > 0)) out.push({ at: w.at, done: w.done, item: c(n) });
    }
    return out.sort((a, b) => b.at - a.at).slice(0, 200);
  };

  const r = (m, p, f, need = 'profile') => [m, p, need, guard(f)];
  return [
    r('GET', '/api/home', home),
    r('GET', '/api/libraries', libraries),
    r('GET', '/api/items', items),
    r('GET', '/api/items/:ref', detail),
    r('GET', '/api/search', search),
    r('GET', '/api/person', person),
    r('GET', '/api/person/photo/:tag', photo),
    r('GET', '/api/art/:ref/:kind/:tag', art),
    r('POST', '/api/watched', watched),
    r('POST', '/api/later', later),
    r('GET', '/api/lists', getLists),
    r('PUT', '/api/lists/:id', putList),
    r('DELETE', '/api/lists/:id', dropList),
    r('GET', '/api/history', history),
  ];
}

export default browse;
