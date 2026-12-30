import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Art, WIDTHS } from './art.js';
import { openDb } from './db.js';
import { testDb } from './testdb.js';

const ff = (...a) => execFileSync('flock', [process.env.KINORA_LOCK ?? '/tmp/kinora-heavy-2', 'ffmpeg', '-nostdin', '-v', 'error', '-y', ...a], { stdio: 'pipe' });
const wide = (f) => +execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width', '-of', 'csv=p=0', f]).toString();
const luma = (f) => {
  const px = execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-frames:v', '1', '-vf', 'scale=16:9', '-pix_fmt', 'gray', '-f', 'rawvideo', '-']);
  return px.reduce((a, b) => a + b, 0) / px.length;
};

let dir;
let db;
let art;
before(() => {
  dir = mkdtempSync(join(tmpdir(), 'kart-'));
  db = testDb();
  art = new Art({ db, dataDir: join(dir, 'data') });
  // four seconds of black, then six of colour
  ff('-f', 'lavfi', '-i', 'color=black:s=160x90:d=4:r=10', '-f', 'lavfi', '-i', 'testsrc=s=160x90:d=6:r=10',
    '-filter_complex', 'concat=n=2:v=1:a=0', '-pix_fmt', 'yuv420p', join(dir, 'dark.mkv'));
  ff('-f', 'lavfi', '-i', 'testsrc=s=321x200:d=1', '-frames:v', '1', join(dir, 'cover.jpg'));
  ff('-i', join(dir, 'dark.mkv'), '-i', join(dir, 'cover.jpg'), '-map', '0', '-map', '1', '-c', 'copy', '-disposition:v:1', 'attached_pic', join(dir, 'cover.mp4'));
  ff('-f', 'lavfi', '-i', 'testsrc=s=1000x1500:d=1', '-frames:v', '1', join(dir, 'poster.png'));
  writeFileSync(join(dir, 'bad.mkv'), 'not a video');
});
after(() => rmSync(dir, { recursive: true, force: true }));

const row = (tag, path) => db.prepare('INSERT OR REPLACE INTO art VALUES (?, ?, ?, ?)').run('i' + tag, 'poster', tag, path);

test('a frame is chosen away from black', async () => {
  const p = join(dir, 'dark.mkv');
  db.prepare('INSERT INTO files (lid, path, info) VALUES (?, ?, ?)').run('l', p, JSON.stringify({ duration: 10000 }));
  row('aaaaaaaaaaaa', `auto:${p}`);
  const f = await art.file('aaaaaaaaaaaa');
  assert.ok(luma(f) > 30, `luma ${luma(f)}`);
  assert.equal(await art.file('aaaaaaaaaaaa'), f);
});

test('an embedded picture wins over a frame', async () => {
  row('bbbbbbbbbbbb', `auto:${join(dir, 'cover.mp4')}`);
  assert.equal(wide(await art.file('bbbbbbbbbbbb')), 321);
});

test('a broken video gives null once and is not tried again', async () => {
  row('cccccccccccc', `auto:${join(dir, 'bad.mkv')}`);
  assert.equal(await art.file('cccccccccccc'), null);
  assert.equal(await art.file('cccccccccccc'), null);
});

test('a broken video runs ffmpeg once, not on every request', async () => {
  const log = join(dir, 'runs'), fake = join(dir, 'fake-ffmpeg');
  writeFileSync(fake, `#!/bin/sh\necho x >> ${log}\nexit 1\n`);
  chmodSync(fake, 0o755);
  const a = new Art({ db, dataDir: join(dir, 'fake'), ffmpeg: fake });
  row('ffffffffffff', `auto:${join(dir, 'bad.mkv')}`);
  assert.equal(await a.file('ffffffffffff'), null);
  const once = readFileSync(log, 'utf8').length;
  assert.ok(once > 0);
  for (let i = 0; i < 3; i++) assert.equal(await a.file('ffffffffffff'), null);
  assert.equal(readFileSync(log, 'utf8').length, once);
});

test('a frame of a DVD picture with pixels that are not square is made square', async () => {
  const p = join(dir, 'dvd.mkv');
  ff('-f', 'lavfi', '-i', 'testsrc2=s=720x480:d=3:r=10', '-vf', 'setsar=32/27', '-pix_fmt', 'yuv420p', p);
  db.prepare('INSERT INTO files (lid, path, info) VALUES (?, ?, ?)').run('l', p, JSON.stringify({ duration: 3000 }));
  row('999999999999', `auto:${p}`);
  const f = await art.file('999999999999');
  assert.ok(Math.abs(wide(f) - 853) <= 1, `${wide(f)} wide`);
  assert.equal(+execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=height', '-of', 'csv=p=0', f]).toString(), 480);
  assert.equal(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=sample_aspect_ratio', '-of', 'csv=p=0', f]).toString().trim(), '1:1');
});

test('a video that failed is tried again after a while', async () => {
  const a = new Art({ db, dataDir: join(dir, 'again'), again: 0 });
  const f = join(dir, 'late.mp4');
  row('eeeeeeeeeeee', `auto:${f}`);
  assert.equal(await a.file('eeeeeeeeeeee'), null);
  copyFileSync(join(dir, 'cover.mp4'), f);
  assert.ok(await a.file('eeeeeeeeeeee'));
});

test('unknown, malformed and missing tags give null', async () => {
  assert.equal(await art.file('000000000000'), null);
  // a row whose tag is not twelve lower-case hex digits is never served
  for (const t of ['ABCDEFABCDEF', 'abcdef01234', 'abcdef0123456']) {
    row(t, join(dir, 'poster.png'));
    assert.equal(await art.file(t), null, t);
  }
  assert.equal(await art.file('../../etc/passwd'), null);
  assert.equal(await art.file(undefined), null);
  row('dddddddddddd', join(dir, 'gone.png'));
  assert.equal(await art.file('dddddddddddd'), null);
});

test('scaled copies use a fixed list of widths and are cached', async () => {
  row('eeeeeeeeeeee', join(dir, 'poster.png'));
  assert.equal(await art.file('eeeeeeeeeeee'), join(dir, 'poster.png'));
  const [a, b, c] = await Promise.all([art.scaled('eeeeeeeeeeee', 300), art.scaled('eeeeeeeeeeee', 250), art.scaled('eeeeeeeeeeee', 320)]);
  assert.equal(a, b);
  assert.equal(a, c);
  assert.equal(wide(a), 320);
  assert.equal(wide(await art.scaled('eeeeeeeeeeee', 1)), WIDTHS[0]);
  assert.equal(wide(await art.scaled('eeeeeeeeeeee', 99999)), 1000); // never larger than the source
  for (let w = 1; w < 4000; w += 37) await art.scaled('eeeeeeeeeeee', w);
  const made = readdirSync(join(dir, 'data', 'cache', 'img'));
  assert.ok(made.length <= WIDTHS.length, made.join());
  assert.equal(await art.scaled('eeeeeeeeeeee', 0), join(dir, 'poster.png'));
  assert.equal(await art.scaled('000000000000', 300), null);
});

test('prune removes what no tag points to', async () => {
  db.prepare('DELETE FROM art WHERE tag = ?').run('eeeeeeeeeeee');
  await art.prune();
  assert.deepEqual(readdirSync(join(dir, 'data', 'cache', 'img')), []);
  assert.deepEqual(readdirSync(join(dir, 'data', 'art')).sort(), ['999999999999.jpg', 'aaaaaaaaaaaa.jpg', 'bbbbbbbbbbbb.jpg']);
  assert.ok(existsSync(join(dir, 'data', 'art', 'aaaaaaaaaaaa.jpg')));
});

test('a picture is found by its tag with an index, not a scan of the table', () => {
  const real = openDb(join(dir, 'real'));
  const plan = (sql) => real.prepare('EXPLAIN QUERY PLAN ' + sql).all('x').map((r) => r.detail).join();
  assert.match(plan('SELECT path FROM art WHERE tag = ? LIMIT 1'), /SEARCH art USING (COVERING )?INDEX art_tag/);
  assert.match(plan('SELECT f.* FROM files f JOIN file_items i ON i.file = f.id WHERE i.iid = ? AND f.error IS NULL'), /SEARCH i USING (COVERING )?INDEX file_items_iid/);
  real.close();
});
