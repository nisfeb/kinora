// Series that are kept in a library of films: which of its files are episodes, and of what.
import { sep } from 'node:path';
import { ageOf } from './ages.js';
import { looseTitle, parseName, titleYear } from './names.js';
import { cert } from './nfo.js';

// Only "S01E02" in the name of the file counts. "4x03" and dates are also found in the names of films.
const SXE = /(?<![a-z0-9])s\d{1,2}[ ._-]?e\d{1,3}(?!\d)/i;
const same = (a, b) => a.toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, '') === b.toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, '');

// files: [{ path, root, dir, p }], p being the film that parseName made of it. Gives a map from the file to what
// parseName would give for an episode. sent(e, f): the key that the agent was sent this episode for, or just whether it was.
// The file names the show, since a folder above may hold films too ("Complete Collection").
export function episodesIn(files, sent) {
  const out = new Map(), sets = new Map();
  for (const f of files) {
    const dirs = f.path.slice(f.root.length + 1).split(sep), base = dirs.pop();
    if (!SXE.test(base)) continue;
    const p = parseName(base, 'show');
    // ponytail: "S01E02.avi" names no show and stays a film. Take the name from the folder if that turns up.
    if (!p.eps.length || p.show === 'Unknown') continue;
    const at = dirs.map((d) => titleYear(d)), own = at.findIndex((d) => same(d.title, p.show));
    const e = { ...p, show: at[own]?.title ?? p.show, year: at.find((d) => d.year && same(d.title, p.show))?.year ?? p.year, top: own < 0 ? null : dirs.slice(0, own + 1).join('/') };
    e.own = { show: e.show, year: e.year }; // before the year of the first season goes on all
    out.set(f, e);
    // each season may have its own year in its folder, and the show began in the first
    const k = JSON.stringify([f.root, dirs[0] ?? e.year, e.show.toLowerCase()]);
    (sets.get(k) ?? sets.set(k, []).get(k)).push(e);
  }
  for (const set of sets.values()) {
    const years = set.map((e) => e.year).filter(Boolean);
    for (const e of set) e.year = years.length ? Math.min(...years) : null;
  }
  // "Heat S01E02 behind the scenes" beside the film Heat is an extra of it, and stays what it was.
  // One that was sent as an episode stays one, or it would lose its id when the others are away for a while.
  // ponytail: two such files with numbers of their own still make a show, as a series may have a film of its name.
  const lone = new Set([...sets.values()].filter((set) => new Set(set.map((e) => `${e.season} ${e.eps}`)).size === 1).flat());
  for (const [f, e] of out) if (lone.has(e) && !sent(e, f) && files.some((o) => o.dir === f.dir && !SXE.test(o.path.slice(o.dir.length)) && same(o.p.title, e.show))) out.delete(f);
  oneName(out, [...sets.values()], sent);
  return out;
}

// "Lodgers S01E01" and "The Lodgers (2008) S01E01" are of "Lodgers (2008)", as copies of a film are one item (sameFilms).
// Two shows that the agent has already stay two, since the limits of one would go. near: the files of shows that may be
// the same one, though they stay apart. A new show starts with the limits of those.
function oneName(out, sets, sent) {
  const info = new Map([...out].map(([f, e]) => [e, { f, ms: f.ms, key: String(sent(e, f)) }])), names = new Map();
  for (const set of sets.map((x) => x.filter((e) => info.has(e))).filter((x) => x.length)) {
    const k = looseTitle(set[0].show);
    (names.get(k) ?? names.set(k, []).get(k)).push({ set, show: set[0].show, year: set[0].year, as: set.map((e) => info.get(e).key).filter((x) => x.startsWith('e|')).map((x) => x.split('|', 3).join('|')) });
  }
  for (const all of names.values()) {
    const years = [...new Set(all.map((s) => s.year).filter(Boolean))];
    all.sort((a, b) => !a.year - !b.year || (a.show < b.show ? -1 : 1));
    for (const s of all) {
      const to = all.find((o) => o.year === (s.year ?? (years.length === 1 ? years[0] : null)));
      if (!to || to.show === s.show && to.year === s.year || (to.as.length && s.as.length && !s.as.some((x) => to.as.includes(x)))) continue;
      const both = s.set.flatMap((e) => to.set.filter((o) => o.season === e.season && o.eps[0] === e.eps[0]).map((o) => [info.get(e).ms, info.get(o).ms]));
      if (both.filter(([a, b]) => Math.max(a, b) > Math.min(a, b) * 1.15).length * 2 > both.length) continue; // a remake
      for (const e of s.set) Object.assign(e, { show: to.show, year: to.year });
    }
    for (const s of all) for (const o of all) {
      const [a, b] = [s.set[0], o.set[0]];
      if (a.show.toLowerCase() === b.show.toLowerCase() && a.year === b.year || a.year && b.year && Math.abs(a.year - b.year) > 1) continue;
      for (const e of s.set) (e.near ??= []).push(...o.set.map((x) => info.get(x).f));
    }
  }
}

// as the agent compares labels
const low = (l) => l.replace(/[A-Z]/g, (c) => c.toLowerCase());

// The limits for a show or a season with these episodes: who may see it may see at least one of them, and no episode
// becomes visible to anybody by inheriting them. null when no limits do that, such as when each episode has another label.
export function limitsOf(eps) {
  const sets = eps.map((e) => new Set((e.labels ?? []).map(low)));
  const labels = (eps[0].labels ?? []).filter((l) => sets.every((s) => s.has(low(l))));
  const all = new Set(labels.map(low));
  const fit = eps.filter((e, i) => [...sets[i]].every((l) => all.has(l)));
  if (fit.some((e) => !e.rating)) return { rating: null, labels };
  // an unrated episode would inherit a rating, and so be seen by those who may see nothing unrated
  if (!fit.length || eps.some((e) => !e.rating)) return null;
  return { rating: fit.map((e) => e.rating).sort((a, b) => (ageOf(a) ?? 99) - (ageOf(b) ?? 99))[0], labels };
}

const two = (n) => String(n).padStart(2, '0');
const asFilm = (e, season, show) => {
  const name = `${show.title} S${two(season.index)}E${two(e.index)}`;
  const { thumb, ...art } = e.art;
  return { ...e, kind: 'movie', parent: null, index: null, title: e.title === `Episode ${e.index}` ? name : `${name} ${e.title}`, sort: `${show.sort} ${e.sort} ${two(season.index)}`, art: thumb ? { ...art, poster: thumb } : art };
};

// The parent of what waits. No item has this id, and the agent shows an item without its parent to nobody. The owner
// finds it all the same (mirror.visible).
const NOWHERE = '0'.repeat(16);
// whether what the agent has for a show or a season is at least as strict as these limits
const covers = (i, lim) => {
  const has = new Set((i.labels ?? []).map(low)), [a, b] = [ageOf(i.rating ?? ''), ageOf(lim.rating ?? '')];
  return lim.labels.every((l) => has.has(low(l))) && (!lim.rating || i.rating === lim.rating || (a !== null && b !== null && a >= b));
};
export const limitsKey = (i) => (i ? JSON.stringify([i.rating ?? null, i.labels ?? []]) : null);
// whether an episode would be seen by more people below a show or a season with these limits
const opens = (i, e) => (!e.rating && ageOf(i.rating ?? '') !== null) || !(i.labels ?? []).every((l) => (e.labels ?? []).some((m) => low(m) === low(l)));
const limited = (i) => !!i && (!!i.rating || i.labels?.length > 0);

// Gives the shows of a film library and their seasons the limits of their episodes. They are new items where there were
// only films, and a profile or a friend that may see none of the episodes must not learn the name.
// The limits come from what the agent has for the episodes (now), so with the owner's edits, and they go on the show and
// the season alone. On an episode they would make an edit permanent. Until the agent has every episode as it is now, the
// show stays as it was, what was a film stays one, and a new episode is hidden.
// A show that has to stay as it was is hidden when that is too mild for its episodes by now. The same goes for one that
// cannot be read, when its limits would open an episode. ponytail: also when the owner put them on the show.
// Changes items, art and kept, and gives the ids to wait for. bare: gets [iid, path] of the pictures that a show or a
// season may not keep, since they are of an episode that has limits by now. seen: gets the limits that this went by, so
// that a change of them can be told.
export function settle({ items, art, kept, prev, digest, now, down, bare, seen }) {
  const kids = new Map(), swap = new Map(), wait = [];
  for (const i of items) if (i.parent) (kids.get(i.parent) ?? kids.set(i.parent, []).get(i.parent)).push(i);
  for (const show of items) {
    if (show.kind !== 'show') continue;
    const seasons = kids.get(show.id), groups = seasons.map((n) => kids.get(n.id)), eps = groups.flat(), ups = [show, ...seasons];
    if (down) {
      for (const i of [...ups, ...eps]) kept.add(i.id);
      continue;
    }
    for (const e of eps) seen.set(e.id, limitsKey(now(e.id)));
    const film = new Map(seasons.flatMap((n) => kids.get(n.id).map((e) => [e, asFilm(e, n, show)])));
    const hidden = (i) => ({ ...i, parent: NOWHERE });
    const stale = eps.filter((e) => !now(e.id) || ![e, film.get(e), hidden(e)].some((i) => digest(i) === prev.get(e.id)));
    if (stale.length || kept.has(show.id)) {
      const held = kept.has(show.id);
      for (const i of ups) kept.add(i.id);
      const fits = ups.every((i, n) => {
        const has = now(i.id), known = (n ? groups[n - 1] : eps).map((e) => now(e.id)).filter(Boolean);
        const lim = has && known.length ? limitsOf(known) : null;
        return !has || (lim && covers(has, lim) && !(held && known.some((e) => opens(has, e))));
      });
      if (!fits) {
        kept.delete(show.id);
        swap.set(show.id, hidden(show));
      }
      const strict = new Set(eps.filter((e) => limited(now(e.id))).map((e) => e.id));
      for (const [iid, k, , path] of art) if (k === 'thumb' && strict.has(iid)) for (const i of ups) bare.push([i.id, path]);
      for (const e of eps) {
        const was = now(e.id);
        if (was?.kind === 'movie') swap.set(e.id, film.get(e));
        else if (was?.parent !== e.parent || !now(e.parent) || !now(show.id)) swap.set(e.id, hidden(e));
      }
      for (const e of stale) if (!kept.has(e.id)) wait.push(e.id);
      continue;
    }
    const lims = [eps, ...groups].map((l) => limitsOf(l.map((e) => now(e.id))));
    if (!lims.includes(null)) {
      ups.forEach((i, n) => {
        // What an NFO says of the show counts only so far as no episode gains by it. Beside an unrated one the rating
        // stays an unrated one too, and at least as strict. A label that not all have would open them to who may see it.
        const said = [...new Set([lims[n].rating ?? (i.rating && 'NR'), i.rating].filter(Boolean))];
        swap.set(i.id, { ...i, rating: said.length > 1 ? cert(said.join(' / ')) : said[0] ?? null, labels: lims[n].labels });
      });
    } else if (ups.some((i) => limited(now(i.id)))) {
      // As films they would lose what the show says, so the whole series is hidden. It goes out without the limits that
      // were made here before. When it has none then, neither from an NFO nor from the owner, the next turn makes films.
      swap.set(show.id, hidden(show));
      for (const i of ups) seen.set(i.id, limitsKey(now(i.id)));
      for (const i of [hidden(show), ...seasons]) if (digest(i) !== prev.get(i.id)) wait.push(i.id);
    } else {
      // the episodes stay films, each with its own limits
      for (const i of ups) swap.set(i.id, null);
      for (const e of eps) swap.set(e.id, film.get(e));
    }
  }
  const all = items.map((i) => (swap.has(i.id) ? swap.get(i.id) : i)).filter(Boolean);
  items.splice(0, Infinity, ...all);
  for (const a of art) if (a[1] === 'thumb' && swap.get(a[0])?.kind === 'movie') a[1] = 'poster';
  const pics = art.filter((a) => swap.get(a[0]) !== null);
  art.splice(0, Infinity, ...pics);
  return wait;
}
