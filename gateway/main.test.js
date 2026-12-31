import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig, start } from './main.js';
import { FakeShip, until } from './testing/fake-ship.js';

const tmp = () => mkdtempSync(join(tmpdir(), 'kmain-'));

test('config is checked', () => {
  const ok = { ship: 'http://127.0.0.1:8080/', port: 0, host: '127.0.0.1', data: '~/kinora-x' };
  const c = parseConfig(ok);
  assert.equal(c.ship, 'http://127.0.0.1:8080');
  assert.ok(c.data.startsWith('/') && !c.data.includes('~'));
  assert.equal(c.tmdbKey, '');
  assert.equal(c.scanMinutes, 15);
  assert.equal(c.trustProxy, false);
  assert.equal(parseConfig({ ...ok, scanMinutes: 0 }).scanMinutes, 0);
  for (const ship of [undefined, '127.0.0.1:8080', 'localhost:8080']) assert.throws(() => parseConfig({ ...ok, ship }), /config\.ship must be/);
  for (const bad of [null, { ...ok, ship: 'ftp://x' }, { ...ok, ship: 'nope' }, { ...ok, port: -1 }, { ...ok, port: '80' },
    { ...ok, host: '' }, { ...ok, data: '' }, { ...ok, hosts: [1] }, { ...ok, hosts: ['films.example.com:8480'] }, { ...ok, hosts: ['https://films.example.com'] }, { ...ok, scanMinutes: -1 }, { ...ok, scanMinutes: 40_000 }, { ...ok, scanMinutes: Infinity }, { ...ok, scanMinutes: '5' }]) {
    assert.throws(() => parseConfig(bad));
  }
});

test('start serves the api, and stops cleanly', async (t) => {
  const fake = await FakeShip.start();
  t.after(() => fake.stop());
  const logs = [];
  const data = join(tmp(), 'data');
  const app = await start({ ship: fake.url, port: 0, host: '127.0.0.1', data }, { log: (m) => logs.push(m) });
  await once(app.server, 'listening');
  const base = `http://127.0.0.1:${app.server.address().port}`;
  await until(async () => (await (await fetch(`${base}/api/me`)).json()).state === 'login');
  const me = await (await fetch(`${base}/api/me`)).json();
  assert.deepEqual(me, { ship: '~fed', state: 'login' });

  const login = await fetch(`${base}/api/login`, {
    method: 'POST', headers: { 'x-kinora': '1', 'content-type': 'application/json' },
    body: JSON.stringify({ code: fake.code, name: 'test' }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.getSetCookie()[0].split(';')[0];
  assert.match(login.headers.getSetCookie()[0], /HttpOnly; SameSite=Strict/);
  await until(async () => (await (await fetch(`${base}/api/me`, { headers: { cookie } })).json()).state === 'ok');
  // the ship's own cookie never reaches a client
  const text = JSON.stringify(await (await fetch(`${base}/api/me`, { headers: { cookie } })).json());
  assert.ok(!text.includes('urbauth'));
  assert.ok(![...fake.sessions].some((s) => text.includes(s)));
  assert.equal(statSync(data).mode & 0o777, 0o700);
  await app.stop();
  assert.ok(!logs.join('\n').includes(fake.code));
  await assert.rejects(fetch(`${base}/api/me`));
});

test('the process stops on SIGTERM and refuses a bad config', async (t) => {
  const fake = await FakeShip.start();
  t.after(() => fake.stop());
  const dir = tmp();
  const cfg = join(dir, 'c.json');
  writeFileSync(cfg, JSON.stringify({ ship: fake.url, port: 0, host: '127.0.0.1', data: join(dir, 'data') }));
  const child = spawn(process.execPath, [new URL('./main.js', import.meta.url).pathname, cfg], { stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  child.stderr.on('data', (d) => (err += d));
  await until(() => err.includes('listening on'));
  child.kill('SIGTERM');
  const [code] = await once(child, 'exit');
  assert.equal(code, 0);

  writeFileSync(cfg, '{"ship":"nope"}');
  const bad = spawn(process.execPath, [new URL('./main.js', import.meta.url).pathname, cfg], { stdio: 'ignore' });
  assert.equal((await once(bad, 'exit'))[0], 1);
});

test('folders are scanned on a timer, only while the ship is up and never two at once', async (t) => {
  const fake = await FakeShip.start();
  t.after(() => fake.stop());
  const app = await start({ ship: fake.url, port: 0, host: '127.0.0.1', data: join(tmp(), 'data'), scanMinutes: 0.0005 }, { log() {} });
  t.after(() => app.stop());
  let calls = 0, running = false;
  app.ctx.scanner.scan = async () => { calls++; };
  app.ctx.scanner.status = () => ({ running });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(calls, 0); // the ship is not signed in
  await app.ctx.ship.login(fake.code);
  await until(() => calls >= 2);
  running = true;
  await new Promise((r) => setTimeout(r, 50));
  const n = calls;
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(calls, n);
});

const CLIP = join(homedir(), '.cache/kinora-fixtures/Movies/Glass Garden (2015)/Glass Garden (2015).mkv');
test('a series among films takes the limits that the owner put on its episodes', { skip: !existsSync(CLIP) }, async (t) => {
  const fake = await FakeShip.start(), dir = tmp(), d = fake.data;
  t.after(() => fake.stop());
  mkdirSync(join(dir, 'Lodgers'));
  for (const n of [1, 2]) copyFileSync(CLIP, join(dir, `Lodgers/Lodgers S01E0${n}.mkv`));
  const app = await start({ ship: fake.url, port: 0, host: '127.0.0.1', data: join(tmp(), 'data'), scanMinutes: 0 }, { log() {} });
  t.after(() => app.stop());
  await app.ctx.ship.login(fake.code);
  await until(() => app.ctx.mirror.up);
  app.ctx.db.prepare('INSERT INTO libraries VALUES (?, ?, ?)').run('films', 'Films', 'movie');
  app.ctx.db.prepare('INSERT INTO paths VALUES (?, ?)').run('films', dir);
  const of = (kind) => [...d.items.values()].filter((i) => i.lib === 'films' && i.kind === kind);
  await app.ctx.scanner.scan('films');
  assert.deepEqual([of('show').length, of('season').length, of('episode').length], [1, 1, 2]);
  const edit = (labels) => {
    const set = of('episode').map((i) => ({ ...i, labels }));
    for (const i of set) { d.edits[i.id] = { labels }; d.items.set(i.id, i); }
    fake.fact({ catalog: { rev: ++d.rev, libs: d.libs, set, del: [] } });
    return until(() => set.every((i) => app.ctx.mirror.item(`${fake.name}:${i.id}`).labels.length === labels.length));
  };
  await edit(['gore']);
  for (let n = 0; n < 2; n++) {
    await app.ctx.scanner.scan('films');
    assert.deepEqual([...of('show'), ...of('season')].map((i) => i.labels), [['gore'], ['gore']]);
  }
  await edit([]);
  await app.ctx.scanner.scan('films');
  assert.deepEqual([...of('show'), ...of('season')].map((i) => i.labels), [[], []]);

  // an edit reaches the show by itself
  for (const i of of('episode')) await app.ctx.ship.poke({ edit: { iid: i.id, edit: { labels: ['war'], rating: null } } });
  await until(() => [...of('show'), ...of('season')].every((i) => i.labels.includes('war')), 10_000);

  // no limits are safe for these, so the series is hidden, but not from the owner, who has to put it right
  d.profiles.kid = { name: 'Kid', color: '#336699', limits: { block: ['x'] } };
  d.edits[of('show')[0].id] = { labels: ['x'] };
  const set = [...of('show').map((i) => ({ ...i, labels: ['x'] })), ...of('episode').map((i, n) => ({ ...i, labels: [`only${n}`] }))];
  for (const i of set) { d.edits[i.id] = { labels: i.labels }; d.items.set(i.id, i); }
  fake.fact({ catalog: { rev: ++d.rev, libs: d.libs, set, del: [] } });
  fake.fact({ profiles: { rev: ++d.rev } });
  await until(() => app.ctx.mirror.item(`${fake.name}:${of('show')[0].id}`).labels.length && app.ctx.mirror.profiles().kid);
  await app.ctx.scanner.scan('films');
  assert.ok(!d.items.has(of('show')[0].parent));
  const ids = [...of('show'), ...of('season'), ...of('episode')].map((i) => `${fake.name}:${i.id}`);
  const [mine, theirs] = await Promise.all(['owner', 'kid'].map((p) => app.ctx.mirror.visible(p)));
  assert.equal(ids.length, 4);
  for (const i of ids) assert.deepEqual([mine.has(i), theirs.has(i)], [true, false]);
});
