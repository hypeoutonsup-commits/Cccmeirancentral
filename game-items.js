import crypto from "node:crypto";
import ExcelJS from "exceljs";
import { getDb, withTransaction } from "./db.js";
import { questionHash, questionPool } from "./question-pool.js";
import { importBreakdown, parseCsv } from "./question-import.js";
import { describeGameType, engineGameTypes } from "./game-registry.js";
import { RECENT_RUNS } from "./src/offline/engineRules.js";

const nowIso = () => new Date().toISOString();

export function itemShare() {
  return getDb().prepare("SELECT offline_share FROM game_settings WHERE id = 1").get()?.offline_share ?? 25;
}

export function isGameEnabled(key) {
  const row = getDb().prepare("SELECT enabled FROM game_types WHERE type = ?").get(key);
  return row ? Boolean(row.enabled) : true;
}

export function setGameEnabled(key, enabled) {
  getDb().prepare("INSERT INTO game_types (type, enabled, updated_at) VALUES (?, ?, ?) ON CONFLICT(type) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at")
    .run(key, enabled ? 1 : 0, nowIso());
}

export function liveCount(key, pool = null) {
  return getDb().prepare("SELECT COUNT(*) AS n FROM game_items WHERE type = ? AND active = 1 AND (? IS NULL OR item_pool = ?)").get(key, pool, pool).n;
}

export function isGameLive(type) {
  return Boolean(type?.engine) && isGameEnabled(type.key) && liveCount(type.key) > 0;
}

export function insertItem(key, item, id = crypto.randomUUID()) {
  const now = nowIso();
  getDb().prepare(
    `INSERT INTO game_items (id, type, difficulty, topic, payload, dedupe_key, pool_hash, item_pool, active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
  ).run(id, key, item.difficulty, item.topic, JSON.stringify(item.payload), item.dedupe_key, questionHash(id), questionPool(id, itemShare()), now, now);
  return id;
}

export function updateItem(id, item) {
  getDb().prepare("UPDATE game_items SET difficulty = ?, topic = ?, payload = ?, dedupe_key = ?, updated_at = ? WHERE id = ?")
    .run(item.difficulty, item.topic, JSON.stringify(item.payload), item.dedupe_key, nowIso(), id);
}

/** Items served to this player in the last 20 finished rounds, and how recently each was served. */
export function recentHistory(playerColumn, player, key, except = "") {
  const runs = getDb().prepare(
    `SELECT used_ids FROM game_engine_sessions WHERE ${playerColumn === "user_id" ? "user_id" : "guest_id"} = ? AND type = ? AND status = 'finished' AND id != ?
     ORDER BY updated_at DESC, rowid DESC LIMIT ?`
  ).all(player || "", key, except, RECENT_RUNS).map((run) => JSON.parse(run.used_ids));
  const recent = new Set();
  const served = {};
  runs.forEach((ids, i) => {
    for (const id of ids) {
      if (recent.has(id)) continue;
      recent.add(id);
      served[id] = RECENT_RUNS - i;
    }
  });
  return { runs, recent, served };
}

const better = (a, b) => a.level > b.level || (a.level === b.level && a.score > b.score);

export function recordResult(session) {
  const db = getDb();
  const now = nowIso();
  if (session.source === "offline") {
    const current = db.prepare("SELECT * FROM game_offline_progress WHERE user_id = ? AND type = ?").get(session.user_id, session.type) || { level: 0, score: 0, runs: 0 };
    const best = better(session, current) ? session : current;
    db.prepare(
      `INSERT INTO game_offline_progress (user_id, type, level, score, runs, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, type) DO UPDATE SET level = excluded.level, score = excluded.score, runs = excluded.runs, updated_at = excluded.updated_at`
    ).run(session.user_id, session.type, best.level, best.score, current.runs + (session.status === "finished" ? 1 : 0), now);
    return;
  }
  if (!session.user_id || session.mode !== "practice") return;
  const current = db.prepare("SELECT * FROM game_engine_progress WHERE user_id = ? AND type = ?").get(session.user_id, session.type) || { level: 0, score: 0 };
  if (!better(session, current)) return;
  db.prepare(
    `INSERT INTO game_engine_progress (user_id, type, level, score, reached_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id, type) DO UPDATE SET level = excluded.level, score = excluded.score, reached_at = excluded.reached_at`
  ).run(session.user_id, session.type, session.level, session.score, now);
}

export function personalProgress(userId, key) {
  const db = getDb();
  let best = db.prepare("SELECT level, score FROM game_engine_progress WHERE user_id = ? AND type = ?").get(userId, key) || { level: 0, score: 0 };
  const saved = db.prepare("SELECT level, score FROM game_offline_progress WHERE user_id = ? AND type = ?").get(userId, key);
  if (saved && better(saved, best)) best = saved;
  return { level: best.level, score: best.score };
}

/** The offline share of every live game, for the pack kept on the phone. */
export function enginePackGames(user) {
  return engineGameTypes().filter((type) => type.flags.practice && type.flags.offline_eligible && isGameEnabled(type.key)).map((type) => {
    const items = getDb().prepare("SELECT id, difficulty, payload FROM game_items WHERE type = ? AND active = 1 AND item_pool = 'offline' ORDER BY created_at, id")
      .all(type.key).map((row) => ({ id: row.id, difficulty: row.difficulty, payload: JSON.parse(row.payload) }));
    const game = { ...describeGameType(type), items };
    if (user && items.length) {
      const ids = new Set(items.map((item) => item.id));
      game.recent = recentHistory("user_id", user.id, type.key).runs.map((run) => run.filter((id) => ids.has(id)));
      game.progress = personalProgress(user.id, type.key);
    }
    return game;
  }).filter((game) => game.items.length);
}

function cellText(value) {
  if (value == null) return "";
  if (typeof value === "object") {
    if (value instanceof Date) return value.toISOString();
    if (Array.isArray(value.richText)) return value.richText.map((part) => part.text || "").join("");
    if (value.text != null) return cellText(value.text);
    if (value.result != null) return cellText(value.result);
    return "";
  }
  return String(value);
}

const rowError = (line, error) => ({ line, row: line, error });

async function readTable(filename, buffer) {
  const name = String(filename || "").toLowerCase();
  if (name.endsWith(".csv")) return { table: parseCsv(Buffer.from(buffer).toString("utf8")) };
  if (!name.endsWith(".xlsx")) return { error: "Choose an .xlsx or .csv file" };
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    return { error: "This Excel file could not be read. Save it again as .xlsx or .csv." };
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) return { error: "The workbook has no sheet" };
  const table = [];
  sheet.eachRow((row, rowNumber) => {
    const cells = [];
    for (let column = 1; column <= Math.min(row.cellCount, 50); column += 1) cells.push(cellText(row.getCell(column).value));
    table.push({ line: rowNumber, cells });
  });
  return { numbered: table };
}

const findExisting = (key, dedupe) => getDb().prepare("SELECT id FROM game_items WHERE type = ? AND dedupe_key = ?").get(key, dedupe);

export async function parseItemFile(type, filename, buffer) {
  const read = await readTable(filename, buffer);
  const result = { items: [], errors: [], rowsRead: 0 };
  if (read.error) return { ...result, errors: [rowError(1, read.error)] };
  const rows = read.numbered || read.table.map((cells, i) => ({ line: i + 1, cells }));
  if (!rows.length || (rows[0].line !== 1)) return { ...result, errors: [rowError(1, "The first row must name the columns")] };
  const map = {};
  rows[0].cells.forEach((cell, i) => {
    const key = cell.trim().toLowerCase();
    if (key) map[key] ??= i;
  });
  const missing = type.import_columns.filter((column) => map[column] == null && !type.optional_columns?.includes(column));
  if (missing.length) return { ...result, errors: [rowError(1, `Missing columns ${missing.join(", ")}`)] };

  const seen = new Map();
  for (const { line, cells } of rows.slice(1)) {
    const fields = Object.fromEntries(type.import_columns.map((column) => [column, cells[map[column]] ?? ""]));
    if (Object.values(fields).every((value) => !String(value).trim())) continue;
    result.rowsRead += 1;
    try {
      const item = type.validate(fields);
      if (seen.has(item.dedupe_key)) {
        result.errors.push(rowError(line, `Same item as row ${seen.get(item.dedupe_key)}`));
        continue;
      }
      seen.set(item.dedupe_key, line);
      result.items.push({ ...item, line });
    } catch (error) {
      if (!error.messages) throw error;
      for (const message of error.messages) result.errors.push(rowError(line, message));
    }
  }
  return result;
}

export function previewItems(type, parsed, fileName) {
  const updated = parsed.items.filter((item) => findExisting(type.key, item.dedupe_key)).length;
  const created = parsed.items.length - updated;
  const rejected = new Set(parsed.errors.map((error) => error.row)).size;
  return {
    count: parsed.items.length,
    rows_read: parsed.rowsRead,
    created,
    updated,
    rejected: parsed.rowsRead - parsed.items.length,
    errors: parsed.errors,
    summary: `${created} new, ${updated} updated, ${rejected} rejected`,
    file_name: fileName,
    ...importBreakdown(parsed.items),
    preview: parsed.items.slice(0, 20).map(({ line, difficulty, topic, payload }) => ({ line, difficulty, topic, payload })),
  };
}

/** Saves the valid rows. Rejected rows are left out. Re-importing a hidden item keeps it hidden. */
export function importItems(type, items) {
  return withTransaction(() => {
    for (const item of items) {
      const existing = findExisting(type.key, item.dedupe_key);
      if (existing) updateItem(existing.id, item);
      else insertItem(type.key, item);
    }
    return items.length;
  });
}

export async function itemTemplate(type, format) {
  const base = `${type.key.replace(/_/g, "-")}-template`;
  if (format === "xlsx") {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Items");
    sheet.addRow(type.import_columns);
    sheet.addRow([Number(type.example[0]), ...type.example.slice(1)]);
    sheet.getRow(1).font = { bold: true };
    sheet.columns.forEach((column) => { column.width = 22; });
    const data = Buffer.from(await workbook.xlsx.writeBuffer()).toString("base64");
    return { filename: `${base}.xlsx`, mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", data };
  }
  const csv = [type.import_columns, type.example]
    .map((row) => row.map((cell) => (/[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell)).join(","))
    .join("\r\n");
  return { filename: `${base}.csv`, mime: "text/csv", data: Buffer.from(`${csv}\r\n`).toString("base64") };
}
