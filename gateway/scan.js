// Scans library folders into items. The folders are only ever read.
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import * as fsp from 'node:fs/promises';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import { fileTitle, forget, isPromo, keep, looseTitle, parseName, showTitle, skipDir, titleYear } from './names.js';
import { cert, nr, parseNfo } from './nfo.js';
import { sniff } from './custom.js';
import { episodeSteps, episodesIn, limitsKey, settle } from './series.js';

const VIDEO = new Set(['.mkv', '.mp4', '.m4v', '.avi', '.mov', '.wmv', '.ts', '.m2ts', '.mpg', '.mpeg', '.webm', '.flv', '.ogv']);
const AUDIO = new Set(['.mp3', '.m4a', '.aac', '.flac', '.ogg', '.oga', '.opus', '.wav', '.aiff', '.aif', '.wma', '.m4b']);
// A picture with the name of the film is often a sheet of stills. Those are wide or square, and a poster is not.
async function upright(p) {
  if (!p) return null;
  const f = await fsp.open(p.path).catch(() => null);
  if (!f) return p;
  try {
    const { buffer, bytesRead } = await f.read(Buffer.alloc(1 << 18), 0, 1 << 18, 0);
    const s = sniff(buffer.subarray(0, bytesRead));
    return s && s.w > s.h * 0.85 ? null : p;
  } catch {
    return p;
  } finally {
    await f.close();
  }
}
const IMG = ['.jpg', '.jpeg', '.png', '.webp'];
const SUBS = new Set(['.srt', '.vtt', '.ass', '.ssa']);
const MAX_NFO = 1 << 18;
const MAX_IMG = 25 << 20;
const LEAFS = new Set(['movie', 'episode', 'track']);
const CHUNK = 200;
const CHUNK_BYTES = 500000;
const RETRY = 5 * 60_000; // the longest wait after a send that failed
const SLOW = 120000;
// Video in another codec is never copied (videoCopy in media/decide.js), so its keyframes are not
// used, and ffprobe would read the whole file for them. MPEG files are sought by theirs (media/play.js).
const wantsKeyframes = ({ container: c, video: v }) => !v || ['h264', 'hevc', 'av1', 'vp9'].includes(v.codec) || c === 'mpegts' || c === 'mpeg';
const RANK = { show: 0, season: 1, movie: 2, episode: 2, artist: 0, album: 1, track: 2 };
const DEFAULTS = { title: '', sort: '', year: null, rating: null, genres: [], labels: [], collections: [], people: [], studio: '', tagline: '', summary: '', aired: '' };

// file names compared as the same when they differ only in case or in the Unicode form (a Mac writes NFD)
const fold = (s) => s.normalize('NFC').toLowerCase();
const sha = (s) => createHash('sha256').update(s).digest('hex');
const norm = (s) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();
// what norm was before marks such as kana voicing and vowel signs counted. Ids made with it are kept (see idsOf).
const normOld = (s) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export const sortKey = (t) => norm(t).replace(/^(?:the|a|an) /, '');
const pad = (n) => String(n).padStart(4, '0');
const empty = (v) => v == null || v === '' || (Array.isArray(v) && !v.length);
const merge = (...layers) =>
  Object.fromEntries(Object.entries(DEFAULTS).map(([k, d]) => [k, layers.map((l) => l?.[k]).find((v) => !empty(v)) ?? d]));
const short = (e) => String(e?.code ?? e?.message ?? e).split('\n')[0].slice(0, 200);

// ids stay the same across rescans and are shared by the versions of a film
const idFor = keep((s) => sha(s).slice(0, 16)); // asked for some times in a scan
const makeId = (lid, key) => idFor(`${lid}\0${key}`);
// the same for a file that moved, or that is a copy
const sameFile = (size, mtime, info) => `${size} ${mtime} ${Math.round(Number(info?.duration) || 0)}`;

// Embedded tags, when the probe reports them.
// What of the probe info must be the same for a file that moved. It is small and sorted, so that another ffprobe, or another order, still gives the same.
function fp(info) {
  try {
    const i = typeof info === 'string' ? JSON.parse(info) : info;
    return i && typeof i === 'object' ? { d: Math.round(Number(i.duration) / 1000) || 0, v: [i.video?.width ?? null, i.video?.height ?? null], a: (i.audio ?? []).map((x) => `${x.codec}/${x.channels}`).sort() } : null;
  } catch { return null; }
}
const alike = (a, b) => Math.abs(a.d - b.d) <= 1 && JSON.stringify(a.v) === JSON.stringify(b.v) && JSON.stringify(a.a) === JSON.stringify(b.a);

function tagsOf(info) {
  const t = info?.tags;
  if (!t || typeof t !== 'object') return null;
  const s = (k, n = 300) => (typeof t[k] === 'string' ? t[k].trim().slice(0, n).toWellFormed() : '');
  const y = /\d{4}/.exec(s('date') || s('year'));
  return {
    year: y ? +y[0] : null,
    summary: s('description', 4000) || s('synopsis', 4000) || s('comment', 4000),
    genres: s('genre').split(/[;,]/).map((g) => g.trim()).filter(Boolean).slice(0, 20),
  };
}

const nk = (s) => norm(s) || s.toLowerCase(); // "!!!" must not be the same name as "???"
const nkOld = (s) => normOld(s) || s.toLowerCase();
// The ids of the items, by key. Each list has the key of an item and the older ones that one of its files gives. An item
// that was sent under an older key keeps that id, and with it the history, edits and shares. No two items get one id.
// `known` has the key that each id was sent for, so it stays with that item when another one gives the same older key.
const holder = (lid, known) => {
  const held = new Map([...known].filter(([, key]) => key != null).map(([id, key]) => [key, id]));
  return { held, idOf: (k) => held.get(k) ?? makeId(lid, k) };
};
// bar: tells that an item may not have an id, though its key gives it (see barOf).
function idsOf(lid, known, lists, bar = () => false) {
  const older = new Map();
  for (const [key, ...old] of lists) {
    const o = older.get(key) ?? older.set(key, new Set()).get(key);
    for (const k of old) o.add(k);
  }
  const { held, idOf } = holder(lid, known);
  const ids = new Map([...older.keys()].filter((k) => held.has(k) && !bar(k, held.get(k))).map((k) => [k, held.get(k)]));
  const taken = new Set(ids.values());
  for (const k of older.keys()) {
    if (ids.has(k)) continue;
    let id = makeId(lid, k);
    for (let x = k; taken.has(id) || bar(k, id);) id = makeId(lid, (x += '\0again')); // another item was sent with this id
    ids.set(k, id);
    taken.add(id);
  }
  for (const [key, id] of ids) {
    if (known.has(id)) continue;
    const o = [...older.get(key)].map(idOf).find((x) => known.has(x) && !taken.has(x) && !bar(key, x));
    if (!o) continue;
    taken.add(o);
    ids.set(key, o);
  }
  return ids;
}

// The agent keeps the owner's edits of an item that went. An episode that had the id of a film may have been opened to
// more people, so no film gets that id later. eps: such ids, with their keys. films: the files that are films.
function barOf(eps, films) {
  const keys = new Set(films.map((f) => f.p.keys[0]));
  return (key, id) => id in eps && keys.has(key);
}

// The keys of the show, the season and the episodes of a file. names: what the show is called, and was before.
function episodeKeys(p, base, names) {
  const shows = names.flatMap((x) => [nk, nkOld].map((q) => ({ q, k: `${q(x.show)}|${x.year ?? ''}` })));
  return {
    keys: shows.map(({ k }) => `s|${k}`),
    seasonKeys: shows.map(({ k }) => `n|${k}|${p.season}`),
    epKeys: (p.eps.length ? p.eps : [null]).map((n) => shows.flatMap(({ q, k }) => (n != null ? [`e${n}`] : p.aired ? [`d${p.aired}`] : [p.title, ...(p.wasTitle == null ? [] : [p.wasTitle])].map((x) => `t${q(x || base)}`)).map((e) => `e|${k}|${p.season}|${e}`))),
  };
}

// the key of an episode without the year of its show and the like, which change when other files of it come or go
const ANY_YEAR = /^(e\|.*\|)(\d*)(\|\d+\|e[\d-]+)$/;
const anyYear = (key) => key.replace(ANY_YEAR, (_, show, year, rest) => `e|${looseTitle(show.slice(2, -1))}|${rest}`);

// a file with several episodes that is one item has a key of its own
const wholeOf = (e, epKeys) => (e.eps.length > 1 ? epKeys[0].map((x) => `${x}-${e.eps.at(-1)}`) : epKeys[0]);

// An older gateway sent items without their keys. Gives those of the episodes that it sent as films, by the files that
// each had, so that no other episode gets one with the owner's edits. gone: the files that went since then.
function lostKeys(lid, known, files, gone) {
  const keysOf = (e) => { const { epKeys } = episodeKeys(e, '', [e, e.own]); return [...wholeOf(e, epKeys), ...epKeys.flat()]; };
  const eps = new Map([...episodesIn(files, (e) => keysOf(e).some((k) => known.has(makeId(lid, k))))].map(([f, e]) => [f, keysOf(e)]));
  const byId = new Map();
  for (const f of files) if (known.get(f.iid) === null) (byId.get(f.iid) ?? byId.set(f.iid, []).get(f.iid)).push(f);
  const keys = new Map(), taken = new Set(known.values());
  const give = (iid, key) => { if (!taken.has(key)) keys.set(iid, key), taken.add(key); };
  const made = (iid, fs) => fs.flatMap((f) => eps.get(f) ?? []).find((k) => makeId(lid, k) === iid);
  for (const [iid, fs] of byId) if (made(iid, fs)) give(iid, made(iid, fs)), byId.delete(iid);
  // one that a film has too stays with the film
  for (const [iid, fs] of byId) if (fs.every((f) => eps.has(f))) give(iid, eps.get(fs.find((f) => !gone.has(f.path)) ?? fs[0])[0]);
  return keys;
}

// Turns the files of a film library that are episodes into those, with their keys.
// An episode that was sent as a film keeps that id, and with it the marks, the lists and the owner's edits: the key of
// the film is an older key of the episode. The id then goes by the key of the episode, also when the file is renamed.
// had: the ids that each file had at the last scan. A file that has one as this episode keeps it, whatever else went.
// here: what the agent has now, as known also has the episodes that went (kept).
async function seriesKeys(lid, known, named, had, here, kept, rest) {
  const { idOf } = holder(lid, known);
  const sent = (keys) => keys.map(idOf).find((x) => known.has(x));
  const made = new Map();
  // asked for twice, and made anew only when the show got another name between (see oneName)
  const keysOf = (f, e) => {
    const m = made.get(f);
    if (m && m.show === e.show && m.year === e.year) return m.keys;
    const keys = keysFor(f, e);
    made.set(f, { show: e.show, year: e.year, keys });
    return keys;
  };
  const keysFor = (f, e) => {
    const keysAs = (names) => {
      const k = episodeKeys(e, '', names);
      return { ...k, whole: wholeOf(e, k.epKeys) };
    };
    const k = keysAs([e, e.own]), all = [k.whole, ...k.epKeys].flat().map(anyYear);
    // the year that the show had when this file was sent
    const then = (had.get(f.id) ?? []).map((x) => known.get(x)).filter((x) => x && all.includes(anyYear(x))).map((x) => ({ show: x.split('|')[1], year: ANY_YEAR.exec(x)[2] || null }));
    return then.length ? keysAs([e, e.own, ...then]) : k;
  };
  const steps = episodeSteps(named, (e, f) => {
    const k = keysOf(f, e);
    const id = sent(k.epKeys[0]) ?? sent(k.whole);
    return id && (known.get(id) ?? true);
  });
  let step;
  while (!(step = steps.next()).done) await rest();
  const series = step.value;
  if (!series.size) return;
  await rest();
  // what no other item may use: the keys and ids of the films, then those of the episodes that were films
  const claimed = new Map();
  for (const [key, id] of idsOf(lid, known, named.filter((f) => !series.has(f)).map((f) => f.p.keys))) claimed.set(key, key).set(id, key);
  const took = new Map(); // key of an episode: the id that it keeps from its film
  // The film that it was. Its name changes when other files come beside it or go, and is then maybe that of another film.
  const eps = [];
  for (const [f, e] of series) {
    await rest();
    const k = keysOf(f, e), own = [k.whole, ...k.epKeys].map(sent);
    // a film of its name that is there, or went just now, may be another one. The episode only starts with what hides that.
    const film = (x) => known.get(idOf(x)) === x && !kept[idOf(x)];
    const was = had.get(f.id)?.find((x) => known.has(x) && !own.includes(x)) ?? sent(f.p.keys.filter((x) => !film(x))), key = known.get(was);
    eps.push({ f, e, k, film: key?.startsWith('m|') ? [key] : f.p.keys, was, maybe: was ? null : sent(f.p.keys.filter(film)) });
  }
  // an id stays with the episode that has it, so a file that sorts before that one is a version of it (see like)
  for (const { k } of eps) if (sent(k.whole)) claimed.set(sent(k.whole), k.whole[0]);
  // those that were sent as films first, so that a new copy does not take the place of one, and of these first the files
  // that have the id, so that another one does not get it by its name
  const rank = ({ f, was }) => (!was ? 2 : had.get(f.id)?.includes(was) ? 0 : 1);
  for (const { f, e, k, film, was, maybe } of eps.sort((a, b) => rank(a) - rank(b))) {
    await rest();
    const key = k.whole[0];
    const own = [k.whole, ...k.epKeys].map(sent);
    const mine = own.some((x) => x && had.get(f.id)?.includes(x)) && !(was && own.includes(was));
    const other = known.get(was)?.startsWith('e|') && ![k.whole, ...k.epKeys].flat().map(anyYear).includes(anyYear(known.get(was)));
    const free = !mine && !other && [was, film[0]].every((x) => (claimed.get(x) ?? key) === key);
    let epKeys = k.epKeys, like = null;
    if (free && was && (took.get(key) ?? sent(k.whole) ?? was) === was) {
      took.set(key, was);
      epKeys = [[...k.whole, ...film]];
    } else if (free && was && here.has(was)) {
      epKeys = [film]; // another copy that was a film with another name is a second item, since each has its own limits
    }
    else {
      if (e.eps.length > 1 && (took.has(key) || sent(k.whole))) epKeys = [k.whole];
      // It was a version of a film that is still there, or of another episode. One that has the id of its film has the
      // edits with it, and a film that came later is another one.
      const at = sent(k.whole);
      like = at && !k.whole.some((x) => makeId(lid, x) === at) ? null : was;
    }
    if (free && epKeys !== k.epKeys) for (const x of [was, film[0]]) if (x) claimed.set(x, key);
    // The whole file stays one item: a second one would be without the limits that the owner put on it.
    const one = epKeys.length < e.eps.length;
    f.p = { ...e, ...k, epKeys, like, maybe, ...(one && { eps: e.eps.slice(0, 1), title: e.title || `Episodes ${e.eps[0]}-${e.eps.at(-1)}` }) };
  }
}
const under = (p, dirs) => dirs.some((d) => p === d || p.startsWith(d + sep));

// An NFO that could not be read holds the file of its own name, and every file below it when it
// speaks for the folder.
const nfoHolds = (n, p) => (['movie', 'tvshow', 'album', 'artist'].includes(fold(basename(n, '.nfo'))) ? under(p, [dirname(n)]) : dirname(p) === dirname(n) && fold(basename(p, extname(p))) === fold(basename(n, '.nfo')));

// readdir gives U+FFFD for a byte that is not UTF-8, and the file cannot be reached by that name again
const utf8 = (n) => (n.includes('\uFFFD') ? ', the name is not valid UTF-8, skipped' : '');

// Reads the folder without following a link out of it. Never throws for one bad entry,
// only when the disk does not answer. `failed` is what was there and could not be read.
async function walk(root, kind, sig, { readdir, realpath, stat }) {
  const real = await realpath(root);
  const inside = (p) => p === real || p.startsWith(real + sep);
  const out = { files: [], dirs: new Map(), failed: [], errors: [] };
  const seen = new Set([real]);
  const todo = [[root, real, '']];
  while (todo.length) {
    if (sig.aborted) throw new Error('stopped');
    const [dir, dreal, rel] = todo.pop();
    let ents;
    try {
      ents = await readdir(dir, { withFileTypes: true });
    } catch (e) {
      if (e.hung) throw e;
      out.failed.push(dir);
      out.errors.push(`${rel || '.'}: ${short(e)}${utf8(dir)}`);
      continue;
    }
    const rec = { names: new Map(), subs: [] };
    out.dirs.set(dir, rec);
    const one = async (e) => {
      const name = e.name;
      if (name[0] === '.') return;
      const abs = join(dir, name);
      let r = join(dreal, name);
      let isDir = e.isDirectory();
      let isFile = e.isFile();
      let st = null;
      if (e.isSymbolicLink()) {
        try {
          r = await realpath(abs);
          st = await stat(abs);
        } catch (err) {
          if (err.hung) throw err;
          if (!['ENOENT', 'ELOOP', 'ENOTDIR'].includes(err.code)) out.failed.push(abs);
          return; // broken link
        }
        isDir = st.isDirectory();
        isFile = st.isFile();
        if (!inside(r)) {
          if (isDir || (kind === 'music' ? AUDIO : VIDEO).has(extname(name).toLowerCase())) out.errors.push(`${rel ? `${rel}/` : ''}${name}: a link out of the library folder, not followed`);
          return;
        }
      }
      const sub = rel ? `${rel}/${name}` : name;
      if (isDir) {
        if (!skipDir(name, kind, !rel) && !seen.has(r)) {
          seen.add(r);
          todo.push([abs, r, sub]);
        }
        return;
      }
      if (!isFile) return;
      const ext = extname(name).toLowerCase();
      const low = fold(name);
      try {
        if ((kind === 'music' ? AUDIO : VIDEO).has(ext)) {
          const p = parseName(sub, kind);
          if (!p) return;
          st ??= await stat(abs);
          out.files.push({ abs, rel: sub, p, size: st.size, mtime: Math.floor(st.mtimeMs) });
        } else if (IMG.includes(ext)) {
          st ??= await stat(abs);
          if (st.size <= MAX_IMG) rec.names.set(low, { name, size: st.size, mtime: Math.floor(st.mtimeMs) });
        } else if (ext === '.nfo') rec.names.set(low, { name });
        else if (SUBS.has(ext)) rec.subs.push(name);
      } catch (err) {
        if (err.hung) throw err;
        if (err.code === 'ENOENT') {
          if (utf8(name)) out.errors.push(`${sub}: ${short(err)}${utf8(name)}`);
          return;
        }
        out.failed.push(abs);
        out.errors.push(`${sub}: ${short(err)}`);
      }
    };
    // two at a time: each waits in one of the few threads that all file work and sign-in share
    let next = 0;
    await Promise.all([0, 1].map(async () => { while (next < ents.length && !sig.aborted) await one(ents[next++]); }));
  }
  out.files.sort((a, b) => (a.abs < b.abs ? -1 : 1));
  return out;
}

// Reads at most MAX_NFO bytes of a regular file. A fifo or a huge file gives null. A disk
// error throws: without its NFO a film would lose its rating, and the labels that hide it.
async function readNfo(path, bad) {
  let h;
  try {
    h = await fsp.open(path, constants.O_RDONLY | constants.O_NONBLOCK);
    if (!(await h.stat()).isFile()) return null;
    const buf = Buffer.alloc(MAX_NFO + 1);
    const { bytesRead } = await h.read(buf, 0, buf.length, 0);
    if (bytesRead > MAX_NFO) return void bad?.('too big to read');
    let text = buf.toString('utf8', 0, bytesRead);
    // Notepad saves "Unicode" as UTF-16 with a mark
    if (buf[0] === 0xff && buf[1] === 0xfe) text = buf.toString('utf16le', 2, bytesRead);
    else if (buf[0] === 0xfe && buf[1] === 0xff) text = Buffer.from(buf.subarray(2, bytesRead - (bytesRead % 2))).swap16().toString('utf16le');
    const n = parseNfo(text);
    if (!n && text.trimStart().replace(/^\uFEFF/, '').startsWith('<')) bad?.('cannot be read as an NFO');
    return n;
  } catch (e) {
    if (['ENOENT', 'ELOOP', 'EISDIR', 'ENXIO', 'ENOTDIR'].includes(e.code)) return null;
    throw e;
  } finally {
    await h?.close();
  }
}

// A picture beside the media, by name without the extension. Its tag changes with the file.
function side(dirs, dir, names) {
  const rec = dirs.get(dir);
  for (const n of names) for (const x of IMG) {
    const e = rec?.names.get(fold(n) + x);
    if (e) return { tag: sha(`${dir}/${e.name}|${e.size}|${e.mtime}`).slice(0, 12), path: join(dir, e.name) };
  }
  return null;
}

async function nfoIn(dirs, dir, name, type) {
  const e = dirs.get(dir)?.names.get(fold(name));
  const n = e && (await dirs.nfo(join(dir, e.name)));
  return n?.type === type ? n : null;
}

// The subtitles of each video in a folder, by its folded name. One goes to the longest name that it starts with.
export function subsIn(bases, rec) {
  const got = new Map(bases.map((b) => [fold(b), []]));
  for (const n of rec?.subs ?? []) {
    const f = fold(n);
    for (let i = f.lastIndexOf('.'); i > 0; i = f.lastIndexOf('.', i - 1)) if (got.get(f.slice(0, i))?.push(n)) break;
  }
  return got;
}

function subsFor(base, names) {
  const len = base.normalize('NFC').length + 1; // not of the folded name, which can be longer
  return names.sort().map((n) => {
    const nn = n.normalize('NFC');
    const words = nn.slice(len, nn.lastIndexOf('.')).split('.');
    const tokens = words.map((w) => w.toLowerCase());
    // a code such as en, deu, pt-br or zh-hans. A language name such as English is the title.
    const flag = (t) => ['forced', 'sdh', 'hi', 'cc', 'default'].includes(t);
    const lang = tokens.find((t) => /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/.test(t) && !flag(t)) ?? '';
    const title = lang ? '' : words.find((w) => /^[a-z]{4,}$/i.test(w) && !flag(w.toLowerCase())) ?? '';
    return { path: n, lang, title, codec: extname(n).slice(1).toLowerCase(), forced: tokens.includes('forced'), default: false, kind: 'text' };
  });
}

const close = (a, b, by) => a > 0 && b > 0 && Math.max(a, b) <= Math.min(a, b) * by;
const filmKey = (p) => `${nk(p.title)}|${p.year ?? ''}`;
const showKey = (p) => `${nk(p.show)}|${p.year ?? ''}`;

// Copies of one film whose names differ a little. Gives a map from the key of a copy to the name that
// all of them go by. Running times tell a copy from a remake, with room for another cut.
export function sameFilms(list) {
  const all = new Map();
  for (const { p, ms } of list) {
    const k = filmKey(p);
    const e = all.get(k) ?? all.set(k, { k, title: p.title, year: p.year, times: [] }).get(k);
    e.times.push(ms);
  }
  const groups = new Map();
  for (const e of all.values()) (groups.get(looseTitle(e.title)) ?? groups.set(looseTitle(e.title), []).get(looseTitle(e.title))).push(e);
  const near = (a, b, by) => a.times.some((x) => b.times.some((y) => close(x, y, by)));
  const as = new Map();
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    g.sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999) || (a.k < b.k ? -1 : 1)); // those without a year last
    const own = [];
    for (const e of g) {
      const dated = own.filter((o) => o.year);
      const hits = e.year
        ? own.filter((o) => o.year === e.year || (e.year - o.year === 1 && near(o, e, 1.02)))
        : dated.length ? dated.filter((o) => near(o, e, dated.length > 1 ? 1.01 : 1.25)) : own.filter((o) => near(o, e, 1.25));
      if (hits.length === 1) {
        as.set(e.k, hits[0]);
        hits[0].times.push(...e.times);
      } else own.push(e);
    }
  }
  return as;
}

const SEASONED = /\b(?:(?:seasons?|series) \d|s\d)/i;

// The same for a show in several folders, such as one for each season.
export function sameShows(list) {
  const all = new Map();
  for (const { p, ms } of list) {
    const k = showKey(p);
    const e = all.get(k) ?? all.set(k, { k, title: p.show, year: p.year, named: [], eps: new Map() }).get(k);
    e.named.push(p.named ? looseTitle(p.named) : '');
    for (const n of p.eps) e.eps.set(`${p.season}|${n}`, ms);
  }
  for (const e of all.values()) {
    const plain = showTitle(e.title);
    e.part = plain !== e.title;
    e.at = e.part ? null : e.year; // beside a season, the year is that of the season
    e.loose = looseTitle(plain);
    const n = most(e.named);
    e.says = n && e.named.filter((x) => x === n).length * 2 > e.named.length ? n : null;
  }
  const same = (a, b) => {
    if (a.at && b.at && a.at !== b.at) return false;
    // "Stargate" and "Stargate SG-1 Boxset" are one show when the files in both say "Stargate SG-1"
    const alike = a.loose === b.loose || (a.says && a.says === b.says && (`${a.loose} `.startsWith(`${b.loose} `) || `${b.loose} `.startsWith(`${a.loose} `)));
    if (!alike) return false;
    // another show of that name has episodes of another length
    const both = [...a.eps].filter(([k]) => b.eps.has(k));
    return both.filter(([k, ms]) => close(ms, b.eps.get(k), 1.15)).length * 2 >= both.length;
  };
  const as = new Map();
  const own = [];
  for (const e of [...all.values()].sort((a, b) => a.part - b.part || !a.at - !b.at || a.title.length - b.title.length || (a.k < b.k ? -1 : 1))) {
    const hits = own.filter((o) => same(o, e));
    if (hits.length === 1) as.set(e.k, hits[0]);
    else own.push(e);
  }
  // "The Reach S01" goes by the plain title, so that its ids do not depend on which seasons are there. A folder that
  // stands alone needs a season number in its name for that, and two shows of one name keep the names of their folders.
  const plain = (e) => nk(showTitle(e.title)); // whatever the year: that of a season says little
  const many = new Map();
  for (const e of own) many.set(plain(e), (many.get(plain(e)) ?? 0) + 1);
  const joined = new Set(as.values());
  for (const e of own) {
    if (!e.part || many.get(plain(e)) > 1 || !(joined.has(e) || SEASONED.test(e.title))) continue;
    e.plain = showTitle(e.title);
    as.set(e.k, e);
  }
  return as;
}

// Copies are one item, so it has the strictest rating and the labels of them all.
const strictest = (nfos) => {
  const said = nfos.filter(Boolean);
  return said.length < 2 ? said[0] ?? null : {
    ...said[0],
    rating: cert([...new Set(said.map((n) => n.rating).filter(Boolean))].join(' / ')),
    labels: [...new Set(said.flatMap((n) => n.labels))],
  };
};

// A rating that is not surely that of an item opens it to nobody. So beside no other the item stays unrated, and at least as
// strict, since that also holds for those who may see what has no rating.
const unsure = (l, rated) => (rated || !l.rating ? l : { ...l, rating: nr(l.rating) });

// What two items of one episode share comes only from their files and from what the owner set on each, so never from what
// one got from the other, or a hide could not be undone. One that goes leaves what hid it to the others.
// rows: [{ iid, said, twins }], with what the files say and the ids of the others. Changes likes, and gives the limits of
// each as a Map. edits: null when it is not known what the owner set, so all stay as they are.
const share = (rows, likes, edits, known) => {
  const set = (i, e) => (e ? { rating: e.clear?.includes('rating') ? null : e.rating ?? i?.rating ?? null, labels: [...new Set([...(e.labels ?? i?.labels ?? []), ...(e.tags ?? [])])] } : { rating: i?.rating ?? null, labels: i?.labels ?? [] });
  const own = edits && new Map(rows.map((r) => [r.iid, set(r.said, edits[r.iid])]));
  return new Map(rows.map(({ iid, said, twins }) => {
    const [mine, was] = [false, true].map((x) => (likes[iid] ?? []).filter((l) => !!l.twin === x));
    const left = was.filter((l) => !twins.includes(l.from));
    const now = own ? [...left.map((l) => ({ ...l, ...set(l, known.has(l.from) && edits[l.from]), from: null, twin: false, only: undefined })), ...twins.map((o) => ({ from: o, twin: true, ...own.get(o), only: own.get(o).labels.filter((l) => !own.get(iid).labels.includes(l)) }))] : was;
    likes[iid] = [...mine, ...now];
    return [iid, strictest([said, ...now.map((l) => unsure(l, said?.rating))])];
  }));
};
const digest = (i) => sha(JSON.stringify(i));

// For the owner: the labels that an item has only since another item of the same episode has them, [{ label, from: iid }].
export const sharedLabels = (db, iid) => {
  const lid = db.prepare('SELECT lid FROM pushed WHERE iid = ?').get(iid)?.lid;
  const likes = JSON.parse(db.prepare('SELECT value FROM settings WHERE key = ?').get(`like.${lid}`)?.value ?? '{}');
  return (likes[iid] ?? []).flatMap((l) => (l.only ?? []).map((label) => ({ label, from: l.from })));
};

// For the owner: the limits that an item holds from other copies or titles, [{ from, twin, rating, labels }]. from is the item
// that they follow, or null when that one is gone. Of a copy that is there, only the labels that this item has since then.
export const heldLimits = (db, iid) => {
  const lid = db.prepare('SELECT lid FROM pushed WHERE iid = ?').get(iid)?.lid;
  const likes = JSON.parse(db.prepare('SELECT value FROM settings WHERE key = ?').get(`like.${lid}`)?.value ?? '{}');
  return (likes[iid] ?? []).flatMap((l) => {
    const labels = (l.twin ? l.only : l.labels) ?? [], rating = (!l.twin && l.rating) || null;
    return labels.length || rating ? [{ from: l.from ?? null, twin: !!l.twin, rating, labels }] : [];
  });
};

export class Scanner extends EventEmitter {
  #db;
  #push;
  #probe;
  #keyframes;
  #probes;
  #limit;
  #ctl = new AbortController();
  #chain = Promise.resolve();
  #pending = new Map();
  #st = { running: false, lid: null, seen: 0, total: 0, errors: [] };
  #last = 0;
  #fs;
  #have;
  #edits;
  #tmdb;
  #series = new Map(); // film library: { seen, again, roots, dirs, failed }, to make its series anew without its disk
  #soon;
  #timer = null;
  #fill = null; // the controller of a TMDB run, ended by a new scan
  #late = false; // the timer is for what failed
  #tries = 0;
  #owes = new Set(); // libraries with shared limits that could not be sent
  #hung = new Set(); // { root } of each call that its disk has not answered yet
  #most; // of those at once
  #stat = Promise.resolve();
  #slice; // ms that a scan holds the gateway before it rests
  #pause;
  #since = 0; // when it did last

  // probe and keyframes default to gateway/media. push({set, del, library}) sends to the agent.
  // have(lid) says what the agent has: null when that is not known, false for no such library,
  // else a get(iid), which gives the item with the owner's edits. That is never sent back: an edit would become permanent.
  // edits() gives what the owner changed, { iid: { rating, labels, tags, clear } }, or null when that is not known.
  constructor({ db, push, have = () => null, edits = async () => null, probe, keyframes, probes = 4, limit = SLOW, soon = 2000, fs = fsp, tmdb, slice = 10, pause = () => new Promise(setImmediate) }) {
    super();
    this.#db = db;
    this.#push = push;
    this.#have = have;
    this.#edits = edits;
    this.#fs = fs;
    this.#tmdb = tmdb;
    this.#probe = probe ?? ((p, sig) => import('./media/probe.js').then((m) => m.probe(p, sig, this.#limit)));
    this.#keyframes = keyframes ?? ((p, i, sig) => import('./media/keyframes.js').then((m) => m.keyframes(p, i, sig)));
    this.#probes = probes;
    this.#limit = limit;
    this.#soon = soon;
    this.#slice = slice;
    this.#pause = pause;
    // Each holds a thread of the pool that all file work of the gateway shares. A scan has two calls out at a time, so
    // one more root that dies still leaves a thread.
    this.#most = Math.max(1, (Number(process.env.UV_THREADPOOL_SIZE) || 4) - 2);
  }

  status() {
    return { ...this.#st, errors: [...this.#st.errors] };
  }

  // Scans one library, or all of them. A scan queued and not yet started for the same target is joined.
  // It resolves with the status and does not reject: problems are in status.errors.
  scan(lid) {
    const key = lid ?? '*';
    this.#fill?.abort(); // the lookup of titles must not keep new files waiting
    let p = this.#pending.get(key);
    if (!p) {
      // joined only until it starts: what it reads is read at its start
      p = this.#chain.then(() => (this.#pending.delete(key), this.#all(lid)));
      this.#pending.set(key, p);
      this.#chain = p.catch(() => {}); // one failure must not end every later scan
    }
    return p;
  }

  // To be called when the agent has news. The show and the poster of a series among films follow from the limits of its
  // episodes, so an edit of one makes the series anew. All edits until then, or during a scan, need one run.
  recheck() {
    if ((this.#timer && !this.#late) || this.#ctl.signal.aborted) return;
    const lids = this.#db.prepare("SELECT lid FROM libraries WHERE kind = 'movie'").all().map((r) => r.lid);
    if ([...new Set([...lids, ...this.#series.keys()])].filter((lid) => this.#stale(lid)).length) this.#later();
  }

  // failed: each time in a row that this is so it waits longer, up to RETRY. News of the agent ends such a wait.
  #later(failed = false) {
    if (this.#ctl.signal.aborted || (this.#timer && (failed || !this.#late))) return;
    clearTimeout(this.#timer);
    this.#late = failed;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      for (const lid of this.#series.keys()) this.#chain = this.#chain.then(() => this.#redo(lid)).catch((e) => this.#err(`${lid}: ${short(e)}`)).finally(forget);
    }, failed ? Math.min(this.#soon * 2 ** this.#tries++, RETRY) : this.#soon).unref();
  }

  #stale(lid) {
    const get = this.#have(lid), s = this.#series.get(lid);
    if (!get) return false;
    if (s) return s.again || this.#owes.has(lid) || [...s.seen].some(([iid, k]) => limitsKey(get(iid)) !== k);
    // Not scanned since the gateway started. The owner may have changed a limit just before it ended or while it was away.
    const seen = this.#row('sent', lid);
    const again = !seen && this.#db.prepare('SELECT iid FROM pushed WHERE lid = ?').all(lid).some((r) => get(r.iid)?.kind === 'episode');
    this.#series.set(lid, { seen: new Map(seen), again });
    return this.#stale(lid);
  }

  async #redo(lid) {
    if (this.#ctl.signal.aborted) return;
    const s = this.#series.get(lid);
    if (!this.#stale(lid)) return void ((s?.again || this.#owes.has(lid)) && this.#later(true)); // the ship is away, or a scan came first
    if (!s?.dirs) return void this.scan(lid); // no list of its files, or a scan cleared it while this waited
    await this.#shared(lid); // for those that #send leaves as they are
    const lib = this.#db.prepare('SELECT name, kind FROM libraries WHERE lid = ?').get(lid);
    if (!lib) return void this.#series.delete(lid);
    await this.#send(lid, lib, s.roots, this.#rows(lid), s.dirs, s.failed);
  }

  #rows(lid) {
    return this.#db.prepare('SELECT id, path, size, mtime, seen, info FROM files WHERE lid = ? AND error IS NULL ORDER BY path').all(lid);
  }

  // Ends the running scan and refuses new ones.
  async stop() {
    this.#ctl.abort();
    clearTimeout(this.#timer);
    let t; // a disk that does not answer must not keep the gateway from ending
    await Promise.race([this.#chain, new Promise((r) => (t = setTimeout(r, 5000)))]);
    clearTimeout(t);
  }

  #err(msg) {
    if (this.#st.errors.length < 100 && !this.#st.errors.includes(msg)) this.#st.errors.push(msg);
  }

  #tick(force) {
    const now = Date.now();
    if (force || now - this.#last > 250) {
      this.#last = now;
      this.emit('scan', this.status());
    }
  }

  #tx(f) {
    this.#db.exec('BEGIN');
    try {
      f();
      this.#db.exec('COMMIT');
    } catch (e) {
      this.#db.exec('ROLLBACK');
      throw e;
    }
  }

  // f gets a signal that is aborted on the timeout, so a child process can be killed
  #slow(f, limit = this.#limit) {
    let t;
    const ac = new AbortController();
    const late = new Promise((_, rej) => (t = setTimeout(() => { ac.abort(); rej(new Error('timed out')); }, limit).unref()));
    return Promise.race([Promise.resolve().then(() => f(ac.signal)), late]).finally(() => clearTimeout(t));
  }

  // File work on a disk that may be gone. A call that hangs cannot be ended, so the
  // folder is left alone until it has answered. With too many of them out, every folder is.
  async #io(root, f) {
    const call = { root };
    if (this.#hung.size >= this.#most || [...this.#hung].some((h) => h.root === root)) throw Object.assign(new Error('the disk does not answer'), { hung: true });
    let done = false;
    const p = f().finally(() => { done = true; this.#hung.delete(call); });
    try {
      return await this.#slow(() => p);
    } catch (e) {
      if (done) throw e;
      p.catch(() => {});
      this.#hung.add(call);
      throw Object.assign(new Error('the disk does not answer'), { hung: true });
    }
  }

  async #all(lid) {
    if (this.#ctl.signal.aborted) return this.status();
    this.#st = { running: true, lid: null, seen: 0, total: 0, errors: [] };
    try {
      const lids = lid ? [lid] : this.#db.prepare('SELECT lid FROM libraries ORDER BY lid').all().map((r) => r.lid);
      for (const l of lids) {
        this.#st.lid = l;
        this.#tick(true); // reading the folders can take long, and nothing else tells that it began
        try {
          await this.#lib(l);
        } catch (e) {
          if (!this.#ctl.signal.aborted && this.#exists(l)) this.#err(`${l}: ${short(e)}`);
        }
      }
    } finally {
      forget();
      this.#st.running = false;
      this.#tick(true);
    }
    return this.status();
  }

  #exists(lid) {
    return !!this.#db.prepare('SELECT 1 FROM libraries WHERE lid = ?').get(lid);
  }

  // The owner can remove a library while it is scanned. Nothing may be written for it after that.
  #still(lid) {
    if (!this.#exists(lid)) throw new Error('the library was removed');
  }

  // Lets the pages and the video go first when the scan has worked for a while. The gateway may stop meanwhile. The owner
  // may also remove the library, so ask #still before a write. Scans and TMDB parts are in one queue, so the rows that
  // the scanner writes stay as they were. What the ship says does not, so there is no rest from where that is read on.
  #rest = async () => {
    if (performance.now() - this.#since < this.#slice) return;
    await this.#pause();
    this.#since = performance.now();
    if (this.#ctl.signal.aborted) throw new Error('stopped');
  };

  async #lib(lid) {
    const db = this.#db;
    const sig = this.#ctl.signal;
    const lib = db.prepare('SELECT name, kind FROM libraries WHERE lid = ?').get(lid);
    if (!lib) throw new Error('no such library');
    const roots = db.prepare('SELECT path FROM paths WHERE lid = ?').all(lid).map((r) => resolve(r.path)).sort();
    const old = new Map(db.prepare('SELECT path, size, mtime, seen, error, subs, info IS NOT NULL AS good, CASE WHEN keyframes IS NULL THEN info END AS nokf FROM files WHERE lid = ?').all(lid).map((r) => [r.path, r]));

    if (lib.kind === 'movie') await this.#shared(lid);

    // 1. Look at the disk. Anything odd stops the scan before it can delete.
    const files = [];
    const dirs = new Map();
    dirs.bad = []; // NFO files that could not be read: what they say stays as it was
    const read = new Map(); // each is read once, since items are made more than once from what was found
    dirs.nfo = async (p) => {
      if (read.has(p)) return read.get(p);
      const root = roots.find((r) => p.startsWith(r + sep));
      try {
        const n = await this.#io(root, () => readNfo(p, (why) => this.#err(`${p.slice(root.length + 1)}: ${why}`)));
        read.set(p, n);
        return n;
      } catch (e) {
        if (e.hung || sig.aborted) throw e;
        this.#err(`${p.slice(root.length + 1)}: ${short(e)}`);
        dirs.bad.push(p);
        return null;
      }
    };
    const failed = [];
    for (const root of roots) {
      let w;
      try {
        w = await walk(root, lib.kind, sig, Object.fromEntries(['readdir', 'realpath', 'stat'].map((k) => [k, (...a) => this.#io(root, () => this.#fs[k](...a))])));
      } catch (e) {
        if (sig.aborted) throw e;
        return this.#err(`${root}: ${short(e)}, library kept as it was`);
      }
      w.errors.forEach((e) => this.#err(e));
      const had = [...old.keys()].some((p) => p.startsWith(root + sep));
      if (!w.files.length && had) return this.#err(`${root}: no files found but there were some, library kept as it was`);
      files.push(...w.files);
      failed.push(...w.failed);
      for (const [d, r] of w.dirs) dirs.set(d, r);
    }
    if (!files.length && old.size) return this.#err(`${lid}: no files found but there were some, library kept as it was`);

    // 2. Probe what is new or changed.
    delete this.#series.get(lid)?.dirs; // it does not list the files that come now, should this scan break off
    this.#st.seen = 0;
    this.#st.total = files.length;
    const ups = [];
    const subUps = [];
    const upsert = db.prepare(
      `INSERT INTO files (lid, path, size, mtime, info, keyframes, subs, error, seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(path) DO UPDATE SET lid = excluded.lid, size = excluded.size, mtime = excluded.mtime, info = excluded.info,
         keyframes = excluded.keyframes, subs = excluded.subs, error = excluded.error`);
    const setSubs = db.prepare('UPDATE files SET subs = ? WHERE path = ?');
    // What hid a file is known for as long as its dates are, since it may come back by another name (see #build). That
    // also goes for one whose path has another file now.
    // save: in one step with the write that it goes with, or a scan that stops there would lose it.
    const tracer = () => {
      const [went, like] = ['gone', 'like'].map((k) => JSON.parse(db.prepare('SELECT value FROM settings WHERE key = ?').get(`${k}.${lid}`)?.value ?? '{}')), now = {};
      const rows = db.prepare('SELECT iid, path, size, mtime, info FROM files JOIN file_items ON file = id WHERE path = ? AND lid = ?');
      const add = (p) => {
        for (const { iid, path, size, mtime, info } of rows.all(p, lid)) {
          const k = sameFile(size, mtime, JSON.parse(info));
          // What it was before that still counts, unless the item that it leaves took those limits. The owner may have undone them there.
          const took = ([, line]) => line.length && line.every((l) => (!l.rating && !l.labels.length) || like[iid]?.some((m) => m.from === l.from || `${m.rating} ${m.labels}` === `${l.rating} ${l.labels}`));
          now[k] ??= { at: Date.now(), path, was: Object.fromEntries(Object.entries(went[k]?.was ?? {}).filter((x) => !took(x))) };
          now[k].was[iid] ??= []; // one that is not on the ship yet keeps what hid it when it was
        }
      };
      return { add, save: () => db.prepare('INSERT OR REPLACE INTO settings VALUES (?, ?)').run(`gone.${lid}`, JSON.stringify({ ...went, ...now })) };
    };
    const flush = () => {
      if (!ups.length && !subUps.length) return;
      this.#still(lid);
      this.#tx(() => {
        const other = lib.kind === 'music' ? [] : ups.filter(([, path, size, mtime]) => old.has(path) && (old.get(path).size !== size || old.get(path).mtime !== mtime));
        if (other.length) {
          const t = tracer();
          other.forEach((r) => t.add(r[1]));
          t.save();
        }
        ups.splice(0).forEach((r) => upsert.run(...r));
        subUps.splice(0).forEach((r) => setSubs.run(...r));
      });
    };
    const todo = [];
    const bases = new Map(); // folder: the names of its videos
    for (const f of files) (bases.get(dirname(f.abs)) ?? bases.set(dirname(f.abs), []).get(dirname(f.abs))).push(basename(f.abs, extname(f.abs)));
    const subs = new Map([...bases].map(([d, names]) => [d, subsIn(names, dirs.get(d))]));
    for (const f of files) {
      await this.#rest();
      const base = basename(f.abs, extname(f.abs));
      f.subs = JSON.stringify(subsFor(base, subs.get(dirname(f.abs)).get(fold(base))));
      const o = old.get(f.abs);
      // a video whose keyframes could not be read is looked at again, or it is transcoded for good
      const info = lib.kind !== 'music' && o?.nokf ? JSON.parse(o.nokf) : null;
      const nokf = info?.video && wantsKeyframes(info);
      if (o && !o.error && !nokf && o.size === f.size && o.mtime === f.mtime) {
        this.#st.seen++;
        if (o.subs !== f.subs) subUps.push([f.subs, f.abs]);
      } else todo.push(f);
    }
    // Added is when a file was first seen. A library's first scan uses the file time, so it is not one flat date.
    // That holds until one scan got to its end, also when the first was cut off.
    // A file that only moved keeps its date, or a new folder would make the whole library new.
    const mark = `first.${lid}`;
    this.#still(lid);
    if (!old.size) db.prepare('INSERT OR REPLACE INTO settings VALUES (?, ?)').run(mark, '1');
    const fresh = !!db.prepare('SELECT 1 FROM settings WHERE key = ?').get(mark);
    const here = new Set(files.map((f) => f.abs));
    const moved = new Map([...old.values()].filter((r) => !here.has(r.path)).map((r) => [`${r.size} ${r.mtime}`, r.seen]));
    const first = (f) => moved.get(`${f.size} ${f.mtime}`) ?? (fresh ? Math.min(f.mtime, Date.now()) : Date.now());
    const probeOne = async (f) => {
      let row;
      try {
        const info = await this.#slow((ps) => this.#probe(f.abs, ps), 3 * this.#limit); // the header, the end and, for sound, all of it: each has its own limit
        if (!info || typeof info !== 'object') throw new Error('no media info');
        if (lib.kind === 'music') {
          // moving pictures in a music file (the chapter pictures of an audiobook) are not shown: it plays as sound
          if (!info.audio?.length) throw new Error('no sound in it');
          info.video = null;
        }
        // a keyframe probe that ran out of time is killed. The file is still offered, and is transcoded.
        const kf = lib.kind === 'music' || !wantsKeyframes(info) ? null : await this.#slow((ks) => this.#keyframes(f.abs, info, ks)).catch(() => null);
        const s = await (this.#stat = this.#stat.catch(() => {}).then(() => this.#io(roots.find((r) => f.abs.startsWith(r + sep)), () => this.#fs.stat(f.abs)))); // one at a time, see #most
        if (s.size !== f.size || Math.floor(s.mtimeMs) !== f.mtime) throw new Error('changed while scanning');
        row = [lid, f.abs, f.size, f.mtime, JSON.stringify(info), kf ? JSON.stringify(kf) : null, f.subs, null, first(f)];
      } catch (e) {
        if (sig.aborted) throw e;
        this.#err(`${f.rel}: ${short(e)}`);
        // one that was fine before stays as it was. The next scan looks again.
        if (!old.get(f.abs)?.good) row = [lid, f.abs, f.size, f.mtime, null, null, f.subs, short(e), first(f)];
      }
      if (row) ups.push(row);
      this.#st.seen++;
      this.#tick();
      if (ups.length >= 100) flush();
    };
    let next = 0;
    try {
      await Promise.all(
        Array.from({ length: Math.min(this.#probes, todo.length) }, async () => {
          while (next < todo.length && !sig.aborted) await probeOne(todo[next++]);
        }));
    } finally {
      flush();
    }
    if (sig.aborted) throw new Error('stopped');

    await this.#rest();
    // 3. Forget files that are gone, except under a folder that we could not read.
    const gone = [...old.keys()].filter((p) => !here.has(p) && !under(p, failed));
    // The agent may have taken an item from an older gateway that lost the answer, and then forgot that it sent it.
    const has = this.#have(lid);
    for (const { iid } of db.prepare('SELECT DISTINCT iid FROM file_items JOIN files ON id = file WHERE lid = ? AND iid NOT IN (SELECT iid FROM pushed)').all(lid)) {
      if (has && has(iid)) db.prepare("INSERT INTO pushed (iid, lid, hash) VALUES (?, ?, '')").run(iid, lid);
    }
    if (lib.kind === 'movie' && db.prepare('SELECT 1 FROM pushed WHERE lid = ? AND key IS NULL LIMIT 1').get(lid)) {
      const known = new Map(db.prepare('SELECT iid, key FROM pushed WHERE lid = ?').all(lid).map((r) => [r.iid, r.key]));
      const had = db.prepare('SELECT iid, path FROM file_items JOIN files ON id = file WHERE lid = ? ORDER BY path').all(lid)
        .map((r) => ({ ...r, dir: dirname(r.path), root: roots.find((x) => r.path.startsWith(x + sep)) })).filter((f) => f.root)
        .map((f) => ({ ...f, p: parseName(f.path.slice(f.root.length + 1).split(sep).join('/'), 'movie') })).filter((f) => f.p);
      const keys = lostKeys(lid, known, had, new Set(gone));
      this.#tx(() => keys.forEach((key, iid) => db.prepare('UPDATE pushed SET key = ? WHERE iid = ?').run(key, iid)));
    }
    await this.#rest();
    // A file that went and one that came in, alike in size and time and alone in that, is a title that moved: each keeps its
    // history, whether it is one film or a folder of them. In doubt it is not told. Each move has a row of its own, kept
    // until the agent has it. Films and episodes follow, a show or season does not (it has no files of its own).
    if (lib.kind !== 'music') {
      const sig = (r) => `${r.size} ${r.mtime}`;
      const group = (rs) => rs.reduce((m, r) => (m.get(sig(r))?.push(r) ?? m.set(sig(r), [r]), m), new Map());
      const went = group(gone.map((p) => old.get(p)));
      const waiting = new Map(); // path of the file: the rows that wait for it (a double episode has one for each item)
      for (const r of db.prepare('SELECT key, value FROM settings WHERE substr(key, 1, ?) = ?').all(`moved.${lid}.`.length, `moved.${lid}.`)) (waiting.get(JSON.parse(r.value).path) ?? waiting.set(JSON.parse(r.value).path, []).get(JSON.parse(r.value).path)).push(r);
      // The file that came may have been read at an earlier scan, while the old one lay in a folder that could not be read.
      for (const [k, [n, ...more]] of group(files.filter((f) => !old.has(f.abs) || (went.has(sig(f)) && !db.prepare('SELECT 1 FROM file_items WHERE file IN (SELECT id FROM files WHERE path = ? AND lid = ?)').get(f.abs, lid))))) {
        await this.#rest();
        this.#still(lid);
        // a stopped scan can have left the new name of the file as a file that is no item yet: it is the same file
        const all = went.get(k), o = all?.filter((r) => db.prepare('SELECT 1 FROM file_items WHERE file IN (SELECT id FROM files WHERE path = ? AND lid = ?)').get(r.path, lid));
        if (more.length || !all || (all.length > 1 && o.length !== 1)) continue;
        // a move that waits, and whose file moved again: it follows the file (the same rule is checked again before it is told).
        // It also follows a file that was never an item, since a stopped scan or a ship that was down left it so.
        for (const r of all) for (const w of waiting.get(r.path) ?? []) db.prepare('UPDATE settings SET value = ? WHERE key = ?').run(JSON.stringify({ ...JSON.parse(w.value), path: n.abs }), w.key);
        if (!o.length) continue;
        const from = db.prepare('SELECT DISTINCT iid FROM file_items WHERE file IN (SELECT id FROM files WHERE path = ? AND lid = ?)').all(o[0].path, lid);
        // the probe info of the old file is gone by the time it is told, so it is kept here. Two films can have the same size and time.
        const was = fp(db.prepare('SELECT info FROM files WHERE path = ? AND lid = ?').get(o[0].path, lid)?.info);
        // One file that was two items (a double episode) has a row for each. They are not told, but the limits of each hold (see #build).
        // Two files of one title that move have a row each, so that the first is not lost.
        const keyOf = (iid) => {
          const k = `moved.${lid}.${iid}`, at = db.prepare('SELECT value FROM settings WHERE key = ?').get(k);
          return !at || JSON.parse(at.value).path === n.abs ? k : `${k}.${n.size}.${n.mtime}`;
        };
        for (const { iid } of from) db.prepare('INSERT OR REPLACE INTO settings VALUES (?, ?)').run(keyOf(iid), JSON.stringify({ from: iid, path: n.abs, size: n.size, mtime: n.mtime, fp: was, many: from.length > 1, tries: 0, at: Date.now() }));
      }
    }
    await this.#rest();
    // a move whose new file is gone has nothing to wait for
    for (const r of db.prepare('SELECT key, value FROM settings WHERE substr(key, 1, ?) = ?').all(`moved.${lid}.`.length, `moved.${lid}.`)) {
      const p = JSON.parse(r.value).path;
      if (!here.has(p) && !under(p, failed)) db.prepare('DELETE FROM settings WHERE key = ?').run(r.key);
    }
    if (gone.length) {
      const t = lib.kind === 'music' ? null : tracer();
      if (t) for (const p of gone) {
        await this.#rest();
        t.add(p);
      }
      this.#still(lid);
      this.#tx(() => {
        t?.save();
        // by library too: a folder that moved to another library is that one's now
        const those = 'lid = ? AND path IN (SELECT value FROM json_each(?))', list = JSON.stringify(gone);
        db.prepare(`DELETE FROM file_items WHERE file IN (SELECT id FROM files WHERE ${those})`).run(lid, list);
        db.prepare(`DELETE FROM files WHERE ${those}`).run(lid, list);
      });
    }

    db.prepare('DELETE FROM settings WHERE key = ?').run(mark);

    // 4. Make items, and send the ones that changed.
    await this.#rest();
    const rows = this.#rows(lid);
    await this.#rest();
    const wants = await this.#send(lid, lib, roots, rows, dirs, failed);
    if (!this.#tmdb || lib.kind === 'music') return;
    // 5. Films are there at once. What TMDB knows about them comes after, in parts that are sent as they come, so that a
    // stop loses nothing. A new scan ends this one, and goes on from what was kept.
    const fc = this.#fill = new AbortController();
    if (this.#pending.size) fc.abort(); // a scan is waiting
    const fsig = AbortSignal.any([sig, fc.signal]);
    const files_ = { seen: this.#st.seen, total: this.#st.total };
    this.#st.phase = 'tmdb';
    this.#tick(true);
    let res;
    try {
      res = await this.#tmdb.fill(wants, fsig, {
        part: () => this.#send(lid, lib, roots, rows, dirs, failed),
        tick: (seen, total) => { Object.assign(this.#st, { seen, total }); this.#tick(); },
      });
    } finally {
      this.#fill = null;
      delete this.#st.phase;
      Object.assign(this.#st, files_);
    }
    if (sig.aborted) throw new Error('stopped');
    if (res.error && !fsig.aborted) this.#err(res.error);
    if (res.changed) await this.#send(lid, lib, roots, rows, dirs, failed);
  }

  // Makes the items of a library and sends the ones that changed. Gives the titles to look up.
  async #send(lid, lib, roots, rows, dirs, failed, turn = 0) {
    const db = this.#db;
    // A title keeps the date it first came with, so a better copy does not make it new, and neither does a disk that was
    // not mounted for a while. One that was gone for half a year may be new again.
    db.prepare('DELETE FROM added WHERE gone < ?').run(Date.now() - 180 * 86_400_000);
    const dates = new Map(db.prepare('SELECT iid, at FROM added WHERE lid = ?').all(lid).map((r) => [r.iid, r.at]));
    const since = (iid, at) => Math.min(at, dates.get(iid) ?? at);
    const prev = new Map(db.prepare('SELECT iid, hash FROM pushed WHERE lid = ?').all(lid).map((r) => [r.iid, r.hash]));
    const known = new Map(db.prepare('SELECT iid, key FROM pushed WHERE lid = ?').all(lid).map((r) => [r.iid, r.key]));
    let down = false; // also when it was so for a moment only, since limits were not seen then
    const now = (iid) => {
      const get = this.#have(lid);
      down ||= get === null;
      return (get && get(iid)) || null;
    };
    // An item that never came to the ship is as new as one just made, since nobody saw it. So is one with a parent, or a
    // parent of that, which is not there: settle hides a show so while its seasons and episodes are there.
    const fresh = (iid) => {
      if (!known.has(iid) || this.#have(lid) === null) return !prev.get(iid);
      for (let i = now(iid); i; i = now(i.parent)) if (i.parent == null) return false;
      return true;
    };
    const { items, art, links, wants, likes = {}, eps = {}, gone, ids: byKey, blind, shared = {} } = await this.#build(lid, lib.kind, roots, rows, dirs, since, known, now, fresh);
    down ||= blind; // what the owner set is not known, so all episodes stay as they are
    const keys = new Map([...byKey].map(([key, id]) => [id, key]));
    this.#still(lid);
    // What lies in a folder that could not be read stays as it was, and so do its season and
    // show: made now, it would have no NFO, so no rating.
    const kept = new Set();
    if (failed.length || dirs.bad.length) {
      const up = new Map(items.map((i) => [i.id, i.parent]));
      const paths = new Map(rows.map((r) => [r.id, r.path]));
      for (const [file, iid] of links) if (under(paths.get(file), failed) || dirs.bad.some((n) => nfoHolds(n, paths.get(file)))) for (let i = iid; i && !kept.has(i); i = up.get(i)) kept.add(i);
      // a show that was never sent waits as a whole, since an episode without its parent is seen by nobody
      for (const i of items) if (i.parent && kept.has(i.parent) && !prev.get(i.parent)) kept.add(i.id);
    }
    // an agent that was installed anew has lost what was sent before
    const have = this.#have(lid);
    const bare = [];
    const seen = new Map(), series = lib.kind === 'movie' && items.some((i) => i.kind === 'show');
    const wait = series ? settle({ items, art, kept, prev, digest, now, down: down || have === null, bare, seen }) : [];
    const again = series && (down || have === null);
    if (lib.kind === 'movie') this.#series.set(lid, { seen, again, ...(series && { roots, dirs, failed }) });
    else this.#series.delete(lid);
    if (again) this.#later(true); // the agent may be back by now, and then nothing else tells of it
    const before = new Map(wait.map((iid) => [iid, now(iid)]));
    this.#tx(() => {
      const da = db.prepare('DELETE FROM art WHERE iid = ?');
      for (const iid of prev.keys()) if (!kept.has(iid)) da.run(iid);
      const ia = db.prepare('INSERT OR REPLACE INTO art (iid, kind, tag, path) VALUES (?, ?, ?, ?)');
      art.forEach((a) => kept.has(a[0]) || ia.run(...a));
      for (const b of bare) db.prepare("DELETE FROM art WHERE iid = ? AND kind = 'poster' AND path = ?").run(...b);
      db.prepare('DELETE FROM file_items WHERE file IN (SELECT id FROM files WHERE lid = ?)').run(lid);
      const il = db.prepare('INSERT OR IGNORE INTO file_items (file, iid) VALUES (?, ?)');
      links.forEach((l) => il.run(...l));
      const day = db.prepare('INSERT INTO added (iid, lid, at) VALUES (?, ?, ?) ON CONFLICT(iid) DO UPDATE SET at = excluded.at, gone = NULL');
      for (const i of items) if (LEAFS.has(i.kind)) day.run(i.id, lid, i.added);
      const sk = db.prepare('UPDATE pushed SET key = ? WHERE iid = ?');
      for (const [iid, key] of keys) if (known.has(iid) && known.get(iid) !== key) sk.run(key, iid);
      const ids = new Set(items.map((i) => i.id));
      // kept as long as the date is, since the item may come back
      const lim = Object.entries(likes).filter(([iid, l]) => l.length && (lib.kind === 'show' || ids.has(iid) || dates.has(iid)));
      const put = (k, v) => db.prepare('INSERT OR REPLACE INTO settings VALUES (?, ?)').run(`${k}.${lid}`, JSON.stringify(v));
      if (lib.kind !== 'music') put('like', Object.fromEntries(lim)), put('gone', gone);
      if (lib.kind === 'movie') put('was', eps);
      // An item that stays as it was keeps what is written of it.
      const sent = new Map(items.map((i) => [i.id, i])), had = this.#row('pairs', lid) ?? {};
      const pairs = Object.entries(shared).map(([iid, p]) => [iid, kept.has(iid) ? had[iid] : { ...p, item: sent.get(iid) }]).filter(([, p]) => p?.item);
      if (lib.kind === 'movie') put('pairs', Object.fromEntries(pairs));
      db.prepare('DELETE FROM settings WHERE key = ?').run(`sent.${lid}`); // written when the ship has taken all
      const went = db.prepare('UPDATE added SET gone = ? WHERE iid = ? AND gone IS NULL');
      for (const iid of prev.keys()) if (!ids.has(iid)) went.run(Date.now(), iid);
    });
    const hash = new Map(items.map((i) => [i.id, digest(i)]));
    const set = items.filter((i) => !kept.has(i.id) && (prev.get(i.id) !== hash.get(i.id) || (have !== null && !(have && have(i.id)))));
    // A move that cannot be told yet (its new file was not read) keeps the old title for a day, or its history is gone
    // The agent gives the new item the edit of the old one. An edit with labels or a rating replaces the limits of the new item
    // (tags only add), so the move is told only when that takes none away. When the edits are not known the scan waits.
    const rowsOf = db.prepare('SELECT key, value FROM settings WHERE substr(key, 1, ?) = ?').all(`moved.${lid}.`.length, `moved.${lid}.`);
    const eds = rowsOf.length ? await this.#edits() : null;
    const tame = (from, n) => {
      if (!eds) {
        this.#series.set(lid, { again: true }); // scanned again when the ship is there
        this.#later(true);
        throw new Error('waits for the ship, to keep the history of what moved');
      }
      const e = eds[from];
      if (!e) return true;
      const rated = e.rating || e.clear?.includes('rating');
      return (!e.labels || (n.labels ?? []).every((l) => e.labels.includes(l))) && (!rated || !n.rating || n.rating === e.rating || (!!e.rating && n.rating === nr(e.rating))); // "NR / PG" is a match that was not sure, and the PG is the owner's
    };
    const byPath = new Map(rows.map((r) => [r.path, r])), byId = new Map(items.map((i) => [i.id, i])), of = new Map();
    if (rowsOf.length) for (const [f, iid] of links) (of.get(f) ?? of.set(f, []).get(f)).push(iid);
    const moving = rowsOf.map((r) => {
      const mv = JSON.parse(r.value);
      const at = byPath.get(mv.path);
      const to = at && (of.get(at.id) ?? []);
      const kind = known.get(mv.from)?.startsWith('m|') ? 'movie' : known.get(mv.from)?.startsWith('e|') ? 'episode' : null;
      const live = kind && prev.has(mv.from) && !hash.has(mv.from);
      const now = at && fp(at.info);
      const wait = () => (Date.now() - (mv.at ?? 0) < 86_400_000 ? 'hold' : 'void');
      const item = to?.length === 1 && !prev.has(to[0]) && byId.get(to[0])?.kind === kind && byId.get(to[0]);
      // a row of an earlier build has no size, time or info: void. A file that is not read yet waits. Another film is no move.
      const act = !live || !mv.fp || mv.size == null || mv.many ? 'void' : !now ? wait()
        : mv.size !== at.size || mv.mtime !== at.mtime || !alike(mv.fp, now) ? 'void'
        : item && tame(mv.from, item) ? 'send' : 'void';
      return { key: r.key, mv, act, to: to?.[0] };
    });
    const held = new Set(moving.filter((m) => m.act === 'hold').map((m) => m.mv.from));
    // a held episode keeps its season and show, since an episode without its parent is seen by nobody
    const ties = new Set([...held].flatMap((id) => { const k = (known.get(id) ?? '').split('|'); return k[0] === 'e' ? [`n|${k.slice(1, 4).join('|')}`, `s|${k.slice(1, 3).join('|')}`] : []; }));
    const del = [...prev.keys()].filter((k) => !hash.has(k) && !held.has(k) && !ties.has(known.get(k)));
    let copied = false;
    try {
      if (have === false && db.prepare('SELECT 1 FROM libraries WHERE lid = ?').get(lid)) await this.#push({ library: { lid, library: { name: lib.name, kind: lib.kind } } });
      // before the new item, so that the agent can copy what the old one had
      // Each is kept in settings until the agent took it, so a restart, a refused poke or an answer that was lost does not lose it.
      // The agent does nothing the second time, or the same again, so sending it twice does no harm.
      // Only a clear no counts as a try. A ship that does not answer is asked again at the next scan, however often.
      const drop = db.prepare('DELETE FROM settings WHERE key = ?'), over = [];
      const dropped = () => over.length && this.#tx(() => over.splice(0).forEach((key) => drop.run(key))); // in one step, not with a commit each
      for (const { key, mv, act, to } of moving) {
        if (act === 'void') over.push(key);
        if (act === 'send') {
          dropped();
          try {
            await this.#push({ moved: { from: mv.from, to } });
          } catch (e) {
            if (e?.code !== 'nack') throw e;
            if ((mv.tries ?? 0) < 2) {
              db.prepare('UPDATE settings SET value = ? WHERE key = ?').run(JSON.stringify({ ...mv, tries: (mv.tries ?? 0) + 1 }), key);
              throw e;
            }
            this.#err(`moved: given up, ${short(e)}`); // for good after three: the scan goes on, and the film has a new history
          }
          // a choice made by hand goes with the film, also when the agent keeps no history
          const pick = db.prepare('SELECT tmdb FROM titles WHERE iid = ? AND picked = 1').get(mv.from);
          if (pick) {
            db.prepare('INSERT OR REPLACE INTO titles (iid, tmdb, picked) VALUES (?, ?, 1)').run(to, pick.tmdb);
            db.prepare('DELETE FROM titles WHERE iid = ?').run(mv.from); // it has moved, and does not match a title of its own any more
            copied = true;
          }
        }
        if (act === 'send') drop.run(key);
      }
      dropped();
      for (const chunk of chunks(set)) {
        this.#still(lid);
        // The agent may take it and the answer be lost. Then the next scan sends it again, or deletes it.
        this.#tx(() => {
          const s = db.prepare("INSERT INTO pushed (iid, lid, hash, key) VALUES (?, ?, '', ?) ON CONFLICT(iid) DO UPDATE SET hash = ''");
          chunk.forEach((i) => s.run(i.id, lid, keys.get(i.id) ?? null));
        });
        await this.#push({ set: chunk, del: [] });
        this.#still(lid);
        this.#tx(() => {
          const s = db.prepare('INSERT OR REPLACE INTO pushed (iid, lid, hash, key) VALUES (?, ?, ?, ?)');
          chunk.forEach((i) => s.run(i.id, lid, hash.get(i.id), keys.get(i.id) ?? null));
        });
      }
      for (let i = 0; i < del.length; i += CHUNK) {
        const chunk = del.slice(i, i + CHUNK);
        await this.#push({ set: [], del: chunk });
        this.#tx(() => chunk.forEach((k) => (db.prepare('DELETE FROM pushed WHERE iid = ?').run(k), db.prepare('DELETE FROM titles WHERE iid = ? AND picked = 0').run(k))));
      }
    } catch (e) {
      this.#err(`push: ${short(e)}`); // pushed was not updated for what failed, so it is sent again
      this.#series.set(lid, { seen, again: true, roots, dirs, failed });
      this.#later(true);
      return wants;
    }
    if (copied && turn < 3) return this.#send(lid, lib, roots, rows, dirs, failed, turn + 1); // the new item reads the pick
    if (turn < 3 && wait.length && (await this.#seen(lid, before))) return this.#send(lid, lib, roots, rows, dirs, failed, turn + 1);
    if (again || this.#owes.has(lid)) return wants;
    this.#tries = 0;
    this.#still(lid);
    if (lib.kind === 'movie' && !wait.length) db.prepare('INSERT OR REPLACE INTO settings VALUES (?, ?)').run(`sent.${lid}`, JSON.stringify([...seen]));
    return wants;
  }

  // sent: the limits that the last send went by, only when the ship took all of it. pairs: the items that share limits, as
  // they were made last. Whether the ship has those is in pushed. null: not known.
  #row(name, lid) {
    try {
      return JSON.parse(this.#db.prepare('SELECT value FROM settings WHERE key = ?').get(`${name}.${lid}`)?.value ?? 'null');
    } catch {
      return null;
    }
  }

  // Sends the items that share limits with another one of their episode, when the owner changed those. It needs no disk,
  // so it also works while that is away.
  async #shared(lid) {
    try {
      await this.#sendShared(lid);
      if (this.#owes.delete(lid)) this.#tries = 0;
    } catch (e) {
      this.#err(`push: ${short(e)}`);
      this.#owes.add(lid);
      this.#later(true);
    }
  }

  async #sendShared(lid) {
    const db = this.#db, pairs = this.#row('pairs', lid) ?? {};
    const rows = Object.entries(pairs).filter(([, p]) => p.twins.every((o) => pairs[o])).map(([iid, p]) => ({ iid, ...p }));
    const get = rows.length && this.#have(lid), edits = get && (await this.#edits());
    if (!edits) return;
    const hash = new Map(db.prepare('SELECT iid, hash FROM pushed WHERE lid = ?').all(lid).map((r) => [r.iid, r.hash]));
    const likes = JSON.parse(db.prepare('SELECT value FROM settings WHERE key = ?').get(`like.${lid}`)?.value ?? '{}');
    const lims = share(rows, likes, edits, hash), set = [];
    for (const { iid, item } of rows) {
      const { rating, labels } = merge(lims.get(iid)), i = { ...item, rating, labels };
      if (hash.has(iid) && hash.get(iid) !== digest(i)) set.push(i);
    }
    if (!set.length) return;
    const mark = db.prepare('UPDATE pushed SET hash = ? WHERE iid = ?');
    this.#still(lid);
    this.#tx(() => set.forEach((i) => mark.run('', i.id))); // the answer may be lost, see #send
    for (const chunk of chunks(set)) await this.#push({ set: chunk, del: [] });
    this.#still(lid);
    for (const i of set) pairs[i.id].item = i;
    this.#tx(() => {
      set.forEach((i) => mark.run(digest(i), i.id));
      for (const [k, v] of [['like', likes], ['pairs', pairs]]) db.prepare('INSERT OR REPLACE INTO settings VALUES (?, ?)').run(`${k}.${lid}`, JSON.stringify(v));
    });
  }

  // The owner lets go of limits that an item holds from a copy that is gone, for good. Only those: one that follows an item
  // that is there stays. It runs between scans, which would write their own state over it. It gives how many it dropped.
  release(iid, { rating, labels }) {
    const p = this.#chain.then(() => {
      const lid = this.#db.prepare('SELECT lid FROM pushed WHERE iid = ?').get(iid)?.lid, likes = this.#row('like', lid);
      const same = (l) => l.from == null && !l.twin && (l.rating || null) === rating && JSON.stringify(l.labels ?? []) === JSON.stringify(labels);
      const n = (likes?.[iid] ?? []).filter(same).length;
      if (n) this.#db.prepare('INSERT OR REPLACE INTO settings VALUES (?, ?)').run(`like.${lid}`, JSON.stringify({ ...likes, [iid]: likes[iid].filter((l) => !same(l)) }));
      return n;
    });
    this.#chain = p.catch(() => {});
    return p;
  }

  // Whether the agent tells of all these items anew, after they were sent. before: what it had until then.
  async #seen(lid, before) {
    for (let n = 0; n < 200 && !this.#ctl.signal.aborted; n++) {
      const have = this.#have(lid);
      if (have && [...before].every(([iid, was]) => have(iid) && have(iid) !== was)) return true;
      await new Promise((r) => setTimeout(r, 50));
    }
    return false; // the next scan goes on from here
  }

  async #build(lid, kind, roots, rows, dirs, since, known, now, fresh) {
    if (kind === 'music') return buildMusic(lid, roots, rows, dirs, since, known);
    const rest = this.#rest;
    const recs = new Map();
    // the titles that moved and are not told yet: iid of the old one, and the file that went
    const get = (iid, init) => {
      let r = recs.get(iid);
      if (!r) recs.set(iid, (r = { iid, files: [], up: null, added: Infinity, art: {}, ...init }));
      return r;
    };
    const links = [];
    const titles = new Map(); // folder: the titles that its files give
    const films = new Map(); // folder: the films in it
    const add = (map, dir, v) => (map.get(dir) ?? map.set(dir, new Set()).get(dir)).add(v);
    const files = [];
    for (const row of rows) {
      await rest();
      const root = roots.find((r) => row.path.startsWith(r + sep));
      let info;
      try {
        info = JSON.parse(row.info);
      } catch {
        continue;
      }
      if (!root || !info) continue;
      const f = { ...row, info, dir: dirname(row.path), base: basename(row.path, extname(row.path)), root, ms: Math.round(Number(info.duration) || 0) };
      if (kind === 'movie' && f.ms < 60_000 && f.dir !== root && isPromo(basename(f.dir), f.base)) continue;
      if (kind === 'movie' && info.video === null && info.audio?.length) continue; // a sound track beside a film is not a film
      files.push(f);
    }
    // The clip beside a film that shows what it looks like, or that a player recorded by mistake. Only a minute or so beside a
    // whole film, since "Blood Sample" can be one.
    if (kind === 'movie') {
      const longest = files.reduce((m, f) => m.set(f.dir, Math.max(m.get(f.dir) ?? 0, f.ms)), new Map());
      const clip = (f) => f.dir !== f.root && f.ms < 180_000 && longest.get(f.dir) > 2_400_000 && /[ ._([-]sample[)\]]?$|^vlc-record-/i.test(f.base);
      files.splice(0, Infinity, ...files.filter((f) => !clip(f)));
    }
    if (kind === 'movie') for (const { path, dir } of files) add(titles, dir, fileTitle(path.split(sep).join('/')));
    for (const f of files) await rest(), f.p = parseName(f.path.slice(f.root.length + 1).split(sep).join('/'), kind, titles.get(f.dir)?.size > 1);
    const named = files.filter((f) => f.p);
    const as = kind === 'movie' ? sameFilms(named) : sameShows(named);
    await rest();
    // The keys of each item of a file: the one it has now, and those that it had with its own name or in older versions.
    const lists = [];
    for (const f of named) {
      await rest();
      const one = as.get(kind === 'movie' ? filmKey(f.p) : showKey(f.p));
      const p = f.p = { ...f.p, own: f.p };
      if (one) Object.assign(p, { [kind === 'movie' ? 'title' : 'show']: one.plain ?? one.title, year: one.year });
      if (kind === 'movie') p.keys = [p, p.own].flatMap((x) => [nk, nkOld].map((q) => `m|${q(x.title)}|${x.year ?? ''}`));
      else Object.assign(p, episodeKeys(p, f.base, [{ show: p.show, year: one?.plain ? null : p.year }, ...(one ? [{ show: one.title, year: one.year }] : []), p.own, ...(p.wasShow ? [p.wasShow] : [])]));
    }
    let ever = known, bar = () => false, eps = {};
    const had = new Map(); // the items of each file at the last scan
    for (const l of this.#db.prepare('SELECT file, iid FROM file_items JOIN files ON id = file WHERE lid = ?').all(lid)) (had.get(l.file) ?? had.set(l.file, []).get(l.file)).push(l.iid);
    const went = JSON.parse(this.#db.prepare('SELECT value FROM settings WHERE key = ?').get(`gone.${lid}`)?.value ?? '{}');
    // An id that an older gateway sent has no key, and the ship may have the owner's edits under it. It stood for the files
    // that it had, so a title with none of those does not get it by an older name, such as that of a folder.
    const were = (f) => [...had.get(f.id) ?? [], ...Object.keys(went[sameFile(f.size, f.mtime, f.info)]?.was ?? {})];
    const stood = (f, id, leaf = true) => known.get(id) !== null || (!had.size && !Object.keys(went).length) || were(f).some((x) => (leaf ? x === id : known.get(x) === null));
    if (kind === 'movie') {
      for (const f of named) add(films, f.dir, f.p.keys[0]);
      eps = JSON.parse(this.#db.prepare('SELECT value FROM settings WHERE key = ?').get(`was.${lid}`)?.value ?? '{}');
      ever = new Map([...Object.entries(eps), ...known]); // an episode that comes back has its id again, and the limits on it
      await seriesKeys(lid, ever, named, had, known, eps, rest);
      bar = barOf(eps, named.filter((f) => f.p.type === 'movie'));
    }
    for (const { p } of named) {
      await rest();
      const own = [p.keys, ...(p.type === 'movie' ? [] : [p.seasonKeys, ...p.epKeys])];
      lists.push(...own);
      for (const [k] of own) makeId(lid, k); // kept, so that idsOf is short
    }
    const of = new Map(); // the files of each key
    for (const f of named) for (const [k] of f.p.type === 'movie' ? [f.p.keys] : [f.p.keys, f.p.seasonKeys, ...f.p.epKeys]) (of.get(k) ?? of.set(k, []).get(k)).push(f);
    await rest();
    const ids = idsOf(lid, ever, lists, (key, id) => bar(key, id) || (makeId(lid, key) !== id && !of.get(key).some((f) => stood(f, id, !/^[sn]/.test(key)))));
    for (const f of named) {
      await rest();
      const p = f.p;
      let leafs;
      if (p.type === 'movie') leafs = [get(ids.get(p.keys[0]), { kind: 'movie', names: { title: p.title, year: p.year } })];
      else {
        const show = get(ids.get(p.keys[0]), { kind: 'show', added: 0, names: { title: p.show, year: p.year }, dirs: new Set() });
        if (p.top) show.dirs.add(join(f.root, p.top));
        const season = get(ids.get(p.seasonKeys[0]), { kind: 'season', index: p.season, added: 0, names: { title: p.season === 0 ? 'Specials' : `Season ${p.season}` }, up: show });
        leafs = p.epKeys.map((keys, i) => {
          const n = p.eps[i] ?? null;
          const title = p.title || (n != null ? `Episode ${n}` : f.base);
          return get(ids.get(keys[0]), { kind: 'episode', index: n, names: { title, aired: p.aired }, up: season });
        });
      }
      for (const l of leafs) {
        l.files.push(f);
        links.push([f.id, l.iid]);
      }
    }
    // the id that an episode has by its own key is never asked for by a film
    if (kind === 'movie') for (const [k, id] of ids) if (recs.get(id).kind === 'episode' && !(k.startsWith('e|') && makeId(lid, k) === id)) eps[id] = k;

    const beside = (r, names) => [...r.dirs].reduce((got, d) => got ?? side(dirs, d, names), null);
    const sidecar = (dir, names) => side(dirs, dir, names);
    const nfoAt = (dir, name, type) => nfoIn(dirs, dir, name, type);

    const list = [...recs.values()].sort((a, b) => RANK[a.kind] - RANK[b.kind]);
    const art = [];
    const wants = [];
    const namesake = (r, f) => {
      const d = titleYear(basename(f.dir));
      return f.dir !== f.root && (films.get(f.dir).size === 1 || (nk(d.title) === nk(r.names.title) && (d.year ?? r.names.year) === r.names.year));
    };
    // the pictures beside a file, before the ship is read, since there is no rest from there on
    for (const r of list) for (const f of r.files) {
      await rest();
      if (r.kind === 'movie') {
        const own = namesake(r, f), same = sidecar(f.dir, [f.base]);
        r.art.poster ??= sidecar(f.dir, [`${f.base}-poster`]) ?? (same && (await this.#io(f.root, () => upright(same)).catch(() => same))) ?? (own ? sidecar(f.dir, ['poster', 'folder', 'cover']) : null);
        r.art.backdrop ??= sidecar(f.dir, [`${f.base}-fanart`, `${f.base}-backdrop`, ...(own ? ['fanart', 'backdrop', 'background'] : [])]);
      } else r.art.thumb ??= sidecar(f.dir, [`${f.base}-thumb`, f.base]);
    }
    // From here on no rest: what the ship says is read, and written by, in one step. An edit of the owner between could be lost.
    // The limits that an item starts with, from others that it was or may be. They follow such a one while it is there, and
    // hold when it is gone: what comes later with that id is another one. The owner can still edit the item.
    // They only make it stricter. A rating on an item without one shows it to more people, so that takes a sure match (sure).
    const likes = JSON.parse(this.#db.prepare('SELECT value FROM settings WHERE key = ?').get(`like.${lid}`)?.value ?? '{}');
    // An older gateway made one item of all the shows in a folder, of their seasons and of their episodes with one number.
    // One of them keeps the id, so the others get the limits that hid them as well. It wrote down no keys, so once.
    if (kind === 'show' && [...known.values()].includes(null)) for (const { p } of named) {
      const wasOf = (keys) => keys.map((k) => makeId(lid, k)).find((x) => known.get(x) === null && x !== ids.get(keys[0]));
      const add = (keys, from) => {
        if (this.#have(lid) === null) {
          this.#series.set(lid, { again: true }); // scanned again when the ship is there
          this.#later(true);
          throw new Error('waits for the ship, to keep the limits of the shows');
        }
        const { rating = null, labels = [] } = now(from) ?? {};
        if (rating || labels.length) (likes[ids.get(keys[0])] ??= []).push({ from: null, rating, labels });
      };
      const over = []; // of a show or season that the episode leaves for one that was there already
      for (const keys of [p.keys, p.seasonKeys]) {
        const from = wasOf(keys);
        if (from) known.has(ids.get(keys[0])) ? over.push(from) : add(keys, from);
      }
      for (const keys of p.epKeys) {
        if (known.has(makeId(lid, keys[0]))) continue; // it was there already
        for (const from of [...over, wasOf(keys)]) if (from) add(keys, from);
      }
    }
    for (const { p } of named) if (p.maybe) for (const [key] of p.epKeys) {
      if (!known.has(ids.get(key))) (likes[ids.get(key)] ??= []).push({ from: p.maybe, rating: null, labels: [] });
    }
    // A file that was hidden stays hidden, whatever the reason that its item is a new one: another name, another kind, a
    // copy, or a folder that is away. A new item has all that hid its files before, and a new show what hid their shows.
    // This is the only match that is sure, and only when each file of the item was seen by a rating.
    const lineOf = (x) => {
      const line = [];
      for (let i = now(x); i; i = now(i.parent)) line.push({ from: i.id, kind: i.kind, rating: i.rating ?? null, labels: i.labels ?? [], sure: true });
      if (!line.length && known.has(x) && this.#have(lid) === null) {
        this.#series.set(lid, { again: true }); // scanned again when the ship is there
        this.#later(true);
        throw new Error('waits for the ship, to keep the limits of what moved');
      }
      // soft: that it is unrated is only since a match before was not sure, and the owner did not say so
      const soft = line.flatMap((l) => likes[l.from] ?? []).filter((l) => l.rating && (!l.sure || l.soft)).map((l) => nr(l.rating));
      for (const l of line) if (soft.includes(l.rating)) l.soft = true;
      return line.length ? line : likes[x] ?? []; // one that was never sent has only what it started with
    };
    const before = new Map(); // file: the items that it was, each with what hid it
    const note = (k, iid, line) => (before.get(k) ?? before.set(k, new Map()).get(k)).set(iid, line);
    for (const [k, { was }] of Object.entries(went)) for (const iid of Object.keys(was)) note(k, iid, () => {
      const line = lineOf(iid);
      if (was[iid].length && !now(iid)) return was[iid]; // away, or refused by the ship
      return known.has(iid) ? (was[iid] = line) : line;
    });
    for (const f of named) for (const iid of had.get(f.id) ?? []) {
      const k = sameFile(f.size, f.mtime, f.info);
      if (!before.get(k)?.has(iid)) note(k, iid, () => lineOf(iid)); // one that came back and is not on the ship yet has what hid it before
    }
    const leafs = [...recs.values()].filter((r) => r.files.length);
    const leafsOf = new Map(); // each item: the leafs that it holds, or itself
    for (const l of leafs) for (let r = l; r; r = r.up) (leafsOf.get(r) ?? leafsOf.set(r, []).get(r)).push(l);
    for (const r of recs.values()) if (fresh(r.iid) && (r.files.length || kind === 'show')) {
      // a show or season that is new as well takes its own part
      const fits = (l) => kind === 'movie' || !l.kind || l.kind === r.kind || [r.up, r.up?.up].some((u) => u?.kind === l.kind && !fresh(u.iid));
      const from = (leafsOf.get(r) ?? []).flatMap((l) => l.files).map((f) => [...before.get(sameFile(f.size, f.mtime, f.info)) ?? []].map(([iid, line]) => (iid === r.iid ? null : line().filter(fits))));
      const sure = from.every((ways) => ways.length && ways.every((line) => !line || line.some((l) => l.sure && l.rating)));
      const mine = likes[r.iid] ??= [];
      if (!sure) for (const l of mine) delete l.sure;
      for (const l of from.flat(2)) if (l && (l.rating || l.labels.length)) mine.push({ ...l, sure });
    }
    // Another file of an episode that was hidden may show the same, also when it is an extra by now. So a new item starts
    // with what hid that episode, and what hid the season and the show, in each show that may be this one by its name.
    if (leafs.some((r) => !known.has(r.iid))) {
      const old = Object.entries(went).flatMap(([k, { path }]) => {
        const root = roots.find((x) => path.startsWith(x + sep));
        return root ? [{ k, path, root, dir: dirname(path), p: kind === 'show' ? parseName(path.slice(root.length + 1).split(sep).join('/'), kind) : {} }] : [];
      });
      const says = kind === 'movie' ? episodesIn([...named, ...old], () => true) : new Map([...named, ...old].filter((f) => f.p).map((f) => {
        // beside a season the year is that of the season, and an episode without a number has its date or title instead
        const { p } = f, plain = showTitle(p.show);
        return [f, { ...p, show: plain, year: plain === p.show ? p.year : null, eps: p.eps.length ? p.eps : [p.aired || looseTitle(p.title || basename(f.path))] }];
      }));
      // the show by its folder, and the one that the file itself names
      const called = (x) => new Set([x.show, kind === 'show' && x.named].filter(Boolean).map(looseTitle));
      const names = new Map();
      for (const [o, x] of says) {
        const was = before.get(o.k ?? sameFile(o.size, o.mtime, o.info));
        if (was) for (const k of called(x)) (names.get(k) ?? names.set(k, []).get(k)).push([x, was]);
      }
      for (const r of recs.values()) if (!known.has(r.iid) && (r.files.length || kind === 'show')) {
        const ups = [r.up, r.up?.up].filter(Boolean);
        // a show or season that is new as well takes its own part, so the owner can open all of it at one place
        const takes = (l) => kind === 'movie' || (l.kind ?? 'episode') === r.kind || ups.some((u) => u.kind === l.kind && known.has(u.iid));
        const files = r.files.length ? r.files : leafsOf.get(r)[0].files.slice(0, 1);
        for (const e of files.map((f) => says.get(f)).filter(Boolean)) for (const [x, was] of new Set([...called(e)].flatMap((k) => names.get(k) ?? []))) {
          if (e.year && x.year && Math.abs(e.year - x.year) > 1) continue;
          const season = x.season === e.season, one = season && x.eps.some((n) => e.eps.includes(n));
          for (const [iid, line] of was) if (iid !== r.iid) for (const l of line()) {
            if (takes(l) && (l.kind === 'show' || (l.kind === 'season' ? season : one))) (likes[r.iid] ??= []).push({ ...l, sure: false });
          }
        }
      }
    }
    // Two items of one episode, such as two films of an older gateway, show the same. What hides one hides the other too.
    const twins = new Map();
    if (kind === 'movie') for (const r of leafs) if (r.index != null) (twins.get(`${r.up.iid} ${r.index}`) ?? twins.set(`${r.up.iid} ${r.index}`, []).get(`${r.up.iid} ${r.index}`)).push(r);
    for (const set of twins.values()) for (const r of set) r.twins = set.filter((o) => o !== r);
    // the last time that this can be seen, for those that go now
    for (const [k, { at, was }] of Object.entries(went)) {
      for (const iid of Object.keys(was)) {
        if (known.has(iid) && now(iid)) was[iid] = lineOf(iid);
        else if (!known.has(iid) && !was[iid].some((l) => l.rating || l.labels.length)) delete was[iid];
      }
      if (!Object.keys(was).length || at < Date.now() - 180 * 86_400_000) delete went[k];
    }
    // An item that others leave says from then on only what its own files say. So they keep what it said until now, and follow
    // no more than the owner's edits on it.
    const all = Object.keys(likes).length || named.some((f) => f.p.like) ? await this.#edits() : {};
    const saidBy = ({ from, sure, soft }) => {
      const i = now(from), e = all?.[from] ?? {};
      return { from: null, by: from, sure, soft, rating: e.rating === undefined ? i?.rating ?? null : null, labels: e.labels === undefined ? (i?.labels ?? []).filter((x) => !e.tags?.includes(x)) : [] };
    };
    const likeOf = (r) => {
      const got = new Map();
      const put = (l) => {
        const by = l.by ?? l.from, k = known.has(l.from) ? l.from : `${by} ${l.rating} ${l.labels}`;
        got.set(k, { ...l, by, from: known.has(l.from) ? l.from : null, sure: l.sure || got.get(k)?.sure });
      };
      for (const l of likes[r.iid] ?? []) if (!l.twin && !r.twins?.some((o) => o.iid === l.from)) put(l);
      for (const { p } of r.files) if (p.like && p.like !== r.iid && !got.has(p.like) && !r.twins?.some((o) => o.iid === p.like)) put({ from: p.like, rating: null, labels: [] });
      for (const l of [...got.values()]) if (l.from && !l.at) { // it is new here
        const said = saidBy(l);
        if (said.rating || said.labels.length) put(said);
      }
      const shared = (likes[r.iid] ?? []).filter((l) => l.twin); // see below
      const mine = [...got.values()].map((l) => {
        const i = l.from && now(l.from);
        if (!i) return l;
        // at: what the owner had set there when this item left it. It holds until that edit is cleared. Another value is
        // about that item only, and opens no other one.
        const is = { rating: i.rating ?? null, labels: i.labels ?? [] }, was = l.at ?? is, e = all && (all[l.from] ?? {});
        const at = { rating: !e || e.rating !== undefined ? was.rating : null, labels: !e || e.labels !== undefined || e.tags?.length ? was.labels : [] };
        const both = strictest([is, at]);
        return { ...l, rating: both.rating || null, labels: both.labels, at, soft: l.soft && l.rating === both.rating };
      });
      likes[r.iid] = [...mine, ...shared];
      // by: the item that a limit is about, also when it is not followed. One about the item itself, or about its season or
      // show, says nothing new, since those have their own edits and files. It would only outlast the owner's edit there, as
      // a season in a film library has what all its episodes have. It is kept, since the item may leave them.
      return mine.filter((l) => ![r, r.up, r.up?.up].some((x) => x && x.iid === l.by));
    };
    // own: each file has a rating of its own, so nothing is unrated any more because a match was not sure (soft)
    const rates = (n) => !!n?.rating && !/^NR\b/.test(n.rating);
    const limited = (r, nfos, own) => {
      const like = likeOf(r).map((l) => (own && l.soft && l.rating ? { ...l, rating: l.rating.replace(/^NR \/ /, '') } : l)), rated = [...nfos, ...like.filter((l) => l.sure)].some((n) => n?.rating);
      return strictest([...nfos, ...like.map((l) => unsure(l, l.sure || rated))]);
    };
    // what TMDB said about a film or show before, and a note to ask when it said nothing yet
    const [picked, found, lost] = ['SELECT tmdb FROM titles WHERE iid = ? AND picked = 1', 'INSERT INTO titles (iid, tmdb) VALUES (?, ?) ON CONFLICT(iid) DO UPDATE SET tmdb = excluded.tmdb WHERE picked = 0', 'DELETE FROM titles WHERE iid = ? AND picked = 0'].map((q) => this.#db.prepare(q));
    const look = (r, nfo) => {
      const q = { kind: r.kind, title: nfo?.title || r.names.title, year: nfo?.year ?? r.names.year, seasons: r.seasons };
      // what the owner picked is not looked for. The pick is kept in titles, by the id that the scanner made.
      const pick = picked.get(r.iid);
      if (pick) {
        if (pick.tmdb && this.#tmdb?.on) wants.push({ ...q, id: pick.tmdb }); // asked for again when it is old
        return (r.web = pick.tmdb && this.#tmdb?.byId(q.kind, pick.tmdb));
      }
      wants.push(q);
      r.web = this.#tmdb?.title(q.kind, q.title, q.year);
      if (r.web) found.run(r.iid, r.web.id);
      else if (this.#tmdb?.on) lost.run(r.iid); // with the lookup off, what was found stays: it is only an id
      return r.web;
    };
    const web = (d, kind, size) => (d ? this.#tmdb.art(d[kind], size, d.at) : null);
    // TMDB's series is the lowest layer of `collections`, and only when two of our films are in it: a series of one says nothing
    const sets = new Map();
    const inSeries = (w) => w?.coll && sets.get(w.coll)?.size > 1;
    const finish = (r, nfo, tag) => {
      // what is written inside a file comes last, and its title never counts: that is often a disc, a group or a program
      const m = merge(nfo, inSeries(r.web) && r.web.collection ? { ...r.web, collections: [r.web.collection] } : r.web, r.names, tag);
      const sort = nfo?.sort || (r.index != null && r.kind !== 'movie' ? `${pad(r.index)} ${sortKey(m.title)}` : sortKey(m.title));
      for (const [k, v] of Object.entries(r.art)) art.push([r.iid, k, v.tag, v.path]);
      const tags = Object.fromEntries(Object.entries(r.art).map(([k, v]) => [k, v.tag]));
      return { id: r.iid, lib: lid, kind: r.kind, parent: r.up?.iid ?? null, index: r.index ?? null, ...m, sort, duration: r.duration ?? 0, height: r.height ?? 0, added: r.added === Infinity ? 0 : r.added, art: tags };
    };
    for (const r of list) {
      if (r.kind === 'show') {
        const said = [];
        for (const d of r.dirs) said.push(await nfoAt(d, 'tvshow.nfo', 'show')); // one at a time, see #most
        r.nfo = limited(r, said, said.length > 0 && said.every(rates));
        r.seasons = new Map();
        look(r, r.nfo);
      } else if (r.kind === 'season') {
        r.up.seasons.set(r.index, (r.eps = new Set()));
        r.web = r.up.web ? this.#tmdb.season(r.up.web.id, r.index) : null;
      } else if (r.kind === 'episode' && r.index != null) {
        r.up.eps.add(r.index);
        const e = r.up.web?.eps[r.index];
        r.web = e ? { ...e, at: r.up.web.at } : null;
      }
    }
    for (const r of list.slice().reverse()) {
      // leaves first, so that a season can take its first episode's picture
      if (r.kind !== 'movie' && r.kind !== 'episode') continue;
      const nfos = [], each = [];
      let tag = null;
      for (const f of r.files) {
        const n = nfos.length;
        if (r.kind === 'movie') {
          // What a folder says in general is about the film that it is named after, or the only one in it.
          // Another film there may be a part of that one, so it is unrated, and at least as strict.
          const own = namesake(r, f);
          const all = f.dir !== f.root ? await nfoAt(f.dir, 'movie.nfo', 'movie') : null;
          nfos.push((await nfoAt(f.dir, `${f.base}.nfo`, 'movie')) ?? (own || !all ? all : { rating: all.rating && nr(all.rating), labels: all.labels }));
          // an episode that stays a film, with an NFO that some program wrote for an episode
          const ep = await nfoAt(f.dir, `${f.base}.nfo`, 'episode');
          if (ep) nfos.push({ rating: ep.rating, labels: ep.labels });
        } else {
          nfos.push(await nfoAt(f.dir, `${f.base}.nfo`, 'episode'));
          if (kind === 'movie') {
            // what held for the file as a film holds for it as an episode
            const own = await nfoAt(f.dir, `${f.base}.nfo`, 'movie');
            const all = own || f.dir === f.root ? null : await nfoAt(f.dir, 'movie.nfo', 'movie');
            nfos.push(own ?? (all && { rating: all.rating && nr(all.rating), labels: all.labels }));
          }
        }
        each.push(nfos.slice(n).some(rates));
        tag ??= tagsOf(f.info);
        r.duration = Math.max(r.duration ?? 0, Math.round(Number(f.info.duration) || 0));
        r.height = Math.max(r.height ?? 0, Number(f.info.video?.height) || 0);
        r.added = Math.min(r.added, Math.max(0, f.seen ?? f.mtime));
      }
      r.added = since(r.iid, r.added);
      const nfo = limited(r, nfos, each.every(Boolean));
      const f0 = r.files[0];
      const k = r.kind === 'movie' ? 'poster' : 'thumb';
      if (r.kind === 'movie') {
        look(r, nfo);
        r.art.backdrop ??= web(r.web, 'backdrop', 'w1280');
      }
      // a picture inside the file comes first, a frame of the video last
      if (!f0.info.picture) r.art[k] ??= web(r.web, k, k === 'poster' ? 'w780' : 'w300');
      r.art[k] ??= { tag: sha(`auto:${f0.path}|${f0.size}|${f0.mtime}`).slice(0, 12), path: `auto:${f0.path}` };
      for (const key of Object.keys(r.art)) if (!r.art[key]) delete r.art[key];
      const lim = kind === 'movie' ? now(r.iid) ?? { rating: '?' } : nfo; // with the owner's edits, for a series among films
      for (let a = r.up; a; a = a.up) {
        a.added = Math.max(a.added, r.added);
        // its frame may be the show's poster, so it must not be of one that is stricter than the show
        if (!lim?.rating && !lim?.labels?.length) a.first ??= r.art.thumb;
      }
      r.meta = [nfo, tag];
    }
    for (const r of list) if (r.kind === 'movie' && r.web?.coll) (sets.get(r.web.coll) ?? sets.set(r.web.coll, new Set()).get(r.web.coll)).add(r.web.id);
    const pairs = leafs.filter((r) => r.twins?.length || likes[r.iid]?.some((l) => l.twin));
    const edits = pairs.length ? await this.#edits() : {};
    const twinsOf = (r) => r.twins?.map((o) => o.iid) ?? [];
    const lims = share(pairs.map((r) => ({ iid: r.iid, said: r.meta[0], twins: twinsOf(r) })), likes, edits, known);
    // What #shared needs to do this without the disk.
    const some = (m) => m && { rating: m.rating ?? null, labels: m.labels ?? [] };
    const shared = Object.fromEntries(pairs.filter((r) => r.twins?.length).map((r) => [r.iid, { said: some(r.meta[0]), twins: twinsOf(r) }]));
    for (const r of pairs) r.meta[0] = lims.get(r.iid);
    const items = [];
    for (const r of list) {
      if (r.kind === 'show') {
        const p = beside(r, ['poster', 'folder', 'cover', 'show']) ?? web(r.web, 'poster', 'w780');
        const b = beside(r, ['fanart', 'backdrop', 'background']) ?? web(r.web, 'backdrop', 'w1280');
        r.art = {};
        if (p ?? r.first) r.art.poster = p ?? r.first;
        if (b) r.art.backdrop = b;
        items.push(finish(r, r.nfo));
      } else if (r.kind === 'season') {
        const n = String(r.index).padStart(2, '0');
        const names = r.index === 0 ? ['season-specials-poster', 'season-specials', `season${n}-poster`, `season${n}`] : [`season${n}-poster`, `season${n}`];
        const p = beside(r.up, names) ?? web(r.web, 'poster', 'w780');
        r.art = {};
        if (p ?? r.first) r.art.poster = p ?? r.first;
        items.push(finish(r, kind === 'show' ? limited(r, []) : null));
      } else items.push(finish(r, ...r.meta));
    }
    return { items, art, links, wants, likes, eps, gone: went, ids, blind: !edits, shared };
  }
}

// Tags are untrusted: no control characters, a length limit, and numbers within bounds.
const clean = (v, n = 200) => {
  const s = typeof v === 'string' ? v.replace(/[\p{Cc}\p{Zl}\p{Zp}]|(?![\u200c\u200d])\p{Cf}/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, n).toWellFormed() : '';
  return /^[\p{Cf}\s]*$/u.test(s) ? '' : s; // joiners alone show as nothing
};
const num = (v, max) => {
  const n = +(/^\s*(\d{1,6})/.exec(String(v ?? ''))?.[1] ?? 0);
  return n >= 1 && n <= max ? n : null;
};
const yearIn = (v) => {
  const y = +(/(?<!\d)(\d{4})(?!\d)/.exec(clean(v, 40))?.[1] ?? 0);
  return y >= 1000 && y <= 3000 ? y : null;
};
const most = (list) => {
  const n = new Map();
  list.forEach((v) => n.set(v, (n.get(v) ?? 0) + 1));
  return [...n].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0] ?? null;
};
const UNKNOWN = 'Unknown Artist';
const VARIOUS = 'Various Artists';

// Music: artists, albums and tracks, from the tags of the files first and the path second.
// Each album is judged by its own files, so a change in another album never moves its ids.
async function buildMusic(lid, roots, rows, dirs, since, known) {
  const files = [];
  for (const row of rows) {
    const root = roots.find((r) => row.path.startsWith(r + sep));
    let info;
    try {
      info = JSON.parse(row.info);
    } catch {
      continue;
    }
    if (!root || !info || typeof info !== 'object') continue;
    const p = parseName(row.path.slice(root.length + 1).split(sep).join('/'), 'music');
    const raw = info.tags && typeof info.tags === 'object' && !Array.isArray(info.tags) ? info.tags : {};
    const T = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k.toLowerCase(), v]));
    files.push({
      row, info, root, dir: dirname(row.path), albumDir: join(root, p.albumDir),
      title: clean(T.title) || clean(p.title),
      artist: clean(T.artist) || clean(p.artist),
      albumArtist: clean(T.albumartist ?? T.album_artist),
      album: clean(T.album) || clean(p.album) || 'Unknown Album',
      year: yearIn(T.date ?? T.year) ?? p.year,
      disc: num(T.disc, 999) ?? p.disc,
      track: num(T.track, 9999) ?? p.track,
      genres: clean(T.genre, 300).split(/[;,]/).map((g) => g.trim()).filter(Boolean).slice(0, 20),
      label: clean(T.publisher ?? T.label),
    });
  }

  // an album is one folder and one title. Its artist is the album artist, else the common artist, else Various Artists.
  const groups = new Map();
  for (const f of files) {
    const k = `${f.albumDir}\0${nk(f.album)}`;
    (groups.get(k) ?? groups.set(k, []).get(k)).push(f);
  }
  const albums = new Map();
  const arts = new Map(); // the artist and the year of each folder's album
  for (const [k, g] of groups) {
    const named = g.map((f) => f.artist).filter(Boolean);
    arts.set(k, {
      artist: g.find((f) => f.albumArtist)?.albumArtist ?? (named.length && new Set(named.map(nk)).size === 1 ? named[0] : named.length ? VARIOUS : UNKNOWN),
      year: most(g.map((f) => f.year).filter(Boolean)),
    });
  }
  // The year is part of the key. An album that was sent keeps the key of its year, or a track with
  // another year could change the most common one and so every id of the album.
  const keyOf = (k, g, q, y) => `b|${q(arts.get(k).artist)}|${q(g[0].album)}|${y ?? ''}`;
  // the keys that other folders have by their own year are not for this one to take
  const own = new Set();
  for (const [k, g] of groups) for (const q of [nk, nkOld]) own.add(keyOf(k, g, q, arts.get(k).year));
  for (const [k, g] of groups) {
    const { artist, year } = arts.get(k);
    const years = [...new Set([year, ...g.map((f) => f.year).filter(Boolean).sort()])];
    let key = keyOf(k, g, nk, year);
    outer: for (const y of years) for (const q of [nk, nkOld]) {
      const c = keyOf(k, g, q, y);
      if (known.has(makeId(lid, c)) && (y === year || !own.has(c))) { key = c; break outer; }
    }
    const a = albums.get(key) ?? albums.set(key, { key, id: makeId(lid, key), artist, title: g[0].album, year, files: [] }).get(key);
    g.forEach((f) => (f.al = a, a.files.push(f)));
  }

  const links = [];
  const art = [];
  const items = [];
  const picture = (a) => ({ tag: sha(`auto:${a.row.path}|${a.row.size}|${a.row.mtime}`).slice(0, 12), path: `auto:${a.row.path}` });
  const artists = new Map();
  const ids = idsOf(lid, known, [...albums.values()].map((a) => [nk, nkOld].map((q) => `r|${q(a.artist)}`)));
  for (const a of [...albums.values()].sort((x, y) => (x.key < y.key ? -1 : 1))) {
    const root = a.files[0].root;
    const tracks = new Map();
    const first = new Map(); // the first title with a disc and number, so that a second song with the same number stays a song
    for (const f of a.files) {
      const n = f.track == null ? `t|${nk(f.title)}` : `n|${f.track}`;
      const id = `${f.disc ?? 1}|${n}`;
      if (f.track != null && !first.has(id)) first.set(id, nk(f.title));
      const key = f.track != null && first.get(id) !== nk(f.title) ? `${id}|${nk(f.title)}` : id;
      (tracks.get(key) ?? tracks.set(key, []).get(key)).push(f);
    }
    const recs = [...tracks].map(([key, fs]) => {
      const f = fs[0];
      const iid = makeId(lid, `t|${a.key}|${key}`);
      fs.forEach((x) => links.push([x.row.id, iid]));
      const who = f.artist && nk(f.artist) !== nk(a.artist) ? [{ name: f.artist, role: '', job: 'artist' }] : [];
      return {
        f, iid, fs, added: since(iid, Math.min(...fs.map((x) => Math.max(0, x.row.seen ?? x.row.mtime)))),
        names: { title: f.title, year: f.year, genres: f.genres, studio: f.label, people: who },
        sort: `${pad(f.disc ?? 1)} ${pad(f.track ?? 9999)} ${sortKey(f.title)}`,
      };
    }).sort((x, y) => (x.sort < y.sort ? -1 : 1));

    // the picture of an album: a file beside the tracks, else the first picture inside one
    const dirsOf = [...new Set(a.files.flatMap((f) => [f.albumDir, f.dir]))].filter((d) => d !== root);
    let poster = null;
    for (const d of dirsOf) poster ??= side(dirs, d, ['cover', 'folder', 'front', 'album', 'poster']);
    const inside = recs.flatMap((t) => t.fs).find((x) => x.info.picture === true);
    if (!poster && inside) poster = picture(inside);
    const nfo = await nfoIn(dirs, a.files[0].albumDir, 'album.nfo', 'album');
    const added = Math.max(...recs.map((t) => t.added));
    const label = a.files.find((f) => f.label)?.label ?? '';
    const al = { ...a, nfo, poster, added, track: recs, label, genres: [...new Set(a.files.flatMap((f) => f.genres))].slice(0, 20) };
    const ar = artists.get(nk(a.artist)) ?? artists.set(nk(a.artist), { id: ids.get(`r|${nk(a.artist)}`), title: a.artist, albums: [] }).get(nk(a.artist));
    ar.albums.push(al);
  }

  const art1 = (iid, kind, v) => v && art.push([iid, kind, v.tag, v.path]);
  const out = (o) => ({ lib: lid, height: 0, ...o });
  for (const ar of [...artists.values()].sort((x, y) => (x.id < y.id ? -1 : 1))) {
    // an artist folder holds artist.jpg or folder.jpg, when it is named for the artist
    let nfo = null;
    let poster = null;
    for (const al of ar.albums) {
      const d = dirname(al.files[0].albumDir);
      if (d === al.files[0].root || !d.startsWith(al.files[0].root + sep) || nk(basename(d)) !== nk(ar.title)) continue;
      poster ??= side(dirs, d, ['artist', 'folder']);
      nfo ??= await nfoIn(dirs, d, 'artist.nfo', 'artist');
    }
    const newest = ar.albums.filter((al) => al.poster).sort((x, y) => (y.year ?? 0) - (x.year ?? 0) || y.added - x.added)[0];
    poster ??= newest?.poster ?? null;
    items.push(out({
      id: ar.id, kind: 'artist', parent: null, index: null, ...merge(nfo, { title: ar.title }),
      sort: nfo?.sort || sortKey(ar.title), duration: 0, added: Math.max(...ar.albums.map((al) => al.added)),
      art: poster ? { poster: poster.tag } : {},
    }));
    art1(ar.id, 'poster', poster);
    for (const al of ar.albums.sort((x, y) => (x.key < y.key ? -1 : 1))) {
      items.push(out({
        id: al.id, kind: 'album', parent: ar.id, index: null,
        ...merge(al.nfo, { title: al.title, year: al.year, genres: al.genres, studio: al.label }),
        sort: al.nfo?.sort || `${pad(al.year ?? 9999)} ${sortKey(al.title)}`,
        duration: al.track.reduce((n, t) => n + t.fs.reduce((m, x) => Math.max(m, Math.round(Number(x.info.duration) || 0)), 0), 0),
        added: al.added, art: al.poster ? { poster: al.poster.tag } : {},
      }));
      art1(al.id, 'poster', al.poster);
      for (const t of al.track) {
        items.push(out({
          id: t.iid, kind: 'track', parent: al.id, index: t.f.track, ...merge(null, t.names), sort: t.sort,
          duration: Math.max(...t.fs.map((x) => Math.round(Number(x.info.duration) || 0))), added: t.added, art: {},
        }));
      }
    }
  }
  items.sort((x, y) => RANK[x.kind] - RANK[y.kind]);
  return { items, art, links, ids };
}

// at most CHUNK items and CHUNK_BYTES a poke, in the order given (parents first)
function* chunks(list) {
  let cur = [];
  let bytes = 0;
  for (const i of list) {
    const n = JSON.stringify(i).length;
    if (cur.length && (cur.length >= CHUNK || bytes + n > CHUNK_BYTES)) {
      yield cur;
      cur = [];
      bytes = 0;
    }
    cur.push(i);
    bytes += n;
  }
  if (cur.length) yield cur;
}
