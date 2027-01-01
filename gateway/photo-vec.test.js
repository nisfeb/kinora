import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as nap } from 'node:timers/promises';
import { DIM, Vec } from './photo-vec.js';
import { spot } from './testing/photo-ai-stub.js';

const STUB = new URL('./testing/photo-ai-stub.js', import.meta.url).pathname;
const tmp = () => mkdtempSync(join(tmpdir(), 'pvec-'));
const vec = (mode, more = {}, file) => new Vec({ dir: tmp(), cmd: [process.execPath, STUB, mode, ...(file ? [file] : [])], rest: 150, wait: { image: 300, text: 300, load: 300 }, ...more });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('a text and a picture give a vector of 768 bytes', async (t) => {
  const v = vec('ok');
  t.after(() => v.stop());
  const a = await v.ask({ text: 'Two Cats' });
  assert.equal(a.length, DIM);
  assert.equal(new Int8Array(a.buffer, a.byteOffset, DIM)[spot('two cats')], 127);
  const r = await v.ask({ image: STUB });
  assert.deepEqual([r.vec.length, r.lewd], [DIM, 0]);
});

test('a crash fails what waits and the AI rests, with no start storm', async (t) => {
  const pids = join(tmp(), 'pids');
  writeFileSync(pids, '');
  const v = vec('crash', {}, pids);
  t.after(() => v.stop());
  const all = await Promise.allSettled([v.ask({ text: 'a' }), v.ask({ text: 'b' }), v.ask({ text: 'c' })]);
  assert.deepEqual(all.map((r) => r.status), ['rejected', 'rejected', 'rejected']);
  assert.equal(v.state(), 'failed');
  for (let i = 0; i < 20; i++) await v.ask({ text: 'x' }).catch(() => {});
  assert.equal(readFileSync(pids, 'utf8').trim().split('\n').length, 1, 'one start only');
  await nap(200);
  assert.equal(v.state(), 'on', 'it may be asked again after the rest');
});

test('a process that died is started again after the rest', async (t) => {
  const mark = join(tmp(), 'mark');
  const v = vec('crash-once', {}, mark);
  t.after(() => v.stop());
  await assert.rejects(v.ask({ text: 'a' }));
  await nap(200);
  assert.equal((await v.ask({ text: 'a' })).length, DIM);
});

test('a hang is cut off, the process is killed, and the AI rests', async (t) => {
  const pids = join(tmp(), 'pids');
  writeFileSync(pids, '');
  const v = vec('hang', {}, pids);
  t.after(() => v.stop());
  await assert.rejects(v.ask({ text: 'a' }), /in time/);
  assert.equal(v.state(), 'failed');
  await nap(50);
  const pid = Number(readFileSync(pids, 'utf8').trim());
  assert.ok(!alive(pid), 'the hung process is gone');
});

for (const mode of ['garbage', 'wrong-n', 'short']) {
  test(`${mode} on stdout is a failure of the process`, async (t) => {
    const v = vec(mode);
    t.after(() => v.stop());
    await assert.rejects(v.ask({ text: 'a' }), /not its own/);
    assert.equal(v.state(), 'failed');
  });
}

test('an error for one picture fails only that picture', async (t) => {
  const v = vec('error');
  t.after(() => v.stop());
  await assert.rejects(v.ask({ image: STUB }), (e) => e.picture === true);
  assert.equal(v.state(), 'on');
  assert.equal((await v.ask({ text: 'a' })).length, DIM);
});

test('stop while it works fails the wait and kills the process', async () => {
  const pids = join(tmp(), 'pids');
  writeFileSync(pids, '');
  const v = vec('hang', { wait: { image: 5000, text: 5000, load: 5000 } }, pids);
  const p = v.ask({ text: 'a' });
  await nap(200);
  v.stop();
  await assert.rejects(p, /stopped/);
  await nap(50);
  assert.ok(!alive(Number(readFileSync(pids, 'utf8').trim())));
  await assert.rejects(v.ask({ text: 'b' }), /stopped/);
});

test('an idle process is ended, and started again when needed', async (t) => {
  const pids = join(tmp(), 'pids');
  writeFileSync(pids, '');
  const v = vec('ok', { idle: 60 }, pids);
  t.after(() => v.stop());
  await v.ask({ text: 'a' });
  const first = Number(readFileSync(pids, 'utf8').trim());
  await nap(200);
  assert.ok(!alive(first));
  await v.ask({ text: 'a' });
  assert.equal(readFileSync(pids, 'utf8').trim().split('\n').length, 2);
});

test('without the files and the script the AI is off', () => {
  assert.equal(new Vec({ dir: tmp() }).state(), 'off');
  assert.ok(!existsSync(join(tmp(), 'ai')));
});
