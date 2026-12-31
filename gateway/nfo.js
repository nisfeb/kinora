import { ageOf } from './ages.js';

// A small tolerant reader for Kodi NFO files. It never expands entities
// that a file defines, never fetches anything and bounds its own work.
const MAX_CHARS = 1 << 18;
const MAX_NODES = 20000;
const MAX_DEPTH = 16;
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const TAG = /<(\/)?([A-Za-z_][\w:.-]*)([^>]*)>/y;

const unesc = (s) =>
  s.replace(/&(?:#(\d{1,7})|#x([0-9a-fA-F]{1,6})|(\w+));/g, (m, d, h, n) => {
    if (n) return ENT[n] ?? m;
    const c = d ? +d : parseInt(h, 16);
    const ok = c === 9 || c === 10 || c === 13 || (c >= 32 && c <= 0x10ffff && !(c >= 0xd800 && c <= 0xdfff));
    return ok ? String.fromCodePoint(c) : '';
  });

// Returns a tree of {name, text, kids}, or null when it is too big or too deep.
function xml(text) {
  const root = { name: '', text: '', kids: [] };
  const stack = [root];
  let i = 0;
  let nodes = 0;
  while (i < text.length) {
    const lt = text.indexOf('<', i);
    const top = stack[stack.length - 1];
    top.text += unesc(text.slice(i, lt < 0 ? text.length : lt));
    if (lt < 0) break;
    i = lt;
    if (text.startsWith('<!--', i)) {
      const e = text.indexOf('-->', i + 4);
      i = e < 0 ? text.length : e + 3;
    } else if (text.startsWith('<![CDATA[', i)) {
      const e = text.indexOf(']]>', i + 9);
      top.text += text.slice(i + 9, e < 0 ? text.length : e);
      i = e < 0 ? text.length : e + 3;
    } else if (text.startsWith('<!', i) || text.startsWith('<?', i)) {
      // doctype and declarations are skipped whole, so no entity is ever defined
      const e = text.indexOf('>', i);
      i = e < 0 ? text.length : e + 1;
    } else {
      TAG.lastIndex = i;
      // no '>' anywhere ahead: the rest is text, so a hostile file cannot make this quadratic
      if (text.indexOf('>', i) < 0) {
        top.text += unesc(text.slice(i));
        break;
      }
      const m = TAG.exec(text);
      if (!m) {
        top.text += '<';
        i++;
        continue;
      }
      i = TAG.lastIndex;
      const name = m[2].toLowerCase();
      if (m[1]) {
        // a stray close tag is ignored, an early one closes what is open inside it
        for (let k = stack.length - 1; k > 0; k--) {
          if (stack[k].name === name) {
            stack.length = k;
            break;
          }
        }
      } else {
        if (++nodes > MAX_NODES || stack.length > MAX_DEPTH) return null;
        const n = { name, text: '', kids: [] };
        top.kids.push(n);
        if (!m[3].endsWith('/') && name !== 'br') stack.push(n); // br is the one html tag that shows up in plots
      }
    }
  }
  return root;
}

const clip = (s, n) => s.trim().slice(0, n);
const one = (n, name, max = 300) => clip(n.kids.find((k) => k.name === name)?.text ?? '', max);
const many = (n, name, max, cap) =>
  n.kids.filter((k) => k.name === name).map((k) => clip(k.text, max)).filter(Boolean).slice(0, cap);

// Unrated, and at least as strict as this one.
export const nr = (rating) => (/^NR\b/.test(rating) ? rating : `NR / ${rating}`);

// "US:R / UK:15" keeps the highest part, without its country. When one part is
// unknown it stays unknown, so that nothing is let through, and at least as strict as the highest of the others.
export function cert(s) {
  s = s.replace(/^rated\s+/i, '').trim();
  const lead = /^(\S{1,8})\s+for\s/i.exec(s)?.[1]; // "R for language": the words after the rating are only a reason
  if (lead && ageOf(lead) !== null) s = lead;
  const known = s.split(/[/,;|]/).filter((p) => ageOf(p) !== null);
  if (ageOf(s) === null) return known.length ? nr(cert(known.join('/'))) : ageOf(s.slice(0, 24)) === null ? s.slice(0, 24) : '?';
  const top = s.split(/[/,;|]/).reduce((a, b) => (ageOf(b) > ageOf(a) ? b : a));
  return top.split(':').pop().trim().replace(/^rated\s+/i, '').slice(0, 24);
}

// album.nfo and artist.nfo are for music. They give a title, a rating, labels and a summary.
const TYPES = { movie: 'movie', tvshow: 'show', episodedetails: 'episode', album: 'album', artist: 'artist' };

export function parseNfo(text) {
  if (typeof text !== 'string' || text.length > MAX_CHARS) return null;
  const root = xml(text);
  const n = root?.kids.find((k) => Object.hasOwn(TYPES, k.name));
  if (!n) return null;
  const date = one(n, 'premiered') || one(n, 'releasedate') || one(n, 'aired');
  const year = /^\d{4}$/.test(one(n, 'year')) ? +one(n, 'year') : /^\d{4}/.test(date) ? +date.slice(0, 4) : null;
  const people = [];
  for (const k of n.kids) {
    if (k.name === 'actor') {
      const name = one(k, 'name');
      if (name) people.push({ name, role: one(k, 'role'), job: 'actor' });
    } else if (k.name === 'director' || k.name === 'credits' || k.name === 'writer') {
      const name = clip(k.text, 300);
      if (name) people.push({ name, role: '', job: k.name === 'director' ? 'director' : 'writer' });
    }
  }
  const set = n.kids.find((k) => k.name === 'set');
  return {
    type: TYPES[n.name],
    title: one(n, 'title'),
    sort: one(n, 'sorttitle'),
    year,
    rating: cert(one(n, 'mpaa') || one(n, 'certification')),
    genres: many(n, 'genre', 100, 20),
    labels: many(n, 'tag', 100, 200),
    collections: set ? [one(set, 'name') || clip(set.text, 100)].filter(Boolean) : [],
    people: people.slice(0, 60),
    studio: one(n, 'studio') || one(n, 'label'),
    tagline: one(n, 'tagline'),
    summary: one(n, 'plot', 4000) || one(n, 'outline', 4000),
    aired: /^\d{4}-\d{2}-\d{2}/.test(date) ? date.slice(0, 10) : '',
  };
}
