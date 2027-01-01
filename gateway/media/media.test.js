import { test } from 'node:test';
import assert from 'node:assert/strict';
import { probe } from './probe.js';
import { keyframes, mp4Times, slow } from './keyframes.js';
import { decide } from './decide.js';
import { clip, fixture, haveFixtures, tmp } from './kit.js';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('probe: container, start offset and the video length', async () => {
  const dir = tmp();
  const i = await probe(clip(dir, 'a.mkv', { v: 8, a: 5, ac: 'ac3', off: 1.4 }));
  assert.equal(i.container, 'mkv');
  assert.equal(i.start, 1400);
  assert.equal(i.video.codec, 'h264');
  assert.ok(Math.abs(i.video.duration - 8000) < 100);
  assert.equal(i.audio[0].codec, 'ac3');
  const m = await probe(clip(dir, 'b.mp4', { v: 4, a: 4 }));
  assert.equal(m.container, 'mp4');
  assert.equal(m.start, 0);
});

test('probe rejects a file that is not media, and a name that looks like an option', async () => {
  const dir = tmp();
  writeFileSync(join(dir, '-x.mkv'), 'not media');
  await assert.rejects(probe(join(dir, '-x.mkv')));
});

test('keyframes: the fast readers agree with ffprobe', async () => {
  const dir = tmp();
  const files = [clip(dir, 'a.mp4', { v: 20, a: 20 }), clip(dir, 'b.mkv', { v: 20, a: 20, g: 30, off: 1.4 })];
  if (haveFixtures) files.push(fixture('Movies/Night Ferry (1998)/Night Ferry (1998).mkv'), fixture('Movies/Harbor Lights (2001)/Harbor Lights (2001) - 720p.mp4'), fixture('Movies/Long Road (2005)/Long Road (2005).mkv'));
  for (const f of files) {
    const info = await probe(f);
    assert.deepEqual(await keyframes(f, info), await slow(f, info), f);
  }
});

const H264 = { container: 'mp4', video: { codec: 'h264', profile: 'High', level: 40, pixFmt: 'yuv420p', height: 1080 }, audio: [{ codec: 'aac', default: true }, { codec: 'ac3' }], subs: [{ kind: 'text' }, { kind: 'image' }] };
const caps = { h264: 5.1, aac: true, maxHeight: 2160 };

test('decide: the cheapest way that works', () => {
  assert.equal(decide(H264, caps).mode, 'direct');
  assert.equal(decide(H264, caps, { remote: true }).mode, 'remux');
  assert.equal(decide({ ...H264, container: 'mkv' }, caps).mode, 'remux');
  assert.equal(decide(H264, caps, { audio: 1 }).mode, 'remux');
  assert.deepEqual(decide(H264, caps, { audio: 1 }).audio, { n: 1, copy: false });
  assert.equal(decide(H264, caps, { height: 480 }).mode, 'transcode');
  assert.equal(decide(H264, caps, { height: 480 }).height, 480);
  assert.equal(decide(H264, caps, { sub: 1 }).burn, H264.subs[1]);
  assert.equal(decide(H264, caps, { sub: 0 }).burn, null);
  assert.equal(decide(H264, caps, { sub: 0 }).mode, 'direct');
});

test('decide: what the client cannot take is transcoded', () => {
  assert.equal(decide(H264, { ...caps, h264: 3.1 }).mode, 'transcode');
  assert.equal(decide({ ...H264, video: { ...H264.video, profile: 'High 10', pixFmt: 'yuv420p10le' } }, caps).mode, 'transcode');
  assert.equal(decide({ ...H264, video: { ...H264.video, codec: 'hevc' } }, caps).mode, 'transcode');
  assert.equal(decide({ ...H264, video: { ...H264.video, codec: 'hevc' } }, { ...caps, hevc: true }).video, 'copy');
  assert.equal(decide(H264, {}).mode, 'transcode');
  assert.throws(() => decide({ ...H264, video: null }, caps));
});

test('decide: the screen picks the size of an encode but never forces one', () => {
  for (const maxHeight of [768, 900, 1080]) {
    const d = decide(H264, { ...caps, maxHeight });
    assert.deepEqual([d.mode, d.video, d.height], ['direct', 'copy', null]);
  }
  const hevc = { ...H264, video: { ...H264.video, codec: 'hevc', height: 2160 } };
  assert.equal(decide(hevc, { ...caps, hevc: true, maxHeight: 1080 }).video, 'copy');
  // a conversion that happens anyway is made at the screen's height
  assert.equal(decide(H264, { ...caps, h264: 3.1, maxHeight: 720 }).height, 720);
  assert.equal(decide(H264, { ...caps, h264: 3.1, maxHeight: 2160 }).height, null);
  assert.equal(decide(H264, { ...caps, h264: 3.1, maxHeight: 1080 }).height, null);
  assert.equal(decide({ ...H264, video: { ...H264.video, codec: 'hevc' } }, { ...caps, maxHeight: 721 }).height, 720);
  // the quality menu and a friend's limit stay hard
  assert.deepEqual([decide(H264, { ...caps, maxHeight: 900 }, { height: 480 }).video, decide(H264, caps, { height: 480 }).height], ['transcode', 480]);
  assert.deepEqual([decide(H264, caps, { maxHeight: 720 }).video, decide(H264, caps, { maxHeight: 720 }).height], ['transcode', 720]);
  // the smaller of the two wins
  assert.equal(decide(H264, { ...caps, maxHeight: 480 }, { height: 720 }).height, 480);
  assert.equal(decide(H264, caps, { height: 1080 }).mode, 'direct');
  assert.equal(decide(H264, caps, { height: 481 }).height, 480);
  // an image subtitle forces an encode, and the screen then sizes it
  assert.equal(decide(H264, { ...caps, maxHeight: 900 }, { sub: 1 }).height, 900);
});

test('decide: an interlaced picture is converted, since a browser does not deinterlace a copy', () => {
  assert.equal(decide({ ...H264, container: 'mkv', video: { ...H264.video, interlaced: true } }, caps).mode, 'transcode');
  assert.equal(decide({ ...H264, video: { ...H264.video, codec: 'hevc', interlaced: true } }, { ...caps, hevc: true }).mode, 'transcode');
  assert.equal(decide({ ...H264, video: { ...H264.video, interlaced: false } }, caps).mode, 'direct');
});

test('decide: tracks, codecs and containers', () => {
  const two = { ...H264, audio: [{ codec: 'aac', default: true }, { codec: 'aac' }] };
  assert.equal(decide(two, caps, { audio: 1 }).mode, 'remux');
  assert.deepEqual(decide(two, caps, { audio: 1 }).audio, { n: 1, copy: true });
  for (const a of [-1, 2, 1.5, '1']) assert.deepEqual(decide(two, caps, { audio: a }).audio, { n: 0, copy: true }, String(a));
  const rev = { ...H264, audio: [{ codec: 'aac' }, { codec: 'aac', default: true }] };
  assert.deepEqual(decide(rev, caps).audio, { n: 1, copy: true });
  const au = (codec, c) => decide({ ...H264, audio: [{ codec, default: true }] }, { ...caps, aac: false, ...c }).audio.copy;
  assert.deepEqual([au('opus', {}), au('opus', { opus: true }), au('mp3', {}), au('ac3', {}), au('eac3', { ac3: true }), au('flac', { ac3: true })], [false, true, true, false, true, false]);
  const mp3 = (container, codec, o) => decide({ ...H264, container, video: { ...H264.video, codec }, audio: [{ codec: 'mp3', default: true }] }, caps, o);
  assert.deepEqual([mp3('mp4', 'h264'), mp3('mkv', 'h264'), mp3('avi', 'mpeg4'), mp3('mp4', 'h264', { remote: true })].map((d) => [d.mode, d.audio.copy]),
    [['direct', true], ['remux', false], ['transcode', false], ['remux', false]]);
  assert.equal(decide({ ...H264, audio: [] }, caps).mode, 'direct');
  const vid = (container, codec, c, v = {}) => decide({ ...H264, container, video: { ...H264.video, codec, ...v } }, { ...caps, ...c });
  assert.deepEqual([vid('mp4', 'av1', {}).video, vid('mp4', 'av1', { av1: true }).mode, vid('mp4', 'vp9', {}).video, vid('mp4', 'vp9', { vp9: true }).mode], ['transcode', 'direct', 'transcode', 'direct']);
  assert.deepEqual([vid('webm', 'vp9', { vp9: true }).mode, vid('webm', 'h264', {}).mode, vid('mov', 'h264', {}).mode, vid('mov', 'hevc', { hevc: true }).mode, vid('mov', 'vp9', { vp9: true }).mode, vid('mkv', 'av1', { av1: true }).mode], ['direct', 'remux', 'direct', 'direct', 'remux', 'remux']);
  assert.equal(vid('mp4', 'mpeg4', {}).video, 'transcode');
  assert.deepEqual([vid('mp4', 'h264', {}, { level: 51 }).video, vid('mp4', 'h264', {}, { level: 52 }).video], ['copy', 'transcode']);
  for (const profile of ['High 10', 'High 4:2:2', 'High 4:4:4 Predictive']) assert.equal(vid('mp4', 'h264', {}, { profile }).video, 'transcode', profile);
  assert.equal(vid('mp4', 'h264', {}, { profile: 'Main' }).video, 'copy');
  assert.equal(vid('mp4', 'h264', { h264: false }).video, 'transcode');
  assert.equal(vid('mp4', 'h264', { h264: undefined }).video, 'transcode');
  for (const pf of ['yuv422p', 'yuvj420p', 'nv12']) assert.equal(vid('mp4', 'h264', {}, { pixFmt: pf }).video, 'copy', pf);
  assert.equal(vid('mp4', 'h264', {}, { pixFmt: 'yuv420p10le' }).video, 'transcode');
});

// a hand-made moov: one video track whose tables hold what the test says
const box = (type, ...body) => {
  const b = Buffer.concat([Buffer.alloc(8), ...body]);
  b.writeUInt32BE(b.length);
  b.write(type, 4, 'latin1');
  return b;
};
const u32 = (...v) => { const b = Buffer.alloc(4 * v.length); v.forEach((x, i) => b.writeUInt32BE(x, i * 4)); return b; };
const moov = (stts, stss) => box('moov', box('trak', box('mdia',
  box('mdhd', u32(0, 0, 0, 1000, 0)), box('hdlr', u32(0, 0), Buffer.from('vide')),
  box('minf', box('stbl', box('stts', u32(0, stts.length / 2), u32(...stts)), ...(stss ? [box('stss', u32(0, stss.length), u32(...stss))] : []))))));

test('keyframes: the fast mp4 reader reads a small table', () => {
  assert.deepEqual(mp4Times(moov([4, 1000], [1, 3]), { video: { index: 0 } }), [0, 2000]);
});

test('keyframes: a crafted sample count is refused, not walked', () => {
  const info = { video: { index: 0 } };
  const t = Date.now();
  assert.throws(() => mp4Times(moov([0xffffffff, 1]), info), /too many samples/);
  assert.throws(() => mp4Times(moov([0x7fffffff, 1, 0x7fffffff, 1]), info), /too many samples/);
  assert.ok(Date.now() - t < 1000);
});

test('H.264 in AVI, which gives no pts, keeps its last half minute', async () => {
  const p = clip(tmp('kavi-'), 'film.avi', { v: 40, a: 40 });
  const { video, duration } = await probe(p);
  assert.ok(Math.abs(video.duration - 40000) < 200, `${video.duration} of ${duration}`);
});

test('without the test films the suite does not pass in silence', () => {
  const home = tmp('khome-');
  mkdirSync(join(home, '.cache', 'kinora-fixtures', 'Movies'), { recursive: true }); // a folder that was not finished
  const env = { ...process.env, HOME: home, KINORA_NO_FIXTURES: '' };
  const r = spawnSync('bash', [fileURLToPath(new URL('../../scripts/gateway-tests.sh', import.meta.url)), 'x.test.js'], { env, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /test films are missing/);
  const k = spawnSync(process.execPath, ['--input-type=module', '-e', `console.log((await import(${JSON.stringify(new URL('./kit.js', import.meta.url).href)})).haveFixtures)`], { env, encoding: 'utf8' });
  assert.equal(k.stdout.trim(), 'false');
});

test('the copy that plays by default needs no conversion, unless it is much smaller', async () => {
  const { preferred } = await import('./decide.js');
  const c = (codec, height) => ({ container: 'mp4', video: { codec, height, level: 40, pixFmt: 'yuv420p', profile: 'High' }, audio: [], subs: [] });
  const caps = { h264: 5.1, hevc: false, maxHeight: 2160 };
  assert.equal(preferred([c('hevc', 2160), c('mpeg4', 1080), c('h264', 800)], caps), 2);
  assert.equal(preferred([c('hevc', 2160), c('h264', 1080)], { ...caps, hevc: true }), 0);
  assert.equal(preferred([c('hevc', 1080), c('h264', 480)], caps), 0);
  assert.equal(preferred([c('h264', 1080), c('h264', 720)], caps, { maxHeight: 720 }), 1);
  assert.equal(preferred([c('mpeg4', 480)], caps), 0);
  assert.equal(preferred([{ video: null, audio: [] }], caps), 0);
});
