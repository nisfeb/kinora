// The provider's client against a stand-in that is a function. No test here opens a socket or sends anything out of this machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { allowed, OpenSubtitles, SubsError } from './opensubtitles.js';
import { MAX_BYTES } from './substore.js';

globalThis.fetch = () => { throw new Error('a test tried to reach the network'); };

const KEY = 'KEY-sentinel-0001', USER = 'USER-sentinel-0002', PASS = 'PASS-sentinel-0003', TOKEN = 'TOKEN-sentinel-0004', LINK = 'https://dl.opensubtitles.com/file/SECRET-link-0005';
const SRT = Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nHello\n');
const js = (o, status = 200, headers = {}) => new Response(JSON.stringify(o), { status, headers });
const hit = (id, o = {}) => ({ attributes: { language: 'en', release: 'Film.2001.1080p', hearing_impaired: false, download_count: 7, files: [{ file_id: id }], ...o } });

// A stand-in: `answer(url, init)` gives the Response, and every request is kept.
function stand(answer, opts = {}) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return answer(new URL(url), init, calls.length);
  };
  return { calls, api: new OpenSubtitles({ key: KEY, gap: 0, fetch, ...opts }) };
}
// Everything that may have been seen or logged by somebody else.
const secrets = [KEY, USER, PASS, TOKEN, LINK, 'SECRET-link'];
const clean = (x) => { for (const s of secrets) assert.ok(!String(x?.message ?? x).includes(s), 'a secret is in ' + x); };

test('only https on opensubtitles.com or below it is an address of the provider', () => {
  for (const ok of ['https://opensubtitles.com/x', 'https://dl.opensubtitles.com/a/b?c=d', 'https://a.b.opensubtitles.com:443/x', 'HTTPS://API.OPENSUBTITLES.COM/x']) assert.equal(allowed(ok), true, ok);
  for (const no of ['http://dl.opensubtitles.com/x', 'https://evilopensubtitles.com/x', 'https://opensubtitles.com.evil.com/x', 'https://opensubtitles.com@evil.com/x',
    'https://evil.com/opensubtitles.com', 'https://evil.com#.opensubtitles.com', 'https://user:pw@dl.opensubtitles.com/x', 'https://dl.opensubtitles.com:8443/x', 'https://dl.opensubtitles.com./x',
    'https://127.0.0.1/x', 'https://[::1]/x', 'ftp://dl.opensubtitles.com/x', 'file:///etc/passwd', '//dl.opensubtitles.com/x', '/x', '', null, undefined, 5, 'https://opensubtitles.com.\u0435vil.com/x']) assert.equal(allowed(no), false, String(no));
});

test('a search sends the title and the language, sorted, with the key, and nothing about this machine', async () => {
  const { api, calls } = stand((u) => js({ data: [hit(11), hit(12, { language: 'fr' }), hit('13'), hit(14, { hearing_impaired: true, release: 'A\u0000B\u202e' }), { attributes: null }, null] }));
  const out = await api.search({ query: 'Harbor Lights', year: 2001, type: 'movie', lang: 'EN' });
  assert.deepEqual(out.map((x) => [x.file, x.lang, x.hi, x.release]), [[11, 'en', false, 'Film.2001.1080p'], [14, 'en', true, 'A B']]);
  assert.equal(calls.length, 1);
  const { url, init } = calls[0];
  assert.equal(url, 'https://api.opensubtitles.com/api/v1/subtitles?languages=en&query=Harbor+Lights&type=movie&year=2001');
  assert.equal(init.headers['api-key'], KEY);
  assert.match(init.headers['user-agent'], /^Kinora v\d/);
  assert.equal(init.redirect, 'manual');
  const sent = JSON.stringify([url, init.headers, init.body]);
  for (const s of ['/mnt', '.mkv', '~fed', 'owner', 'pid', 'moviehash', 'localhost']) assert.ok(!sent.includes(s), s);
  // an episode adds its numbers, a movie never does
  await api.search({ query: 'Tide', type: 'episode', season: 0, episode: 3, lang: 'pt-br' });
  assert.equal(new URL(calls[1].url).search, '?episode_number=3&languages=pt-BR&query=Tide&season_number=0&type=episode');
  assert.deepEqual(await api.search({ query: '  ', lang: 'en' }), []);
  assert.deepEqual(await api.search({ query: 'x', lang: '../x' }), []);
  assert.equal(calls.length, 2);
});

test('a result list that is not a list is an error with a plain text', async () => {
  for (const r of [js({ data: 'x' }), js([]), new Response('<html>', { status: 200 }), js({ data: [] }, 500)]) {
    const { api } = stand(() => r.clone());
    await assert.rejects(api.search({ query: 'x', lang: 'en' }), (e) => e instanceof SubsError && e.code === 'provider' && !/https?:|opensubtitles\.com/.test(e.message));
  }
});

test('the download gives a link that is checked, and the number left', async () => {
  const { api, calls } = stand(() => js({ link: LINK, remaining: 17 }));
  assert.deepEqual(await api.download(5), { link: LINK });
  assert.equal(api.left, 17);
  assert.equal(calls[0].url, 'https://api.opensubtitles.com/api/v1/download');
  assert.deepEqual(JSON.parse(calls[0].init.body), { file_id: 5, sub_format: 'srt' });
  for (const link of ['http://dl.opensubtitles.com/x', 'https://evil.com/x', 'https://dl.opensubtitles.com@evil.com/x', 'file:///etc/passwd', 7, null, '/x']) {
    const b = stand(() => js({ link }));
    await assert.rejects(b.api.download(5), (e) => e.code === 'provider', String(link));
    clean(await b.api.download(5).catch((e) => e));
  }
});

test('a link or a redirect to a host that is not the provider is never asked, and at most three redirects are followed', async () => {
  const hops = (n, last) => (u) => (u.pathname === '/start' ? new Response(null, { status: 302, headers: { location: n[0] } }) : u.pathname.startsWith('/h') ? new Response(null, { status: 301, headers: { location: n[Number(u.pathname.slice(2))] } }) : last());
  // a redirect to another host
  let s = stand(hops(['https://evil.example/x'], () => new Response(SRT)));
  await assert.rejects(s.api.file('https://dl.opensubtitles.com/start'), (e) => e.code === 'provider');
  assert.deepEqual(s.calls.map((c) => c.url), ['https://dl.opensubtitles.com/start'], 'the second host is not asked');
  // to http, to a name with the host in it, to a login in the address, to a port, to a private address
  for (const to of ['http://dl.opensubtitles.com/x', 'https://dl.opensubtitles.com.evil.example/x', 'https://a:b@dl.opensubtitles.com/x', 'https://dl.opensubtitles.com:9/x', 'https://10.0.0.1/x', 'https://[::1]/x', 'ftp://dl.opensubtitles.com/x']) {
    s = stand(hops([to], () => new Response(SRT)));
    await assert.rejects(s.api.file('https://dl.opensubtitles.com/start'), (e) => e.code === 'provider', to);
    assert.equal(s.calls.length, 1, to);
  }
  // a relative address stays on the same host and is fine
  s = stand(hops(['/h1', 'https://cdn.opensubtitles.com/ok'], () => new Response(SRT)));
  assert.deepEqual(await s.api.file('https://dl.opensubtitles.com/start'), SRT);
  // three redirects pass, four do not
  const chain = (n) => stand((u) => (u.pathname === '/start' || u.pathname.startsWith('/h') ? (Number(u.pathname.slice(2)) || 0) < n ? new Response(null, { status: 302, headers: { location: '/h' + ((Number(u.pathname.slice(2)) || 0) + 1) } }) : new Response(SRT) : new Response(SRT)));
  s = chain(3);
  assert.deepEqual(await s.api.file('https://dl.opensubtitles.com/start'), SRT);
  s = chain(4);
  await assert.rejects(s.api.file('https://dl.opensubtitles.com/start'), (e) => e.code === 'provider');
});

test('the key and the token go to the API and never to a file link, not even after a redirect', async () => {
  const s = stand((u) => (u.pathname === '/login' || u.pathname === '/api/v1/login' ? js({ token: TOKEN }) : u.pathname === '/api/v1/download' ? js({ link: LINK }) : u.pathname.startsWith('/file/') ? new Response(null, { status: 302, headers: { location: 'https://cdn.opensubtitles.com/f' } }) : new Response(SRT)), { user: USER, password: PASS });
  const { link } = await s.api.download(1);
  await s.api.file(link);
  const [login, dl, file, f2] = s.calls;
  assert.equal(login.url, 'https://api.opensubtitles.com/api/v1/login');
  assert.deepEqual(JSON.parse(login.init.body), { username: USER, password: PASS });
  assert.equal(dl.init.headers.authorization, 'Bearer ' + TOKEN);
  for (const c of [file, f2]) assert.deepEqual(Object.keys(c.init.headers).sort(), ['accept', 'user-agent'], c.url);
  assert.equal(JSON.stringify([file, f2]).includes(KEY), false);
  assert.equal(JSON.stringify([file, f2]).includes(TOKEN), false);
});

test('the size limit is kept while reading: a stream with no end is cut and cancelled', async () => {
  let pulled = 0, cancelled = false;
  const endless = () => new Response(new ReadableStream({ pull(c) { pulled++; c.enqueue(new Uint8Array(65536)); }, cancel() { cancelled = true; } }));
  const { api } = stand(endless);
  await assert.rejects(api.file('https://dl.opensubtitles.com/x'), (e) => e.code === 'too-big');
  assert.ok(pulled * 65536 <= MAX_BYTES + 4 * 65536, 'read ' + pulled * 65536);
  assert.equal(cancelled, true);
  // a length that says so is refused before a byte is read
  let read = 0, gone = false;
  const big = stand(() => new Response(new ReadableStream({ pull(c) { read++; c.enqueue(new Uint8Array(1)); }, cancel() { gone = true; } }), { headers: { 'content-length': String(MAX_BYTES + 1) } }));
  await assert.rejects(big.api.file('https://dl.opensubtitles.com/x'), (e) => e.code === 'too-big');
  assert.ok(read <= 2 && gone, 'nothing was read on, and the body was dropped');
  // exactly the limit is fine
  const ok = stand(() => new Response(Buffer.alloc(MAX_BYTES, 65)));
  assert.equal((await ok.api.file('https://dl.opensubtitles.com/x')).length, MAX_BYTES);
});

test('after refused credentials nothing is asked again until the process starts again', async () => {
  for (const status of [401]) {
    const s = stand(() => js({ message: 'no ' + KEY }, status), { user: USER, password: PASS });
    await assert.rejects(s.api.search({ query: 'x', lang: 'en' }), (e) => e.code === 'refused');
    const n = s.calls.length;
    for (const f of [() => s.api.search({ query: 'x', lang: 'en' }), () => s.api.download(1)]) {
      await assert.rejects(f(), (e) => { clean(e); return e.code === 'refused'; });
    }
    assert.equal(s.calls.length, n, 'no request after the refusal, ' + status);
  }
  // a 403 on the login is final, and one anywhere else is a block that passes
  let t = 0;
  let s = stand((u) => (u.pathname.endsWith('/login') ? js({}, 403) : js({ data: [] })), { user: USER, password: PASS });
  await assert.rejects(s.api.search({ query: 'x', lang: 'en' }), (e) => e.code === 'refused');
  await assert.rejects(s.api.search({ query: 'x', lang: 'en' }), (e) => e.code === 'refused');
  assert.equal(s.calls.length, 1);
  s = stand((u) => (u.pathname.endsWith('/login') ? js({ token: TOKEN }) : t < 2 ? js({ message: KEY }, 403) : js({ data: [] })), { user: USER, password: PASS, now: () => t * 60_000 });
  await assert.rejects(s.api.search({ query: 'x', lang: 'en' }), (e) => { clean(e); return e.code === 'provider'; });
  const n403 = s.calls.length;
  t = 1;
  await assert.rejects(s.api.search({ query: 'x', lang: 'en' }), (e) => e.code === 'provider');
  assert.equal(s.calls.length, n403, 'nothing is asked while it is down');
  t = 6;
  assert.deepEqual(await s.api.search({ query: 'x', lang: 'en' }), [], 'and it works again with no restart');
  // a login that is refused ends it too, and the key is not tried on its own after that
  s = stand((u) => (u.pathname.endsWith('/login') ? js({}, 401) : js({ data: [] })), { user: USER, password: PASS });
  await assert.rejects(s.api.search({ query: 'x', lang: 'en' }), (e) => e.code === 'refused');
  await assert.rejects(s.api.search({ query: 'x', lang: 'en' }), (e) => e.code === 'refused');
  assert.equal(s.calls.length, 1);
  // a token that ended early: one new login, and a second refusal is final
  let logins = 0;
  s = stand((u) => (u.pathname.endsWith('/login') ? (logins++, js({ token: TOKEN + logins })) : js({}, 401)), { user: USER, password: PASS });
  await assert.rejects(s.api.search({ query: 'x', lang: 'en' }), (e) => e.code === 'refused');
  assert.equal(logins, 2);
  const n = s.calls.length;
  await assert.rejects(s.api.search({ query: 'x', lang: 'en' }), (e) => e.code === 'refused');
  assert.equal(s.calls.length, n);
});

test('a 429 is waited out as told: no request in the time, one after it, also with a date', async () => {
  let t = 1_000_000;
  let limited = true;
  const s = stand(() => (limited ? js({}, 429, { 'retry-after': '30' }) : js({ data: [] })), { now: () => t });
  await assert.rejects(s.api.search({ query: 'x', lang: 'en' }), (e) => e.code === 'busy' && e.status === 429 && /30 seconds/.test(e.message));
  t += 10_000;
  await assert.rejects(s.api.search({ query: 'x', lang: 'en' }), (e) => e.code === 'busy' && /20 seconds/.test(e.message));
  await assert.rejects(s.api.download(1), (e) => e.code === 'busy');
  assert.equal(s.calls.length, 1, 'nothing was asked while waiting');
  t += 20_000;
  limited = false;
  assert.deepEqual(await s.api.search({ query: 'x', lang: 'en' }), []);
  assert.equal(s.calls.length, 2);
  // a date, a number that is silly, and none at all
  for (const [h, want] of [[new Date(t + 60_000).toUTCString(), /(59|60) seconds/], ['999999', /3600 seconds/], ['0', /1 seconds/], [undefined, /5 seconds/]]) {
    const b = stand(() => js({}, 429, h === undefined ? {} : { 'retry-after': h }), { now: () => t });
    await assert.rejects(b.api.search({ query: 'x', lang: 'en' }), (e) => want.test(e.message), String(h));
  }
});

test('the daily limit is remembered until it ends, and the answer says when', async () => {
  let t = Date.parse('2030-01-01T10:00:00Z');
  const s = stand(() => js({ message: 'quota ' + KEY, reset_time_utc: '2030-01-02T03:04:05Z' }, 406), { now: () => t });
  await assert.rejects(s.api.download(1), (e) => e.code === 'daily' && e.status === 429 && /2030-01-02 03:04 UTC/.test(e.message));
  assert.deepEqual(s.api.daily, { until: Date.parse('2030-01-02T03:04:05Z') });
  assert.equal(s.api.left, 0);
  await assert.rejects(s.api.download(2), (e) => e.code === 'daily');
  assert.equal(s.calls.length, 1, 'not asked again');
  t = Date.parse('2030-01-02T03:04:06Z');
  assert.equal(s.api.daily, null);
  await assert.rejects(s.api.download(3), (e) => e.code === 'daily');
  assert.equal(s.calls.length, 2, 'asked again when the time has come');
  // no time given: a day. A time in the past or far away is not believed
  for (const reset of [undefined, 'soon', '2000-01-01T00:00:00Z', '2099-01-01T00:00:00Z']) {
    const b = stand(() => js({ reset_time_utc: reset }, 406), { now: () => t });
    await assert.rejects(b.api.download(1), (e) => e.code === 'daily');
    assert.equal(b.api.daily.until, t + 86_400_000, String(reset));
  }
  // the last download of the day is known from "remaining"
  const last = stand(() => js({ link: LINK, remaining: 0, reset_time_utc: '2030-01-03T00:00:00Z' }), { now: () => t });
  await last.api.download(1);
  await assert.rejects(last.api.download(2), (e) => e.code === 'daily');
  assert.equal(last.calls.length, 1);
});

test('without a key nothing is asked', async () => {
  const s = stand(() => js({}), { key: '' });
  assert.equal(s.api.hasKey, false);
  await assert.rejects(s.api.search({ query: 'x', lang: 'en' }), (e) => e.code === 'no-key');
  await assert.rejects(s.api.download(1), (e) => e.code === 'no-key');
  assert.equal(s.calls.length, 0);
});

test('a network error, a timeout and a bad answer say nothing of the address, the key or the link', async () => {
  const boom = new OpenSubtitles({ key: KEY, user: USER, password: PASS, gap: 0, fetch: async (u) => { throw Object.assign(new Error(`connect to ${u} with ${KEY} ${TOKEN} failed`), { cause: new Error(LINK) }); } });
  for (const f of [() => boom.search({ query: 'x', lang: 'en' }), () => boom.download(1), () => boom.file(LINK)]) {
    await assert.rejects(f(), (e) => { clean(e); assert.ok(e instanceof SubsError); assert.ok(!/opensubtitles\.com|https?:/.test(e.message)); return true; });
  }
});

test('requests are spaced, and one login serves several at once', async () => {
  let logins = 0;
  const times = [];
  const s = stand((u) => (u.pathname.endsWith('/login') ? (logins++, js({ token: TOKEN })) : (times.push(Date.now()), js({ data: [] }))), { user: USER, password: PASS, gap: 40 });
  await Promise.all([1, 2, 3].map(() => s.api.search({ query: 'x', lang: 'en' })));
  assert.equal(logins, 1);
  assert.ok(times[2] - times[0] >= 60, 'at least a gap between requests');
});

test('after a 5xx, a bad answer or a failed file fetch nothing is asked for 30 seconds, and the answer says so', async () => {
  const cases = {
    '5xx': (u) => js({}, 503),
    'bad answer': () => new Response('<html>', { status: 200 }),
    'a file that fails': (u) => (u.pathname === '/api/v1/download' ? js({ link: LINK, remaining: 5 }) : u.hostname === 'dl.opensubtitles.com' ? new Response('', { status: 500 }) : js({ data: [] })),
    'a connection that fails': () => { throw new Error('boom'); },
  };
  for (const [name, answer] of Object.entries(cases)) {
    let t = 1_000_000;
    const s = stand(answer, { now: () => t });
    const go = async () => (name === 'a file that fails' ? s.api.file((await s.api.download(1)).link) : s.api.search({ query: 'x', lang: 'en' }));
    await assert.rejects(go(), (e) => e.code === 'provider', name);
    const n = s.calls.length;
    t += 10_000;
    await assert.rejects(go(), (e) => e.code === 'provider' && /20 seconds/.test(e.message), name);
    await assert.rejects(s.api.search({ query: 'x', lang: 'en' }), (e) => e.code === 'provider', name);
    assert.equal(s.calls.length, n, name + ': a second click inside the pause sends nothing');
    t += 20_001;
    await assert.rejects(go(), (e) => e.code === 'provider', name);
    assert.ok(s.calls.length > n, name + ': it asks again after the pause');
  }
});
