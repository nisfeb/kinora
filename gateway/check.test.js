import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { check } from './check.js';
import { rig } from './testing/rig.js';

const dir = mkdtempSync(join(tmpdir(), 'kcheck-'));
const conf = (o, name = 'c.json') => { const f = join(dir, name); writeFileSync(f, typeof o === 'string' ? o : JSON.stringify(o)); return f; };
const text = (out, level) => out.filter((x) => x.level === level).map((x) => x.text).join('\n');

test('it names what is missing', async () => {
  const out = await check(join(dir, 'none.json'), { path: '/nonexistent', dist: join(dir, 'none') });
  for (const what of [/ffmpeg was not found/, /ffprobe was not found/, /client is not built/, /no such file/]) assert.match(text(out, 'bad'), what);
  assert.match(text(await check(conf({ ship: 'http://127.0.0.1:1', port: 1, host: 'x', data: dir })), 'bad'), /No ship answers/);
});

test('a broken config is not quoted, since it may hold a key', async () => {
  const out = await check(conf('{"tmdbKey":"sekrit" oops'));
  assert.match(text(out, 'bad'), /not valid JSON/);
  assert.ok(!JSON.stringify(out).includes('sekrit'));
});

test('it says to sign in when there is no session', async (t) => {
  const { fake } = await rig(t);
  const out = await check(conf({ ship: fake.url, port: 8480, host: 'x', data: join(dir, 'new') }));
  assert.match(text(out, 'ok'), /The ship ~fed/);
  assert.match(text(out, 'warn'), /not signed in/);
});
