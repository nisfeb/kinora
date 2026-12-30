import { test, afterEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { statSync, rmSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import play from './play.js';
import { probe } from '../media/probe.js';
import { song, tmp } from '../media/kit.js';
import { cleanPlay } from '../remote.js';
import { wants } from '../media/open.js';
import { pair } from '../testing/pair.js';
import { until } from '../testing/fake-ship.js';

const DEV = { device: { id: 'd1', name: 'tv' }, pid: 'p1', owner: false };
const dir = tmp('ksr-');
after(() => rmSync(dir, { recursive: true, force: true }));
const ids = ['trackaaaaaa1', 'trackaaaaaa2', 'trackaaaaaa3'];
const files = {
  mp3: song(dir, 'a.mp3', { d: 14, extra: ['-c:a', 'libmp3lame'] }),
  flac: song(dir, 'b.flac', { d: 14, extra: ['-c:a', 'flac'] }),
  aiff: song(dir, 'd.aiff', { d: 4, extra: ['-c:a', 'pcm_s16be'] }),
  m4a: song(dir, 'c.m4a', { d: 14, extra: ['-c:a', 'aac', '-b:a', '256k'] }),
};
const ctxs = [];
afterEach(() => { for (const c of ctxs.splice(0)) c.plays.close(); });

// three tracks of one album, in the order of their sort field and not of their ids
const album = [
  { id: 'albumaaaaaa1', kind: 'album', title: 'Harbor' },
  ...[['trackaaaaaa1', 'c', '1-03'], ['trackaaaaaa2', 'a', '1-01'], ['trackaaaaaa3', 'b', '1-02']].map(([id, title, sort]) => ({ id, kind: 'track', title, sort, parent: 'albumaaaaaa1' })),
];

async function build(kind, over = {}) {
  const path = files[kind], info = await probe(path);
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE files (id INTEGER PRIMARY KEY, lid TEXT, path TEXT UNIQUE, size INTEGER, mtime INTEGER, info TEXT, keyframes TEXT, subs TEXT, error TEXT);
    CREATE TABLE file_items (file INTEGER, iid TEXT);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);`);
  db.prepare('INSERT INTO files VALUES (1, ?, ?, ?, ?, ?, NULL, ?, NULL)').run('l', path, statSync(path).size, Math.floor(statSync(path).mtimeMs), JSON.stringify(info), '[]');
  db.prepare('INSERT INTO file_items VALUES (1, ?)').run(ids[2]);
  const pokes = [], sent = [];
  const mirror = Object.assign(new EventEmitter(), {
    may: async () => ({ ok: true, height: 100 }),
    all: async () => album, item: (ref) => album.find((i) => `~fed:${i.id}` === ref),
    watch: async () => new Map(), visible: async () => new Set(album.map((i) => `~fed:${i.id}`)), lists: async () => ({ later: [] }),
  });
  const ctx = { config: { data: tmp('kdata-') }, db, pokes, sent, log() {}, ship: { name: '~fed', up: true, poke: async (a) => { pokes.push(a); } }, mirror,
    sendFile: async (req, res, file, type) => { sent.push([file, type]); res.end(); }, ...over };
  const routes = play(ctx);
  ctxs.push(ctx);
  return { ctx, path, r: (m, p) => routes.find(([x, y]) => x === m && y === p)[3] };
}
const res = () => Object.assign(new EventEmitter(), { setHeader(k, v) { (this.h ??= {})[k] = v; }, writeHead() {}, end() { this.ended = true; }, write() { return true; }, off() {}, getHeader() {}, destroy() { this.emit('close'); } });
const REF = `~fed:${ids[2]}`;
const caps = { aac: true, opus: true, flac: true, maxHeight: 100 };
const begin = (t, c = caps) => t.r('POST', '/api/play')({ who: DEV, body: { ref: REF, caps: c } });

test('a track the browser can play is sent as it is, with its type, and has no pictures', async () => {
  const t = await build('mp3');
  const out = await begin(t);
  assert.equal(out.mode, 'direct');
  assert.equal(out.play.video, null);
  assert.deepEqual(out.play.heights, []);
  assert.equal(out.url, `/api/play/${out.id}/file`);
  await t.r('GET', '/api/play/:id/file')({ req: {}, res: res(), params: { id: out.id }, who: DEV });
  assert.deepEqual(t.ctx.sent[0], [t.path, 'audio/mpeg']);
  assert.deepEqual(await t.r('GET', '/api/play/:id/thumbs.json')({ params: { id: out.id }, who: DEV }), { interval: 0 });
  await assert.rejects(t.r('GET', '/api/play/:id/thumbs/:n.jpg')({ req: {}, res: res(), params: { id: out.id, n: '0' }, who: DEV }), (e) => e.status === 404);
});

test('next and prev are the tracks around it, by sort field', async () => {
  const t = await build('mp3');
  const out = await begin(t);
  assert.equal(out.next.id, 'trackaaaaaa1');
  assert.equal(out.prev.id, 'trackaaaaaa2');
});

test('progress of a track is not a watch: only the end is poked', async () => {
  const t = await build('mp3');
  const { id } = await begin(t);
  const prog = (pos, state) => t.r('POST', '/api/play/:id/progress')({ who: DEV, params: { id }, body: { pos, state } });
  await prog(1000, 'playing');
  await prog(2000, 'paused');
  assert.equal(t.ctx.pokes.length, 0);
  await prog(9000, 'ended');
  assert.equal(t.ctx.pokes.length, 1);
});

test('a flac for a browser without flac is encoded, a copied aac is remuxed, and the sound has no height', async () => {
  const f = await build('flac');
  const a = await begin(f, { aac: true, maxHeight: 100 });
  assert.equal(a.mode, 'transcode');
  assert.equal(a.play.video, null);
  assert.deepEqual(a.play.segs.map((x) => Math.round(x / 100)), [60, 60, 20]);
  const m = await build('m4a');
  assert.equal((await begin(m)).mode, 'direct');
  assert.equal((await begin(m, { maxHeight: 100 })).mode, 'transcode', 'a browser that says nothing about aac gets sound it can play');
  const body = await new Promise((ok) => { const r = res(); r.end = ok; r.writeHead = () => {}; f.r('GET', '/api/play/:id/index.m3u8')({ res: r, params: { id: a.id }, who: DEV }); });
  assert.match(body, /ENDLIST/);
  await f.r('GET', '/api/play/:id/init.mp4')({ req: {}, res: res(), params: { id: a.id }, who: DEV });
  await f.r('GET', '/api/play/:id/:n.m4s')({ req: {}, res: res(), params: { id: a.id, n: '2' }, who: DEV });
  assert.equal(f.ctx.sent.length, 2);
});

test('a download of a track at home is the file as it is', async () => {
  const t = await build('flac');
  const r = res();
  await t.r('GET', '/api/download/:ref')({ req: { method: 'GET' }, res: r, params: { ref: REF }, query: {}, who: DEV });
  assert.deepEqual(t.ctx.sent[0], [t.path, 'audio/flac']);
  assert.match(r.h['content-disposition'], /filename="b\.flac"/);
  const h = res();
  await t.r('GET', '/api/download/:ref')({ req: { method: 'HEAD' }, res: h, params: { ref: REF }, query: {}, who: DEV });
  assert.equal(h.h['content-type'], 'application/octet-stream');
});

// ---- what a host says

test('a download of a track that is not direct is still the file as it is', async () => {
  const t = await build('aiff');
  const r = res();
  await t.r('GET', '/api/download/:ref')({ req: { method: 'GET' }, res: r, params: { ref: REF }, query: {}, who: DEV });
  assert.deepEqual(t.ctx.sent[0], [t.path, 'application/octet-stream']);
  assert.match(r.h['content-disposition'], /filename="b\.aiff"/);
});

test('the viewer takes a well-formed sound-only play and refuses the malformed ones', () => {
  const good = { mode: 'remux', duration: 10000, segs: [6000, 4000], video: null, audio: [{ n: 0, codec: 'aac', channels: 2, lang: '', title: '', default: true }], subs: [], versions: [], chapters: [], heights: [] };
  assert.equal(cleanPlay(good).video, null);
  const film = { ...good, video: { codec: 'x', width: 1, height: 1 }, heights: [] };
  assert.equal(cleanPlay(film).video.width, 1);
  for (const bad of [{ ...good, video: undefined }, { ...good, audio: [] }, { ...good, subs: [{ title: 'x', n: 0 }] }, { ...good, heights: [100] }, { ...good, video: {} }, { ...film, video: { codec: 'x', width: 'a', height: 1 } }, { ...film, video: false }, { ...film, video: [] }]) {
    assert.throws(() => cleanPlay(bad), undefined, JSON.stringify(bad));
  }
});

test('a track from another ship is remuxed over the wire, and it has no pictures to ask for', async (t) => {
  const iid = 'abcdefgh1234';
  const { net, h, v } = await pair(t, { [iid]: files.m4a });
  net.limits = { height: 100 };
  const caps = { aac: true, opus: true, flac: true };
  const o = await v.remote.open({ ship: '~fed', iid, pid: 'owner', w: wants({ caps, at: 0 }), maxHeight: 100 });
  assert.equal(o.mode, 'remux');
  assert.equal(o.play.video, null);
  assert.deepEqual(o.play.heights, []);
  assert.equal(JSON.stringify(o).includes(files.m4a), false, 'no path leaves the host');
  const init = readFileSync(await o.handle.init());
  assert.ok(init.length > 0);
  for (let n = 0; n < o.play.segs.length; n++) assert.ok(readFileSync(await o.handle.seg(n)).length > 0);
  // the host does not make a picture out of sound, whatever a viewer asks
  const { sid } = net.asks.find((a) => a.open).open;
  const got = Promise.withResolvers();
  const old = h.ship.poke;
  h.ship.poke = async ({ serve }) => { h.ship.poke = old; got.resolve(serve.result); };
  h.mirror.emit('serve', { id: 'x', ship: '~pel', op: { more: { sid, want: '{"thumb":0}' } }, limits: { height: null } });
  const r = await got.promise;
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'missing');
  o.release();
  await until(() => h.host.list().length === 0);
  assert.equal(net.asks.filter((a) => a.open).length, 1);
});
