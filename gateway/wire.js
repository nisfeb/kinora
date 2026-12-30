// The ship's blob store and blob wire: store a file, let one ship fetch it,
// fetch one from another ship. Every blob that kinora puts in a pier is written
// down first, with a time after which it goes, so a crash leaves nothing behind.
import { open, readFile, rename, rm } from 'node:fs/promises';

export const tune = { ttl: 120, busyAt: 800, fullAt: 950, perStream: 24, perPeer: 300, pulls: 12, idleMs: 10_000, sweepMs: 15_000 };
const HEX64 = /^[0-9a-f]{64}$/, HEX32 = /^[0-9a-f]{32}$/;

export const wireError = (error, message = error) => Object.assign(new Error(message), { error });
export const isComet = (ship) => ship.includes('--');

// A connection to the ship can drop under one request. Storing and granting do
// no harm when they happen twice, so such a request is sent once more.
const twice = (fn) => fn().catch(async (e) => {
  if (e.name !== 'Unavailable') throw e;
  await new Promise((r) => setTimeout(r, 200));
  return fn();
});

// A lot comes from another ship, so nothing in it is trusted.
export function isLot(l, max) {
  return Boolean(l) && typeof l === 'object' && HEX64.test(l.root) && Number.isSafeInteger(l.len) && l.len > 0 && l.len <= max &&
    HEX32.test(l.grant) && typeof l.ticket === 'string' && l.ticket.length <= 1024 && Number.isInteger(l.ttl) && l.ttl > 0 && l.ttl <= 3600;
}

export class Wire {
  #ship; #db; #log; #timer;
  #grants = new Map();  // grant id -> {peer, sid, until, own}, own: the root of a blob made for this grant
  #have = new Map();    // file key -> {root, len}, while the blob is surely stored
  #using = new Map();   // root -> how many pulls want it now
  #active = 0; #queue = [];

  constructor({ ship, db, log = () => {} }) {
    this.#ship = ship;
    this.#db = db;
    this.#log = log;
    this.#timer = setInterval(() => this.sweep().catch(() => {}), tune.sweepMs);
    this.#timer.unref();
  }

  close() { clearInterval(this.#timer); }

  // Whether this ship can stream: 'ok', 'no-wire' or 'no-blob'.
  async check() {
    const r = await this.#ship.http('GET', '/~_~/blob/transfers', { signal: AbortSignal.timeout(5000) });
    r.body?.cancel();
    return r.status === 200 ? 'ok' : r.status === 503 ? 'no-wire' : 'no-blob';
  }

  #keep(root, ms) {
    this.#db.prepare('INSERT INTO blobs VALUES (?, ?) ON CONFLICT (root) DO UPDATE SET until = max(until, excluded.until)').run(root, Date.now() + ms);
  }

  async #json(method, path, body) {
    const r = await this.#ship.http(method, path, {
      signal: AbortSignal.timeout(15_000),
      ...(body && { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
    });
    if (r.status === 429) { r.body?.cancel(); throw wireError('busy', 'the wire is full'); }
    if (!r.ok) { r.body?.cancel(); throw Object.assign(wireError('error', `the wire answered ${r.status}`), { http: r.status }); }
    return r.json();
  }

  // ---- giving

  liveGrants() {
    const now = Date.now();
    for (const [id, g] of this.#grants) if (g.until < now) this.#grants.delete(id);
    return this.#grants.size;
  }

  // Stores a file or buffer once, and grants it to one ship. A comet has no key
  // to lock a grant to, so it gets a ticket that works for whoever holds it.
  async lot(src, peer, sid) {
    if (this.liveGrants() >= tune.fullAt) throw wireError('busy', 'too many grants');
    for (let again = false; ; again = true) {
      let b = typeof src === 'string' ? this.#have.get(src) : null;
      if (!b) {
        // not openAsBlob: that fails when another viewer's hit touches the file meanwhile
        const r = await twice(async () => this.#ship.http('PUT', '/~_~/blob', { body: typeof src === 'string' ? await readFile(src) : src, signal: AbortSignal.timeout(60_000) }));
        if (!r.ok) { r.body?.cancel(); throw wireError('error', `the blob store answered ${r.status}`); }
        const { root, len } = await r.json();
        if (!HEX64.test(root)) throw wireError('error', 'bad blob root');
        b = { root, len };
        if (typeof src === 'string') this.#have.set(src, b);
      }
      this.#keep(b.root, (tune.ttl + 30) * 1000);
      let g;
      try {
        g = await twice(() => this.#json('POST', '/~_~/blob/grant', { root: b.root, ttl: tune.ttl, ...(!isComet(peer) && { peer }) }));
      } catch (e) {
        if (e.http !== 404 || again) throw e;
        this.#have.delete(src); // swept, or the store was cleared
        continue;
      }
      this.#grants.set(g.grant_id, { peer, sid, until: Date.now() + tune.ttl * 1000, own: typeof src === 'string' ? null : b.root });
      this.#trim(peer, sid);
      return { root: b.root, len: b.len, grant: g.grant_id, ticket: g.ticket, ttl: tune.ttl };
    }
  }

  // A viewer holds about ten lots, so a stream's older grants were used. Ending
  // them keeps a fast viewer from filling the wire's table. Pictures have no
  // sid, and share one such allowance per ship.
  #trim(peer, sid) {
    const ids = [...this.#grants].filter(([, g]) => g.peer === peer && g.sid === sid).map(([id]) => id);
    // and a ship with many streams may not fill it for the others
    const all = [...this.#grants].filter(([, g]) => g.peer === peer).map(([id]) => id);
    this.#end([...new Set([...ids.slice(0, -tune.perStream), ...all.slice(0, -tune.perPeer)])]);
  }

  // A blob that was made for one grant goes with it: a friend can ask for new
  // packs of pictures faster than the sweep takes them away.
  #end(ids) {
    const own = new Set(ids.map((id) => this.#grants.get(id)?.own).filter(Boolean));
    for (const id of ids) this.#grants.delete(id);
    for (const g of this.#grants.values()) own.delete(g.own);
    for (const b of this.#have.values()) own.delete(b.root);
    for (const root of own) if (!this.#using.has(root)) this.#drop(root).catch(() => {}); // then the sweep takes it
    return Promise.all(ids.map((id) => this.#ship.http('DELETE', `/~_~/blob/grant/${id}`, { signal: AbortSignal.timeout(15_000) }).then((r) => r.body?.cancel(), (e) => this.#log('a grant was not revoked', e))));
  }

  // Ends the live grants of a ship, or of one of its streams.
  revoke(peer, sid) {
    return this.#end([...this.#grants].filter(([, g]) => g.peer === peer && (sid === undefined || g.sid === sid)).map(([id]) => id));
  }

  // ---- getting

  async #slot(f) {
    if (this.#active >= tune.pulls) await new Promise((r) => this.#queue.push(r));
    else this.#active++;
    try { return await f(); } finally { const n = this.#queue.shift(); if (n) n(); else this.#active--; }
  }

  // Fetches a lot into a file. A refusal by the other side is silence, so no
  // first byte within `first` ms is a failure with error 'silent'.
  pull(peer, lot, file, { first = 2000, signal } = {}) {
    return this.#slot(async () => {
      signal?.throwIfAborted();
      const { root, len } = lot, tmp = `${file}.part`;
      this.#using.set(root, (this.#using.get(root) ?? 0) + 1);
      this.#keep(root, 10 * 60_000);
      const ac = new AbortController();
      const stop = () => ac.abort(signal.reason);
      signal?.addEventListener('abort', stop, { once: true });
      let id, fh, timer, silent = true;
      const arm = (ms) => { clearTimeout(timer); timer = setTimeout(() => ac.abort(new Error('timeout')), ms); };
      try {
        ({ id } = await this.#json('POST', '/~_~/blob/pull', { peer, root, grant_id: lot.grant, ticket: lot.ticket, len }));
        arm(first);
        const r = await this.#ship.http('GET', `/~_~/blob/pull/${Number(id)}/stream?type=video/mp4`, { signal: ac.signal });
        if (!r.ok) { r.body?.cancel(); throw new Error(`the pull answered ${r.status}`); }
        fh = await open(tmp, 'w', 0o600);
        let n = 0;
        for await (const c of r.body) {
          silent = false;
          arm(tune.idleMs);
          n += c.length;
          if (n > len) throw new Error('more bytes than promised');
          await fh.write(c);
        }
        if (n !== len) throw new Error('the pull ended early');
        await fh.close();
        fh = null;
        await rename(tmp, file);
        id = undefined;
      } catch (e) {
        if (signal?.aborted) throw signal.reason;
        if (e.name === 'Unavailable' || e.error === 'busy') throw e;
        throw wireError(silent ? 'silent' : 'broken', e.message);
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', stop);
        await fh?.close().catch(() => {});
        if (id !== undefined) {
          await rm(tmp, { force: true });
          this.#ship.http('DELETE', `/~_~/blob/pull/${Number(id)}`, { signal: AbortSignal.timeout(5000) }).then((r) => r.body?.cancel(), () => {});
        }
        const left = this.#using.get(root) - 1;
        if (left) this.#using.set(root, left);
        else {
          this.#using.delete(root);
          // unless we give the same bytes to somebody: then the sweep takes it
          if (![...this.#have.values()].some((b) => b.root === root)) this.#drop(root).catch(() => {});
        }
      }
    });
  }

  // ---- cleaning

  async #drop(root) {
    const r = await this.#ship.http('DELETE', `/~_~/blob/${root}`, { signal: AbortSignal.timeout(15_000) });
    r.body?.cancel();
    if (r.ok || r.status === 404) this.#db.prepare('DELETE FROM blobs WHERE root = ?').run(root);
  }

  async sweep() {
    if (!this.#ship.up) return;
    const old = this.#db.prepare('SELECT root FROM blobs WHERE until < ? LIMIT 200').all(Date.now()).map((r) => r.root).filter((r) => !this.#using.has(r));
    const gone = new Set(old);
    for (const [k, b] of this.#have) if (gone.has(b.root)) this.#have.delete(k);
    for (let i = 0; i < old.length; i += 8) await Promise.all(old.slice(i, i + 8).map((r) => this.#drop(r)));
  }
}
