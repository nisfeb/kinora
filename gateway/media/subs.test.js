// Downloaded subtitle tracks in a play: what ffmpeg is told to read, and how the list of tracks behaves.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { probe } from './probe.js';
import { decide } from './decide.js';
import { openPlay } from './play.js';
import { clip, tmp } from './kit.js';

const players = [];
after(() => { for (const p of players.splice(0)) p.close(); });

async function playOf(path, subs) {
  const info = await probe(path);
  const d = decide(info, { h264: 5.1, hevc: false, ac3: false }, { remote: true, sub: null });
  const p = openPlay({ path, info: { ...info, subs }, keyframes: [0], decision: d, dir: tmp('ksub-') });
  players.push(p);
  return p;
}

test('a downloaded file is read as SubRip and never as what its content says it is', async () => {
  const dir = tmp(), path = clip(dir, 'q.mkv', { v: 4, a: 4 });
  writeFileSync(join(dir, 'secret.srt'), '1\n00:00:01,000 --> 00:00:02,000\nTOP SECRET LINE\n');
  // passes the test for a cue, and ffmpeg alone takes it for a list of files to join
  const trick = '# 00:00:01,000 --> 00:00:02,000\nffconcat version 1.0\n';
  writeFileSync(join(dir, 'a.srt'), `ffconcat version 1.0\n${trick.split('\n')[0]}\nfile secret.srt\n`);
  const mine = await playOf(path, [{ path: join(dir, 'a.srt'), kind: 'text', format: 'srt' }]);
  const out = await mine.sub(0).then((f) => readFileSync(f, 'utf8'), () => '');
  assert.ok(!out.includes('TOP SECRET'), 'the other file was read: ' + out);
  // a file beside the film is guessed as before, as it may be ASS under an .srt name
  const beside = await playOf(path, [{ path: join(dir, 'a.srt'), kind: 'text' }]);
  const plain = await beside.sub(0).then((f) => readFileSync(f, 'utf8'), () => '');
  assert.ok(plain.includes('TOP SECRET'), 'the guess is kept for files beside the film, which is what this test needs to show');
});
