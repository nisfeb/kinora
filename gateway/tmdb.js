// Titles, summaries, people and pictures from The Movie Database, for an owner who put a key
// in the config file and switched the lookup on. Nothing is sent otherwise.
// Age ratings are never taken from here: a wrong match could show a child the wrong film.
// TMDB's terms allow keeping its data for at most six months, so it is asked for again
// after three, and thrown away when the lookup is switched off.
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

const DAY = 86_400_000;
const FRESH = 90 * DAY;
const OLD = 150 * DAY; // still used when TMDB cannot be reached, not after this
const MISS = 7 * DAY;
const MAX_JSON = 8 << 20;
const MAX_IMG = 25 << 20;
const PIC = /^\/[A-Za-z0-9_-]{1,80}\.jpg$/;

const clean = (v, n = 300) => (typeof v === 'string' ? v.replace(/[\p{Cc}\p{Zl}\p{Zp}]|(?![\u200c\u200d])\p{Cf}/gu, ' ').trim().slice(0, n).toWellFormed() : '');
const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
const same = (s) => clean(s).toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/&/g, ' and ').replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const yearOf = (d) => (/^\d{4}-/.test(d ?? '') ? +d.slice(0, 4) : null);
const day = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d ?? '') ? d : '');
const pic = (p) => (typeof p === 'string' && PIC.test(p) ? p : null);

const WRITES = new Set(['Writer', 'Screenplay', 'Story', 'Teleplay']);
function people(cast, crew) {
  const out = [];
  for (const c of list(crew)) {
    const job = c.job === 'Director' ? 'director' : WRITES.has(c.job) ? 'writer' : null;
    const name = clean(c.name);
    if (job && name && !out.some((p) => p.name === name && p.job === job)) out.push({ name, role: '', job });
  }
  const actors = list(cast).sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9)).slice(0, 20)
    .map((c) => ({ name: clean(c.name), role: clean(c.character), job: 'actor' })).filter((p) => p.name);
  return [...actors, ...out.slice(0, 20)];
}

const shared = (d) => ({
  id: d.id, summary: clean(d.overview, 4000), tagline: clean(d.tagline),
  genres: list(d.genres).map((g) => clean(g.name, 100)).filter(Boolean).slice(0, 20),
  poster: pic(d.poster_path), backdrop: pic(d.backdrop_path),
});
const film = (d) => ({
  ...shared(d), title: clean(d.title), year: yearOf(d.release_date), aired: day(d.release_date),
  studio: clean(list(d.production_companies)[0]?.name), people: people(d.credits?.cast, d.credits?.crew),
});
const series = (d) => ({
  ...shared(d), title: clean(d.name), year: yearOf(d.first_air_date), aired: day(d.first_air_date),
  studio: clean(list(d.networks)[0]?.name), people: people(d.credits?.cast, d.credits?.crew),
});
const season = (d) => ({
  summary: clean(d.overview, 4000), poster: pic(d.poster_path),
  eps: Object.fromEntries(list(d.episodes).filter((e) => Number.isInteger(e.episode_number)).slice(0, 2000).map((e) => [e.episode_number, {
    title: clean(e.name), summary: clean(e.overview, 4000), aired: day(e.air_date), thumb: pic(e.still_path), people: people(e.guest_stars, e.crew),
  }])),
});

// The first result with the very same title, and a year at most one off when both are known.
// A film that matches nothing exactly gets nothing: a wrong poster is worse than none.
function match(results, kind, title, year) {
  const t = same(title);
  const names = kind === 'movie' ? ['title', 'original_title'] : ['name', 'original_name'];
  const hits = list(results).filter((r) => {
    const y = yearOf(r.release_date ?? r.first_air_date);
    return Number.isInteger(r.id) && r.adult !== true && names.some((n) => same(r[n]) === t) && (!year || (y && Math.abs(y - year) <= 1));
  });
  // with no year, two same-titled results are a remake and not one to guess
  return t && (year || hits.length < 2) ? hits.find((r) => yearOf(r.release_date ?? r.first_air_date) === year) ?? hits[0] : undefined;
}

// An error with a text that is safe to show: it never holds the address. `end` ends the whole pass.
const stop = (msg, end = false) => Object.assign(new Error(msg), { stop: true, end });

export class Tmdb {
  #db;
  #key;
  #api;
  #img;
  #now;
  #down = 0;
  #bad = 0; // failures in a row: one bad title must not keep the others from being asked

  constructor({ db, key = '', api = 'https://api.themoviedb.org/3', img = 'https://image.tmdb.org/t/p', now = Date.now }) {
    this.#db = db;
    this.#key = key;
    this.#api = api;
    this.#img = img;
    this.#now = now;
  }

  get on() {
    return Boolean(this.#key) && this.#db.prepare("SELECT value FROM settings WHERE key = 'tmdb'").get()?.value === 'true';
  }

  #row(key) {
    const r = this.#db.prepare('SELECT at, data FROM tmdb WHERE key = ?').get(key);
    return r && this.#now() - r.at < OLD ? { at: r.at, data: JSON.parse(r.data) } : null;
  }

  #put(key, data) {
    this.#db.prepare('INSERT OR REPLACE INTO tmdb (key, at, data) VALUES (?, ?, ?)').run(key, this.#now(), JSON.stringify(data));
    return data;
  }

  // What is known now, without asking: {...fields, at} or null.
  #known(key) {
    const r = this.on ? this.#row(key) : null;
    return r?.data ? { ...r.data, at: r.at } : null;
  }

  title(kind, title, year) {
    return this.#known(this.#name(kind, title, year));
  }

  season(id, n) {
    return this.#known(`season|${id}|${n}`);
  }

  #name = (kind, title, year) => `${kind}|${same(title)}|${year ?? ''}`;

  // An art row for a picture. The tag changes when the data was asked for again, so that a
  // picture is not kept for longer than the rest.
  art(path, size, at) {
    if (!path) return null;
    const p = `tmdb:${size}${path}`;
    return { tag: createHash('sha256').update(`${p}|${Math.floor(at / (60 * DAY))}`).digest('hex').slice(0, 12), path: p };
  }

  async #fetch(url, headers, max, sig) {
    const signals = [AbortSignal.timeout(15_000), ...(sig ? [sig] : [])];
    const r = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.any(signals) });
    const parts = [];
    let n = 0;
    if (r.ok) for await (const c of r.body) {
      if ((n += c.length) > max) throw new Error('too big');
      parts.push(c);
    } else await r.body?.cancel();
    return { status: r.status, wait: Number(r.headers.get('retry-after')) || 1, body: Buffer.concat(parts) };
  }

  async #get(path, query, sig) {
    try {
      const j = await this.#ask(path, query, sig);
      this.#bad = 0;
      return j;
    } catch (e) {
      if (++this.#bad >= 5) e.end = true;
      throw e;
    }
  }

  async #ask(path, query, sig) {
    const url = new URL(this.#api + path);
    for (const [k, v] of Object.entries(query)) if (v) url.searchParams.set(k, v);
    // the short key goes in the address, the long token in a header
    const short = /^[0-9a-f]{32}$/i.test(this.#key);
    if (short) url.searchParams.set('api_key', this.#key);
    const headers = { accept: 'application/json', 'user-agent': 'kinora', ...(short ? {} : { authorization: `Bearer ${this.#key}` }) };
    for (let i = 0; ; i++) {
      let r;
      try {
        r = await this.#fetch(url, headers, MAX_JSON, sig);
      } catch {
        throw stop('TMDB did not answer, it is asked again at the next scan');
      }
      if (r.status === 429 && i < 3) {
        await sleep(Math.min(r.wait, 10) * 1000, null, { signal: sig });
        continue;
      }
      if (r.status === 401 || r.status === 403) throw stop('TMDB did not accept the key in the config file', true);
      if (r.status === 404) return null;
      if (r.status !== 200) throw stop(`TMDB answered with error ${r.status}, it is asked again at the next scan`, r.status === 429);
      try {
        const j = JSON.parse(r.body.toString('utf8'));
        if (j && typeof j === 'object') return j;
      } catch { /* not JSON */ }
      throw stop('TMDB gave an answer that is not JSON');
    }
  }

  async #title({ kind, title, year }, sig) {
    const key = this.#name(kind, title, year);
    const r = this.#row(key);
    if (r && this.#now() - r.at < (r.data ? FRESH : MISS)) return [r.data, false];
    const at = kind === 'movie' ? '/movie' : '/tv';
    let hit;
    // the year in a file name can be one off, so the second search goes without it
    for (const y of year ? [year, null] : [null]) {
      const found = await this.#get(`/search${at}`, { query: title, [kind === 'movie' ? 'year' : 'first_air_date_year']: y }, sig);
      if ((hit = match(found?.results, kind, title, year))) break;
    }
    const d = hit && (await this.#get(`${at}/${hit.id}`, { append_to_response: 'credits' }, sig));
    return [this.#put(key, d ? { ...(kind === 'movie' ? film : series)(d), id: hit.id } : null), Boolean(d || r?.data)];
  }

  async #season(id, n, eps, sig) {
    const key = `season|${id}|${n}`;
    const r = this.#row(key);
    // a new episode is often listed before it has a summary or a picture
    const whole = [...eps].every((e) => r?.data?.eps[e]?.summary && r.data.eps[e].thumb);
    if (r && this.#now() - r.at < (whole ? FRESH : DAY)) return false;
    const d = await this.#get(`/tv/${id}/season/${n}`, {}, sig);
    const next = this.#put(key, d && season(d));
    return JSON.stringify(next) !== JSON.stringify(r?.data ?? null);
  }

  // Asks for what is not known yet: [{kind, title, year, seasons: Map(number to Set of episodes)}].
  // Gives {changed, error}. Everything learned before an error is kept.
  async fill(wants, sig) {
    if (!this.on) {
      const { changes } = this.#db.prepare('DELETE FROM tmdb').run();
      return { changed: changes > 0, error: null };
    }
    this.#db.prepare('DELETE FROM tmdb WHERE at < ?').run(this.#now() - OLD);
    let changed = false;
    let error = null;
    let next = 0;
    let end = false;
    this.#bad = 0;
    const work = async () => {
      while (next < wants.length && !end && !sig?.aborted && this.on) {
        const w = wants[next++];
        try {
          const [d, isNew] = await this.#title(w, sig);
          if (isNew) changed = true;
          if (d) for (const [n, eps] of w.seasons ?? []) if (await this.#season(d.id, n, eps, sig)) changed = true;
        } catch (e) {
          error ??= e.stop ? e.message : 'the TMDB lookup failed';
          if (e.end) end = true;
        }
      }
    };
    await Promise.all([work(), work(), work(), work()]);
    return { changed, error };
  }

  // The pictures that TMDB has for a title, for the owner's picker: {posters, backdrops}, each
  // [{path, w, h, lang}], best first. Asked for when the picker opens and kept for a day.
  // null when the lookup is off. Throws a safe text when TMDB cannot be asked.
  async images(kind, id, lang = 'en', sig) {
    if (!this.on || !Number.isInteger(id) || id < 1 || (kind !== 'movie' && kind !== 'show')) return null;
    const l = /^[a-z]{2}$/.test(lang) ? lang : 'en';
    const key = `images|${kind}|${id}|${l}`;
    const r = this.#row(key);
    if (r?.data && this.#now() - r.at < DAY) return r.data;
    let d;
    try {
      d = await this.#get(`/${kind === 'movie' ? 'movie' : 'tv'}/${id}/images`, { include_image_language: `${l},null` }, sig);
    } catch (e) {
      if (r?.data) return r.data; // the older list is still good
      throw e;
    }
    const some = (a) => list(a).filter((i) => pic(i.file_path)).sort((a, b) => (b.vote_average ?? 0) - (a.vote_average ?? 0)).slice(0, 30)
      .map((i) => ({ path: i.file_path, w: Number.isInteger(i.width) ? i.width : 0, h: Number.isInteger(i.height) ? i.height : 0, lang: typeof i.iso_639_1 === 'string' ? i.iso_639_1.slice(0, 5) : null }));
    return this.#put(key, { posters: some(d?.posters), backdrops: some(d?.backdrops) });
  }

  // The bytes of a picture named by art(). Throws when there is none.
  async image(path) {
    const m = /^tmdb:(w\d{3,4})(\/.+)$/.exec(path);
    if (!this.on) throw new Error('TMDB is off');
    if (!m || !PIC.test(m[2])) throw new Error('no such picture');
    // a page of posters must not wait fifteen seconds for each one
    if (this.#now() < this.#down) throw new Error('TMDB does not answer');
    let r;
    try {
      r = await this.#fetch(`${this.#img}/${m[1]}${m[2]}`, { 'user-agent': 'kinora' }, MAX_IMG);
    } catch (e) {
      this.#down = this.#now() + 60_000;
      throw e;
    }
    // only TMDB saying so is 'no such picture'. An outage, a limit or a page that is not a picture is not an answer about the file.
    if (r.status === 404 || r.status === 410) throw new Error('no such picture');
    if (r.status !== 200 || r.body[0] !== 0xff || r.body[1] !== 0xd8) throw new Error('TMDB did not give the picture');
    return r.body;
  }
}
