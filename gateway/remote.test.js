import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { clip, tmp } from './media/kit.js';
import { wants } from './media/open.js';
import { cleanPlay, remote, tune } from './remote.js';
import { tune as hostTune } from './host.js';
import { tune as wire } from './wire.js';
import { pair } from './testing/pair.js';
import { until } from './testing/fake-ship.js';

const IID = 'abcdefgh1234';
const film = clip(tmp('kremote-'), 'film.mkv', { v: 40, a: 40 });
const caps = { h264: 5.1, aac: true, opus: true };
Object.assign(tune, { askMs: 5000, retryMs: 4000, first: [150, 300, 600] });

const open = (v, body = {}, over = {}) => v.remote.open({ ship: '~fed', iid: IID, pid: 'owner', w: wants({ caps, at: 0, ...body }), maxHeight: null, ...over });

// two ffmpeg runs may differ by a few bytes of audio where they join
function same(a, b, what) {
  const x = readFileSync(a), y = readFileSync(b);
  assert.equal(x.length, y.length, what);
  assert.ok(x.reduce((n, c, i) => n + (c !== y[i]), 0) < x.length / 100, what);
}

test('a film from another ship arrives whole, and equals the host\'s own segments', async (t) => {
  const { net, h, v } = await pair(t, { [IID]: film });
  const o = await open(v);
  assert.equal(o.mode, 'remux');
  assert.equal(JSON.stringify(o).includes(film), false, 'no path leaves the host');
  const mine = await h.local.open(IID, wants({ caps }), { remote: true });
  assert.deepEqual(readFileSync(await o.handle.init()), readFileSync(await mine.handle.init()));
  for (let n = 0; n < o.play.segs.length; n++) same(await o.handle.seg(n), await mine.handle.seg(n), `segment ${n}`);
  const last = o.play.segs.length - 1;
  await assert.rejects(o.handle.seg(last + 1), (e) => e.error === 'missing');
  await until(() => v.blobs.blobs.size === 0);
  assert.equal(v.db.prepare('SELECT count(*) n FROM blobs').get().n, 0, 'nothing stays in the viewer\'s pier');
  assert.ok(net.asks.filter((a) => a.more).length <= Math.ceil(o.play.segs.length / tune.low) + 1);
  const dir = join(v.config.data, 'cache');
  assert.ok(readdirSync(dir).some((f) => f.startsWith('far-')));
  o.release();
  mine.release();
  await until(() => !readdirSync(dir).some((f) => f.startsWith('far-')));
  await until(() => h.host.list().length === 0);
  assert.equal(h.blobs.grants.size, 0, 'closing ends the grants');
});

test('a stream closed while a part arrives leaves no folder', async (t) => {
  const { v } = await pair(t, { [IID]: film });
  for (let k = 0; k < 80; k++) {
    const o = await open(v);
    o.handle.seg(k % 5).catch(() => {});
    await new Promise((r) => setTimeout(r, (k * 7) % 60));
    o.release();
  }
  const left = () => readdirSync(join(v.config.data, 'cache')).filter((f) => f.startsWith('far-'));
  await until(() => !left().length);
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(left(), []);
});

test('a folder that cannot go while a part arrives goes after it', async (t) => {
  const { v } = await pair(t, { [IID]: film });
  let left;
  v.wire.pull = async (_, __, file) => {
    if (!left) { writeFileSync(`${file}.part`, ''); chmodSync(dirname(file), 0o500); } // stands for a file that keeps coming
    left ??= Promise.withResolvers();
    await left.promise;
    if (existsSync(dirname(file))) chmodSync(dirname(file), 0o700);
    throw new Error('ended');
  };
  const o = await open(v);
  await until(() => left);
  o.release();
  const dirs = () => readdirSync(join(v.config.data, 'cache')).filter((f) => f.startsWith('far-'));
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(dirs().length, 1);
  left.resolve();
  await until(() => !dirs().length);
});

test('a grant for one ship is no use to another, and a comet gets a ticket', async (t) => {
  const a = await pair(t, { [IID]: film });
  await (await open(a.v)).handle.init();
  assert.ok([...a.h.blobs.grants.values()].every((g) => g.peer === '~pel'));
  const comet = '~dacwet-dabhul-midsyt-nilbyr--navtev-poller-foghec-winfed';
  const b = await pair(t, { [IID]: film }, { viewer: comet });
  await (await open(b.v)).handle.init();
  assert.ok([...b.h.blobs.grants.values()].every((g) => g.peer === undefined));
});

test('lost grants, a restarted host and a lost ask do not end a stream', async (t) => {
  const { net, h, v } = await pair(t, { [IID]: film });
  const o = await open(v);
  await o.handle.seg(0);
  h.blobs.grants.clear();
  assert.ok(existsSync(await o.handle.seg(4)));
  net.restartHost();
  h.blobs.grants.clear();
  assert.ok(existsSync(await o.handle.seg(1)));
  assert.equal(o.handle.gone, null);
  net.streams.clear(); // the host's agent let the lease go
  h.blobs.grants.clear();
  assert.ok(existsSync(await o.handle.seg(5)));
  assert.equal(new Set(net.asks.filter((a) => a.open).map((a) => a.open.sid)).size, 1, 'it is still the same stream');
  // away and back before the first try has ended
  net.deny = true;
  const away = Promise.allSettled([o.handle.seg(2), o.handle.seg(6)]);
  net.deny = false;
  assert.ok(existsSync(await o.handle.seg(2)));
  await away;
  o.release();
});

test('a stream closed while an ask is under way is not opened again', async (t) => {
  const { net, v } = await pair(t, { [IID]: film });
  const o = await open(v);
  const poke = v.ship.poke;
  let hit = false;
  v.ship.poke = (a) => {
    if (a.ask.op.more && !hit) { hit = true; o.release(); net.streams.clear(); } // so the host answers "stopped"
    return poke(a);
  };
  o.handle.seg(0).catch(() => {}); // asks for more behind it
  await until(() => hit);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(net.asks.filter((a) => a.open).length, 1);
  assert.equal(net.streams.size, 0, 'a closed stream holds no slot');
});

test('a revoke or a stop ends the stream at once', async (t) => {
  const { net, h, v } = await pair(t, { [IID]: film });
  const o = await open(v), p = await open(v);
  await Promise.all([o.handle.seg(0), p.handle.seg(0)]);
  const { sid } = net.asks.findLast((a) => a.open).open;
  v.mirror.emit('stop', { ship: '~nec', sid });
  assert.equal(p.handle.gone, null, 'only its own host can stop it');
  v.mirror.emit('stop', { ship: '~fed', sid });
  assert.equal(p.handle.gone, 'stopped');
  net.deny = true;
  const late = o.handle.seg(5);
  net.revoked = true;
  // each side also shares the other way, and those shares ended: nothing here changes
  h.mirror.emit('revoke', { ship: '~pel', mine: false });
  v.mirror.emit('revoke', { ship: '~fed', mine: true });
  assert.deepEqual([h.host.list().length > 0, o.handle.gone], [true, null]);
  h.mirror.emit('revoke', { ship: '~pel', mine: true });
  v.mirror.emit('revoke', { ship: '~fed', mine: false });
  await assert.rejects(late, (e) => e.error === 'revoked');
  assert.equal(o.handle.gone, 'revoked');
  await until(() => h.blobs.grants.size === 0);
  assert.equal(h.host.list().length, 0);
});

test('a segment that is touched while it is sent to the ship still arrives', async (t) => {
  const { h } = await pair(t, {});
  const f = join(tmp('ktouch-'), '1.m4s'), real = h.ship.http;
  writeFileSync(f, Buffer.alloc(300_000, 7));
  h.ship.http = async (m, p, o) => { if (m === 'PUT') utimesSync(f, 1000, 1000); return real(m, p, o); };
  assert.equal((await h.wire.lot(f, '~pel')).len, 300_000);
});

test('a fast viewer does not fill the table of grants', async (t) => {
  const { h, v } = await pair(t, { [IID]: film });
  wire.perStream = 4;
  t.after(() => { wire.perStream = 24; });
  const o = await open(v);
  for (let n = 0; n < o.play.segs.length; n++) await o.handle.seg(n);
  await until(() => h.wire.liveGrants() <= 4);
  o.release();
});

test('refusals and limits', async (t) => {
  const { net, v } = await pair(t, { [IID]: film });
  net.limits.height = 120;
  const o = await open(v);
  assert.equal(o.mode, 'transcode');
  assert.ok(o.play.video.height <= 120);
  o.release();
  net.limits.height = null;
  const p = await open(v, {}, { maxHeight: 100 });
  assert.ok(p.play.video.height <= 100, 'our own profile limits it too');
  p.release();
  await assert.rejects(open(v, {}, { iid: 'zzzzzzzz9999' }), (e) => e.status === 404 && e.error === 'missing');
  for (const [reason, status] of [['streams', 403], ['busy', 503], ['revoked', 404], ['missing', 404]]) {
    net.refuse = reason;
    await assert.rejects(open(v), (e) => e.status === status && (status !== 404 || /not shared with you any more/.test(e.message)), reason);
  }
  // 'offline' is also what a host says while its gateway restarts, so it stays a 503 to retry and does not claim there is no gateway.
  net.refuse = 'offline';
  await assert.rejects(open(v), (e) => e.status === 503 && e.error === 'offline' && /not reachable now/.test(e.message) && !/does not run/.test(e.message));
  net.refuse = null;
  const was = tune.askMs;
  tune.askMs = 300;
  t.after(() => { tune.askMs = was; });
  net.lost = true;
  await assert.rejects(open(v), (e) => e.status === 503 && e.error === 'offline');
});

test('a lower height limit ends a stream that is over it, and no other', async (t) => {
  const { net, v } = await pair(t, { [IID]: film });
  const o = await open(v);
  const h = o.play.video.height;
  net.limits = { height: h - 20 };
  await assert.rejects(o.handle.seg(o.play.segs.length - 1));
  assert.equal(o.handle.gone, 'missing', 'the player opens it again');
  const p = await open(v);
  assert.ok(p.play.video.height <= h - 20);
  net.limits = { height: p.play.video.height };
  for (let n = 0; n < p.play.segs.length; n++) await p.handle.seg(n);
  assert.equal(p.handle.gone, null, 'one that fits goes on');
  o.release();
  p.release();
});

test('the host checks what a viewer sends', async (t) => {
  const { net, h, v } = await pair(t, { [IID]: film });
  const o = await open(v);
  const { sid } = net.asks.find((a) => a.open).open;
  const send = async (op) => {
    const got = Promise.withResolvers();
    const old = h.ship.poke;
    h.ship.poke = async ({ serve }) => { h.ship.poke = old; got.resolve(serve.result); };
    h.mirror.emit('serve', { id: 'x', ship: '~pel', op, limits: { height: null } });
    return got.promise;
  };
  for (const want of ['', '{', 'null', '[]', '{"segs":[]}', '{"segs":[-1]}', '{"segs":[1e9]}', '{"segs":["0"]}', '{"segs":"../x"}', '{"sub":99}', '{"sub":-1}', JSON.stringify({ segs: Array(13).fill(0) })]) {
    assert.equal((await send({ more: { sid, want } })).ok, false, want);
  }
  for (const want of ['', 'null', '7', '{"at":-5}', '{"height":"x"}']) assert.equal((await send({ open: { sid: 's2', iid: IID, what: 'play', want } })).ok, false, want);
  for (const want of ['', '{"kind":"../x","w":100}', '{"kind":"poster","w":"9"}', '{"kind":"poster"}']) assert.equal((await send({ art: { iids: [IID], want } })).ok, false, want);
  assert.equal((await send({ more: { sid: 'other', want: '{"segs":[0]}' } })).reason, 'stopped');
  o.release();
});

test('the viewer checks what a host sends', () => {
  const good = { mode: 'remux', duration: 10, segs: [5, 5], video: { codec: 'x', width: 1, height: 1 }, audio: [], subs: [], versions: [], chapters: [], heights: [] };
  assert.equal(cleanPlay({ ...good, extra: 1 }).extra, undefined);
  for (const bad of [null, {}, { ...good, mode: 'direct' }, { ...good, segs: [] }, { ...good, segs: [NaN] }, { ...good, segs: [-1] }, { ...good, segs: ['5'] }, { ...good, video: null }, { ...good, duration: 'x' }]) {
    assert.throws(() => cleanPlay(bad), undefined, JSON.stringify(bad));
  }
  // an intro starts at 0, and that is a real time
  const chapters = [{ at: 0, title: 'Intro' }, { at: 10000, title: 'Main' }];
  assert.deepEqual(cleanPlay({ ...good, chapters: [...chapters, { at: -1, title: 'x' }, { at: '5', title: 'x' }, null] }).chapters, chapters);
  assert.equal(cleanPlay({ ...good, subs: [{ title: 'x'.repeat(5000), n: 'a' }, null] }).subs[0].title.length, 200);
});

test('the viewer cuts the lists and numbers a host sends to size', () => {
  const good = { mode: 'remux', duration: 10, segs: [5, 5], video: { codec: 'x', width: 1, height: 1 }, audio: [], subs: [], versions: [], chapters: [], heights: [] };
  assert.throws(() => cleanPlay({ ...good, segs: [5, 0] }), undefined, 'a zero-length segment');
  assert.throws(() => cleanPlay({ ...good, video: { ...good.video, width: 20_001 } }));
  assert.throws(() => cleanPlay({ ...good, video: { ...good.video, height: -1 } }));
  const many = (n) => Array.from({ length: n }, () => ({}));
  const out = cleanPlay({ ...good, audio: many(101), subs: many(1001), versions: many(101), chapters: Array.from({ length: 2001 }, () => ({ at: 1 })), heights: Array(60).fill(480) });
  assert.deepEqual([out.audio.length, out.subs.length, out.versions.length, out.chapters.length, out.heights.length], [100, 1000, 100, 2000, 50]);
  assert.equal(cleanPlay({ ...good, audio: [{ channels: 65 }, { channels: 6 }] }).audio.map((a) => a.channels).join(), '2,6');
});

test('pictures travel in one pack, and are kept', async (t) => {
  const { net, h, v } = await pair(t, {});
  const jpg = join(tmp('kart-'), 'p.jpg');
  const { execFileSync } = await import('node:child_process');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=64x96', '-frames:v', '1', jpg]);
  h.art = { scaled: async (tag) => (tag === 'good' ? jpg : null) };
  h.mirror.item = (ref) => ({ art: { poster: ref.endsWith('none') ? 'bad' : 'good' } });
  const want = (iid) => v.remote.art({ ship: '~fed', iid, pid: 'owner', kind: 'poster', tag: 'aa', w: 300 });
  const files = await Promise.all(['aaaaaaaa', 'bbbbbbbb', 'aaaaaaaa', 'cccccnone'].map(want));
  assert.equal(net.asks.length, 1);
  assert.deepEqual(readFileSync(files[1]), readFileSync(jpg));
  assert.equal(files[3], null);
  await Promise.all(['aaaaaaaa', 'cccccnone'].map(want));
  assert.equal(net.asks.length, 1, 'a second look asks nobody');
  utimesSync(files[0], 1000, 1000);
  remote(v); // a restart
  await until(() => !existsSync(files[0]));
  assert.ok(existsSync(files[1]), 'only the old ones go');
  // a picture is never this large, and all of them together stay under a limit
  const big = join(tmp('kbig-'), 'p.jpg');
  writeFileSync(big, Buffer.concat([readFileSync(jpg), Buffer.alloc(2 * 2 ** 20)]));
  h.art = { scaled: async () => big };
  assert.equal(await want('dddddddd'), null);
  h.art = { scaled: async () => jpg };
  const newer = await want('eeeeeeee');
  utimesSync(files[1], Date.now() / 1000 - 60, Date.now() / 1000 - 60);
  const { farMax } = tune;
  t.after(() => { tune.farMax = farMax; });
  tune.farMax = readFileSync(jpg).length;
  remote(v);
  await until(() => !existsSync(files[1]));
  assert.ok(existsSync(newer), 'the oldest go first');
});

test('blobs left by a crash are swept', async (t) => {
  const { h } = await pair(t, {});
  h.blobs.blobs.set('a'.repeat(64), Buffer.from('x'));
  h.db.prepare('INSERT INTO blobs VALUES (?, ?)').run('a'.repeat(64), Date.now() - 1);
  await h.wire.sweep();
  assert.equal(h.blobs.blobs.size, 0);
  assert.equal(h.db.prepare('SELECT count(*) n FROM blobs').get().n, 0);
});

test('an open that fails on the host is told at once and leaves nothing there', async (t) => {
  const { h, v } = await pair(t, { [IID]: film });
  const real = h.local.open;
  h.local.open = async (...a) => {
    const o = await real(...a);
    return { ...o, handle: { ...o.handle, init: async () => { throw new Error('no ffmpeg'); } } };
  };
  const at = Date.now();
  await assert.rejects(open(v), (e) => e.status === 503 && e.error === 'error');
  assert.ok(Date.now() - at < 1000);
  await until(() => h.host.list().length === 0);
});

test('a wire that refuses a grant while a segment is made does not end the host', async (t) => {
  const { h, v } = await pair(t, { [IID]: film });
  const o = await open(v);
  const real = h.local.open, lot = h.wire.lot;
  let late = 0;
  h.local.open = async (...a) => {
    const x = await real(...a);
    // the second segment is slow, so the first grant fails while nobody waits for it
    return { ...x, handle: { ...x.handle, seg: async (n, s) => { if (n) { late++; await new Promise((r) => setTimeout(r, 100)); } return x.handle.seg(n, s); } } };
  };
  h.wire.lot = async () => { throw Object.assign(new Error('full'), { error: 'busy' }); };
  await assert.rejects(open(v), (e) => e.status === 503); // an unhandled rejection would fail this test
  await until(() => late > 0);
  h.wire.lot = lot;
  o.release();
});

test('pictures do not fill the table of grants', async (t) => {
  const { h } = await pair(t, {});
  for (let i = 0; i < wire.perStream + 10; i++) await h.wire.lot(Buffer.from(`pack ${i}`), '~pel');
  assert.equal(h.wire.liveGrants(), wire.perStream);
  await h.wire.lot(Buffer.from('other'), '~nec');
  assert.equal(h.wire.liveGrants(), wire.perStream + 1, 'each ship has its own allowance');
  await until(() => h.blobs.blobs.size === wire.perStream + 1); // nor the blob store
  await h.wire.lot(Buffer.from('other'), '~pel');
  await h.wire.revoke('~pel');
  await until(() => h.blobs.blobs.size === 1);
  assert.equal(h.db.prepare('SELECT count(*) n FROM blobs').get().n, 1, 'what another ship was given too stays');
});

test('a ship with many streams does not fill the table of grants', async (t) => {
  const { h } = await pair(t, {});
  const was = { ...wire };
  Object.assign(wire, { perStream: 3, perPeer: 8 });
  t.after(() => Object.assign(wire, was));
  for (let sid = 0; sid < 6; sid++) for (let i = 0; i < 3; i++) await h.wire.lot(Buffer.from(`${sid} ${i}`), '~pel', `s${sid}`);
  assert.equal(h.wire.liveGrants(), 8);
});

test('the viewer keeps only so much of a film, and gets the rest again', async (t) => {
  const { v } = await pair(t, { [IID]: film });
  const was = tune.keepBytes;
  tune.keepBytes = 1;
  t.after(() => { tune.keepBytes = was; });
  const o = await open(v);
  const last = o.play.segs.length - 1;
  const first = await o.handle.seg(0);
  for (let n = 1; n <= last; n++) assert.ok(existsSync(await o.handle.seg(n)));
  await until(() => !existsSync(first));
  assert.ok(existsSync(await o.handle.seg(0)));
  o.release();
});

test('one dropped request to the host\'s ship is not noticed', async (t) => {
  const { h, v } = await pair(t, { [IID]: film });
  const real = h.ship.http, failed = new Set();
  h.ship.http = async (method, path, o) => {
    const k = `${method} ${path}`;
    if (['PUT /~_~/blob', 'POST /~_~/blob/grant'].includes(k) && !failed.has(k)) { failed.add(k); throw Object.assign(new Error('the ship is not reachable'), { name: 'Unavailable' }); }
    return real(method, path, o);
  };
  const o = await open(v);
  assert.ok(existsSync(await o.handle.seg(0)));
  assert.equal(failed.size, 2);
  o.release();
});

test('a friend that lowers the height ends the stream, and holds no slot for it', async (t) => {
  for (const c of [{ h264: 5.1, aac: true }, { h264: false, aac: true }]) { // copied, then encoded
    const { net, h, v } = await pair(t, { [IID]: film });
    const o = await open(v, { caps: c });
    await o.handle.seg(0);
    net.limits = { height: o.play.video.height - 20 };
    await assert.rejects(o.handle.seg(o.play.segs.length - 1), { error: 'missing' });
    assert.equal(o.handle.gone, 'missing');
    await o.release();
    assert.equal(h.host.list().length, 0);
  }
});

test('a subtitle that the host needs long to make still comes', async (t) => {
  const old = { ...tune };
  t.after(() => Object.assign(tune, old));
  Object.assign(tune, { askMs: 300, retryMs: 600, subAskMs: 1000, subMs: 10_000 });
  const { h, v } = await pair(t, { [IID]: film });
  const vtt = join(tmp('ksub-'), 'x.vtt');
  writeFileSync(vtt, 'WEBVTT\n\n00:00.000 --> 00:01.000\nhi\n');
  const real = h.local.open;
  h.local.open = async (...a) => {
    const o = await real(...a);
    o.play.subs = [{ n: 0, lang: 'en', title: '', forced: false, kind: 'text' }];
    const made = new Promise((ok) => setTimeout(ok, 2500, vtt));
    o.handle.sub = () => made;
    return o;
  };
  Object.assign(tune, { askMs: 5000 }); // the film itself opens as ever
  const o = await open(v);
  Object.assign(tune, { askMs: 300 });
  assert.equal(readFileSync(await o.handle.sub(0)).toString(), readFileSync(vtt).toString());
  o.release();
});

// ---- the host, asked by hand

// One op from `~pel` straight to the host, and what it answers.
async function serveTo(h, op, ship = '~pel') {
  const got = Promise.withResolvers();
  const old = h.ship.poke;
  h.ship.poke = async ({ serve }) => { h.ship.poke = old; got.resolve(serve.result); };
  h.mirror.emit('serve', { id: 'x', ship, op, limits: { height: null } });
  return got.promise;
}
const openOp = (sid, want = JSON.stringify(wants({ caps, at: 0 }))) => ({ open: { sid, iid: IID, what: 'play', want } });

test('a ship with no gateway is told so, and no film is opened for it', async (t) => {
  const { h } = await pair(t, { [IID]: film });
  const r = await serveTo(h, openOp('s1', '{"whole":true}'));
  assert.deepEqual([r.ok, JSON.parse(r.body)], [true, { why: 'gateway' }]);
  assert.equal(h.host.list().length, 0);
  assert.equal(h.blobs.grants.size, 0);
  assert.equal(h.blobs.blobs.size, 0);
});

test('closing one stream of a ship leaves its other streams, and a repeated open frees the old one', async (t) => {
  const { h } = await pair(t, { [IID]: film });
  let released = 0;
  const real = h.local.open;
  h.local.open = async (...a) => {
    const o = await real(...a), was = o.release;
    return { ...o, release: () => { released++; return was.call(o); } };
  };
  assert.equal((await serveTo(h, openOp('a'))).ok, true);
  assert.equal((await serveTo(h, openOp('b'))).ok, true);
  assert.deepEqual(h.host.list().map((s) => s.sid).sort(), ['a', 'b']);
  assert.equal((await serveTo(h, { close: { sid: 'a' } })).ok, true);
  assert.deepEqual(h.host.list().map((s) => s.sid), ['b']);
  assert.equal(released, 1);
  assert.equal((await serveTo(h, { more: { sid: 'b', want: '{"segs":[1]}' } })).ok, true, 'the other one still serves');
  assert.equal((await serveTo(h, openOp('b'))).ok, true);
  assert.equal(released, 2, 'the first b is let go');
  assert.equal(h.host.list().length, 1);
  assert.equal((await serveTo(h, { close: { sid: 'b' } })).ok, true);
  assert.equal(h.host.list().length, 0);
  assert.equal(released, 3);
});

test('a host with too many grants is busy, and a quiet stream is let go', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  const { h } = await pair(t, { [IID]: film });
  assert.equal((await serveTo(h, openOp('a'))).ok, true);
  const busyAt = wire.busyAt;
  wire.busyAt = 0;
  t.after(() => { wire.busyAt = busyAt; });
  assert.deepEqual(await serveTo(h, openOp('b')), { ok: false, reason: 'busy' });
  assert.deepEqual(h.host.list().map((s) => s.sid), ['a']);
  t.mock.timers.tick(hostTune.idleMs - 1);
  assert.equal(h.host.list().length, 1);
  t.mock.timers.tick(30_000 + 1);
  assert.equal(h.host.list().length, 0);
});

test('closing the host stops its sweep', async (t) => {
  const { h } = await pair(t, { [IID]: film });
  const clear = t.mock.method(globalThis, 'clearInterval');
  h.host.close();
  assert.equal(clear.mock.callCount(), 1);
});

// ---- the viewer, when things go wrong

test('a part that keeps failing is given up after the retry time', async (t) => {
  const { net, v } = await pair(t, { [IID]: film });
  const was = tune.retryMs;
  tune.retryMs = 700;
  t.after(() => { tune.retryMs = was; });
  const o = await open(v);
  const last = o.play.segs.length - 1;
  assert.ok(last > 3);
  net.refuse = 'broken';
  const at = Date.now();
  const r = await Promise.race([o.handle.seg(last).then(() => 'came', (e) => e.error), new Promise((ok) => setTimeout(ok, 4000, 'hung'))]);
  net.refuse = false;
  assert.equal(r, 'broken');
  assert.ok(Date.now() - at >= 600, 'it did try for a while');
  o.release();
});

test('a host that always forgets the stream is asked to open it once more, no more', async (t) => {
  const { net, v } = await pair(t, { [IID]: film });
  const o = await open(v);
  const poke = v.ship.poke;
  let stopped = 0;
  v.ship.poke = async (a) => {
    if (a.ask.op.more && stopped++ < 20) { net.asks.push(a.ask.op); return setImmediate(() => v.mirror.emit('answer', { id: a.ask.id, result: { ok: false, reason: 'stopped' } })); }
    return poke(a);
  };
  await assert.rejects(o.handle.seg(o.play.segs.length - 1), { error: 'stopped' });
  assert.equal(net.asks.filter((a) => a.open).length, 2, 'the open, and one reopen');
  v.ship.poke = poke;
  o.release();
});

test('a host that restarted with another film ends the stream', async (t) => {
  const { net, h, v } = await pair(t, { [IID]: film });
  const o = await open(v);
  const real = h.local.open;
  h.local.open = async (...a) => {
    const x = await real(...a);
    return { ...x, play: { ...x.play, segs: x.play.segs.map((d) => d + 1) } };
  };
  net.restartHost();
  net.streams.clear();
  h.blobs.grants.clear();
  await assert.rejects(o.handle.seg(o.play.segs.length - 1), { error: 'missing' });
  assert.equal(o.handle.gone, 'missing');
  await until(() => h.host.list().length === 0); // what the host opened for the check is closed
  o.release();
});

test('a download keeps its slot at the host while a part is slow', async (t) => {
  const was = tune.keepMs;
  tune.keepMs = 100;
  t.after(() => { tune.keepMs = was; });
  const { net, v } = await pair(t, { [IID]: film });
  const keeps = () => net.asks.filter((a) => a.more && JSON.parse(a.more.want).keep === true).length;
  const play = await open(v);
  const load = await open(v, {}, { what: 'load' });
  await until(() => keeps() >= 2);
  const n = keeps();
  load.release();
  await new Promise((r) => setTimeout(r, 350));
  assert.equal(keeps(), n, 'and it stops when the download is over');
  play.release();
});

test('a part that failed is asked for again, not remembered as failed', async (t) => {
  const { net, v } = await pair(t, { [IID]: film });
  const was = tune.retryMs;
  tune.retryMs = 300;
  t.after(() => { tune.retryMs = was; });
  const o = await open(v);
  const last = o.play.segs.length - 1;
  net.deny = true;
  await assert.rejects(o.handle.seg(last));
  net.deny = false;
  assert.ok(existsSync(await o.handle.seg(last)));
  o.release();
});

test('only the revoke of the stream\'s own ship ends it', async (t) => {
  const { v } = await pair(t, { [IID]: film });
  const o = await open(v);
  v.mirror.emit('revoke', { ship: '~nec', mine: false });
  assert.equal(o.handle.gone, null);
  v.mirror.emit('revoke', { ship: '~fed', mine: false });
  assert.equal(o.handle.gone, 'revoked');
  o.release();
});

test('a waiting ask fails at once when the subscription starts over', async (t) => {
  const { net, v } = await pair(t, { [IID]: film });
  const was = tune.askMs;
  tune.askMs = 5000;
  t.after(() => { tune.askMs = was; });
  net.lost = true;
  const at = Date.now();
  const p = open(v).then(() => 'opened', (e) => e.error);
  await new Promise((r) => setTimeout(r, 50));
  v.ship.emit('up', true);
  assert.equal(await Promise.race([p, new Promise((ok) => setTimeout(ok, 2000, 'hung'))]), 'offline');
  assert.ok(Date.now() - at < 2000);
});

test('a host that does not answer an open is told to close it', async (t) => {
  const { net, v } = await pair(t, { [IID]: film });
  const was = tune.askMs;
  tune.askMs = 300;
  t.after(() => { tune.askMs = was; });
  net.lost = true;
  await assert.rejects(open(v), { error: 'offline' });
  const sid = net.asks.find((a) => a.open).open.sid;
  assert.ok(net.asks.some((a) => a.close?.sid === sid));
});

test('folders of streams from before a restart are cleared at the start', async (t) => {
  const { v } = await pair(t, {});
  const dir = join(v.config.data, 'cache', 'far-left-over');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, '1.m4s'), 'x');
  remote(v);
  await until(() => !existsSync(dir));
});

test('a picture that is no JPEG, or lies over another one, is not kept', async (t) => {
  const { net, h, v } = await pair(t, {});
  const jpg = join(tmp('kart-'), 'p.jpg');
  const { execFileSync } = await import('node:child_process');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=64x96', '-frames:v', '1', jpg]);
  const html = join(tmp('khtml-'), 'p.jpg');
  writeFileSync(html, '<html><script>alert(1)</script></html>');
  h.art = { scaled: async (tag) => (tag === 'html' ? html : jpg) };
  h.mirror.item = (ref) => ({ art: { poster: ref.endsWith('html') ? 'html' : 'good' } });
  const want = (iid) => v.remote.art({ ship: '~fed', iid, pid: 'owner', kind: 'poster', tag: 'aa', w: 300 });
  assert.equal(await want('aaaahtml'), null, 'html is no picture');
  assert.ok(existsSync(await want('aaaaaaaa')));
  // a hostile host puts the second picture over the first
  const poke = h.ship.poke;
  h.ship.poke = async (a) => {
    const r = a.serve.result, b = r.ok && JSON.parse(r.body);
    if (b?.index?.length === 2) { const [x, y] = b.index; b.index = [x, [y[0], x[1], x[2]]]; r.body = JSON.stringify(b); }
    return poke(a);
  };
  const [a, b] = await Promise.all([want('bbbbbbbb'), want('cccccccc')]);
  assert.ok(a && b);
  assert.equal(net.asks.filter((x) => x.art).length, 4, 'the one that overlaps was not taken, and was asked for again');
});
