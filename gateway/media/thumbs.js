// Seek thumbnails: one small picture per interval, made on demand from the
// nearest keyframe and kept in the cache. All of them share one queue, so one
// ffmpeg runs at a time, at a low priority, and a hovering viewer cannot slow
// a playback. A request that is closed or too late is dropped.
import { mkdir, rename, rm, stat, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { exec, input } from './probe.js';
import { PlayError } from './play.js';

export const tune = { width: 240, ms: 10_000, most: 400, waiting: 12, timeoutMs: 8000 };

// About one picture per 10 s, and no more than `most` for a long film.
export const interval = (duration) => Math.max(tune.ms, Math.ceil(duration / tune.most / 1000) * 1000);
export const count = (duration) => Math.ceil(duration / interval(duration));

const queue = [];
let running = false;

function turn(signal) {
  return new Promise((res, rej) => {
    if (signal?.aborted) return rej(signal.reason);
    if (queue.length >= tune.waiting) return rej(new PlayError('busy'));
    const go = () => { signal?.removeEventListener('abort', off); res(() => { running = false; next(); }); };
    const off = () => { const i = queue.indexOf(go); if (i >= 0) { queue.splice(i, 1); rej(signal.reason); } };
    signal?.addEventListener('abort', off, { once: true });
    queue.push(go);
    next();
  });
}

function next() {
  if (running || !queue.length) return;
  running = true;
  queue.shift()();
}

// The path of picture n of a file. `dir` belongs to this file alone. `video` is the stream's index.
export async function thumb({ path, video, dir, n, duration, signal }) {
  if (!Number.isInteger(n) || n < 0 || n >= count(duration)) throw new PlayError('missing');
  const file = join(dir, `${n}.jpg`);
  const hit = () => utimes(file, new Date(), new Date()).then(() => true, () => false);
  if (await hit()) return file;
  const done = await turn(signal);
  try {
    if (await hit()) return file;
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const part = `${file}.${process.pid}.part`;
    // a seek before -i goes to the keyframe before the time and decodes only that
    const args = (at) => ['-n', '10', 'ffmpeg', '-nostdin', '-v', 'error', '-y', '-noaccurate_seek', '-ss', String(at), ...input(path),
      '-map', `0:${video}`, '-frames:v', '1', '-an', '-sn', '-vf', `scale=${tune.width}:trunc(${tune.width}/dar/2)*2,format=yuvj420p`, '-q:v', '6', '-f', 'mjpeg', part];
    try {
      // near the end there may be no keyframe left to go to, so an earlier picture has to do
      const t = (n * interval(duration)) / 1000;
      for (const at of new Set([t, Math.max(0, t - 10), 0])) {
        await exec('nice', args(at), { timeout: tune.timeoutMs, signal });
        if ((await stat(part).catch(() => null))?.size) break;
      }
      if (!(await stat(part).catch(() => null))?.size) throw new PlayError('failed', 'no picture');
      await rename(part, file);
    } catch (e) {
      await rm(part, { force: true });
      if (signal?.aborted) throw signal.reason;
      throw e instanceof PlayError ? e : new PlayError('failed', e.message);
    }
    return file;
  } finally {
    done();
  }
}
