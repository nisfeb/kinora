import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, renameSync, readFileSync, readdirSync, rmSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { Art, WIDTHS } from '../art.js';
import { sniff } from '../custom.js';
import { serve } from '../http.js';
import { makeCtx, item } from '../routes-testkit.js';
import { testDb } from '../testdb.js';
import artwork from './artwork.js';
import browse from './browse.js';

const ff = (...a) => execFileSync('flock', [process.env.KINORA_LOCK ?? '/tmp/kinora-heavy-2', 'ffmpeg', '-nostdin', '-v', 'error', '-y', ...a], { stdio: 'pipe' });
const dims = (f) => execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height:format_tags', '-of', 'json', f]).toString();
const IID = 'm0000001';
const OLD = 'aaaaaaaaaaaa';

let dir, pics;
before(() => {
  dir = mkdtempSync(join(tmpdir(), 'kartw-'));
  const p = (n, ...a) => (ff('-f', 'lavfi', '-i', 'testsrc=s=400x600:d=1', '-frames:v', '1', ...a, join(dir, n)), readFileSync(join(dir, n)));
  pics = { jpg: p('a.jpg'), png: p('a.png'), webp: p('a.webp'), big: (ff('-f', 'lavfi', '-i', 'testsrc=s=4000x3000:d=1', '-frames:v', '1', join(dir, 'b.jpg')), readFileSync(join(dir, 'b.jpg'))) };
  // a phone picture: stored sideways, with an EXIF orientation of 6 (turn right)
  const ex = Buffer.from('45786966000049492a0008000000010012010300010000000600000000000000', 'hex');
  const sideways = Buffer.concat([pics.jpg.subarray(0, 2), Buffer.from([0xff, 0xe1, 0, ex.length + 2]), ex, pics.jpg.subarray(2)]);
  pics.phone = sideways;
  // Pictures whose header lies. The size in the header is small, and the frame that is decoded is 9000 x 9000.
  const huge = (n, ...a) => (ff('-f', 'lavfi', '-i', 'color=c=red:s=9000x9000', '-frames:v', '1', ...a, join(dir, n)), readFileSync(join(dir, n)));
  const j = huge('huge.jpg');
  let at = 2;
  while (j[at + 1] !== 0xc0 && j[at + 1] !== 0xc2) at += 2 + j.readUInt16BE(at + 2);
  const sof = Buffer.from(j.subarray(at, at + 2 + j.readUInt16BE(at + 2)));
  sof.writeUInt16BE(100, 5);
  sof.writeUInt16BE(100, 7);
  pics.lieJpeg = Buffer.concat([j.subarray(0, 2), sof, j.subarray(2)]); // a small first frame header, then the real one
  const wp = huge('huge.webp', '-c:v', 'libwebp').subarray(12);
  const x = Buffer.alloc(18);
  x.write('VP8X', 0, 'latin1');
  x.writeUInt32LE(10, 4);
  x.writeUIntLE(99, 12, 3);
  x.writeUIntLE(99, 15, 3);
  const all = Buffer.concat([Buffer.from('WEBP'), x, wp]);
  const hd = Buffer.alloc(8);
  hd.write('RIFF', 0, 'latin1');
  hd.writeUInt32LE(all.length, 4);
  pics.lieWebp = Buffer.concat([hd, all]); // a canvas of 100 x 100 over a picture of 9000 x 9000
});
after(() => rmSync(dir, { recursive: true, force: true }));

const body = (b, headers = {}) => Object.assign(Readable.from([b]), { headers });

function world(over = {}) {
  const data = mkdtempSync(join(dir, 'd-'));
  const db = testDb();
  const ctx = makeCtx({ items: [item(IID)] });
  const edits = {};
  const scanned = (id) => ({ id, kind: 'movie', title: 'Harbor', year: 2001, art: { poster: OLD } });
  Object.assign(ctx, { config: { data }, db, log() {} });
  ctx.ship.name = '~fed';
  ctx.ship.scry = async (p) => {
    if (ctx.deaf) throw new Error('down');
    if (p === '/catalog' && ctx.empty) return { items: [], edits: {} };
    if (p === '/catalog') return { items: Object.keys(over.items ?? { [IID]: 1 }).map(scanned), edits };
    const m = /^\/item\/(.+)$/.exec(p);
    if (m && (over.items ?? { [IID]: 1 })[m[1]]) return { scanned: scanned(m[1]), edit: { art: edits[m[1]]?.art ?? {} } };
    throw Object.assign(new Error('x'), { status: 404 });
  };
  ctx.ship.poke = async (a) => {
    if (ctx.nack) throw new Error('nack');
    ctx.pokes.push(a);
    const { iid, kind, tag } = a.art;
    edits[iid] = { art: { ...edits[iid]?.art } };
    if (tag) edits[iid].art[kind] = tag; else delete edits[iid].art[kind];
    if (ctx.lost) { if (ctx.deafen) ctx.deaf = true; throw new Error('the answer was lost'); } // the ship has it, the gateway does not hear
  };
  const tmdb = over.tmdb ?? { on: false };
  ctx.art = new Art({ db, dataDir: data, tmdb });
  if (over.scan) ctx.scanner = over.scan;
  const routes = artwork(ctx);
  const run = (method, url, { req = body(Buffer.alloc(0)), params, query = new URLSearchParams(), b = {}, res = {} } = {}) => {
    for (const [m, pattern, need, fn] of routes) {
      const names = [];
      const hit = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, n) => (names.push(n), '([^/]+)')) + '$').exec(url);
      if (m === method && hit) return fn({ req, res, params: Object.fromEntries(names.map((n, i) => [n, hit[i + 1]])), query, body: b, who: { pid: 'owner', owner: true } });
    }
    throw new Error('no route ' + url);
  };
  const call = async (...a) => { try { return { status: 200, body: await run(...a) }; } catch (e) { if (!e.status) throw e; return { status: e.status, error: e.error }; } };
  const files = (sub) => { try { return readdirSync(join(data, 'custom', sub)); } catch { return []; } };
  return { ctx, data, db, edits, routes, run, call, files, up: (kind, b, h) => call('PUT', `/api/admin/items/${IID}/art/${kind}`, { req: body(b, h) }), custom: ctx.custom };
}

test('every route is for the owner only', () => {
  const w = world();
  assert.ok(w.routes.length >= 6);
  for (const r of w.routes) assert.equal(r[2], 'owner');
});

test('the type is read from the bytes: jpeg, png and webp are re-encoded to a small jpeg without metadata', async () => {
  for (const [name, hdr] of [['jpg', { 'content-type': 'text/html' }], ['png', {}], ['webp', { 'content-type': 'image/svg+xml' }], ['big', {}]]) {
    const w = world();
    const r = await w.up('poster', pics[name], hdr);
    assert.equal(r.status, 200, name);
    assert.match(r.body.tag, /^[0-9a-f]{12}$/);
    const out = join(w.data, 'custom', 'art', r.body.tag + '.jpg');
    assert.equal(sniff(readFileSync(out)).type, 'jpeg');
    const j = JSON.parse(dims(out));
    assert.ok(j.streams[0].width <= 2000 && j.streams[0].height <= 3000);
    assert.equal(j.format.tags, undefined);
    assert.deepEqual(w.ctx.pokes, [{ art: { iid: IID, kind: 'poster', tag: r.body.tag } }]);
    assert.deepEqual(w.files('art'), [r.body.tag + '.jpg']);
    assert.deepEqual(w.files('tmp'), []);
  }
});

test('a phone picture with an EXIF turn comes out upright and the location is gone', async () => {
  const w = world();
  const r = await w.up('poster', pics.phone);
  const j = JSON.parse(dims(join(w.data, 'custom', 'art', r.body.tag + '.jpg')));
  assert.deepEqual([j.streams[0].width, j.streams[0].height], [600, 400]); // 400x600 turned right
  assert.equal(readFileSync(join(w.data, 'custom', 'art', r.body.tag + '.jpg')).includes('Exif'), false);
});

test('the clear parts of a PNG are laid on a plain dark colour and the rest is kept', async () => {
  const w = world();
  ff('-f', 'lavfi', '-i', 'color=c=white:s=300x450,format=rgba,drawbox=x=50:y=100:w=200:h=250:color=red:t=fill', '-vf',
    "geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(between(X,50,250)*between(Y,100,350),255,0)'", '-frames:v', '1', join(dir, 'clear.png'));
  const tag = (await w.up('poster', readFileSync(join(dir, 'clear.png')))).body.tag;
  const out = join(w.data, 'custom', 'art', tag + '.jpg');
  const px = (x, y) => [...ff('-i', out, '-vf', `crop=2:2:${x}:${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-')].slice(0, 3);
  const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 8);
  assert.ok(near(px(10, 10), [42, 47, 61]), 'clear corner ' + px(10, 10)); // not white, and not black
  assert.ok(near(px(150, 225), [255, 0, 0]), 'solid part ' + px(150, 225));
  // a picture without clear parts keeps its colours
  const plain = (await w.up('poster', pics.png)).body.tag;
  assert.notEqual(plain, tag);
});

test('a backdrop may be wider than a poster', async () => {
  const w = world();
  const r = await w.up('backdrop', pics.big);
  const j = JSON.parse(dims(join(w.data, 'custom', 'art', r.body.tag + '.jpg')));
  assert.deepEqual([j.streams[0].width, j.streams[0].height], [2880, 2160]);
});

const png = (w, h) => { const b = Buffer.from(pics.png); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; };
const bad = {
  svg: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
  html: Buffer.from('<html><body>hi</body></html>'),
  junk: Buffer.from('not a picture at all, just words'),
  playlist: Buffer.from('#EXTM3U\n#EXTINF:1,\nfile:///etc/passwd\n'),
  'jpeg magic, junk after': Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx')]),
  truncated: pics.png.subarray(0, 60),
  empty: Buffer.alloc(0),
};
test('anything else is refused and leaves no file and no poke', async () => {
  const w = world();
  for (const [name, b] of Object.entries({ ...bad, 'side over 12000': png(12001, 10), 'over 50 million pixels': png(9000, 9000), 'zero side': png(0, 10) })) {
    const r = await w.up('poster', b, { 'content-type': 'image/png' });
    assert.equal(r.status, 400, name);
    assert.equal(r.error, 'bad-picture', name);
  }
  assert.deepEqual(w.ctx.pokes, []);
  assert.deepEqual(w.files('art'), []);
  assert.deepEqual(w.files('tmp'), []);
});

test('the size limit is enforced while the body is read', async () => {
  const w = world();
  let sent = 0;
  const req = Object.assign(Readable.from((async function* () { for (let i = 0; i < 100; i++) { sent++; yield Buffer.alloc(1 << 20); } })()), { headers: {} });
  const r = await w.call('PUT', `/api/admin/items/${IID}/art/poster`, { req });
  assert.equal(r.status, 413);
  assert.ok(sent <= 22, `read ${sent} MB`);
  assert.deepEqual(w.files('tmp'), []);
  assert.equal((await w.up('poster', pics.png, { 'content-length': String(21 << 20) })).status, 413);
});

test('a refused poke leaves the old picture, and no new file', async () => {
  const w = world();
  assert.equal((await w.up('poster', pics.png)).status, 200);
  const first = w.files('art');
  w.ctx.nack = true;
  const r = await w.up('poster', pics.webp);
  assert.deepEqual([r.status, r.error], [409, 'unclear']); // it is not said to be refused, because that is not known
  assert.equal(w.files('art').length, 2); // the file stays: a sweep takes it when no edit names it
  assert.deepEqual(w.files('tmp'), []);
  assert.equal((await w.up('poster', pics.png)).status, 200); // the ship already has this one, so a lost answer does not matter
  assert.ok(w.files('art').includes(first[0]));
  assert.equal(w.edits[IID].art.poster, first[0].slice(0, 12)); // the old picture is still the edit
});

test('when the ship took the change and its answer was lost, the picture is not deleted and the owner is not told it was refused', async () => {
  const w = world();
  w.ctx.lost = true;
  const r = await w.up('poster', pics.png);
  const tag = w.edits[IID].art.poster;
  assert.ok(tag);
  assert.equal(r.status, 200); // the ship has it, so it is done
  assert.deepEqual(w.files('art'), [tag + '.jpg']);
  // the ship cannot be asked afterwards: nothing is known, and it says so
  w.ctx.deafen = true;
  const u = await w.up('poster', pics.webp);
  assert.deepEqual([u.status, u.error], [409, 'unclear']);
  assert.equal(w.files('art').length, 2);
  w.ctx.deaf = false;
  w.ctx.lost = false;
  const d = await w.call('DELETE', `/api/admin/items/${IID}/art/poster`);
  assert.equal(d.status, 200);
  assert.equal(w.edits[IID].art.poster, undefined);
});

test('a TMDB choice whose answer was lost keeps its small file', async () => {
  const w = world({ tmdb: tmdb() });
  w.ctx.lost = true;
  w.ctx.deaf = false;
  const r = await w.call('POST', base() + '/pick', { b: { path: '/p2.jpg' } });
  assert.equal(r.status, 200);
  assert.deepEqual(w.files('art'), [w.edits[IID].art.poster + '.tmdb']);
  w.ctx.nack = true;
  w.ctx.lost = false;
  const n = await w.call('POST', base() + '/pick', { b: { path: '/p1.jpg' } });
  assert.deepEqual([n.status, n.error], [409, 'unclear']);
  assert.equal(w.files('art').length, 2);
});

test('a kind, an item or a body that does not fit is refused', async () => {
  const w = world();
  assert.equal((await w.call('PUT', `/api/admin/items/${IID}/art/logo`, { req: body(pics.png) })).status, 404);
  assert.equal((await w.call('PUT', '/api/admin/items/zzzzzzzz/art/poster', { req: body(pics.png) })).status, 404);
  assert.equal((await w.call('PUT', '/api/admin/items/..%2f..%2fx/art/poster', { req: body(pics.png) })).status, 404);
  assert.deepEqual(w.files('art'), []);
});

test('going back removes the picture unless another item uses it', async () => {
  const w = world({ items: { [IID]: 1, m0000002: 1 } });
  const a = (await w.up('poster', pics.png)).body.tag;
  await w.call('PUT', '/api/admin/items/m0000002/art/backdrop', { req: body(pics.png) });
  assert.equal(w.edits.m0000002.art.backdrop, a); // the same file, the same tag
  // the sweep keeps young files, so look at it through a Custom without the grace
  const { Custom } = await import('../custom.js');
  const c = new Custom({ dataDir: w.data, scry: (p) => w.ctx.ship.scry(p), grace: 0 });
  assert.equal((await w.call('DELETE', `/api/admin/items/${IID}/art/poster`)).status, 200);
  assert.equal(await c.sweep(), 0);
  assert.deepEqual(w.files('art'), [a + '.jpg']);
  delete w.edits.m0000002.art.backdrop;
  assert.equal(await c.sweep(), 1);
  assert.deepEqual(w.files('art'), []);
});

test('a sweep keeps what an edit names, drops pictures of gone items, and does nothing blind', async () => {
  const { Custom } = await import('../custom.js');
  const w = world();
  const keep = (await w.up('poster', pics.png)).body.tag;
  const lone = (await w.up('backdrop', pics.webp)).body.tag;
  delete w.edits[IID].art.backdrop; // as when the agent drops the edit of a deleted item
  const c = (grace) => new Custom({ dataDir: w.data, scry: (p) => w.ctx.ship.scry(p), grace });
  assert.equal(await c(60_000).sweep(), 0); // too young: its poke may not be back yet
  w.ctx.deaf = true;
  assert.equal(await c(0).sweep(), 0); // the agent cannot be asked
  w.ctx.deaf = false;
  assert.equal(await c(0).sweep(), 1);
  assert.deepEqual(w.files('art'), [keep + '.jpg']);
  assert.ok(lone);
  // old temporary files go, young ones stay
  writeFileSync(join(w.data, 'custom', 'tmp', 'old.in'), 'x');
  const t = Date.now() / 1000 - 7200;
  utimesSync(join(w.data, 'custom', 'tmp', 'old.in'), t, t);
  writeFileSync(join(w.data, 'custom', 'tmp', 'new.in'), 'x');
  await c(0).sweep();
  assert.deepEqual(w.files('tmp'), ['new.in']);
});

test('the chosen picture and all its sizes survive a rescan, a new TMDB picture and a restart', async () => {
  const w = world();
  const tag = (await w.up('poster', pics.png)).body.tag;
  for (const n of [160, 400, 4000]) assert.ok(await w.ctx.art.scaled(tag, n), `width ${n}`);
  // a rescan rewrites the art table with the found picture, a new TMDB row gives a new found tag, and a prune follows
  w.db.prepare('INSERT INTO art VALUES (?, ?, ?, ?)').run(IID, 'poster', 'bbbbbbbbbbbb', join(dir, 'a.jpg'));
  w.db.prepare("UPDATE art SET tag = 'cccccccccccc' WHERE iid = ?").run(IID);
  await w.ctx.art.prune();
  assert.equal(await w.ctx.art.file(tag), join(w.data, 'custom', 'art', tag + '.jpg'));
  assert.equal(readdirSync(join(w.data, 'cache', 'img')).filter((n) => n.startsWith(tag)).length, 3); // widths 160, 480 and 1920
  // a restart on an empty database: the tag is found from the files
  const again = new Art({ db: testDb(), dataDir: w.data });
  assert.equal(await again.file(tag), join(w.data, 'custom', 'art', tag + '.jpg'));
  assert.ok(await again.scaled(tag, 320));
  assert.equal(w.edits[IID].art.poster, tag);
});

test('a new picture has a new address at every size, and the found one is still there', async () => {
  const w = world();
  w.db.prepare('INSERT INTO art VALUES (?, ?, ?, ?)').run(IID, 'poster', OLD, join(dir, 'a.jpg'));
  const a = (await w.up('poster', pics.png)).body.tag;
  const b = (await w.up('poster', pics.webp)).body.tag;
  assert.notEqual(a, b);
  for (const x of WIDTHS) {
    const [fa, fb, fo] = [await w.ctx.art.scaled(a, x), await w.ctx.art.scaled(b, x), await w.ctx.art.scaled(OLD, x)];
    assert.ok(fa && fb && fo);
    assert.equal(new Set([fa, fb, fo]).size, 3, `width ${x}`);
  }
  await w.call('DELETE', `/api/admin/items/${IID}/art/poster`);
  assert.equal(w.edits[IID].art.poster, undefined);
});

test('a title that a profile may not see does not give up its picture', async () => {
  const w = world();
  const tag = (await w.up('poster', pics.png)).body.tag;
  const ctx = makeCtx({ items: [item(IID, { art: { poster: tag } })], visible: { owner: new Set([`~fed:${IID}`]), kid: new Set() }, profiles: { owner: { owner: true }, kid: {} } });
  ctx.art = w.ctx.art;
  ctx.sendFile = async (req, res, path, type) => { res.sent = [path, type]; };
  const res = { setHeader() {} };
  const run = (who) => browse(ctx).find((r) => r[1] === '/api/art/:ref/:kind/:tag')[3]({ req: {}, res, who, params: { ref: `~fed:${IID}`, kind: 'poster', tag }, query: new URLSearchParams() });
  await run({ pid: 'owner', owner: true });
  assert.deepEqual(res.sent, [join(w.data, 'custom', 'art', tag + '.jpg'), 'image/jpeg']);
  await assert.rejects(run({ pid: 'kid' }), { status: 404 });
});

// ---- TMDB

const jpeg = () => pics.jpg;
function tmdb(over = {}) {
  const t = {
    on: true, asked: 0,
    title: () => ({ id: 77 }),
    images: async () => { t.asked++; return { posters: [{ path: '/p1.jpg', w: 1, h: 2, lang: 'en' }, { path: '/p2.jpg', w: 1, h: 2, lang: null }], backdrops: [{ path: '/b1.jpg', w: 2, h: 1, lang: null }] }; },
    image: async (p) => { if (!/^tmdb:w\d+\/[a-z0-9]+\.jpg$/.test(p)) throw new Error('no'); return jpeg(); },
    art: (path, size, at) => ({ tag: createHash('sha256').update(`${size}${path}|${Math.floor(at / 5.184e9)}`).digest('hex').slice(0, 12), path: `tmdb:${size}${path}` }),
    ...over,
  };
  return t;
}
const base = (k = 'poster') => `/api/admin/items/${IID}/art/${k}`;

test('without a TMDB key the chooser offers nothing but the upload', async () => {
  const w = world();
  assert.deepEqual((await w.call('GET', base() + '/choices')).body, { on: false, choices: [] });
  assert.equal((await w.call('POST', base() + '/pick', { b: { path: '/p1.jpg' } })).status, 400);
  assert.deepEqual(w.files('art'), []);
});

test('only a path that TMDB listed for this title can be chosen, and the choice is stored as a small file', async () => {
  const t = tmdb();
  const w = world({ tmdb: t });
  const c = (await w.call('GET', base() + '/choices')).body;
  assert.equal(c.on, true);
  assert.deepEqual(c.choices.map((x) => x.path), ['/p1.jpg', '/p2.jpg']);
  assert.deepEqual((await w.call('GET', base('backdrop') + '/choices')).body.choices.map((x) => x.path), ['/b1.jpg']);
  for (const path of ['/p3.jpg', '/b1.jpg', 'https://evil.example/p1.jpg', '/../p1.jpg', '/p1.jpg?x=1', 5, null]) {
    assert.equal((await w.call('POST', base() + '/pick', { b: { path } })).status, 400, String(path));
  }
  assert.equal((await w.call('GET', base() + '/choices/preview', { query: new URLSearchParams({ path: 'http://evil.example/x.jpg' }) })).status, 400);
  assert.deepEqual(w.files('art'), []);
  const r = await w.call('POST', base() + '/pick', { b: { path: '/p2.jpg' } });
  assert.equal(r.status, 200);
  assert.deepEqual(w.files('art'), [r.body.tag + '.tmdb']);
  assert.equal(w.edits[IID].art.poster, r.body.tag);
  const out = await w.ctx.art.file(r.body.tag);
  assert.equal(out, join(w.data, 'art', r.body.tag + '.jpg'));
  assert.equal(sniff(readFileSync(out)).type, 'jpeg');
  // a restart keeps it, and a prune does not take its copy
  await w.ctx.art.prune();
  assert.ok(existsSync(out));
  const res = { writeHead(s, h) { this.s = s; this.h = h; }, end(b) { this.b = b; } };
  await w.run('GET', base() + '/choices/preview', { query: new URLSearchParams({ path: '/p1.jpg' }), res });
  assert.equal(res.h['content-type'], 'image/jpeg');
  assert.ok(res.b.length > 100);
});

test('a TMDB picture that cannot be fetched is not chosen', async () => {
  const w = world({ tmdb: tmdb({ image: async () => { throw new Error('down'); } }) });
  assert.equal((await w.call('POST', base() + '/pick', { b: { path: '/p1.jpg' } })).status, 502);
  assert.deepEqual(w.files('art'), []);
  assert.deepEqual(w.ctx.pokes, []);
});

const DAYS = 86_400_000;
const setAge = (w, tag, days) => {
  const f = join(w.data, 'custom', 'art', tag + '.tmdb');
  writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), at: Date.now() - days * DAYS }));
};

test('a TMDB choice is asked for again after three months, and renewed while TMDB still has it', async () => {
  const t = tmdb();
  const w = world({ tmdb: t });
  const old = (await w.call('POST', base() + '/pick', { b: { path: '/p2.jpg' } })).body.tag;
  assert.deepEqual(JSON.parse(readFileSync(join(w.data, 'custom', 'art', old + '.tmdb'), 'utf8')).id, 77); // the title is kept with it
  // the clock of the gateway is 100 days on
  const { Custom } = await import('../custom.js');
  const later = new Custom({ dataDir: w.data, scry: (p) => w.ctx.ship.scry(p), now: () => Date.now() + 100 * DAYS });
  const go = (list, bytes = async () => {}, c = later) => c.refresh(async (_i, _k, pick) => (pick.id === 77 ? list : null), t.art, bytes, async () => {});
  assert.deepEqual(await go([{ path: '/p2.jpg' }], undefined, w.custom), []); // too young
  const [again] = await go([{ path: '/p2.jpg' }]);
  assert.equal(again.kind, 'poster');
  assert.notEqual(again.tag, old);
  assert.ok(existsSync(join(w.data, 'custom', 'art', again.tag + '.tmdb')));
  // the list holds only the best, so a picture that is not in it is asked for by itself, and renewed when it is there
  assert.equal((await go([{ path: '/p9.jpg' }]))[0].tag !== null, true);
});

test('a choice by hand is never dropped for lack of an answer, and ends only when TMDB says the picture is gone', async () => {
  const t = tmdb();
  const w = world({ tmdb: t });
  const old = (await w.call('POST', base() + '/pick', { b: { path: '/p2.jpg' } })).body.tag;
  const forgot = [];
  const go = (list, bytes = async () => { throw new Error('no such picture'); }) => w.custom.refresh(async () => list, t.art, bytes, async (x) => forgot.push(x));
  for (const days of [100, 160, 400]) {
    setAge(w, old, days);
    assert.deepEqual(await go(null), [], `lookup off, ${days} days`); // images() null: lookup off or no answer
    assert.deepEqual(await w.custom.refresh(async () => { throw new Error('down'); }, t.art, async () => {}, async () => {}), []);
    // TMDB answers, the list lacks it, and the file's answer is a failure that is not "no such picture"
    assert.deepEqual(await go([{ path: '/p9.jpg' }], async () => { throw new Error('TMDB does not answer'); }), []);
  }
  assert.deepEqual(forgot, [old, old, old, old]); // only the bytes go, and only once they are old (160 and 400 days)
  assert.equal(w.edits[IID].art.poster, old);
  // TMDB answers and says it is gone
  const [end] = await go([{ path: '/p9.jpg' }]);
  assert.deepEqual(end, { iid: IID, kind: 'poster', from: old, tag: null, title: 'Harbor' });
});

test('the found picture shows while the chosen one cannot be had, and the chosen one comes back', async () => {
  const t = tmdb();
  const w = world({ tmdb: t });
  w.db.prepare('INSERT INTO art VALUES (?, ?, ?, ?)').run(IID, 'poster', OLD, join(dir, 'a.jpg'));
  const tag = (await w.call('POST', base() + '/pick', { b: { path: '/p2.jpg' } })).body.tag;
  const down = new Art({ db: w.db, dataDir: w.data, tmdb: { ...t, image: async () => { throw new Error('down'); } } });
  w.ctx.art = down;
  assert.equal(await down.file(tag), null);
  assert.equal(await w.ctx.artFallback(IID, 'poster', tag), join(dir, 'a.jpg'));
  assert.equal(await w.ctx.artFallback(IID, 'poster', 'eeeeeeeeeeee'), null); // not the tag that the edit names
  assert.equal(w.edits[IID].art.poster, tag); // the choice itself is still the edit
  const back = new Art({ db: w.db, dataDir: w.data, tmdb: t });
  assert.equal(await back.file(tag), join(w.data, 'art', tag + '.jpg'));
});

test('after the time TMDB allows, the bytes of a TMDB choice are not shown and are removed', async () => {
  const w = world({ tmdb: tmdb() });
  w.db.prepare('INSERT INTO art VALUES (?, ?, ?, ?)').run(IID, 'poster', OLD, join(dir, 'a.jpg'));
  const tag = (await w.call('POST', base() + '/pick', { b: { path: '/p2.jpg' } })).body.tag;
  const out = await w.ctx.art.file(tag);
  assert.ok(await w.ctx.art.scaled(tag, 300));
  setAge(w, tag, 151);
  const fresh = new Art({ db: w.db, dataDir: w.data, tmdb: tmdb() });
  assert.equal(await fresh.file(tag), null); // the copy is still there, and still not shown
  assert.ok(existsSync(out));
  await fresh.forget(tag);
  assert.equal(existsSync(out), false);
  assert.deepEqual(readdirSync(join(w.data, 'cache', 'img')).filter((n) => n.startsWith(tag)), []);
  assert.equal(w.edits[IID].art.poster, tag);
});

test('a choice that TMDB ended is shown to the owner, until another picture is chosen', async () => {
  const t = tmdb();
  const w = world({ tmdb: t });
  const tag = (await w.call('POST', base() + '/pick', { b: { path: '/p2.jpg' } })).body.tag;
  w.ctx.pokes.length = 0;
  // lookup off: nothing happens to the choice
  t.on = false;
  setAge(w, tag, 100);
  await w.ctx.artUpkeep(true);
  assert.deepEqual(w.ctx.pokes, []);
  assert.deepEqual((await w.call('GET', '/api/admin/art/problems')).body.ended, []);
  // TMDB answers, and the picture is not in its list and not on its server
  t.on = true;
  t.images = async () => ({ posters: [{ path: '/p1.jpg' }], backdrops: [] });
  t.image = async () => { throw new Error('no such picture'); };
  await w.ctx.artUpkeep(true);
  assert.deepEqual(w.ctx.pokes.map((p) => p.art), [{ iid: IID, kind: 'poster', tag: null }]);
  const p = (await w.call('GET', '/api/admin/art/problems')).body;
  assert.deepEqual(p.ended.map(({ iid, kind, title }) => ({ iid, kind, title })), [{ iid: IID, kind: 'poster', title: 'Harbor' }]);
  assert.equal(w.edits[IID].art.poster, undefined);
  // the owner chooses another picture and the notice goes
  assert.equal((await w.up('poster', pics.png)).status, 200);
  assert.deepEqual((await w.call('GET', '/api/admin/art/problems')).body.ended, []);
});

test('files that an edit names and that are gone are listed', async () => {
  const w = world();
  w.edits[IID] = { art: { poster: 'dddddddddddd' } };
  assert.deepEqual(await w.custom.missing(), [{ iid: IID, kind: 'poster', tag: 'dddddddddddd', title: 'Harbor' }]);
});

test('over http: the owner only, with the header, and the body is not parsed as JSON', async (t) => {
  const w = world();
  let who = { pid: 'owner', owner: true, device: { owner: true } };
  const ctx = { ...w.ctx, config: { ...w.ctx.config, port: 0, host: '127.0.0.1' }, auth: { who: () => who } };
  const server = serve(ctx, w.routes);
  t.after(() => server.close());
  await new Promise((r) => server.once('listening', r));
  const url = `http://127.0.0.1:${server.address().port}/api/admin/items/${IID}/art/poster`;
  const put = (h = { 'x-kinora': '1' }) => fetch(url, { method: 'PUT', headers: h, body: pics.png });
  assert.equal((await put({})).status, 403);
  who = { pid: 'kid', owner: false, device: { owner: false } };
  assert.equal((await put()).status, 403);
  who = { pid: 'owner', owner: true, device: { owner: true } };
  const r = await put({ 'x-kinora': '1', 'content-type': 'text/html' });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type').startsWith('application/json'), true);
  assert.equal((await fetch(url, { method: 'PUT', headers: { 'x-kinora': '1' }, body: Buffer.alloc(21 << 20) })).status, 413);
  assert.equal(w.files('art').length, 1);
});

// ---- the review of the first version

test('a catalog without items, or with no edits, cannot clear the pictures; a picture goes to the trash first and comes back', async () => {
  const { Custom } = await import('../custom.js');
  const w = world();
  const tag = (await w.up('poster', pics.png)).body.tag;
  const c = (grace = 0, now = Date.now) => new Custom({ dataDir: w.data, scry: (p) => w.ctx.ship.scry(p), grace, now });
  w.ctx.empty = true; // a catalog of the right shape that holds nothing
  assert.equal(await c().sweep(), 0);
  assert.deepEqual(w.files('art'), [tag + '.jpg']);
  w.ctx.empty = false;
  // the edits are gone but the items are there: the file is moved, not deleted
  const edit = w.edits[IID];
  w.edits[IID] = { art: {} };
  assert.equal(await c().sweep(), 1);
  assert.deepEqual([w.files('art'), w.files('trash')], [[], [tag + '.jpg']]);
  // an edit that names it again brings it back by itself
  w.edits[IID] = edit;
  await c().sweep();
  assert.deepEqual([w.files('art'), w.files('trash')], [[tag + '.jpg'], []]);
  // not named: it stays in the trash for 30 days and is then deleted
  w.edits[IID] = { art: {} };
  await c().sweep();
  await c(0, () => Date.now() + 29 * DAYS).sweep();
  assert.deepEqual(w.files('trash'), [tag + '.jpg']);
  await c(0, () => Date.now() + 31 * DAYS).sweep();
  assert.deepEqual([w.files('art'), w.files('trash')], [[], []]);
});

test('a header that lies about the size does not get the picture decoded at full size', async () => {
  const w = world();
  for (const name of ['lieJpeg', 'lieWebp']) {
    assert.ok(sniff(pics[name]).w <= 100, name + ' says it is small');
    const r = await w.up('poster', pics[name]);
    assert.deepEqual([r.status, r.error], [400, 'bad-picture'], name);
  }
  assert.deepEqual(w.files('art'), []);
  assert.deepEqual(w.ctx.pokes, []);
});

test('an upload that cannot make its folders does not lock the others', async () => {
  const w = world();
  writeFileSync(join(w.data, 'custom'), 'a file where the folder should be');
  for (let i = 0; i < 6; i++) await assert.rejects(w.up('poster', pics.png).then((r) => { if (r.status !== 200) throw new Error('x'); }));
  rmSync(join(w.data, 'custom'));
  assert.equal((await w.up('poster', pics.png)).status, 200);
});

test('one slow upload does not hold up another, and only a few can be open at once', async () => {
  const w = world();
  const stalled = () => {
    let go;
    const gate = new Promise((r) => { go = r; });
    const req = Object.assign(Readable.from((async function* () { yield pics.png.subarray(0, 100); await gate; yield pics.png.subarray(100); })()), { headers: {} });
    return { req, go };
  };
  const slow = stalled();
  const first = w.call('PUT', `/api/admin/items/${IID}/art/poster`, { req: slow.req });
  assert.equal((await w.up('backdrop', pics.webp)).status, 200); // done while the first is still arriving
  const more = [stalled(), stalled(), stalled()];
  const pending = more.map((s) => w.call('PUT', `/api/admin/items/${IID}/art/poster`, { req: s.req }));
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await w.up('poster', pics.png)).status, 429); // the fifth
  slow.go();
  more.forEach((s) => s.go());
  assert.equal((await first).status, 200);
  for (const p of pending) assert.equal((await p).status, 200);
});

test('a choice made while the renewal ran is not undone by it', async () => {
  const t = tmdb();
  const w = world({ tmdb: t });
  const old = (await w.call('POST', base() + '/pick', { b: { path: '/p2.jpg' } })).body.tag;
  setAge(w, old, 100);
  const mine = 'bbbbbbbbbbbb';
  const images = t.images;
  t.images = async (...a) => { const r = await images(...a); w.edits[IID].art.poster = mine; return r; }; // the owner chooses while TMDB answers
  w.ctx.pokes.length = 0;
  await w.ctx.artUpkeep(true);
  assert.deepEqual(w.ctx.pokes, []);
  assert.equal(w.edits[IID].art.poster, mine);
});

test('a choice is not ended when TMDB was not asked: no id, or the title is not known', async () => {
  const t = tmdb();
  const w = world({ tmdb: t });
  const asked = [];
  t.images = async (...a) => { asked.push(a); return { posters: [], backdrops: [] }; };
  t.image = async () => { throw new Error('no such picture'); };
  // saved without the id of the title
  const tag = 'cccccccccccc';
  await w.custom.putTmdb('tmdb:w780/p2.jpg', tag, async () => {}, { kind: 'movie', id: null });
  w.edits[IID] = { art: { poster: tag } };
  setAge(w, tag, 200);
  w.ctx.pokes.length = 0;
  await w.ctx.artUpkeep(true);
  assert.deepEqual([w.ctx.pokes, asked], [[], []]);
  assert.equal(w.edits[IID].art.poster, tag);
  // with an id, but an item that the agent does not have
  const gone = 'dddddddddddd';
  await w.custom.putTmdb('tmdb:w780/p2.jpg', gone, async () => {}, { kind: 'movie', id: 77 });
  w.edits.zzzzzzzz = { art: { poster: gone } };
  setAge(w, gone, 200);
  t.images = async (...a) => { asked.push(a); return null; }; // and TMDB cannot say
  await w.ctx.artUpkeep(true);
  assert.deepEqual(w.ctx.pokes, []);
  assert.equal(w.edits.zzzzzzzz.art.poster, gone);
});

test('a picture file that is gone shows the found picture, and is listed for the owner', async () => {
  const w = world();
  w.db.prepare('INSERT INTO art VALUES (?, ?, ?, ?)').run(IID, 'poster', OLD, join(dir, 'a.jpg'));
  const tag = (await w.up('poster', pics.png)).body.tag;
  rmSync(join(w.data, 'custom', 'art', tag + '.jpg'));
  rmSync(join(w.data, 'art', tag + '.jpg'), { force: true });
  const ctx = makeCtx({ items: [item(IID, { art: { poster: tag } })], visible: { owner: new Set([`~fed:${IID}`]) }, profiles: { owner: { owner: true } } });
  ctx.art = new Art({ db: w.db, dataDir: w.data });
  ctx.artFallback = w.ctx.artFallback;
  ctx.sendFile = async (req, res, path, type) => { res.sent = [path, type]; };
  const res = { setHeader(k, v) { this[k] = v; } };
  await browse(ctx).find((r) => r[1] === '/api/art/:ref/:kind/:tag')[3]({ req: {}, res, who: { pid: 'owner', owner: true }, params: { ref: `~fed:${IID}`, kind: 'poster', tag }, query: new URLSearchParams() });
  assert.deepEqual(res.sent, [join(dir, 'a.jpg'), 'image/jpeg']);
  assert.equal(res['Cache-Control'], 'private, max-age=60');
  assert.deepEqual((await w.call('GET', '/api/admin/art/problems')).body.missing.map((m) => m.tag), [tag]);
});

test('after a start, the first scan that sees a whole catalog brings back a picture that is wrongly in the trash', async () => {
  const on = [];
  const w = world({ scan: { on: (_e, f) => on.push(f) } });
  const tag = (await w.up('poster', pics.png)).body.tag;
  mkdirSync(join(w.data, 'custom', 'trash'), { recursive: true });
  renameSync(join(w.data, 'custom', 'art', tag + '.jpg'), join(w.data, 'custom', 'trash', tag + '.jpg'));
  w.ctx.deaf = true; // the ship is not up yet at the first scan
  await on[0]({ running: false });
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(w.files('art'), []);
  w.ctx.deaf = false;
  await on[0]({ running: false }); // minutes later, not a day
  for (let i = 0; i < 50 && !w.custom.swept; i++) await new Promise((r) => setTimeout(r, 50)); // the handler does not return its work
  assert.deepEqual([w.files('art'), w.files('trash')], [[tag + '.jpg'], []]);
});
