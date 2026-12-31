// The subtitle routes, with a provider that is a function. Nothing here reaches the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '../http.js';
import { OpenSubtitles } from '../opensubtitles.js';
import { item, makeCtx } from '../routes-testkit.js';
import { hashOf } from '../substore.js';
import subs from './subs.js';

// only this machine (the gateway under test) may be reached, and the provider is never on it
const local = globalThis.fetch;
globalThis.fetch = (u, i) => { if (!String(u).startsWith('http://127.0.0.1:')) throw new Error('a test tried to reach the network'); return local(u, i); };

const KEY = 'KEY-sentinel-0001', USER = 'USER-sentinel-0002', PASS = 'PASS-sentinel-0003', TOKEN = 'TOKEN-sentinel-0004', LINK = 'https://dl.opensubtitles.com/get/SECRET-link-0005';
const SECRETS = [KEY, USER, PASS, TOKEN, LINK, 'SECRET-link'];
const IID = 'm0000001', EID = 'e0000001', SID = 's0000001';
const REF = `~fed:${IID}`, EREF = `~fed:${EID}`;
const CUE = '1\n00:00:01,000 --> 00:00:02,000\nHello\n';
const js = (o, status = 200, headers = {}) => new Response(JSON.stringify(o), { status, headers });
const hit = (id, o = {}) => ({ attributes: { language: 'en', release: 'Harbor.Lights.2001', hearing_impaired: false, download_count: 9, files: [{ file_id: id }], ...o } });

function world({ key = KEY, on = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ksubs-'));
  const data = join(dir, 'data'), media = join(dir, 'media');
  mkdirSync(media);
  const film = join(media, 'Harbor Lights (2001).mkv');
  writeFileSync(film, Buffer.alloc(200_000, 7));
  const m = statSync(film);
  const items = [item(IID, { title: 'Harbor Lights', year: 2001 }), item(SID, { kind: 'show', title: 'Tide and Time', year: 2010 }),
    item(IID, { ship: '~pel', title: 'Harbor Lights', year: 2001 }), item('se000001', { kind: 'season', parent: SID, index: 2, title: 'Season 2' }), item(EID, { kind: 'episode', parent: 'se000001', index: 5, title: 'Ebb', year: 2011 })];
  const ctx = makeCtx({ items, visible: { owner: new Set([REF, EREF, `~pel:${IID}`, `~fed:${SID}`, '~fed:se000001']), blind: new Set() } });
  const log = [];
  Object.assign(ctx, { config: { data, openSubtitlesKey: key, openSubtitlesUser: USER, openSubtitlesPassword: PASS }, log: (msg, err) => log.push(String(msg) + (err ? ': ' + (err.message ?? err) : '')) });
  ctx.db.prepare('INSERT INTO files (id, lid, path, size, mtime, info) VALUES (1, ?, ?, ?, ?, ?)').run('l', film, m.size, Math.floor(m.mtimeMs), JSON.stringify({ video: { height: 1080, codec: 'h264' }, audio: [], subs: [] }));
  ctx.db.prepare('INSERT INTO file_items VALUES (1, ?)').run(IID);
  ctx.db.prepare('INSERT INTO file_items VALUES (1, ?)').run(EID);
  ctx.db.prepare('INSERT INTO file_items VALUES (1, ?)').run(SID); // a show with a file, which nothing should be able to name
  if (on) ctx.db.prepare("INSERT INTO settings VALUES ('subs', 'true')").run();
  const s = { asked: [], film, media, data, log, ctx, dir, answers: {}, root: join(data, 'custom', 'subs') };
  const handler = (u, init) => {
    s.asked.push({ url: String(u), init });
    const h = s.answers[u.pathname];
    if (h) return h(u, init);
    if (u.pathname.endsWith('/login')) return js({ token: TOKEN });
    if (u.pathname.endsWith('/subtitles')) return js({ data: [hit(11), hit(12, { hearing_impaired: true })] });
    if (u.pathname.endsWith('/download')) return js({ link: LINK, remaining: 19 });
    if (u.pathname.startsWith('/get/')) return new Response(Buffer.from(CUE));
    return new Response('{}', { status: 404 });
  };
  ctx.subs = new OpenSubtitles({ key, user: USER, password: PASS, gap: 0, fetch: async (u, init) => handler(new URL(u), init) });
  const routes = s.routes = subs(ctx);
  const call = async (method, ref, { query = '', body, who = { pid: 'owner', owner: true } } = {}) => {
    try {
      return { status: 200, body: await routes.find((r) => r[0] === method)[3]({ req: {}, res: {}, params: { ref }, query: new URLSearchParams(query), body, who }) };
    } catch (e) {
      if (!e.status) throw e;
      return { status: e.status, error: e.error, message: e.message };
    }
  };
  s.call = call;
  s.get = (ref, query) => call('GET', ref, { query });
  s.post = (ref, body) => call('POST', ref, { body });
  s.del = (ref, query) => call('DELETE', ref, { query });
  s.stored = () => { try { return readdirSync(s.root, { recursive: true }).sort(); } catch { return []; } };
  s.clean = () => rmSync(dir, { recursive: true, force: true });
  s.hash = () => hashOf(film, m.size, Math.floor(m.mtimeMs));
  s.searches = () => s.asked.filter((a) => a.url.includes('/subtitles'));
  s.downloads = () => s.asked.filter((a) => a.url.endsWith('/download')).length;
  return s;
}
// nothing that anybody else could see may hold a secret
const nothing = (...xs) => { const t = JSON.stringify(xs); for (const x of SECRETS) assert.ok(!t.includes(x), 'a secret got out: ' + x); };

test('every route is for the owner only', () => {
  const w = world();
  assert.equal(w.routes.length, 3);
  for (const r of w.routes) assert.equal(r[2], 'owner');
  w.clean();
});

test('over http a profile that is not the owner learns nothing: the same answer with a key and without, for a real title and a missing one, before and after a search', async (t) => {
  const seen = [];
  for (const key of [KEY, '']) {
    const w = world({ key });
    let who = { pid: 'kid', owner: false, device: { owner: false } };
    const server = serve({ ...w.ctx, config: { ...w.ctx.config, port: 0, host: '127.0.0.1' }, auth: { who: () => who } }, w.routes);
    t.after(() => { server.close(); w.clean(); });
    await new Promise((r) => server.once('listening', r));
    const at = (ref) => `http://127.0.0.1:${server.address().port}/api/subs/${encodeURIComponent(ref)}`;
    const ask = async (m, ref, body) => {
      const r = await fetch(at(ref) + (m === 'GET' ? '?lang=en' : ''), { method: m, headers: { 'x-kinora': '1', 'content-type': 'application/json' }, body: m === 'POST' ? JSON.stringify(body) : undefined });
      return [r.status, await r.text()];
    };
    const answers = async () => [await ask('GET', REF), await ask('GET', '~fed:nothere0'), await ask('POST', REF, { lang: 'en', file: 11 }), await ask('POST', '~fed:nothere0', {}), await ask('DELETE', REF)];
    const before = await answers();
    who = { pid: 'owner', owner: true, device: { owner: true } };
    assert.equal((await ask('GET', REF))[0], 200, 'the owner is let in');
    const asked = w.asked.length;
    who = { pid: 'kid', owner: false, device: { owner: false } };
    assert.deepEqual(await answers(), before, 'a search that was made leaves no trace');
    assert.equal(w.asked.length, asked, 'a profile that is not the owner makes the provider no request');
    assert.equal(w.stored().length, 0);
    for (const [status, text] of before) { assert.equal(status, 403); assert.equal(JSON.parse(text).error, 'forbidden'); }
    who = { pid: null, device: null };
    assert.equal((await ask('GET', REF))[0], 403);
    seen.push(before);
  }
  assert.deepEqual(seen[0], seen[1], 'a key that is set cannot be told from one that is not');
});

test('the owner has it only for films and episodes of our own ship that the profile may see', async () => {
  const w = world();
  const bad = [`~pel:${IID}`, '~fed:nothere0', `~fed:${SID}`, '~fed:se000001', 'x', '~fed:../etc', `~fed:${IID}/x`, '', '~FED:' + IID];
  for (const ref of bad) for (const f of [() => w.get(ref), () => w.post(ref, { lang: 'en', file: 11 }), () => w.del(ref, 'lang=en&file=11')]) {
    const r = await f();
    assert.deepEqual([r.status, r.error], [404, 'missing'], ref);
  }
  for (const m of ['GET', 'POST', 'DELETE']) {
    const r = await w.call(m, REF, { who: { pid: 'blind', owner: true }, body: { lang: 'en', file: 11 }, query: 'lang=en&file=11' });
    assert.deepEqual([r.status, r.error], [404, 'missing'], 'an owner profile that may not see the title: ' + m);
  }
  assert.equal(w.asked.length, 0);
  assert.equal(w.stored().length, 0);
  assert.equal((await w.get(REF)).status, 200);
  assert.equal((await w.get(EREF)).status, 200);
  w.clean();
});

test('a search with the switch off or no key asks nobody and still lists what is kept', async () => {
  for (const [o, key] of [[{ on: false }, true], [{ key: '' }, false], [{ key: '', on: false }, false]]) {
    const w = world(o);
    assert.deepEqual((await w.get(REF)).body, { on: false, key, lang: 'en', have: [], results: [], left: null, daily: null });
    const p = await w.post(REF, { lang: 'en', file: 11 });
    assert.deepEqual([p.status, p.error], [409, key ? 'subs-off' : 'no-key']);
    assert.equal(w.asked.length, 0);
    assert.equal(w.stored().length, 0);
    w.clean();
  }
  const w = world({ on: false });
  const h = await w.hash();
  mkdirSync(join(w.root, h), { recursive: true });
  writeFileSync(join(w.root, h, 'fr.7.srt'), CUE);
  assert.deepEqual((await w.get(REF)).body.have, [{ lang: 'fr', file: 7 }]);
  assert.equal((await w.del(REF, 'lang=fr&file=7')).status, 200, 'a file can be removed with the switch off');
  w.clean();
});

test('a search sends the film, or the show with its numbers, and nothing of this machine; results say what is already here', async () => {
  const w = world();
  const g = await w.get(REF, 'lang=en');
  assert.deepEqual(g.body.results.map((x) => [x.file, x.lang, x.hi, x.release, x.downloads, x.have]), [[11, 'en', false, 'Harbor.Lights.2001', 9, false], [12, 'en', true, 'Harbor.Lights.2001', 9, false]]);
  assert.equal(g.body.on, true);
  assert.equal(w.searches().length, 1);
  assert.equal(new URL(w.searches()[0].url).search, '?languages=en&query=Harbor+Lights&type=movie&year=2001');
  await w.get(EREF, 'lang=pt-br');
  assert.equal(new URL(w.searches().at(-1).url).search, '?episode_number=5&languages=pt-BR&query=Tide+and+Time&season_number=2&type=episode');
  const sent = JSON.stringify(w.asked.map((a) => [a.url, a.init.headers, a.init.body]));
  for (const s of [w.media, 'Harbor Lights (2001).mkv', '.mkv', '~fed', 'owner', await w.hash(), IID, EID, 'localhost']) assert.ok(!sent.includes(s), s);
  await w.post(REF, { lang: 'en', file: 11 });
  const again = (await w.get(REF)).body;
  assert.deepEqual(again.have, [{ lang: 'en', file: 11 }]);
  assert.deepEqual(again.results.map((x) => x.have), [true, false]);
  assert.equal(again.left, 19);
  w.clean();
});

test('input is checked before anything is asked or written', async () => {
  const w = world();
  for (const q of ['lang=../x', 'lang=en/x', 'lang=english', 'lang=', 'lang=en&version=-1', 'lang=en&version=100', 'lang=en&version=x', 'lang=en&version=1.5']) assert.equal((await w.get(REF, q)).status, 400, q);
  const searches = w.asked.length;
  assert.equal((await w.get(REF, 'lang=en&version=1')).status, 404, 'a version that is not there');
  assert.equal(w.asked.length, searches);
  for (const b of [null, [], 'x', {}, { lang: 'en' }, { file: 11 }, { lang: '../x', file: 11 }, { lang: 'en', file: '1e3' }, { lang: 'en', file: ' 12' }, { lang: 'en', file: [11] }, { lang: 'en', file: 0 }, { lang: 'en', file: -1 },
    { lang: 'en', file: 1.5 }, { lang: 'en', file: 2 ** 60 }, { lang: 'en', file: {} }, { lang: ['en'], file: 11 }, { lang: 'en', file: 11, version: 100 }, { lang: 'en', file: 11, version: 1 }]) {
    const r = await w.post(REF, b);
    assert.ok(r.status === 400 || r.status === 404, JSON.stringify(b) + ' ' + r.status);
  }
  for (const q of ['', 'lang=en', 'file=11', 'lang=../x&file=11', 'lang=en&file=1e3', 'lang=en&file=0', 'lang=en&file=%2011', 'lang=en&file=11&version=9']) assert.ok([400, 404].includes((await w.del(REF, q)).status), q);
  assert.equal(w.asked.length, searches, 'nothing was asked');
  assert.equal(w.stored().length, 0);
  w.clean();
});

test('a download is kept whole in our own folder, under the hash of the film, and is not fetched twice', async () => {
  const w = world();
  const before = readdirSync(w.media).map((n) => [n, statSync(join(w.media, n)).mtimeMs]);
  const r = await w.post(REF, { lang: 'EN', file: 11, version: 0 });
  assert.deepEqual([r.status, r.body], [200, { ok: true, have: [{ lang: 'en', file: 11 }], left: 19 }]);
  const h = await w.hash();
  assert.deepEqual(w.stored(), [h, join(h, 'en.11.srt')]);
  assert.equal(readFileSync(join(w.root, h, 'en.11.srt'), 'utf8'), CUE);
  assert.deepEqual(readdirSync(w.media).map((n) => [n, statSync(join(w.media, n)).mtimeMs]), before, 'the media folder is untouched');
  assert.equal(w.downloads(), 1);
  assert.equal((await w.post(REF, { lang: 'en', file: 11 })).status, 200);
  assert.equal(w.downloads(), 1, 'a file that is here is not downloaded again');
  const [a, b] = await Promise.all([w.post(REF, { lang: 'fr', file: 21 }), w.post(REF, { lang: 'fr', file: 21 })]);
  assert.deepEqual([a.status, b.status], [200, 200]);
  assert.equal(w.downloads(), 2, 'two taps at once cost one download');
  assert.deepEqual((await w.get(REF)).body.have, [{ lang: 'en', file: 11 }, { lang: 'fr', file: 21 }], 'the newest is last');
  nothing(r, a, b, w.log);
  w.clean();
});

test('what comes back is checked: a page, an archive, a huge file and text in the wrong coding', async () => {
  const w = world();
  const link = (body) => { w.answers['/get/x'] = () => new Response(body); w.answers['/api/v1/download'] = () => js({ link: 'https://dl.opensubtitles.com/get/x', remaining: 3 }); };
  for (const [name, body] of [['page', '<html>Sorry</html>'], ['zip', Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.from(CUE)])], ['gz', Buffer.from([0x1f, 0x8b, 8, 0])], ['empty', ''], ['nul', CUE + '\u0000']]) {
    link(body);
    const r = await w.post(REF, { lang: 'en', file: 31 });
    assert.deepEqual([r.status, r.error], [502, 'bad-file'], name);
  }
  link(Buffer.alloc((2 << 20) + 1, 65));
  assert.equal((await w.post(REF, { lang: 'en', file: 31 })).error, 'too-big');
  assert.equal(w.stored().length, 0, 'nothing was written, not even a part file');
  link(Buffer.from(CUE.replace('Hello', 'Caf\xe9'), 'latin1'));
  assert.equal((await w.post(REF, { lang: 'en', file: 32 })).status, 200);
  assert.equal(readFileSync(join(w.root, await w.hash(), 'en.32.srt'), 'utf8'), CUE.replace('Hello', 'Caf\u00e9'));
  link(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(CUE, 'utf16le')]));
  assert.equal((await w.post(REF, { lang: 'de', file: 33 })).status, 200);
  assert.equal(readFileSync(join(w.root, await w.hash(), 'de.33.srt'), 'utf8'), CUE);
  w.clean();
});

test('a link or a redirect that leaves the provider is not followed, and the answer is a plain text', async () => {
  const w = world();
  w.answers['/api/v1/download'] = () => js({ link: 'https://evil.example/SECRET-link' });
  let r = await w.post(REF, { lang: 'en', file: 41 });
  assert.deepEqual([r.status, r.error], [502, 'provider']);
  w.answers['/api/v1/download'] = () => js({ link: LINK });
  w.answers['/get/SECRET-link-0005'] = () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:8080/x?SECRET-link' } });
  r = await w.post(REF, { lang: 'en', file: 41 });
  assert.deepEqual([r.status, r.error], [502, 'provider']);
  assert.ok(!w.asked.some((a) => a.url.includes('127.0.0.1') || a.url.includes('evil')), 'nothing outside was asked');
  assert.equal(w.stored().length, 0);
  nothing(r, w.log);
  w.clean();
});

test('credentials are never in an answer, an error or the log, whatever goes wrong', async () => {
  const echo = (status) => () => js({ message: `bad ${KEY} ${USER} ${PASS} ${TOKEN} ${LINK}`, link: LINK }, status, { 'retry-after': '7' });
  const out = [];
  for (const [path, status] of [['/api/v1/subtitles', 500], ['/api/v1/download', 500], ['/api/v1/download', 406], ['/api/v1/subtitles', 429], ['/api/v1/download', 429], ['/api/v1/subtitles', 401]]) {
    const x = world();
    x.answers[path] = echo(status);
    out.push(await x.get(REF), await x.post(REF, { lang: 'en', file: 51 }), x.log);
    x.clean();
  }
  const w = world();
  w.answers['/api/v1/download'] = () => { throw Object.assign(new Error(`connect ECONNREFUSED ${LINK} ${KEY}`), { cause: new Error(TOKEN) }); };
  out.push(await w.post(REF, { lang: 'en', file: 52 }));
  w.answers['/api/v1/download'] = () => js({ link: LINK });
  w.answers['/get/SECRET-link-0005'] = () => { throw new Error(`reset ${LINK}`); };
  out.push(await w.post(REF, { lang: 'en', file: 53 }), w.log);
  const blocked = world(); // a disk that cannot be written
  mkdirSync(blocked.data, { recursive: true });
  writeFileSync(join(blocked.data, 'custom'), 'a file where a folder should be');
  const b = await blocked.post(REF, { lang: 'en', file: 54 });
  assert.equal(b.status, 500);
  out.push(b, blocked.log);
  nothing(out);
  assert.ok(out.length > 10);
  blocked.clean();
  w.clean();
});

test('after refused credentials nothing more is asked, and the owner is told', async () => {
  const w = world();
  w.answers['/api/v1/login'] = () => js({ message: 'invalid ' + PASS }, 401);
  const g = await w.get(REF);
  assert.deepEqual([g.status, g.body.problem.error, g.body.results], [200, 'refused', []]);
  const n = w.asked.length;
  const p = await w.post(REF, { lang: 'en', file: 61 });
  assert.deepEqual([p.status, p.error], [502, 'refused']);
  await w.get(REF);
  assert.equal(w.asked.length, n, 'no request after the refusal');
  nothing(g, p, w.log);
  w.clean();
});

test('a 429 is waited out and the daily limit is said', async () => {
  const w = world();
  w.answers['/api/v1/subtitles'] = () => js({}, 429, { 'retry-after': '45' });
  const g = await w.get(REF);
  assert.equal(g.body.problem.error, 'busy');
  assert.match(g.body.problem.message, /45 seconds/);
  const n = w.asked.length;
  const p = await w.post(REF, { lang: 'en', file: 71 });
  assert.deepEqual([p.status, p.error], [429, 'busy']);
  assert.equal(w.asked.length, n, 'nothing is asked while waiting');
  const d = world();
  d.answers['/api/v1/download'] = () => js({ reset_time_utc: new Date(Date.now() + 3_600_000).toISOString() }, 406);
  const r = await d.post(REF, { lang: 'en', file: 72 });
  assert.deepEqual([r.status, r.error], [429, 'daily']);
  assert.match(r.message, / UTC\.$/);
  const g2 = await d.get(REF);
  assert.equal(g2.status, 200);
  assert.ok(g2.body.daily.until > Date.now(), 'a search says the limit is reached');
  assert.equal(g2.body.left, 0);
  const asked = d.downloads();
  assert.equal((await d.post(REF, { lang: 'en', file: 73 })).error, 'daily');
  assert.equal(d.downloads(), asked, 'not asked again');
  assert.equal(d.stored().length, 0);
  w.clean();
  d.clean();
});

test('a file is removed by its language and number only, and the others stay', async () => {
  const w = world();
  for (const f of [11, 12]) await w.post(REF, { lang: 'en', file: f });
  assert.deepEqual((await w.del(REF, 'lang=en&file=11')).body, { ok: true, have: [{ lang: 'en', file: 12 }] });
  assert.deepEqual([(await w.del(REF, 'lang=en&file=11')).status, (await w.del(REF, 'lang=fr&file=12')).status], [404, 404]);
  assert.deepEqual(w.stored().filter((x) => x.endsWith('.srt')).map((x) => x.split('/').at(-1)), ['en.12.srt']);
  writeFileSync(join(w.root, 'victim.srt'), 'x');
  for (const q of ['lang=../victim&file=1', 'lang=en&file=../../victim']) assert.equal((await w.del(REF, q)).status, 400);
  assert.equal(readFileSync(join(w.root, 'victim.srt'), 'utf8'), 'x');
  w.clean();
});

test('a film that changed since the scan is not hashed or searched for', async () => {
  const w = world();
  writeFileSync(w.film, Buffer.alloc(200_001, 7));
  for (const r of [await w.get(REF), await w.post(REF, { lang: 'en', file: 11 })]) assert.deepEqual([r.status, r.error], [409, 'changed']);
  assert.equal(w.asked.length, 0);
  assert.equal(w.stored().length, 0);
  w.clean();
});
