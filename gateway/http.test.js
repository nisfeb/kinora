import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readdirSync, truncateSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { HttpError, sendFile, serve } from './http.js';
import { Unavailable } from './ship.js';

const WHO = {
  dev: { device: { id: 'd1' }, owner: false, pid: null },
  kid: { device: { id: 'd2' }, owner: false, pid: 'kid' },
  boss: { device: { id: 'd3' }, owner: true, pid: 'owner' },
};

async function rig(t, extraRoutes = [], cfg = {}) {
  const root = mkdtempSync(join(tmpdir(), 'khttp-'));
  const dist = join(root, 'dist');
  mkdirSync(join(dist, 'assets'), { recursive: true });
  writeFileSync(join(dist, 'index.html'), '<!doctype html><title>k</title>');
  writeFileSync(join(dist, 'app.js'), 'console.log(1)');
  writeFileSync(join(dist, 'assets', 'a-1234.js'), 'x');
  writeFileSync(join(root, 'secret.txt'), 'secret');
  symlinkSync(join(root, 'secret.txt'), join(dist, 'link.txt'));
  const file = join(root, 'f.bin');
  writeFileSync(file, Buffer.from(Array.from({ length: 100 }, (_, i) => i)));
  writeFileSync(join(root, 'empty.bin'), '');
  writeFileSync(join(root, 'big.bin'), '');
  truncateSync(join(root, 'big.bin'), 256 << 20);
  const said = [];
  const ctx = {
    config: { port: 0, host: '127.0.0.1', ...cfg }, dist, log: (...a) => said.push(a),
    auth: { who: (req) => WHO[/kinora=(\w+)/.exec(req.headers.cookie ?? '')?.[1]] ?? null },
  };
  const routes = [
    ['GET', '/api/echo/:ref', 'none', ({ params, query }) => ({ params, query: Object.fromEntries(query), many: query.getAll('a') })],
    ['GET', '/api/seg/:id/:n.m4s', 'none', ({ params }) => params],
    ['POST', '/api/post', 'none', ({ body }) => ({ body })],
    ['POST', '/api/play/:id/stop', 'device', ({ params }) => ({ stopped: params.id })],
    ['GET', '/api/dev', 'device', () => ({})],
    ['GET', '/api/prof', 'profile', () => ({})],
    ['GET', '/api/own', 'owner', () => ({})],
    ['GET', '/api/down', 'none', () => { throw new Unavailable(); }],
    ['GET', '/api/boom', 'none', () => { throw new Error('secret detail'); }],
    ['GET', '/api/teapot', 'none', () => { throw new HttpError(409, 'conflict', 'no'); }],
    ['GET', '/api/gone', 'none', () => { throw Object.assign(new HttpError(404, 'missing', 'no'), { refs: ['~fed:x'] }); }],
    ['GET', '/api/file', 'none', ({ req, res }) => sendFile(req, res, file, 'application/octet-stream')],
    ['GET', '/api/big', 'none', ({ req, res }) => sendFile(req, res, join(root, 'big.bin'), 'video/mp4')],
    ['GET', '/api/empty', 'none', ({ req, res }) => sendFile(req, res, join(root, 'empty.bin'), 'text/plain')],
    ['GET', '/api/nofile', 'none', ({ req, res }) => sendFile(req, res, join(root, 'gone'), 'text/plain')],
    ...extraRoutes,
  ];
  const server = serve(ctx, routes);
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const port = server.address().port;
  const call = (path, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    r.on('error', reject);
    r.end(body);
  });
  return { call, port, root, dist, file, said };
}
const j = (r) => JSON.parse(r.body.toString());
const POST = { method: 'POST', headers: { 'x-kinora': '1' } };

test('host check: addresses and plain names pass, public names fail', async (t) => {
  const { call, port } = await rig(t, [], { hosts: ['media.example.org'] });
  for (const host of [`127.0.0.1:${port}`, 'localhost', 'mediabox:8480', 'tv.local', '[::1]:80', 'media.example.org']) {
    assert.equal((await call('/api/echo/x', { headers: { host } })).status, 200, host);
  }
  for (const host of ['evil.com', 'evil.com:80', '127.0.0.1.evil.com', 'localhost.evil.com', 'a b', 'x/y']) {
    assert.equal((await call('/api/echo/x', { headers: { host } })).status, 403, host);
  }
});

test('origin check and the X-Kinora header', async (t) => {
  const { call, port } = await rig(t);
  const host = `127.0.0.1:${port}`;
  const ok = `http://${host}`;
  assert.equal((await call('/api/echo/x', { headers: { origin: ok } })).status, 200);
  assert.equal((await call('/api/echo/x', { headers: { origin: 'http://evil.com' } })).status, 403);
  assert.equal((await call('/api/echo/x', { headers: { origin: 'null' } })).status, 403);
  assert.equal((await call('/api/post', { method: 'POST' })).status, 403);
  assert.equal((await call('/api/post', { ...POST, headers: { 'x-kinora': '1', origin: 'http://evil.com' } })).status, 403);
  assert.equal((await call('/api/post', { ...POST, body: '{"a":1}' })).status, 200);
  // the beacon route: no header, but only with a same-origin Origin
  const cookie = 'kinora=dev';
  assert.equal((await call('/api/play/p1/stop', { method: 'POST', headers: { cookie, origin: ok } })).status, 200);
  assert.equal((await call('/api/play/p1/stop', { method: 'POST', headers: { cookie } })).status, 403);
  assert.equal((await call('/api/play/p1/stop', { method: 'POST', headers: { cookie, origin: 'http://evil.com' } })).status, 403);
});

test('routing, params, auth levels and errors', async (t) => {
  const { call } = await rig(t);
  const r = await call('/api/echo/~fed:k3m9x2ab?a=1&b=2');
  // a key sent twice is kept, as the browse route needs for label=
  assert.deepEqual(j(r), { params: { ref: '~fed:k3m9x2ab' }, query: { a: '1', b: '2' }, many: ['1'] });
  assert.deepEqual(j(await call('/api/echo/~fed:k3m9x2ab?a=1&a=2')).many, ['1', '2']);
  assert.equal(r.headers['content-type'], 'application/json; charset=utf-8');
  assert.deepEqual(j(await call('/api/seg/p1/12.m4s')), { id: 'p1', n: '12' });
  assert.equal((await call('/api/echo/%zz')).status, 400);
  assert.equal((await call('/api/nothing')).status, 404);
  assert.equal(j(await call('/api/nothing')).error, 'missing');
  assert.equal((await call('/api/dev')).status, 401);
  assert.equal((await call('/api/dev', { headers: { cookie: 'kinora=dev' } })).status, 200);
  assert.equal((await call('/api/prof', { headers: { cookie: 'kinora=dev' } })).status, 403);
  assert.equal((await call('/api/prof', { headers: { cookie: 'kinora=kid' } })).status, 200);
  assert.equal((await call('/api/own', { headers: { cookie: 'kinora=kid' } })).status, 403);
  assert.equal((await call('/api/own', { headers: { cookie: 'kinora=boss' } })).status, 200);
  assert.equal((await call('/api/own')).status, 401);
  assert.equal((await call('/api/down')).status, 503);
  assert.equal((await call('/api/teapot')).status, 409);
  assert.deepEqual(j(await call('/api/teapot')), { error: 'conflict', message: 'no' });
  assert.deepEqual(j(await call('/api/gone')).refs, ['~fed:x']);
  const boom = await call('/api/boom');
  assert.equal(boom.status, 500);
  assert.ok(!boom.body.toString().includes('secret detail'));
  const head = await call('/api/echo/x', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.body.length, 0);
  assert.equal(head.headers['x-content-type-options'], 'nosniff');
});

test('JSON bodies: empty, bad, too big', async (t) => {
  const { call } = await rig(t);
  assert.deepEqual(j(await call('/api/post', POST)), { body: {} });
  assert.equal((await call('/api/post', { ...POST, body: '{nope' })).status, 400);
  assert.equal(j(await call('/api/post', { ...POST, body: '{nope' })).error, 'bad-json');
  assert.equal(j(await call('/api/post', { ...POST, body: '"' + 'x'.repeat(1 << 20) + '"' })).error, 'too-big');
  assert.equal((await call('/api/post', { ...POST, body: JSON.stringify({ a: 'x'.repeat(1000) }) })).status, 200);
});

// A body that comes in pieces: sends `parts` pieces, `gap` ms apart. Gives the status, or 'cut' when the connection was ended.
function slow(port, path, parts, gap) {
  return new Promise((resolve) => {
    const q = http.request({ port, host: '127.0.0.1', method: 'PUT', path, headers: { 'x-kinora': '1', 'content-length': parts } }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    q.on('error', () => resolve('cut'));
    let i = 0;
    const next = () => {
      if (q.destroyed) return;
      if (i++ === parts) return;
      q.write('x');
      if (i === parts) q.end();
      else setTimeout(next, gap);
    };
    next();
  });
}

test('a body has 30 s, an upload has longer but not forever, and an upload that stalls is cut', async (t) => {
  const up = async ({ req }) => { let n = 0; for await (const c of req) n += c.length; return { n }; };
  const routes = [['PUT', '/api/up', 'none', up, true], ['PUT', '/api/plain', 'none', up]];
  const { port } = await rig(t, routes, { limits: { body: 300, upload: 1500, idle: 400 } });
  // 6 pieces 100 ms apart: 500 ms in all. A plain body is over its 300 ms, an upload is not
  assert.equal(await slow(port, '/api/plain', 6, 100), 'cut');
  assert.equal(await slow(port, '/api/up', 6, 100), 200);
  // it keeps coming, but the upload has 1500 ms in all
  assert.equal(await slow(port, '/api/up', 30, 100), 'cut');
  // nothing comes for longer than the idle limit
  assert.equal(await slow(port, '/api/up', 3, 700), 'cut');
  // a fast plain body and a request without a body are not touched by any of this
});

test('a visitor that hangs up in the middle of a body is not logged', async (t) => {
  const { port, said } = await rig(t);
  const q = http.request({ port, host: '127.0.0.1', method: 'POST', path: '/api/post', headers: { 'x-kinora': '1', 'content-length': 100 } });
  q.on('error', () => {});
  q.write('{');
  await new Promise((r) => setTimeout(r, 100));
  q.destroy();
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(said, []);
});

test('static files: CSP, SPA fallback, caching, conditional, containment', async (t) => {
  const { call, dist } = await rig(t);
  const idx = await call('/');
  assert.equal(idx.status, 200);
  assert.match(idx.headers['content-type'], /^text\/html/);
  const csp = idx.headers['content-security-policy'];
  assert.match(csp, /media-src 'self' blob:/);
  assert.match(csp, /worker-src 'self' blob:/);
  assert.match(csp, /script-src 'self'(;|$)/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /frame-src https:\/\/www\.youtube-nocookie\.com(;|$)/, 'only the trailer host may be framed');
  assert.equal(idx.headers['cache-control'], 'no-cache');
  assert.equal((await call('/watch/~fed:k3m9x2ab')).body.toString(), idx.body.toString());
  assert.equal((await call('/missing.js')).status, 404);
  assert.match((await call('/app.js')).headers['content-type'], /javascript/);
  assert.equal((await call('/assets/a-1234.js')).headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.equal((await call('/api/unknown')).headers['content-type'], 'application/json; charset=utf-8');
  assert.equal((await call('/', { method: 'POST', ...POST })).status, 404);

  const etag = idx.headers.etag;
  const same = await call('/', { headers: { 'if-none-match': etag } });
  assert.equal(same.status, 304);
  assert.equal(same.body.length, 0);
  assert.equal((await call('/', { headers: { 'if-none-match': `W/${etag}` } })).status, 304);
  assert.equal((await call('/', { headers: { 'if-none-match': '"other"' } })).status, 200);
  assert.equal((await call('/', { headers: { 'if-modified-since': idx.headers['last-modified'] } })).status, 304);
  // a validator list wins over the date
  assert.equal((await call('/', { headers: { 'if-none-match': '"other"', 'if-modified-since': idx.headers['last-modified'] } })).status, 200);
  const old = new Date(Date.now() - 86_400_000);
  utimesSync(join(dist, 'app.js'), old, old);
  assert.equal((await call('/app.js', { headers: { 'if-modified-since': new Date(Date.now() - 3_600_000).toUTCString() } })).status, 304);

  for (const p of ['/..%2fsecret.txt', '/%2e%2e/secret.txt', '/../secret.txt', '/link.txt', '/a%00b', '/%2e%2e%2f%2e%2e%2fetc%2fpasswd']) {
    const r = await call(p);
    assert.ok(r.status === 404 || r.status === 400 || r.body.equals(idx.body), `${p} ${r.status}`);
    assert.ok(!r.body.toString().includes('secret'), p);
  }
});

test('no client build is a clean 404', async (t) => {
  const { call, dist } = await rig(t);
  const { rmSync } = await import('node:fs');
  rmSync(dist, { recursive: true, force: true });
  const r = await call('/');
  assert.equal(r.status, 404);
  assert.equal(j(r).error, 'missing');
});

test('ranges', async (t) => {
  const { call } = await rig(t);
  const get = (range, extra = {}) => call('/api/file', { headers: { range, ...extra } });
  const bytes = (r) => [...r.body];
  const seq = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

  const full = await call('/api/file');
  assert.equal(full.status, 200);
  assert.equal(full.headers['accept-ranges'], 'bytes');
  assert.equal(full.headers['content-length'], '100');

  const cases = [
    ['bytes=0-9', 206, 'bytes 0-9/100', seq(0, 9)],
    ['bytes=90-', 206, 'bytes 90-99/100', seq(90, 99)],
    ['bytes=-10', 206, 'bytes 90-99/100', seq(90, 99)],
    ['bytes=-1000', 206, 'bytes 0-99/100', seq(0, 99)],
    ['bytes=0-1000', 206, 'bytes 0-99/100', seq(0, 99)],
    ['bytes=99-99', 206, 'bytes 99-99/100', [99]],
    ['bytes=100-', 416, 'bytes */100', []],
    ['bytes=500-600', 416, 'bytes */100', []],
    ['bytes=-0', 416, 'bytes */100', []],
    ['bytes=5-2', 200, undefined, seq(0, 99)],
    ['bytes=0-1,5-6', 200, undefined, seq(0, 99)],
    ['items=0-5', 200, undefined, seq(0, 99)],
    ['bytes=abc', 200, undefined, seq(0, 99)],
    ['bytes=-', 200, undefined, seq(0, 99)],
    ['bytes= 0-5', 200, undefined, seq(0, 99)],
  ];
  for (const [range, status, cr, want] of cases) {
    const r = await get(range);
    assert.equal(r.status, status, range);
    assert.equal(r.headers['content-range'], cr, range);
    assert.deepEqual(bytes(r), want, range);
  }

  // If-Range: the range holds only when the validator still matches
  assert.equal((await get('bytes=0-9', { 'if-range': full.headers.etag })).status, 206);
  assert.equal((await get('bytes=0-9', { 'if-range': '"stale"' })).status, 200);
  assert.equal((await get('bytes=0-9', { 'if-range': full.headers['last-modified'] })).status, 206);

  // HEAD says what GET would, without the body
  const head = await call('/api/file', { method: 'HEAD', headers: { range: 'bytes=10-19' } });
  assert.equal(head.status, 206);
  assert.equal(head.headers['content-length'], '10');
  assert.equal(head.body.length, 0);

  // validators on a file
  assert.equal((await call('/api/file', { headers: { 'if-none-match': full.headers.etag } })).status, 304);
  assert.equal((await get('bytes=0-9', { 'if-none-match': full.headers.etag })).status, 304);

  assert.equal((await call('/api/nofile')).status, 404);
});

test('an empty file', async (t) => {
  const { call } = await rig(t);
  const r = await call('/api/empty');
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-length'], '0');
  assert.equal((await call('/api/empty', { headers: { range: 'bytes=0-' } })).status, 416);
  assert.equal((await call('/api/empty', { headers: { range: 'bytes=-5' } })).status, 416);
});

test('a client that leaves in the middle of a large file frees the file', async (t) => {
  const { port, call } = await rig(t);
  const fds = () => readdirSync('/proc/self/fd').length;
  const before = fds();
  await new Promise((resolve) => {
    const r = http.get({ host: '127.0.0.1', port, path: '/api/big' }, (res) => {
      res.once('data', () => { res.destroy(); resolve(); });
    });
    r.on('error', () => {});
  });
  for (let i = 0; i < 100 && fds() > before + 1; i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(fds() <= before + 1, `${fds()} open, ${before} before`);
  assert.equal((await call('/api/big', { headers: { range: 'bytes=0-9' } })).status, 206);
});

test('text goes out compressed to a client that asks for it, and nothing else does', async (t) => {
  const list = { items: Array.from({ length: 300 }, (_, i) => ({ title: `Film é ${i}` })) };
  const { call, dist } = await rig(t, [['GET', '/api/list', 'none', () => list]]);
  const script = 'console.log("a line of the app")\n'.repeat(200);
  writeFileSync(join(dist, 'assets', 'big-1.js'), script);
  const gz = { 'accept-encoding': 'gzip, deflate, br' };

  let r = await call('/api/list', { headers: gz });
  assert.equal(r.headers['content-encoding'], 'gzip');
  assert.equal(Number(r.headers['content-length']), r.body.length);
  assert.ok(r.body.length < JSON.stringify(list).length / 3);
  assert.deepEqual(JSON.parse(gunzipSync(r.body)), list);

  r = await call('/assets/big-1.js', { headers: gz });
  assert.equal(r.headers['content-encoding'], 'gzip');
  assert.match(r.headers['cache-control'], /immutable/);
  assert.equal(r.headers['accept-ranges'], undefined);
  assert.equal(gunzipSync(r.body).toString(), script);
  // the tag of the compressed file still answers a second visit
  const again = await call('/assets/big-1.js', { headers: { ...gz, 'if-none-match': r.headers.etag } });
  assert.equal(again.status, 304);
  assert.equal(again.body.length, 0);

  // a cache between must keep the two forms apart
  for (const p of ['/api/list', '/assets/big-1.js']) for (const headers of [{}, gz]) {
    assert.match((await call(p, { headers })).headers.vary ?? '', /accept-encoding/i, p);
  }
  // no wish, a refusal, a short answer, a part of a file, and a film: all as they are
  for (const [p, headers] of [
    ['/api/list', {}], ['/api/list', { 'accept-encoding': 'br, gzip;q=0' }], ['/api/list', { 'accept-encoding': 'gzip; q=0.0, br' }],
    ['/api/echo/x', gz], ['/assets/big-1.js', { ...gz, range: 'bytes=0-9' }], ['/api/file', gz], ['/api/empty', gz],
  ]) {
    r = await call(p, { headers });
    assert.equal(r.headers['content-encoding'], undefined, p + JSON.stringify(headers));
    assert.equal(Number(r.headers['content-length']), r.body.length, p);
  }
  const head = await call('/assets/big-1.js', { method: 'HEAD', headers: gz });
  assert.equal(head.status, 200);
  assert.equal(head.body.length, 0);
});
