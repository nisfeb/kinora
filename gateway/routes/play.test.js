import { test, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { statSync, existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import play, { tune } from './play.js';
import { local, wants } from '../media/open.js';
import { probe } from '../media/probe.js';
import { keyframes } from '../media/keyframes.js';
import { clip, tmp } from '../media/kit.js';
import { item, makeCtx } from '../routes-testkit.js';

const IID = 'abcdefgh1234';
const REF = `~fed:${IID}`;
const DEV = { device: { id: 'd1', name: 'tv' }, pid: 'p1', owner: false };
const dir = tmp('kroute-');
const mkv = clip(dir, 'film.mkv', { v: 14, a: 14 });
const mp4 = clip(dir, 'film.mp4', { v: 10, a: 10 });
const ctxs = [];

async function build(path, over = {}) {
  const info = await probe(path);
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE files (id INTEGER PRIMARY KEY, lid TEXT, path TEXT UNIQUE, size INTEGER, mtime INTEGER, info TEXT, keyframes TEXT, subs TEXT, error TEXT);
    CREATE TABLE file_items (file INTEGER, iid TEXT);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);`);
  db.prepare('INSERT INTO files VALUES (1, ?, ?, ?, ?, ?, ?, ?, NULL)').run('l', path, statSync(path).size, Math.floor(statSync(path).mtimeMs), JSON.stringify(info), JSON.stringify(await keyframes(path, info)), '[]');
  db.prepare('INSERT INTO file_items VALUES (1, ?)').run(IID);
  const pokes = [];
  const state = { may: { ok: true, height: null }, unavailable: false, sent: [] };
  const ctx = {
    config: { data: tmp('kdata-') }, db, pokes, state, log() {},
    ship: { name: '~fed', up: true, poke: async (a) => { pokes.push(a); } },
    mirror: {
      may: async () => { if (state.unavailable) throw Object.assign(new Error('x'), { name: 'Unavailable' }); return state.may; },
      watch: async () => new Map(), visible: async () => new Set(), lists: async () => ({ later: [] }), profiles: async () => ({ p1: { owner: false }, boss: { owner: true } }),
    },
    sendFile: async (req, res, file, type) => { state.sent.push([file, type]); res.end(); },
    ...over,
  };
  const routes = play(ctx);
  ctxs.push(ctx);
  const r = (m, p) => routes.find(([x, y]) => x === m && y === p)[3];
  return { ctx, r, state, pokes };
}

const res = () => Object.assign(new EventEmitter(), { setHeader() {}, writeHead() {}, end() { this.ended = true; }, off() {}, getHeader() {}, destroy() { this.destroyed = true; this.emit('close'); } });
const caps = { h264: 5.1, aac: true, opus: true, ac3: false, maxHeight: 2160 };
const begin = (t, who = DEV, body = {}) => t.r('POST', '/api/play')({ who, body: { ref: REF, caps, ...body } });
const bad = async (p, status, error) => assert.rejects(p, (e) => e.status === status && (error === undefined || e.error === error));

afterEach(() => { for (const c of ctxs.splice(0)) c.plays.close(); mock.restoreAll(); });

test('the next of an episode is in its show, and the last one does not run on into the specials', async () => {
  const ep = (id, season, index) => item(id, { kind: 'episode', parent: season, index });
  const items = [item('show0001', { kind: 'show' }), item('seas0000', { kind: 'season', parent: 'show0001', index: 0 }), item('seas0001', { kind: 'season', parent: 'show0001', index: 1 }),
    ep('spec0001', 'seas0000', 1), ep('epis0001', 'seas0001', 1), ep(IID, 'seas0001', 2)];
  const { mirror } = makeCtx({ items, visible: { p1: new Set(items.map((i) => `~fed:${i.id}`)) } });
  const t = await build(mkv, { mirror: Object.assign(mirror, { may: async () => ({ ok: true, height: null }) }) });
  const out = await begin(t);
  assert.deepEqual([out.prev?.ref, out.next], ['~fed:epis0001', null]);
});

test('start: an mkv is remuxed into segments, and the pieces come from the cache', async () => {
  const t = await build(mkv);
  const out = await begin(t);
  assert.match(out.id, /^[0-9a-f]{32}$/);
  assert.equal(out.mode, 'remux');
  assert.equal(out.url, `/api/play/${out.id}/index.m3u8`);
  assert.equal(out.play.segs.length, 3);
  assert.equal(out.play.versions.length, 1);
  assert.equal(out.at, 0);
  assert.equal(out.next, null);
  const m = res();
  let sent;
  m.writeHead = (s, h) => { sent = h; };
  let body;
  m.end = (b) => { body = b; };
  await t.r('GET', '/api/play/:id/index.m3u8')({ res: m, params: { id: out.id }, who: DEV });
  assert.match(body, /ENDLIST/);
  assert.equal(sent['content-type'], 'application/vnd.apple.mpegurl');
  await t.r('GET', '/api/play/:id/init.mp4')({ req: {}, res: res(), params: { id: out.id }, who: DEV });
  await t.r('GET', '/api/play/:id/:n.m4s')({ req: {}, res: res(), params: { id: out.id, n: '1' }, who: DEV });
  assert.deepEqual(t.state.sent.map((x) => x[0].split('/').pop()), ['init.mp4', '1.m4s']);
  assert.ok(t.state.sent.every(([f]) => existsSync(f)));
  assert.equal((await t.ctx.plays.list())[0].id, out.id);
});

test('starts at the same moment do not pass the limit of open streams', async () => {
  const t = await build(mp4);
  const who = (n) => ({ ...DEV, device: { id: `d${n}`, name: 'tv' } });
  for (let i = 0; i < 99; i++) await begin(t, who(Math.floor(i / 3)));
  assert.equal((await t.ctx.plays.list()).length, 99);
  const out = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => begin(t, who(100 + i))));
  assert.equal(out.filter((x) => x.status === 'fulfilled').length, 1);
  assert.ok(out.every((x) => x.status === 'fulfilled' || x.reason.error === 'busy'));
  assert.equal((await t.ctx.plays.list()).length, 100);
});

test('start: a plain mp4 on this ship is served as the file', async () => {
  const t = await build(mp4);
  const out = await begin(t);
  assert.equal(out.mode, 'direct');
  await t.r('GET', '/api/play/:id/file')({ req: {}, res: res(), params: { id: out.id }, who: DEV });
  assert.deepEqual(t.state.sent[0], [mp4, 'video/mp4']);
  await bad(t.r('GET', '/api/play/:id/index.m3u8')({ res: res(), params: { id: out.id }, who: DEV }), 404);
});

test('a session belongs to the device and the profile that made it', async () => {
  const t = await build(mkv);
  const { id } = await begin(t);
  const get = (who) => t.r('POST', '/api/play/:id/progress')({ who, params: { id }, body: { pos: 5, state: 'paused' } });
  await bad(get({ ...DEV, device: { id: 'd2' } }), 404, 'missing');
  await bad(get({ ...DEV, pid: 'p2' }), 404, 'missing');
  await get(DEV);
  await t.r('DELETE', '/api/play/:id')({ who: { ...DEV, device: { id: 'd2' } }, params: { id } });
  await get(DEV);
  await t.r('POST', '/api/play/:id/stop')({ who: DEV, params: { id } });
  await bad(get(DEV), 404);
});

test('a full friend: the new stream takes over the slot this device already holds', async () => {
  const t = await build(mkv);
  const log = [];
  let open = 0, n = 0;
  const { play } = await t.ctx.local.open(IID, { caps });
  t.ctx.remote = { open: async () => {
    if (open >= 1) { log.push('refused'); throw Object.assign(new Error('x'), { status: 403, error: 'streams' }); }
    open++;
    const id = ++n;
    log.push(`open ${id}`);
    return { handle: { gone: null }, mode: 'remux', path: null, play, audio: null, sub: null,
      release: async () => { await new Promise((ok) => setTimeout(ok, 20)); open--; log.push(`closed ${id}`); } };
  } };
  const far = { ref: '~pel:zzzzzzzz1234' };
  const tell = (id, who = DEV) => t.r('POST', '/api/play/:id/progress')({ who, params: { id }, body: { pos: 5, state: 'paused' } });
  const a = await begin(t, DEV, far);
  const b = await begin(t, DEV, far);
  assert.deepEqual(log, ['open 1', 'refused', 'closed 1', 'open 2'], 'it waits until the friend has freed the slot');
  await bad(tell(a.id), 403, 'streams');
  await tell(b.id);
  // another device, and a stream of another ship, are left alone
  await bad(begin(t, { ...DEV, device: { id: 'd2' } }, far), 403, 'streams');
  await tell(b.id);
  await t.r('DELETE', '/api/play/:id')({ who: DEV, params: { id: b.id } });
  assert.equal(log.at(-1), 'closed 2', 'a stop is answered when the friend has freed the slot, or the next track would be refused');
  const mine = await begin(t);
  open = 1;
  await bad(begin(t, DEV, far), 403, 'streams');
  await tell(mine.id);
});

test('a full friend: a reload while the first start is still opening gets the slot', async () => {
  const t = await build(mkv);
  let open = 0;
  const { play } = await t.ctx.local.open(IID, { caps });
  t.ctx.remote = { open: async () => {
    if (open >= 1) throw Object.assign(new Error('x'), { status: 403, error: 'streams' });
    open++;
    await new Promise((ok) => setTimeout(ok, 50));
    return { handle: { gone: null }, mode: 'remux', path: null, play, audio: null, sub: null, release: async () => { open--; } };
  } };
  const far = { ref: '~pel:zzzzzzzz1234' };
  const [a, b] = await Promise.all([begin(t, DEV, far), begin(t, DEV, far)]);
  const tell = (id) => t.r('POST', '/api/play/:id/progress')({ who: DEV, params: { id }, body: { pos: 5, state: 'paused' } });
  await bad(tell(a.id), 403, 'streams');
  await tell(b.id);
  assert.equal(open, 1);
});

test('a full friend: a save gives its place to who wants to watch', async () => {
  const t = await build(mkv);
  let open = 1;
  const { play } = await t.ctx.local.open(IID, { caps }), asked = [];
  t.ctx.remote = { open: async () => {
    if (open >= 1) throw Object.assign(new Error('x'), { status: 403, error: 'streams' });
    open++;
    return { handle: { gone: null }, mode: 'remux', path: null, play, audio: null, sub: null, release: async () => { open--; } };
  } };
  t.ctx.saves = { yield: async (ship) => { asked.push(ship); open--; return true; } };
  assert.ok((await begin(t, DEV, { ref: '~pel:zzzzzzzz1234' })).id);
  t.ctx.saves = { yield: async () => false };
  await bad(begin(t, { ...DEV, device: { id: 'd2' } }, { ref: '~pel:zzzzzzzz1234' }), 403, 'streams');
  assert.deepEqual(asked, ['~pel']);
});

test('refusals: the owner learns why, others see missing', async () => {
  const t = await build(mkv);
  t.state.may = { ok: false, reason: 'rating' };
  await bad(begin(t), 404, 'missing');
  await bad(begin(t, { ...DEV, owner: true }), 403, 'rating');
  t.state.may = { ok: false, reason: 'streams' };
  await bad(begin(t), 403, 'streams');
  t.state.may = { ok: false, reason: 'busy' };
  await bad(begin(t), 503, 'busy');
  t.state.may = { ok: false, reason: 'missing' };
  await bad(begin(t, { ...DEV, owner: true }), 404, 'missing');
});

test('the agent cannot be reached, the ref is from another ship, or the body is hostile', async () => {
  const t = await build(mkv);
  t.state.unavailable = true;
  await bad(begin(t), 503, 'unavailable');
  t.state.unavailable = false;
  t.ctx.ship.up = false;
  await bad(begin(t), 503);
  t.ctx.ship.up = true;
  t.ctx.remote = { open: async () => { throw Object.assign(new Error('x'), { status: 503, error: 'offline' }); } };
  await bad(begin(t, DEV, { ref: '~bus:abcdefgh1234' }), 503, 'offline');
  for (const ref of ['../etc/passwd', `${REF}/../x`, 5, null, '~fed:ABCDEFGH1234', `~fed:${IID};`]) await bad(begin(t, DEV, { ref }), 404, 'missing');
  await bad(begin(t, DEV, { height: '720' }), 400);
  await bad(begin(t, DEV, { audio: -1 }), 400);
  await bad(t.r('POST', '/api/play')({ who: DEV, body: [] }), 400);
  await bad(begin(t, DEV, { ref: `~fed:zzzzzzzz9999` }), 404);
});

test('a changed file is refused', async () => {
  const t = await build(mkv);
  t.ctx.db.prepare('UPDATE files SET size = size + 1').run();
  await bad(begin(t), 409, 'changed');
});

test('ids and segment numbers are checked, never joined into a path', async () => {
  const t = await build(mkv);
  const { id } = await begin(t);
  const seg = (params) => t.r('GET', '/api/play/:id/:n.m4s')({ req: {}, res: res(), params, who: DEV });
  for (const n of ['../1', '1/../2', '-1', '1e3', '9999999', '', '01x']) await bad(seg({ id, n }), 404);
  await bad(seg({ id: '../../etc', n: '0' }), 404);
  await bad(seg({ id: id.toUpperCase(), n: '0' }), 404);
  await bad(seg({ id, n: '7' }), 404);
  await bad(t.r('GET', '/api/play/:id/sub/:n.vtt')({ req: {}, res: res(), params: { id, n: '0' }, who: DEV }), 404);
  assert.equal(t.state.sent.length, 0);
});

test('the policy is asked again every 30 seconds', async () => {
  const t = await build(mkv);
  let now = Date.now();
  mock.method(Date, 'now', () => now);
  const { id } = await begin(t);
  let asked = 0;
  t.ctx.mirror.may = async () => { asked++; return t.state.may; };
  const prog = (pos) => t.r('POST', '/api/play/:id/progress')({ who: DEV, params: { id }, body: { pos, state: 'playing' } });
  await prog(1000);
  now += 10000;
  await prog(2000);
  assert.equal(asked, 0);
  now += 21000;
  await prog(3000);
  assert.equal(asked, 1);
  t.state.may = { ok: false, reason: 'revoked' };
  now += 31000;
  await bad(prog(4000), 403, 'revoked');
  await bad(prog(5000), 404);
});

test('progress is poked at most every 30 s, and at once on pause and end', async () => {
  const t = await build(mkv);
  let now = Date.now();
  mock.method(Date, 'now', () => now);
  const { id } = await begin(t);
  const prog = (pos, state) => t.r('POST', '/api/play/:id/progress')({ who: DEV, params: { id }, body: { pos, state } });
  await prog(1000, 'playing');
  now += 5000;
  await prog(2000, 'playing');
  assert.equal(t.pokes.length, 0);
  now += 26000;
  await prog(3000, 'playing');
  assert.deepEqual(t.pokes.at(-1), { progress: { pid: 'p1', ref: REF, pos: 3000, duration: 13999 } });
  now += 1000;
  await prog(4000, 'paused');
  assert.equal(t.pokes.length, 2);
  await prog(5000, 'playing');
  assert.equal(t.pokes.length, 2);
  await prog(6000, 'ended');
  assert.equal(t.pokes.at(-1).progress.pos, 13999);
  await bad(prog(-1, 'playing'), 400);
  await bad(prog(1.5, 'playing'), 400);
  await bad(prog(1, 'seeking'), 400);
  // a page that reports in a loop does not reach the ship each time
  const n = t.pokes.length;
  for (let i = 0; i < 20; i++) await prog(7000 + i, i % 2 ? 'ended' : 'paused');
  assert.equal(t.pokes.length, n);
  now += 1000;
  t.ctx.ship.poke = async () => { throw new Error('nack'); };
  await bad(prog(1, 'paused'), 503);
});

test('a report that comes while the ship takes another is still saved at the end', async () => {
  const t = await build(mkv);
  const { id } = await begin(t);
  const prog = (pos, state) => t.r('POST', '/api/play/:id/progress')({ who: DEV, params: { id }, body: { pos, state } });
  const gate = Promise.withResolvers();
  t.ctx.ship.poke = async (a) => { t.pokes.push(a); await gate.promise; };
  const first = prog(3000, 'paused');
  while (!t.pokes.length) await new Promise((r) => setImmediate(r));
  await prog(6000, 'playing');
  gate.resolve();
  await first;
  await t.r('DELETE', '/api/play/:id')({ who: DEV, params: { id } });
  assert.equal(t.pokes.at(-1).progress.pos, 6000);
});

test('stop pokes the last position, and the owner can stop a stream', async () => {
  const t = await build(mkv);
  const a = await begin(t), b = await begin(t);
  assert.equal(t.ctx.plays.list().length, 2);
  await t.r('POST', '/api/play/:id/progress')({ who: DEV, params: { id: a.id }, body: { pos: 3000, state: 'playing' } });
  await t.r('DELETE', '/api/play/:id')({ who: DEV, params: { id: a.id } });
  assert.equal(t.pokes.at(-1).progress.pos, 3000);
  assert.ok(t.ctx.plays.stop(b.id));
  await bad(t.r('POST', '/api/play/:id/progress')({ who: DEV, params: { id: b.id }, body: { pos: 1, state: 'playing' } }), 403, 'stopped');
  assert.equal(t.ctx.plays.stop('nope'), false);
});

test('resume at the saved place, and at what the client asks for', async () => {
  const t = await build(mkv);
  t.ctx.mirror.watch = async () => new Map([[REF, { ref: REF, pos: 4000, duration: 14000, done: false }]]);
  assert.equal((await begin(t)).at, 4000);
  assert.equal((await begin(t, DEV, { at: 9000 })).at, 9000);
  assert.equal((await begin(t, DEV, { at: 13900 })).at, 0);
});

test('a fourth stream ends the oldest of that device only, before the new one opens', async () => {
  const t = await build(mkv);
  const other = await begin(t, { ...DEV, device: { id: 'd2' } });
  const mine = [];
  for (let i = 0; i < 3; i++) mine.push((await begin(t)).id);
  const { open } = t.ctx.local;
  let during;
  t.ctx.local.open = (...a) => { during = t.ctx.plays.list().length; return open(...a); };
  mine.push((await begin(t)).id);
  assert.equal(during, 3);
  assert.deepEqual(t.ctx.plays.list().map((s) => s.id), [other.id, ...mine.slice(1)]);
  await Promise.all(Array.from({ length: 5 }, () => begin(t)));
  assert.equal(t.ctx.plays.list().length, 4);
});

test('a silent session ends, one that reports while paused stays and pokes once', async (c) => {
  const was = { ...tune };
  Object.assign(tune, { idleMs: 300, sweepMs: 20 });
  c.after(() => Object.assign(tune, was));
  const t = await build(mkv);
  const [a, b] = [await begin(t), await begin(t)];
  for (let i = 0; i < 10; i++) {
    await t.r('POST', '/api/play/:id/progress')({ who: DEV, params: { id: b.id }, body: { pos: 3000, state: 'paused' } });
    await new Promise((ok) => setTimeout(ok, 50));
  }
  assert.deepEqual(t.ctx.plays.list().map((s) => s.id), [b.id]);
  assert.equal(t.pokes.length, 1);
  assert.ok(a.id);
});

test('a file with keyframes far apart is transcoded, not held in memory', async () => {
  const t = await build(mkv);
  t.ctx.db.prepare('UPDATE files SET info = json_set(info, \'$.video.duration\', 90000), keyframes = ?').run('[0,30000,60000]');
  assert.equal((await begin(t)).mode, 'transcode');
  const small = await local(t.ctx).open(IID, wants({ caps: { ...caps, maxHeight: 90 } }));
  assert.equal(small.play.video.height, 90, 'made at the size of the screen'); // it copies when it can, so the size was not set
  small.release();
  t.ctx.db.prepare('UPDATE files SET keyframes = ?').run('[0,18000,36000,54000,72000]');
  assert.equal((await begin(t)).mode, 'remux');
  t.ctx.db.prepare('UPDATE files SET mtime = mtime + 1').run();
  await bad(begin(t), 409, 'changed'); // the same size, another file
});

// a direct file can be one response for a whole film, so it is cut when the session ends
const open = async (t, v = res()) => {
  const out = await begin(t, DEV, { caps: { ...caps, h264: 6.2 } });
  await t.r('GET', '/api/play/:id/file')({ req: {}, res: v, params: { id: out.id }, who: DEV });
  return out;
};

test('an open file response is cut when the session is stopped, released or closed by the owner', async () => {
  const t = await build(mp4);
  const a = res();
  const out = await open(t, a);
  assert.equal(out.mode, 'direct');
  assert.ok(!a.destroyed);
  t.ctx.plays.stop(out.id);
  assert.ok(a.destroyed, 'the owner stop cuts it');
  const b = res();
  const o2 = await open(t, b);
  await t.r('DELETE', '/api/play/:id')({ who: DEV, params: { id: o2.id } });
  assert.ok(b.destroyed, 'ending the session cuts it');
});

test('the sweep asks again for a response that is open, and lets it go when refused', async () => {
  const old = { ...tune };
  Object.assign(tune, { sweepMs: 20, mayMs: 0 });
  try {
    const t = await build(mp4, { auth: { devices: async () => [{ id: 'd1' }] } });
    const a = res();
    await open(t, a);
    await new Promise((r) => setTimeout(r, 80));
    assert.ok(!a.destroyed, 'a yes leaves it be');
    t.state.may = { ok: false, reason: 'revoked' };
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(a.destroyed, 'a refusal cuts it');
    assert.equal(t.ctx.plays.list().length, 0);
  } finally { Object.assign(tune, old); }
});

test('a height limit that goes down during a film ends a stream that is over it', async () => {
  const old = tune.mayMs;
  tune.mayMs = 0;
  try {
    const t = await build(mkv);
    const { id, play: p } = await begin(t);
    const part = () => t.r('GET', '/api/play/:id/init.mp4')({ req: {}, res: res(), params: { id }, who: DEV });
    t.state.may = { ok: true, height: p.video.height };
    await part();
    t.state.may = { ok: true, height: p.video.height - 20 };
    await bad(part(), 404, 'missing'); // the player opens it again
    assert.ok((await begin(t)).play.video.height <= p.video.height - 20);
  } finally { tune.mayMs = old; }
});

test('the sweep lets go of a response whose device is gone', async () => {
  const old = { ...tune };
  Object.assign(tune, { sweepMs: 20 });
  try {
    const devices = [{ id: 'd1' }];
    const t = await build(mp4, { auth: { devices: async () => devices } });
    const a = res();
    await open(t, a);
    await new Promise((r) => setTimeout(r, 80));
    assert.ok(!a.destroyed, 'a device that is there is left alone');
    devices.length = 0;
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(a.destroyed);
    assert.equal(t.ctx.plays.list().length, 0);
  } finally { Object.assign(tune, old); }
});

test('a device that is removed gives its places back at once', async () => {
  const t = await build(mkv);
  await begin(t);
  await begin(t, { ...DEV, device: { id: 'd2', name: 'phone' } });
  t.ctx.plays.drop('d1');
  assert.equal(t.ctx.plays.list().length, 1);
});

test('a device that is removed while its stream opens gets none', async () => {
  const t = await build(mkv);
  const open = t.ctx.local.open;
  let go;
  t.ctx.local.open = async (...a) => { await new Promise((r) => (go = r)); return open(...a); };
  const p = begin(t);
  while (!go) await new Promise((r) => setTimeout(r, 5));
  t.ctx.plays.drop('d1');
  go();
  await assert.rejects(p, { status: 404 });
  assert.equal(t.ctx.plays.list().length, 0);
});

test('a device that is removed before its stream opens gets none', async () => {
  const t = await build(mkv);
  const watch = t.ctx.mirror.watch;
  let go;
  t.ctx.mirror.watch = async (...a) => { await new Promise((r) => (go = r)); return watch(...a); };
  const p = begin(t);
  while (!go) await new Promise((r) => setTimeout(r, 5));
  t.ctx.plays.drop('d1');
  go();
  await assert.rejects(p, { status: 404 });
  assert.equal(t.ctx.plays.list().length, 0);
});

test('a file with two episodes is seen as both, once', async () => {
  const t = await build(mkv);
  t.ctx.db.prepare("INSERT INTO file_items VALUES (1, 'secondepisode')").run();
  // another copy of the first episode alone says nothing about this one
  t.ctx.db.prepare("INSERT INTO files (id, path, error) VALUES (2, '/other.mkv', 'x')").run();
  t.ctx.db.prepare("INSERT INTO file_items VALUES (2, ?), (2, 'thirdepisode')").run(IID);
  const { id } = await begin(t);
  const prog = (pos, state) => t.r('POST', '/api/play/:id/progress')({ who: DEV, params: { id }, body: { pos, state } });
  await prog(5000, 'paused');
  assert.equal(t.pokes.length, 1);
  await prog(13999, 'ended');
  assert.deepEqual(t.pokes.slice(2), [{ watched: { pid: 'p1', refs: ['~fed:secondepisode'], done: true } }]);
});

test('a friend\'s film is asked for within the height limit of the profile', async () => {
  const t = await build(mkv);
  let got;
  t.ctx.remote = { open: async (a) => { got = a; throw Object.assign(new Error('x'), { status: 503, error: 'offline' }); } };
  t.state.may = { ok: true, height: 720 };
  await bad(begin(t, DEV, { ref: '~pel:zzzzzzzz1234' }), 503, 'offline');
  assert.equal(got.maxHeight, 720);
  assert.equal(got.ship, '~pel');
});

test('no stream is opened when the limit is reached, here or at a friend', async () => {
  const t = await build(mp4);
  let asked = 0;
  t.ctx.remote = { open: async () => { asked++; throw Object.assign(new Error('x'), { status: 503, error: 'offline' }); } };
  const who = (n) => ({ ...DEV, device: { id: `d${n}`, name: 'tv' } });
  for (let i = 0; i < 100; i++) await begin(t, who(Math.floor(i / 3)));
  assert.equal((await t.ctx.plays.list()).length, 100);
  await bad(begin(t, who(500), { ref: '~pel:zzzzzzzz1234' }), 503, 'busy');
  assert.equal(asked, 0, 'the friend is not asked for a stream that would be turned away');
  await bad(begin(t, who(500)), 503, 'busy');
});

test('a player that reports every 30 s has each report saved', async () => {
  const t = await build(mkv);
  let now = Date.now();
  mock.method(Date, 'now', () => now);
  const { id } = await begin(t);
  const prog = (pos) => t.r('POST', '/api/play/:id/progress')({ who: DEV, params: { id }, body: { pos, state: 'playing' } });
  now += 30000;
  await prog(1000);
  for (let i = 2; i < 6; i++) {
    now += 29990; // the ship took a moment to answer the last poke
    await prog(i * 1000);
  }
  assert.equal(t.pokes.length, 5);
  now += 10000;
  await prog(9000);
  assert.equal(t.pokes.length, 5, 'but not every few seconds');
});

test('two viewers share a play, and one that lets go twice does not end it for the other', async () => {
  const t = await build(mkv);
  const { open } = local(t.ctx);
  const w = wants({ caps });
  const a = await open(IID, w), b = await open(IID, w, { maxHeight: 100, remote: true });
  assert.deepEqual(b.play.heights.filter((h) => h > 100), [], 'no choice above the limit');
  const c = await open(IID, w);
  assert.equal(a.handle, c.handle);
  a.release(); a.release();
  assert.equal(c.handle.viewers, 1);
  assert.ok(await c.handle.seg(0), 'still plays');
  c.release(); b.release();
});
