import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.SQLITE_PATH || path.join(root, "data", "parish.sqlite");

let db;

export function getDb() {
  if (db) return db;
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  db = new DatabaseSync(dbPath);
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA journal_mode = WAL");
  migrate(db);
  return db;
}

function migrate(database) {
  database.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    id TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
  )`);
  const applied = database.prepare("SELECT id FROM schema_migrations WHERE id = ?").get("001_init");
  if (applied) return;
  const sql = fs.readFileSync(path.join(root, "migrations", "001_init.sql"), "utf8");
  database.exec("BEGIN");
  try {
    database.exec(sql);
    database.prepare("INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)").run(
      "001_init",
      new Date().toISOString()
    );
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

export function withTransaction(fn) {
  const database = getDb();
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = fn(database);
    database.exec("COMMIT");
    return result;
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

export function reviewInflatedStreaks() {
  return getDb()
    .prepare(
      "SELECT id, display_name, streak_current, streak_longest, total_commits FROM users WHERE streak_current > 1 ORDER BY streak_current DESC"
    )
    .all();
}
