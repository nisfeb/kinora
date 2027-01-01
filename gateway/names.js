// Reads what a path says about a film or an episode. Layout and edition
// or quality text in names follow the usual Plex and scene habits.
const EXT = /\.[a-z0-9]{1,5}$/i;
const QUALITY = /(?<![a-z0-9])(?:2160p|1080[pi]|720p|576p|480p|4k|uhd|hdr10|hdr|blu-?ray|bdrip|brrip|remux|web-?dl|web-?rip|hdtv|dvdrip|x26[45]|h ?26[45]|hevc|xvid|truehd|atmos|ac3|eac3|dts)(?![a-z0-9])/i;
const EDITION = /(?<![a-z0-9])(?:director'?s cut|extended(?: cut| edition)?|theatrical(?: cut| edition)?|unrated|uncut|remastered|final cut|imax|special edition|ultimate edition|collector'?s edition)(?![a-z0-9])/i;
const EXTRAS = /^(?:extras?|featurettes?|behind the scenes|deleted scenes?|interviews?|scenes|shorts|trailers?|other|plex versions|samples?|subs|subtitles|@eadir|#recycle|\$recycle\.bin|lost\+found)$/i;
const SAMPLE = /^sample(?:[ ._-](?!.*\((?:19|20)\d\d\))|$)/i;
const SKIP_FILE = /-(?:sample|trailer|featurette|behindthescenes|deleted|interview|scene|short|other)$|[ ._]trailer$/i;
const GENERIC = /^(?:movie|film|video|main|feature)$/i;
const SPAN = /\(((?:19|20)\d\d)\s*[-–]\s*(?:(?:19|20)\d\d)?\s*\)/; // the years that a show or a set of films ran
const PART = /[ ._-]+(?:cd|dis[ck]|dvd|part|pt)[ ._-]*\d{1,2}$/i;
const SEASON = /^(?:season|series|staffel|saison|temporada|s)[ ._-]*(\d{1,2})$/i;
const SXE = /(?<![a-z0-9])s(\d{1,3})[ ._-]?e(\d{1,4})((?:(?:-(?:s\1)?e|-(?!(?:1080|1440|2160|4320)(?!\d))|[ ._]?e)\d{1,4}(?![\dpi]))*)(?!\d)/i;
const NXM = /(?<![a-z0-9])(\d{1,2})x(\d{1,4})((?:-(?:\1x|(?!(?:1080|1440|2160|4320)(?!\d)))\d{1,4}(?![\dpix]))*)(?![\dpi])/i;
const DATE = /(?<!\d)((?:19|20)\d\d)[.\-_ ](\d{2})[.\-_ ](\d{2})(?!\d)/;
const LEAD = /^(?!(?:19|20)\d\d)(?!(?:1080|1440|2160|4320)(?!\d))(\d{1,4})(?=[ ._-]|$)/;
const DASH = /[ ._]-[ ._]+(?!(?:19|20)\d\d)(?!(?:1080|1440|2160|4320)(?!\d))(\d{1,4})(?:v\d)?(?=$|[ ._]*[\[(]|[ ._]+-[ ._])/; // "[Group] Show - 01 [1080p]"
const EP = /(?:^|[ ._-])(?:e|ep|episode)[ ._-]?(\d{1,4})(?=[ ._-]|$)/i;

const EP_LOOSE = /[ ._-](?:e|ep|episode)[ ._-]{0,2}(\d{1,3})(?=[ ._-]|$)/i; // "Show (1995) - Title - Ep. 28"

const SYSTEM = /^(?:@eadir|#recycle|\$recycle\.bin|lost\+found)$/i;
const DISC = /^(?:cd|disc|disk)[ ._-]*(\d{1,3})(?![a-z0-9])/i;
const TRACK = /^(?:(\d{1,2})-)?(\d{1,3})(?=[ ._-]|$)[ ._-]*/;

// Directories that the scan should not enter. Music has no extras folders, and a folder
// at the top of a show library is a show, also one called "Extras".
export const skipDir = (name, kind, top = false) =>
  name[0] === '.' || (kind === 'music' || (kind === 'show' && top) ? SYSTEM : EXTRAS).test(name);

const seasonOf = (d) => (/^specials?$/i.test(d) ? 0 : SEASON.test(d) ? +SEASON.exec(d)[1] : null);

// A scan asks for the same few names for every file. What they gave is kept until the scan ends.
const kept = [];
export const keep = (f) => {
  const got = new Map();
  kept.push(got);
  return (s, x = false) => {
    const k = `${x} ${s}`;
    return got.get(k) ?? got.set(k, f(s, x)).get(k);
  };
};
export const forget = () => kept.forEach((m) => m.clear());

// "Harbor.Lights.2001.1080p.BluRay-GRP" gives {title: "Harbor Lights", year: 2001}
export const titleYear = keep((s, episode) => {
  const tags = (x) => x.replace(/\[[^\]]*\]/g, ' ');
  s = s.replace(/\{edition-[^}]*\}/gi, ' ').trim();
  s = s.replace(/(?<=\S)[ ._]*\+[ ._]*subs?$/i, ''); // "Film+subs" is a copy of "Film"
  // a leading group is a title ("[REC]") when nothing but a year is left without it
  const lead = /^\[(?![\da-f]{8}\])[^\]]*\]/i.exec(s)?.[0]; // eight hex digits are a checksum
  const bare = tags(s);
  s = (lead && /\p{L}/u.test(lead) && !QUALITY.test(lead) && !/[\p{L}\p{Nd}]/u.test(bare.replace(/\(\s*\d{4}\s*\)/, '')) ? lead + tags(s.slice(lead.length)) : bare).trim();
  s = /\s/.test(s) ? s.replace(/_/g, ' ') : s.replace(/[._]/g, ' ');
  s = s.replace(/\.(?=(?:19|20)\d\d(?!\d))|(?<=(?:^|[\s.])(?:19|20)\d\d)\.(?=\w)/g, ' '); // "Heat 1995.x264": a dot beside the year
  // an edition or quality word as the first word is part of the title ("Unrated (2005)")
  // and so is one after an article ("The Final Cut")
  const w = /^(?:(?:the|an?)\s+)?\S+/i.exec(s)?.[0].length ?? 0;
  const found = (re) => (re.exec(s.slice(w))?.index ?? Infinity) + w;
  const stop = Math.min(found(QUALITY), found(EDITION));
  const last = new Date().getFullYear() + 2;
  let year = null;
  let cut = stop;
  const paren = /\(((?:19|20)\d\d)\)/.exec(s) ?? SPAN.exec(s);
  if (paren && paren.index > 0 && +paren[1] <= last) {
    year = +paren[1];
    cut = paren.index;
  } else if (!episode) {
    for (const m of s.matchAll(/(?<=^|[\s(\[-])((?:19|20)\d\d)(?=$|[\s)\]-])/g)) {
      if (m.index > 0 && m.index < stop && +m[1] <= last) {
        year = +m[1];
        cut = m.index;
      }
    }
  }
  const title = s.slice(0, cut).replace(/[\s\-–._(\[]+$/, '').replace(/^[\s\-._]+/, '').replace(/\s+/g, ' ');
  return Object.freeze({ title, year }); // one for all who ask
});

// "Show (1995) - Title" without the year, when text follows it.
const noYear = (s) => s.replace(/(?<=\S)[\s._-]+(?:\((?:19|20)\d\d\)|\[(?:19|20)\d\d\]|(?:19|20)\d\d)(?=[\s._-]+(?!\d{3,4}[pi])[^\s._-])/, '');

function expand(first, rest) {
  const eps = [+first];
  for (const c of rest.matchAll(/(-?)(?:s\d+(?=e)|\d+x)?e?(\d+)/gi)) {
    const n = +c[2];
    const last = eps[eps.length - 1];
    if (c[1] && n > last && n - last <= 8) for (let i = last + 1; i <= n; i++) eps.push(i);
    else eps.push(n);
  }
  return [...new Set(eps)].slice(0, 8);
}

// Whether a file without a year is a copy of the film that its folder names: the same title,
// a part or a labelled copy of it ("Film - Restored"), or a short form of it.
function sameFilm(file, folder) {
  const [a, b] = [file, folder].map((s) => s.toLowerCase().replace(PART, '').normalize('NFD').replace(/[\p{M}'’]/gu, '').replace(/&/g, ' and ').replace(/[^\p{L}\p{N}-]+/gu, ' ').trim());
  return a.replace(/[ -]/g, '') === b.replace(/[ -]/g, '') || a.startsWith(`${b} - `) || ` ${b} `.includes(` ${a} `);
}

// The title that the name of a film file gives by itself, without its part number.
export const fileTitle = (path) => titleYear(path.split('/').pop().replace(EXT, '')).title.toLowerCase().replace(PART, '');

// The same title in another spelling: "Howls Moving Castle" for "Howl's Moving Castle", or without "The".
export const looseTitle = keep((s) => {
  const t = s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f'’]/g, '').replace(/&/g, ' and ').replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim(); // kana voicing and vowel signs tell titles apart
  return t.replace(/^(?:the|an?) (?=.)/, '') || s.toLowerCase();
});

// "The Expanse - Complete Season 2 S02" is a folder with a part of "The Expanse".
export const showTitle = (s) => s.replace(/(?<=\S)[\s\-–:,(]+(?:(?:the )?complete\b.*|(?:seasons?|series) \d.*|s\d{1,2}(?:\b.*)?)$/i, '');

// The clip that a release group puts beside its film: "Film.2014.1080p-GRP/GRP.mp4". The caller looks at its length.
export function isPromo(dir, base) {
  const group = /[-[]([a-z0-9]+)\]?$/i.exec(dir)?.[1].toLowerCase();
  return !!group && QUALITY.test(dir) && base.toLowerCase().replace(/\.(?:com|org|net|to)$/, '') === group;
}

// relPath uses "/" and is relative to the library folder. Returns null for
// extras and samples. kind is the library's: "movie" or "show".
// `many` says that the folder holds files with different titles, so its name may be that of a set of films.
export function parseName(relPath, kind, many = false) {
  const dirs = relPath.split('/');
  const file = dirs.pop();
  const base = file.replace(EXT, '');
  if (kind === 'music') return musicName(dirs, base);
  if (dirs.some((d, i) => skipDir(d, kind, i === 0)) || SKIP_FILE.test(base)) return null;
  // a sample, unless the folder has that name too ("Sample Size (2009)/Sample Size.mkv")
  if (SAMPLE.test(base) && !/^sample\b/i.test(dirs[dirs.length - 1] ?? '')) return null;

  if (kind !== 'show') {
    let t = titleYear(base);
    const dir = dirs[dirs.length - 1];
    const d = dir && !SPAN.test(dir) ? titleYear(dir) : null;
    if (d?.title && (!t.title || (!t.year && (GENERIC.test(t.title) || (d.year && (!many || sameFilm(t.title, d.title))))))) t = d;
    return { type: 'movie', title: t.title || base, year: t.year };
  }

  let season = null;
  for (const d of dirs) season = seasonOf(d) ?? season;
  let deep = 0; // the folder of the show. "Kids/Bluey/Season 1/Bluey - S01E01" is an episode of Bluey.
  const lead = [SXE, NXM, DATE, DASH, EP].map((re) => re.exec(base)?.index ?? 0).find((i) => i > 0);
  if (lead && dirs.length > 1) {
    const plain = (x) => looseTitle(showTitle(titleYear(x).title));
    const says = plain(base.slice(0, lead));
    if (plain(dirs[0]) !== says) deep = Math.max(0, dirs.findIndex((d, i) => i && seasonOf(d) === null && plain(d) === says));
  }
  const top = dirs.length && seasonOf(dirs[0]) === null ? dirs[deep] : null;
  let eps = [];
  let aired = '';
  let at = -1;
  let len = 0;
  let between = ''; // a title that stands before the number
  let m;
  if ((m = SXE.exec(base))) {
    season = +m[1];
    eps = expand(m[2], m[3]);
  } else if ((m = NXM.exec(base))) {
    season = +m[1];
    eps = expand(m[2], m[3]);
  } else if ((m = DATE.exec(base)) && +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= 31) {
    aired = `${m[1]}-${m[2]}-${m[3]}`;
    season ??= +m[1];
  } else if (season !== null && ((m = LEAD.exec(base)) || (m = EP.exec(base)))) {
    eps = [+m[1]];
  } else if ((m = DASH.exec(base))) {
    // The name must be that of the show, since "Making Of - 1" is no episode.
    const { title } = titleYear(base.slice(0, m.index));
    const same = (name) => !top || sameFilm(name, titleYear(top).title);
    // "Show S2 - 05" and "Show Season 2 - 05", and "Show 2 - 05" when the show is not called "Show 2"
    const [, name, s] = /^(.+?) s(?:eason )?(\d{1,2})$/i.exec(title) ?? (same(title) ? [, title] : /^(.+?) (\d{1,2})$/.exec(title) ?? [, title]);
    if (same(name)) {
      season ??= +(s ?? 1);
      eps = [+m[1]];
    }
  } else if (season === null && top && !PART.test(base) && (m = EP_LOOSE.exec(base))) { // two parts are not two copies
    // Only when the file starts with the show and its year, or with just the show, since "Making Of Episode 1" is no episode.
    const own = titleYear(base.slice(0, m.index));
    if (looseTitle(own.title) === looseTitle(titleYear(top).title)) {
      season = 1;
      eps = [+m[1]];
      between = base.slice(own.title.length, m.index).replace(/^[\s\-–._]*(?:[(\[]?(?:19|20)\d\d[)\]]?)?[\s\-–._]*/, '');
      if (QUALITY.exec(between)?.index === 0) between = '';
    }
  }
  if (m && (eps.length || aired)) {
    at = m.index;
    len = m[0].length;
  } else {
    m = null;
    season ??= 0; // loose files in a show go to the specials
  }
  const show = top ? titleYear(top) : titleYear(at > 0 ? base.slice(0, at) : at === 0 ? "" : base);
  const rest = at >= 0 ? base.slice(at + len).replace(/^\s*\(([^)]*)\)/, (all, q) => (QUALITY.test(q) ? '' : all)).replace(/^[\s\-–._]+/, '') : base;
  // "S01E02 720p" has no title. Without a number the title is all that tells files apart, so the text after a year stays.
  const title = at >= 0 && QUALITY.exec(rest)?.index === 0 ? titleYear(between).title : titleYear(between || (at < 0 ? noYear(rest) : rest), true).title;
  const named = at > 0 ? showTitle(titleYear(base.slice(0, at)).title) : ''; // the show that the file itself names
  const p = { type: 'episode', named, show: show.title || 'Unknown', year: show.year, top: top && dirs.slice(0, deep + 1).join('/'), season, eps, aired, title };
  // what the names gave before they were read as they are now, for the ids that were made with them
  const before = at < 0 ? titleYear(rest).title : title;
  if (before !== title) p.wasTitle = before;
  if (top && deep) p.wasShow = { show: titleYear(dirs[0]).title || 'Unknown', year: titleYear(dirs[0]).year };
  return p;
}

// "Artist/Album (Year)/CD1/03 - Title" gives the artist, album, year, disc, track and title that the path says.
// Missing parts are null. The tags of the file win over all of this.
function musicName(dirs, base) {
  const disc = DISC.exec(dirs[dirs.length - 1] ?? '');
  const up = disc ? dirs.slice(0, -1) : dirs;
  const album = up[up.length - 1] ?? null;
  const year = /\s*[(\[]((?:19|20)\d\d)[)\]]\s*$/.exec(album ?? '');
  const t = TRACK.exec(base);
  return {
    type: 'track',
    artist: up.length > 1 ? up[up.length - 2] : null,
    album: (album && (year ? album.slice(0, year.index) : album).trim()) || null,
    year: year ? +year[1] : null,
    albumDir: up.join('/'),
    disc: disc ? +disc[1] : t?.[1] ? +t[1] : null,
    track: t ? +t[2] : null,
    title: (t ? base.slice(t[0].length) : base).replace(/^[\s\-._]+/, '').trim() || base,
  };
}
