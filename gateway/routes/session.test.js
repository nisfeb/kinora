import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { serve } from '../http.js';
import session from './session.js';
import { until } from '../testing/fake-ship.js';
import { profile, rig } from '../testing/rig.js';

async function app(t, config = {}) {
  const r = await rig(t);
  Object.assign(r.ctx.config, config);
  const scanner = new (await import('node:events')).EventEmitter();
  r.ctx.scanner = scanner;
  const photos = r.ctx.photos = Object.assign(new (await import('node:events')).EventEmitter(), { may: (w, best = true) => (w.owner ? ['aaa', 'bbb'] : best ? ['aaa'] : []) });
  const server = serve(r.ctx, session(r.ctx));
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, { method = 'GET', cookie, body, xff } = {}) => {
    const res = await fetch(base + path, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { 'x-kinora': '1', 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...(xff ? { 'x-forwarded-for': xff } : {}) },
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, json: text ? JSON.parse(text) : null, cookie: res.headers.getSetCookie()[0]?.split(';')[0] };
  };
  return { ...r, scanner, photos, base, call };
}

test('login, me, logout', async (t) => {
  const { call, fake, ctx } = await app(t);
  const gone = [];
  ctx.plays = { drop: (id) => gone.push(id) };
  assert.deepEqual((await call('/api/me')).json, { ship: '~fed', state: 'login' });
  assert.equal((await call('/api/login', { method: 'POST', body: { code: 'wrong', name: 'x' } })).status, 401);
  assert.equal((await call('/api/login', { method: 'POST', body: [] })).status, 400);
  const login = await call('/api/login', { method: 'POST', body: { code: fake.code, name: 'Laptop' } });
  assert.equal(login.status, 200);
  assert.ok(login.cookie.startsWith('kinora='));
  const first = await call('/api/me', { cookie: login.cookie });
  // every visit counts the age of the cookie from the start again
  assert.equal(first.cookie, login.cookie);
  assert.match(first.headers.get('set-cookie'), /Max-Age=34560000/);
  assert.equal((await call('/api/me', { cookie: 'kinora=' + 'x'.repeat(43) })).cookie, undefined);
  const me = first.json;
  assert.equal(me.owner, true);
  assert.equal(me.profile, 'owner');
  assert.deepEqual(me.device.name, 'Laptop');
  assert.deepEqual(me.profiles, [{ id: 'owner', name: 'Owner', color: '#336699', pin: false, owner: true }]);
  // logging in again replaces this device
  assert.deepEqual(gone, []);
  const again = await call('/api/login', { method: 'POST', cookie: login.cookie, body: { code: fake.code, name: 'Laptop' } });
  assert.equal((await call('/api/me', { cookie: login.cookie })).json.device, undefined);
  assert.equal((await call('/api/me', { cookie: again.cookie })).json.owner, true);
  assert.deepEqual(gone, [me.device.id], 'its streams are closed');
  const now = (await call('/api/me', { cookie: again.cookie })).json.device.id;
  const out = await call('/api/logout', { method: 'POST', cookie: again.cookie });
  assert.deepEqual(gone, [me.device.id, now]);
  assert.match(out.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal((await call('/api/me', { cookie: again.cookie })).json.device, undefined);
});

test('a sign-in that also connects the ship answers with the owner profile', async (t) => {
  const { call, fake, ship } = await app(t);
  const scry = ship.scry.bind(ship);
  ship.scry = async (path) => { if (path === '/profiles') await new Promise((r) => setTimeout(r, 400)); return scry(path); };
  await fake.acked();
  fake.expireSessions();
  fake.killChannels();
  await until(() => ship.state === 'login');
  const { cookie } = await call('/api/login', { method: 'POST', body: { code: fake.code, name: 'Laptop' } });
  const me = (await call('/api/me', { cookie })).json;
  assert.equal(me.state, 'ok');
  assert.equal(me.owner, true);
  assert.deepEqual(me.profiles.map((p) => p.id), ['owner']);
});

test('pairing a child device and switching profiles', async (t) => {
  const { call, auth, ship, mirror } = await app(t);
  await ship.poke({ profile: { pid: 'kid', profile: profile('Kid') } });
  await ship.poke({ profile: { pid: 'teen', profile: profile('Teen') } });
  await until(() => mirror.profiles().teen);
  await auth.setPin('kid', '1234');

  const { json: p } = await call('/api/pair', { method: 'POST', body: { name: 'Tablet' } });
  assert.match(p.code, /^[A-HJKMNP-Z2-9]{6}$/);
  assert.deepEqual((await call(`/api/pair/${p.poll}`)).json, { state: 'waiting' });
  auth.approve(p.code, { profiles: ['kid', 'teen'] });
  const ok = await call(`/api/pair/${p.poll}`);
  assert.deepEqual(ok.json, { state: 'ok' });
  assert.ok(ok.cookie);
  const again = await call(`/api/pair/${p.poll}`); // the first answer may have been lost
  assert.deepEqual([again.json, again.cookie], [{ state: 'ok' }, ok.cookie]);

  const me = (await call('/api/me', { cookie: ok.cookie })).json;
  assert.equal(me.owner, false);
  assert.equal(me.profile, null);
  assert.deepEqual(me.profiles.map((x) => [x.id, x.pin, x.owner]), [['kid', true, false], ['teen', false, false]]);

  const sw = (body) => call('/api/profile', { method: 'POST', cookie: ok.cookie, body });
  assert.equal((await sw({ id: 'owner' })).status, 403);
  assert.equal((await sw({ id: 'kid' })).json.error, 'pin');
  assert.equal((await sw({ id: 'kid', pin: '0000' })).json.error, 'bad-pin');
  assert.equal((await sw({ id: 'kid', pin: '1234' })).status, 200);
  assert.equal((await call('/api/me', { cookie: ok.cookie })).json.profile, 'kid');
  assert.equal((await call('/api/profile', { method: 'POST', body: { id: 'kid' } })).status, 401);
});

// Reads a server-sent event stream into a list of [event, data].
async function listen(base, cookie) {
  const res = await fetch(`${base}/api/events`, { headers: { cookie } });
  assert.equal(res.headers.get('content-type'), 'text/event-stream');
  const got = [];
  const ac = new AbortController();
  (async () => {
    let buf = '';
    const dec = new TextDecoder();
    try {
      for await (const c of res.body) {
        buf += dec.decode(c, { stream: true });
        const parts = buf.split('\n\n');
        buf = parts.pop();
        for (const p of parts) {
          const ev = /^event: (.*)$/m.exec(p)?.[1];
          if (ev) got.push([ev, JSON.parse(/^data: (.*)$/m.exec(p)[1])]);
        }
      }
    } catch { /* closed */ }
  })();
  return { got, close: () => { ac.abort(); res.body.cancel().catch(() => {}); } };
}

test('events: each device hears only what its profile may', async (t) => {
  const { call, fake, auth, ship, mirror, scanner, base } = await app(t);
  await ship.poke({ profile: { pid: 'kid', profile: profile('Kid') } });
  await until(() => mirror.profiles().kid);
  const owner = (await call('/api/login', { method: 'POST', body: { code: fake.code, name: 'o' } })).cookie;
  const { code, poll } = (await call('/api/pair', { method: 'POST', body: { name: 'k' } })).json;
  auth.approve(code, { profiles: ['kid'] });
  const kidCookie = (await call(`/api/pair/${poll}`)).cookie;
  await call('/api/profile', { method: 'POST', cookie: kidCookie, body: { id: 'kid' } });

  assert.equal((await fetch(`${base}/api/events`)).status, 401);
  const o = await listen(base, owner);
  const k = await listen(base, kidCookie);
  t.after(() => { o.close(); k.close(); });
  await new Promise((r) => setTimeout(r, 50));

  await ship.poke({ progress: { pid: 'owner', ref: '~fed:film0001a', pos: 1, duration: 9 } });
  await ship.poke({ progress: { pid: 'kid', ref: '~fed:film0001a', pos: 2, duration: 9 } });
  fake.fact({ lists: { pid: 'kid' } });
  fake.fact({ shares: null });
  fake.fact({ stop: { ship: '~pel', sid: 's1', why: 'stopped' } });
  scanner.emit('scan', { running: true });
  await ship.poke({ items: { set: [{ id: 'film0001a', lib: 'movies', kind: 'movie', parent: null }], del: [] } });
  await until(() => o.got.length >= 5 && k.got.length >= 3);
  await new Promise((r) => setTimeout(r, 50));

  const names = (l) => l.map(([e]) => e).sort();
  assert.deepEqual(names(o.got), ['library', 'scan', 'shares', 'stop', 'watch']);
  assert.equal(o.got.find(([e]) => e === 'watch')[1].pid, 'owner');
  assert.deepEqual(names(k.got), ['library', 'lists', 'watch']);
  assert.deepEqual(k.got.find(([e]) => e === 'watch')[1].pid, 'kid');

  // removing the device ends what it hears
  const id = auth.who({ headers: { cookie: kidCookie } }).device.id;
  auth.remove(id);
  const before = k.got.length;
  fake.fact({ lists: { pid: 'kid' } });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(k.got.length, before);
});

test('rate limits follow X-Forwarded-For only when trustProxy is set', async (t) => {
  const bad = (call, xff) => call('/api/login', { method: 'POST', body: { code: 'wrong', name: 'x' }, xff });
  const plain = await app(t);
  for (let i = 0; i < 5; i++) assert.equal((await bad(plain.call, `10.0.0.${i}`)).status, 401);
  assert.equal((await bad(plain.call, '10.0.0.9')).status, 429); // one socket, the header is ignored
  const proxied = await app(t, { trustProxy: true });
  for (let i = 0; i < 5; i++) assert.equal((await bad(proxied.call, `1.1.1.1, 10.0.0.1`)).status, 401);
  assert.equal((await bad(proxied.call, '1.1.1.1, 10.0.0.1')).status, 429);
  assert.equal((await bad(proxied.call, '1.1.1.1, 10.0.0.2')).status, 401); // another client behind the proxy
});

test('a device keeps at most 6 event streams and the oldest is closed', async (t) => {
  const { call, fake, base } = await app(t);
  const cookie = (await call('/api/login', { method: 'POST', body: { code: fake.code, name: 'o' } })).cookie;
  const open = [];
  for (let i = 0; i < 7; i++) {
    const ac = new AbortController();
    const res = await fetch(`${base}/api/events`, { headers: { cookie }, signal: ac.signal });
    assert.equal(res.status, 200);
    const ended = (async () => { try { for await (const _ of res.body); } catch { /* aborted */ } return true; })();
    open.push({ ended, ac });
    t.after(() => ac.abort());
  }
  assert.equal(await Promise.race([open[0].ended, new Promise((r) => setTimeout(r, 1000, false))]), true);
  assert.equal(await Promise.race([open[1].ended, new Promise((r) => setTimeout(r, 100, false))]), false);
});

test('at most 64 event streams are open in all', async (t) => {
  const { call, fake, base } = await app(t);
  const ac = new AbortController();
  t.after(() => ac.abort());
  // all at once: a stream does not live on if the profile list changes
  const cookies = await Promise.all(Array.from({ length: 11 }, (_, d) => call('/api/login', { method: 'POST', body: { code: fake.code, name: 'o' + d } }).then((r) => r.cookie)));
  const kept = []; // a response that nothing holds is collected, and its stream closes
  const codes = await Promise.all(cookies.flatMap((cookie) => Array.from({ length: 6 }, () =>
    fetch(`${base}/api/events`, { headers: { cookie }, signal: ac.signal }).then((r) => { if (r.status !== 200) r.body?.cancel(); kept.push(r); return r.status; }))));
  assert.equal(codes.filter((c) => c === 200).length, 64);
  assert.equal(codes.filter((c) => c === 429).length, 2);
});

const ROOM = (ref) => ({ host: '~pel', id: 'farroom000000001', ref, by: null, open: true, play: false, pos: 5, seats: [], hold: [], at: 1, seq: 1 });

test('events: a room is told only to a profile that may see its film', async (t) => {
  const { call, fake, auth, ship, mirror, rooms, base } = await app(t);
  await ship.poke({ profile: { pid: 'kid', profile: profile('Kid') } });
  await until(() => mirror.profiles().kid);
  mirror.visible = async (pid) => new Set(pid === 'kid' ? ['~fed:filmaaaa1'] : []);
  const owner = (await call('/api/login', { method: 'POST', body: { code: fake.code, name: 'o' } })).cookie;
  const { code, poll } = (await call('/api/pair', { method: 'POST', body: { name: 'k' } })).json;
  auth.approve(code, { profiles: ['kid'] });
  const kidCookie = (await call(`/api/pair/${poll}`)).cookie;
  await call('/api/profile', { method: 'POST', cookie: kidCookie, body: { id: 'kid' } });
  const o = await listen(base, owner), k = await listen(base, kidCookie);
  t.after(() => { o.close(); k.close(); });
  await new Promise((r) => setTimeout(r, 50));
  rooms.emit('room', ROOM('~fed:filmadult'));
  rooms.emit('room', ROOM('~fed:filmaaaa1'));
  await until(() => o.got.length >= 2 && k.got.length >= 1);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(o.got.length, 2, 'the owner hears of both');
  assert.equal(k.got.length, 1);
  assert.equal(k.got[0][0], 'room');
  assert.equal(k.got[0][1].host, '~pel');
  assert.equal(JSON.stringify(k.got).includes('filmadult'), false);
});

test('closed event streams give back their slot and their listeners', async (t) => {
  const { call, fake, mirror, scanner, rooms, base } = await app(t);
  const cookie = (await call('/api/login', { method: 'POST', body: { code: fake.code, name: 'o' } })).cookie;
  const count = () => [mirror, scanner, rooms].map((s) => s.eventNames().reduce((n, e) => n + s.listenerCount(e), 0));
  const start = count();
  for (let i = 0; i < 70; i++) { // more than the 64 that may be open at once
    const ac = new AbortController();
    const res = await fetch(`${base}/api/events`, { headers: { cookie }, signal: ac.signal });
    assert.equal(res.status, 200, `stream ${i}`);
    assert.notDeepEqual(count(), start);
    ac.abort();
    await res.body.cancel().catch(() => {});
    await until(() => count().every((n, j) => n === start[j]));
  }
});

test('events: a photo library is told only to a profile that may see it, and the scan to owners', async (t) => {
  const { call, fake, auth, ship, mirror, photos, base } = await app(t);
  await ship.poke({ profile: { pid: 'kid', profile: profile('Kid') } });
  await until(() => mirror.profiles().kid);
  const owner = (await call('/api/login', { method: 'POST', body: { code: fake.code, name: 'o' } })).cookie;
  const { code, poll } = (await call('/api/pair', { method: 'POST', body: { name: 'k' } })).json;
  auth.approve(code, { profiles: ['kid'] });
  const kidCookie = (await call(`/api/pair/${poll}`)).cookie;
  await call('/api/profile', { method: 'POST', cookie: kidCookie, body: { id: 'kid' } });
  const o = await listen(base, owner);
  const k = await listen(base, kidCookie);
  t.after(() => { o.close(); k.close(); });
  await new Promise((r) => setTimeout(r, 50));
  photos.emit('changed', { lib: 'aaa' });
  photos.emit('changed', { lib: 'bbb' });
  photos.emit('scan', { running: true });
  photos.emit('changed', { lib: 'aaa', best: false }); // nothing that a profile with the good ones only can see
  await until(() => o.got.length >= 4);
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(o.got.map(([e, d]) => [e, d.lib ?? d.running]).sort(), [['library', 'aaa'], ['library', 'aaa'], ['library', 'bbb'], ['photos', true]]);
  assert.deepEqual(k.got.map(([e, d]) => [e, d.lib]), [['library', 'aaa']], 'not the library it may not see, and not the scan');
});
