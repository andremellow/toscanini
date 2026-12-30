// The database everything lives in: one SQLite file, one record per thing (a flow, an agent, a project).
//
// Each record carries its own version, the time it changed and a mark when it was deleted, and nothing is ever
// dropped from the table. Beside them are the notes of sync.mjs: what it last saw of each thing in the shared copy.

import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "libsql";

export function openRecords(path) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  // First, so that everything after it waits: the command line and Studio may write, open or close the file at the same time.
  db.pragma("busy_timeout = 5000");
  // Only here SQLite may refuse without waiting, when two processes make the same new file, so we wait and try again.
  for (const end = Date.now() + 5000; ;) {
    try { db.pragma("journal_mode = WAL"); break; } catch (error) { if (!error.code?.startsWith("SQLITE_BUSY") || Date.now() > end) throw error; }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  }
  db.exec(`CREATE TABLE IF NOT EXISTS records (
    kind TEXT NOT NULL, id TEXT NOT NULL, parent TEXT NOT NULL DEFAULT '', rev INTEGER NOT NULL,
    updated_at TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, body TEXT NOT NULL, PRIMARY KEY (kind, id));
    DROP INDEX IF EXISTS records_parent;
    CREATE INDEX IF NOT EXISTS records_under ON records (kind, parent, deleted, id);
    CREATE TABLE IF NOT EXISTS marks (kind TEXT NOT NULL, id TEXT NOT NULL, seq INTEGER NOT NULL, mark TEXT NOT NULL, PRIMARY KEY (kind, id));
    CREATE TABLE IF NOT EXISTS run_marks (kind TEXT NOT NULL, id TEXT NOT NULL, seq INTEGER NOT NULL, mark TEXT NOT NULL, PRIMARY KEY (kind, id));
    CREATE TABLE IF NOT EXISTS words (kind TEXT NOT NULL, project TEXT NOT NULL, name TEXT NOT NULL, own INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (kind, project, name));
    CREATE TABLE IF NOT EXISTS notes (name TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  const one = db.prepare("SELECT * FROM records WHERE kind = ? AND id = ?");
  const all = db.prepare("SELECT * FROM records WHERE kind = ? AND deleted = 0 ORDER BY id");
  const under = db.prepare("SELECT * FROM records WHERE kind = ? AND parent = ? AND deleted = 0 ORDER BY id");
  const save = db.prepare("INSERT OR REPLACE INTO records (kind, id, parent, rev, updated_at, deleted, body) VALUES (?, ?, ?, ?, ?, ?, ?)");
  // An earlier version may use the same file, such as the Mac app. It deletes from the account whatever has a mark and is of a kind it
  // does not know, so the marks of the newer kinds are apart, where it does not look.
  const marksIn = (table) => ({ one: db.prepare(`SELECT seq, mark FROM ${table} WHERE kind = ? AND id = ?`), all: db.prepare(`SELECT * FROM ${table}`), save: db.prepare(`INSERT OR REPLACE INTO ${table} (kind, id, seq, mark) VALUES (?, ?, ?, ?)`) });
  const first = marksIn("marks"), later = marksIn("run_marks"), marksOf = (kind) => (kind === "run" || kind === "miss" ? later : first);
  const note = db.prepare("SELECT value FROM notes WHERE name = ?"), saveNote = db.prepare("INSERT OR REPLACE INTO notes (name, value) VALUES (?, ?)");
  const deletedAt = db.prepare("SELECT * FROM records WHERE kind = ? AND deleted = 1 AND updated_at = ?");
  const removed = db.prepare("SELECT * FROM records WHERE kind = ? AND deleted = 1");
  // The texts of what ran are only here: nothing that arrives writes in this table, and an earlier version does not know it.
  const words = { one: db.prepare("SELECT own, body FROM words WHERE kind = ? AND project = ? AND name = ?"), all: db.prepare("SELECT * FROM words WHERE kind = ?"), save: db.prepare("INSERT OR REPLACE INTO words (kind, project, name, own, body) VALUES (?, ?, ?, ?, ?)"), drop: db.prepare("DELETE FROM words WHERE kind = ? AND project = ? AND name = ?") };
  const wordsIn = (row) => ({ project: row.project, name: row.name, own: !!row.own, body: JSON.parse(row.body) });
  let written = 0, most = Infinity, moment = "";
  const now = () => moment || new Date().toISOString();
  const read = (row) => ({ id: row.id, parent: row.parent, rev: row.rev, updatedAt: row.updated_at, body: JSON.parse(row.body) });

  const records = {
    get: (kind, id) => { const row = one.get(kind, id); return row && !row.deleted ? read(row) : null; },
    /** Also true for something deleted, so an id is never used again. */
    known: (kind, id) => !!one.get(kind, id),
    /** Also when it was deleted, as it was then. */
    last: (kind, id) => { const row = one.get(kind, id); return row ? read(row) : null; },
    /** What was deleted together with something, at the same time. */
    deletedAt: (kind, time) => deletedAt.all(kind, time).map(read),
    /** Everything of a kind that was deleted, as it was then. */
    gone: (kind) => removed.all(kind).map(read),
    list: (kind, parent) => (parent === undefined ? all.all(kind) : under.all(kind, parent)).map(read),
    /** Writes only what is different. Returns the version the record has now. */
    put(kind, id, body, parent = "") {
      const row = one.get(kind, id), text = JSON.stringify(body);
      if (row && !row.deleted && row.body === text && row.parent === parent) return row.rev;
      if ((written += text.length) > most) throw new Error("This change is too big to save here");
      const rev = (row?.rev ?? 0) + 1;
      save.run(kind, id, parent, rev, now(), 0, text);
      return rev;
    },
    /** `at` is when it was deleted in the place where the person did it. */
    remove(kind, id, at = now()) {
      const row = one.get(kind, id);
      if (row && !row.deleted) save.run(kind, id, row.parent, row.rev + 1, at, 1, row.body);
    },
    mark: (kind, id) => marksOf(kind).one.get(kind, id) ?? null,
    marks: () => [...first.all.all(), ...later.all.all()],
    setMark: (kind, id, seq, value) => { marksOf(kind).save.run(kind, id, seq, value); },
    forgetMarks: () => { db.exec("DELETE FROM marks; DELETE FROM run_marks"); },
    forgetRunMarks: () => { db.exec("DELETE FROM run_marks"); },
    /** `own` is true for what ran, or was told, on this computer. */
    words: (kind, project, name) => { const row = words.one.get(kind, project, name); return row ? wordsIn({ ...row, project, name }) : null; },
    allWords: (kind) => words.all.all(kind).map(wordsIn),
    setWords: (kind, project, name, own, body) => { words.save.run(kind, project, name, own ? 1 : 0, JSON.stringify(body)); },
    dropWords: (kind, project, name) => { words.drop.run(kind, project, name); },
    note: (name) => note.get(name)?.value ?? null,
    setNote: (name, value) => { saveNote.run(name, value); },
    /** All of it or none of it. IMMEDIATE takes the write lock before the first read, so a version check inside holds.
        With `limit`, it stops when it writes more than that. All of it has the same time. */
    together(work, limit = Infinity) {
      db.exec("BEGIN IMMEDIATE");
      written = 0; most = limit; moment = new Date().toISOString();
      try { const result = work(); db.exec("COMMIT"); return result; } catch (error) { db.exec("ROLLBACK"); throw error; } finally { moment = ""; }
    },
    close: () => db.close(),
  };
  return records;
}
