import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { Photos } from './photos.js';

const FIX = new URL('./testing/photos/', import.meta.url).pathname;
const T = { skip: spawnSync('vips', ['--version']).status !== 0 && 'libvips is not installed' };
const made = [], live = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'events-')); made.push(d); return d; };
after(async () => { for (const p of live) await p.stop().catch(() => {}); for (const d of made) rmSync(d, { recursive: true, force: true }); });
const ps = { owner: { owner: true } };
const put = (dir, name, from = 'big.jpg') => { mkdirSync(dir, { recursive: true }); copyFileSync(join(FIX, from), join(dir, name)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// a library with its events noted
async function world(work, files) {
  const data = tmp(), a = tmp();
  for (const f of files) put(a, f);
  const p = new Photos({ dir: data, profiles: () => ps, work: { first: 0, poll: 20, ...work } });
  const got = [];
  p.on('changed', (e) => got.push({ ...e, at: Date.now() }));
  p.start(); live.push(p);
  const A = (await p.save(null, { name: 'Phone', paths: [a] })).id;
  got.length = 0; // the owner's own save
  await p.work.settled();
  return { p, a, A, got };
}
const until = async (f, ms = 8000) => { for (let t = Date.now(); !f() && Date.now() - t < ms;) await sleep(20); assert.ok(f(), 'it happened'); };

test('a change of pictures that are not good does not say that the good ones changed', T, async () => {
  const { p, a, got } = await world({ gap: 0, slow: 0 }, ['Screenshot_1.jpg', 'Screenshot_2.jpg']);
  await until(() => got.length > 0);
  assert.ok(got.every((e) => e.best === false), 'only pictures that are not good were made');
  got.length = 0;
  put(a, 'IMG_20250101_120000_123.jpg');
  p.scan(); await p.work.settled();
  await until(() => got.length > 0);
  assert.ok(got.some((e) => e.best === true), 'a good one came');
});

test('a library is told at most once in the gap, and for a scan that only adds in the longer one', T, async () => {
  const { p, a, got } = await world({ gap: 300, slow: 1500 }, ['IMG_20250101_120000_123.jpg']);
  await until(() => got.length === 1);
  put(a, 'IMG_20250102_120000_123.jpg');
  p.scan(); await p.work.settled();
  assert.equal(got.length, 1, 'held back');
  await until(() => got.length === 2);
  assert.ok(got[1].at - got[0].at >= 1400, 'a scan that only adds waits the longer time');
  // a picture that goes is not only an addition
  rmSync(join(a, 'IMG_20250102_120000_123.jpg'));
  p.scan(); await p.work.settled();
  await until(() => got.length === 3);
  const d = got[2].at - got[1].at;
  assert.ok(d >= 250 && d < 1300, `the short gap: ${d} ms`);
  await sleep(400);
  assert.equal(got.length, 3);
});
