// The schema of docs/BUILD.md, for tests that run without db.js.
import { DatabaseSync } from 'node:sqlite';

export function testDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE libraries (lid TEXT PRIMARY KEY, name TEXT, kind TEXT);
    CREATE TABLE paths (lid TEXT, path TEXT, PRIMARY KEY (lid, path));
    CREATE TABLE files (id INTEGER PRIMARY KEY, lid TEXT, path TEXT UNIQUE, size INTEGER, mtime INTEGER,
      info TEXT, keyframes TEXT, subs TEXT, error TEXT, seen INTEGER);
    CREATE TABLE file_items (file INTEGER, iid TEXT, PRIMARY KEY (file, iid));
    CREATE TABLE pushed (iid TEXT PRIMARY KEY, lid TEXT, hash TEXT, key TEXT);
    CREATE TABLE art (iid TEXT, kind TEXT, tag TEXT, path TEXT, PRIMARY KEY (iid, kind));
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE added (iid TEXT PRIMARY KEY, lid TEXT, at INTEGER, gone INTEGER);
    CREATE TABLE intros (file INTEGER PRIMARY KEY, size INTEGER, mtime INTEGER, state TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0,
      at INTEGER, fp BLOB, sig TEXT, start INTEGER, end INTEGER);
    CREATE TABLE titles (iid TEXT PRIMARY KEY, tmdb INTEGER, picked INTEGER NOT NULL DEFAULT 0);
  `);
  return db;
}
