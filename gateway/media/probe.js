// ffprobe, turned into the Info of docs/BUILD.md.
import { spawn } from 'node:child_process';

// Runs a program and gives its output. A path from outside is never an
// option: callers pass it as file:<path> after -i.
export function exec(cmd, args, { timeout = 120000, signal, env } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], signal, timeout, killSignal: 'SIGKILL', env });
    const out = [], err = [];
    let n = 0;
    p.stdout.on('data', (c) => { n += c.length; if (n > 256 << 20) p.kill('SIGKILL'); else out.push(c); });
    p.stderr.on('data', (c) => err.length < 20 && err.push(c));
    p.on('error', reject);
    p.on('close', (code) => {
      if (code === 0) resolve(Buffer.concat(out).toString());
      else reject(new Error(`${cmd} failed: ${Buffer.concat(err).toString().trim().slice(-300)}`));
    });
  });
}

export const input = (path) => ['-protocol_whitelist', 'file', '-i', 'file:' + path];

// A file without an index is read whole to find its tail. Where whole reads are limited, stop early: the length in the header will do.
const TAIL_MS = process.env.KINORA_FULL_READ_MB ? 4000 : 120000;
const TEXT_SUBS = new Set(['subrip', 'srt', 'ass', 'ssa', 'webvtt', 'mov_text', 'text', 'subviewer', 'microdvd']);
export const subKind = (codec) => (TEXT_SUBS.has(codec) ? 'text' : 'image');

const H264 = { Baseline: 66, 'Constrained Baseline': 66, Main: 77, Extended: 88, High: 100, 'High 10': 110, 'High 4:2:2': 122, 'High 4:4:4 Predictive': 244 };
const hex2 = (n) => (n & 255).toString(16).padStart(2, '0');

// The RFC 6381 string. ffprobe does not give constraint flags, so these are
// close and not exact. The init segment tells the player the rest.
function codecString(s) {
  const level = Number(s.level) || 0;
  const bits = /10/.test(s.pix_fmt ?? '') ? 10 : 8;
  switch (s.codec_name) {
    case 'h264': return `avc1.${hex2(H264[s.profile] ?? 100)}00${hex2(level)}`;
    case 'hevc': return `hvc1.${bits === 10 ? '2.4' : '1.6'}.L${level}.B0`;
    case 'av1': return `av01.0.${String(level).padStart(2, '0')}M.${String(bits).padStart(2, '0')}`;
    case 'vp9': return `vp09.00.${String(level || 10)}.${String(bits).padStart(2, '0')}`;
    default: return s.codec_name;
  }
}

const num = (v) => (v === undefined || v === 'N/A' || v === '' ? null : Number(v));
const ms = (v) => (num(v) === null ? null : Math.round(Number(v) * 1000));
const fps = (s) => {
  const [a, b] = String(s.avg_frame_rate && s.avg_frame_rate !== '0/0' ? s.avg_frame_rate : s.r_frame_rate).split('/').map(Number);
  return a > 0 && b > 0 ? a / b : 24;
};

function container(format, path) {
  const f = format.format_name ?? '';
  if (f.startsWith('matroska')) return /\.webm$/i.test(path) ? 'webm' : 'mkv';
  if (f.startsWith('mov')) return /\.mov$/i.test(path) ? 'mov' : 'mp4';
  return f.split(',')[0];
}

// When the last frame of each stream ends, in seconds, from the end of the file only. The
// container's own duration may be another stream's. A stream with no packet in the window
// ended before it, so the start of the window bounds it: that is `from`.
// `frames` has the length of a frame for each stream index that is asked for.
async function streamEnds(path, frames, duration, signal, tailMs, select = []) {
  const from = Math.max(0, duration / 1000 - 30);
  const out = await exec('ffprobe', ['-v', 'error', ...select, '-read_intervals', `${from}%`,
    '-show_entries', 'packet=stream_index,pts_time,dts_time,duration_time', '-of', 'csv=p=0', ...input(path)], { signal, timeout: Math.min(tailMs, TAIL_MS) });
  const ends = {};
  for (const line of out.split('\n')) {
    const [index, pts, dts, dur] = line.split(',');
    const at = num(pts) ?? num(dts); // H.264 in AVI has no pts
    if (at === null || !(index in frames)) continue;
    // a very short ogg can claim a last packet of 27 hours
    const d = num(dur);
    const e = at + (d !== null && d <= Math.max(30, duration / 1000) ? d : frames[index]);
    if (!(ends[index] >= e)) ends[index] = e;
  }
  return { from, ends };
}

// The same for the sound of a music file. The picture in it is left out.
async function soundEnd(path, index, duration, signal, tailMs) {
  const { from, ends } = await streamEnds(path, { [index]: 0.05 }, duration, signal, tailMs, ['-select_streams', String(index)]);
  // nothing near the end the header claims: the file was cut short, so read it all
  if (ends[index] === undefined && from > 0) return soundEnd(path, index, 0, signal, tailMs);
  return ends[index] ?? from;
}

// Keys match without regard to case and are taken from the container, else from the audio stream.
const KEYS = { title: ['title'], artist: ['artist'], albumArtist: ['album_artist', 'albumartist'], album: ['album'], track: ['track', 'tracknumber'], disc: ['disc', 'discnumber'], date: ['date', 'year'], genre: ['genre'], publisher: ['publisher', 'label', 'organization'] };
function musicTags(...from) {
  const out = {};
  const lower = from.map((t) => Object.fromEntries(Object.entries(t ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)])));
  for (const [k, names] of Object.entries(KEYS)) {
    const v = lower.flatMap((t) => names.map((n) => t[n])).find((x) => x !== undefined && x !== '');
    if (v !== undefined) out[k] = v;
  }
  return out;
}

// `tailMs` is the time in ms that a read of the end of the file may take. Without it the header's length is used.
export async function probe(path, signal, tailMs = TAIL_MS) {
  const j = JSON.parse(await exec('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '-show_chapters', ...input(path)], { signal }));
  const f = j.format ?? {};
  const tags = Object.fromEntries(Object.entries(f.tags ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
  let stream = null; // the tags of the first audio stream, where ogg and opus keep them
  const info = { container: container(f, path), duration: ms(f.duration) ?? 0, start: ms(f.start_time) ?? 0, size: num(f.size) ?? 0, bitrate: num(f.bit_rate) ?? 0, video: null, audio: [], subs: [], chapters: [], tags };
  for (const s of j.streams ?? []) {
    const tags = s.tags ?? {}, d = s.disposition ?? {};
    if (s.codec_type === 'video' && !d.attached_pic && !info.video) {
      const hdr = s.color_transfer === 'smpte2084' || s.color_transfer === 'arib-std-b67';
      info.video = {
        index: s.index, codec: s.codec_name, profile: s.profile ?? '', level: Number(s.level) || 0, pixFmt: s.pix_fmt ?? '',
        width: s.width, height: s.height, fps: fps(s), hdr, codecs: codecString(s), interlaced: ['tt', 'bb', 'tb', 'bt'].includes(s.field_order), duration: null,
      };
    } else if (s.codec_type === 'audio') {
      info.audio.push({ index: s.index, lang: tags.language ?? '', title: tags.title ?? '', codec: s.codec_name, channels: s.channels ?? 2, rate: num(s.sample_rate) ?? 0, default: !!d.default });
      stream ??= tags;
    } else if (s.codec_type === 'video' && d.attached_pic) {
      info.picture = true;
    } else if (s.codec_type === 'subtitle') {
      info.subs.push({ index: s.index, lang: tags.language ?? '', title: tags.title ?? '', codec: s.codec_name, forced: !!d.forced, default: !!d.default, kind: subKind(s.codec_name) });
    }
  }
  for (const c of j.chapters ?? []) info.chapters.push({ at: ms(c.start_time) ?? 0, title: c.tags?.title ?? '' });
  if (!info.video && !info.audio.some((a) => a.rate > 0)) throw new Error('no sound and no picture in it');
  if (!info.video) {
    // sound: its tags as they are in the file. A picture inside is not a video.
    info.tags = musicTags(f.tags, stream);
    if (info.audio.length) {
      const end = await soundEnd(path, info.audio[0].index, info.duration, signal, tailMs).then((e) => Math.round(e * 1000) - info.start, () => null);
      // the container's guess of a length is poor for some mp3, so the end of the last packet is better
      if (end !== null && end > 0) info.duration = end;
    }
  } else {
    // All streams in one run. To seek by a sound stream alone ffprobe reads a whole MKV, since only the video is in its index.
    const v = info.video;
    const tail = await streamEnds(path, { ...Object.fromEntries(info.audio.map((a) => [a.index, 0])), [v.index]: 1 / v.fps }, info.duration, signal, tailMs).catch(() => null);
    const at = (i) => tail && Math.max(0, Math.round((tail.ends[i] ?? tail.from) * 1000) - info.start);
    v.duration = at(v.index) ?? info.duration;
    for (const a of info.audio) a.end = at(a.index);
  }
  return info;
}
