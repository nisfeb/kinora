// HLS with fMP4, made from a file with ffmpeg.
//
// The playlist is complete from the start, so the segment table is made
// before any segment: the file's real keyframes grouped to about 6 s for a
// copy, a 6 s grid for a transcode. One ffmpeg run writes fragments to a pipe.
// ffmpeg cuts its fragments where it likes, so the samples are taken out and
// cut again at the table's times (fmp4.js). That is why segment n is the same
// whichever run made it, and why audio is continuous inside a run and joins
// within a frame between runs.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { isUtf8 } from 'node:buffer';
import { mkdir, readFile, readdir, rename, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { exec, input } from './probe.js';
import { BoxReader, isSync, samples, segment, tracks } from './fmp4.js';

export const tune = { target: Number(process.env.KINORA_SEG_MS) || 6000, min: 1000, ahead: 10, near: 3, idleMs: 60000, transcodes: 2, remuxes: 6, inits: 4, subs: 2, subBytesPerMs: 20_000, cueLead: 30_000 };
const MAX_CUTS = 5000; // 50 KB of times, and a run of over 8 hours
const TOL = 2; // ms, for the rounding between a table time and a sample time
const VAAPI = '/dev/dri/renderD128';
// Files with a part of the colour tags missing are common, and zscale refuses them. HDR is bt2020.
const HDR = 'setparams=colorspace=bt2020nc:color_primaries=bt2020,zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p';
const MOVFLAGS = 'frag_keyframe+empty_moov+delay_moov+default_base_moof+negative_cts_offsets+frag_discont';

export class PlayError extends Error {
  constructor(code, message) {
    super(message ?? code);
    this.code = code; // busy, missing, failed or closed
  }
}

const live = { transcode: new Set(), remux: new Set() };
const procs = new Set();
process.once('exit', () => { for (const p of procs) p.kill('SIGKILL'); });

// At most tune[limit] at once, the others wait
function turns(limit) {
  const queue = [];
  let now = 0;
  return async (fn) => {
    if (now >= tune[limit]) await new Promise((r) => queue.push(r));
    else now++;
    try {
      return await fn();
    } finally {
      const next = queue.shift(); // gets this place
      if (next) next(); else now--;
    }
  };
}

// The short runs that make init segments
const initTurn = turns('inits');

export const running = () => ({ transcodes: live.transcode.size, remuxes: live.remux.size });

// ---- the table ----

export function table(info, kf, decision) {
  const D = info.video ? info.video.duration || info.duration : info.duration;
  const starts = [0];
  if (!info.video) {
    // sound: a segment needs a frame of its own, and the shortest frames are 20 ms
    for (let t = tune.target; t < D - 50; t += tune.target) starts.push(t);
  } else if (decision.video === 'copy') {
    if (!kf?.length) throw new PlayError('failed', 'no keyframes');
    let i = 0, prev = 0;
    for (;;) {
      while (i < kf.length && kf[i] < prev + tune.min) i++;
      // the last keyframe within the target, else the first one after it
      let pick = -1;
      for (let j = i; j < kf.length; j++) {
        if (kf[j] <= prev + tune.target) pick = kf[j];
        else { if (pick < 0) pick = kf[j]; break; }
      }
      if (pick < 0 || D - pick < tune.min) break;
      starts.push(pick);
      prev = pick;
    }
  } else {
    const frame = 1000 / info.video.fps;
    // a last segment shorter than a frame holds no video, so it is left to the one before
    for (let t = tune.target; t < D - frame; t += tune.target) starts.push(t);
  }
  return { starts, lens: starts.map((s, i) => (starts[i + 1] ?? D) - s), duration: D };
}

export function playlist(play) {
  const top = Math.ceil(Math.max(...play.segs) / 1000);
  const out = ['#EXTM3U', '#EXT-X-VERSION:7', `#EXT-X-TARGETDURATION:${top}`, '#EXT-X-PLAYLIST-TYPE:VOD', '#EXT-X-MEDIA-SEQUENCE:0', '#EXT-X-MAP:URI="init.mp4"'];
  play.segs.forEach((ms, n) => out.push(`#EXTINF:${(ms / 1000).toFixed(3)},`, `${n}.m4s`));
  out.push('#EXT-X-ENDLIST', '');
  return out.join('\n');
}

// ---- encoders ----

const ENCODERS = {
  libx264: ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-profile:v', 'high', '-sc_threshold', '0', '-bf', '2'],
  h264_nvenc: ['-c:v', 'h264_nvenc', '-preset', 'p4', '-rc', 'vbr', '-cq', '23', '-b:v', '0', '-profile:v', 'high', '-forced-idr', '1'],
  h264_vaapi: ['-c:v', 'h264_vaapi', '-qp', '23', '-profile:v', 'high'],
};

// The first encoder that can encode one second here.
export async function detectEncoder() {
  for (const e of ['h264_nvenc', 'h264_vaapi', 'libx264']) {
    const vaapi = e === 'h264_vaapi';
    try {
      await exec('ffmpeg', ['-nostdin', '-v', 'error', ...(vaapi ? ['-vaapi_device', VAAPI] : []), '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=1',
        '-vf', vaapi ? 'format=nv12,hwupload' : 'format=yuv420p', ...ENCODERS[e], '-f', 'null', '-'], { timeout: 20000 });
      return e;
    } catch { /* try the next */ }
  }
  return 'libx264';
}

// ---- the cache ----

// Same file, same settings, same directory: viewers share it.
export function keyOf(file, d, encoder) {
  const x = [1, file.path, file.size, file.mtime, d.video, d.audio, d.height, d.burn?.index ?? null, d.video === 'transcode' ? encoder : null, tune.target];
  return createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 32);
}

// Deletes the least recently used segments, subtitles and pictures until the cache
// fits. A hit touches its file, so the time of change is the time of use. A far-*
// folder is a stream from another ship, and remote.js looks after those itself.
export async function prune(root, max) {
  const files = [];
  let total = 0;
  for (const d of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!d.isDirectory() || d.name.startsWith('far-')) continue;
    for (const f of await readdir(join(root, d.name), { withFileTypes: true }).catch(() => [])) {
      if (!f.isFile() || !/\.(m4s|vtt|jpg|part)$/.test(f.name)) continue;
      const p = join(root, d.name, f.name);
      const s = await stat(p).catch(() => null);
      if (s) { files.push([p, s.size, s.mtimeMs]); total += s.size; }
    }
  }
  files.sort((a, b) => a[2] - b[2]);
  for (const [p, size] of files) {
    if (total <= max) break;
    await unlink(p).then(() => { total -= size; }, () => {});
  }
  return total;
}

const touch = (file) => utimes(file, new Date(), new Date()).then(() => true, () => false);

async function save(file, data) {
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.part`;
  try {
    await writeFile(tmp, data, { mode: 0o600 });
    await rename(tmp, file);
  } catch (e) {
    await unlink(tmp).catch(() => {});
    throw e;
  }
}

// An empty file is what a crash leaves behind.
const whole = (file) => stat(file).then((s) => s.size > 0, () => false);

// ffmpeg wants UTF-8. Old subtitle files are often UTF-16 or Windows text: gives those
// decoded, and null for one that is fine as it is.
const SUB_MAX = 16 << 20;
function recoded(b) {
  const wide = b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : null;
  if (wide) return new TextDecoder(wide).decode(b);
  if (isUtf8(b)) return null;
  // UTF-8 with a few bad bytes stays UTF-8. In Windows text hardly any accent happens to be valid.
  const text = new TextDecoder().decode(b);
  const bad = text.split('\ufffd').length - 1;
  return (text.match(/[^\x00-\x7f]/g)?.length ?? 0) > 2 * bad ? text : new TextDecoder('windows-1252').decode(b);
}

// ---- one ffmpeg run ----

// A run that starts after its audio has ended carries none. ffmpeg cannot
// finish an AC3 copy that never saw a packet.
const skipAudio = (P, n) => !P.sound && P.decision.audio && n > 0 && P.info.audio[P.decision.audio.n].end <= P.starts[n];

// Image subtitles are drawn for a picture of their own size, often 1080p for a 4K film, or with the
// black bars that were cut off the film. The whole of it is made to fit inside the picture. A DVD or
// TV one has no square pixels and covers the picture.
const fit = ({ width: w, height: h }) => `scale=w='if(gt(ih,576),min(${w},iw*${h}/ih),${w})':h='if(gt(ih,576),min(${h},ih*${w}/iw),${h})'`;

export function ffmpegArgs(P, n) {
  const { info, decision: d, starts } = P;
  const v = info.video, copy = d.video === 'copy';
  const a = ['-nostdin', '-v', 'error', '-copyts'];
  if (!copy && P.encoder === 'h264_vaapi') a.push('-vaapi_device', VAAPI);
  // Decoded streams are trimmed at -ss plus the file's start time, so the
  // table time goes in as it is. A video copy seeks to the keyframe before
  // that, which may be earlier than wanted, and the cutter drops the extra.
  // The half millisecond keeps a rounded table time off the previous keyframe.
  let from = starts[n] + (copy ? 0.5 : 0);
  // In these files ffmpeg goes to the first keyframe after the time it is given, and the picture
  // up to there would be lost. So it starts a little before the last keyframe that is early enough.
  if (v && !copy && (info.container === 'mpegts' || info.container === 'mpeg')) from = Math.max(0, (P.keyframes?.findLast((k) => k <= from) ?? from - 10_000) - 500);
  if (n > 0) a.push('-ss', (from / 1000).toFixed(4));
  a.push(...input(P.path));
  // A cue that began before the cut and is still shown is drawn too, so the subtitle
  // stream is read from a little earlier. The video before the cut is dropped by the cutter.
  const early = d.burn && n > 0;
  if (early) a.push('-ss', (Math.max(0, starts[n] - tune.cueLead) / 1000).toFixed(4), ...input(P.path));

  if (!v) {
    // sound only: a picture inside the file is never mapped
  } else if (copy) {
    a.push('-map', `0:${v.index}`, '-c:v', 'copy');
    if (v.codec === 'hevc') a.push('-tag:v', 'hvc1');
  } else {
    // The picture is made small before the tone map, which costs far more than a scale.
    const post = P.encoder === 'h264_vaapi' ? 'format=nv12,hwupload' : 'format=yuv420p';
    const size = d.height ? { width: Math.round((v.width * d.height) / v.height / 2) * 2, height: d.height } : v;
    const pre = [v.interlaced ? 'bwdif=mode=send_frame:deint=interlaced' : '', d.height ? `scale=-2:${d.height}` : '', v.hdr ? HDR : '',
      P.fill ? `fps=${Math.max(10, v.fps)}:start_time=${((info.start + starts[n]) / 1000).toFixed(4)}` : ''].filter(Boolean).join(',');
    if (d.burn) a.push('-filter_complex', `[0:${v.index}]${pre || 'null'}[b];[${early ? 1 : 0}:${d.burn.index}]${fit(size)}[s];[b][s]overlay=(W-w)/2:(H-h)/2:eof_action=pass[o];[o]${post}[v]`, '-map', '[v]');
    else a.push('-map', `0:${v.index}`, '-vf', [pre, post].filter(Boolean).join(','));
    // Force a keyframe at every table time. The times are on the source clock. A file of days would
    // give an argument that is too long to start, so it is the next MAX_CUTS only. ponytail: a run
    // that plays on past them has no forced keyframes. A seek starts a new run with a new list.
    const cuts = [];
    for (let m = n; m < Math.min(starts.length, n + MAX_CUTS); m++) cuts.push(((info.start + starts[m]) / 1000).toFixed(3));
    a.push(...ENCODERS[P.encoder], '-force_key_frames', cuts.join(','));
  }
  if (P.decision.audio && !skipAudio(P, n)) {
    a.push('-map', `0:${info.audio[d.audio.n].index}`, ...(d.audio.copy ? ['-c:a', 'copy', ...(info.audio[d.audio.n].codec === 'aac' ? ['-bsf:a', 'aac_adtstoasc'] : [])] : v ? ['-c:a', 'aac', '-b:a', '160k', '-ac', '2'] : ['-c:a', 'aac', '-b:a', '256k', '-ar', String(d.audio.rate), '-ac', '2']));
  }
  // without a picture there is no keyframe to end a fragment at, and all of the file would come at its end
  if (!v) a.push('-frag_duration', '1000000');
  a.push('-map_metadata', '-1', '-map_chapters', '-1', '-max_interleave_delta', '3000000', '-fflags', '+bitexact', '-movflags', MOVFLAGS, '-f', 'mp4', 'pipe:1');
  return a;
}

class Run {
  constructor(P, n, probeOnly = false) {
    this.P = P;
    this.start = n;
    this.next = n; // the next segment to come out
    this.top = n; // the furthest one asked for
    this.vcur = n;
    this.acur = n;
    this.vseen = 0; // ms of the latest video sample
    this.cut = new Map(); // segment -> {v: [], a: []}
    this.made = new Set();
    this.waiters = new Map();
    this.writes = Promise.resolve();
    this.reader = new BoxReader();
    this.probeOnly = probeOnly;
    this.ended = false;
    this.paused = false;
    const args = ffmpegArgs(P, n); // before a slot is taken, so a bad argument leaks none
    if (!probeOnly) {
      this.kind = P.decision.video === 'transcode' ? 'transcode' : 'remux'; // sound alone takes a place for copies
      this.slots = live[this.kind];
      if (this.slots.size >= (this.kind === 'remux' ? tune.remuxes : tune.transcodes)) throw new PlayError('busy');
      this.slots.add(this);
    }
    this.proc = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    procs.add(this.proc);
    let err = '';
    this.proc.stderr.on('data', (c) => { if (err.length < 2000) err += c; });
    this.proc.stdout.on('data', (c) => {
      try { for (const b of this.reader.push(c)) this.box(b); } catch (e) { this.fail(e); }
      this.gate();
    });
    this.proc.on('error', (e) => this.fail(e));
    this.proc.on('close', (code) => {
      procs.delete(this.proc);
      if (code === 0 && !this.dead) {
        try { this.flush(true); } catch (e) { this.fail(e); }
      }
      this.writes.then(() => this.finish(this.dead ?? new PlayError('failed', code === 0 ? undefined : `ffmpeg exited ${code}: ${err.trim().slice(-300)}`)));
    });
    this.want(n);
  }

  // ---- what ffmpeg says ----

  box({ type, buf }) {
    if (type === 'ftyp') this.ftyp = buf;
    else if (type === 'moov') this.moov(Buffer.concat([this.ftyp, buf]));
    else if (type === 'moof') this.moof = buf;
    else if (type === 'mdat' && this.moof && !this.probeOnly) this.fragment(Buffer.concat([this.moof, buf]));
  }

  moov(init) {
    const t = tracks(init);
    for (const [id, x] of t) {
      if (x.kind === 'vide' && !this.P.sound) this.v = { id, ...x, base: Math.round((this.P.info.start * x.scale) / 1000) };
      if (x.kind === 'soun') this.a = { id, ...x, base: Math.round((this.P.info.start * x.scale) / 1000) };
    }
    if (!(this.P.sound ? this.a : this.v) || (this.P.decision.audio && !this.a && !skipAudio(this.P, this.start))) throw new PlayError('failed', 'bad init');
    if (this.P.decision.audio && !this.a) return; // the init has to carry the audio track
    this.writes = this.writes.then(async () => { const f = join(this.P.dir, 'init.mp4'); if (!(await whole(f))) await save(f, init); }) // the first one stays
      .then(() => this.initDone?.(), (e) => this.fail(e));
    if (this.probeOnly) this.kill();
  }

  fragment(buf) {
    const { starts, lens } = this.P;
    const N = starts.length, D = this.P.duration;
    for (const s of samples(buf)) {
      if (this.v && s.track === this.v.id) {
        // the start is kept in whole ms, so the first sample may be a hair before it
        s.dts = Math.max(0, s.dts - this.v.base);
        const pts = ((s.dts + s.cts) * 1000) / this.v.scale;
        if (isSync(s)) while (this.vcur + 1 < N && pts >= starts[this.vcur + 1] - TOL) this.vcur++;
        // From before the cut, up to the keyframe of the segment. The pictures that follow that keyframe
        // and show before it stay: a run that comes from before has them in the segment too.
        if (this.vcur === this.start && !this.atKey) {
          if (isSync(s) && pts >= starts[this.start] - TOL) this.atKey = true;
          else if (pts < starts[this.start] - TOL) continue;
        }
        this.vseen = (s.dts * 1000) / this.v.scale;
        this.at(this.vcur).v.push(s);
      } else if (this.a && s.track === this.a.id) {
        s.dts -= this.a.base;
        // sound: the first packet of an encoder or an ogg file comes before 0 (its priming), and an
        // fMP4 cannot start there, so the track is moved later by that much
        if (this.P.sound) s.dts += (this.lead ??= Math.max(0, -s.dts));
        // a frame right at a cut is a hair earlier or later from one run to the next, as mkv rounds its times
        const t = s.dts * 1000 + this.a.scale;
        if (t < starts[this.start] * this.a.scale || s.dts * 1000 >= D * this.a.scale + (this.lead ?? 0) * 1000) continue;
        while (this.acur + 1 < N && t >= starts[this.acur + 1] * this.a.scale) this.acur++;
        s.dts = Math.max(0, s.dts); // as for the picture
        this.at(this.acur).a.push(s);
      }
    }
    this.flush(false);
  }

  at(k) {
    let c = this.cut.get(k);
    if (!c) this.cut.set(k, (c = { v: [], a: [] }));
    return c;
  }

  // A segment is done when both tracks have moved on. If the audio ended
  // early it never moves on, so the video running well past it is enough.
  flush(eof) {
    const { starts } = this.P;
    for (;;) {
      const k = this.next;
      if (k >= starts.length) return;
      const next = starts[k + 1];
      const ready = eof || (this.P.sound ? this.acur > k : this.vcur > k && (!this.a || this.acur > k || this.vseen >= next + 5000));
      if (!ready) return;
      const c = this.cut.get(k);
      this.cut.delete(k);
      this.next++;
      // A copy is cut at keyframes that exist, so an end before the next one means
      // that the file was cut short under us. Half a segment must not be kept.
      if (eof && this.P.decision.video === 'copy' && this.vcur === k && k + 1 < starts.length) throw new PlayError('failed', 'the file ended early');
      if (this.P.sound ? c?.a.length : c?.v.length) this.emit(k, c);
      else if (!eof && this.P.decision.video === 'transcode' && !this.P.fill) {
        this.P.fill = true; // one picture stands longer than a segment: repeat it, from the next run on
        throw new PlayError('closed', 'a gap in the video');
      } else if (!eof) throw new PlayError('failed', `no video for segment ${k}`);
      else return;
    }
  }

  emit(k, c) {
    const file = join(this.P.dir, `${k}.m4s`);
    const data = segment(k + 1, [...(this.v ? [{ track: this.v.id, samples: c.v }] : []), ...(this.a ? [{ track: this.a.id, samples: c.a }] : [])]);
    this.writes = this.writes.then(() => save(file, data)).then(() => {
      this.made.add(k);
      for (const w of this.waiters.get(k) ?? []) w.res();
      this.waiters.delete(k);
    }, (e) => this.fail(e));
  }

  // ---- what the viewer asks ----

  want(n) {
    this.top = Math.max(this.top, n);
    this.wanted = performance.now();
    this.arm();
    this.gate();
  }

  // A run that nobody asks for ends. One that still comes closer to what is waited for goes on:
  // a seek to the end of an audiobook can take longer than this.
  arm() {
    const { next } = this;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => (this.waiters.size && this.next > next ? this.arm() : this.kill()), tune.idleMs).unref();
  }

  // ffmpeg blocks on a full pipe, so not reading is how a run waits
  gate() {
    if (this.ended || !this.proc.stdout) return;
    // sound is quick to make and cannot start again in the middle, so it goes on to its end
    const over = !this.P.sound && this.next > this.top + tune.ahead;
    if (over && !this.paused) this.proc.stdout.pause();
    else if (!over && this.paused) this.proc.stdout.resume();
    this.paused = over;
  }

  wait(n, signal) {
    return new Promise((res, rej) => {
      if (this.made.has(n)) return res();
      if (this.ended) return rej(this.ended);
      if (signal?.aborted) return rej(signal.reason);
      const w = { res: () => { signal?.removeEventListener('abort', onAbort); res(); }, rej };
      const onAbort = () => {
        const left = (this.waiters.get(n) ?? []).filter((x) => x !== w);
        if (left.length) this.waiters.set(n, left);
        else this.waiters.delete(n);
        rej(signal.reason);
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.waiters.set(n, [...(this.waiters.get(n) ?? []), w]);
    });
  }

  // ---- the end ----

  fail(e) {
    if (this.dead) return;
    this.kill(e instanceof PlayError ? e : new PlayError('failed', e.message));
  }

  kill(why = new PlayError('closed')) {
    if (this.dead) return;
    this.dead = why;
    this.slots?.delete(this);
    clearTimeout(this.timer);
    this.proc.kill('SIGKILL');
  }

  finish(why) {
    this.ended = why;
    this.slots?.delete(this);
    clearTimeout(this.timer);
    this.P.runs.delete(this);
    for (const list of this.waiters.values()) for (const w of list) w.rej(why);
    this.waiters.clear();
    this.initDone?.(why);
  }
}

// ---- a playback ----

const LADDER = [2160, 1440, 1080, 720, 480, 360];

export function openPlay({ path, info, keyframes, decision, dir, encoder = 'libx264' }) {
  const v = info.video;
  const { starts, lens, duration } = table(info, keyframes, decision);
  const P = { path, info, keyframes, decision, dir, encoder, starts, duration, runs: new Set(), sound: !v };
  const out = !v ? null : decision.video === 'transcode' ? { height: decision.height ?? v.height, codec: (decision.height ?? v.height) > 1088 ? 'avc1.640033' : 'avc1.640028' } : { height: v.height, codec: v.codecs };
  const play = {
    mode: decision.mode,
    duration,
    segs: lens,
    video: v ? { codec: out.codec, width: decision.video === 'transcode' && decision.height ? Math.round((v.width * decision.height) / v.height / 2) * 2 : v.width, height: out.height } : null,
    audio: info.audio.map((a, n) => ({ n, lang: a.lang, title: a.title, codec: a.codec, channels: a.channels })),
    subs: info.subs.map((s, n) => ({ n, lang: s.lang, title: s.title, forced: s.forced, kind: s.kind })),
    versions: [],
    chapters: info.chapters,
    heights: v ? [v.height, ...LADDER.filter((h) => h < v.height)] : [],
  };
  let closed = false, initP = null;
  const ready = () => mkdir(dir, { recursive: true, mode: 0o700 });
  const gone = () => new PlayError('closed');

  function pick(n) {
    // the short run that makes init.mp4 is neither used nor stopped for a segment
    const runs = [...P.runs].filter((r) => !r.probeOnly);
    // Sound is made by one run that starts at 0, and a seek waits for it. Two runs do not join
    // (an AAC encoder that starts in the middle leaves a dip or a gap at the join), and a run
    // that only copies or decodes sound is far faster than the playback.
    if (P.sound) {
      for (const r of runs) if (!r.dead && (n >= r.next || !r.made.has(n))) return r;
    } else for (const r of runs) if (!r.dead && n >= r.next && n <= r.next + tune.near) return r;
    // The viewer moved, so its old run goes. Each other viewer keeps one: the runs used last.
    const idle = runs.filter((r) => !r.dead && !r.waiters.size).sort((a, b) => b.wanted - a.wanted);
    const busy = runs.filter((r) => !r.dead && r.waiters.size).length;
    for (const r of idle.slice(Math.max(0, self.viewers - 1 - busy))) r.kill(new PlayError('closed', 'moved'));
    const r = new Run(P, P.sound ? 0 : n);
    P.runs.add(r);
    return r;
  }

  const sub = new Map(), subTurn = turns('subs');
  const ac = new AbortController();
  const self = {
    play,
    viewers: 1,

    async init() {
      if (closed) throw gone();
      const file = join(dir, 'init.mp4');
      if (await whole(file)) return file;
      await ready();
      // a short run of its own: the viewer asks for this before any segment
      initP ??= initTurn(() => new Promise((res, rej) => {
        if (closed) throw gone();
        const r = new Run(P, 0, true);
        P.runs.add(r);
        r.initDone = (e) => (e ? rej(e) : res());
      })).finally(() => { initP = null; });
      await initP;
      return file;
    },

    async seg(n, signal) {
      if (closed) throw gone();
      if (!Number.isInteger(n) || n < 0 || n >= starts.length) throw new PlayError('missing');
      const file = join(dir, `${n}.m4s`);
      // a hit still tells the run where the viewer is, or it would idle out
      for (const r of P.runs) if (!r.probeOnly && !r.dead && n >= r.start && n <= r.next + tune.near) r.want(n);
      if (await touch(file)) return file;
      await ready();
      for (let tries = 0; ; tries++) {
        if (closed) throw gone();
        const r = pick(n);
        r.want(n);
        try {
          await r.wait(n, signal);
          return file;
        } catch (e) {
          // a run that was moved on while we waited is not a failure
          if (e.code === 'closed' && !closed && !signal?.aborted && tries < 3) continue;
          throw e;
        }
      }
    },

    // WebVTT of a text track, on the film's timeline
    async sub(n, signal) {
      const s = Number.isInteger(n) ? info.subs[n] : null;
      if (closed) throw gone();
      if (!s || s.kind !== 'text') throw new PlayError('missing');
      // files beside the film come and go, so the name says which track it is and not its place in the list
      const st = s.path ? await stat(s.path).catch(() => { throw new PlayError('missing'); }) : null;
      const file = join(dir, `sub-${st ? createHash('sha256').update(JSON.stringify([s.path, st.size, st.mtimeMs])).digest('hex').slice(0, 16) : s.index}.vtt`);
      if (await touch(file)) return file;
      await ready();
      if (!sub.has(file)) {
        const run = (from, map = []) => exec('ffmpeg', ['-nostdin', '-v', 'error', ...input(from), ...map, '-f', 'webvtt', 'pipe:1'],
          { timeout: 60000 + Math.round((s.path ? 0 : info.size) / tune.subBytesPerMs), signal: ac.signal });
        const beside = async () => {
          const text = st.size <= SUB_MAX ? recoded(await readFile(s.path)) : null;
          if (text === null) return run(s.path);
          const tmp = `${file}.part`;
          await writeFile(tmp, text, { mode: 0o600 });
          return run(tmp).finally(() => unlink(tmp).catch(() => {}));
        };
        // ffmpeg reads the whole film for this. A failure is kept, so that it is not read again and again.
        // The turns are per film: a friend who asks for all tracks at once does not hold up the subtitles of another film.
        const p = subTurn(() => {
          ac.signal.throwIfAborted();
          return s.path ? beside() : run(path, ['-map', `0:${s.index}`]);
        }).then((vtt) => save(file, vtt));
        sub.set(file, p);
        p.then(() => sub.delete(file), () => {});
      }
      // a viewer who leaves does not stop it: the others, or the next one, want it too
      let off;
      const left = new Promise((_, rej) => { off = () => rej(signal.reason); signal?.aborted ? off() : signal?.addEventListener('abort', off, { once: true }); });
      try { await Promise.race([sub.get(file), left]); } finally { signal?.removeEventListener('abort', off); }
      return file;
    },

    close() {
      closed = true;
      ac.abort(gone());
      for (const r of [...P.runs]) r.kill();
    },
  };
  return self;
}
