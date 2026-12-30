// Shared by the media tests: small clips made with ffmpeg, and the fixtures.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

export const FIX = join(homedir(), '.cache', 'kinora-fixtures');
export const fixture = (p) => join(FIX, p);
// the files the tests use, so that a folder that was not finished does not count
export const haveFixtures = ['Night Ferry (1998)/Night Ferry (1998).mkv', 'Harbor Lights (2001)/Harbor Lights (2001) - 720p.mp4', 'Long Road (2005)/Long Road (2005).mkv', 'Glass Garden (2015)/Glass Garden (2015).mkv']
  .every((f) => existsSync(fixture('Movies/' + f)));
export const tmp = (n = 'kmedia-') => mkdtempSync(join(tmpdir(), n));

// 10 s, 320x180, 24 fps. v and a are the video and audio lengths in seconds.
export function clip(dir, name, { size = '320x180', v = 10, a = 10, ac = 'aac', bf = 2, g = 48, off = 0, extra = [] } = {}) {
  const out = join(dir, name);
  const ff = ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=24:duration=${v}`, '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${a}`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-bf', String(bf), '-g', String(g), '-sc_threshold', '0', '-pix_fmt', 'yuv420p', '-c:a', ac, '-ac', '2',
    ...(off ? ['-output_ts_offset', String(off)] : []), ...extra, out];
  execFileSync('flock', [process.env.KINORA_LOCK ?? '/tmp/kinora-heavy-2', 'ffmpeg', ...ff]);
  return out;
}

// A sweep with a blip every 1.5 s, 44.1 kHz stereo. `extra` is what ffmpeg is told about the output (codec, tags).
const SWEEP = '0.5*sin(2*PI*(300*t+100*t*t))+0.4*sin(2*PI*2000*t)*between(mod(t,1.5),1.4,1.45)';
export function song(dir, name, { d = 14, extra = [], before = [] } = {}) {
  const out = join(dir, name);
  execFileSync('flock', [process.env.KINORA_LOCK ?? '/tmp/kinora-heavy-2', 'ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc=exprs='${SWEEP}|${SWEEP}':s=44100:d=${d}`, ...before, ...extra, out]);
  return out;
}
