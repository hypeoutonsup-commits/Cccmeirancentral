import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { questionPool } from "./question-pool.js";
import { resolveBibleReference } from "./bible-reference.js";
import { parseBibleReference } from "./src/bible.js";
import { stripPastorNote } from "./explanation-text.js";

const root = path.dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.SQLITE_PATH || process.env.DATABASE_PATH || path.join(root, "data", "parish.sqlite");

const MIGRATIONS = [
  ["001_init", "001_init.sql"],
  ["002_part2", "002_part2.sql"],
  ["003_announcements", "003_announcements.sql"],
  ["004_roles_notifications", "004_roles_notifications.sql"],
  ["005_play_worldwide", "005_play_worldwide.sql"],
  ["006_continuation_b", "006_continuation_b.sql"],
  ["007_hymn_search", "007_hymn_search.sql"],
  ["008_continuation_d", "008_continuation_d.sql"],
  ["009_continuation_e", "009_continuation_e.sql"],
  ["010_continuation_f", "010_continuation_f.sql"],
  ["011_youtube_search_most_loved", "011_youtube_search_most_loved.sql"],
  ["012_celestial_about_full", "012_celestial_about_full.sql"],
  ["013_celestial_about_sections", "013_celestial_about_sections.sql"],
  ["014_manual_payments", "014_manual_payments.sql"],
  ["015_sponsor_strip", "015_sponsor_strip.sql"],
  ["016_offline_daily_commit", "016_offline_daily_commit.sql"],
  ["017_offline_practice", "017_offline_practice.sql"],
  ["018_explanations_daily_readings", "018_explanations_daily_readings.sql"],
  ["019_explanation_jobs", "019_explanation_jobs.sql"],
  ["020_part7", "020_part7.sql"],
  ["021_bible_explain", "021_bible_explain.sql"],
  ["022_explain_quota", "022_explain_quota.sql"],
  ["023_game_engine", "023_game_engine.sql"],
  ["024_devotion_journeys", "024_devotion_journeys.sql"],
  ["025_teams", "025_teams.sql"],
  ["026_gifts_invites", "026_gifts_invites.sql"],
  ["027_part11_brand", "027_part11_brand.sql"],
  ["028_batch1_accounts", "028_batch1_accounts.sql"],
  ["029_cross_references", "029_cross_references.sql"],
  ["030_post_activity", "030_post_activity.sql"],
  ["031_avatar_thumb", "031_avatar_thumb.sql"],
  ["032_learn_more", "032_learn_more.sql"],
  ["033_cup_organisers", "033_cup_organisers.sql"],
  ["034_cup_attempts", "034_cup_attempts.sql"],
];

let db;
let integrity = "ok";

export function databasePath() {
  return dbPath;
}

export function databaseFolder() {
  return path.dirname(path.resolve(dbPath));
}

export function databaseIntegrity() {
  return integrity;
}

function unsafeDatabasePath(file = dbPath) {
  const resolved = path.resolve(file);
  const inApp = resolved === root || resolved.startsWith(root + path.sep);
  const inTmp = resolved === "/tmp" || resolved.startsWith("/tmp" + path.sep) || resolved.startsWith("/var/tmp" + path.sep);
  return inApp || inTmp;
}

export function databaseInsideData(file = dbPath) {
  const resolved = path.resolve(file);
  return resolved === "/data" || resolved.startsWith("/data" + path.sep);
}

/** One startup line. The path itself is not printed. Never stops the app. */
export function logDatabasePath() {
  if (!databaseInsideData()) {
    console.warn("WARNING: Storage is NOT persistent. The database file is not inside the mounted volume /data.");
  }
  if (process.env.NODE_ENV === "production" && unsafeDatabasePath()) {
    console.warn("Warning: the database path is inside the app folder or /tmp, so a redeploy can erase it. Set DATABASE_PATH or SQLITE_PATH to a file on the mounted volume.");
    return;
  }
  if (!unsafeDatabasePath()) console.log("Database path OK (persistent)");
}

function pragmaValue(database, name) {
  const row = database.prepare(`PRAGMA ${name}`).get();
  return row ? Object.values(row)[0] : null;
}

function prepareDatabase(database) {
  database.exec("PRAGMA foreign_keys = ON");
  if (String(pragmaValue(database, "journal_mode")).toLowerCase() !== "wal") database.exec("PRAGMA journal_mode = WAL");
  if (Number(pragmaValue(database, "synchronous")) !== 1) database.exec("PRAGMA synchronous = NORMAL");
  if (!Number(pragmaValue(database, "busy_timeout"))) database.exec("PRAGMA busy_timeout = 5000");
}

function checkIntegrity(database) {
  try {
    const row = database.prepare("PRAGMA quick_check").get();
    const result = row ? String(Object.values(row)[0]) : "";
    integrity = result === "ok" ? "ok" : "failed";
    if (integrity !== "ok") console.warn("Warning: the database integrity check failed. Nothing was deleted or overwritten. The app is still running.");
  } catch {
    integrity = "failed";
    console.warn("Warning: the database integrity check failed. Nothing was deleted or overwritten. The app is still running.");
  }
}

function migrationsPending(database) {
  const table = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get();
  if (!table) return true;
  const applied = new Set(database.prepare("SELECT id FROM schema_migrations").all().map((row) => row.id));
  return MIGRATIONS.some(([id]) => !applied.has(id));
}

export function getDb() {
  if (db) return db;
  const existed = fs.existsSync(dbPath) && fs.statSync(dbPath).size > 0;
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  db = new DatabaseSync(dbPath);
  db.function("ccc_question_pool", (id, share) => questionPool(id, share ?? 25));
  prepareDatabase(db);
  checkIntegrity(db);
  if (existed && migrationsPending(db)) {
    try {
      const { createBackup } = requireBackup();
      createBackup("migration");
    } catch (error) {
      console.warn("Warning: the backup before migration was skipped.", error.message);
    }
  }
  migrate(db);
  try {
    const { backfillWelcomeGiftClaims, clearSavedOldTagline } = requireAccountState();
    clearSavedOldTagline();
    backfillWelcomeGiftClaims();
  } catch (error) {
    console.warn("Warning: account settings could not be refreshed.", error.message);
  }
  return db;
}

function requireAccountState() {
  return accountStateModule;
}

let accountStateModule = {
  backfillWelcomeGiftClaims() {},
  clearSavedOldTagline() {},
};

export function setAccountStateModule(module) {
  accountStateModule = module;
}

function requireBackup() {
  // Loaded only when a migration needs a snapshot, so startup does not depend on the backup module.
  return backupModule;
}

let backupModule = { createBackup() {} };

export function setBackupModule(module) {
  backupModule = module;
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
  for (const [id, file] of MIGRATIONS) applyMigration(database, id, file);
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
