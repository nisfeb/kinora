import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { copyFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { once } from 'node:events';
import { probe } from './probe.js';
import { sound } from './decide.js';
import { openPlay, running, table, tune } from './play.js';
import { song, tmp } from './kit.js';

const dir = tmp('ksound-');
after(() => rmSync(dir, { recursive: true, force: true }));
const CAPS = { aac: true, opus: true, flac: true };
const players = [];
after(() => { for (const p of players) p.close(); });

// ---- the join proof. Two runs of AAC do not join: one that starts in the middle leaves a dip of
// 50 dB or a gap or repeat of up to 600 samples at the join (measured with ffmpeg 8 on a sweep, flac to aac,
// aac to aac; copied AAC and Opus did join). So sound is one run from 0, and these tests hold that.

const pcm = (f) => { const b = execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-f', 'f32le', '-ac', '1', '-ar', '44100', 'pipe:1'], { maxBuffer: 1 << 29 }); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
function lag(a, b, at, win = 8192, max = 3000) {
  let best = -Infinity, bl = 0;
  for (let l = -max; l <= max; l++) { let s = 0; for (let i = 0; i < win; i++) s += a[at + i] * (b[at + i + l] ?? 0); if (s > best) { best = s; bl = l; } }
  return bl;
}
// what the player makes of the segments: init and all of them, decoded
function decoded(p, files) {
  return p.init().then((init) => {
    const out = join(dir, `all-${Math.random().toString(36).slice(2)}.mp4`);
    writeFileSync(out, Buffer.concat([readFileSync(init), ...files.map((f) => readFileSync(f))]));
    return pcm(out);
  });
}
// The worst window of 512 samples, and the lag at four places: no gap, no repeat, no click, no drift.
function compare(ref, got) {
  const L = lag(ref, got, 44100);
  const drift = [4, 8, 12].map((s) => lag(ref, got, s * 44100) - L);
  let worst = Infinity, at = 0;
  // the encoder's own first frame is rough (11 dB with no cutting at all), so the start is held to 10 dB and the rest to the worst
  for (let i = 0; i + 512 < ref.length - 2048; i += 256) {
    let e = 0, n = 1e-9;
    for (let j = 0; j < 512; j++) { const r = ref[i + j], g = got[i + j + L] ?? 0; e += (r - g) ** 2; n += r * r; }
    const snr = 10 * Math.log10(n / (e + 1e-12));
    if (i < 1024 ? snr < 10 : snr < worst) { worst = Math.min(worst, snr); at = i; }
  }
  return { L, drift, worst, at };
}

const source = song(dir, 'src.wav', { extra: ['-c:a', 'pcm_s16le'] });
const ref = pcm(source);
const MAKE = {
  'flac to aac': { file: () => song(dir, 'a.flac', { extra: ['-c:a', 'flac'] }), copy: false },
  'aac copied': { file: () => song(dir, 'a.m4a', { extra: ['-c:a', 'aac', '-b:a', '256k'] }), copy: true },
  'opus copied': { file: () => song(dir, 'a.opus', { extra: ['-c:a', 'libopus', '-b:a', '128k'] }), copy: true },
};

for (const [name, { file, copy }] of Object.entries(MAKE)) {
  test(`sound, ${name}: the segments join the file's sound, from its first sample to its last`, async () => {
    const path = file();
    const info = await probe(path);
    const d = sound(info, CAPS, { remote: true });
    assert.equal(d.mode, copy ? 'remux' : 'transcode');
    const play = () => { const p = openPlay({ path, info, keyframes: null, decision: d, dir: tmp('ksp-') }); players.push(p); return p; };

    // in order
    const a = play();
    assert.equal(a.play.video, null);
    assert.deepEqual(a.play.segs.map((x) => Math.round(x / 100)), [60, 60, 20]);
    const files = [];
    for (let n = 0; n < a.play.segs.length; n++) files.push(await a.seg(n));
    assert.deepEqual([running().transcodes], [0], 'sound takes a place for copies');
    const c = compare(ref, await decoded(a, files));
    assert.ok(c.worst > 20, `worst window ${c.worst} dB at sample ${c.at}`);
    assert.deepEqual(c.drift, [0, 0, 0]);

    // a seek to the last segment first: the same sound, from a run that starts at 0
    const b = play();
    const last = await b.seg(2);
    const got = await decoded(b, [await b.seg(0), await b.seg(1), last]);
    const c2 = compare(ref, got);
    assert.ok(c2.worst > 20, `after a seek: ${c2.worst} dB at sample ${c2.at}`);
    assert.deepEqual(c2.drift, [0, 0, 0]);
    assert.ok(Math.abs(c2.L - c.L) < 2);
    assert.ok(Math.abs(got.length - ref.length) < 2048);
  });
}

test('sound: the table is a 6 s grid, and the last segment holds sound', () => {
  assert.deepEqual(table({ video: null, duration: 12000 }, null, {}).starts, [0, 6000]);
  assert.deepEqual(table({ video: null, duration: 12030 }, null, {}).starts, [0, 6000]);
  assert.deepEqual(table({ video: null, duration: 12100 }, null, {}).starts, [0, 6000, 12000]);
});

test('sound: what a browser plays as it is, and what is copied or encoded', () => {
  const f = (container, codec, rate = 44100) => ({ container, audio: [{ codec, rate, default: false }] });
  const m = (i, caps = CAPS, o) => sound(i, caps, o);
  assert.equal(m(f('mp3', 'mp3')).type, 'audio/mpeg');
  assert.equal(m(f('mp4', 'aac')).type, 'audio/mp4');
  assert.equal(m(f('aac', 'aac')).type, 'audio/aac');
  assert.equal(m(f('flac', 'flac')).type, 'audio/flac');
  assert.equal(m(f('ogg', 'opus')).type, 'audio/ogg');
  assert.equal(m(f('ogg', 'vorbis')).type, 'audio/ogg');
  assert.equal(m(f('wav', 'pcm_s16le')).type, 'audio/wav');
  assert.equal(m(f('flac', 'flac'), { aac: true }).mode, 'transcode', 'no flac in this browser');
  assert.equal(m(f('ogg', 'opus'), { aac: true }).mode, 'transcode');
  // the name of a file never counts: a flac in an mp3 file is a flac
  assert.equal(m(f('flac', 'flac')).mode, 'direct');
  for (const [c, k] of [['aiff', 'pcm_s16be'], ['asf', 'wmav2'], ['mp3', 'flac'], ['ogg', 'flac'], ['wav', 'adpcm_ms']]) assert.equal(m(f(c, k)).mode, 'transcode', `${c} ${k}`);
  // remote never gets the file, and copies what it can
  assert.equal(m(f('mp3', 'mp3'), CAPS, { remote: true }).mode, 'transcode');
  assert.equal(m(f('mp4', 'aac'), CAPS, { remote: true }).mode, 'remux');
  assert.equal(m(f('ogg', 'opus'), CAPS, { remote: true }).mode, 'remux');
  assert.equal(m(f('flac', 'flac'), CAPS, { remote: true }).audio.copy, false);
  assert.equal(m(f('flac', 'flac', 48000)).audio.rate, 48000);
  assert.equal(m(f('flac', 'flac', 96000)).audio.rate, 48000);
  assert.equal(m(f('flac', 'flac', 22050)).audio.rate, 44100);
  assert.equal(m(f('flac', 'flac', 88200)).audio.rate, 44100);
  assert.throws(() => m({ container: 'mp3', audio: [] }));
  // no height applies
  assert.equal(m(f('mp4', 'aac'), { ...CAPS, maxHeight: 100 }).height, null);
});

// the types come from what the probe finds in real files
test('sound: the type of a real file is the file\'s, never its name', async () => {
  const mk = (name, extra) => song(dir, name, { d: 2, extra });
  const flac = mk('n.flac', ['-c:a', 'flac']);
  copyFileSync(flac, join(dir, 'liar.mp3'));
  const want = [
    [mk('r.mp3', ['-c:a', 'libmp3lame']), 'audio/mpeg'], [mk('r.m4a', ['-c:a', 'aac']), 'audio/mp4'], [mk('r.aac', ['-c:a', 'aac']), 'audio/aac'],
    [flac, 'audio/flac'], [mk('r.opus', ['-c:a', 'libopus']), 'audio/ogg'], [mk('r.ogg', ['-c:a', 'libvorbis']), 'audio/ogg'],
    [mk('r.wav', ['-c:a', 'pcm_s16le']), 'audio/wav'], [join(dir, 'liar.mp3'), 'audio/flac'], [mk('r.aiff', ['-c:a', 'pcm_s16be']), null],
  ];
  for (const [f, type] of want) {
    const d = sound(await probe(f), CAPS);
    assert.equal(d.type, type, f);
    assert.equal(d.mode, type ? 'direct' : 'transcode', f);
  }
});

test('sound: a seek to the far end of a long track asks one run, and gets the sound', async () => {
  const was = { ...tune };
  Object.assign(tune, { target: 1000 });
  try {
    const path = song(dir, 'long.flac', { d: 20, extra: ['-c:a', 'flac'] });
    const info = await probe(path);
    const p = openPlay({ path, info, keyframes: null, decision: sound(info, CAPS, { remote: true }), dir: tmp('ksp-') });
    players.push(p);
    assert.equal(p.play.segs.length, 20);
    let most = 0;
    const watch = setInterval(() => { const r = running(); most = Math.max(most, r.transcodes + r.remuxes); }, 5);
    const last = await p.seg(19);
    clearInterval(watch);
    assert.equal(most, 1, 'one run, from the start');
    assert.ok(readFileSync(last).length > 1000);
    for (const n of [0, 7, 12]) assert.ok(readFileSync(await p.seg(n)).length > 1000, `segment ${n} is kept from that run`);
    assert.equal(running().transcodes + running().remuxes, 0);
  } finally { Object.assign(tune, was); }
});

test('sound: a raw aac file is copied for a friend, and decodes', async () => {
  const path = song(dir, 'raw.aac', { extra: ['-c:a', 'aac', '-b:a', '256k'] });
  const info = await probe(path);
  const d = sound(info, CAPS, { remote: true });
  assert.equal(d.audio.copy, true);
  const p = openPlay({ path, info, keyframes: null, decision: d, dir: tmp('ksp-') });
  players.push(p);
  const files = [];
  for (let n = 0; n < p.play.segs.length; n++) files.push(await p.seg(n));
  const c = compare(ref, await decoded(p, files));
  assert.ok(c.worst > 20, `worst window ${c.worst} dB at sample ${c.at}`);
  assert.deepEqual(c.drift, [0, 0, 0]);
});

test('sound: a run that still comes closer to a seek outlives the idle time, and one that stands still does not', async () => {
  const was = { ...tune }, { PATH } = process.env;
  const real = execFileSync('sh', ['-c', 'command -v ffmpeg']).toString().trim();
  const bin = tmp('kbin-');
  const stub = (line) => { writeFileSync(join(bin, 'ffmpeg'), `#!/bin/sh\n${line}\n`, { mode: 0o755 }); process.env.PATH = `${bin}:${PATH}`; };
  Object.assign(tune, { target: 1000, idleMs: 700 });
  try {
    const path = song(dir, 'idle.flac', { d: 20, extra: ['-c:a', 'flac'] });
    const info = await probe(path);
    const far = () => { const p = openPlay({ path, info, keyframes: null, decision: sound(info, CAPS, { remote: true }), dir: tmp('ksp-') }); players.push(p); return p.seg(19); };
    stub(`exec ${real} -readrate 8 "$@"`); // a slow disk
    const at = performance.now();
    assert.ok(readFileSync(await far()).length > 1000);
    assert.ok(performance.now() - at > 1400, 'it took longer than the idle time');
    stub('exec sleep 30');
    await assert.rejects(far(), (e) => e.code === 'closed');
    assert.equal(running().transcodes + running().remuxes, 0);
  } finally { Object.assign(tune, was); process.env.PATH = PATH; }
});

// ---- the probe

const META = ['-metadata', 'title=Blue', '-metadata', 'artist=Ann Example', '-metadata', 'album_artist=The Band', '-metadata', 'album=Harbor', '-metadata', 'track=3/12', '-metadata', 'disc=2', '-metadata', 'date=2001-05', '-metadata', 'genre=Jazz', '-metadata', 'publisher=Label X'];
const WANT = { title: 'Blue', artist: 'Ann Example', albumArtist: 'The Band', album: 'Harbor', track: '3/12', disc: '2', date: '2001-05', genre: 'Jazz', publisher: 'Label X' };

test('probe: tags of mp3, flac and m4a, as they are in the file', async () => {
  for (const [name, codec] of [['t.mp3', ['-c:a', 'libmp3lame']], ['t.flac', ['-c:a', 'flac']], ['t.m4a', ['-c:a', 'aac']]]) {
    const i = await probe(song(dir, name, { d: 3, extra: [...codec, ...META] }));
    assert.equal(i.video, null, name);
    assert.deepEqual(i.tags, name === 't.m4a' ? (({ publisher, ...w }) => w)(WANT) : WANT, name); // the m4a muxer drops the publisher
    assert.ok(Math.abs(i.duration - 3000) < 100, `${name} ${i.duration}`);
  }
  const bare = await probe(song(dir, 'bare.flac', { d: 2, extra: ['-c:a', 'flac'] }));
  assert.deepEqual(bare.tags, {}, 'a tag that is not there is absent');
  assert.equal(bare.picture, undefined);
});

test('probe: ogg and opus keep their tags in the stream, in any case', async () => {
  const f = song(dir, 't.opus', { d: 3, extra: ['-c:a', 'libopus', '-metadata:s:a', 'TITLE=Blue', '-metadata:s:a', 'AlbumArtist=The Band', '-metadata:s:a', 'TRACKNUMBER=7', '-metadata:s:a', 'ORGANIZATION=Label X'] });
  const i = await probe(f);
  assert.equal(i.tags.title, 'Blue');
  assert.equal(i.tags.albumArtist, 'The Band');
  assert.equal(i.tags.track, '7');
  assert.equal(i.tags.publisher, 'Label X');
  const v = await probe(song(dir, 't.ogg', { d: 3, extra: ['-c:a', 'libvorbis', '-metadata', 'ARTIST=Ann', '-metadata', 'DATE=1999'] }));
  assert.deepEqual(v.tags, { artist: 'Ann', date: '1999' });
});

test('probe: a picture inside is a picture, never a video, and the length is the sound\'s', async () => {
  const cover = ['-f', 'lavfi', '-i', 'testsrc2=size=64x64:rate=1:duration=1'];
  for (const [name, codec] of [['p.mp3', ['-c:a', 'libmp3lame']], ['p.flac', ['-c:a', 'flac']], ['p.m4a', ['-c:a', 'aac', '-disposition:v', 'attached_pic']]]) {
    const f = song(dir, name, { d: 4, before: cover, extra: ['-map', '0:a', '-map', '1:v', ...codec, '-c:v', 'mjpeg', ...(name === 'p.flac' ? ['-disposition:v', 'attached_pic'] : [])] });
    const i = await probe(f);
    assert.equal(i.video, null, name);
    assert.equal(i.picture, true, name);
    assert.ok(Math.abs(i.duration - 4000) < 100, `${name} ${i.duration}`);
  }
});

test('probe: a file that was cut short is as long as what is left of it, and a tiny ogg is not 27 hours', async () => {
  for (const [name, codec] of [['cut.mp3', 'libmp3lame'], ['cut.flac', 'flac']]) {
    const whole = readFileSync(song(dir, `whole-${name}`, { d: 60, extra: ['-c:a', codec] }));
    writeFileSync(join(dir, name), whole.subarray(0, Math.floor(whole.length / 3)));
    const { duration } = await probe(join(dir, name));
    assert.ok(duration > 10000 && duration < 30000, `${name} ${duration}`);
  }
  const { duration } = await probe(song(dir, 'tiny.ogg', { d: 0.2, extra: ['-c:a', 'libvorbis'] }));
  assert.ok(duration > 100 && duration < 1000, `tiny.ogg ${duration}`);
});

// ---- hostile files

async function counter() {
  const hits = [];
  const server = http.createServer((req, res) => { hits.push(req.url); res.end('x'); }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  after(() => { server.closeAllConnections(); server.close(); });
  return { hits, port: server.address().port };
}

test('hostile: a file that is not music, a file with nothing in it, and files that name a playlist or a URL', async () => {
  const { hits, port } = await counter();
  const url = `http://127.0.0.1:${port}/a.mp3`;
  const bad = {
    'text.mp3': 'this is not music at all',
    'empty.flac': '',
    'list.mp3': `#EXTM3U\n#EXTINF:5,x\n${url}\n`,
    'hls.m4a': `#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:5\n#EXTINF:5,\n${url}\n#EXT-X-ENDLIST\n`,
    'concat.ogg': `ffconcat version 1.0\nfile '${url}'\nfile '/etc/passwd'\n`,
    'pls.wav': `[playlist]\nFile1=${url}\n`,
    'ref.opus': `<?xml version="1.0"?><asx><entry><ref href="${url}"/></entry></asx>`,
  };
  for (const [name, body] of Object.entries(bad)) {
    writeFileSync(join(dir, name), body);
    await assert.rejects(probe(join(dir, name)), undefined, name);
  }
  // a tag that holds a playlist or a URL is a string, and nothing fetches it
  const odd = await probe(song(dir, 'odd.flac', { d: 2, extra: ['-c:a', 'flac', '-metadata', `title=#EXTM3U ${url}`, '-metadata', `comment=${url}`, '-metadata', `publisher=${url}`] }));
  assert.equal(odd.tags.title, `#EXTM3U ${url}`);
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(hits, []);
});

test('hostile: a huge picture inside is not read as video, and playing the sound is not slowed by it', async () => {
  const f = song(dir, 'huge.mp3', { d: 8, before: ['-f', 'lavfi', '-i', 'color=c=gray:size=3500x3500:rate=1:duration=60,noise=alls=100:allf=t'],
    extra: ['-map', '0:a', '-map', '1:v', '-frames:v', '1', '-c:a', 'libmp3lame', '-c:v', 'mjpeg', '-q:v', '1', '-id3v2_version', '3'] });
  const t0 = Date.now();
  const info = await probe(f);
  assert.ok(Date.now() - t0 < 10000);
  assert.equal(info.video, null);
  assert.equal(info.picture, true);
  const d = sound(info, CAPS, { remote: true });
  assert.equal(d.mode, 'transcode');
  const p = openPlay({ path: f, info, keyframes: null, decision: d, dir: tmp('ksp-') });
  players.push(p);
  const seg = readFileSync(await p.seg(0));
  assert.ok(seg.length < 400_000, `a segment of ${seg.length} bytes holds no picture`);
  assert.equal(p.play.video, null);
});
