// Downloads over real HTTP, with the real ffmpeg on generated clips. The remote
// ones go through testing/pair.js: two gateways, a fake ship and a fake wire.
import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync, spawnSync } from 'node:child_process';
import { rmSync, createWriteStream, readFileSync, statSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import play, { tune } from './play.js';
import { serve } from '../http.js';
import { probe } from '../media/probe.js';
import { keyframes } from '../media/keyframes.js';
import { tune as seg } from '../media/play.js';
import { clip, song, tmp } from '../media/kit.js';
import { pair } from '../testing/pair.js';
import { tune as rt } from '../remote.js';

const IID = 'abcdefgh1234';
const REF = `~fed:${IID}`;
const DEV = { device: { id: 'd1', name: 'tv' }, pid: 'p1', owner: false };
const dir = tmp('kdl-');
const mkv = clip(dir, 'film.mkv', { v: 14, a: 14 });
const mp4 = clip(dir, 'film.mp4', { v: 10, a: 10 });
const cleanup = [];
const trash = [dir];
after(() => { for (const d of trash) rmSync(d, { recursive: true, force: true }); });
const mine = (d) => (trash.push(d), d);
const was = { ...tune }, wasSeg = { ...seg }, wasRt = { ...rt };

afterEach(async () => {
  Object.assign(tune, was);
  Object.assign(seg, wasSeg);
  Object.assign(rt, wasRt);
  for (const f of cleanup.splice(0)) await f();
});

// ---- a gateway on a port

async function local(path, { id = IID, may } = {}) {
  const info = await probe(path);
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE files (id INTEGER PRIMARY KEY, lid TEXT, path TEXT UNIQUE, size INTEGER, mtime INTEGER, info TEXT, keyframes TEXT, subs TEXT, error TEXT);
    CREATE TABLE file_items (file INTEGER, iid TEXT);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);`);
  db.prepare('INSERT INTO files VALUES (1, ?, ?, ?, ?, ?, ?, ?, NULL)').run('l', path, statSync(path).size, Math.floor(statSync(path).mtimeMs), JSON.stringify(info), JSON.stringify(await keyframes(path, info)), '[]');
  db.prepare('INSERT INTO file_items VALUES (1, ?)').run(id);
  const state = { may: may ?? { ok: true, height: null }, asks: [] };
  const ctx = {
    config: { data: mine(tmp('kdata-')), port: 0, host: '127.0.0.1' }, db, state, log() {},
    ship: { name: '~fed', up: true, poke: async () => {} },
    mirror: {
      may: async (pid, ref, what) => { state.asks.push(what); return state.may; },
      item: () => ({ title: 'Harbor/Lights: "Q" é', year: 2001 }),
      watch: async () => new Map(), visible: async () => new Set(), lists: async () => ({ later: [] }),
    },
    auth: { who: () => DEV, devices: () => [DEV.device] },
  };
  return up(ctx);
}

async function up(ctx) {
  const server = serve(ctx, play(ctx));
  await once(server, 'listening');
  cleanup.push(() => { ctx.plays.close(); server.closeAllConnections(); server.close(); });
  return { ctx, port: server.address().port };
}

// A download into a file. `slow` stops reading for ms after the headers. Gives {status, headers, file, ended, error}.
function get(port, path, { file = join(mine(tmp('kget-')), 'out.mp4'), method = 'GET', headers, pause = 0, quit, unread, out = {} } = {}) {
  return new Promise((resolve) => {
    Object.assign(out, { file, ended: false, error: null });
    const req = http.request({ port, host: '127.0.0.1', path, method, headers, agent: false }, (res) => {
      out.status = res.statusCode;
      out.headers = res.headers;
      const w = createWriteStream(file);
      let n = 0;
      res.on('data', (c) => { n += c.length; w.write(c); if (quit && n >= quit) req.destroy(); });
      res.on('end', () => { out.ended = true; });
      res.on('error', (e) => { out.error = e; });
      res.on('close', () => { out.bytes = n; w.end(() => resolve(out)); }); // once the file is written
      if (pause) { res.pause(); setTimeout(() => res.resume(), pause); }
      if (unread) { res.pause(); res.socket.on('close', () => resolve(out)); } // never read, so only the socket tells
      out.res = res;
    });
    req.on('error', (e) => { out.error = e; resolve(out); });
    out.req = req;
    req.end();
  });
}
const text = (o) => readFileSync(o.file, 'utf8');
const wait = (f, ms = 8000) => new Promise((res, rej) => { const t0 = Date.now(); const i = setInterval(() => { try { if (f()) { clearInterval(i); res(); } else if (Date.now() - t0 > ms) { clearInterval(i); rej(new Error('waited in vain')); } } catch (e) { clearInterval(i); rej(e); } }, 25); });

// ffprobe and a full decode: the file is whole and in step
function verify(file, { duration, height, vcodec, acodec } = {}) {
  const p = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-show_format', '-of', 'json', file]).toString());
  const v = p.streams.find((s) => s.codec_type === 'video'), a = p.streams.find((s) => s.codec_type === 'audio');
  assert.ok(v && a);
  if (height) assert.equal(v.height, height);
  if (vcodec) assert.equal(v.codec_name, vcodec);
  if (acodec) assert.equal(a.codec_name, acodec);
  const dec = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'null', '-'], { encoding: 'utf8' });
  assert.equal(dec.status, 0);
  assert.equal(dec.stderr.trim(), '');
  // every frame is there, and sound and picture end together
  assert.equal(Number(v.nb_read_frames), Math.round(duration * 24), 'frames');
  const end = (s) => Number(execFileSync('ffprobe', ['-v', 'error', '-select_streams', String(s.index), '-show_entries', 'packet=pts_time,duration_time', '-of', 'csv=p=0', file]).toString().trim().split('\n').map((l) => l.split(',').map(Number)).reduce((m, [t, d]) => Math.max(m, t + (d || 0)), 0));
  const [ve, ae] = [end(v), end(a)];
  assert.ok(Math.abs(ve - duration) < 0.15, `video ends at ${ve}`);
  assert.ok(Math.abs(ae - ve) < 0.1, `audio ends at ${ae}, video at ${ve}`);
  return { v, a };
}

const slots = (ctx) => ctx.plays.list().length;

// ---- local

test('a local mkv is saved as one MP4 that decodes whole, with a safe name', async () => {
  const { ctx, port } = await local(mkv);
  const r = await get(port, `/api/download/${REF}`);
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-type'], 'video/mp4');
  assert.equal(r.headers['content-length'], undefined);
  assert.equal(r.headers['content-disposition'], `attachment; filename="Harbor Lights Q _ (2001).mp4"; filename*=UTF-8''Harbor%20Lights%20Q%20%C3%A9%20%282001%29.mp4`);
  assert.ok(r.ended);
  const { v, a } = verify(r.file, { duration: 14, vcodec: 'h264', acodec: 'aac' });
  assert.equal(v.height, 180);
  assert.deepEqual(ctx.state.asks, ['load']);
  await wait(() => slots(ctx) === 0);
});

test('a height that is asked for is transcoded, and the whole file still decodes', async () => {
  const { ctx, port } = await local(mkv);
  const r = await get(port, `/api/download/${REF}?height=100`);
  assert.equal(r.status, 200);
  const { v } = verify(r.file, { duration: 14, height: 100, vcodec: 'h264', acodec: 'aac' });
  assert.equal(v.height, 100);
  await wait(() => slots(ctx) === 0);
});

test('the height limit of the share is a transcode too', async () => {
  const { port } = await local(mkv, { may: { ok: true, height: 100 } });
  const r = await get(port, `/api/download/${REF}`);
  verify(r.file, { duration: 14, height: 100 });
});

test('an mp4 that needs no change is the file itself, with ranges', async () => {
  const { ctx, port } = await local(mp4);
  const r = await get(port, `/api/download/${REF}`);
  assert.equal(r.status, 200);
  assert.match(r.headers['content-disposition'], /^attachment; filename="Harbor Lights/);
  // never deepEqual on whole films: its diff takes all the memory of the machine
  assert.ok(readFileSync(r.file).equals(readFileSync(mp4)));
  const part = await get(port, `/api/download/${REF}`, { headers: { range: 'bytes=100-199' } });
  assert.equal(part.status, 206);
  assert.equal(part.headers['content-range'], `bytes 100-199/${statSync(mp4).size}`);
  assert.ok(readFileSync(part.file).equals(readFileSync(mp4).subarray(100, 200)));
  await wait(() => slots(ctx) === 0);
  // a quality that is asked for is no longer the file
  const small = await get(port, `/api/download/${REF}?height=100`);
  verify(small.file, { duration: 10, height: 100 });
});

test('a refusal looks the same as for a play', async () => {
  const { ctx, port } = await local(mkv);
  const ask = async (may) => {
    ctx.state.may = may;
    const d = await get(port, `/api/download/${REF}`);
    const dj = JSON.parse(text(d));
    return [d.status, dj.error];
  };
  assert.deepEqual(await ask({ ok: false, reason: 'downloads' }), [403, 'downloads']);
  assert.deepEqual(await ask({ ok: false, reason: 'rating' }), [404, 'missing']); // a viewer is not told why
  assert.deepEqual(await ask({ ok: false, reason: 'missing' }), [404, 'missing']);
  assert.deepEqual(await ask({ ok: false, reason: 'offline' }), [503, 'offline']);
  assert.equal(slots(ctx), 0);
  for (const bad of ['/api/download/nope', `/api/download/${REF}?height=abc`, `/api/download/${REF}?audio=-1`, `/api/download/${REF}?version=9999999`]) {
    const r = await get(port, bad);
    assert.ok([400, 404].includes(r.status), bad);
  }
});

test('the slot is freed when the browser goes away, at the end, and on a failure', async () => {
  Object.assign(seg, { target: 1000, min: 500 });
  const bigPath = big();
  const { ctx, port } = await local(bigPath);
  const r = get(port, `/api/download/${REF}`, { quit: 300_000 });
  await wait(() => slots(ctx) === 1);
  await r;
  await wait(() => slots(ctx) === 0);
  await wait(() => !spawnSync('pgrep', ['-f', `ffmpeg .*${bigPath}`]).stdout.length, 5000); // the run was killed
});

test('a browser that goes away while the stream is opened frees the slot at once', async () => {
  const { ctx, port } = await local(big());
  const open = ctx.local.open;
  let started, opened;
  ctx.local.open = async (...a) => { started = true; await new Promise((r) => setTimeout(r, 400)); const o = await open(...a); opened = true; return o; };
  const out = {};
  const r = get(port, `/api/download/${REF}`, { out });
  await wait(() => started);
  out.req.destroy();
  await r;
  await wait(() => opened);
  await wait(() => slots(ctx) === 0, 3000);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(slots(ctx), 0);
});

test('downloads asked for at once do not pass the limit', async () => {
  const { ctx, port } = await local(big());
  const open = ctx.local.open;
  ctx.local.open = async (...a) => { await new Promise((r) => setTimeout(r, 200)); return open(...a); };
  const outs = Array.from({ length: 5 }, () => ({}));
  const all = outs.map((out) => get(port, `/api/download/${REF}`, { quit: 1000, out }));
  await Promise.all(all);
  assert.deepEqual(outs.map((o) => o.status).sort(), [200, 200, 429, 429, 429]);
  await wait(() => slots(ctx) === 0);
});

// ---- more: a long way, a slow browser, a stop

let bigFile;
const big = () => (bigFile ??= clip(dir, 'long.mkv', { size: '640x360', v: 40, a: 40, g: 24, extra: ['-crf', '10', '-vf', 'noise=alls=40:allf=t'] }));
const madeParts = (ctx) => {
  let n = 0;
  const root = join(ctx.config.data, 'cache');
  for (const d of existsSync(root) ? readdirSync(root) : []) for (const f of readdirSync(join(root, d))) if (/^\d+\.m4s$/.test(f)) n++;
  return n;
};

test('a slow browser does not make the server run ahead', async () => {
  Object.assign(seg, { target: 1000, min: 500 });
  const { ctx, port } = await local(big());
  const r = get(port, `/api/download/${REF}`, { pause: 2500 });
  await new Promise((res) => setTimeout(res, 2000));
  const made = madeParts(ctx);
  assert.ok(made > 0 && made < 30, `${made} of 40 parts made while the browser was not reading`);
  assert.equal(slots(ctx), 1);
  const o = await r;
  assert.ok(o.ended);
  verify(o.file, { duration: 40 });
  await wait(() => slots(ctx) === 0);
});

test('the owner stopping it, or the permission ending, cuts the file off in the middle', async () => {
  Object.assign(seg, { target: 1000, min: 500 });
  Object.assign(tune, { watchMs: 40, mayMs: 0 });
  for (const how of ['revoked', 'stopped']) {
    const { ctx, port } = await local(big());
    const r = get(port, `/api/download/${REF}`, { pause: 1500 });
    await wait(() => slots(ctx) === 1);
    await new Promise((res) => setTimeout(res, 300));
    if (how === 'stopped') ctx.plays.stop(ctx.plays.list()[0].id);
    else ctx.state.may = { ok: false, reason: 'revoked' };
    const o = await r;
    assert.ok(!o.ended, how);
    assert.ok(statSync(o.file).size < statSync(big()).size, how);
    assert.equal(slots(ctx), 0, how);
    if (how === 'revoked') assert.ok(ctx.state.asks.length > 1 && ctx.state.asks.every((w) => w === 'load'), `the recheck asks for load: ${ctx.state.asks}`);
    // and a new one is refused at the start
    if (how === 'revoked') assert.equal((await get(port, `/api/download/${REF}`)).status, 403);
  }
});

test('a download that is moving is not idle, and one that stands still is let go', async () => {
  Object.assign(seg, { target: 1000, min: 500 });
  Object.assign(tune, { idleMs: 1000, sweepMs: 50, watchMs: 50 });
  const { ctx, port } = await local(big());
  const seen = {};
  const stalled = get(port, `/api/download/${REF}`, { unread: true, out: seen });
  await wait(() => slots(ctx) === 1);
  await wait(() => slots(ctx) === 0, 4000);
  seen.res.resume(); // only now can the browser see that it was cut off
  assert.equal((await stalled).ended, false);
  // slow but steady: each chunk takes a while
  const out = join(mine(tmp('kslow-')), 'o.mp4');
  const t0 = Date.now();
  await new Promise((res, rej) => {
    const w = createWriteStream(out);
    http.get({ port, host: '127.0.0.1', path: `/api/download/${REF}`, agent: false }, (r) => {
      r.on('data', (c) => { w.write(c); if (Date.now() - t0 < 3500) { r.pause(); setTimeout(() => r.resume(), 10); } }); // slow for three idle limits, then fast
      r.on('end', () => { w.end(res); });
      r.on('error', rej); r.on('close', () => (r.complete ? 0 : rej(new Error('cut off'))));
    });
  });
  assert.ok(Date.now() - t0 > 1500, 'it took long enough to be idle many times over');
  verify(out, { duration: 40 });
});

test('HEAD answers the headers and takes no slot', async () => {
  const { ctx, port } = await local(mkv);
  const r = await get(port, `/api/download/${REF}`, { method: 'HEAD' });
  assert.equal(r.status, 200);
  assert.match(r.headers['content-disposition'], /^attachment/);
  assert.equal(slots(ctx), 0);
  ctx.state.may = { ok: false, reason: 'downloads' };
  assert.equal((await get(port, `/api/download/${REF}`, { method: 'HEAD' })).status, 403);
});

test('a third download at once on a device is refused, and plays keep their own three', async () => {
  const { ctx, port } = await local(big());
  const a = [get(port, `/api/download/${REF}`, { unread: true }), get(port, `/api/download/${REF}`, { unread: true })];
  await wait(() => slots(ctx) === 2);
  const c = await get(port, `/api/download/${REF}`);
  assert.equal(c.status, 429);
  assert.equal(JSON.parse(text(c)).error, 'streams');
  assert.equal((await get(port, `/api/download/${REF}`, { method: 'HEAD' })).status, 429, 'the page asks this first');
  for (let i = 0; i < 3; i++) {
    const p = await fetch(`http://127.0.0.1:${port}/api/play`, { method: 'POST', headers: { 'x-kinora': '1', 'content-type': 'application/json' }, body: JSON.stringify({ ref: REF, caps: { h264: 5.1, aac: true } }) });
    assert.equal(p.status, 200);
  }
  assert.equal(ctx.plays.list().filter((s) => s.what === 'load').length, 2);
  assert.equal(ctx.plays.list().length, 5);
});

// ---- thumbnails

const jpeg = (b) => b[0] === 0xff && b[1] === 0xd8;
const width = (f) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width', '-of', 'csv=p=0', f]).toString());
const startPlay = async (port) => {
  const r = await fetch(`http://127.0.0.1:${port}/api/play`, { method: 'POST', headers: { 'x-kinora': '1', 'content-type': 'application/json' }, body: JSON.stringify({ ref: REF, caps: { h264: 5.1, aac: true } }) });
  return (await r.json()).id;
};

test('seek thumbnails: small, cached, one ffmpeg at a time, and as protected as the film', async () => {
  const { ctx, port } = await local(mkv);
  const id = await startPlay(port);
  const base = `http://127.0.0.1:${port}/api/play/${id}`;
  assert.deepEqual(await (await fetch(`${base}/thumbs.json`)).json(), { interval: 10000 });
  const r = await fetch(`${base}/thumbs/1.jpg`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/jpeg');
  const b = Buffer.from(await r.arrayBuffer());
  assert.ok(jpeg(b));
  const f = join(mine(tmp('kth-')), 't.jpg');
  writeFileSync(f, b);
  assert.equal(width(f), 240);
  assert.equal((await fetch(`${base}/thumbs/2.jpg`)).status, 404); // 14 s: pictures 0 and 1
  assert.equal((await fetch(`${base}/thumbs/x.jpg`)).status, 404);
  // a burst never runs two ffmpeg at once
  let most = 0;
  const watch = setInterval(() => { const n = spawnSync('pgrep', ['-fc', 'ffmpeg .*-noaccurate_seek']).stdout.toString().trim(); most = Math.max(most, Number(n) || 0); }, 5);
  const other = await startPlay(port);
  const res = await Promise.all([0, 1].map((n) => fetch(`http://127.0.0.1:${port}/api/play/${other}/thumbs/${n}.jpg`)));
  clearInterval(watch);
  assert.deepEqual(res.map((x) => x.status), [200, 200]);
  assert.ok(most <= 1, `${most} at once`);
  // the permission ends: no picture, not even a made one
  Object.assign(tune, { mayMs: 0 });
  ctx.state.may = { ok: false, reason: 'revoked' };
  assert.equal((await fetch(`${base}/thumbs/1.jpg`)).status, 403); // as a play
  assert.equal((await fetch(`${base}/thumbs.json`)).status, 404); // and the stream is gone after it
});

// ---- from another ship

async function far(t, film = mkv) {
  const p = await pair(t, { [IID]: film });
  const { v, h } = p;
  mine(v.config.data); mine(h.config.data);
  Object.assign(v.config, { port: 0, host: '127.0.0.1' });
  v.mirror.may = async () => ({ ok: true, height: null });
  v.mirror.item = () => ({ title: 'Far Film', year: 1999 });
  v.mirror.watch = async () => new Map();
  v.mirror.visible = async () => new Set();
  v.mirror.lists = async () => ({ later: [] });
  v.auth = { who: () => DEV, devices: () => [DEV.device] };
  const { port } = await up(v);
  return { ...p, port };
}
const farDir = (v) => join(v.config.data, 'cache');
const farDirs = (v) => (existsSync(farDir(v)) ? readdirSync(farDir(v)).filter((f) => f.startsWith('far-')) : []);

test('a film from another ship is saved whole as a load, and every slot is freed', async (t) => {
  const { net, h, v, port } = await far(t);
  const r = await get(port, `/api/download/~fed:${IID}`);
  assert.equal(r.status, 200);
  assert.match(r.headers['content-disposition'], /Far Film \(1999\)\.mp4/);
  assert.ok(r.ended);
  verify(r.file, { duration: 14, vcodec: 'h264', acodec: 'aac' });
  const opens = net.asks.filter((a) => a.open).map((a) => a.open.what);
  assert.deepEqual([...new Set(opens)], ['load']);
  await wait(() => v.plays.list().length === 0 && h.host.list().length === 0);
  await wait(() => farDirs(v).length === 0);
  assert.equal(h.blobs.grants.size, 0);
});

test('the share\'s height limit makes the host transcode, and a refusal looks like a play\'s', async (t) => {
  const { net, v, port } = await far(t);
  net.limits = { height: 100 };
  const r = await get(port, `/api/download/~fed:${IID}`);
  verify(r.file, { duration: 14, height: 100 });
  net.limits = { height: null };
  for (const [reason, status] of [['downloads', 403], ['streams', 403], ['missing', 404], ['offline', 501]]) {
    net.refuse = reason;
    const x = await get(port, `/api/download/~fed:${IID}`);
    assert.equal(x.status, status, reason);
    assert.equal(JSON.parse(text(x)).error, reason === 'offline' ? 'gateway' : reason); // a host with no gateway
  }
  await wait(() => v.plays.list().length === 0);
});

test('a revoked share, a stop from the host and a failed segment end a remote download in the middle', async (t) => {
  const bigf = big();
  for (const how of ['revoke', 'stop', 'dead']) {
    const { net, h, v, port } = await far(t, bigf);
    Object.assign(rt, { retryMs: 1500, first: [100, 200], askMs: 1500 });
    Object.assign(seg, { target: 1000, min: 500 });
    const r = get(port, `/api/download/~fed:${IID}`, { pause: 2500 });
    await wait(() => v.plays.list().length === 1).catch((e) => { throw new Error(how + ' wait 1: ' + e.message); });
    await new Promise((res) => setTimeout(res, 800));
    const sid = net.asks.find((a) => a.open).open.sid;
    if (how === 'revoke') { net.revoked = true; v.mirror.emit('revoke', { ship: '~fed' }); h.mirror.emit('revoke', { ship: '~pel' }); }
    else if (how === 'stop') { v.mirror.emit('stop', { ship: '~fed', sid }); h.mirror.emit('stop', { ship: '~pel', sid }); }
    else net.deny = true; // the wire stops answering
    const o = await r;
    assert.ok(!o.ended, how);
    await wait(() => v.plays.list().length === 0, 20000).catch((e) => { throw new Error(how + ' wait 2: ' + e.message); });
    await wait(() => farDirs(v).length === 0).catch((e) => { throw new Error(how + ' wait 3: ' + e.message); });
    if (how !== 'dead') await wait(() => h.host.list().length === 0).catch((e) => { throw new Error(how + ' wait 4: ' + e.message); });
  }
});

test('a slow remote download keeps its place on the host with small asks', async (t) => {
  const { net, h, v, port } = await far(t, big());
  Object.assign(seg, { target: 1000, min: 500 });
  rt.keepMs = 100;
  const r = get(port, `/api/download/~fed:${IID}`, { pause: 1500 });
  await wait(() => net.asks.filter((a) => a.more && a.more.want === '{"keep":true}').length >= 3);
  const o = await r;
  assert.ok(o.ended);
  verify(o.file, { duration: 40 });
});

test('seek thumbnails from another ship come through the stream, and stop with it', async (t) => {
  const { net, h, v, port } = await far(t);
  const p = await fetch(`http://127.0.0.1:${port}/api/play`, { method: 'POST', headers: { 'x-kinora': '1', 'content-type': 'application/json' }, body: JSON.stringify({ ref: `~fed:${IID}`, caps: { h264: 5.1, aac: true } }) });
  const pj = await p.json();
  assert.equal(p.status, 200, JSON.stringify(pj));
  const { id: sid } = pj;
  const base = `http://127.0.0.1:${port}/api/play/${sid}`;
  assert.deepEqual(await (await fetch(`${base}/thumbs.json`)).json(), { interval: 10000 });
  const r = await fetch(`${base}/thumbs/1.jpg`);
  const rb = Buffer.from(await r.arrayBuffer());
  assert.equal(r.status, 200, rb.toString().slice(0, 200));
  assert.ok(jpeg(rb));
  assert.ok(net.asks.some((a) => a.more && a.more.want === '{"thumb":1}'));
  assert.equal((await fetch(`${base}/thumbs/9.jpg`)).status, 404);
  assert.equal(net.asks.filter((a) => a.more?.want === '{"thumb":9}').length, 0, 'out of range is not even asked');
  net.refuse = 'revoked'; // the host's check says no
  assert.equal((await fetch(`${base}/thumbs/0.jpg`)).status, 404);
});

// ---- a track from another ship

test('a track from a friend is one m4a with sound only, and a stream of it has no pictures', async (t) => {
  const track = song(dir, 'far.m4a', { d: 14, extra: ['-c:a', 'aac', '-b:a', '256k'] });
  const { net, h, v, port } = await far(t, track);
  net.limits = { height: 100 }; // a height limit means nothing to sound
  const r = await get(port, `/api/download/~fed:${IID}`, { file: join(mine(tmp('kget-')), 'out.m4a') });
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-type'], 'audio/mp4');
  assert.match(r.headers['content-disposition'], /Far Film \(1999\)\.m4a/);
  const p = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', r.file]).toString());
  assert.deepEqual(p.streams.map((x) => x.codec_type), ['audio']);
  assert.ok(Math.abs(Number(p.format.duration) - 14) < 0.2, p.format.duration);
  const dec = spawnSync('ffmpeg', ['-v', 'error', '-i', r.file, '-f', 'null', '-'], { encoding: 'utf8' });
  assert.equal(dec.status, 0);
  assert.equal(dec.stderr.trim(), '');
  assert.deepEqual([...new Set(net.asks.filter((a) => a.open).map((a) => a.open.what))], ['load']);
  await wait(() => v.plays.list().length === 0 && h.host.list().length === 0);

  // a play of it: no pictures, from the viewer's routes down to the host's
  const x = await fetch(`http://127.0.0.1:${port}/api/play`, { method: 'POST', headers: { 'x-kinora': '1', 'content-type': 'application/json' }, body: JSON.stringify({ ref: `~fed:${IID}`, caps: { aac: true, opus: true, flac: true } }) });
  const xj = await x.json();
  assert.equal(x.status, 200, JSON.stringify(xj));
  assert.equal(xj.mode, 'remux');
  assert.equal(xj.play.video, null);
  const base = `http://127.0.0.1:${port}/api/play/${xj.id}`;
  assert.deepEqual(await (await fetch(`${base}/thumbs.json`)).json(), { interval: 0 });
  assert.equal((await fetch(`${base}/thumbs/0.jpg`)).status, 404);
  assert.equal((await fetch(`${base}/0.m4s`)).status, 200);
  assert.equal(net.asks.filter((a) => a.more && /thumb/.test(a.more.want)).length, 0, 'the viewer does not ask the host for a picture of sound');
});

test('a long title keeps its year, and is never cut inside a character', async () => {
  const { ctx, port } = await local(mkv);
  for (const title of ['a'.repeat(119) + '\u{1F600}', 'a'.repeat(99) + '\u{1F600}\u{1F600}', 'b'.repeat(110)]) {
    ctx.mirror.item = () => ({ title, year: 2001 });
    const r = await get(port, `/api/download/${REF}`, { method: 'HEAD' });
    assert.equal(r.status, 200);
    assert.match(r.headers['content-disposition'], /%282001%29\.mp4$/);
  }
});
