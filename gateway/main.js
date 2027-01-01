import { readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Art } from './art.js';
import { Auth } from './auth.js';
import { openDb } from './db.js';
import { host } from './host.js';
import { serve } from './http.js';
import { local } from './media/open.js';
import { Mirror } from './mirror.js';
import { remote } from './remote.js';
import { Rooms } from './rooms.js';
import { Intros } from './intros.js';
import { Photos } from './photos.js';
import { Saves } from './saves.js';
import { Scanner } from './scan.js';
import { Ship } from './ship.js';
import { Tmdb } from './tmdb.js';
import { Wire } from './wire.js';

const here = new URL('.', import.meta.url).pathname;

// Only a message and an error's text are logged, never an object, so a cookie,
// code, ticket, PIN or token that sits in one cannot reach the log.
const defaultLog = (msg, err) =>
  console.error(`${new Date().toISOString()} ${msg}${err ? `: ${err.message ?? err}` : ''}`);

export function parseConfig(c) {
  if (!c || typeof c !== 'object') throw new Error('the config must be a JSON object');
  const ship = URL.parse(c.ship);
  if (ship?.protocol !== 'http:' && ship?.protocol !== 'https:') throw new Error('config.ship must be an http or https URL, such as http://127.0.0.1:8080');
  if (!Number.isInteger(c.port) || c.port < 0 || c.port > 65535) throw new Error('config.port must be a port number');
  if (typeof c.host !== 'string' || !c.host) throw new Error('config.host must be an address to listen on');
  if (typeof c.data !== 'string' || !c.data) throw new Error('config.data must be a folder');
  const hosts = c.hosts ?? [];
  if (!Array.isArray(hosts) || hosts.some((h) => typeof h !== 'string' || !/^[a-z0-9.-]+$/i.test(h))) throw new Error('config.hosts must be a list of names, without https:// or a port');
  const scanMinutes = c.scanMinutes ?? 15;
  if (typeof scanMinutes !== 'number' || !(scanMinutes >= 0 && scanMinutes <= 35_000)) throw new Error('config.scanMinutes must be a number of minutes up to 35000, 0 for never');
  return {
    ship: ship.origin, port: c.port, host: c.host, hosts,
    data: resolve(c.data.replace(/^~(?=\/|$)/, homedir())),
    tmdbKey: typeof c.tmdbKey === 'string' ? c.tmdbKey : '',
    ...Object.fromEntries(['openSubtitlesKey', 'openSubtitlesUser', 'openSubtitlesPassword'].map((k) => [k, typeof c[k] === 'string' ? c[k] : ''])),
    saveDir: typeof c.saveDir === 'string' && c.saveDir ? resolve(c.saveDir.replace(/^~(?=\/|$)/, homedir())) : '', // where titles of friends are saved, inside data when empty
    trustProxy: c.trustProxy === true,
    scanMinutes,
  };
}

export async function start(raw, { log = defaultLog } = {}) {
  const config = parseConfig(raw);
  const db = openDb(config.data);
  const ship = new Ship({ url: config.ship, db, log });
  const mirror = new Mirror(ship, log);
  const auth = new Auth({ db, ship, mirror });
  const tmdb = new Tmdb({ db, key: config.tmdbKey });
  const art = new Art({ db, dataDir: config.data, tmdb });
  const ctx = { config, db, ship, mirror, auth, art, tmdb, log };
  ctx.rooms = new Rooms(ship);
  ctx.wire = new Wire({ ship, db, log });
  ctx.local = local(ctx);
  ctx.remote = remote(ctx);
  ctx.host = host(ctx);

  // at most 200 items a poke, in order, so parents come before children
  const push = async ({ set = [], del = [], library, moved }) => {
    if (library) return ship.poke({ library });
    if (moved) return ship.poke({ moved });
    for (let i = 0; i < Math.max(set.length, del.length, 1); i += 200) {
      await ship.poke({ items: { set: set.slice(i, i + 200), del: del.slice(i, i + 200) } });
    }
  };
  const scanner = ctx.scanner = new Scanner({ db, push, tmdb, probes: Number(process.env.KINORA_PROBES) || 4, edits: () => ship.scry('/catalog').then((c) => c?.edits ?? null, () => null), have: (lid) => {
    if (!mirror.up) return null;
    return mirror.libs().some((l) => l.ship === ship.name && l.lid === lid) && ((iid) => mirror.item(`${ship.name}:${iid}`));
  } });
  scanner.on('scan', ({ running }) => {
    if (!running) art.prune().catch((e) => log('old artwork was not cleared', e));
  });

  mirror.on('changed', () => scanner.recheck());

  // the title sequences of shows, found in the background when nothing plays and no scan runs
  const busy = () => scanner.status().running || ctx.local.busy() || (ctx.plays?.list?.().length ?? 0) > 0;
  const intros = ctx.intros = new Intros({
    db, log, busy,
    season: (iid) => { const i = mirror.up && mirror.item(`${ship.name}:${iid}`); return i?.kind === 'episode' ? i.parent : null; },
    enabled: () => { try { return JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'intros'").get()?.value ?? 'true') !== false; } catch { return true; } },
  });
  scanner.on('scan', ({ running }) => running || intros.kick());
  intros.start();

  // photo libraries: their own database, and their own work when nothing plays
  const photos = ctx.photos = new Photos({ dir: config.data, profiles: () => mirror.profiles(), busy, log, every: config.scanMinutes * 60_000 });
  mirror.on('profiles', () => photos.prune());
  photos.start();

  const saves = ctx.saves = new Saves(ctx);

  // folders are scanned on a timer too, since watching a network share is unreliable
  const timer = config.scanMinutes > 0 && setInterval(() => {
    if (ship.up && !scanner.status().running) scanner.scan();
  }, config.scanMinutes * 60_000).unref();

  const routes = [];
  for (const f of readdirSync(join(here, 'routes')).filter((f) => f.endsWith('.js') && !f.endsWith('.test.js')).sort()) {
    const mod = await import(pathToFileURL(join(here, 'routes', f)).href);
    const make = mod.default ?? mod.routes;
    if (typeof make !== 'function') throw new Error(`routes/${f} must export a function`);
    routes.push(...make(ctx));
  }

  const server = serve(ctx, routes);
  ship.start();
  saves.start();
  const stop = async () => {
    clearInterval(timer);
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    ctx.plays?.close();
    await saves.stop();
    ctx.host.close();
    ctx.wire.close();
    await scanner.stop();
    await intros.stop();
    await photos.stop();
    photos.close();
    await ship.stop();
    db.close();
  };
  return { ctx, server, stop };
}

if (import.meta.main) {
  // one request that went wrong in a way we did not think of must not end every stream
  process.on('unhandledRejection', (e) => defaultLog('BUG: an error was not handled', e));
  try {
    if (!process.argv[2]) throw new Error('usage: node gateway/main.js <config.json>');
    const app = await start(JSON.parse(readFileSync(process.argv[2], 'utf8')));
    app.server.once('listening', () => {
      const a = app.server.address();
      app.ctx.log(`listening on ${a.address}:${a.port}`);
    });
    app.server.once('error', (e) => { defaultLog('the server failed', e); process.exit(1); });
    for (const sig of ['SIGTERM', 'SIGINT']) {
      process.once(sig, () => app.stop().then(() => process.exit(0), () => process.exit(1)));
    }
  } catch (e) {
    defaultLog('cannot start', e);
    process.exit(e.exitCode ?? 1);
  }
}
