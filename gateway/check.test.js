import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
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

test('a config that others can read, with a TMDB key, is warned about', async () => {
  const c = { ship: 'http://127.0.0.1:1', port: 1, host: 'x', data: dir, tmdbKey: 'k' };
  const f = conf(c, 'open.json');
  chmodSync(f, 0o644);
  assert.match(text(await check(f), 'warn'), /chmod 600/);
  chmodSync(f, 0o600);
  assert.doesNotMatch(text(await check(f), 'warn'), /chmod/);
  const g = conf({ ...c, tmdbKey: undefined }, 'nokey.json');
  chmodSync(g, 0o644);
  assert.doesNotMatch(text(await check(g), 'warn'), /chmod/);
});

test('little free disk is a warning, and plenty is not', async () => {
  const f = conf({ ship: 'http://127.0.0.1:1', port: 1, host: 'x', data: dir });
  const gib = (n) => () => ({ bavail: n, bsize: 2 ** 30 });
  assert.match(text(await check(f, { statfs: gib(5) }), 'warn'), /5 GiB free.*20 GiB/);
  assert.doesNotMatch(text(await check(f, { statfs: gib(500) }), 'warn'), /GiB/);
  assert.match(text(await check(f, { statfs: gib(500) }), 'ok'), /500 GiB free/);
});

// a ship that answers the three routes with the codes it is given
async function ship(t, { scry = 200, blob = 200 } = {}) {
  const s = createServer((q, r) => {
    r.statusCode = q.url === '/~/host' ? 200 : q.url.startsWith('/~/scry/') ? scry : blob;
    r.end(q.url === '/~/host' ? '~zod' : '{}');
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  t.after(() => s.close());
  const data = mkdtempSync(join(dir, 'data-'));
  const db = new DatabaseSync(join(data, 'kinora.db'));
  db.exec("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); INSERT INTO settings VALUES ('ship.cookie', 'urbauth=1')");
  db.close();
  return conf({ ship: `http://127.0.0.1:${s.address().port}`, port: 1, host: 'x', data }, `s${s.address().port}.json`);
}

test('the ship answers with each code the check tells apart', async (t) => {
  const warn = async (o) => text(await check(await ship(t, o)), 'warn');
  const all = async (o) => (await check(await ship(t, o))).map((x) => `${x.level} ${x.text}`).join('\n');
  assert.match(await warn({ scry: 403 }), /not signed in/);
  assert.match(await warn({ scry: 302 }), /not signed in/);
  assert.match(await all({ scry: 404 }), /bad The %kinora agent does not run on ~zod/);
  assert.match(await all(), /ok The ship can stream/);
  assert.match(await warn({ blob: 503 }), /without --blob-wire/);
  assert.match(await warn({ blob: 404 }), /does not run the blob Vere/);
  assert.doesNotMatch(await warn(), /blob|signed/);
});

test('an ffmpeg without libx264 is missing, and one without zscale is a warning', async () => {
  const bin = mkdtempSync(join(dir, 'bin-'));
  const tool = (name, body) => { writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`); chmodSync(join(bin, name), 0o755); };
  tool('ffprobe', 'echo ffprobe');
  tool('ffmpeg', 'case "$2" in -encoders) echo " V..... libx265 x";; -filters) echo " scale";; esac');
  const f = conf({ ship: 'http://127.0.0.1:1', port: 1, host: 'x', data: dir });
  const out = await check(f, { path: bin });
  assert.match(text(out, 'bad'), /cannot make libx264 or aac/);
  assert.match(text(out, 'warn'), /no zscale/);
  tool('ffmpeg', 'case "$2" in -encoders) echo " V..... libx264 x"; echo " A..... aac x";; -filters) echo " zscale x";; esac');
  const ok = await check(f, { path: bin });
  assert.doesNotMatch(text(ok, 'bad'), /ffmpeg|libx264/);
  assert.doesNotMatch(text(ok, 'warn'), /zscale/);
  assert.ok(ok.some((x) => x.level === 'ok' && x.text === 'ffmpeg'));
});

test('the command exits 1 when something is missing, 0 when not, 2 without a file', async (t) => {
  const run = (...a) => spawnSync(process.execPath, [new URL('./check.js', import.meta.url).pathname, ...a], { encoding: 'utf8', env: { ...process.env, PATH: process.env.PATH } });
  const bad = run(join(dir, 'none.json'));
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /^MISSING .*no such file/m);
  assert.equal(run().status, 2);
  // with only a warning left it still exits 0
  const f = await ship(t, { scry: 403 });
  const r = run(f);
  if (r.stdout.includes('MISSING')) return; // a machine without a built client or ffmpeg: nothing more to show
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^note .*not signed in/m);
});
