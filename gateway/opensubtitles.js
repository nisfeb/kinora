// The one place that knows OpenSubtitles.com. Its terms and API reference have not been read by a person yet,
// so everything below that rests on a path, a field name or a status code is an ASSUMPTION, listed here and in
// docs/FEATURES.md section 8. Nothing ships before somebody has checked them.
//
//  A1  Base address https://api.opensubtitles.com/api/v1, and every address that it or a file link names is https on
//      opensubtitles.com or below it.
//  A2  Headers: `Api-Key`, `User-Agent: Kinora v1`, and `Authorization: Bearer <token>` after a login.
//  A3  POST /login {username, password} gives {token}. A token lasts at least 20 hours. 401 or 403 means refused.
//  A4  GET /subtitles?episode_number&languages&query&season_number&type&year gives {data:[{attributes:{language,
//      release, hearing_impaired, download_count, files:[{file_id}]}}]}. The parameters are sent in sorted order.
//  A5  POST /download {file_id, sub_format:"srt"} gives {link, remaining, reset_time_utc}. 406 means the day's
//      downloads are used up, and may carry reset_time_utc. Without a login the same call works, with fewer a day.
//  A6  429 means wait for Retry-After (seconds or a date). 401 on any call, and 403 on the login, mean the key or login
//      is refused. A 403 on another call may be a block of one file or of a moment, so the provider counts as down for
//      five minutes.
//  A7  `link` is a plain file, or a redirect to one, reached without any credentials.
import { setTimeout as sleep } from 'node:timers/promises';
import { langOf, MAX_BYTES } from './substore.js';

const API = 'https://api.opensubtitles.com/api/v1';
const HOST = 'opensubtitles.com';
const UA = 'Kinora v1';
const TOKEN_MS = 20 * 3_600_000;
const DAY = 86_400_000;

// An error whose text is safe to show anybody. It never holds an address, a key, a name, a password or a link.
export class SubsError extends Error {
  constructor(code, message, status = 502) {
    super(message);
    this.code = code;
    this.status = status;
  }
}
const REFUSED = ['refused', 'OpenSubtitles did not accept the key or the account in the config file. Nothing more is asked until it is changed and Kinora restarts.'];
const clean = (v, n = 200) => (typeof v === 'string' ? v.replace(/[\p{Cc}\p{Zl}\p{Zp}]|(?![\u200c\u200d])\p{Cf}/gu, ' ').trim().slice(0, n).toWellFormed() : '');

// Is this one of OpenSubtitles' own addresses? https, no login in it, no odd port, the host itself or a name below it.
export function allowed(u) {
  const url = u instanceof URL ? u : URL.parse(String(u));
  return Boolean(url) && url.protocol === 'https:' && !url.username && !url.password && (url.port === '' || url.port === '443')
    && (url.hostname === HOST || url.hostname.endsWith('.' + HOST));
}

export class OpenSubtitles {
  #key; #user; #pass; #fetch; #now; #gap;
  #refused = false;
  #downUntil = 0;
  #token = null; #tokenAt = 0; #login = null;
  #busyUntil = 0; #dayUntil = 0; #left = null;
  #at = 0;

  constructor({ key = '', user = '', password = '', fetch = globalThis.fetch, now = Date.now, gap = 250 } = {}) {
    this.#key = key; this.#user = user; this.#pass = password; this.#fetch = fetch; this.#now = now; this.#gap = gap;
  }

  get hasKey() { return Boolean(this.#key); }
  // Downloads left today when the provider said, and when the day's limit returns when it is used up.
  get left() { return this.#left; }
  get daily() { return this.#now() < this.#dayUntil ? { until: this.#dayUntil } : null; }

  // At most about four requests a second, as the provider allows five.
  async #turn() {
    const t = Math.max(this.#now(), this.#at);
    this.#at = t + this.#gap;
    if (t > this.#now()) await sleep(t - this.#now());
  }

  // The provider failed or answered with nonsense. Nothing more is asked for 30 seconds, so a click does not log in and ask again.
  #down(ms = 30_000) {
    this.#downUntil = Math.max(this.#downUntil, this.#now() + ms);
    return this.#downError();
  }

  #downError() {
    return new SubsError('provider', `OpenSubtitles did not answer, or the answer cannot be used. Try again in ${Math.max(1, Math.ceil((this.#downUntil - this.#now()) / 1000))} seconds.`);
  }

  #gate() {
    if (!this.#key) throw new SubsError('no-key', 'No OpenSubtitles key is set in the config file.', 409);
    if (this.#refused) throw new SubsError(...REFUSED);
    if (this.#now() < this.#downUntil) throw this.#downError();
    const wait = Math.ceil((this.#busyUntil - this.#now()) / 1000);
    if (wait > 0) throw new SubsError('busy', `OpenSubtitles asked Kinora to wait. Try again in ${wait} seconds.`, 429);
  }

  // One request, with redirects followed by hand: each hop is checked before it is made. `secret` says whether
  // the key and token go with it, which is true for the API and never for a file link.
  async #send(url, { method = 'GET', body, secret, max, sig }) {
    let u = url;
    for (let hop = 0; ; hop++) {
      if (!allowed(u) || hop > 3) throw this.#down();
      await this.#turn();
      let r;
      try {
        r = await this.#fetch(u, {
          method: hop ? 'GET' : method, redirect: 'manual',
          headers: { 'user-agent': UA, accept: secret ? 'application/json' : '*/*', ...(secret && { 'api-key': this.#key, ...(this.#token && { authorization: `Bearer ${this.#token}` }), ...(body && hop === 0 && { 'content-type': 'application/json' }) }) },
          body: hop ? undefined : body,
          signal: AbortSignal.any([AbortSignal.timeout(20_000), ...(sig ? [sig] : [])]),
        });
      } catch {
        throw this.#down(); // what fetch says can name the address
      }
      if (r.status >= 300 && r.status < 400 && r.headers.get('location')) {
        await r.body?.cancel().catch(() => {});
        u = URL.parse(r.headers.get('location'), u);
        if (!u) throw this.#down();
        continue;
      }
      let got;
      try {
        got = await readCapped(r, max);
      } catch (e) {
        throw e?.code === 'provider' ? this.#down() : e;
      }
      return { status: r.status, headers: r.headers, body: got };
    }
  }

  async #sign() {
    if (!this.#user || !this.#pass) return; // searching needs only the key, and a download is then counted for the address
    if (this.#token && this.#now() - this.#tokenAt < TOKEN_MS) return;
    this.#login ??= (async () => {
      const r = await this.#send(new URL(API + '/login'), { method: 'POST', body: JSON.stringify({ username: this.#user, password: this.#pass }), secret: true, max: 1 << 20 });
      this.#answered(r, true);
      const t = json(r.body)?.token;
      if (r.status !== 200 || typeof t !== 'string' || !t) throw this.#down();
      this.#token = t;
      this.#tokenAt = this.#now();
    })().finally(() => { this.#login = null; });
    await this.#login;
  }

  // What every answer says: refused, or wait.
  #answered(r, login = false) {
    if (r.status === 403 && !login) {
      throw this.#down(5 * 60_000); // ponytail: a guess of five minutes, A6
    }
    if (r.status === 401 || r.status === 403) {
      this.#refused = true;
      this.#token = null;
      throw new SubsError(...REFUSED);
    }
    if (r.status === 429) {
      const h = r.headers.get('retry-after') ?? '';
      const s = /^\d+$/.test(h) ? Number(h) : Number.isFinite(Date.parse(h)) ? (Date.parse(h) - this.#now()) / 1000 : 5;
      this.#busyUntil = this.#now() + Math.min(Math.max(s, 1), 3600) * 1000;
      throw new SubsError('busy', `OpenSubtitles asked Kinora to wait. Try again in ${Math.ceil(Math.min(Math.max(s, 1), 3600))} seconds.`, 429);
    }
  }

  async #api(path, { query, body, sig }) {
    this.#gate();
    await this.#sign();
    const url = new URL(API + path);
    for (const k of Object.keys(query ?? {}).sort()) url.searchParams.set(k, query[k]);
    let r = await this.#send(url, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), secret: true, max: 1 << 20, sig });
    if (r.status === 401 && this.#token) { // the token ended early: one new login, and then a refusal is final
      this.#token = null;
      await this.#sign();
      r = await this.#send(url, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), secret: true, max: 1 << 20, sig });
    }
    return r;
  }

  // [{file, lang, release, hi, downloads}], at most 40, for one language.
  async search({ query, year, season, episode, type, lang }, sig) {
    const l = langOf(lang);
    if (!l || typeof query !== 'string' || !query.trim()) return [];
    const q = { languages: l, query: query.trim().slice(0, 200) };
    if (Number.isInteger(year)) q.year = String(year);
    if (Number.isInteger(season) && Number.isInteger(episode)) { q.season_number = String(season); q.episode_number = String(episode); }
    if (type === 'movie' || type === 'episode') q.type = type;
    const r = await this.#api('/subtitles', { query: q, sig });
    this.#answered(r);
    const j = json(r.body);
    if (r.status !== 200 || !Array.isArray(j?.data)) throw this.#down();
    const out = [];
    for (const d of j.data) {
      const a = d?.attributes;
      const file = a?.files?.[0]?.file_id;
      // a result in another language than the one asked for is not offered under this one
      if (!Number.isSafeInteger(file) || file < 1 || langOf(a.language) !== l) continue;
      out.push({ file, lang: l, release: clean(a.release), hi: a.hearing_impaired === true, downloads: Number.isSafeInteger(a.download_count) && a.download_count >= 0 ? a.download_count : null });
      if (out.length >= 40) break;
    }
    return out;
  }

  // Asks for one file. {link, left, until}. The link is checked here, and nobody else needs to see it.
  async download(file, sig) {
    if (this.#now() < this.#dayUntil) throw this.#dayError();
    const r = await this.#api('/download', { body: { file_id: file, sub_format: 'srt' }, sig });
    if (r.status === 406) {
      const at = Date.parse(json(r.body)?.reset_time_utc ?? '');
      this.#dayUntil = at > this.#now() && at < this.#now() + 2 * DAY ? at : this.#now() + DAY;
      this.#left = 0;
      throw this.#dayError();
    }
    this.#answered(r);
    const j = json(r.body);
    if (r.status !== 200 || typeof j?.link !== 'string' || !allowed(j.link)) throw this.#down();
    this.#left = Number.isSafeInteger(j.remaining) && j.remaining >= 0 ? j.remaining : null;
    if (this.#left === 0) {
      const at = Date.parse(j.reset_time_utc ?? '');
      this.#dayUntil = at > this.#now() && at < this.#now() + 2 * DAY ? at : this.#now() + DAY;
    }
    return { link: j.link };
  }

  #dayError() {
    return new SubsError('daily', 'The downloads of the day are used up. They come back ' + (this.#dayUntil ? 'at ' + new Date(this.#dayUntil).toISOString().replace('T', ' ').slice(0, 16) + ' UTC.' : 'tomorrow.'), 429);
  }

  // The bytes behind a link from download(), at most MAX_BYTES, with no key or token sent.
  async file(link, sig) {
    const r = await this.#send(new URL(link), { secret: false, max: MAX_BYTES, sig });
    if (r.status === 429) this.#answered(r);
    if (r.status !== 200) throw this.#down();
    return r.body;
  }
}

function json(b) {
  try {
    const j = JSON.parse(b.toString('utf8'));
    return j && typeof j === 'object' ? j : null;
  } catch {
    return null;
  }
}

// Reads the body and counts as it comes. Too much stops the read at once.
async function readCapped(r, max) {
  const len = Number(r.headers.get('content-length'));
  if (len > max) { await r.body?.cancel().catch(() => {}); throw new SubsError('too-big', 'The file is too big to be a subtitle.'); }
  const parts = [];
  let n = 0;
  try {
    if (r.body) for await (const c of r.body) {
      if ((n += c.length) > max) throw new SubsError('too-big', 'The file is too big to be a subtitle.');
      parts.push(c);
    }
  } catch (e) {
    await r.body?.cancel().catch(() => {});
    throw e instanceof SubsError ? e : new SubsError("provider", "OpenSubtitles did not answer, or the answer cannot be used. Try again in 30 seconds.");
  }
  return Buffer.concat(parts);
}
