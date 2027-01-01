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
// Each entry has its own span, 90 days plus or minus 15, so that what was asked in one run does not run out in one run.
const fresh = (key) => FRESH + (createHash('sha256').update(String(key)).digest()[0] % 31 - 15) * DAY;
const MAX_JSON = 8 << 20;
const MAX_IMG = 25 << 20;
const SLOTS = 4; // requests in flight, so that TMDB's limit of about 40 a second is far away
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

// Who is in a title, with TMDB's id and picture. Not part of `people`, which crosses ships.
function faces(cast, crew) {
  const out = [];
  const add = (c) => {
    const name = clean(c.name);
    if (name && Number.isInteger(c.id) && !out.some((f) => f.id === c.id)) out.push({ name, id: c.id, photo: pic(c.profile_path) });
  };
  list(cast).sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9)).slice(0, 20).forEach(add);
  list(crew).filter((c) => c.job === 'Director').slice(0, 5).forEach(add);
  return out;
}
const ids = (r) => list(r?.results).map((x) => x.id).filter((i) => Number.isInteger(i)).slice(0, 20);

// The best trailer: the official one first. Only a YouTube key of eleven characters is kept, since it goes into an address.
const trailer = (d) => {
  const t = list(d.videos?.results).filter((x) => x.site === 'YouTube' && x.type === 'Trailer' && typeof x.key === 'string' && /^[\w-]{11}$/.test(x.key));
  return (t.find((x) => x.official === true) ?? t[0])?.key ?? null;
};
// "James Bond Collection" is shown as "James Bond". A name that is only the word is kept whole.
const setName = (c) => clean(c?.name, 100).replace(/ Collection$/i, '') || clean(c?.name, 100);

const V = 4; // the version of what is kept: a row of an older one is asked for again, by its id
const shared = (d) => ({
  v: V, trailer: trailer(d), faces: faces(d.credits?.cast, d.credits?.crew), recs: ids(d.recommendations),
  id: d.id, summary: clean(d.overview, 4000), tagline: clean(d.tagline),
  genres: list(d.genres).map((g) => clean(g.name, 100)).filter(Boolean).slice(0, 20),
  poster: pic(d.poster_path), backdrop: pic(d.backdrop_path),
  runtime: Number.isInteger(d.runtime) ? d.runtime : null, seasons: list(d.seasons).filter((s) => Number.isInteger(s.season_number) && s.season_number > 0).slice(0, 100).map((s) => ({ n: s.season_number, eps: Number.isInteger(s.episode_count) ? s.episode_count : 0, aired: day(s.air_date) })), // the length of a film in minutes, and the seasons of a show (routes/health.js)
});
const film = (d) => ({
  ...shared(d), title: clean(d.title), year: yearOf(d.release_date), aired: day(d.release_date),
  studio: clean(list(d.production_companies)[0]?.name),
  coll: Number.isInteger(d.belongs_to_collection?.id) ? d.belongs_to_collection.id : null, collection: setName(d.belongs_to_collection), people: people(d.credits?.cast, d.credits?.crew),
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

// The looser reading, for a name that matched nothing exactly: file names leave out "The", the year and
// apostrophes, write 2 for II, and have words around the title ("007 James Bond Goldfinger").
const ROMAN = { ii: '2', iii: '3', iv: '4', vi: '6', vii: '7', viii: '8', ix: '9' };
const words = (s) => same(s).split(' ').filter(Boolean);
const plain = (s) => {
  const w = words(s);
  const some = w.filter((x) => !/^(?:the|an?|and)$/.test(x));
  return (some.length ? some : w).map((x) => ROMAN[x] ?? x).join('');
};
const votes = (r) => (Number.isFinite(r.vote_count) ? r.vote_count : 0);

// The name itself, then what is left without words at its end or its start, longest first. One word alone,
// or less than half of the words, says too little when there is no year to check it with. "01" is a place in
// a folder, and the number of a sequel is never left out: "X-Men 3" is not "X-Men".
function runs(title, year) {
  const w = words(title);
  if (/^0\d$/.test(w[0]) && w.length > 1) w.shift();
  const out = [w.join(' ')];
  for (let cut = 1; cut < w.length && out.length < 14; cut++) {
    const n = w.length - cut;
    if (year ? n === 1 && w.length > 5 : n < 2 || n < w.length / 2) break;
    const sequel = !year && cut === 1 && /^\d+$/.test(ROMAN[w[n]] ?? w[n]);
    for (const r of [w.slice(cut), ...(sequel ? [] : [w.slice(0, n)])]) if (plain(r.join(' ')).length > 3) out.push(r.join(' '));
  }
  return out;
}

// Those that could be it, best known first. With no year the best known must stand far above the next, or it is a guess.
const could = (results, year) => list(results).filter((r) => {
  const y = yearOf(r.release_date ?? r.first_air_date);
  return Number.isInteger(r.id) && r.adult !== true && (!year || (y && Math.abs(y - year) <= 1));
}).sort((a, b) => votes(b) - votes(a));
const KNOWN = { movie: 100, show: 30 }; // votes
// `part` is how much of the name was used: a small part must be the name of something very well known.
function best(hits, kind, year, part) {
  const [a, b] = hits;
  if (!a || votes(a) < (part < 0.5 ? 10 * KNOWN[kind] : !year ? KNOWN[kind] : part < 1 ? 20 : 0)) return undefined;
  return year || !b || votes(a) >= 3 * votes(b) ? a : undefined;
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
  #quiet = 0; // on-demand questions wait until then after one failed
  #busy = 0;
  #queue = [];
  #gap;
  #at = 0; // when the next request may start
  #flight = new Map();
  #rev = 0; // up by one whenever what is kept changes
  #bad = 0; // failures in a row: one bad title must not keep the others from being asked

  constructor({ db, key = '', api = 'https://api.themoviedb.org/3', img = 'https://image.tmdb.org/t/p', now = Date.now, gap = 100 }) {
    this.#gap = gap; // between the starts of two requests, so that a long run is no burst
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

  get rev() {
    return this.#rev;
  }

  #put(key, data) {
    this.#rev++;
    this.#db.prepare('INSERT OR REPLACE INTO tmdb (key, at, data) VALUES (?, ?, ?)').run(key, this.#now(), JSON.stringify(data));
    return data;
  }

  // What is known now, without asking: {...fields, at} or null.
  #known(key) {
    const r = this.on ? this.#row(key) : null;
    return r?.data ? { ...r.data, at: r.at } : null;
  }

  // A name only points at the entry of its id, so that one film is kept once, whatever it was found by.
  title(kind, title, year) {
    const p = this.#known(this.#name(kind, title, year))?.p;
    return p ? this.#known(`by|${kind}|${p}`) : null;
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
    return { status: r.status, wait: Number(r.headers.get('retry-after')) > 0 ? Number(r.headers.get('retry-after')) : 1, body: Buffer.concat(parts) };
  }

  async #get(path, query, sig, bg = false) {
    try {
      const j = await this.#ask(path, query, sig, bg);
      this.#bad = 0;
      return j;
    } catch (e) {
      if (++this.#bad >= 5) e.end = true;
      throw e;
    }
  }

  // bg: part of a long run. What the owner asks for goes before it.
  async #slot(f, bg = false) {
    if (this.#busy >= SLOTS) await new Promise((r) => (bg ? this.#queue.push(r) : this.#queue.unshift(r)));
    else this.#busy++;
    try {
      const t = Math.max(Date.now(), this.#at);
      this.#at = t + this.#gap;
      if (t > Date.now()) await sleep(t - Date.now());
      return await f();
    } finally {
      const next = this.#queue.shift();
      if (next) next(); // the slot passes on
      else this.#busy--;
    }
  }

  async #ask(path, query, sig, bg = false) {
    const url = new URL(this.#api + path);
    for (const [k, v] of Object.entries(query)) if (v) url.searchParams.set(k, v);
    // the short key goes in the address, the long token in a header
    const short = /^[0-9a-f]{32}$/i.test(this.#key);
    if (short) url.searchParams.set('api_key', this.#key);
    const headers = { accept: 'application/json', 'user-agent': 'kinora', ...(short ? {} : { authorization: `Bearer ${this.#key}` }) };
    for (let i = 0; ; i++) {
      let r;
      try {
        r = await this.#slot(() => this.#fetch(url, headers, MAX_JSON, sig), bg);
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

  async #title({ kind, title, year }, sig, bg = false) {
    const key = this.#name(kind, title, year);
    const r = this.#row(key);
    const there = r?.data?.p && this.#row(`by|${kind}|${r.data.p}`);
    if (r && this.#now() - r.at < (r.data ? fresh(key) : MISS) && (!r.data || there?.data?.v >= 2)) {
      // a kept row of an older version is asked for by its id only, one request, and the match stays
      if (there?.data && there.data.v < V) {
        const [d, isNew] = await this.#byid(kind, r.data.p, sig, false, bg);
        return [d ?? there.data, isNew];
      }
      return [there?.data ?? null, false];
    }
    const at = kind === 'movie' ? '/movie' : '/tv';
    let hit;
    // the year in a file name can be one off, so the second search goes without it
    for (const y of year ? [year, null] : [null]) {
      const found = await this.#get(`/search${at}`, { query: title, [kind === 'movie' ? 'year' : 'first_air_date_year']: y }, sig, bg);
      if ((hit = match(found?.results, kind, title, year))) break;
    }
    hit ??= await this.#loose(kind, title, year, sig, bg);
    const [d] = hit ? await this.#byid(kind, hit.id, sig, false, bg) : [null];
    this.#put(key, d ? { p: hit.id } : null);
    return [d, Boolean(d || r?.data)];
  }

  async #loose(kind, title, year, sig, bg) {
    const at = kind === 'movie' ? '/movie' : '/tv';
    const names = kind === 'movie' ? ['title', 'original_title'] : ['name', 'original_name'];
    const all = runs(title, year);
    for (const run of all) {
      const found = await this.#get(`/search${at}`, { query: run, [kind === 'movie' ? 'year' : 'first_air_date_year']: null }, sig, bg);
      const near = could(found?.results, year);
      const it = plain(run);
      const like = (f) => near.filter((r) => names.some((n) => f(r[n] ?? '')));
      const hits = like((n) => plain(n) === it);
      const hit = best(hits, kind, year, words(run).length / words(all[0]).length);
      // "Fast and Furious" is a well known film by itself, and not "The Fast and the Furious"
      const exact = like((n) => same(n) === run).filter((r) => votes(r) >= KNOWN[kind]);
      if (hit && (!exact.length || exact.includes(hit))) return hit;
      if (hits.length && !year) return undefined; // a remake, and not one to guess
      if (hits.length) continue;
      // another name of a well known title: "Star Trek TNG"
      for (const r of near.slice(0, year ? 2 : 1).filter((r) => votes(r) >= KNOWN[kind])) {
        const also = await this.#get(`${at}/${r.id}/alternative_titles`, {}, sig, bg);
        if (list(also?.titles ?? also?.results).some((x) => plain(x.title ?? '') === it)) return r;
      }
    }
    return undefined;
  }

  // An entry that the owner chose, kept by its id. Asked for again when old, or when force.
  async #byid(kind, id, sig, force = false, bg = false) {
    const key = `by|${kind}|${id}`;
    const r = this.#row(key);
    if (!force && r?.data?.v === V && this.#now() - r.at < fresh(key)) return [r.data, false];
    const d = await this.#get(`${kind === 'movie' ? '/movie' : '/tv'}/${id}`, { append_to_response: 'credits,recommendations,videos' }, sig, bg);
    if (!d || d.adult === true || d.id !== id) return [null, false]; // an answer for another id is no answer
    const next = this.#put(key, { ...(kind === 'movie' ? film : series)(d), id });
    return [next, JSON.stringify(next) !== JSON.stringify(r?.data)];
  }

  // The owner's choice, confirmed by TMDB: the entry, or null when TMDB has no such film or show.
  async pick(kind, id, sig) {
    if (!this.on || !Number.isInteger(id) || id < 1 || (kind !== 'movie' && kind !== 'show')) return null;
    return (await this.#byid(kind, id, sig, true))[0];
  }

  // What TMDB has under a name, for the owner's choice: [{id, title, year, summary, poster}], at most 10.
  async search(kind, query, year, sig) {
    if (!this.on || typeof query !== 'string' || !query.trim() || (kind !== 'movie' && kind !== 'show')) return [];
    const f = await this.#get(kind === 'movie' ? '/search/movie' : '/search/tv', { query: query.trim().slice(0, 200), [kind === 'movie' ? 'year' : 'first_air_date_year']: Number.isInteger(year) ? year : null }, sig);
    return list(f?.results).filter((x) => Number.isInteger(x.id) && x.adult !== true).slice(0, 10)
      .map((x) => ({ id: x.id, title: clean(x.title ?? x.name), year: yearOf(x.release_date ?? x.first_air_date), summary: clean(x.overview, 300), poster: pic(x.poster_path) }));
  }

  async #season(id, n, eps, sig, bg = false) {
    const key = `season|${id}|${n}`;
    const r = this.#row(key);
    // a new episode is often listed before it has a summary or a picture, so such a season is asked again after a week
    const whole = [...eps].every((e) => r?.data?.eps[e]?.summary && r.data.eps[e].thumb);
    if (r && this.#now() - r.at < (whole ? fresh(key) : MISS)) return false;
    const d = await this.#get(`/tv/${id}/season/${n}`, {}, sig, bg);
    const next = this.#put(key, d && season(d));
    return JSON.stringify(next) !== JSON.stringify(r?.data ?? null);
  }

  // Asks for what is not known yet: [{kind, title, year, id?, seasons: Map(number to Set of episodes)}].
  // Gives {changed, error}, where changed is what was not handed to on.part yet. Everything learned
  // before an error is kept. The owner's choices (with an id) go first. on.part() is called after every
  // `every` titles when something changed, so that a long run shows what it has and loses nothing by
  // a stop. on.tick(done, total) tells how far it is.
  async fill(wants, sig, on = {}, every = 500) {
    if (!this.on) {
      const { changes } = this.#db.prepare('DELETE FROM tmdb').run();
      if (changes) this.#rev++;
      return { changed: changes > 0, error: null };
    }
    this.#db.prepare('DELETE FROM tmdb WHERE at < ?').run(this.#now() - OLD);
    // what an earlier way of matching did not find is asked again at once, and not after a week
    if (this.#db.prepare("INSERT INTO settings VALUES ('tmdb.match', '2') ON CONFLICT(key) DO UPDATE SET value = '2' WHERE value <> '2'").run().changes) {
      this.#db.prepare("DELETE FROM tmdb WHERE data = 'null' AND (key LIKE 'movie|%' OR key LIKE 'show|%')").run();
    }
    const todo = [...wants].sort((a, b) => Boolean(b.id) - Boolean(a.id));
    let dirty = false;
    let error = null;
    let next = 0;
    let done = 0;
    let since = 0;
    let end = false;
    let part = null;
    this.#bad = 0;
    const work = async () => {
      while (next < todo.length && !end && !sig?.aborted && this.on) {
        const w = todo[next++];
        try {
          const [d, isNew] = await (w.id ? this.#byid(w.kind, w.id, sig, false, true) : this.#title(w, sig, true));
          if (isNew) dirty = true;
          if (d) for (const [n, eps] of w.seasons ?? []) if (await this.#season(d.id, n, eps, sig, true)) dirty = true;
        } catch (e) {
          error ??= e.stop ? e.message : 'the TMDB lookup failed';
          if (e.end) end = true;
        }
        done++;
        since++;
        on.tick?.(done, todo.length);
        if (on.part && dirty && since >= every && !part && !sig?.aborted) {
          dirty = false;
          since = 0;
          part = Promise.resolve(on.part()).catch(() => { dirty = true; }).finally(() => { part = null; });
          await part;
        }
      }
    };
    await Promise.all([work(), work(), work(), work()]);
    await part;
    return { changed: dirty, error };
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

  // What TMDB knows of a title that the owner chose by its id. Only from what was kept, never asked for.
  byId(kind, id) {
    return Number.isInteger(id) && (kind === 'movie' || kind === 'show') ? this.#known(`by|${kind}|${id}`) : null;
  }

  // A person's page: {bio, born, died, place, photo}, all empty when unknown, or null. It asks once
  // for a person, keeps the answer like the rest, and never fails the page: a question that goes wrong gives
  // what was kept, or nothing, and TMDB is left alone for a minute.
  async person(id) {
    if (!this.on || !Number.isInteger(id) || id < 1) return null;
    const key = `person|${id}`;
    const r = this.#row(key);
    if (r && this.#now() - r.at < (r.data ? fresh(key) : MISS)) return r.data;
    if (this.#now() < this.#quiet) return r?.data ?? null;
    if (!this.#flight.has(key)) {
      const p = this.#get(`/person/${id}`, {}, AbortSignal.timeout(4000)).then((d) => this.#put(key, d && {
        id, bio: clean(d.biography, 6000), born: day(d.birthday), died: day(d.deathday), place: clean(d.place_of_birth), photo: pic(d.profile_path),
      }), () => {
        this.#quiet = this.#now() + 60_000;
        return r?.data ?? null;
      }).finally(() => this.#flight.delete(key));
      this.#flight.set(key, p);
    }
    return this.#flight.get(key);
  }

  // The tag in an address for a person's picture. It says nothing about who it is.
  tag(path) {
    return createHash('sha256').update(`photo|${path}`).digest('hex').slice(0, 12);
  }

  // The bytes of a picture named by art(). Throws when there is none.
  async image(path) {
    const m = /^tmdb:([wh]\d{2,4})(\/.+)$/.exec(path);
    if (!this.on) throw new Error('TMDB is off');
    if (!m || !PIC.test(m[2])) throw new Error('no such picture');
    // a page of posters must not wait fifteen seconds for each one
    if (this.#now() < this.#down) throw new Error('TMDB does not answer');
    let r;
    try {
      r = await this.#slot(() => this.#fetch(`${this.#img}/${m[1]}${m[2]}`, { 'user-agent': 'kinora' }, MAX_IMG));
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
