// A fake Eyre with a small in-memory kinora agent, for tests that need no ship.
//
//   const fake = await FakeShip.start()      // listens on 127.0.0.1, random port
//   fake.url, fake.code, fake.name
//   fake.pokes                               // applied pokes, in order, each exactly as received
//   fake.channels                            // uid -> {events, next, sub}; events is the unacked queue
//   fake.fact(json)                          // send a kinora-update fact to every subscriber
//   fake.dropStreams()                       // cut every event stream, keep channels
//   await fake.acked()                       // the gateway has acked every event. Do this before killChannels
//   fake.killChannels()                      // forget every channel, like a ship that lost them
//   fake.expireSessions()                    // every cookie stops working
//   fake.cutPut = true                       // the next PUT is applied, then its socket is destroyed with no answer
//   fake.kick()                              // quit every subscription
//   fake.stop() / fake.start()               // restart on the same port, state kept
//   fake.nack = 'why'                        // the next poke is nacked
//   fake.mute = true / false                 // hold back stream writes. Events still queue
//   fake.agent = false                       // the desk is not installed
//   fake.data                                // the agent's state: rev, libs, items, profiles, shelves, shares, watch, rooms
//   fake.data.rooms                          // 'host/id' -> a room as the room fact has it, plus devs (a Set of dev names). A room of ~fed is run by the pokes
//                                            // room, room-end, room-hide and beat. A room of another ship only changes when a test sends its fact
//
// Like Eyre, a PUT to an unknown channel makes it, and a GET of one answers 404.
import http from 'node:http';
import { randomBytes } from 'node:crypto';

export class FakeShip {
  name = '~fed';
  code = 'lidlut-tabwed-pillex-ridrup';
  pokes = [];
  channels = new Map();
  sessions = new Set();
  nack = null;
  mute = false;
  cutPut = false;
  agent = true;
  logins = 0;
  data = {
    rev: 1,
    libs: {},
    items: new Map(),
    profiles: { owner: { name: 'Owner', color: '#336699', owner: true, limits: {} } },
    shelves: {},
    edits: {}, // iid: the fields that the owner changed
    shares: {},
    watch: {},
    lists: {}, // pid -> { later, playlists } as /lists answers it
    folders: {}, // pid -> rows as /folders-for answers them
    rooms: {},
  };
  #server;
  #port = 0;

  static async start(opts = {}) {
    const f = Object.assign(new FakeShip(), opts);
    await f.start();
    return f;
  }

  get url() { return `http://127.0.0.1:${this.#port}`; }

  async start() {
    this.#server = http.createServer((req, res) => this.#handle(req, res).catch(() => res.destroy()));
    await new Promise((r) => this.#server.listen(this.#port, '127.0.0.1', r));
    this.#port = this.#server.address().port;
  }

  async stop() {
    this.dropStreams();
    this.#server.closeAllConnections();
    await new Promise((r) => this.#server.close(r));
  }

  dropStreams() {
    for (const ch of this.channels.values()) { ch.stream?.destroy(); ch.stream = null; }
  }
  // The gateway has acked all it got. An ack that lands after killChannels makes
  // an empty channel, as Eyre does, and the gateway would then wait on that.
  acked() { return until(() => [...this.channels.values()].every((ch) => !ch.events.length)); }
  killChannels() { this.dropStreams(); this.channels.clear(); }
  expireSessions() { this.sessions.clear(); }
  kick() {
    for (const ch of this.channels.values()) if (ch.sub !== null) { this.#event(ch, 'quit', { id: ch.sub }); ch.sub = null; }
  }
  fact(json) {
    for (const ch of this.channels.values()) if (ch.sub !== null) this.#event(ch, 'diff', { id: ch.sub, json });
  }
  flush() {
    for (const ch of this.channels.values()) for (const e of ch.events) this.#write(ch, e);
  }

  // events
  #chan(uid) {
    if (!this.channels.has(uid)) this.channels.set(uid, { events: [], next: 0, sub: null, stream: null });
    return this.channels.get(uid);
  }
  #event(ch, name, data) {
    const e = { id: ch.next++, name, data };
    ch.events.push(e);
    this.#write(ch, e);
  }
  #write(ch, e) {
    if (ch.stream && !this.mute) ch.stream.write(`id: ${e.id}\ndata: ${JSON.stringify({ ...e.data, response: e.name })}\n\n`);
  }

  async #handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    if (p === '/~/host') return res.end(this.name);
    if (p === '/~/login' && req.method === 'POST') {
      this.logins++;
      const pw = new URLSearchParams(await text(req)).get('password');
      if (pw !== this.code) { res.statusCode = 400; return res.end('bad'); }
      const v = '0v' + randomBytes(12).toString('hex');
      this.sessions.add(v);
      res.statusCode = 204;
      res.setHeader('set-cookie', `urbauth-${this.name}=${v}; Path=/; Max-Age=604800`);
      return res.end();
    }
    const cookie = /urbauth-[^=]+=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
    // As on a real ship, a caller without a session is a guest: it may open a
    // channel of its own, may not touch another's, and the agent refuses it.
    const guest = !this.sessions.has(cookie);
    if (p === '/~/name') return res.end(guest ? '~dacwet-dabhul-midsyt-nilbyr--navtev-poller-foghec-winfed' : this.name);
    const m = /^\/~\/channel\/([\w-]+)$/.exec(p);
    if (guest && (!m || (this.channels.has(m[1]) && !this.channels.get(m[1]).guest))) { res.statusCode = 403; return res.end('no'); }
    if (guest && req.method === 'PUT') this.#chan(m[1]).guest = true;
    if (m && req.method === 'PUT') return this.#put(req, res, m[1]);
    if (m && req.method === 'GET') return this.#stream(req, res, m[1]);
    if (p.startsWith('/~/scry/kinora/') && req.method === 'GET') return this.#scry(res, p.slice(14));
    res.statusCode = 404;
    res.end();
  }

  async #put(req, res, uid) {
    const msgs = JSON.parse(await text(req));
    const ch = this.#chan(uid);
    for (const m of msgs) {
      if (m.action === 'poke') {
        this.pokes.push(m.json);
        if (!this.agent) continue; // held until the agent runs, with no answer
        if (this.nack || ch.guest) { const err = this.nack ?? 'refused'; this.nack = null; this.#event(ch, 'poke', { id: m.id, err }); continue; }
        const no = this.#apply(m.json);
        this.#event(ch, 'poke', no ? { id: m.id, err: no } : { id: m.id, ok: 'ok' });
      } else if (m.action === 'subscribe') {
        if (!this.agent) continue;
        if (ch.guest) { this.#event(ch, 'subscribe', { id: m.id, err: 'refused' }); continue; }
        ch.sub = m.id;
        this.#event(ch, 'subscribe', { id: m.id, ok: 'ok' });
      } else if (m.action === 'ack') {
        ch.events = ch.events.filter((e) => e.id > m['event-id']);
      } else if (m.action === 'delete') {
        ch.stream?.destroy();
        this.channels.delete(uid);
      }
    }
    if (this.cutPut) { this.cutPut = false; return req.socket.destroy(); }
    res.statusCode = 204;
    res.end();
  }

  #stream(req, res, uid) {
    const ch = this.channels.get(uid);
    if (!ch) { res.statusCode = 404; return res.end(); }
    ch.stream?.destroy();
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    res.flushHeaders();
    ch.stream = res;
    res.on('close', () => { if (ch.stream === res) ch.stream = null; });
    const last = req.headers['last-event-id'];
    for (const e of ch.events) if (last === undefined || e.id > Number(last)) this.#write(ch, e);
  }

  // the agent
  #apply(a) {
    const d = this.data;
    if (a.items) {
      const set = a.items.set.map((i) => ({ ...i, ...d.edits[i.id] })); // the owner's edits stay
      for (const i of set) d.items.set(i.id, i);
      for (const id of a.items.del) d.items.delete(id);
      this.fact({ catalog: { rev: ++d.rev, libs: d.libs, set, del: a.items.del } });
    } else if (a.edit) {
      const { iid, edit } = a.edit;
      d.edits[iid] = Object.fromEntries(Object.entries({ ...d.edits[iid], ...edit }).filter(([, v]) => v !== null));
      const i = { ...d.items.get(iid), ...d.edits[iid] }; // a field that goes back to what was scanned is not done here
      d.items.set(iid, i);
      this.fact({ catalog: { rev: ++d.rev, libs: d.libs, set: [i], del: [] } });
    } else if (a.library) {
      d.libs[a.library.lid] = a.library.library;
      this.fact({ catalog: { rev: ++d.rev, libs: d.libs, set: [], del: [] } });
    } else if (a['drop-library']) {
      const lid = a['drop-library'].lid;
      delete d.libs[lid];
      const del = [...d.items.values()].filter((i) => i.lib === lid).map((i) => i.id);
      for (const id of del) d.items.delete(id);
      this.fact({ catalog: { rev: ++d.rev, libs: d.libs, set: [], del } });
    } else if (a.profile) {
      d.profiles[a.profile.pid] = a.profile.profile;
      this.fact({ profiles: { rev: ++d.rev } });
    } else if (a['drop-profile']) {
      delete d.profiles[a['drop-profile'].pid];
      this.fact({ profiles: { rev: ++d.rev } });
    } else if (a.progress) {
      const { pid, ref, pos, duration } = a.progress;
      const w = { pos, duration, done: false, plays: 0, at: Date.now() };
      (d.watch[pid] ??= {})[ref] = w;
      this.fact({ watch: { pid, ref, watch: w } });
    } else if (a.room || a['room-end'] || a['room-hide'] || a.beat) {
      return this.#rooms(a);
    }
  }

  // Just enough of the rooms: the answer to a poke is a reason to nack, or nothing.
  #rooms(a) {
    const d = this.data.rooms;
    const seen = (pid, ref) => this.#visible(pid)?.includes(ref);
    const view = ({ devs, ...r }) => ({ ...r, seats: devs.size ? [{ ship: this.name, n: devs.size }] : [] });
    const tell = (r) => this.fact({ room: view(r) });
    if (a.room) {
      const { id, pid, dev, ref, ships, open } = a.room;
      const p = this.data.profiles[pid];
      if (!p || !seen(pid, ref) || (!p.owner && ships.length) || d[`${this.name}/${id}`]) return 'refused';
      const r = { host: this.name, id, ref, by: dev, open, play: false, pos: 0, seats: [], hold: [], devs: new Set() };
      d[`${this.name}/${id}`] = r;
      return tell(r);
    }
    if (a['room-end']) {
      const { id, pid, dev } = a['room-end'];
      const r = d[`${this.name}/${id}`];
      if (!r || !(dev === r.by || this.data.profiles[pid]?.owner)) return 'refused';
      delete d[`${this.name}/${id}`];
      return void this.fact({ 'room-over': { host: this.name, id } });
    }
    if (a['room-hide']) {
      const { host, id } = a['room-hide'];
      if (!d[`${host}/${id}`] || host === this.name) return 'refused';
      delete d[`${host}/${id}`];
      return void this.fact({ 'room-over': { host, id } });
    }
    const { host, id, pid, dev, act, wait } = a.beat;
    if (host !== this.name) return; // another ship: it is for the test to answer
    const r = d[`${host}/${id}`];
    if (!r || !seen(pid, r.ref)) return 'refused';
    if (act && act !== 'leave' && !r.open && dev !== r.by) return 'refused';
    r.devs[act === 'leave' ? 'delete' : 'add'](dev);
    if (act === 'play' || act === 'pause') r.play = act === 'play';
    if (act?.seek !== undefined) r.pos = act.seek;
    r.hold = wait ? [this.name] : [];
    tell(r);
  }

  #visible(pid) {
    const p = this.data.profiles[pid];
    if (!p) return null;
    const block = p.limits?.block ?? [];
    const ok = (i) => p.owner || !(i.labels ?? []).some((l) => block.includes(l));
    const own = this.data.items;
    // as the agent: labels come down from the parents, and what has no parent is left out for the owner too
    const all = (i) => ok(i) && (!i.parent || (own.has(i.parent) && all(own.get(i.parent))));
    const refs = [...own.values()].filter(all).map((i) => `${this.name}:${i.id}`);
    for (const [ship, sh] of Object.entries(this.data.shelves)) {
      for (const i of sh.items ?? []) if (ok(i)) refs.push(`${ship}:${i.id}`);
    }
    return refs;
  }

  #scry(res, path) {
    const d = this.data;
    const send = (v) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(v)); };
    const miss = () => { res.statusCode = 404; res.end(); };
    if (!this.agent || !path.endsWith('.json')) return miss();
    const seg = path.slice(0, -5).split('/').filter(Boolean).map(decodeURIComponent);
    switch (seg[0]) {
      case 'state': return send({ ship: this.name, version: 1, rev: d.rev });
      case 'catalog': return send({ rev: d.rev, libs: d.libs, items: [...d.items.values()], edits: d.edits });
      case 'shelves': return send(d.shelves);
      case 'profiles': return send(d.profiles);
      case 'shares': return send(d.shares);
      case 'visible': { const refs = this.#visible(seg[1]); return refs ? send({ rev: d.rev, refs }) : miss(); }
      case 'folders-for': return d.profiles[seg[1]] ? send(d.folders[seg[1]] ?? []) : miss();
      case 'may': {
        const refs = this.#visible(seg[1]);
        const ok = refs?.includes(`${seg[2]}:${seg[3]}`);
        return send(ok ? { ok: true, height: null } : { ok: false, reason: 'missing' });
      }
      case 'watch': return send(Object.entries(d.watch[seg[1]] ?? {}).map(([ref, w]) => ({ ref, ...w })));
      case 'lists': return send(d.lists[seg[1]] ?? { later: [], playlists: {} });
      case 'rooms': {
        const p = d.profiles[seg[1]];
        if (!p) return miss();
        return send(Object.values(d.rooms).flatMap(({ devs, ...r }) => {
          const some = this.#visible(seg[1]).includes(r.ref);
          return some || p.owner ? [{ ...r, ref: some ? r.ref : null, seats: devs?.size ? [{ ship: this.name, n: devs.size }] : r.seats }] : [];
        }));
      }
      default: return miss();
    }
  }
}

async function text(req) {
  let s = '';
  for await (const c of req) s += c;
  return s;
}

// Poll until fn() is truthy. Tests use it instead of fixed sleeps.
export async function until(fn, ms = 3000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out waiting: ' + fn);
    await new Promise((r) => setTimeout(r, 10));
  }
}
