// A ctx with a fake ship, a mirror and an auth, all running. Used by tests.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Auth } from '../auth.js';
import { openDb } from '../db.js';
import { Mirror } from '../mirror.js';
import { Rooms } from '../rooms.js';
import { Ship } from '../ship.js';
import { FakeShip, until } from './fake-ship.js';

export async function rig(t, seed) {
  const fake = await FakeShip.start();
  seed?.(fake.data);
  const db = openDb(join(mkdtempSync(join(tmpdir(), 'krig-')), 'd'));
  const ship = new Ship({ url: fake.url, db, retry: 20 });
  const mirror = new Mirror(ship);
  const auth = new Auth({ db, ship, mirror });
  const ctx = { config: { port: 0, host: '127.0.0.1' }, db, ship, mirror, auth, rooms: new Rooms(ship), log() {} };
  t.after(async () => { await ship.stop(); await fake.stop(); db.close(); });
  ship.start();
  await until(() => ship.state === 'login');
  await ship.login(fake.code);
  await mirror.ready;
  await until(() => { try { mirror.all(); return true; } catch { return false; } });
  return { fake, ctx, ...ctx };
}

export const profile = (name, extra = {}) => ({ name, color: '#aabbcc', owner: false, limits: {}, ...extra });
