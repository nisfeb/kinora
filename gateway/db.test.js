import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDb } from './db.js';

const tmp = () => join(mkdtempSync(join(tmpdir(), 'kdb-')), 'data');

test('creates a private directory and file with the schema', () => {
  const dir = tmp();
  const db = openDb(dir);
  db.prepare("INSERT INTO settings VALUES ('a', 'b')").run();
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  for (const f of readdirSync(dir)) assert.equal(statSync(join(dir, f)).mode & 0o777, 0o600, f);
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
  for (const t of ['libraries', 'paths', 'files', 'file_items', 'pushed', 'art', 'devices', 'pins', 'settings', 'tmdb', 'titles', 'reports']) {
    assert.ok(tables.includes(t), t);
  }
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 10);
  db.close();
});

test('reopening keeps data and tightens a loose directory', async () => {
  const dir = tmp();
  openDb(dir).prepare("INSERT INTO settings VALUES ('a', 'b')").run();
  const { chmodSync } = await import('node:fs');
  chmodSync(dir, 0o755);
  const db = openDb(dir);
  assert.equal(db.prepare("SELECT value FROM settings WHERE key='a'").get().value, 'b');
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  db.close();
});

test('refuses a database from a newer version', () => {
  const dir = tmp();
  openDb(dir).close();
  const raw = new DatabaseSync(join(dir, 'kinora.db'));
  raw.exec('PRAGMA user_version = 99');
  raw.close();
  assert.throws(() => openDb(dir), /newer kinora/);

  // the unit must not try again for ever, but it must after any other failure
  const config = join(dir, 'config.json');
  const run = (c) => {
    writeFileSync(config, JSON.stringify({ ship: 'http://127.0.0.1:1', port: 0, host: '127.0.0.1', ...c }));
    return spawnSync(process.execPath, [new URL('main.js', import.meta.url).pathname, config], { timeout: 20_000 }).status;
  };
  assert.equal(run({ data: dir }), 78);
  assert.equal(run({ data: '/proc/none' }), 1);
  assert.match(readFileSync(new URL('../install/kinora.service', import.meta.url), 'utf8'), /^RestartPreventExitStatus=78$/m);
});

test('the first-seen column is added to an older database, filled from the file time', () => {
  const dir = tmp();
  const db = openDb(dir);
  db.exec('ALTER TABLE files DROP COLUMN seen; DROP TABLE tmdb; DROP TABLE added; DROP TABLE titles; DROP TABLE intros; DROP TABLE reports; ALTER TABLE pushed DROP COLUMN key; PRAGMA user_version = 2');
  db.prepare("INSERT INTO files (lid, path, size, mtime) VALUES ('l', '/a', 1, 1234)").run();
  db.close();
  const again = openDb(dir);
  assert.equal(again.prepare('PRAGMA user_version').get().user_version, 10);
  assert.equal(again.prepare("SELECT seen FROM files WHERE path = '/a'").get().seen, 1234);
  again.close();
});

test('a database of schema 7 keeps its rows and gets the table of matched titles', () => {
  const dir = tmp();
  const db = openDb(dir);
  db.exec("DROP TABLE titles; DROP TABLE intros; DROP TABLE reports; PRAGMA user_version = 7; INSERT INTO pushed (iid, lid, hash) VALUES ('film0001a', 'movies', 'h')");
  db.close();
  const again = openDb(dir);
  assert.equal(again.prepare('SELECT hash FROM pushed').get().hash, 'h');
  again.exec("INSERT INTO titles (iid, tmdb) VALUES ('film0001a', 2907)");
  assert.deepEqual({ ...again.prepare('SELECT * FROM titles WHERE tmdb = 2907').get() }, { iid: 'film0001a', tmdb: 2907, picked: 0 });
  again.close();
});

test('a database of schema 8 gets the table of intros', () => {
  const dir = tmp();
  const db = openDb(dir);
  db.exec('DROP TABLE intros; DROP TABLE reports; PRAGMA user_version = 8');
  db.close();
  const again = openDb(dir);
  assert.equal(again.prepare('SELECT count(*) AS n FROM intros').get().n, 0);
  again.close();
});

test('a database of schema 9 gets the table of reports', () => {
  const dir = tmp();
  const db = openDb(dir);
  db.exec('DROP TABLE reports; PRAGMA user_version = 9');
  db.close();
  const again = openDb(dir);
  again.exec("INSERT INTO reports (iid, who, at) VALUES ('film0001a', 'Juniper', 1)");
  assert.equal(again.prepare('SELECT who FROM reports').get().who, 'Juniper');
  again.close();
});
