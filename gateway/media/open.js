// Opening one of our own items for playback, for a viewer here or on another
// ship. Viewers of the same file at the same settings share one engine.
import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { decide, preferred, sound } from './decide.js';
import { detectEncoder, keyOf, openPlay, prune } from './play.js';
import { thumb } from './thumbs.js';
import { hashOf, listed, offered } from '../substore.js';

const ENCODERS = { nvenc: 'h264_nvenc', vaapi: 'h264_vaapi', libx264: 'libx264' };
const CAPS = ['h264', 'hevc', 'av1', 'vp9', 'aac', 'opus', 'flac', 'ac3', 'maxHeight'];

const MAX_GOP = 20_000; // ms

export const fail = (status, error, message) => Object.assign(new Error(message), { status, error });

function int(v, name, min, max) {
  if (v === undefined || v === null) return null;
  if (!Number.isInteger(v) || v < min || v > max) throw fail(400, 'bad-request', `${name} is out of range.`);
  return v;
}

// What a viewer asks for, from a browser or from another ship: checked.
export function wants(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw fail(400, 'bad-request', 'The body must be an object.');
  const caps = {};
  for (const k of CAPS) {
    const v = b.caps?.[k];
    if (k === 'maxHeight' ? Number.isInteger(v) && v > 0 : typeof v === 'boolean' || (k === 'h264' && typeof v === 'number')) caps[k] = v;
  }
  return {
    caps,
    height: int(b.height, 'height', 100, 8640), audio: int(b.audio, 'audio', 0, 99), sub: int(b.sub, 'sub', 0, 999),
    version: int(b.version, 'version', 0, 99), at: int(b.at, 'at', 0, 2 ** 40),
  };
}

// The height limit went down while this played, and the picture is over it.
export const narrowed = (o, was, now) => now != null && (was == null || now < was) && (o.play.video?.height ?? 0) > now;

// The versions of an item, best first. A version number is a place in this list, also for subtitles from the internet.
export function filesOf(db, iid) {
  const rows = db.prepare(`SELECT f.* FROM files f JOIN file_items i ON i.file = f.id WHERE i.iid = ? AND f.error IS NULL AND f.info IS NOT NULL`).all(iid);
  const files = [];
  for (const r of rows) {
    try { files.push({ r, info: JSON.parse(r.info) }); } catch { /* an unreadable row is not a version */ }
  }
  return files.sort((a, b) => (b.info.video?.height ?? 0) - (a.info.video?.height ?? 0) || b.r.size - a.r.size);
}

export function local(ctx) {
  const plays = new Map(); // cache key -> {key, play, refs}
  let encoder = null, pruned = 0;
  const root = () => join(ctx.config.data, 'cache');
  const setting = (key, def) => {
    const r = ctx.db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    try { return r ? JSON.parse(r.value) : def; } catch { return def; }
  };

  // Gives {handle, mode, path, play, audio, sub, release()}. maxHeight is the
  // agent's limit. A remote viewer cannot be handed the file itself.
  async function open(iid, w, { maxHeight = null, remote = false } = {}) {
    const files = filesOf(ctx.db, iid);
    const n = w.version ?? preferred(files.map((f) => f.info), w.caps, { height: w.height, maxHeight });
    const pick = files[n];
    if (!pick || (!pick.info.video && !pick.info.audio.length)) throw fail(404, 'missing', 'That item is not here.');
    const { r, info: probed } = pick;
    ctx.intros?.watch(iid);

    const st = await stat(r.path).catch(() => null);
    if (!st?.isFile() || st.size !== r.size || Math.floor(st.mtimeMs) !== r.mtime) throw fail(409, 'changed', 'The file changed. A rescan will fix it.');

    // external subtitle files are named in the row, relative to the film's folder
    let ext = [];
    try { ext = JSON.parse(r.subs ?? '[]'); } catch { /* none */ }
    const have = new Set(probed.subs.map((x) => x.path).filter(Boolean));
    // sound has no subtitles, no keyframes and no height to limit
    const snd = !probed.video;
    // subtitles that the owner fetched, for viewers that may have them. They come after every other track, oldest first.
    let dl = [];
    if (!snd && offered({ remote })) dl = await listed(join(ctx.config.data, 'custom', 'subs'), await hashOf(r.path, r.size, r.mtime).catch(() => '')).catch(() => []);
    const info = snd ? { ...probed, subs: [] } : {
      ...probed,
      subs: [...probed.subs, ...ext.filter((x) => typeof x?.path === 'string' && x.path === basename(x.path) && !have.has(x.path)).map((x) => ({ ...x, path: join(dirname(r.path), x.path), kind: 'text' })),
        ...dl.map((x) => ({ lang: x.lang, title: 'Online', forced: false, kind: 'text', format: 'srt', file: x.file, path: x.path }))],
    };
    let kf = null;
    try { kf = JSON.parse(r.keyframes ?? 'null'); } catch { /* none */ }
    if (!Array.isArray(kf) || !kf.length) kf = null;

    const ask = { height: w.height, maxHeight, audio: w.audio, sub: w.sub, remote };
    let d = snd ? sound(info, w.caps, { audio: w.audio, remote }) : decide(info, w.caps, ask);
    // a part of a copy runs from keyframe to keyframe, and is held in memory
    if (d.video === 'copy' && (!kf || (d.mode !== 'direct' && kf.some((k, i) => (kf[i + 1] ?? probed.video.duration ?? probed.duration) - k > MAX_GOP)))) {
      if (d.mode !== 'direct') d = decide(info, w.caps, { ...ask, encode: true }); // at the size of the screen
      kf = [0];
    }
    if (d.video === 'transcode') d.encoder = ENCODERS[setting('encoder', 'auto')] ?? await (encoder ??= detectEncoder());

    let key = keyOf({ path: r.path, size: r.size, mtime: r.mtime }, d, d.encoder);
    // a play keeps the list of tracks that it started with, so a different list is a different play
    if (dl.length) key = createHash('sha256').update(key).update(JSON.stringify(dl.map((x) => x.name))).digest('hex').slice(0, 32);
    let entry = plays.get(key);
    if (!entry) {
      entry = { key, refs: 0, play: openPlay({ path: r.path, info, keyframes: kf, decision: d, dir: join(root(), key), encoder: d.encoder }) };
      plays.set(key, entry);
    }
    entry.play.viewers = ++entry.refs;
    let done = false;
    // pictures belong to the file, not to the way it is played
    const pics = join(root(), 'th-' + createHash('sha256').update(JSON.stringify([r.path, r.size, r.mtime])).digest('hex').slice(0, 24));
    return {
      handle: entry.play, mode: d.mode, path: r.path, type: d.type ?? null,
      thumb: snd ? undefined : (n, signal) => thumb({ path: r.path, video: probed.video.index, dir: pics, n, duration: entry.play.play.duration, signal }),
      // versions and heights depend on the viewer, so the shared play is copied
      play: {
        ...entry.play.play,
        chapters: ctx.intros?.chapters(r, probed.chapters, probed.duration) ?? probed.chapters,
        // the one that plays comes first
        versions: files.map((f, i) => ({ n: i, height: f.info.video?.height ?? 0, codec: f.info.video?.codec ?? '', size: f.r.size })).sort((a, b) => (b.n === n) - (a.n === n)),
        heights: entry.play.play.heights.filter((h) => !maxHeight || h <= maxHeight),
      },
      audio: d.audio?.n ?? null, sub: snd ? null : d.burn ? info.subs.indexOf(d.burn) : w.sub,
      release() {
        if (done) return;
        done = true;
        entry.play.viewers = --entry.refs;
        if (entry.refs <= 0) { entry.play.close(); plays.delete(key); }
      },
    };
  }

  // called after a part was served
  function tidy() {
    if (Date.now() - pruned < 30000) return;
    pruned = Date.now();
    prune(root(), setting('cacheGiB', 20) * 2 ** 30).catch(() => {});
  }
  return { open, tidy, busy: () => plays.size > 0 };
}
