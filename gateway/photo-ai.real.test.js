// Runs the real model over pictures. Skipped unless KINORA_PHOTO_AI_REAL is set to a folder of pictures, and
// KINORA_PHOTO_AI_VENV and KINORA_PHOTO_AI_MODEL name the venv and the model folder that scripts/photo-ai.sh makes.
//   KINORA_PHOTO_AI_REAL=/tmp/kai/pics KINORA_PHOTO_AI_VENV=/tmp/kai/v KINORA_PHOTO_AI_MODEL=~/.cache/kinora-siglip2 \
//     scripts/gateway-tests.sh photo-ai.real.test.js
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { margin } from './photo-good.js';
import { Photos } from './photos.js';

const { KINORA_PHOTO_AI_REAL: pics, KINORA_PHOTO_AI_VENV: venv, KINORA_PHOTO_AI_MODEL: model } = process.env;

test('the real model reads real pictures, finds by words and tells good from bad', { skip: !(pics && venv && model) && 'no KINORA_PHOTO_AI_* set', timeout: 600_000 }, async () => {
  const data = mkdtempSync(join(tmpdir(), 'real-')), root = mkdtempSync(join(tmpdir(), 'real-pics-'));
  mkdirSync(join(data, 'ai'));
  symlinkSync(venv, join(data, 'ai/venv')); symlinkSync(model, join(data, 'ai/model'));
  cpSync(pics, root, { recursive: true });
  const p = new Photos({ dir: data, profiles: () => ({ owner: { owner: true } }), work: { first: 0, poll: 50 } });
  p.start();
  try {
    await p.save(null, { name: 'Real', paths: [root] });
    await p.work.settled();
    const n = readdirSync(root).length;
    const st = p.db.prepare('SELECT count(*) AS n, count(vec) AS v FROM photos WHERE w IS NOT NULL').get();
    assert.deepEqual([st.n, st.v], [n, n], 'every picture is made and read');
    const g = p.work.guide();
    assert.ok(g, 'the guide is made');
    const rows = p.db.prepare('SELECT name, vec, best FROM photos ORDER BY name').all();
    console.log('margins of the 480 pixel int8 vectors:', rows.map((r) => margin(r.vec, g).toFixed(4)).join(' '));
    console.log('best:', rows.map((r) => r.best).join(''));
    const OWN = { pid: 'owner', owner: true };
    const find = (q) => p.list(OWN, { q, sort: 'taken', dir: 'desc', offset: 0, limit: 100 });
    const words = ['landscape', 'dog', 'people', 'food', 'a spaceship'];
    const got = {};
    for (const w of words) got[w] = (await find(w)).total;
    console.log('found by words:', JSON.stringify(got));
    assert.equal((await find('people')).ai, true);
    assert.ok(Math.max(...words.slice(0, 4).map((w) => got[w])) > got['a spaceship'], 'real words find more than a thing that is in no picture');
  } finally {
    await p.stop(); p.close();
    rmSync(data, { recursive: true, force: true }); rmSync(root, { recursive: true, force: true });
  }
});
