import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openDb } from './db.js';
import { tmp } from './media/kit.js';
import { isLot, tune, Wire } from './wire.js';

const json = (o, status = 200) => new Response(JSON.stringify(o), { status });
const sha = (b) => createHash('sha256').update(b).digest('hex');

// A ship whose pulls give what `ship.body` says. A grant is revoked by DELETE and by no other method.
function setup(t) {
  const ship = { up: true, calls: [], revoked: [], pulls: 0 };
  ship.http = async (method, path, o = {}) => {
    const p = path.split('?')[0].split('/').slice(3);
    ship.calls.push(`${method} ${p.join('/')}`);
    if (method === 'PUT') {
      const b = Buffer.from(await new Response(o.body).arrayBuffer());
      return json({ root: sha(b), len: b.length });
    }
    if (p[0] === 'grant' && method === 'POST') return json({ grant_id: randomBytes(16).toString('hex'), ticket: 't' });
    if (p[0] === 'grant') { if (method !== 'DELETE') return json({}, 405); ship.revoked.push(p[1]); return json({}); }
    if (p[0] === 'pull' && method === 'POST') { ship.pulls++; return json({ id: ship.pulls }, 202); }
    if (p[0] === 'pull' && method === 'GET') {
      return new Response(ship.body(o.signal));
    }
    return json({});
  };
  const db = openDb(tmp('kwire-'));
  const wire = new Wire({ ship, db });
  const was = { ...tune };
  t.after(() => { Object.assign(tune, was); wire.close(); db.close(); });
  return { ship, wire, dir: tmp('kwire-') };
}

// A body of these chunks. With `stall` it then says nothing until it is aborted.
const chunks = (list, stall = false) => (signal) => new ReadableStream({
  start(c) {
    for (const b of list) c.enqueue(Buffer.from(b));
    if (stall) signal?.addEventListener('abort', () => c.error(signal.reason), { once: true });
    else c.close();
  },
});
const lot = (len) => ({ root: 'a'.repeat(64), len, grant: 'b'.repeat(32), ticket: 't', ttl: 60 });

test('a pull must bring exactly the promised bytes', async (t) => {
  const { ship, wire, dir } = setup(t);
  const file = join(dir, 'x');
  ship.body = chunks(['hello ', 'world']);
  await wire.pull('~pel', lot(11), file);
  assert.equal(readFileSync(file, 'utf8'), 'hello world');
  for (const [name, body] of [['short', ['hello']], ['long', ['hello ', 'world!']]]) {
    const f = join(dir, name);
    ship.body = chunks(body);
    await assert.rejects(wire.pull('~pel', lot(11), f), { error: 'broken' }, name);
    assert.equal(existsSync(f), false, `${name} is no file`);
    assert.equal(existsSync(`${f}.part`), false, `${name} leaves no part`);
  }
  // too much ends the pull at once, it does not wait for the rest
  tune.idleMs = 3000;
  ship.body = chunks(['hello ', 'world!'], true);
  const at = Date.now();
  await assert.rejects(wire.pull('~pel', lot(11), join(dir, 'over')), { error: 'broken' });
  assert.ok(Date.now() - at < 1500, 'at once');
});

test('a pull that stalls ends, and a refusal is silence', async (t) => {
  const { ship, wire, dir } = setup(t);
  tune.idleMs = 150;
  ship.body = chunks(['hello'], true);
  const at = Date.now();
  await assert.rejects(wire.pull('~pel', lot(11), join(dir, 'a'), { first: 1000 }), { error: 'broken' });
  assert.ok(Date.now() - at < 800, 'by the idle timer, not by `first`');
  ship.body = chunks([], true);
  await assert.rejects(wire.pull('~pel', lot(11), join(dir, 'b'), { first: 100 }), { error: 'silent' });
});

test('only so many pulls run at once, and a freed place goes on', async (t) => {
  const { ship, wire, dir } = setup(t);
  tune.pulls = 2;
  ship.body = chunks(['hello'], true);
  tune.idleMs = 200;
  const all = Promise.allSettled([0, 1, 2, 3].map((n) => wire.pull('~pel', lot(11), join(dir, `p${n}`), { first: 1000 })));
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(ship.pulls, 2);
  assert.ok((await all).every((r) => r.status === 'rejected'));
  assert.equal(ship.pulls, 4, 'the others ran when the first two ended');
});

test('a revoke by ship and stream ends those grants with DELETE and no others', async (t) => {
  const { ship, wire } = setup(t);
  const a1 = await wire.lot(Buffer.from('one'), '~pel', 's1');
  const a2 = await wire.lot(Buffer.from('two'), '~pel', 's2');
  const b1 = await wire.lot(Buffer.from('three'), '~nec', 's1');
  await wire.revoke('~pel', 's1');
  assert.deepEqual(ship.revoked, [a1.grant], 'not the other stream, and not the other ship\'s stream of the same name');
  assert.equal(wire.liveGrants(), 2);
  await wire.revoke('~pel');
  assert.deepEqual(ship.revoked, [a1.grant, a2.grant]);
  assert.equal(wire.liveGrants(), 1);
  assert.ok(b1.grant);
});

test('a grant ends when its time is out, and no more are made when the table is full', async (t) => {
  const { wire } = setup(t);
  tune.fullAt = 3;
  tune.ttl = 1;
  for (let i = 0; i < 3; i++) await wire.lot(Buffer.from(`x${i}`), '~pel', `s${i}`);
  await assert.rejects(wire.lot(Buffer.from('y'), '~pel', 'z'), { error: 'busy' });
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal(wire.liveGrants(), 0);
  assert.ok((await wire.lot(Buffer.from('y'), '~pel', 'z')).grant);
});

test('a lot from another ship is checked', () => {
  const good = { root: 'a'.repeat(64), len: 5, grant: 'b'.repeat(32), ticket: 't', ttl: 60 };
  assert.equal(isLot(good, 10), true);
  for (const bad of [null, {}, { ...good, len: 11 }, { ...good, len: 0 }, { ...good, root: 'A'.repeat(64) }, { ...good, grant: 'b' }, { ...good, ticket: 5 }, { ...good, ticket: 't'.repeat(1025) }, { ...good, ttl: 0 }, { ...good, ttl: 3601 }, { ...good, ttl: 1.5 }]) {
    assert.equal(isLot(bad, 10), false, JSON.stringify(bad));
  }
});

test('a blob that the ship no longer has is stored again, once', async (t) => {
  const { ship, wire, dir } = setup(t);
  const file = join(dir, 'x');
  writeFileSync(file, 'hello');
  await wire.lot(file, '~pel', 's1');
  const real = ship.http, count = () => ship.calls.filter((c) => c.startsWith('PUT')).length;
  let gone = 1;
  ship.http = async (m, p, o) => (m === 'POST' && p.endsWith('/grant') && gone-- > 0 ? json({}, 404) : real(m, p, o));
  assert.ok(isLot(await wire.lot(file, '~pel', 's1'), 10));
  assert.equal(count(), 2, 'sent again');
  gone = 9;
  await assert.rejects(wire.lot(file, '~pel', 's1'), { http: 404 });
  assert.equal(count(), 3, 'and not for ever');
});
