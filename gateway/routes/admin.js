// Owner tools. The router has already checked that the caller is the owner.
// Profile, share and friend changes are pokes: the agent decides, we relay.
import { execFile } from 'node:child_process';
import { statfsSync } from 'node:fs';
import { readdir, realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { sortKey } from '../scan.js';
import { core, fail, guard, int, obj, poke, qs } from './browse.js';

const SHIP = /^~[a-z]+(--?[a-z]+)*$/; // a comet has a double hyphen
const LREF = /^~[a-z-]+:[a-z0-9_-]+$/;
const REF = /^~[a-z-]+:[a-z0-9]{8,32}$/;
const IID = /^[a-z0-9]{8,32}$/;
const ID = /^[a-z0-9-]{1,32}$/;
const FID = /^[a-z0-9]{12}$/;
const DEVICE = /^[A-Za-z0-9_-]{1,64}$/;
const CODE = /^[A-Za-z0-9]{6}$/;
const ENCODERS = ['auto', 'nvenc', 'vaapi', 'libx264'];
const bad = (m) => fail(400, 'bad-request', m);

const str = (v, what, min, max) => {
  if (typeof v !== 'string' || v.trim().length < min || v.length > max) throw bad(`${what} is not valid.`);
  return v.trim();
};
const list = (v, what, max, ok) => {
  if (!Array.isArray(v) || v.length > max || !v.every(ok)) throw bad(`${what} is not valid.`);
  return [...new Set(v)];
};
const text = (max) => (s) => typeof s === 'string' && s.length > 0 && s.length <= max;
const orNull = (v, f) => (v === null ? null : f(v));
const span = (v, what, min, max) => {
  if (!Number.isInteger(v) || v < min || v > max) throw bad(`${what} is not valid.`);
  return v;
};
const nat = (v, what, max) => span(v, what, 0, max);
const own = (o, k) => Object.hasOwn(o, k);

const NOTHING = {
  libs: [], items: [], age: null, unrated: false, allow: [], block: [],
  downloads: false, height: null, streams: null, until: null, folders: [],
};

// Fields that are present replace those of base. Nothing else is kept.
export function limits(v, base = NOTHING) {
  const b = v === undefined ? {} : obj(v);
  const o = { ...base };
  if ('libs' in b) o.libs = orNull(b.libs, (x) => list(x, 'libs', 200, (s) => typeof s === 'string' && LREF.test(s)));
  if ('items' in b) o.items = list(b.items, 'items', 5000, (s) => typeof s === 'string' && REF.test(s));
  if ('age' in b) o.age = orNull(b.age, (x) => nat(x, 'age', 99));
  if ('unrated' in b) o.unrated = flag(b.unrated, 'unrated');
  if ('allow' in b) o.allow = list(b.allow, 'allow', 100, text(100));
  if ('block' in b) o.block = list(b.block, 'block', 100, text(100));
  if ('downloads' in b) o.downloads = flag(b.downloads, 'downloads');
  if ('height' in b) o.height = orNull(b.height, (x) => nat(x, 'height', 8640));
  if ('streams' in b) o.streams = orNull(b.streams, (x) => nat(x, 'streams', 100));
  if ('until' in b) o.until = orNull(b.until, (x) => nat(x, 'until', 1e14));
  if ('folders' in b) o.folders = list(b.folders, 'folders', 200, (s) => typeof s === 'string' && FID.test(s));
  return o;
}
const flag = (v, what) => {
  if (typeof v !== 'boolean') throw bad(`${what} must be true or false.`);
  return v;
};

const slug = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24);
const shipOf = (p) => {
  if (!SHIP.test(p)) throw bad('That is not a ship name.');
  return p;
};

export function admin(ctx) {
  const { db } = ctx;
  const self = () => ctx.ship.name;
  const { ix, card } = core(ctx);

  // Paths come from the owner's request, so check each is a real directory.
  async function dirs(v, lid) {
    const given = list(v, 'paths', 20, (p) => typeof p === 'string' && p.length < 4096 && !p.includes('\0') && isAbsolute(p));
    if (!given.length) throw bad('Give at least one folder.');
    const out = new Set();
    for (const p of given) {
      const real = await realpath(p).catch(() => null);
      if (!real || !(await stat(real)).isDirectory()) throw bad('One of the folders is not a folder.');
      // a file belongs to one library, so a folder inside another's would stay empty
      const holds = (a, b) => a === b || b.startsWith(a.endsWith(sep) ? a : a + sep);
      if (db.prepare('SELECT path FROM paths WHERE lid != ?').all(lid ?? '').some((o) => holds(o.path, real) || holds(real, o.path))) {
        throw fail(409, 'conflict', 'A folder is already in another library, or one of the two is inside the other.');
      }
      out.add(real);
    }
    // two folders of one library that hold each other would be read twice, and the outer one sets the layout
    const all = [...out];
    if (all.some((a) => all.some((b) => a !== b && b.startsWith(a.endsWith(sep) ? a : a + sep)))) {
      throw fail(409, 'conflict', 'One of the folders is inside another one of this library.');
    }
    return all;
  }

  const libRow = (lid) => db.prepare('SELECT * FROM libraries WHERE lid = ?').get(lid);
  const setPaths = (lid, paths) => {
    db.prepare('DELETE FROM paths WHERE lid = ?').run(lid);
    for (const p of paths) db.prepare('INSERT INTO paths (lid, path) VALUES (?, ?)').run(lid, p);
  };
  const tx = (f) => {
    db.exec('BEGIN');
    try {
      const r = f();
      db.exec('COMMIT');
      return r;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  };
  const libOut = (r) => ({
    lid: r.lid, name: r.name, kind: r.kind,
    paths: db.prepare('SELECT path FROM paths WHERE lid = ? ORDER BY path').all(r.lid).map((p) => p.path),
  });

  // New folders are read at once, not at the next timed scan. scan() queues and does not reject.
  const read = (lid) => void ctx.scanner.scan(lid);

  // Libraries the agent has and this database does not: its data folder was lost or replaced.
  // The owner can give one its folders again, or remove it. `gone` hides one just removed,
  // for as long as the mirror has not heard of it.
  const gone = new Set();
  const lost = async () => (await ctx.mirror.libs()).filter((l) => l.ship === self() && !libRow(l.lid) && !gone.has(l.lid));

  const getLibs = async () => [
    ...db.prepare('SELECT * FROM libraries').all().map(libOut),
    ...(await lost().catch(() => [])).map((l) => ({ lid: l.lid, name: l.name, kind: l.kind, paths: [] })),
  ].sort((a, b) => a.name.localeCompare(b.name));

  const addLib = async ({ body }) => {
    const b = obj(body);
    const name = str(b.name, 'name', 1, 80);
    if (b.kind !== 'movie' && b.kind !== 'show' && b.kind !== 'music') throw bad('kind is movie, show or music.');
    const paths = await dirs(b.paths);
    const base = slug(name) || 'lib';
    const old = new Map((await lost()).map((l) => [l.lid, l.kind]));
    // The same library set up again after a loss: its edits and shares still hold.
    if (old.get(base) === b.kind) return putLib({ params: { lid: base }, body: { name, paths } });
    let lid = base;
    for (let i = 2; libRow(lid) || old.has(lid); i++) lid = `${base}-${i}`;
    tx(() => {
      db.prepare('INSERT INTO libraries (lid, name, kind) VALUES (?, ?, ?)').run(lid, name, b.kind);
      setPaths(lid, paths);
    });
    gone.delete(lid);
    try {
      await poke(ctx, { library: { lid, library: { name, kind: b.kind } } });
    } catch (e) {
      tx(() => {
        db.prepare('DELETE FROM libraries WHERE lid = ?').run(lid);
        setPaths(lid, []);
      });
      throw e;
    }
    read(lid);
    return libOut(libRow(lid));
  };

  const putLib = async ({ params, body }) => {
    const known = ID.test(params.lid) && libRow(params.lid);
    const row = known || (await lost()).find((l) => l.lid === params.lid);
    if (!row) throw fail(404, 'missing', 'No such library.');
    const b = obj(body);
    const name = 'name' in b ? str(b.name, 'name', 1, 80) : row.name;
    const paths = 'paths' in b || !known ? await dirs(b.paths, row.lid) : null;
    await poke(ctx, { library: { lid: row.lid, library: { name, kind: row.kind } } });
    const old = known ? [] : (await ctx.mirror.all()).filter((i) => i.ref === `${self()}:${i.id}` && i.lib === row.lid);
    tx(() => {
      if (!known) {
        db.prepare('INSERT INTO libraries (lid, name, kind) VALUES (?, ?, ?)').run(row.lid, name, row.kind);
        // As if sent before with other content: the scan sends what is there and deletes the rest.
        for (const i of old) db.prepare("INSERT OR REPLACE INTO pushed (iid, lid, hash) VALUES (?, ?, '')").run(i.id, row.lid);
      }
      db.prepare('UPDATE libraries SET name = ? WHERE lid = ?').run(name, row.lid);
      if (paths) setPaths(row.lid, paths);
    });
    if (paths) read(row.lid);
    return libOut(libRow(row.lid));
  };

  const delLib = async ({ params }) => {
    const row = ID.test(params.lid) && (libRow(params.lid) || (await lost()).find((l) => l.lid === params.lid));
    if (!row) throw fail(404, 'missing', 'No such library.');
    await poke(ctx, { 'drop-library': { lid: row.lid } });
    gone.add(row.lid);
    tx(() => {
      const q = (s) => db.prepare(s).run(row.lid);
      q('DELETE FROM art WHERE iid IN (SELECT iid FROM pushed WHERE lid = ?)');
      q('DELETE FROM file_items WHERE file IN (SELECT id FROM files WHERE lid = ?)');
      q('DELETE FROM files WHERE lid = ?');
      q('DELETE FROM pushed WHERE lid = ?');
      q('DELETE FROM added WHERE lid = ?');
      q("DELETE FROM settings WHERE key = 'first.' || ?");
      q("DELETE FROM settings WHERE key = 'like.' || ?");
      q("DELETE FROM settings WHERE key = 'gone.' || ?");
      q("DELETE FROM settings WHERE key = 'was.' || ?");
      q("DELETE FROM settings WHERE substr(key, 1, length('moved.' || ?1 || '.')) = 'moved.' || ?1 || '.'");
      q("DELETE FROM settings WHERE key = 'sent.' || ?");
      q("DELETE FROM settings WHERE key = 'pairs.' || ?");
      q('DELETE FROM paths WHERE lid = ?');
      q('DELETE FROM libraries WHERE lid = ?');
    });
    return { ok: true };
  };

  const folders = async ({ query }) => {
    const p = qs(query).path || '/';
    if (typeof p !== 'string' || p.includes('\0') || !isAbsolute(p)) throw bad('Give an absolute path.');
    try {
      const real = await realpath(resolve(p));
      const out = [];
      for (const d of await readdir(real, { withFileTypes: true })) {
        if (d.name.startsWith('.') || out.length >= 5000) continue;
        if (d.isDirectory() || (d.isSymbolicLink() && (await stat(join(real, d.name)).catch(() => null))?.isDirectory())) out.push(d.name);
      }
      return { path: real, parent: real === '/' ? null : dirname(real), dirs: out.sort((a, b) => a.localeCompare(b)) };
    } catch {
      throw bad('That folder cannot be read.');
    }
  };

  const startScan = async ({ body }) => {
    const b = body === undefined || body === null ? {} : obj(body);
    let lid;
    if (b.lid !== undefined && b.lid !== null) {
      if (typeof b.lid !== 'string' || !ID.test(b.lid) || !libRow(b.lid)) throw fail(404, 'missing', 'No such library.');
      lid = b.lid;
    }
    if (ctx.scanner.status().running) throw fail(409, 'busy', 'A scan is already running.');
    Promise.resolve(ctx.scanner.scan(lid)).catch((e) => ctx.log?.('scan failed', e?.message));
    await new Promise(setImmediate); // it begins a moment later, and until then the state is that of the last scan
    return ctx.scanner.status();
  };

  const editItem = async ({ params, body }) => {
    if (!IID.test(params.iid)) throw fail(404, 'missing', 'No such item.');
    // Edits are for our own items only.
    const it = (await ix()).byRef.get(`${self()}:${params.iid}`)?.it;
    if (!it) throw fail(404, 'missing', 'No such item.');
    const b = obj(body);
    const has = (k) => b[k] !== undefined && b[k] !== null;
    // The form sends back what the scan found, so nothing here may be tighter than nfo.js and scan.js.
    const strs = (k, n, m) => (has(k) ? list(b[k], k, n, (s) => typeof s === 'string' && s.length > 0 && s.length <= m) : null);
    const edit = {
      title: has('title') ? str(b.title, 'title', 1, 300) : null,
      sort: has('sort') ? str(b.sort, 'sort', 1, 300) : null,
      year: has('year') ? span(b.year, 'year', 1800, 2200) : null,
      rating: has('rating') ? str(b.rating, 'rating', 1, 24) : null,
      labels: strs('labels', 200, 100),
      summary: has('summary') ? str(b.summary, 'summary', 0, 10000) : null,
      genres: strs('genres', 200, 300),
      collections: strs('collections', 30, 300),
    };
    // The agent keeps what is left out here, and null undoes the edit of a field.
    for (const k of Object.keys(edit)) if (b[k] === undefined && !(k === 'sort' && b.title !== undefined)) delete edit[k];
    // A new title moves the item, unless its place was chosen by hand: "00002 old" becomes "00002 new".
    const [sort, key] = [it.sort ?? '', sortKey(it.title)];
    if (has('title') && !edit.sort && sort) edit.sort = key && sort.endsWith(key) ? sort.slice(0, -key.length) + sortKey(edit.title) : sort;
    await poke(ctx, { edit: { iid: params.iid, edit } });
    return { ok: true };
  };

  const profiles = async () => (await ctx.mirror.profiles()) ?? {};
  const pins = () => new Set(db.prepare('SELECT pid FROM pins').all().map((r) => r.pid));
  const profOut = (id, p, withPin) => ({ id, ...p, pin: withPin.has(id) });

  function pinOf(b) {
    if (!('pin' in b)) return undefined;
    if (b.pin === null) return null;
    // not trimmed: the sign-in hashes the PIN as it was typed
    if (typeof b.pin !== 'string' || b.pin.length < 4 || b.pin.length > 32 || b.pin.trim().length < 4) throw bad('pin is not valid.');
    return b.pin;
  }

  async function saveProfile(pid, b, base) {
    const pin = pinOf(b);
    const profile = {
      name: 'name' in b || !base ? str(b.name, 'name', 1, 60) : base.name,
      color: 'color' in b || !base ? colour(b.color ?? '#888888') : base.color,
      owner: 'owner' in b ? flag(b.owner, 'owner') : base?.owner ?? false,
      limits: limits(b.limits, base?.limits ?? NOTHING),
    };
    if (pid === 'owner' && !profile.owner) throw bad('The owner profile stays an owner.');
    if (!base) ctx.auth.dropProfile(pid); // devices and a PIN may be left from one that was removed on the ship itself
    await poke(ctx, { profile: { pid, profile } });
    if (pin !== undefined) await ctx.auth.setPin(pid, pin);
    return profOut(pid, profile, pin === undefined ? pins() : new Set(pin ? [pid] : []));
  }
  const colour = (c) => {
    if (typeof c !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(c)) throw bad('color is #rrggbb.');
    return c.toLowerCase();
  };

  const getProfiles = async () => {
    const [ps, pn] = [await profiles(), pins()];
    return Object.entries(ps).map(([id, p]) => profOut(id, p, pn));
  };
  const addProfile = async ({ body }) => {
    const b = obj(body);
    const ps = await profiles();
    let pid = b.id;
    if (pid === undefined) {
      const base = slug(str(b.name, 'name', 1, 60)) || 'profile'; // "Zoë" and "Zoe" are two people
      pid = base;
      for (let i = 2; own(ps, pid); i++) pid = `${base}-${i}`;
    }
    if (typeof pid !== 'string' || !ID.test(pid)) throw bad('id is not valid.');
    if (own(ps, pid)) throw fail(409, 'conflict', 'That profile exists.');
    return saveProfile(pid, b, null);
  };
  const putProfile = async ({ params, body }) => {
    const ps = await profiles();
    const base = ID.test(params.pid) && own(ps, params.pid) ? ps[params.pid] : null;
    if (!base) throw fail(404, 'missing', 'No such profile.');
    return saveProfile(params.pid, obj(body), base);
  };
  const delProfile = async ({ params }) => {
    if (params.pid === 'owner') throw bad('The owner profile cannot be removed.');
    if (!ID.test(params.pid) || !own(await profiles(), params.pid)) throw fail(404, 'missing', 'No such profile.');
    await poke(ctx, { 'drop-profile': { pid: params.pid } });
    const using = ctx.auth.devices().filter((d) => d.profile === params.pid);
    ctx.auth.dropProfile(params.pid);
    for (const d of using) ctx.plays?.drop?.(d.id);
    return { ok: true };
  };

  const scry = async (path) => {
    if (!ctx.ship.up) throw fail(503, 'ship-down', 'The ship is not running.');
    return ctx.ship.scry(path);
  };

  const getShares = async () => Object.entries(await scry('/shares')).map(([ship, s]) => ({ ship, ...s }));
  const putShare = async ({ params, body }) => {
    const ship = shipOf(params.ship);
    if (ship === self()) throw bad('You cannot share with yourself.');
    const b = obj(body);
    const shares = await scry('/shares');
    const old = own(shares, ship) ? shares[ship] : undefined;
    const action = { ship, limits: limits(b.limits, old?.limits ?? NOTHING), comet: 'comet' in b ? flag(b.comet, 'comet') : old?.comet ?? false };
    if (ship.includes('--') && !action.comet) throw bad('That ship is a comet. Allow sharing with a comet first.');
    await poke(ctx, { share: action });
    return { ok: true };
  };
  const delShare = async ({ params }) => {
    await poke(ctx, { unshare: { ship: shipOf(params.ship) } });
    return { ok: true };
  };
  const preview = async ({ params }) => {
    const ship = shipOf(params.ship);
    const [x, v] = [await ix(), await scry(`/visible-to/${ship}`)];
    const vis = new Set(v.refs);
    const st = { watch: new Map(), later: new Set() };
    // a show stands for its seasons and episodes, unless only those are visible
    const ns = v.refs.map((r) => x.byRef.get(r)).filter((n) => n && !vis.has(n.parent));
    return { total: ns.length, items: ns.slice(0, 200).map((n) => card(x, n, st, vis)) };
  };

  const getFriends = async () =>
    Object.entries(await scry('/shelves')).map(([ship, s]) => ({
      ship, state: s.state, libraries: Object.keys(s.libs ?? {}).length, items: (s.items ?? []).length,
      downloads: s.downloads, height: s.height, since: s.since,
    }));
  const friend = async ({ params, body }) => {
    const ship = shipOf(params.ship);
    const b = obj(body);
    await poke(ctx, flag(b.accept, 'accept') ? { accept: { ship } } : { leave: { ship } });
    return { ok: true };
  };

  const getDevices = () => ctx.auth.devices();
  const pair = async ({ body }) => {
    const b = obj(body);
    if (typeof b.code !== 'string' || !CODE.test(b.code)) throw bad('That code is not valid.');
    const name = str(b.name, 'name', 1, 60);
    const ids = list(b.profiles, 'profiles', 50, (p) => typeof p === 'string' && ID.test(p));
    const known = await profiles();
    // A paired device is managed, so it never gets an owner profile.
    if (!ids.length || ids.some((p) => !own(known, p) || known[p].owner)) throw bad('Pick managed profiles that exist.');
    await ctx.auth.approve(b.code, { name, profiles: ids });
    return { ok: true };
  };
  const dropDevice = async ({ params }) => {
    if (!DEVICE.test(params.id)) throw fail(404, 'missing', 'No such device.');
    if (!ctx.auth.remove(params.id)) throw fail(404, 'missing', 'No such device.');
    ctx.plays?.drop?.(params.id);
    return { ok: true };
  };

  const getStreams = async () => {
    const mine = (ctx.plays?.list?.() ?? []).map((p) => ({ id: p.id, local: true, ref: p.ref, pid: p.pid, mode: p.mode, since: p.since }));
    const theirs = (await scry('/streams').catch(() => [])).map((s) => ({ ...s, id: `${s.ship}:${s.sid}`, local: false }));
    return [...mine, ...theirs];
  };
  const delStream = async ({ params }) => {
    const m = /^(~[a-z-]+):([A-Za-z0-9_-]{1,64})$/.exec(params.id);
    if (m) await poke(ctx, { stop: { ship: m[1], sid: m[2] } });
    else if (DEVICE.test(params.id) && ctx.plays?.stop) await ctx.plays.stop(params.id);
    else throw fail(404, 'missing', 'No such stream.');
    return { ok: true };
  };

  const DEFAULTS = { cacheGiB: 20, encoder: 'auto', tmdb: false };
  const getSettings = () => {
    const out = { ...DEFAULTS };
    for (const r of db.prepare('SELECT key, value FROM settings').all()) {
      if (r.key in DEFAULTS) try { out[r.key] = JSON.parse(r.value); } catch { /* keep the default */ }
    }
    return { ...out, tmdbKey: Boolean(ctx.config?.tmdbKey) };
  };
  const putSettings = ({ body }) => {
    const b = obj(body);
    const set = {};
    if ('cacheGiB' in b && typeof b.cacheGiB !== 'number') throw bad('cacheGiB is a number.');
    if ('cacheGiB' in b) set.cacheGiB = int(b.cacheGiB, 0, 1, 100000);
    if ('encoder' in b) {
      if (!ENCODERS.includes(b.encoder)) throw bad('Unknown encoder.');
      set.encoder = b.encoder;
    }
    if ('tmdb' in b) set.tmdb = flag(b.tmdb, 'tmdb');
    const was = getSettings().tmdb;
    for (const [k, v] of Object.entries(set)) {
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, JSON.stringify(v));
    }
    // the next scan asks, or throws away what was fetched
    if ('tmdb' in set && set.tmdb !== was) read();
    return getSettings();
  };

  let ffmpeg = { at: 0, v: null };
  const ffmpegVersion = () =>
    Date.now() - ffmpeg.at < 60000 ? ffmpeg.v : new Promise((ok) =>
      execFile('ffmpeg', ['-version'], { timeout: 3000 }, (e, out) => {
        ffmpeg = { at: Date.now(), v: e ? null : out.split('\n')[0] };
        ok(ffmpeg.v);
      }));
  let used = { at: 0, v: 0 };
  async function cacheBytes() {
    if (Date.now() - used.at < 30000) return used.v;
    let v = 0;
    const dir = join(ctx.config.data, 'cache');
    for (const d of await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => [])) {
      if (d.isFile()) v += (await stat(join(d.parentPath, d.name)).catch(() => null))?.size ?? 0;
    }
    used = { at: Date.now(), v };
    return v;
  }
  const status = async () => {
    const s = getSettings();
    const fs = (() => { try { const f = statfsSync(ctx.config.data); return { free: f.bavail * f.bsize, total: f.blocks * f.bsize }; } catch { return null; } })();
    return {
      ship: { name: self(), up: Boolean(ctx.ship.up) },
      agent: ctx.ship.up ? await ctx.ship.scry('/state').catch(() => null) : null,
      wire: ctx.ship.up ? (await ctx.wire?.check().catch(() => null)) ?? null : null,
      ffmpeg: await ffmpegVersion(),
      encoder: s.encoder,
      disk: fs,
      cache: { bytes: await cacheBytes(), limit: s.cacheGiB * 2 ** 30 },
      art: { missing: ctx.artMissing ?? [], ended: ctx.artEnded ?? [] }, // the owner's pictures whose files are gone, and choices that TMDB ended
    };
  };

  const r = (m, p, f) => [m, `/api/admin${p}`, 'owner', guard(f)];
  return [
    r('GET', '/libraries', getLibs),
    r('POST', '/libraries', addLib),
    r('PUT', '/libraries/:lid', putLib),
    r('DELETE', '/libraries/:lid', delLib),
    r('GET', '/folders', folders),
    r('POST', '/scan', startScan),
    r('GET', '/scan', () => ctx.scanner.status()),
    r('PUT', '/items/:iid', editItem),
    r('GET', '/profiles', getProfiles),
    r('POST', '/profiles', addProfile),
    r('PUT', '/profiles/:pid', putProfile),
    r('DELETE', '/profiles/:pid', delProfile),
    r('GET', '/shares', getShares),
    r('PUT', '/shares/:ship', putShare),
    r('DELETE', '/shares/:ship', delShare),
    r('GET', '/shares/:ship/preview', preview),
    r('GET', '/friends', getFriends),
    r('POST', '/friends/:ship', friend),
    r('GET', '/devices', getDevices),
    r('POST', '/pair', pair),
    r('DELETE', '/devices/:id', dropDevice),
    r('GET', '/streams', getStreams),
    r('DELETE', '/streams/:id', delStream),
    r('GET', '/settings', getSettings),
    r('PUT', '/settings', putSettings),
    r('GET', '/status', status),
  ];
}

export default admin;
