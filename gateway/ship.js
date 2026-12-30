import { EventEmitter } from 'node:events';
import { randomBytes } from 'node:crypto';

export class Unavailable extends Error {
  constructor(msg = 'the ship is not reachable') {
    super(msg);
    this.name = 'Unavailable';
  }
}

// What a poke does when we cannot tell whether the ship got it. The caller decides.
const unknown = (msg) => Object.assign(new Error(msg), { code: 'unknown' });
// Errors that prove the ship never saw the request.
const NEVER_SENT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH']);
const nap = (ms) => new Promise((r) => setTimeout(r, ms));

// The gateway's Eyre client. One channel, one subscription to /gateway.
// A poke is unsent (never retried until we know it was not seen), accepted (its
// PUT got a 2xx: never sent again, we wait for its ack) or in doubt (the socket
// died mid-request, or the channel died before the ack: rejected, code 'unknown').
//
// state: 'ok' | 'login' (no valid session) | 'ship-down' | 'no-agent'
// events: 'up' (fresh: true for a new subscription, so read everything again),
//         'down', 'fact' (the JSON of a kinora-update), 'missed' (a fact was
//         too large to take, so read everything again)
export class Ship extends EventEmitter {
  state = 'ship-down';
  name = null;
  #url; #db; #retry; #idle; #maxEvent; #log;
  #cookie;
  #stopped = false;
  #loop = null;
  #abort = null; #wake = null; #timer = null;
  #uid = null; #last = -1; #subId = 0; #subscribed = false; #opened = false; #streaming = false;
  #nextId = 1;
  #pokes = new Map();
  #ackTimer = null; #ackTo = -1;

  constructor({ url, db, retry = 500, idle = 60_000, maxEvent = 16 << 20, log = () => {} }) {
    super();
    this.#url = url.replace(/\/+$/, '');
    this.#db = db;
    this.#retry = retry;
    this.#idle = idle;
    this.#maxEvent = maxEvent;
    this.#log = log;
    this.#cookie = db.prepare("SELECT value FROM settings WHERE key = 'ship.cookie'").get()?.value ?? null;
  }

  get up() { return this.state === 'ok'; }

  start() { this.#loop ??= this.#run(); }

  async stop() {
    this.#stopped = true;
    const uid = this.#uid;
    if (uid && this.#cookie) {
      await this.#fetch(`/~/channel/${uid}`, {
        method: 'PUT', headers: { 'content-type': 'application/json' },
        body: JSON.stringify([{ id: this.#nextId++, action: 'delete' }]), signal: AbortSignal.timeout(1000),
      }).then((r) => r.body?.cancel(), () => {});
    }
    this.#abort?.abort();
    this.#wake?.();
    clearTimeout(this.#ackTimer);
    this.#reset('stopped');
    this.emit('stopped');
    await this.#loop?.catch(() => {});
  }

  // Check the owner's +code with the ship. When the gateway has no working
  // session of its own, the cookie from this login becomes it. Returns false for
  // a wrong code. Only a 2xx with an auth cookie counts.
  async login(code) {
    let res;
    try {
      res = await fetch(this.#url + '/~/login', {
        method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10_000),
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ password: code }),
      });
    } catch { throw new Unavailable(); }
    res.body?.cancel();
    if (res.status >= 500) throw new Unavailable();
    const set = res.status >= 200 && res.status < 300 ? res.headers.getSetCookie().find((c) => c.startsWith('urbauth-')) : null;
    if (!set) return false;
    if (this.state !== 'ok') {
      this.#cookie = set.split(';')[0];
      this.#db.prepare("INSERT OR REPLACE INTO settings VALUES ('ship.cookie', ?)").run(this.#cookie);
      this.#wake?.();
      // Answer once the loop knows how the ship is, so that nobody who has just
      // signed in is told to sign in.
      const until = Date.now() + 10_000;
      while (this.#cookie && this.state === 'login' && !this.#stopped && Date.now() < until) await nap(20);
    }
    return true;
  }

  async scry(path) {
    const res = await this.#fetch(`/~/scry/kinora${path}.json`, { signal: AbortSignal.timeout(15_000) });
    if (res.status === 404) { res.body?.cancel(); throw Object.assign(new Error('not found'), { status: 404 }); }
    if (!res.ok) { res.body?.cancel(); throw new Unavailable(`the ship answered ${res.status}`); }
    try { return await res.json(); } catch { throw new Unavailable('the ship sent bad JSON'); }
  }

  // For blob routes. A path only, so the cookie can never go to another host.
  http(method, path, { headers, body, signal } = {}) {
    if (typeof path !== 'string' || !path.startsWith('/')) throw new TypeError('path must start with /');
    return this.#fetch(path, { method, headers, body, signal, duplex: 'half' });
  }

  async poke(action) {
    const until = Date.now() + 30_000;
    for (;;) {
      await this.#whenUp(until);
      const id = this.#nextId++;
      const done = new Promise((resolve, reject) => this.#pokes.set(id, { resolve, reject }));
      done.catch(() => {});
      // an agent that is not running never answers
      const late = setTimeout(() => { this.#pokes.get(id)?.reject(unknown('the agent did not answer')); this.#pokes.delete(id); }, 30_000);
      late.unref();
      done.finally(() => clearTimeout(late)).catch(() => {});
      try {
        await this.#put([{ id, action: 'poke', ship: this.name.slice(1), app: 'kinora', mark: 'kinora-action', json: action }]);
      } catch (e) {
        this.#pokes.delete(id);
        if (e.code === 'refused') throw e;
        if (!e.retry) throw unknown('the ship may or may not have got the poke');
        if (Date.now() > until) throw new Unavailable();
        await nap(this.#retry);
        continue;
      }
      return done;
    }
  }

  // ---- connection loop

  async #run() {
    let delay = this.#retry;
    while (!this.#stopped) {
      this.#opened = false;
      try {
        this.name = await this.#fetchName();
        if (!this.#cookie) {
          this.#setState('login');
          await this.#sleep(Infinity);
          continue;
        }
        if (!this.#uid) await this.#check();
        await this.#connect();
      } catch (e) {
        if (this.#stopped) return;
        if (this.#cookie) this.#setState(e.state ?? 'ship-down');
        if (!e.state && !(e instanceof Unavailable)) this.#log('ship connection failed', e);
      }
      if (this.#stopped) return;
      if (this.state === 'ok') this.#setState('ship-down');
      if (this.#opened) delay = this.#retry;
      await this.#sleep(delay);
      delay = Math.min(delay * 2, 10_000);
    }
  }

  // Before a new channel. A cookie the ship no longer knows makes us a guest,
  // and an agent that is not there answers a subscription with nothing.
  async #check() {
    const res = await this.#fetch('/~/name', { signal: AbortSignal.timeout(5000) });
    if ((await res.text()).trim() !== this.name) {
      this.#expire();
      throw Object.assign(new Unavailable('the ship session ended'), { state: 'login' });
    }
    await this.scry('/state').catch((e) => { throw e.status === 404 ? Object.assign(new Error('no kinora agent'), { state: 'no-agent' }) : e; });
  }

  async #connect() {
    const ac = (this.#abort = new AbortController());
    if (!this.#uid) {
      const uid = 'kinora-' + randomBytes(9).toString('base64url');
      await this.#put([this.#subscribeMsg()], uid);
      this.#uid = uid;
      this.#last = -1;
    }
    const uid = this.#uid;
    const res = await this.#fetch(`/~/channel/${uid}`, {
      signal: ac.signal,
      headers: { accept: 'text/event-stream', ...(this.#last >= 0 ? { 'last-event-id': String(this.#last) } : {}) },
    });
    if (res.status === 404) { res.body?.cancel(); this.#reset('the channel is gone'); return; }
    if (!res.ok) { res.body?.cancel(); throw new Unavailable(`the ship answered ${res.status}`); }
    this.#opened = this.#streaming = true;
    if (this.#subscribed) this.#ready(false);
    let idle;
    const arm = () => { clearTimeout(idle); idle = setTimeout(() => ac.abort(), this.#idle); };
    arm();
    try {
      const dec = new TextDecoder();
      let buf = '', skip = false;
      for await (const chunk of res.body) {
        arm();
        buf = (buf + dec.decode(chunk, { stream: true })).replace(/\r\n/g, '\n');
        const blocks = buf.split('\n\n');
        buf = blocks.pop();
        if (skip && blocks.length) { blocks.shift(); skip = false; }
        if (skip) buf = buf.slice(-1); // the end of an event can be cut in two
        else if (buf.length > this.#maxEvent) {
          // Ack it, or the ship sends it again on every connection. Its id is
          // the first line. What it said must be read from the ship.
          await this.#event(buf.slice(0, buf.indexOf('\n') + 1), uid);
          skip = true;
          buf = buf.slice(-1);
          this.emit('missed');
        }
        for (const b of blocks) await this.#event(b, uid);
      }
    } catch (e) {
      if (!ac.signal.aborted) throw e;
    } finally {
      this.#streaming = false;
      clearTimeout(idle);
    }
  }

  #subscribeMsg() {
    this.#subId = this.#nextId++;
    return { id: this.#subId, action: 'subscribe', ship: this.name.slice(1), app: 'kinora', path: '/gateway' };
  }

  async #event(block, uid) {
    let id = null;
    const data = [];
    for (const line of block.split('\n')) {
      if (line.startsWith(':')) continue;
      const c = line.indexOf(':');
      const k = c < 0 ? line : line.slice(0, c);
      let v = c < 0 ? '' : line.slice(c + 1);
      if (v[0] === ' ') v = v.slice(1);
      if (k === 'id') id = Number(v);
      else if (k === 'data') data.push(v);
    }
    if (Number.isSafeInteger(id)) {
      if (id <= this.#last) return; // a replay of what we have already seen
      this.#last = id;
      this.#ack(id, uid);
    }
    let msg;
    try { msg = JSON.parse(data.join('\n')); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    const ev = msg.response;
    if (ev === 'poke') {
      const p = this.#pokes.get(msg.id);
      this.#pokes.delete(msg.id);
      if (p) msg.err === undefined ? p.resolve() : p.reject(Object.assign(new Error('the agent refused the poke'), { code: 'nack' }));
    } else if (ev === 'subscribe') {
      if (msg.id !== this.#subId) return;
      if (msg.err !== undefined) {
        this.#reset('no agent');
        throw Object.assign(new Error('no kinora agent'), { state: 'no-agent' });
      }
      this.#subscribed = true;
      this.#ready(true);
    } else if (ev === 'diff') {
      if (msg.id !== this.#subId || msg.json === undefined) return;
      try { this.emit('fact', msg.json); } catch (e) { this.#log('a fact handler failed', e); }
    } else if (ev === 'quit') {
      if (msg.id !== this.#subId) return;
      this.#subscribed = false;
      this.#setState('ship-down');
      // if this fails, the next connection must start over, or it would never subscribe again
      await this.#put([this.#subscribeMsg()]).catch((e) => { this.#reset('could not subscribe again'); throw e; });
    }
  }

  // Acks are batched. A PUT to a dead channel makes a new, empty one, as Eyre
  // does, so an ack goes only to the channel whose stream is open, and never to
  // another. A channel that dies in the few milliseconds before an ack is
  // sent comes back empty, and the gateway then gets no facts.
  #ack(id, uid) {
    this.#ackTo = id;
    this.#ackTimer ??= setTimeout(() => {
      this.#ackTimer = null;
      if (this.#uid !== uid || !this.#streaming) return;
      this.#put([{ action: 'ack', 'event-id': this.#ackTo }], uid).catch(() => {});
    }, 20);
    this.#ackTimer.unref();
  }

  #ready(fresh) {
    this.state = 'ok';
    this.emit('up', fresh);
  }

  #setState(s) {
    const was = this.up;
    this.state = s;
    if (was && !this.up) this.emit('down');
  }

  // The channel is gone: every poke without an ack is in doubt.
  #reset(why) {
    this.#uid = null;
    this.#subscribed = false;
    for (const p of this.#pokes.values()) p.reject(unknown(`poke outcome unknown: ${why}`));
    this.#pokes.clear();
  }

  #expire() {
    this.#cookie = null;
    this.#db.prepare("DELETE FROM settings WHERE key = 'ship.cookie'").run();
    this.#abort?.abort();
    this.#reset('the session ended');
    this.#setState('login');
  }

  #sleep(ms) {
    return new Promise((resolve) => {
      const done = () => { clearTimeout(this.#timer); this.#wake = null; resolve(); };
      this.#wake = done;
      if (ms !== Infinity) this.#timer = setTimeout(done, ms);
    });
  }

  #whenUp(until) {
    if (this.#stopped) return Promise.reject(new Unavailable('stopped'));
    if (this.up) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const off = () => { clearTimeout(t); this.off('up', ok); this.off('stopped', no); };
      const ok = () => { off(); resolve(); };
      const no = () => { off(); reject(new Unavailable('stopped')); };
      const t = setTimeout(() => { off(); reject(new Unavailable()); }, Math.max(until - Date.now(), 0));
      this.on('up', ok);
      this.on('stopped', no);
    });
  }

  async #fetchName() {
    let res;
    try { res = await fetch(this.#url + '/~/host', { redirect: 'manual', signal: AbortSignal.timeout(5000) }); }
    catch (e) { throw netError(e); }
    const name = (await res.text().catch(() => '')).trim();
    if (!res.ok || !/^~[a-z-]+$/.test(name)) throw new Unavailable('that is not an urbit ship');
    return name;
  }

  async #put(msgs, uid = this.#uid) {
    if (!uid) throw Object.assign(new Unavailable('no channel'), { retry: true });
    const res = await this.#fetch(`/~/channel/${uid}`, {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(msgs), signal: AbortSignal.timeout(15_000),
    });
    res.body?.cancel();
    if (res.status >= 200 && res.status < 300) return;
    if (res.status >= 500) throw Object.assign(new Unavailable(`the ship answered ${res.status}`), { retry: true });
    throw Object.assign(new Error(`the ship refused the request (${res.status})`), { code: 'refused' });
  }

  // Every authenticated request goes through here. Redirects are never followed:
  // a redirect to the login page means the session is over.
  async #fetch(path, { headers, ...init }) {
    if (!this.#cookie) throw Object.assign(new Unavailable('no ship session'), { retry: true });
    let res;
    try {
      res = await fetch(this.#url + path, { ...init, redirect: 'manual', headers: { ...headers, cookie: this.#cookie } });
    } catch (e) { throw netError(e); }
    if (res.status === 403 || (res.status >= 300 && res.status < 400)) {
      res.body?.cancel();
      this.#expire();
      throw Object.assign(new Unavailable('the ship session ended'), { retry: true });
    }
    return res;
  }
}

function netError(e) {
  return Object.assign(new Unavailable(), { retry: NEVER_SENT.has(e?.cause?.code) });
}
