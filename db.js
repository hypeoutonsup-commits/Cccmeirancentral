import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { questionPool } from "./question-pool.js";

const root = path.dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.SQLITE_PATH || path.join(root, "data", "parish.sqlite");

let db;

export function getDb() {
  if (db) return db;
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  db = new DatabaseSync(dbPath);
  db.function("ccc_question_pool", (id, share) => questionPool(id, share ?? 25));
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA journal_mode = WAL");
  migrate(db);
  return db;
}

function applyMigration(database, id, fileName) {
  const applied = database.prepare("SELECT id FROM schema_migrations WHERE id = ?").get(id);
  if (applied) return;
  const sql = fs.readFileSync(path.join(root, "migrations", fileName), "utf8");
  database.exec("BEGIN");
  try {
    database.exec(sql);
    database.prepare("INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)").run(
      id,
      new Date().toISOString()
    );
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

function migrate(database) {
  database.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    id TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
  )`);
  applyMigration(database, "001_init", "001_init.sql");
  applyMigration(database, "002_part2", "002_part2.sql");
  applyMigration(database, "003_announcements", "003_announcements.sql");
  applyMigration(database, "004_roles_notifications", "004_roles_notifications.sql");
  applyMigration(database, "005_play_worldwide", "005_play_worldwide.sql");
  applyMigration(database, "006_continuation_b", "006_continuation_b.sql");
  applyMigration(database, "007_hymn_search", "007_hymn_search.sql");
  applyMigration(database, "008_continuation_d", "008_continuation_d.sql");
  applyMigration(database, "009_continuation_e", "009_continuation_e.sql");
  applyMigration(database, "010_continuation_f", "010_continuation_f.sql");
  applyMigration(database, "011_youtube_search_most_loved", "011_youtube_search_most_loved.sql");
  applyMigration(database, "012_celestial_about_full", "012_celestial_about_full.sql");
  applyMigration(database, "013_celestial_about_sections", "013_celestial_about_sections.sql");
  applyMigration(database, "014_manual_payments", "014_manual_payments.sql");
  applyMigration(database, "015_sponsor_strip", "015_sponsor_strip.sql");
  applyMigration(database, "016_offline_daily_commit", "016_offline_daily_commit.sql");
  applyMigration(database, "017_offline_practice", "017_offline_practice.sql");
  applyMigration(database, "018_explanations_daily_readings", "018_explanations_daily_readings.sql");
  applyMigration(database, "019_explanation_jobs", "019_explanation_jobs.sql");
  applyMigration(database, "020_part7", "020_part7.sql");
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
