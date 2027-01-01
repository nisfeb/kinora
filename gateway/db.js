import { DatabaseSync } from 'node:sqlite';
import { chmodSync, closeSync, mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';

// One entry per schema version. Append, never edit. The file holds the ship's
// session cookie and the PIN hashes, so it is private to this user.
const steps = [`
  CREATE TABLE libraries (lid TEXT PRIMARY KEY, name TEXT, kind TEXT);
  CREATE TABLE paths (lid TEXT, path TEXT, PRIMARY KEY (lid, path));
  CREATE TABLE files (id INTEGER PRIMARY KEY, lid TEXT, path TEXT UNIQUE, size INTEGER, mtime INTEGER,
                      info TEXT, keyframes TEXT, subs TEXT, error TEXT);
  CREATE TABLE file_items (file INTEGER, iid TEXT, PRIMARY KEY (file, iid));
  CREATE TABLE pushed (iid TEXT PRIMARY KEY, lid TEXT, hash TEXT);
  CREATE TABLE art (iid TEXT, kind TEXT, tag TEXT, path TEXT, PRIMARY KEY (iid, kind));
  CREATE TABLE devices (id TEXT PRIMARY KEY, token TEXT UNIQUE, name TEXT, owner INTEGER,
                        profiles TEXT, profile TEXT, created INTEGER, seen INTEGER);
  CREATE TABLE pins (pid TEXT PRIMARY KEY, hash TEXT, tries INTEGER, until INTEGER);
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
`, `
  CREATE TABLE blobs (root TEXT PRIMARY KEY, until INTEGER);
`, `
  ALTER TABLE files ADD COLUMN seen INTEGER;
  UPDATE files SET seen = mtime;
`, `
  CREATE TABLE tmdb (key TEXT PRIMARY KEY, at INTEGER, data TEXT);
`, `
  CREATE TABLE added (iid TEXT PRIMARY KEY, lid TEXT, at INTEGER, gone INTEGER);
`, `
  CREATE INDEX IF NOT EXISTS art_tag ON art (tag);
  CREATE INDEX IF NOT EXISTS file_items_iid ON file_items (iid);
`, `
  ALTER TABLE pushed ADD COLUMN key TEXT;
`, `
  CREATE TABLE titles (iid TEXT PRIMARY KEY, tmdb INTEGER, picked INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX titles_tmdb ON titles (tmdb);
`, `
  CREATE TABLE intros (file INTEGER PRIMARY KEY, size INTEGER, mtime INTEGER, state TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0,
                       at INTEGER, fp BLOB, sig TEXT, start INTEGER, end INTEGER);
`, `
  CREATE TABLE reports (iid TEXT PRIMARY KEY, who TEXT, at INTEGER);
`];

export const openDb = (dir) => openFile(dir, 'kinora.db', steps);

// A private SQLite file of its own, brought to the last of its steps. photos.js keeps its own.
export function openFile(dir, name, steps) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const file = join(dir, name);
  closeSync(openSync(file, 'a', 0o600));
  chmodSync(file, 0o600);
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000');
  let v = db.prepare('PRAGMA user_version').get().user_version;
  if (v > steps.length) {
    db.close();
    // main.js exits with this code, and install/kinora.service does not restart on it
    throw Object.assign(new Error(`${file} was made by a newer kinora (schema ${v})`), { exitCode: 78 });
  }
  for (; v < steps.length; v++) {
    db.exec('BEGIN');
    try {
      db.exec(steps[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  return db;
}
