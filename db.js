import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { questionPool } from "./question-pool.js";
import { resolveBibleReference } from "./bible-reference.js";
import { parseBibleReference } from "./src/bible.js";
import { stripPastorNote } from "./explanation-text.js";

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
  applyMigration(database, "021_bible_explain", "021_bible_explain.sql");
  applyMigration(database, "022_explain_quota", "022_explain_quota.sql");
  applyMigration(database, "023_game_engine", "023_game_engine.sql");
  applyMigration(database, "024_devotion_journeys", "024_devotion_journeys.sql");
  applyMigration(database, "025_teams", "025_teams.sql");
  prepareExplanations(database);
}

function placeOf(reference) {
  try {
    const passage = resolveBibleReference(reference);
    const parsed = parseBibleReference(passage.reference)[0];
    if (!parsed?.verse) return null;
    return { book: parsed.index, chapter: parsed.chapter, verse: parsed.verse, verse_end: parsed.end || parsed.verse };
  } catch {
    return null;
  }
}

/** Fills book, chapter, and verse on older rows and removes the pastor sentence. Rows are kept. */
export function prepareExplanations(database = getDb()) {
  const rows = database.prepare("SELECT reference_key, reference, explanation, book FROM verse_explanations").all();
  const place = database.prepare(
    "UPDATE verse_explanations SET book = ?, chapter = ?, verse = ?, verse_end = ? WHERE reference_key = ?"
  );
  const clean = database.prepare("UPDATE verse_explanations SET explanation = ?, updated_at = ? WHERE reference_key = ?");
  const now = new Date().toISOString();
  for (const row of rows) {
    if (row.book == null) {
      const found = placeOf(row.reference);
      if (found) place.run(found.book, found.chapter, found.verse, found.verse_end, row.reference_key);
    }
    const text = stripPastorNote(row.explanation);
    if (text && text !== row.explanation) clean.run(text, now, row.reference_key);
  }
  const readings = database.prepare("SELECT id, explanation FROM daily_readings WHERE explanation != ''").all();
  const cleanReading = database.prepare("UPDATE daily_readings SET explanation = ?, updated_at = ? WHERE id = ?");
  for (const row of readings) {
    const text = stripPastorNote(row.explanation);
    if (text && text !== row.explanation) cleanReading.run(text, now, row.id);
  }
  database.exec(`CREATE UNIQUE INDEX IF NOT EXISTS verse_explanations_one_place
    ON verse_explanations (book, chapter, verse, verse_end)
    WHERE book IS NOT NULL`);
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
