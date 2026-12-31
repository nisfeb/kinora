import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from './db.js';
import { Ship } from './ship.js';
import { FakeShip, until } from './testing/fake-ship.js';

async function rig(t, opts = {}) {
  const fake = await FakeShip.start();
  const db = openDb(join(mkdtempSync(join(tmpdir(), 'kship-')), 'd'));
  const ship = new Ship({ url: fake.url, db, retry: 20, idle: 5000, ...opts });
  const facts = [];
  ship.on('fact', (f) => facts.push(f));
  t.after(async () => { await ship.stop(); await fake.stop(); db.close(); });
  return { fake, db, ship, facts };
}
const online = async (t, opts) => {
  const r = await rig(t, opts);
  r.ship.start();
  await until(() => r.ship.state === 'login');
  assert.equal(await r.ship.login(r.fake.code), true);
  await until(() => r.ship.up);
  return r;
};
const item = (id, extra = {}) => ({ id, lib: 'movies', kind: 'movie', title: id, labels: [], ...extra });

test('login: wrong code fails, right code gives the ship a session kept in the db', async (t) => {
  const { fake, db, ship } = await rig(t);
  ship.start();
  await until(() => ship.state === 'login');
  assert.equal(ship.name, '~fed');
  assert.equal(await ship.login('wrong-code'), false);
  assert.equal(ship.state, 'login');
  assert.equal(await ship.login(fake.code), true);
  assert.equal(ship.state, 'ok'); // at once, or the client shows the sign-in form again
  assert.match(db.prepare("SELECT value FROM settings WHERE key='ship.cookie'").get().value, /^urbauth-~fed=0v/);
  // a second login while the session works leaves it alone
  const before = db.prepare("SELECT value FROM settings WHERE key='ship.cookie'").get().value;
  assert.equal(await ship.login(fake.code), true);
  assert.equal(db.prepare("SELECT value FROM settings WHERE key='ship.cookie'").get().value, before);
});

test('a stored session is used at start', async (t) => {
  const r = await online(t);
  const ship2 = new Ship({ url: r.fake.url, db: r.db, retry: 20 });
  t.after(() => ship2.stop());
  ship2.start();
  await until(() => ship2.up);
});

test('poke resolves on ack, rejects on nack, and acks free the ship queue', async (t) => {
  const { fake, ship } = await online(t);
  await ship.poke({ items: { set: [item('aaaaaaaa')], del: [] } });
  fake.nack = 'bad';
  await assert.rejects(ship.poke({ library: { lid: 'x', library: {} } }), { code: 'nack' });
  assert.equal(fake.pokes.length, 2);
  const ch = [...fake.channels.values()][0];
  await until(() => ch.events.length === 0);
});

test('scry and http use the session, and http takes a path only', async (t) => {
  const { ship } = await online(t);
  assert.equal((await ship.scry('/state')).ship, '~fed');
  await assert.rejects(ship.scry('/nothing'), { status: 404 });
  assert.equal((await ship.http('GET', '/~/host')).status, 200);
  assert.throws(() => ship.http('GET', 'http://evil.example/'), TypeError);
  assert.throws(() => ship.http('GET', '@evil.example/'), TypeError);
});

test('facts arrive once, also across a dropped stream', async (t) => {
  const { fake, ship, facts } = await online(t);
  const ups = [];
  ship.on('up', (fresh) => ups.push(fresh));
  fake.fact({ n: 1 });
  await until(() => facts.length === 1);
  fake.dropStreams();
  fake.fact({ n: 2 });
  await until(() => facts.length === 2);
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(facts, [{ n: 1 }, { n: 2 }]);
  assert.deepEqual(ups, [false]);
});

test('an event that is too large is acked and skipped, and the rest still arrives', async (t) => {
  const { fake, ship, facts } = await online(t, { maxEvent: 200_000 });
  let missed = 0;
  ship.on('missed', () => missed++);
  fake.fact({ big: 'x'.repeat(3_000_000) });
  fake.fact({ n: 1 });
  await until(() => facts.length === 1);
  assert.deepEqual(facts, [{ n: 1 }]);
  assert.equal(missed, 1);
  const ch = [...fake.channels.values()][0];
  await until(() => ch.events.length === 0); // or the ship sends it for ever
  await ship.poke({ items: { set: [item('aaaaaaaa')], del: [] } });
  assert.equal(ship.up, true);
});

test('a poke whose ack was cut off is not sent again', async (t) => {
  const { fake, ship } = await online(t);
  fake.mute = true;
  const p = ship.poke({ items: { set: [item('aaaaaaaa')], del: [] } });
  await until(() => fake.pokes.length === 1);
  fake.dropStreams();
  fake.mute = false;
  await p;
  assert.equal(fake.pokes.length, 1);
});

test('a poke whose PUT answer is lost is in doubt, not sent again', async (t) => {
  const { fake, ship } = await online(t);
  fake.cutPut = true;
  await assert.rejects(ship.poke({ items: { set: [item('aaaaaaaa')], del: [] } }), { code: 'unknown' });
  assert.equal(fake.pokes.length, 1);
});

test('a dead channel: a new subscription, and a poke in doubt is rejected, not repeated', async (t) => {
  const { fake, ship, facts } = await online(t);
  const ups = [];
  ship.on('up', (fresh) => ups.push(fresh));
  await until(() => [...fake.channels.values()][0].events.length === 0);
  fake.mute = true;
  const p = ship.poke({ items: { set: [item('aaaaaaaa')], del: [] } });
  await until(() => fake.pokes.length === 1);
  fake.killChannels();
  fake.mute = false;
  await assert.rejects(p, { code: 'unknown' });
  await until(() => ups.includes(true));
  fake.fact({ n: 1 });
  await until(() => facts.length === 1);
  await ship.poke({ items: { set: [item('bbbbbbbb')], del: [] } });
  assert.equal(fake.pokes.length, 2);
});

test('an expired session: login state, pokes wait, and run once after a new login', async (t) => {
  const { fake, ship, db } = await online(t);
  const downs = [];
  ship.on('down', () => downs.push(1));
  fake.expireSessions();
  fake.dropStreams();
  await until(() => ship.state === 'login');
  assert.equal(db.prepare("SELECT value FROM settings WHERE key='ship.cookie'").get(), undefined);
  assert.ok(downs.length >= 1);
  const p = ship.poke({ items: { set: [item('aaaaaaaa')], del: [] } });
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(fake.pokes.length, 0);
  assert.equal(await ship.login(fake.code), true);
  await p;
  assert.equal(fake.pokes.length, 1);
  assert.equal(ship.state, 'ok');
});

test('a ship restart: pokes made meanwhile are delivered exactly once', async (t) => {
  const { fake, ship, facts } = await online(t);
  await fake.stop();
  await until(() => !ship.up);
  const a = ship.poke({ items: { set: [item('aaaaaaaa')], del: [] } });
  const b = ship.poke({ items: { set: [item('bbbbbbbb')], del: [] } });
  await new Promise((r) => setTimeout(r, 80));
  await fake.start();
  await Promise.all([a, b]);
  assert.deepEqual(fake.pokes.map((x) => x.items.set[0].id).sort(), ['aaaaaaaa', 'bbbbbbbb']);
  fake.fact({ n: 1 });
  await until(() => facts.length > 0);
});

test('a ship restart that lost its channels and sessions recovers with a new login', async (t) => {
  const { fake, ship } = await online(t);
  await fake.acked();
  await fake.stop();
  fake.killChannels();
  fake.expireSessions();
  await fake.start();
  await until(() => ship.state === 'login');
  assert.equal(await ship.login(fake.code), true);
  await until(() => ship.up);
  await ship.poke({ items: { set: [item('aaaaaaaa')], del: [] } });
  assert.equal(fake.pokes.length, 1);
});

test('no agent installed: no-agent, then up when it appears', async (t) => {
  const r = await rig(t);
  r.fake.agent = false;
  r.ship.start();
  await until(() => r.ship.state === 'login');
  await r.ship.login(r.fake.code);
  await until(() => r.ship.state === 'no-agent');
  r.fake.agent = true;
  await until(() => r.ship.up);
});

test('a quit from the agent is answered with a new subscription', async (t) => {
  const { fake, ship, facts } = await online(t);
  fake.kick();
  await until(() => ship.up && [...fake.channels.values()][0].sub !== null);
  fake.fact({ n: 1 });
  await until(() => facts.length === 1);
});

test('a quit whose re-subscribe fails does not leave the gateway down for good', async (t) => {
  const { fake, ship, facts } = await online(t);
  const real = globalThis.fetch;
  let failed = 0;
  globalThis.fetch = async (u, o) => (failed < 1 && o?.method === 'PUT' && String(o.body).includes('subscribe') && ++failed ? new Response('', { status: 502 }) : real(u, o));
  t.after(() => { globalThis.fetch = real; });
  fake.kick();
  await until(() => failed === 1);
  await until(() => ship.up && [...fake.channels.values()].some((c) => c.sub !== null));
  fake.fact({ n: 1 });
  await until(() => facts.length === 1);
});

test('a silent half-open stream is dropped and resumed', async (t) => {
  const { fake, ship, facts } = await online(t, { idle: 80 });
  fake.mute = true;
  fake.fact({ n: 1 });
  await until(() => !ship.up);
  fake.mute = false;
  await until(() => facts.length === 1 && ship.up);
  assert.deepEqual(facts, [{ n: 1 }]);
});

test('a first start with a ship that does not answer waits between its tries', async (t) => {
  const db = openDb(mkdtempSync(join(tmpdir(), 'kinora-ship-')));
  let n = 0;
  const { fetch } = globalThis;
  // the limit ends the old endless loop, which gave no timer a turn
  globalThis.fetch = () => (++n > 200 ? new Promise(() => {}) : Promise.reject(new TypeError('fetch failed')));
  const ship = new Ship({ db, url: 'http://127.0.0.1:9', retry: 50, log: () => {} });
  t.after(() => { ship.stop(); globalThis.fetch = fetch; });
  ship.start();
  await new Promise((r) => setTimeout(r, 400));
  assert.ok(n >= 2 && n < 10, `${n} tries`);
  assert.equal(ship.state, 'ship-down');
});
