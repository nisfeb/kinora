import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { serve } from '../http.js';
import rooms, { tune } from './rooms.js';
import session from './session.js';
import { devName, Rooms } from '../rooms.js';
import { until } from '../testing/fake-ship.js';
import { profile, rig } from '../testing/rig.js';
import { item } from '../routes-testkit.js';

const FILM = '~fed:filmaaaa1';
const ADULT = '~fed:filmadult';
const PEL = '~pel';
const FAR = 'farroom000000001'; // a room of ~pel
const nap = (ms) => new Promise((r) => setTimeout(r, ms));

async function app(t) {
  const r = await rig(t, (d) => {
    d.items.set('filmaaaa1', item('filmaaaa1', { title: 'Harbor Lights' }));
    d.items.set('filmadult', item('filmadult', { title: 'Secret Title', labels: ['adult'] }));
    d.profiles.kid = profile('Kid', { limits: { block: ['adult'] } });
    d.profiles.teen = profile('Teen');
  });
  r.ctx.scanner = new (await import('node:events')).EventEmitter();
  const server = serve(r.ctx, [...session(r.ctx), ...rooms(r.ctx)]);
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, { method = 'GET', cookie, body, raw, headers } = {}) => {
    const res = await fetch(base + path, {
      method, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
      headers: { 'x-kinora': '1', 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers },
    });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null, text };
  };
  const owner = (await fetch(`${base}/api/login`, {
    method: 'POST', headers: { 'x-kinora': '1', 'content-type': 'application/json' }, body: JSON.stringify({ code: r.fake.code, name: 'o' }),
  })).headers.getSetCookie()[0].split(';')[0];
  // a managed device that has the profiles `pids`, and uses the first
  const managed = async (pids = ['kid']) => {
    const { code, poll } = (await (await fetch(`${base}/api/pair`, { method: 'POST', headers: { 'x-kinora': '1' }, body: JSON.stringify({ name: 'k' }) })).json());
    r.auth.approve(code, { profiles: pids });
    const cookie = (await fetch(`${base}/api/pair/${poll}`)).headers.getSetCookie()[0].split(';')[0];
    await call('/api/profile', { method: 'POST', cookie, body: { id: pids[0] } });
    return cookie;
  };
  const room = (cookie, body = { ref: FILM }) => call('/api/rooms', { method: 'POST', cookie, body });
  const beat = (cookie, host, id, body = {}) => call(`/api/rooms/${host}/${id}/beat`, { method: 'POST', cookie, body });
  const beats = () => r.fake.pokes.filter((p) => p.beat);
  const did = (cookie) => r.auth.who({ headers: { cookie } }).device.id;
  tune.plainMs = 8000;
  tune.factMs = 1000;
  return { ...r, base, call, owner, managed, room, beat, beats, did };
}

// Reads a server-sent event stream into a list of [event, data].
async function listen(t, base, cookie) {
  const res = await fetch(`${base}/api/events`, { headers: { cookie } });
  const got = [];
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
  t.after(() => res.body.cancel().catch(() => {}));
  await nap(50);
  return got;
}

test('a device name is a stable hash that the client never sees', async (t) => {
  assert.equal(devName('dabc', 'room1'), devName('dabc', 'room1'));
  assert.match(devName('dabc', 'room1'), /^[0-9a-f]{32}$/);
  assert.notEqual(devName('dabc', 'room1'), devName('dabc', 'room2'));
  assert.notEqual(devName('dabd', 'room1'), devName('dabc', 'room1'));
  const { owner, room, beat, call, fake, did } = await app(t);
  const made = await room(owner);
  assert.equal(made.status, 200);
  assert.match(made.json.id, /^[a-z0-9]{16}$/);
  assert.equal(made.json.host, '~fed');
  const dev = devName(did(owner), made.json.id);
  assert.deepEqual(fake.pokes.at(-1), { room: { id: made.json.id, pid: 'owner', dev, ref: FILM, ships: [], open: true } });
  const all = [made.text, (await call('/api/rooms', { cookie: owner })).text, (await beat(owner, '~fed', made.json.id, { act: 'play' })).text];
  for (const s of all) assert.ok(!s.includes(dev) && !s.includes('"dev"'), s);
});

test('start, list, and a card from the member\'s own catalog', async (t) => {
  const { owner, managed, room, call, fake } = await app(t);
  const kid = await managed();
  const made = (await room(owner, { ref: FILM, ships: [PEL, PEL], open: false })).json;
  assert.deepEqual(fake.pokes.at(-1).room.ships, [PEL]);
  assert.equal(fake.pokes.at(-1).room.open, false);
  await until(async () => (await call('/api/rooms', { cookie: kid })).json.length);
  const mine = (await call('/api/rooms', { cookie: owner })).json;
  const theirs = (await call('/api/rooms', { cookie: kid })).json;
  assert.deepEqual(mine.map((r) => [r.id, r.host, r.ref, r.card.title, r.mine, r.open, r.seats]), [[made.id, '~fed', FILM, 'Harbor Lights', true, false, []]]);
  assert.deepEqual(theirs.map((r) => [r.id, r.mine, r.card.title]), [[made.id, false, 'Harbor Lights']]);
  assert.equal((await call('/api/rooms')).status, 401);
});

test('a managed profile cannot invite ships, and the agent says no', async (t) => {
  const { managed, room, fake } = await app(t);
  const kid = await managed();
  assert.equal((await room(kid, { ref: FILM, ships: [PEL] })).status, 403);
  assert.equal((await room(kid, { ref: FILM })).status, 200);
  fake.nack = 'no';
  assert.equal((await room(kid, { ref: FILM })).status, 403);
});

test('a film the profile may not see is 404 and never a title', async (t) => {
  const { owner, managed, room, beat, call, fake } = await app(t);
  const kid = await managed();
  const before = fake.pokes.length;
  const no = await room(kid, { ref: ADULT });
  assert.equal(no.status, 404);
  assert.equal(no.json.error, 'missing');
  assert.ok(!no.text.includes('Secret'));
  assert.equal(fake.pokes.length, before, 'nothing went to the agent');
  const made = (await room(owner, { ref: ADULT })).json;
  // the room is not in the kid's list, its beats and its end are 404
  assert.deepEqual((await call('/api/rooms', { cookie: kid })).json, []);
  const b = await beat(kid, '~fed', made.id);
  assert.equal(b.status, 404);
  assert.equal(b.json.error, 'missing');
  assert.equal((await call(`/api/rooms/${PEL}/${made.id}`, { method: 'DELETE', cookie: kid })).status, 404);
  assert.equal((await beat(owner, '~fed', made.id)).status, 200);
  // an invitation whose film is not shared with us: the owner gets nulls, a managed profile gets nothing
  fake.data.rooms[`${PEL}/${FAR}`] = { host: PEL, id: FAR, ref: '~pel:nothere123', by: null, open: true, play: false, pos: 0, seats: [], hold: [] };
  const list = (await call('/api/rooms', { cookie: owner })).json.find((r) => r.host === PEL);
  assert.deepEqual([list.ref, list.card], [null, null]);
  assert.deepEqual((await call('/api/rooms', { cookie: kid })).json.map((r) => r.id), []);
  assert.equal((await beat(owner, PEL, FAR)).status, 404);
});

test('a device that joins gets the place of now, not the one of the invitation', async (t) => {
  const { owner, beat, fake, ctx } = await app(t);
  const row = { host: PEL, id: FAR, ref: FILM, by: null, open: true, play: false, pos: 0, seats: [], hold: [] };
  fake.fact({ room: row });
  await until(() => ctx.rooms.get(PEL, FAR));
  setTimeout(() => fake.fact({ room: { ...row, play: true, pos: 2400000, seats: [{ ship: PEL, n: 1 }] } }), 150); // ~pel answers a moment later
  const r = await beat(owner, PEL, FAR, { wait: true });
  assert.deepEqual([r.json.play, r.json.pos], [true, 2400000]);
});

test('beats: the place has an honest age, and the agent is told when it matters', async (t) => {
  const { owner, room, beat, beats, fake, did, ctx } = await app(t);
  tune.plainMs = 300;
  const id = (await room(owner)).json.id;
  const a = await beat(owner, '~fed', id);
  assert.equal(a.status, 200);
  assert.deepEqual(Object.keys(a.json).sort(), ['age', 'hold', 'may', 'open', 'play', 'pos', 'seats', 'seq']);
  assert.deepEqual([a.json.play, a.json.pos, a.json.open, a.json.may, a.json.seats, a.json.hold], [false, 0, true, true, [{ ship: '~fed', n: 1 }], []]);
  assert.equal(beats().length, 1);
  assert.deepEqual(beats()[0].beat, { host: '~fed', id, pid: 'owner', dev: devName(did(owner), id), act: null, wait: false });
  // plain beats are answered from the newest place, with the age growing
  await nap(120);
  const b = await beat(owner, '~fed', id);
  assert.equal(beats().length, 1);
  assert.ok(b.json.age >= 100 && b.json.age < 250, b.json.age);
  assert.equal(b.json.pos, a.json.pos);
  // about every tune.plainMs it goes to the agent anyway
  await nap(250);
  await beat(owner, '~fed', id);
  await until(() => beats().length === 2);
  // a change of wait and an act go at once
  const w = await beat(owner, '~fed', id, { wait: true });
  assert.equal(beats().length, 3);
  assert.deepEqual(w.json.hold, ['~fed']);
  const s = await beat(owner, '~fed', id, { act: { seek: 61000 } });
  assert.equal(beats().length, 4);
  assert.deepEqual(beats().at(-1).beat.act, { seek: 61000 });
  assert.equal(s.json.pos, 61000);
  assert.ok(s.json.age < 100);
  const p = await beat(owner, '~fed', id, { act: 'play', wait: true });
  assert.equal(p.json.play, true);
  // a fact from the agent is the newest place
  fake.fact({ room: { ...fake.data.rooms[`~fed/${id}`], devs: undefined, pos: 99000 } });
  await until(() => ctx.rooms.get('~fed', id).pos === 99000);
  assert.equal((await beat(owner, '~fed', id, { wait: true })).json.pos, 99000);
});

test('a beat to a room on a ship that is away answers from the newest place', async (t) => {
  const { owner, beat, beats, fake } = await app(t);
  tune.factMs = 200;
  fake.fact({ room: { host: PEL, id: FAR, ref: FILM, by: null, open: true, play: true, pos: 5000, seats: [{ ship: PEL, n: 1 }], hold: [PEL] } });
  await until(async () => (await beat(owner, PEL, FAR)).status === 200);
  const t0 = Date.now();
  const r = await beat(owner, PEL, FAR, { act: 'pause' }); // ~pel never answers
  assert.ok(Date.now() - t0 < 1500);
  assert.equal(r.status, 200);
  assert.deepEqual([r.json.play, r.json.pos, r.json.hold, r.json.may], [true, 5000, [PEL], true]);
  assert.ok(r.json.age >= 0);
  assert.deepEqual(beats().at(-1).beat, { host: PEL, id: FAR, pid: 'owner', dev: beats().at(-1).beat.dev, act: 'pause', wait: false });
});

test('steering: when only the starter may steer, others are refused by the agent', async (t) => {
  const { owner, managed, room, beat, fake } = await app(t);
  const kid = await managed();
  const id = (await room(owner, { ref: FILM, open: false })).json.id;
  await until(async () => (await beat(kid, '~fed', id)).status === 200);
  const k = await beat(kid, '~fed', id);
  assert.deepEqual([k.json.open, k.json.may], [false, false]);
  const no = await beat(kid, '~fed', id, { act: 'pause' });
  assert.equal(no.status, 403);
  assert.equal((await beat(kid, '~fed', id, { act: null, wait: true })).status, 200);
  const o = await beat(owner, '~fed', id, { act: 'play' });
  assert.deepEqual([o.status, o.json.may, o.json.play], [200, true, true]);
  assert.equal(fake.data.rooms[`~fed/${id}`].play, true);
});

test('a removed device is out, and a device that stops beating is not beaten for', async (t) => {
  const { owner, managed, room, beat, beats, call, auth, did } = await app(t);
  const kid = await managed();
  const id = (await room(owner)).json.id;
  await until(async () => (await beat(kid, '~fed', id)).status === 200);
  tune.plainMs = 50;
  const n = beats().length;
  auth.remove(did(kid));
  assert.equal((await beat(kid, '~fed', id)).status, 401);
  assert.equal((await call('/api/rooms', { cookie: kid })).status, 401);
  await nap(300);
  assert.equal(beats().length, n, 'no beat is made for a device that is gone');
});

test('a profile switch changes what a device may do in a room', async (t) => {
  const { owner, managed, room, beat, beats, call } = await app(t);
  const dev = await managed(['kid', 'teen']);
  const id = (await room(owner, { ref: ADULT })).json.id;
  assert.equal((await beat(dev, '~fed', id)).status, 404);
  assert.deepEqual((await call('/api/rooms', { cookie: dev })).json, []);
  assert.equal((await call('/api/profile', { method: 'POST', cookie: dev, body: { id: 'teen' } })).status, 200);
  assert.equal((await beat(dev, '~fed', id)).status, 200);
  assert.equal(beats().at(-1).beat.pid, 'teen');
  assert.equal((await call('/api/rooms', { cookie: dev })).json.length, 1);
  await call('/api/profile', { method: 'POST', cookie: dev, body: { id: 'kid' } });
  assert.equal((await beat(dev, '~fed', id)).status, 404);
});

test('after a reconnect the rooms are read again', async (t) => {
  const { owner, room, beat, mirror, fake, ctx } = await app(t);
  const a = (await room(owner)).json.id;
  const b = (await room(owner)).json.id;
  assert.equal((await beat(owner, '~fed', a)).status, 200);
  // a room ends while the gateway cannot hear
  await fake.acked();
  fake.dropStreams();
  fake.killChannels();
  delete fake.data.rooms[`~fed/${b}`];
  await until(() => ctx.rooms.get('~fed', b) === null); // the new subscription starts the copy over
  await until(() => mirror.up);
  assert.equal((await beat(owner, '~fed', a)).status, 200);
  assert.equal((await beat(owner, '~fed', b)).status, 404);
});

test('with the agent away nothing is promised', async (t) => {
  const { owner, room, beat, call, fake } = await app(t);
  const id = (await room(owner)).json.id;
  assert.equal((await beat(owner, '~fed', id)).status, 200);
  await fake.stop();
  await until(async () => (await beat(owner, '~fed', id)).status === 503);
  assert.equal((await call('/api/rooms', { cookie: owner })).status, 503);
  assert.equal((await room(owner)).status, 503);
  assert.equal((await call(`/api/rooms/~fed/${id}`, { method: 'DELETE', cookie: owner })).status, 503);
});

test('events: a room is told to the profiles that may see its film, and when it ends', async (t) => {
  const { owner, managed, room, beat, call, base, fake } = await app(t);
  const kid = await managed();
  const o = { got: await listen(t, base, owner) };
  const k = { got: await listen(t, base, kid) };
  const seen = (await room(owner)).json;
  const hidden = (await room(owner, { ref: ADULT })).json;
  await beat(owner, '~fed', seen.id, { act: 'play' });
  await until(() => k.got.filter(([e]) => e === 'room').length >= 2 && o.got.filter(([e]) => e === 'room').length >= 3);
  assert.deepEqual(o.got.filter(([e, d]) => e === 'room' && d.id === hidden.id).length, 1);
  assert.ok(k.got.every(([e, d]) => e !== 'room' || d.id === seen.id), 'the kid hears nothing of the room with the film it may not see');
  const last = k.got.filter(([e]) => e === 'room').at(-1)[1];
  assert.deepEqual(Object.keys(last).sort(), ['age', 'hold', 'host', 'id', 'may', 'open', 'play', 'pos', 'seats', 'seq']);
  assert.deepEqual([last.host, last.play, last.may], ['~fed', true, true]);
  const seqs = k.got.filter(([e]) => e === 'room').map(([, d]) => d.seq);
  assert.ok(seqs.every((n, i) => Number.isSafeInteger(n) && (!i || n > seqs[i - 1])), 'each is newer than the one before');
  assert.ok(!JSON.stringify(k.got).includes(FILM), 'no ref in events');
  // the end of a room is for everyone
  assert.equal((await call(`/api/rooms/~fed/${seen.id}`, { method: 'DELETE', cookie: owner })).status, 200);
  await until(() => k.got.some(([e, d]) => e === 'room-over' && d.id === seen.id));
  assert.deepEqual(k.got.find(([e]) => e === 'room-over')[1], { host: '~fed', id: seen.id });
  assert.equal((await beat(owner, '~fed', seen.id)).status, 404);
  // an invitation to a film that is not shared with us: the owner is told, so that the notice shows without a reload
  fake.fact({ room: { host: PEL, id: FAR, ref: '~pel:nothere123', by: null, open: true, play: false, pos: 0, seats: [], hold: [] } });
  await until(() => o.got.some(([e, d]) => e === 'room' && d.id === FAR));
  assert.ok(!JSON.stringify(o.got).includes('nothere123'), 'and not of which film');
  await nap(50);
  assert.ok(!JSON.stringify(k.got).includes(FAR), 'a managed profile hears nothing');
  const n = k.got.length;
  fake.fact({ 'room-over': { host: '~fed', id: hidden.id } });
  await until(() => o.got.some(([e, d]) => e === 'room-over' && d.id === hidden.id));
  assert.ok(k.got.length > n);
});

test('ending a room, and forgetting an invitation', async (t) => {
  const { owner, managed, room, call, fake } = await app(t);
  const kid = await managed(['kid']);
  const id = (await room(owner)).json.id;
  const del = (cookie, host, rid) => call(`/api/rooms/${host}/${rid}`, { method: 'DELETE', cookie });
  await until(async () => (await call('/api/rooms', { cookie: kid })).json.length);
  assert.equal((await del(kid, '~fed', id)).status, 403, 'the agent refuses one who did not start it');
  assert.equal((await del(owner, '~fed', id)).status, 200);
  assert.deepEqual(fake.pokes.at(-1)['room-end'].id, id);
  assert.deepEqual((await call('/api/rooms', { cookie: owner })).json, []);
  // an invitation from ~pel goes away with room-hide
  fake.fact({ room: { host: PEL, id: FAR, ref: FILM, by: null, open: true, play: false, pos: 0, seats: [], hold: [] } });
  fake.data.rooms[`${PEL}/${FAR}`] = { host: PEL, id: FAR, ref: FILM, by: null, open: true, play: false, pos: 0, seats: [], hold: [] };
  assert.equal((await del(kid, PEL, FAR)).status, 200);
  assert.deepEqual(fake.pokes.at(-1), { 'room-hide': { host: PEL, id: FAR } });
});

test('bad and hostile input', async (t) => {
  const { owner, room, beat, call, fake, base, ctx } = await app(t);
  const id = (await room(owner)).json.id;
  const sent = fake.pokes.length;
  for (const [host, rid] of [['~FED', id], ['fed', id], ['~fed', id.toUpperCase()], ['~fed', id + 'a'], ['~fed', 'short'], ['~fed', '..%2f..%2fx'], ['%2e%2e', id], ['~fed%00', id], ['~', id]]) {
    assert.equal((await beat(owner, host, rid)).status, 404, `${host} ${rid}`);
    assert.equal((await call(`/api/rooms/${host}/${rid}`, { method: 'DELETE', cookie: owner })).status, 404, `${host} ${rid}`);
  }
  for (const body of [[], 'x', 7, { act: 'bogus' }, { act: 5 }, { act: false }, { act: [] }, { act: {} }, { act: { seek: -1 } }, { act: { seek: 1.5 } }, { act: { seek: '1' } },
    { act: { seek: 1e9 } }, { act: { seek: 1, extra: 1 } }, { act: { jump: 1 } }, { wait: 'yes' }, { wait: 1 }]) {
    assert.equal((await beat(owner, '~fed', id, body)).status, 400, JSON.stringify(body));
  }
  for (const body of [[], { ref: 5 }, { ref: '~fed:../x' }, { ref: FILM + '/x' }]) {
    assert.ok([400, 404].includes((await room(owner, body)).status), JSON.stringify(body));
  }
  for (const body of [{ ref: FILM, ships: 'x' }, { ref: FILM, ships: ['pel'] }, { ref: FILM, ships: [5] }, { ref: FILM, ships: ['~pel/../x'] },
    { ref: FILM, ships: Array(17).fill(PEL) }, { ref: FILM, open: 'yes' }]) {
    assert.equal((await room(owner, body)).status, 400, JSON.stringify(body));
  }
  assert.equal(fake.pokes.length, sent, 'nothing bad reached the agent');
  assert.equal((await call(`/api/rooms/~fed/${id}/beat`, { method: 'POST', cookie: owner, raw: '{bad' })).status, 400);
  assert.equal((await call(`/api/rooms/~fed/${id}/beat`, { method: 'POST', cookie: owner, raw: ' '.repeat(2 << 20) })).status, 400);
  assert.equal((await fetch(`${base}/api/rooms/~fed/${id}/beat`, { method: 'POST', headers: { cookie: owner }, body: '{}' })).status, 403, 'no X-Kinora');
  // a ship that is not our friend, a bad room and a bad place are dropped
  const good = { host: PEL, id: FAR, ref: FILM, by: null, open: true, play: false, pos: 0, seats: [], hold: [] };
  for (const bad of [{ ...good, id: '../../x' }, { ...good, host: '~PEL' }, { ...good, ref: '~pel:../x' }, { ...good, pos: -1 }, { ...good, pos: 1.5 }, { ...good, pos: 1e12 },
    { ...good, play: 'yes' }, { ...good, seats: [{ ship: 'x', n: 1 }] }, { ...good, seats: [{ ship: PEL, n: 99 }] }, { ...good, hold: ['x'] }, { ...good, by: 'abc' }, 'room', null]) {
    fake.fact({ room: bad });
  }
  fake.fact({ 'room-over': { host: '~PEL', id: '../..' } });
  fake.fact({ room: good });
  await until(() => ctx.rooms.get(PEL, FAR));
  assert.equal(ctx.rooms.get(PEL, FAR).pos, 0);
  assert.equal(ctx.rooms.get(PEL, '../../x'), null);
  // rows of the scry are read in the same way
  fake.data.rooms[`${PEL}/${FAR}`] = good;
  fake.data.rooms['~pel/short'] = { ...good, id: 'short' };
  fake.data.rooms['~pel/farroom000000002'] = { ...good, id: 'farroom000000002', pos: -5 };
  const rows = (await call('/api/rooms', { cookie: owner })).json;
  assert.deepEqual(rows.map((r) => r.id).sort(), [FAR, id].sort());
});

test('rate limits', async (t) => {
  const { owner, managed, room, beat, call } = await app(t);
  const kid = await managed();
  for (let i = 0; i < 6; i++) assert.equal((await room(kid)).status, 200);
  assert.equal((await room(kid)).status, 429);
  assert.equal((await room(owner)).status, 200, 'another device has its own count');
  const id = (await room(owner)).json.id;
  let status = 200;
  for (let i = 0; i < 31 && status === 200; i++) status = (await beat(owner, '~fed', id)).status;
  assert.equal(status, 429);
  assert.equal((await call('/api/me', { cookie: owner })).status, 200);
});

test('a room that ends while the rooms are read stays ended', async () => {
  const ship = new EventEmitter();
  const row = { host: PEL, id: FAR, ref: FILM, by: null, open: true, play: false, pos: 0, seats: [], hold: [] };
  let release;
  ship.scry = () => new Promise((r) => { release = () => r([row]); });
  const rooms = new Rooms(ship);
  const read = rooms.list('kid');
  ship.emit('fact', { 'room-over': { host: PEL, id: FAR } });
  release();
  assert.deepEqual(await read, []);
  assert.equal(rooms.get(PEL, FAR), null);
  // an invitation to it again counts
  const again = rooms.list('kid');
  release();
  assert.equal((await again).length, 1);
  assert.equal(rooms.get(PEL, FAR).id, FAR);
});

// ---- the copy of the agent's rooms, without a server

const fact = (over = {}) => ({ room: { host: '~pel', id: FAR, ref: FILM, by: null, open: true, play: false, pos: 3, seats: [], hold: [], ...over } });
function copy(scry) {
  const ship = Object.assign(new EventEmitter(), { scry });
  return { ship, rooms: new Rooms(ship) };
}

test('a lost fact empties the copy, and the rooms are read again', async () => {
  const { ship, rooms } = copy(async () => []);
  ship.emit('fact', fact());
  assert.equal(rooms.get('~pel', FAR).pos, 3);
  ship.emit('missed');
  assert.equal(rooms.get('~pel', FAR), null);
  ship.emit('fact', fact());
  ship.emit('up', false);
  assert.ok(rooms.get('~pel', FAR), 'a subscription that lost nothing keeps it');
  ship.emit('up', true);
  assert.equal(rooms.get('~pel', FAR), null);
});

test('a first read that fails is tried again, and an unknown profile has no rooms', async () => {
  let n = 0;
  const { rooms } = copy(async (path) => {
    if (path === '/rooms/ghost') throw Object.assign(new Error('no'), { status: 404 });
    if (n++ === 0) throw new Error('the ship is busy');
    return [fact().room];
  });
  assert.deepEqual(await rooms.list('ghost'), []);
  await assert.rejects(rooms.ensure('kid'), /busy/);
  assert.equal((await rooms.ensure('kid')).length, 1);
  assert.equal(await rooms.ensure('kid') === await rooms.ensure('kid'), true, 'a read that worked is kept');
  assert.equal(n, 2);
});

test('a fact that comes while the rooms are read is newer than the read', async () => {
  const gate = Promise.withResolvers();
  const { ship, rooms } = copy(async () => { await gate.promise; return [fact().room, fact({ id: 'otherroom0000001' }).room]; });
  const read = rooms.list('kid');
  await nap(10);
  ship.emit('fact', fact({ pos: 77 }));
  ship.emit('fact', { 'room-over': { host: '~pel', id: 'otherroom0000001' } });
  gate.resolve();
  const out = await read;
  assert.deepEqual(out.map((r) => r.id), [FAR], 'a room that ended meanwhile is not listed');
  assert.equal(rooms.get('~pel', FAR).pos, 77);
  assert.equal(rooms.get('~pel', 'otherroom0000001'), null);
});

test('waiting for a room fact leaves no listener behind', async () => {
  const { ship, rooms } = copy(async () => []);
  assert.equal(await rooms.after('~pel', FAR, 20), null);
  assert.equal(rooms.listenerCount('room'), 0);
  const p = rooms.after('~pel', FAR, 5000);
  assert.equal(rooms.listenerCount('room'), 1);
  ship.emit('fact', fact({ id: 'other0000000000x' }));
  ship.emit('fact', fact());
  assert.equal((await p).id, FAR);
  assert.equal(rooms.listenerCount('room'), 0);
});
