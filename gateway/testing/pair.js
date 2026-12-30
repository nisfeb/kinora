// Two ships in memory, ~fed with a film and ~pel watching, joined by a fake
// blob wire and a fake pair of agents. Everything else is the real gateway code.
import { EventEmitter } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';
import { statSync } from 'node:fs';
import { host } from '../host.js';
import { openDb } from '../db.js';
import { local } from '../media/open.js';
import { keyframes } from '../media/keyframes.js';
import { tmp } from '../media/kit.js';
import { probe } from '../media/probe.js';
import { remote } from '../remote.js';
import { Wire } from '../wire.js';

const json = (o, status = 200) => new Response(JSON.stringify(o), { status });

// net: what both sides share. net.deny makes pulls hang, net.pulls counts them.
class FakeBlobs {
  blobs = new Map(); grants = new Map(); pulls = new Map(); next = 1; most = 0; log = [];
  constructor(name, net) { this.name = name; this.net = net; net.ships[name] = this; }
  async http(method, path, { body, signal } = {}) {
    signal?.throwIfAborted();
    if (this.down) throw Object.assign(new Error('down'), { name: 'Unavailable' });
    const p = path.split('?')[0].split('/').slice(3);
    if (method === 'PUT') {
      const b = Buffer.from(await new Response(body).arrayBuffer());
      const root = createHash('sha256').update(b).digest('hex');
      this.blobs.set(root, b);
      return json({ root, len: b.length });
    }
    if (p[0] === 'transfers') return json({});
    if (p[0] === 'grant' && method === 'POST') {
      const g = JSON.parse(body);
      if (!this.blobs.has(g.root)) return json({}, 404);
      const id = randomBytes(16).toString('hex');
      this.grants.set(id, { ...g, ticket: randomBytes(16).toString('hex') });
      this.most = Math.max(this.most, this.grants.size);
      return json({ grant_id: id, ticket: this.grants.get(id).ticket });
    }
    if (p[0] === 'grant') return json({ revoked: this.grants.delete(p[1]) });
    if (p[0] === 'pull' && method === 'POST') {
      this.pulls.set(this.next, JSON.parse(body));
      this.net.pulls++;
      return json({ id: this.next++, state: 'running' }, 202);
    }
    if (p[0] === 'pull' && method === 'DELETE') return json({ ok: this.pulls.delete(Number(p[1])) });
    if (p[0] === 'pull') {
      const q = this.pulls.get(Number(p[1])), from = this.net.ships[q.peer], g = from.grants.get(q.grant_id);
      const good = g && !this.net.deny && g.ticket === q.ticket && g.root === q.root && (!g.peer || g.peer === this.name) && from.blobs.has(q.root);
      if (!good) return new Promise((_, rej) => signal.addEventListener('abort', () => rej(signal.reason))); // a refusal is silence
      this.blobs.set(q.root, from.blobs.get(q.root));
      return new Response(from.blobs.get(q.root));
    }
    if (method === 'DELETE') return this.blobs.delete(p[0]) ? json({}) : json({}, 404);
    throw new Error(`fake wire: ${method} ${path}`);
  }
}

export async function pair(t, films, { viewer = '~pel' } = {}) {
  const net = { ships: {}, pulls: 0, deny: false, asks: [], limits: { height: null }, streams: new Set(), refuse: null };
  const side = (name) => {
    const ship = Object.assign(new EventEmitter(), { name, up: true });
    const blobs = new FakeBlobs(name, net);
    ship.http = (...a) => blobs.http(...a);
    const ctx = { config: { data: tmp('kpair-') }, ship, mirror: new EventEmitter(), logs: [], log: (m, e) => ctx.logs.push(`${m} ${e?.message ?? ''}`), blobs };
    ctx.db = openDb(ctx.config.data);
    ctx.wire = new Wire({ ship, db: ctx.db, log: ctx.log });
    ctx.local = local(ctx);
    return ctx;
  };
  const h = side('~fed'), v = side(viewer);
  let n = 0;
  for (const [iid, path] of Object.entries(films)) {
    const info = await probe(path);
    h.db.prepare('INSERT INTO files (id, lid, path, size, mtime, info, keyframes, subs) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(++n, 'l', path, statSync(path).size, Math.floor(statSync(path).mtimeMs), JSON.stringify(info), JSON.stringify(info.video ? await keyframes(path, info) : null), '[]');
    h.db.prepare('INSERT INTO file_items VALUES (?, ?)').run(n, iid);
  }
  // the two agents, without any policy
  const answer = (id, result) => setImmediate(() => v.mirror.emit('answer', { id, result }));
  v.ship.poke = async ({ ask }) => {
    net.asks.push(ask.op);
    if (net.lost) return;
    if (net.refuse) return answer(ask.id, { ok: false, reason: net.refuse });
    const { op } = ask, sid = (op.open ?? op.more ?? op.close)?.sid;
    if (op.open) net.streams.add(sid);
    if (op.more && !net.streams.has(sid)) return answer(ask.id, { ok: false, reason: 'stopped' });
    setImmediate(() => h.mirror.emit('serve', { id: ask.id, ship: viewer, op, limits: net.limits }));
  };
  h.ship.poke = async ({ serve }) => {
    // the real agent looks again, and tells the gateway once more
    if (net.revoked) { setImmediate(() => h.mirror.emit('revoke', { ship: viewer })); return answer(serve.id, { ok: false, reason: 'revoked' }); }
    answer(serve.id, serve.result);
  };
  let hosting = h.host = host(h);
  net.restartHost = () => { hosting.close(); h.mirror.removeAllListeners(); h.wire.close(); h.wire = new Wire({ ship: h.ship, db: h.db, log: h.log }); hosting = h.host = host(h); };
  v.remote = remote(v);
  t.after(() => { hosting.close(); h.wire.close(); v.wire.close(); h.db.close(); v.db.close(); });
  return { net, h, v };
}
