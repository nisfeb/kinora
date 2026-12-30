import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { HttpError } from './http.js';

const scryptAsync = promisify(scrypt);
const sha = (s) => createHash('sha256').update(s).digest('hex');
// No 0 O 1 I L: a code is read off one screen and typed on another.
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const PAIR_MS = 10 * 60_000;
const HANDOVER_MS = 60_000; // a repeat poll gets the same token if the first answer was lost
const COOKIE = /(?:^|;\s*)kinora=([\w-]{20,100})/;
const COOKIE_AGE = 400 * 86_400;

// Counts tries in a sliding window, per key and over all keys. A try is
// recorded before it is checked, so parallel requests cannot all pass. A
// success gives its slot back.
class Limiter {
  #hits = new Map();
  #all = [];
  constructor(perKey, overall, windowMs) {
    Object.assign(this, { perKey, overall, windowMs });
  }

  take(key) {
    const cut = Date.now() - this.windowMs;
    this.#all = this.#all.filter((t) => t > cut);
    for (const [k, v] of this.#hits) {
      const kept = v.filter((t) => t > cut);
      kept.length ? this.#hits.set(k, kept) : this.#hits.delete(k);
    }
    const mine = this.#hits.get(key) ?? [];
    if (mine.length >= this.perKey || this.#all.length >= this.overall) {
      throw new HttpError(429, 'slow-down', 'Too many tries. Wait a few minutes.');
    }
    const t = Date.now();
    mine.push(t);
    this.#all.push(t);
    this.#hits.set(key, mine);
    return () => { // refund
      for (const a of [this.#hits.get(key) ?? [], this.#all]) { const i = a.indexOf(t); if (i >= 0) a.splice(i, 1); }
    };
  }
}

const clean = (name) => String(typeof name === 'string' ? name : '').replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 40) || 'Device';
const bad = (msg) => new HttpError(400, 'bad-request', msg);

export class Auth {
  #db; #ship; #mirror;
  #pending = new Map();                       // poll secret -> pairing, in memory only
  // The +code is far too long to guess, so the overall limit only spares the
  // ship. A low one would let strangers lock the owner out.
  #logins = new Limiter(5, 200, 15 * 60_000);
  #pins = new Limiter(5, 30, 15 * 60_000);
  #pairs = new Limiter(10, 60, 15 * 60_000);
  #approvals = new Limiter(10, 10, 15 * 60_000); // apart from #pairs, which strangers can fill
  #seen = new Map();

  constructor({ db, ship, mirror }) {
    this.#db = db;
    this.#ship = ship;
    this.#mirror = mirror;
  }

  // ---- who is asking

  // {device, owner, pid} or null. owner needs an owner device and an owner
  // profile, and is false when the profiles cannot be read.
  who(req) {
    const m = COOKIE.exec(req.headers.cookie ?? '');
    const row = m && this.#db.prepare('SELECT * FROM devices WHERE token = ?').get(sha(m[1]));
    if (!row) return null;
    const now = Date.now();
    if (now - (this.#seen.get(row.id) ?? row.seen) > 60_000) {
      this.#seen.set(row.id, now);
      try { this.#db.prepare('UPDATE devices SET seen = ? WHERE id = ?').run(now, row.id); } catch { /* a full disk must not sign anyone out */ }
    }
    const device = { id: row.id, name: row.name, owner: !!row.owner, profiles: JSON.parse(row.profiles) };
    let pid = row.profile;
    if (pid && !device.owner && !device.profiles.includes(pid)) pid = null;
    let owner = false;
    if (pid) {
      let all = null;
      try { all = this.#mirror.profiles(); } catch { /* cannot be read: not the owner, and the agent refuses the rest */ }
      // the profile may have been removed, or made an owner's, since the device got it
      const p = all && Object.hasOwn(all, pid) ? all[pid] : null;
      if (all && (!p || (p.owner && !device.owner))) pid = null;
      owner = device.owner && p?.owner === true;
    }
    return { device, owner, pid };
  }

  // Set-Cookie value. token null clears it.
  cookie(req, token) {
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    return `kinora=${token ?? ''}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${token ? COOKIE_AGE : 0}${secure}`;
  }

  // The same cookie again, so that its age counts from the last visit.
  renew(req) {
    return this.cookie(req, COOKIE.exec(req.headers.cookie ?? '')?.[1]);
  }

  #create({ name, owner, profiles, profile }) {
    const token = randomBytes(32).toString('base64url');
    const id = 'd' + randomBytes(5).toString('hex');
    const now = Date.now();
    this.#db.prepare('INSERT INTO devices VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, sha(token), clean(name), owner, JSON.stringify(profiles), profile, now, now);
    return { id, token };
  }

  // ---- the owner

  // The +code is checked by the ship itself. ip is the socket address.
  async login(code, name, ip) {
    const refund = this.#logins.take(ip);
    if (typeof code !== 'string' || !code || code.length > 100) throw bad('Send the +code as text.');
    if (!(await this.#ship.login(code.trim()))) throw new HttpError(401, 'bad-code', 'That code is not right.');
    refund();
    return this.#create({ name, owner: 1, profiles: [], profile: 'owner' });
  }

  remove(id) {
    return this.#db.prepare('DELETE FROM devices WHERE id = ?').run(id).changes > 0;
  }

  devices() {
    return this.#db.prepare('SELECT id, name, owner, profiles, profile, created, seen FROM devices ORDER BY created').all()
      .map((d) => ({ ...d, owner: !!d.owner, profiles: JSON.parse(d.profiles) }));
  }

  // ---- pairing a managed device

  pair(name, ip) {
    this.#pairs.take(ip);
    const now = Date.now();
    for (const [k, p] of this.#pending) if (now - p.at > PAIR_MS || now - (p.doneAt ?? now) > HANDOVER_MS) this.#pending.delete(k);
    if (this.#pending.size >= 100) throw new HttpError(429, 'slow-down', 'Too many devices are waiting.');
    let code;
    do {
      code = Array.from({ length: 6 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('');
    } while ([...this.#pending.values()].some((p) => p.code === code));
    const poll = randomBytes(16).toString('base64url');
    this.#pending.set(poll, { code, name: clean(name), at: now, profiles: null });
    return { code, poll };
  }

  // The owner types the code that the new device shows. profiles must exist
  // and none may be an owner profile.
  approve(code, { name, profiles }) {
    const refund = this.#approvals.take('owner');
    const want = typeof code === 'string' ? code.toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
    const p = [...this.#pending.values()].find((x) => x.code === want && Date.now() - x.at <= PAIR_MS && !x.profiles);
    if (!p) throw new HttpError(404, 'missing', 'No device is waiting with that code.');
    if (!Array.isArray(profiles) || !profiles.length) throw bad('Choose at least one profile.');
    const known = this.#mirror.profiles();
    for (const id of profiles) {
      if (typeof id !== 'string' || !Object.hasOwn(known, id) || known[id].owner) throw bad('That profile cannot be given to a device.');
    }
    p.profiles = [...new Set(profiles)];
    if (typeof name === 'string' && name.trim()) p.name = clean(name);
    refund();
  }

  // The new device asks. The device is made once. Its token is kept for a
  // minute, so a poll whose answer was lost gets it again.
  poll(secret) {
    const p = typeof secret === 'string' ? this.#pending.get(secret) : null;
    if (!p || Date.now() - p.at > PAIR_MS || Date.now() - (p.doneAt ?? Date.now()) > HANDOVER_MS) {
      this.#pending.delete(secret);
      return { state: 'gone' };
    }
    if (!p.profiles) return { state: 'waiting' };
    if (!p.token) {
      p.token = this.#create({ name: p.name, owner: 0, profiles: p.profiles, profile: null }).token;
      p.doneAt = Date.now();
    }
    return { state: 'ok', token: p.token };
  }

  // ---- profiles and PINs

  hasPin(pid) {
    return !!this.#db.prepare('SELECT 1 FROM pins WHERE pid = ?').get(pid);
  }

  // pin null clears it
  async setPin(pid, pin) {
    if (pin === null) return void this.#db.prepare('DELETE FROM pins WHERE pid = ?').run(pid);
    if (typeof pin !== 'string' || pin.length < 4 || pin.length > 64) throw bad('A PIN has 4 to 64 characters.');
    const salt = randomBytes(16);
    const hash = `${salt.toString('hex')}:${(await scryptAsync(pin, salt, 32)).toString('hex')}`;
    this.#db.prepare('INSERT OR REPLACE INTO pins VALUES (?, ?, 0, 0)').run(pid, hash);
  }

  // A removed profile leaves every device. A new one may get the same id, and
  // it is not theirs.
  dropProfile(pid) {
    this.#db.prepare('DELETE FROM pins WHERE pid = ?').run(pid);
    for (const d of this.devices()) {
      this.#db.prepare('UPDATE devices SET profiles = ?, profile = ? WHERE id = ?')
        .run(JSON.stringify(d.profiles.filter((p) => p !== pid)), d.profile === pid ? null : d.profile, d.id);
    }
    for (const p of this.#pending.values()) p.profiles &&= p.profiles.filter((x) => x !== pid);
  }

  async #checkPin(pid, pin) {
    const [salt, want] = (this.#db.prepare('SELECT hash FROM pins WHERE pid = ?').get(pid)?.hash ?? ':').split(':');
    const got = await scryptAsync(pin, Buffer.from(salt, 'hex'), 32);
    const w = Buffer.from(want, 'hex');
    return w.length === got.length && timingSafeEqual(got, w);
  }

  // A device switches profile. A managed device only gets the profiles it was
  // given, never an owner profile. A PIN is asked for whoever is switching.
  async switch(device, pid, pin) {
    const profiles = this.#mirror.profiles();
    const p = typeof pid === 'string' && Object.hasOwn(profiles, pid) ? profiles[pid] : null;
    if (!p || (!device.owner && (p.owner || !device.profiles.includes(pid)))) {
      throw new HttpError(403, 'forbidden', 'This device cannot use that profile.');
    }
    if (this.hasPin(pid)) {
      if (typeof pin !== 'string' || !pin || pin.length > 64) throw new HttpError(403, 'pin', 'This profile needs its PIN.');
      const refund = this.#pins.take(device.id);
      if (!(await this.#checkPin(pid, pin))) throw new HttpError(403, 'bad-pin', 'That PIN is not right.');
      refund();
    }
    this.#db.prepare('UPDATE devices SET profile = ? WHERE id = ?').run(pid, device.id);
  }
}
