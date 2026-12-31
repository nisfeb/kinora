// Downloaded subtitles on disk (docs/FEATURES.md section 8). Nothing here knows the provider.
// <data>/custom/subs/<hash>/<lang>.<file id>.srt, where the hash belongs to the film's file. It is never written to a media folder.
import { randomBytes } from 'node:crypto';
import { mkdir, open, readdir, rename, rm, stat, unlink, utimes } from 'node:fs/promises';
import { join } from 'node:path';

// THE OPEN QUESTION: may a downloaded file be shown to a friend on another ship? Nobody has read the provider's terms yet.
// Until somebody has, only profiles of our own ship are offered the tracks. Change this one value to answer it.
export const SUBS_TO_FRIENDS = false;
export const offered = ({ remote }, friends = SUBS_TO_FRIENDS) => friends || !remote;

export const MAX_BYTES = 2 << 20;
const NAME = /^([a-z]{2,3}(?:-[A-Z]{2})?)\.([1-9]\d{0,12})\.srt$/;
const HASH = /^[0-9a-f]{16}$/;

// A language as the provider writes it ("en", "pt-BR"), or null. Only this goes into a file name.
export function langOf(v) {
  const m = typeof v === 'string' ? /^([a-z]{2,3})(?:-([a-z]{2}))?$/i.exec(v) : null;
  return m ? m[1].toLowerCase() + (m[2] ? '-' + m[2].toUpperCase() : '') : null;
}
// A file id: a whole number as a number, or as the digits of a query. Never "1e3", " 12", a list or a float.
export function fileOf(v) {
  const n = typeof v === 'string' && /^[1-9]\d{0,12}$/.test(v) ? Number(v) : v;
  return Number.isSafeInteger(n) && n > 0 && n < 1e13 ? n : null;
}

// The common 64-bit hash of a film: its size plus the 64-bit words of the first and the last 64 KB. It stays on this machine.
const hashes = new Map();
export async function hashOf(path, size, mtime) {
  const k = `${path}\0${size}\0${mtime}`;
  if (hashes.has(k)) return hashes.get(k);
  const f = await open(path, 'r');
  try {
    const n = Math.min(65536, size - (size % 8));
    const buf = Buffer.alloc(2 * n);
    await f.read(buf, 0, n, 0);
    await f.read(buf, n, n, Math.max(0, size - n));
    let h = BigInt(size);
    for (let i = 0; i < buf.length; i += 8) h = (h + buf.readBigUInt64LE(i)) & 0xffff_ffff_ffff_ffffn;
    const out = h.toString(16).padStart(16, '0');
    if (hashes.size > 500) hashes.clear();
    hashes.set(k, out);
    return out;
  } finally {
    await f.close();
  }
}

// What is kept for a film, oldest first, so that a new track is always at the end: [{lang, file, name, path, at}].
// Only real files with a name of exactly this shape. A part file or a link never matches.
export async function listed(root, hash) {
  if (!HASH.test(hash)) return [];
  const dir = join(root, hash);
  const out = [];
  for (const d of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const m = d.isFile() ? NAME.exec(d.name) : null;
    const st = m && await stat(join(dir, d.name)).catch(() => null);
    if (st) out.push({ lang: m[1], file: Number(m[2]), name: d.name, path: join(dir, d.name), at: st.mtimeMs });
  }
  return out.sort((a, b) => a.at - b.at || (a.name < b.name ? -1 : 1));
}

const nameOf = (lang, file) => `${lang}.${file}.srt`;

// Whole or not at all: written beside, flushed, then renamed. A crash leaves a .part file that nothing reads.
export async function put(root, hash, lang, file, text) {
  if (!HASH.test(hash) || langOf(lang) !== lang || fileOf(file) !== file) throw new Error('bad name');
  const dir = join(root, hash);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  for (const d of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (d.name.endsWith('.part')) { // what a crash left, once it is surely not being written
      const st = await stat(join(dir, d.name)).catch(() => null);
      if (st && Date.now() - st.mtimeMs > 3_600_000) await rm(join(dir, d.name), { force: true });
    }
  }
  const tmp = join(dir, `.${randomBytes(8).toString('hex')}.part`);
  try {
    const f = await open(tmp, 'wx', 0o600);
    try {
      await f.writeFile(text, 'utf8');
      await f.sync();
    } finally {
      await f.close();
    }
    // a time after every track that is there, whatever the clock says, so that the new one is the last
    const last = Math.max(0, ...(await listed(root, hash)).map((x) => x.at ?? 0));
    const t = Math.max(Date.now(), last + 1) / 1000;
    await utimes(tmp, t, t);
    await rename(tmp, join(dir, nameOf(lang, file)));
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
  const d = await open(dir, 'r').catch(() => null); // so that the rename itself survives a crash
  await d?.sync().catch(() => {});
  await d?.close();
}

// true when there was one
export const drop = (root, hash, lang, file) =>
  (HASH.test(hash) && langOf(lang) === lang && fileOf(file) === file ? unlink(join(root, hash, nameOf(lang, file))) : Promise.reject(new Error('bad name')))
    .then(() => true, (e) => { if (e?.code === 'ENOENT') return false; throw e; });

// ---- what came back

const ARCHIVE = [[0x50, 0x4b], [0x1f, 0x8b], [0x52, 0x61, 0x72, 0x21], [0x37, 0x7a, 0xbc, 0xaf], [0x42, 0x5a, 0x68], [0xfd, 0x37, 0x7a, 0x58]];
const CUE = /\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}\s*-->\s*\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}/;

// The old code page of a language, for files that are not UTF-8. The whole code decides first ("zh-tw"), then the part before the dash.
const PAGES = {
  'windows-1251': 'ru uk bg sr mk be', 'windows-1250': 'pl cs sk hu ro hr sl bs', 'windows-1253': 'el', 'windows-1254': 'tr', 'windows-1255': 'he', 'windows-1256': 'ar fa',
  'windows-1257': 'lt lv et', 'windows-1258': 'vi', 'windows-874': 'th', gb18030: 'zh zh-cn', big5: 'zh-tw zh-hk', shift_jis: 'ja', 'euc-kr': 'ko',
};
// Languages that windows-1252 really covers. Any other language that is not in the table has no known page.
const LATIN = new Set('en fr de es it pt nl sv da no nb nn fi ca eu gl is ga gd cy af sq id ms sw eo la lb fo mt'.split(' '));
const pageOf = (lang) => {
  const l = String(lang ?? '').toLowerCase();
  return Object.entries(PAGES).find(([, v]) => v.split(' ').includes(l))?.[0] ?? Object.entries(PAGES).find(([, v]) => v.split(' ').includes(l.split('-')[0]))?.[0];
};

// Text from the bytes of a file: UTF-16 by its mark, UTF-8 when it is that, and else the code page of the language.
// UTF-8 with only a few bad bytes stays UTF-8, as in Windows text hardly any accent happens to be valid. A BOM is dropped.
// Lenient (for files beside a film, where no language is known): an unknown language reads as windows-1252, bad bytes become U+FFFD.
// Strict: bytes that do not fit the page, or a language with no known page, give null and nothing is stored.
export function decodeText(b, lang, strict = false) {
  let text;
  if (b[0] === 0xff && b[1] === 0xfe) text = new TextDecoder('utf-16le').decode(b.subarray(2));
  else if (b[0] === 0xfe && b[1] === 0xff) text = new TextDecoder('utf-16be').decode(b.subarray(2));
  else {
    text = new TextDecoder().decode(b);
    const bad = text.split('\ufffd').length - 1;
    if (bad && (text.match(/[^\x00-\x7f]/g)?.length ?? 0) <= 2 * bad) {
      let page = pageOf(lang);
      if (!page && strict && !LATIN.has(String(lang ?? '').toLowerCase().split('-')[0])) return null;
      page ??= 'windows-1252';
      try { text = new TextDecoder(page, { fatal: strict }).decode(b); } catch { return null; }
    }
  }
  return text.replace(/^\ufeff/, '');
}

// UTF-8 text with at least one cue, from bytes: null when it is no subtitle. UTF-16 and Windows text are turned into UTF-8.
export function textOf(b, lang) {
  if (!b?.length || b.length > MAX_BYTES || ARCHIVE.some((m) => m.every((x, i) => b[i] === x))) return null;
  const text = decodeText(b, lang, true);
  return text != null && !text.includes('\u0000') && CUE.test(text) ? text : null;
}
