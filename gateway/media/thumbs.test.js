import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { probe } from './probe.js';
import { thumb } from './thumbs.js';
import { Art } from '../art.js';
import { clip, tmp } from './kit.js';

const size = (f) => execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', f]).toString().trim();
const make = async (path, n) => {
  const info = await probe(path);
  return thumb({ path, video: info.video.index, dir: tmp(), n, duration: info.duration });
};

test('a time after the last keyframe has a thumbnail in every kind of file', async () => {
  const dir = tmp();
  for (const name of ['a.ts', 'b.mpg', 'c.mkv']) {
    const path = clip(dir, name, { v: 14, a: 14, g: 1000, ...(name === 'b.mpg' ? { ac: 'mp2', extra: ['-c:v', 'mpeg2video', '-g', '600'] } : {}) });
    assert.equal(await make(path, 1).then(size), '240,134', name);
  }
});

test('pictures of a film without square pixels have its shape', async () => {
  const path = clip(tmp(), 'dvd.mkv', { size: '720x480', v: 4, a: 4, extra: ['-vf', 'setsar=32/27'] });
  assert.equal(await make(path, 0).then(size), '240,134');
  const { openDb } = await import('../db.js');
  const dir = tmp(), db = openDb(dir);
  db.prepare("INSERT INTO files (lid, path, size, mtime, info, seen) VALUES ('l', ?, 1, 1, ?, 1)").run(path, JSON.stringify({ duration: 4000 }));
  db.prepare("INSERT INTO art VALUES ('i', 'poster', 'aaaaaaaaaaaa', ?)").run(`auto:${path}`);
  const [w, h] = size(await new Art({ db, dataDir: dir }).file('aaaaaaaaaaaa')).split(',').map(Number);
  assert.ok(Math.abs(w / h - 16 / 9) < 0.02, `${w}x${h}`);
});
