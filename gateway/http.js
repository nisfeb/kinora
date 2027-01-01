import http from 'node:http';
import { open, realpath, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { gzip, gzipSync } from 'node:zlib';
import { Unavailable } from './ship.js';

export class HttpError extends Error {
  constructor(status, error, message) {
    super(message);
    this.status = status;
    this.error = error;
  }
}

const MAX_BODY = 1 << 20;
const DIST = new URL('../client/dist', import.meta.url).pathname;

// media-src and worker-src need blob: for hls.js. Inline styles stay allowed
// because the client sets style attributes. Scripts are same-origin files only.
const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:", "media-src 'self' blob:", "worker-src 'self' blob:",
  "connect-src 'self'", "font-src 'self'", "object-src 'none'", "base-uri 'none'",
  "form-action 'self'", "frame-ancestors 'none'",
  // the one place a page may frame: a trailer, which the viewer asks for (client/src/trailer.tsx)
  'frame-src https://www.youtube-nocookie.com',
].join('; ');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

// DNS rebinding needs a public name, so a Host that is an address, localhost, a
// name without dots, a .local/.lan name or one the owner lists in config.hosts
// is fine, and any other name is refused.
function hostOk(h, extra) {
  const m = typeof h === 'string' && /^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(:\d{1,5})?$/i.exec(h);
  if (!m) return false;
  const n = m[1].toLowerCase();
  return n[0] === '[' || /^\d{1,3}(\.\d{1,3}){3}$/.test(n) || !n.includes('.') || /\.(local|lan|home\.arpa)$/.test(n) || extra.includes(n);
}

// Lists shrink to a tenth and the app itself to a third, which is most of the wait on a slow line. The session cookie is
// SameSite=Strict, so no other site can guess at a secret by the length of an answer.
const GZ = { level: 4 };
const squeeze = promisify(gzip);
const takesGzip = (req) => /(^|,)\s*gzip\s*(,|$|;\s*q=(1|0?\.0*[1-9]))/i.test(req.headers['accept-encoding'] ?? '');

export function json(res, status, data) {
  let body = Buffer.from(JSON.stringify(data));
  res.setHeader('vary', 'accept-encoding');
  if (body.length > 1000 && takesGzip(res.req)) {
    body = gzipSync(body, GZ); // ponytail: 1 ms for 100 KB in the way of others, not worth a wait
    res.setHeader('content-encoding', 'gzip');
  }
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': body.length });
  res.end(body);
}

function compile([method, pattern, need, handler, raw]) {
  const names = [];
  const src = pattern.split(/(:\w+)/).map((s) =>
    s[0] === ':' ? (names.push(s.slice(1)), '([^/]+?)') : s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('');
  return { method, re: new RegExp(`^${src}$`), names, need, handler, raw };
}

export function serve(ctx, routes) {
  const table = routes.map(compile);
  const extra = (ctx.config.hosts ?? []).map((h) => h.toLowerCase());
  // A body must arrive within `body` ms. A raw route (an upload) gets `upload` ms in all, and is cut off when
  // nothing arrives for `idle` ms. Node's own requestTimeout has one value for all, so it is off.
  const lim = { body: 30_000, upload: 600_000, idle: 30_000, ...ctx.config.limits };
  const server = http.createServer((req, res) => {
    if (!req.complete) req.limit = limit(req, res, lim.body);
    handle(ctx, table, extra, req, res, lim).catch((e) => fail(ctx, res, e));
  });
  server.requestTimeout = 0;
  server.listen(ctx.config.port, ctx.config.host);
  return server;
}

// Ends the request when its body has not arrived in ms. Gives a function that stops the clock.
function limit(req, res, ms) {
  const t = setTimeout(() => req.destroy(), ms).unref();
  const stop = () => clearTimeout(t);
  req.once('end', stop);
  res.once('close', stop);
  return stop;
}

async function handle(ctx, table, extra, req, res, lim) {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('content-security-policy', CSP);
  res.setHeader('cache-control', 'no-store');

  if (!hostOk(req.headers.host, extra)) throw new HttpError(403, 'forbidden', 'This address is not allowed.');
  const origin = req.headers.origin;
  if (origin !== undefined) {
    let same = false;
    try { same = new URL(origin).host.toLowerCase() === req.headers.host.toLowerCase(); } catch { /* same stays false */ }
    if (!same) throw new HttpError(403, 'forbidden', 'This request came from another site.');
  }
  let url;
  try { url = new URL(req.url, 'http://kinora'); } catch { throw new HttpError(400, 'bad-request', 'Bad address.'); }
  const read = req.method === 'GET' || req.method === 'HEAD';
  // sendBeacon cannot set headers, so the stop route takes a same-origin Origin instead.
  const beacon = req.method === 'POST' && /^\/api\/play\/[^/]+\/stop$/.test(url.pathname) && origin !== undefined;
  if (!read && !beacon && req.headers['x-kinora'] !== '1') throw new HttpError(403, 'forbidden', 'Missing X-Kinora header.');

  const path = url.pathname;
  const method = req.method === 'HEAD' ? 'GET' : req.method;
  let hit = null, params = {};
  for (const r of table) {
    const m = r.method === method && r.re.exec(path);
    if (!m) continue;
    try { r.names.forEach((n, i) => (params[n] = decodeURIComponent(m[i + 1]))); }
    catch { throw new HttpError(400, 'bad-request', 'Bad address.'); }
    hit = r;
    break;
  }
  if (!hit) {
    if (read && !path.startsWith('/api/')) return serveStatic(ctx, req, res, path);
    throw new HttpError(404, 'missing', 'Not found.');
  }

  const who = ctx.auth.who(req);
  if (hit.need !== 'none' && !who) throw new HttpError(401, 'login', 'Sign in first.');
  if ((hit.need === 'profile' || hit.need === 'owner') && !who.pid) throw new HttpError(403, 'profile', 'Choose a profile first.');
  if (hit.need === 'owner' && !who.owner && who.device.owner) ctx.mirror?.profiles(); // the ship is away: say that instead
  if (hit.need === 'owner' && !who.owner) throw new HttpError(403, 'forbidden', 'Only the owner can do that.');

  // a raw route reads its own body, after the checks above, and may take long if it keeps coming
  if (hit.raw && !read && !req.complete) {
    req.limit?.();
    limit(req, res, lim.upload);
    req.socket.setTimeout(lim.idle, () => req.destroy());
    const done = () => req.socket.setTimeout(0);
    req.once('end', done);
    res.once('close', done);
  }
  const body = read ? undefined : beacon || hit.raw ? {} : await readBody(req);
  const out = await hit.handler({ req, res, params, query: url.searchParams, body, who });
  if (res.headersSent || res.writableEnded) return;
  json(res, 200, out ?? {});
}

async function readBody(req) {
  const fail = (e) => Object.assign(e, { close: true });
  if (Number(req.headers['content-length']) > MAX_BODY) throw fail(new HttpError(400, 'too-big', 'That is too large.'));
  const chunks = [];
  let n = 0;
  for await (const c of req) {
    n += c.length;
    if (n > MAX_BODY) throw fail(new HttpError(400, 'too-big', 'That is too large.'));
    chunks.push(c);
  }
  if (!n) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new HttpError(400, 'bad-json', 'The request is not valid JSON.'); }
}

function fail(ctx, res, e) {
  if (res.headersSent) return res.destroy();
  if (e.close) res.setHeader('connection', 'close');
  // Route modules throw plain errors that carry a status and a reason.
  if (Number.isInteger(e.status) && typeof e.error === 'string') return json(res, e.status, { error: e.error, message: e.message, refs: e.refs });
  if (e instanceof Unavailable) return json(res, 503, { error: 'unavailable', message: 'The ship is not reachable right now.' });
  if (e.code === 'ECONNRESET' && res.req.destroyed) return res.destroy(); // the visitor hung up in the middle of a request
  ctx.log('request failed', e);
  json(res, 500, { error: 'failed', message: 'Something went wrong.' });
}

// ---- files

async function serveStatic(ctx, req, res, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { throw new HttpError(400, 'bad-request', 'Bad address.'); }
  const root = await realpath(ctx.dist ?? DIST).catch(() => null);
  // Symlinks are resolved before the check, so none can lead out of the folder.
  const pick = async (p) => {
    const r = await realpath(resolve(root, '.' + p)).catch(() => null);
    return r?.startsWith(root + sep) && (await stat(r).catch(() => null))?.isFile() ? r : null;
  };
  // An address with no extension is a client route.
  const file = root && !rel.includes('\0') && ((await pick(rel)) ?? (extname(rel) ? null : await pick('/index.html')));
  if (!file) throw new HttpError(404, 'missing', 'Not found.');
  if (rel.startsWith('/assets/')) res.setHeader('cache-control', 'public, max-age=31536000, immutable');
  return sendFile(req, res, file, TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream');
}

const matches = (list, etag) => list.trim() === '*' || list.split(',').some((t) => t.trim().replace(/^W\//, '') === etag);

// bytes=a-b, a-, -n. Returns [start, end], 'bad' for 416, or null to ignore the header
// (several ranges, other units, bad syntax: a full 200 is always a valid answer).
function parseRange(h, size) {
  const m = /^bytes=(\d{0,15})-(\d{0,15})$/i.exec(h.trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  if (m[1] === '') {
    const n = Number(m[2]);
    return n === 0 || size === 0 ? 'bad' : [Math.max(size - n, 0), size - 1];
  }
  const s = Number(m[1]);
  const e = m[2] === '' ? size - 1 : Number(m[2]);
  if (m[2] !== '' && e < s) return null;
  return s >= size ? 'bad' : [s, Math.min(e, size - 1)];
}

// GET and HEAD of one file, with validators, conditional requests and one range.
export async function sendFile(req, res, path, type) {
  const fh = await open(path, 'r').catch(() => { throw new HttpError(404, 'missing', 'Not found.'); });
  try {
    const st = await fh.stat();
    if (!st.isFile()) throw new HttpError(404, 'missing', 'Not found.');
    const text = /^text\/|javascript|json|svg/.test(type) && st.size > 1000 && st.size < MAX_BODY;
    const small = text && !req.headers.range && takesGzip(req);
    if (text) res.setHeader('vary', 'accept-encoding');
    // The two forms have the same meaning but not the same bytes, so the tag of the small one is weak.
    const etag = `"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
    const modified = st.mtime.toUTCString();
    res.setHeader('etag', small ? 'W/' + etag : etag);
    res.setHeader('last-modified', modified);
    if (!small) res.setHeader('accept-ranges', 'bytes'); // a range is of the file as it is
    if (res.getHeader('cache-control') === 'no-store') res.setHeader('cache-control', 'no-cache');

    const inm = req.headers['if-none-match'];
    const ims = Date.parse(req.headers['if-modified-since']);
    if (inm !== undefined ? matches(inm, etag) : ims >= Math.floor(st.mtimeMs / 1000) * 1000) {
      res.statusCode = 304;
      return res.end();
    }

    res.setHeader('content-type', type);
    if (small) {
      const body = await squeeze(await fh.readFile(), GZ);
      res.writeHead(200, { 'content-encoding': 'gzip', 'content-length': body.length });
      return res.end(body);
    }
    let start = 0, end = st.size - 1, status = 200;
    const ifRange = req.headers['if-range'];
    if (req.headers.range && (ifRange === undefined || ifRange === etag || ifRange === modified)) {
      const r = parseRange(req.headers.range, st.size);
      if (r === 'bad') {
        res.writeHead(416, { 'content-range': `bytes */${st.size}`, 'content-length': 0 });
        return res.end();
      }
      if (r) {
        [start, end] = r;
        status = 206;
        res.setHeader('content-range', `bytes ${start}-${end}/${st.size}`);
      }
    }
    res.setHeader('content-length', end - start + 1);
    res.statusCode = status;
    if (req.method === 'HEAD' || st.size === 0) return res.end();
    // A viewer who leaves closes the socket: pipeline then closes the file.
    await pipeline(fh.createReadStream({ start, end }), res).catch(() => {});
  } finally {
    await fh.close().catch(() => {});
  }
}
