// A small fake ctx and a route caller for the browse and admin tests.
import { EventEmitter } from 'node:events';
import { DatabaseSync } from 'node:sqlite';

export const SCHEMA = `
CREATE TABLE libraries (lid TEXT PRIMARY KEY, name TEXT, kind TEXT);
CREATE TABLE paths (lid TEXT, path TEXT, PRIMARY KEY (lid, path));
CREATE TABLE files (id INTEGER PRIMARY KEY, lid TEXT, path TEXT UNIQUE, size INTEGER, mtime INTEGER, info TEXT, keyframes TEXT, subs TEXT, error TEXT);
CREATE TABLE file_items (file INTEGER, iid TEXT, PRIMARY KEY (file, iid));
CREATE TABLE pushed (iid TEXT PRIMARY KEY, lid TEXT, hash TEXT);
CREATE TABLE added (iid TEXT PRIMARY KEY, lid TEXT, at INTEGER, gone INTEGER);
CREATE TABLE art (iid TEXT, kind TEXT, tag TEXT, path TEXT, PRIMARY KEY (iid, kind));
CREATE TABLE pins (pid TEXT PRIMARY KEY, hash TEXT, tries INTEGER, until INTEGER);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE tmdb (key TEXT PRIMARY KEY, at INTEGER, data TEXT);
CREATE TABLE titles (iid TEXT PRIMARY KEY, tmdb INTEGER, picked INTEGER NOT NULL DEFAULT 0);
CREATE TABLE reports (iid TEXT PRIMARY KEY, who TEXT, at INTEGER);`;

export function item(id, over = {}) {
  return {
    id, lib: 'movies', kind: 'movie', parent: null, index: null, title: id, sort: id.toLowerCase(), year: 2000,
    rating: 'PG', labels: [], genres: [], collections: [], people: [], studio: '', tagline: '', summary: '',
    aired: '', duration: 90000, height: 1080, added: 1000, art: {}, ...over,
  };
}

export function makeCtx({ folders = {}, items = [], visible = {}, watch = {}, lists = {}, profiles = {}, libs = [], shares = {}, streams = [] } = {}) {
  const mirror = new EventEmitter();
  Object.assign(mirror, {
    all: async () => items,
    libs: async () => libs,
    profiles: async () => profiles,
    visible: async (pid) => {
      if (!visible[pid]) throw Object.assign(new Error('x'), { name: 'Unavailable' });
      return visible[pid];
    },
    folders: async (pid) => folders[pid] ?? [],
    watch: async (pid) => new Map(Object.entries(watch[pid] ?? {})),
    lists: async (pid) => lists[pid] ?? { later: [], playlists: {} },
  });
  const pokes = [];
  const db = new DatabaseSync(':memory:');
  db.exec(SCHEMA);
  const ctx = {
    config: { data: '/nonexistent', tmdbKey: '' }, db, mirror, pokes, calls: [],
    ship: {
      name: '~fed', up: true, poke: async (a) => { if (ctx.nack) throw new Error('nack'); pokes.push(a); },
      scry: async (p) => {
        if (p === '/shares') return shares;
        if (p === '/shelves') return {};
        if (p === '/catalog') return { items: [], libs: {}, edits: {} };
        if (p === '/streams') return streams;
        if (p.startsWith('/visible-to/')) return { rev: 1, refs: ctx.preview ?? [] };
        throw new Error('no scry ' + p);
      },
    },
    auth: {
      setPin: async (...a) => ctx.calls.push(['setPin', ...a]), dropProfile: (...a) => ctx.calls.push(['dropProfile', ...a]), devices: async () => [],
      remove: (id) => ctx.calls.push(['remove', id]) > 0,
      approve: (code, a) => void ctx.calls.push(['approve', code, a]),
    },
    scanner: Object.assign(new EventEmitter(), { status: () => ({ running: false }), scan: async (l) => ctx.calls.push(['scan', l]), release: async (iid, rel) => (ctx.calls.push(['release', iid, rel]), ctx.released ?? 1) }),
    art: { file: async (t) => `/tmp/${t}.jpg`, scaled: async (t, w) => `/tmp/${t}-${w}.png` },
    sendFile: async (req, res, path, type) => { res.sent = [path, type]; },
  };
  return ctx;
}

// Run a route as the router would. Errors come back as {status, error}.
export async function call(routes, method, url, { who = { pid: 'owner', owner: true }, body, res = { setHeader() {} } } = {}) {
  const u = new URL(url, 'http://x');
  for (const [m, pattern, need, fn] of routes) {
    if (m !== method) continue;
    const names = [];
    const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, n) => (names.push(n), '([^/]+)')) + '$');
    const hit = re.exec(u.pathname);
    if (!hit) continue;
    const params = Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(hit[i + 1])]));
    try {
      return { status: 200, body: await fn({ req: {}, res, params, query: u.searchParams, body, who }), need };
    } catch (e) {
      if (!e.status) throw e;
      return { status: e.status, error: e.error, message: e.message, ...e.refs && { refs: e.refs } };
    }
  }
  throw new Error(`no route ${method} ${url}`);
}
