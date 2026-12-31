import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, rmSync, writeFileSync, existsSync, statSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { probe } from './probe.js';
import { keyframes } from './keyframes.js';
import { decide } from './decide.js';
import { openPlay, ffmpegArgs, table, playlist, keyOf, prune, running, tune, PlayError, detectEncoder } from './play.js';
import { samples, tracks } from './fmp4.js';
import { clip, fixture, haveFixtures, tmp } from './kit.js';

const root = tmp();
const players = [];
const CAPS = { h264: 5.1, hevc: false, ac3: false };

async function open(path, { tc = false, caps = CAPS, sub = null, dir = tmp('kplay-') } = {}) {
  const info = await probe(path);
  const kf = await keyframes(path, info);
  const d = decide(info, caps, { remote: true, sub });
  if (tc && !d.burn) { d.video = 'transcode'; d.mode = 'transcode'; if (d.audio) d.audio.copy = false; }
  const p = openPlay({ path, info, keyframes: kf, decision: d, dir });
  players.push(p);
  return { p, info, d, dir };
}

// every sample of a segment file, per kind, in ms on the film clock
function read(file, init) {
  const t = tracks(init);
  const buf = readFileSync(file);
  const moofEnd = buf.readUInt32BE(0);
  const out = { video: [], audio: [] };
  for (const s of samples(buf)) out[t.get(s.track).kind === 'vide' ? 'video' : 'audio'].push({ ...s, scale: t.get(s.track).scale });
  assert.ok(moofEnd < buf.length);
  return out;
}
const ms = (s, x) => (x * 1000) / s.scale;

// the whole thing must decode, with no complaint, and have every frame
function decodes(init, files) {
  const f = join(root, `cat-${Math.random().toString(36).slice(2)}.mp4`);
  writeFileSync(f, Buffer.concat([readFileSync(init), ...files.map((x) => readFileSync(x))]));
  const r = spawnSync('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=codec_type,nb_read_frames', '-of', 'csv=p=0', f], { encoding: 'utf8' });
  assert.equal(r.stderr, '');
  return Object.fromEntries(r.stdout.trim().split('\n').map((l) => l.split(',')).map(([k, n]) => [k, Number(n)]));
}

async function checkRun(path, opts, ns) {
  const { p, info, dir } = await open(path, opts);
  const init = await p.init();
  const files = [];
  for (const n of ns) files.push(await p.seg(n));
  const initBuf = readFileSync(init);
  const segs = files.map((f) => read(f, initBuf));
  segs.forEach((s, i) => {
    const n = ns[i], start = p.play.segs.slice(0, n).reduce((a, b) => a + b, 0);
    const v0 = s.video[0];
    const tol = opts.tc ? 1000 / info.video.fps + 2 : 2;
    assert.ok(Math.abs(ms(v0, v0.dts + v0.cts) - start) <= tol, `seg ${n} starts ${ms(v0, v0.dts + v0.cts)} want ${start}`);
    const a0 = s.audio[0];
    // the audio is cut 1 ms before the picture, away from frames that start right on it
    if (a0) assert.ok(ms(a0, a0.dts) >= start - 1.01 && ms(a0, a0.dts) < start - 1 + frameMs(a0) + 0.01, `seg ${n} audio starts ${ms(a0, a0.dts)} want ${start}`);
  });
  return { p, info, dir, init, files, segs, ns };
}

const frameMs = (a) => (a.dur * 1000) / a.scale;

function audioGap(prev, next) {
  const a = prev.audio.at(-1), b = next.audio[0];
  return ms(b, b.dts) - ms(a, a.dts + a.dur);
}

afterEach(() => { for (const p of players.splice(0)) p.close(); });
after(() => { for (const p of players.splice(0)) p.close(); });

test('table: copy follows keyframes, 6 s groups, never under 1 s', () => {
  const info = { video: { duration: 20000, fps: 24 } };
  const kf = [0, 2000, 4000, 5900, 6100, 9000, 12500, 12600, 18000, 19500];
  const t = table(info, kf, { video: 'copy' });
  assert.deepEqual(t.starts, [0, 5900, 9000, 12600, 18000]);
  assert.equal(t.lens.reduce((a, b) => a + b), 20000);
  assert.ok(t.lens.every((l) => l >= 1000));
  // a keyframe closer than 1 s to the end is not a cut
  assert.equal(table({ video: { duration: 12000 } }, [0, 6000, 11500], { video: 'copy' }).starts.length, 2);
  // a gap longer than the target takes the next keyframe
  assert.deepEqual(table({ video: { duration: 30000 } }, [0, 15000], { video: 'copy' }).starts, [0, 15000]);
});

test('table: transcode is a 6 s grid with a short last one', () => {
  const t = table({ video: { duration: 20000, fps: 24 } }, [], { video: 'transcode' });
  assert.deepEqual(t.starts, [0, 6000, 12000, 18000]);
  assert.deepEqual(t.lens, [6000, 6000, 6000, 2000]);
  assert.equal(table({ video: { duration: 12000, fps: 24 } }, [], { video: 'transcode' }).starts.length, 2);
});

test('table: transcode never ends with a segment shorter than a frame', () => {
  const t = table({ video: { duration: 12030, fps: 24 } }, [], { video: 'transcode' });
  assert.deepEqual(t.starts, [0, 6000]);
  assert.deepEqual(t.lens, [6000, 6030]);
});

test('playlist is a complete VOD list', () => {
  const m = playlist({ segs: [6000, 6000, 2500] });
  assert.match(m, /#EXT-X-PLAYLIST-TYPE:VOD/);
  assert.match(m, /#EXT-X-MAP:URI="init.mp4"/);
  assert.match(m, /TARGETDURATION:6\n/);
  assert.match(m, /#EXTINF:2.500,\n2.m4s\n#EXT-X-ENDLIST/);
  assert.equal(m.match(/\.m4s/g).length, 3);
});

test('keyOf: same file and settings share, others do not', () => {
  const f = { path: '/a', size: 1, mtime: 2 }, d = { video: 'copy', audio: { n: 0, copy: true }, height: null, burn: null };
  assert.equal(keyOf(f, d, 'x'), keyOf({ ...f }, { ...d }, 'y'));
  assert.notEqual(keyOf(f, d, 'x'), keyOf({ ...f, size: 2 }, d, 'x'));
  assert.notEqual(keyOf(f, d, 'x'), keyOf(f, { ...d, audio: { n: 1, copy: true } }, 'x'));
  assert.notEqual(keyOf(f, { ...d, video: 'transcode' }, 'x'), keyOf(f, { ...d, video: 'transcode' }, 'y'));
  // a friend with a height limit may not join the full stream, nor see the burned subtitle of another
  assert.notEqual(keyOf(f, d, 'x'), keyOf(f, { ...d, height: 480 }, 'x'));
  assert.notEqual(keyOf(f, d, 'x'), keyOf(f, { ...d, burn: { index: 1 } }, 'x'));
  assert.notEqual(keyOf(f, d, 'x'), keyOf({ ...f, mtime: 3 }, d, 'x'));
});

test('copy of a B-frame mp4: segments follow the table, audio is continuous', async () => {
  const dir = tmp();
  const r = await checkRun(clip(dir, 'a.mp4', { v: 20, a: 20 }), {}, [0, 1, 2, 3]);
  assert.equal(r.p.play.segs.length, 4);
  for (let i = 1; i < r.segs.length; i++) { const g = audioGap(r.segs[i - 1], r.segs[i]); assert.ok(Math.abs(g) < 0.01, `audio gap of ${g} before ${i}`); }
  const n = decodes(r.init, r.files);
  assert.equal(n.video, 480);
  assert.ok(Math.abs(n.audio - 938) <= 2, `audio frames ${n.audio}`);
});

test('segments from two runs in one cache decode as one film', async () => {
  const dir = tmp(), shared = tmp('kmix-');
  const path = clip(dir, 'm.mkv', { v: 20, a: 20, g: 36, ac: 'ac3', off: 1.4 });
  const a = await open(path, { dir: shared }), b = await open(path, { dir: shared });
  const init = await a.p.init();
  const files = [await a.p.seg(0), await a.p.seg(1), await b.p.seg(3), await b.p.seg(2)];
  const rest = a.p.play.segs.length;
  for (let n = 4; n < rest; n++) files.push(await b.p.seg(n));
  const n = decodes(init, [files[0], files[1], files[3], files[2], ...files.slice(4)]);
  assert.equal(n.video, 480);
  assert.ok(Math.abs(n.audio - 938) <= 2, `audio frames ${n.audio}`);
});

test('the init segment is the same whichever run writes it', async () => {
  const dir = tmp();
  const cases = [
    [clip(dir, 'n1.mkv', { v: 40, a: 40, ac: 'ac3', off: 1.4, g: 100 }), {}, 3],
    [clip(dir, 'n2.mp4', { v: 40, a: 40, g: 100 }), {}, 3],
    [clip(dir, 'n3.mp4', { v: 20, a: 20, g: 30 }), { tc: true }, 2],
  ];
  for (const [path, o, late] of cases) {
    const first = await open(path, o), seek = await open(path, o), alone = await open(path, o);
    await first.p.seg(0);
    await seek.p.seg(late);
    await alone.p.init();
    const [x, y, z] = [first, seek, alone].map((t) => readFileSync(join(t.dir, 'init.mp4')));
    assert.ok(x.equals(y) && x.equals(z), path);
  }
});

test('a playlist ffmpeg reads from a mixed cache gives every frame', async () => {
  const dir = tmp();
  const { p, dir: out } = await open(clip(dir, 'o.mkv', { v: 14, a: 14, g: 24 }));
  await p.init();
  for (const n of [2, 0, 1]) await p.seg(n);
  for (let n = 3; n < p.play.segs.length; n++) await p.seg(n);
  writeFileSync(join(out, 'index.m3u8'), playlist(p.play));
  const r = spawnSync('ffprobe', ['-v', 'error', '-protocol_whitelist', 'file', '-count_frames', '-select_streams', 'v', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', join(out, 'index.m3u8')], { encoding: 'utf8' });
  assert.equal(r.stderr, '');
  assert.equal(Number(r.stdout.trim().split('\n')[0]), 336, r.stdout);
});

test('init is identical for every run, and a seek makes a joined timeline', async () => {
  const dir = tmp();
  const path = clip(dir, 'b.mkv', { v: 40, a: 40, ac: 'ac3', off: 1.4, g: 100 });
  const a = await checkRun(path, {}, [0, 1, 2]);
  const b = await checkRun(path, {}, [5, 6]);
  assert.ok(readFileSync(a.init).equals(readFileSync(b.init)));
  const c = await checkRun(path, {}, [2, 3]);
  const gap = audioGap(a.segs[1], a.segs[2]);
  assert.ok(Math.abs(gap) < 0.01, `audio gap of ${gap} ms, last ${JSON.stringify(a.segs[1].audio.at(-1))}, next ${JSON.stringify(a.segs[2].audio[0])}`);
  // across two runs the audio joins within one frame
  const one = a.segs[2].audio.at(-1), two = c.segs[1].audio[0];
  assert.ok(Math.abs(ms(two, two.dts) - ms(one, one.dts + one.dur)) <= frameMs(one) + 1);
  const pts = (x) => x.video.map((s) => s.dts + s.cts).sort((p, q) => p - q);
  assert.deepEqual(pts(a.segs[2]), pts(c.segs[0]));
});

test('transcode: exact grid, continuous audio, a short last segment', async () => {
  const dir = tmp();
  const r = await checkRun(clip(dir, 'c.mp4', { v: 14, a: 14, g: 30 }), { tc: true }, [0, 1, 2]);
  assert.deepEqual(r.p.play.segs, [6000, 6000, 2000]);
  for (let i = 1; i < r.segs.length; i++) { const g = audioGap(r.segs[i - 1], r.segs[i]); assert.ok(Math.abs(g) < 0.01, `audio gap of ${g} ms before ${i}`); }
  const last = r.segs[2];
  const end = ms(last.video.at(-1), last.video.at(-1).dts + last.video.at(-1).dur);
  assert.ok(Math.abs(end - 14000) < 100, `ends at ${end}`);
  const x = await checkRun(join(dir, 'c.mp4'), { tc: true }, [2, 1]);
  assert.ok(Math.abs(audioGap(r.segs[0], x.segs[1])) <= 22);
});

test('audio shorter or longer than the video', async () => {
  const dir = tmp();
  const short = await checkRun(clip(dir, 'd.mkv', { v: 14, a: 8, ac: 'libopus' }), {}, [0, 1, 2]);
  assert.equal(short.p.play.segs.length, 3);
  const long = await checkRun(clip(dir, 'e.mkv', { v: 8, a: 14 }), {}, [0, 1]);
  const lastAudio = long.segs[1].audio.at(-1);
  assert.ok(ms(lastAudio, lastAudio.dts) < 8100, 'audio past the video is dropped');
});

test('weird file names are never interpreted by ffmpeg', async () => {
  const dir = tmp();
  const good = clip(dir, 'g.mkv', { v: 8, a: 8 });
  for (const name of ['-weird.mkv', 'a%d b.mkv', 'concat:x.mkv', 'x,y;z.mkv']) {
    const f = join(dir, name);
    writeFileSync(f, readFileSync(good));
    const { p } = await open(f);
    assert.ok((await p.seg(0)).endsWith('0.m4s'), name);
  }
});

test('segment numbers are checked', async () => {
  const dir = tmp();
  const { p } = await open(clip(dir, 'h.mkv', { v: 8, a: 8 }));
  for (const n of [-1, 99, 1.5, NaN, '0', '../0', null]) await assert.rejects(p.seg(n), (e) => e.code === 'missing');
});

test('back-pressure, idle kill and no ffmpeg left behind', async () => {
  const dir = tmp();
  const was = { ...tune };
  Object.assign(tune, { ahead: 1, idleMs: 1500, target: 1500, min: 500 });
  try {
    const { p, dir: out } = await open(clip(dir, 'i.mkv', { size: '1280x720', v: 10, a: 10, g: 12, extra: ['-crf', '4'] }));
    assert.ok(p.play.segs.length >= 6);
    await p.seg(0);
    await new Promise((r) => setTimeout(r, 400));
    const made = readdir(out).filter((f) => f.endsWith('.m4s')).length;
    assert.ok(made < p.play.segs.length, `run went on to ${made}`);
    assert.equal(running().remuxes, 1);
    await new Promise((r) => setTimeout(r, 1700));
    assert.equal(running().remuxes, 0);
    assert.equal(psCount(dir), 0);
  } finally { Object.assign(tune, was); }
});

function readdir(d) { return readdirSync(d); }
// By folder, because other test files run ffmpeg at the same time.
function psCount(dir) {
  try { return execFileSync('pgrep', ['-f', `ffmpeg .*copyts .*${dir}`]).toString().trim().split('\n').filter(Boolean).length; } catch { return 0; }
}

test('busy beyond the limits, and a close leaves nothing running', async () => {
  const dir = tmp();
  const path = clip(dir, 'j.mkv', { v: 30, a: 30 });
  const was = { ...tune };
  tune.transcodes = 1;
  try {
    const a = await open(path, { tc: true }), b = await open(path, { tc: true });
    const first = a.p.seg(3);
    while (running().transcodes < 1) await new Promise((r) => setTimeout(r, 5));
    await assert.rejects(b.p.seg(3), (e) => e.code === 'busy');
    await first;
    a.p.close();
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(running().transcodes, 0);
    await b.p.seg(0);
  } finally { Object.assign(tune, was); }
});

test('two viewers of one dir share the cache, abort leaves the run alone', async () => {
  const dir = tmp();
  const path = clip(dir, 'k.mkv', { v: 14, a: 14 });
  const shared = tmp('kshare-');
  const a = await open(path, { dir: shared }), b = await open(path, { dir: shared });
  const f1 = await a.p.seg(1);
  const t = statSync(f1).mtimeMs;
  assert.equal(await b.p.seg(1), f1);
  assert.equal(statSync(f1).mtimeMs >= t, true);
  const ac = new AbortController();
  const w = a.p.seg(2, ac.signal);
  ac.abort(new Error('gone'));
  await assert.rejects(w);
});

test('cache keeps the newest files', async () => {
  const dir = tmp('kprune-');
  const d = join(dir, 'x');
  const { mkdirSync } = await import('node:fs');
  mkdirSync(d);
  for (let i = 0; i < 4; i++) { writeFileSync(join(d, `${i}.m4s`), Buffer.alloc(1000)); utimesSync(join(d, `${i}.m4s`), 1000 + i, 1000 + i); }
  writeFileSync(join(d, 'init.mp4'), Buffer.alloc(500));
  assert.equal(await prune(dir, 2500), 2000);
  assert.deepEqual(readdirSync(d).sort(), ['2.m4s', '3.m4s', 'init.mp4']);
});

test('an empty init that a crash left behind is made again', async () => {
  const { p } = await open(clip(root, 'crash.mkv', { v: 6, a: 6 }));
  const f = await p.init();
  const good = readFileSync(f);
  writeFileSync(f, '');
  assert.equal(await p.init(), f);
  assert.deepEqual(readFileSync(f), good);
});

test('the cache clears what a failed write left, and leaves streams from other ships alone', async () => {
  const dir = tmp('kprune-');
  const { mkdirSync } = await import('node:fs');
  for (const d of ['x', 'far-abc']) mkdirSync(join(dir, d));
  for (const f of ['x/3.m4s.1.ab.part', 'far-abc/0.vtt']) { writeFileSync(join(dir, f), Buffer.alloc(1000)); utimesSync(join(dir, f), 1000, 1000); }
  assert.equal(await prune(dir, 500), 0);
  assert.deepEqual(readdirSync(join(dir, 'x')), []);
  assert.deepEqual(readdirSync(join(dir, 'far-abc')), ['0.vtt']);
});

test('detectEncoder returns one that works', async () => {
  assert.match(await detectEncoder(), /^(h264_nvenc|h264_vaapi|libx264)$/);
});

test('text subtitles come out as WebVTT, image ones are refused', { skip: !haveFixtures }, async () => {
  const { p } = await open(fixture('Movies/Night Ferry (1998)/Night Ferry (1998).mkv'));
  const n = p.play.subs.findIndex((s) => s.kind === 'text');
  assert.ok(n >= 0);
  const vtt = readFileSync(await p.sub(n)).toString();
  assert.match(vtt, /^WEBVTT/);
  assert.match(vtt, /-->/);
  await assert.rejects(p.sub(99), (e) => e.code === 'missing');
});

test('fixtures: irregular keyframes, hevc, ac3 and opus all produce a table that plays', { skip: !haveFixtures }, async () => {
  for (const f of ['Movies/Night Ferry (1998)/Night Ferry (1998).mkv', 'Movies/Iron Valley (2010)/Iron Valley (2010).mkv', 'Movies/Paper Moons (2019)/Paper Moons (2019).mkv']) {
    const r = await checkRun(fixture(f), {}, [0, 1]);
    const gap = audioGap(r.segs[0], r.segs[1]);
    assert.ok(Math.abs(gap) < 0.01, `audio gap of ${gap} ms in ${f}`);
  }
});

test('seeking past the end of the audio, copy and transcode', async () => {
  const dir = tmp();
  for (const [name, o, caps] of [['q1.mkv', { v: 14, a: 3, ac: 'libopus' }, CAPS], ['q2.mkv', { v: 14, a: 3, ac: 'ac3' }, { ...CAPS, ac3: true }]]) {
    const path = clip(dir, name, o);
    const { p } = await open(path, { caps });
    const last = p.play.segs.length - 1;
    const f = await p.seg(last);
    const init = await p.init();
    assert.ok(read(f, readFileSync(init)).video.length > 0, name);
    const t = await open(path, { caps, tc: true });
    assert.ok(read(await t.p.seg(t.p.play.segs.length - 1), readFileSync(await t.p.init())).video.length > 0, name);
  }
});

test('HDR is tone-mapped to bt709 yuv420p', async () => {
  const dir = tmp();
  const path = clip(dir, 'hdr.mkv', { v: 4, a: 4, extra: ['-c:v', 'libx265', '-pix_fmt', 'yuv420p10le', '-x265-params', 'log-level=error:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc'] });
  const { p, info } = await open(path, { tc: true });
  assert.equal(info.video.hdr, true);
  const init = await p.init();
  const seg = await p.seg(0);
  const f = join(dir, 'hdr-out.mp4');
  writeFileSync(f, Buffer.concat([readFileSync(init), readFileSync(seg)]));
  const out = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=pix_fmt,codec_name,color_transfer', '-of', 'csv=p=0', f]).toString().trim();
  assert.match(out, /^h264,yuv420p,(bt709)?$/);
});

test('HDR with only the transfer in its tags still transcodes', async () => {
  const path = clip(tmp(), 'hdr2.mkv', { v: 4, a: 4, extra: ['-c:v', 'libx265', '-pix_fmt', 'yuv420p10le', '-x265-params', 'log-level=error:transfer=smpte2084'] });
  const { p, info } = await open(path, { tc: true });
  assert.equal(info.video.hdr, true);
  const init = readFileSync(await p.init());
  assert.equal(read(await p.seg(0), init).video.length, 96);
});

test('image subtitles are burned in', { skip: !haveFixtures }, async () => {
  const path = fixture('Movies/Glass Garden (2015)/Glass Garden (2015).mkv');
  const info = await probe(path);
  const sub = info.subs.findIndex((s) => s.kind === 'image');
  assert.ok(sub >= 0);
  const { p, d } = await open(path, { sub });
  assert.equal(d.mode, 'transcode');
  assert.ok(d.burn);
  const init = readFileSync(await p.init());
  for (const n of [0, 3]) {
    const f = await p.seg(n);
    assert.ok(read(f, init).video.length > 0);
  }
});

test('a non-zero start time: mp4 and mkv, copy and transcode, any order', async () => {
  const dir = tmp();
  for (const name of ['s1.mp4', 's2.mkv']) {
    const path = clip(dir, name, { v: 20, a: 20, g: 36, off: 0.7 });
    for (const tc of [false, true]) {
      const r = await checkRun(path, { tc }, [3, 1, 2]);
      assert.ok(r.info.start > 0, name);
    }
  }
});

test('a start time between two milliseconds plays', async () => {
  const dir = tmp();
  for (const off of ['10.0332', '10.0337']) { // one is rounded up, the other down
    const path = join(dir, off + '.ts');
    ff(['-f', 'lavfi', '-i', 'testsrc=s=320x180:r=24:d=12', '-f', 'lavfi', '-i', 'sine=d=12', '-c:v', 'libx264', '-preset', 'ultrafast', '-bf', '2', '-g', '48', '-c:a', 'aac', '-muxdelay', '0', '-output_ts_offset', off, '-f', 'mpegts', path]);
    for (const tc of [false, true]) {
      const { p } = await open(path, { tc });
      const init = readFileSync(await p.init());
      let v = 0;
      for (let n = 0; n < p.play.segs.length; n++) v += read(await p.seg(n), init).video.length;
      assert.equal(v, 288, off + (tc ? ' transcode' : ' copy'));
    }
  }
});

test('reading segments that are already made keeps the run alive', async () => {
  const dir = tmp();
  const was = { ...tune };
  Object.assign(tune, { ahead: 4, idleMs: 900, target: 1500, min: 500 });
  try {
    const { p } = await open(clip(dir, 'u.mkv', { size: '1280x720', v: 12, a: 12, g: 12, extra: ['-crf', '4'] }));
    const pids = new Set();
    for (let n = 0; n < p.play.segs.length; n++) {
      await p.seg(n);
      try { for (const x of execFileSync('pgrep', ['-f', `ffmpeg .*${dir}/u.mkv`]).toString().split('\n')) if (x) pids.add(x); } catch { /* already finished */ }
      await new Promise((r) => setTimeout(r, 350));
    }
    assert.ok(p.play.segs.length * 350 > 2 * tune.idleMs);
    assert.ok(pids.size <= 1, `${pids.size} ffmpeg runs`);
  } finally { Object.assign(tune, was); }
});

test('an unknown encoder fails the run and leaks no slot', async () => {
  const dir = tmp();
  const path = clip(dir, 'v.mkv', { v: 8, a: 8 });
  const info = await probe(path);
  const d = { ...decide(info, CAPS, { remote: true }), video: 'transcode', mode: 'transcode' };
  for (let i = 0; i < 3; i++) {
    const p = openPlay({ path, info, keyframes: [0], decision: d, dir: tmp('kenc-'), encoder: 'nope' });
    players.push(p);
    await assert.rejects(p.seg(0));
  }
  assert.equal(running().transcodes, 0);
});

test('init and segments asked for at once on a cold cache all arrive', async () => {
  const dir = tmp();
  const path = clip(dir, 'cold.mkv', { v: 40, a: 40 });
  for (const n of [0, 5]) {
    const { p } = await open(path);
    const got = await Promise.all([p.init(), p.seg(n), p.seg(n + 1)]);
    assert.ok(got.every((f) => existsSync(f)));
  }
});

const ff = (args) => execFileSync('flock', [process.env.KINORA_LOCK ?? '/tmp/kinora-heavy-2', 'ffmpeg', '-v', 'error', '-y', ...args]);

test('interlaced video is deinterlaced when it is transcoded', async () => {
  const path = join(tmp(), 'tv.mkv');
  // a bar that moves fast: woven fields leave comb lines, which idet counts
  ff(['-f', 'lavfi', '-i', 'testsrc2=size=720x576:rate=50:duration=7', '-vf', 'interlace=lowpass=0', '-c:v', 'mpeg2video', '-flags', '+ilme+ildct', '-b:v', '8M', path]);
  const { p, info } = await open(path);
  assert.equal(info.video.interlaced, true);
  const f = join(root, 'idet.mp4');
  writeFileSync(f, Buffer.concat([readFileSync(await p.init()), readFileSync(await p.seg(0))]));
  const out = spawnSync('ffmpeg', ['-i', f, '-vf', 'idet', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  const [, tff, bff, prog] = [...out.matchAll(/Multi frame detection: TFF:\s*(\d+) BFF:\s*(\d+) Progressive:\s*(\d+)/g)].at(-1).map(Number);
  assert.ok(prog > 10 * (tff + bff), `${tff} ${bff} ${prog}`);
});

test('a picture that stands longer than a segment is repeated', async () => {
  const path = join(tmp(), 'still.mkv');
  // 24 fps, with no frame between 4 s and 21 s
  ff(['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=30', '-f', 'lavfi', '-i', 'sine=duration=30', '-vf', "select='lt(t,4)+gt(t,21)'", '-fps_mode', 'vfr', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', path]);
  for (const ns of [[0, 1, 2, 3, 4], [2, 3]]) {
    const { p } = await open(path, { tc: true });
    const init = await p.init(), files = [];
    for (const n of ns) files.push(await p.seg(n));
    for (const s of files) assert.ok(read(s, readFileSync(init)).video.length > 10);
  }
});

test('two viewers far apart in one film do not stop each other', async () => {
  const path = clip(tmp(), 'two.mkv', { v: 120, a: 120 });
  const was = { ...tune };
  tune.ahead = 1;
  try {
    const { p } = await open(path);
    p.viewers = 2;
    await p.seg(0);
    await p.seg(12);
    const at = running().remuxes;
    assert.equal(at, 2);
    await p.seg(6); // one of them seeks: the run that was used last stays
    assert.equal(running().remuxes, 2);
    p.viewers = 1;
    await p.seg(19);
    assert.equal(running().remuxes, 1);
  } finally { Object.assign(tune, was); }
});

test('a subtitle file beside the film: old Windows text is read, and a change or a new neighbour is seen', async () => {
  const dir = tmp(), cache = tmp();
  const path = clip(dir, 'q.mkv', { v: 4, a: 4 });
  const { info, d } = await open(path);
  const srt = (name, text) => { writeFileSync(join(dir, name), Buffer.from(`1\n00:00:01,000 --> 00:00:02,000\n${text}\n`, 'latin1')); return { path: join(dir, name), kind: 'text' }; };
  const read = async (subs, n) => {
    const p = openPlay({ path, info: { ...info, subs }, keyframes: [0], decision: d, dir: cache });
    players.push(p);
    return readFileSync(await p.sub(n)).toString();
  };
  const en = srt('q.en.srt', 'Caf\xe9 na\xefve');
  assert.match(await read([en], 0), /Café naïve/);
  const de = srt('q.de.srt', 'Guten Tag');
  assert.match(await read([de, en], 0), /Guten Tag/);
  assert.match(await read([de, en], 1), /Café naïve/);
  srt('q.en.srt', 'Corrected line');
  assert.match(await read([de, en], 1), /Corrected line/);
  writeFileSync(join(dir, 'q.en.srt'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nŽluť\n', 'utf16le')]));
  assert.match(await read([de, en], 1), /Žluť/);
  // One stray Windows byte in a UTF-8 file does not spoil the rest of it.
  writeFileSync(join(dir, 'q.en.srt'), Buffer.concat([Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nZażółć gęślą jaźń, don'), Buffer.from([0x92]), Buffer.from('t\n')]));
  assert.match(await read([de, en], 1), /Zażółć gęślą jaźń/);
  rmSync(join(dir, 'q.en.srt'));
  await assert.rejects(read([de, en], 1), { code: 'missing' });
});

test('a file that is cut short while it is read leaves no short segment behind', async () => {
  const dir = tmp();
  const path = clip(dir, 'q.mkv', { v: 30, a: 30 });
  const { info, d } = await open(path);
  const full = readFileSync(path), kf = await keyframes(path, info);
  const { p } = await open(path);
  const whole = p.play.segs.length;
  assert.ok(whole >= 4);
  writeFileSync(path, full.subarray(0, full.length >> 1));
  const cache = tmp();
  const q = openPlay({ path, info, keyframes: kf, decision: d, dir: cache });
  players.push(q);
  const got = [];
  for (let n = 0; n < whole; n++) await q.seg(n).then(() => got.push(n), (e) => assert.equal(e.code, 'failed'));
  assert.ok(got.length && got.length < whole);
  writeFileSync(path, full);
  for (const n of got) assert.ok(statSync(join(cache, `${n}.m4s`)).size > 0.6 * statSync(await p.seg(n)).size, `segment ${n} is whole`);
});

test('init runs wait for each other, and a subtitle that fails is tried once', async () => {
  const dir = tmp();
  const path = clip(dir, 'q.mkv', { v: 4, a: 4 });
  const was = { ...tune };
  tune.inits = 1;
  try {
    const all = await Promise.all([1, 2, 3].map(() => open(path)));
    await Promise.all(all.map((x) => x.p.init()));
    const { info, d } = all[0];
    writeFileSync(join(dir, 'none.srt'), Buffer.alloc(2000, 7));
    const p = openPlay({ path, info: { ...info, subs: [{ path: join(dir, 'none.srt'), kind: 'text' }] }, keyframes: [0], decision: d, dir: tmp() });
    players.push(p);
    const a = await p.sub(0).catch((e) => e);
    assert.ok(a instanceof Error);
    assert.equal(await p.sub(0).catch((e) => e), a, 'the same failure, not a second run');
    await assert.rejects(p.sub(0, AbortSignal.abort(new Error('left'))));
  } finally { Object.assign(tune, was); }
});

test('a seek in a TV recording or a DVD file loses no picture', async () => {
  const dir = tmp();
  for (const [name, opts] of [['a.ts', {}], ['b.mpg', { ac: 'mp2', extra: ['-c:v', 'mpeg2video', '-b:v', '1M'] }]]) {
    // the keyframes are not on the 6 s grid
    const path = clip(dir, name, { v: 20, a: 20, g: 38, ...opts });
    const { info } = await open(path);
    assert.match(info.container, /^mpeg/);
    for (const n of [1, 2]) {
      const { segs } = await checkRun(path, { tc: true }, [n]);
      assert.equal(segs[0].video.length, 144, `${name} segment ${n}`);
    }
  }
});

test('all subtitles asked for at once are made two at a time, and a film that closes starts no more', async () => {
  const dir = tmp(), log = join(dir, 'log');
  const path = clip(dir, 'q.mkv', { v: 4, a: 4 });
  const { info, d } = await open(path);
  const subs = Array.from({ length: 6 }, (_, i) => {
    writeFileSync(join(dir, `${i}.srt`), `1\n00:00:01,000 --> 00:00:02,000\nline ${i}\n`);
    return { path: join(dir, `${i}.srt`), kind: 'text' };
  });
  const make = () => { const p = openPlay({ path, info: { ...info, subs }, keyframes: [0], decision: d, dir: tmp() }); players.push(p); return p; };
  const was = process.env.PATH;
  // an ffmpeg that says when it starts and ends
  writeFileSync(join(dir, 'ffmpeg'), `#!/bin/sh\nprintf + >> '${log}'\nsleep 0.2\nPATH='${was}' ffmpeg "$@"\nr=$?\nprintf -- - >> '${log}'\nexit $r\n`, { mode: 0o755 });
  process.env.PATH = `${dir}:${was}`;
  try {
    const one = make();
    const files = await Promise.all(subs.map((_, n) => one.sub(n)));
    files.forEach((f, i) => assert.match(readFileSync(f).toString(), new RegExp(`line ${i}`)));
    let now = 0, most = 0;
    for (const c of readFileSync(log).toString()) { now += c === '+' ? 1 : -1; most = Math.max(most, now); }
    assert.equal(most, 2);
    writeFileSync(log, '');
    const p = make();
    const all = Promise.allSettled(subs.map((_, n) => p.sub(n)));
    while (readFileSync(log).length < 2) await new Promise((r) => setTimeout(r, 5));
    p.close();
    for (const r of await all) assert.equal(r.status, 'rejected');
    assert.equal(readFileSync(log).toString().replaceAll('-', ''), '++');
  } finally { process.env.PATH = was; }
});

test('image subtitles for a picture of another size are drawn where they belong', { skip: !haveFixtures }, async () => {
  const src = fixture('Movies/Glass Garden (2015)/Glass Garden (2015).mkv'), dir = tmp();
  // where the bright box of the cue is, in parts of the picture: the picture itself is black
  const box = async (w, h) => {
    const path = join(dir, `${w}x${h}.mkv`);
    execFileSync('flock', [process.env.KINORA_LOCK ?? '/tmp/kinora-heavy-2', 'ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', `color=black:size=${w}x${h}:rate=24:duration=12`, '-i', src,
      '-map', '0:v', '-map', '1:s', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:s', 'copy', '-t', '12', path]);
    const info = await probe(path);
    const { p } = await open(path, { sub: info.subs.findIndex((s) => s.kind === 'image') });
    const f = join(dir, 'cue.mp4');
    writeFileSync(f, Buffer.concat([readFileSync(await p.init()), readFileSync(await p.seg(1))]));
    const px = execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-frames:v', '1', '-vf', 'scale=320:180,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 20 });
    let x0 = 320, x1 = 0, y0 = 180, y1 = 0;
    px.forEach((b, i) => { if (b > 60) { const x = i % 320, y = Math.floor(i / 320); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } });
    return [x0 / 320, x1 / 320, y0 / 180, y1 / 180];
  };
  const near = (a, b, what) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 0.02, `${what}: ${a} against ${b}`));
  const same = await box(1280, 720);
  assert.ok(same[2] > 0.5 && same[3] > same[2], `no cue: ${same}`);
  near(await box(1920, 1080), same, 'a larger picture');
  // the black bars were cut off: as high as before, and narrower around the middle
  const k = 536 / 720;
  near(await box(1280, 536), [0.5 + (same[0] - 0.5) * k, 0.5 + (same[1] - 0.5) * k, same[2], same[3]], 'a cropped picture');
});

test('a subtitle that began before the cut is still drawn in the first picture', { skip: !haveFixtures }, async () => {
  const path = fixture('Movies/Glass Garden (2015)/Glass Garden (2015).mkv');
  const info = await probe(path);
  const sub = info.subs.findIndex((s) => s.kind === 'image');
  const { p } = await open(path, { sub });
  assert.ok(p.play.segs[0] === 6000);
  const init = readFileSync(await p.init());
  // the cue is on from 5 s to 10 s, and the second part starts at 6 s
  const bar = async (n) => {
    const f = join(tmp(), `cue${n}.mp4`);
    writeFileSync(f, Buffer.concat([init, readFileSync(await p.seg(n))]));
    const px = execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-frames:v', '1', '-vf', 'crop=400:80:440:600,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 20 });
    return px.reduce((a, b) => a + b, 0) / px.length;
  };
  const on = await bar(1), off = await bar(2);
  assert.ok(Math.abs(on - off) > 20, `the cue is not there: ${on} against ${off}`);
});

// the arguments for a 4K HDR film that is made smaller, with a table of any length
const bigArgs = (n, over = {}, segs = 40000, extra = {}) => ffmpegArgs({
  path: '/x/film.mkv', encoder: 'libx264', keyframes: extra.keyframes ?? [],
  info: { start: 1400, container: extra.container ?? 'mkv', audio: [], video: { index: 0, codec: 'hevc', width: 3840, height: 2160, fps: 24, hdr: true, interlaced: false } },
  decision: { video: 'transcode', audio: null, height: 1080, burn: null, ...over },
  starts: Array.from({ length: segs }, (_, i) => i * tune.target),
}, n);

test('a made picture is scaled before the tone map', () => {
  const vf = bigArgs(0)[bigArgs(0).indexOf('-vf') + 1];
  assert.ok(vf.indexOf('scale=-2:1080') >= 0 && vf.indexOf('scale=-2:1080') < vf.indexOf('zscale'), vf);
  assert.equal(vf.split('scale=-2:1080').length, 2);
  const fc = bigArgs(3, { burn: { index: 2, kind: 'image' } }).join(' ');
  assert.ok(fc.indexOf('scale=-2:1080') < fc.indexOf('zscale'), fc);
  assert.match(fc, /min\(1920,iw\*1080\/ih\)/);
  assert.doesNotMatch(bigArgs(0, { height: null }).join(' '), /scale=-2/);
});

test('a film of any length starts: the key frame times fit in the command line', () => {
  for (const n of [0, 20000, 39999]) {
    const a = bigArgs(n);
    assert.ok(a.every((x) => x.length < 100_000), `an argument of ${Math.max(...a.map((x) => x.length))} bytes`);
    const times = a[a.indexOf('-force_key_frames') + 1].split(',');
    assert.equal(times[0], ((1400 + n * tune.target) / 1000).toFixed(3));
    assert.ok(times.length >= Math.min(1000, 40000 - n));
  }
});

test('copy of open-GOP video: a segment is the same from a seeking run and from the start', async () => {
  const path = clip(tmp(), 'og.mp4', { v: 20, a: 20, bf: 3, g: 36, extra: ['-x264-params', 'open-gop=1'] });
  const count = async (ns) => {
    const { p } = await open(path);
    const init = readFileSync(await p.init());
    let r;
    for (const n of ns) r = read(await p.seg(n), init);
    return r.video.length;
  };
  const seeked = await count([2]), whole = await count([0, 1, 2]);
  assert.equal(whole, 144);
  assert.equal(seeked, 144);
});
