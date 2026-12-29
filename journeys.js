import crypto from "node:crypto";
import ExcelJS from "exceljs";
import { getDb, withTransaction } from "./db.js";
import { APP_TIMEZONE, calendarDate, nextMidnightIso } from "./calendar.js";
import { resolveBibleReference } from "./bible-reference.js";
import { isPremium } from "./part2.js";
import { requirePermission } from "./permissions.js";
import { parseCsv, parseMultipart, readRaw } from "./question-import.js";
import { engineHooks as hooks } from "./game.js";
import { backupBeforeImport } from "./backups.js";
import { FRUITS, fruitFor, JOURNAL_MAX, JOURNEY_COLUMNS, journalProblem, journeyStatus, lengthOf, matchesWords } from "./src/devotion.js";

const FIVE_MINUTES = 5 * 60 * 1000;
const ID = /^[a-zA-Z0-9-]{8,80}$/;
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const REMINDER_TEXT = "Today's journey step is ready";

// Lets tests move the clock. Nothing in the running app changes it.
export const journeyClock = { now: () => Date.now() };
const now = () => journeyClock.now();
const iso = (ms = now()) => new Date(ms).toISOString();
const dateOf = (value = now()) => calendarDate(new Date(value));
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const get = (sql, ...args) => getDb().prepare(sql).get(...args);
const all = (sql, ...args) => getDb().prepare(sql).all(...args);
const run = (sql, ...args) => getDb().prepare(sql).run(...args);
const LIMITS = { title: 120, reflection: 1200, prayer: 1500, step: 300, journal_prompt: 300 };

// ---------- Content ----------

function verseOf(reference) {
  return resolveBibleReference(reference, { requireVerse: true, maxVerses: 12 });
}

const sameName = (value) => String(value).toLowerCase().replace(/[^a-z0-9]/g, "");

/** Checks one journey day and reports every problem found. */
export function validateDay(journey, fields) {
  const errors = [];
  const text = (name) => (typeof fields[name] === "string" || typeof fields[name] === "number" ? String(fields[name]).replace(/\r\n?/g, "\n").trim() : "");
  const named = text("journey");
  if (named && ![sameName(journey.key), sameName(journey.name)].includes(sameName(named))) errors.push(`This row belongs to "${named.slice(0, 60)}". Use ${journey.key} here.`);
  if (!named) errors.push(`Enter ${journey.key} in the journey column`);
  const day = /^\d{1,4}$/.test(text("day")) ? Number(text("day")) : 0;
  const dayOk = day >= 1 && day <= journey.total_days;
  if (!dayOk) errors.push(`Day must be a whole number from 1 to ${journey.total_days}`);
  const fruit = text("fruit").toLowerCase();
  if (journey.kind === "fruit") {
    if (!FRUITS.includes(fruit)) errors.push(`Fruit must be one of: ${FRUITS.join(", ")}`);
    else if (dayOk && fruit !== fruitFor(day)) errors.push(`Day ${day} belongs to ${fruitFor(day)}`);
  } else if (fruit) errors.push("Leave fruit empty. It is only for Fruit of the Spirit.");

  const item = { day, fruit: journey.kind === "fruit" ? fruit : null };
  for (const [name, max] of Object.entries(LIMITS)) {
    item[name] = text(name);
    if (!item[name] && name !== "journal_prompt") errors.push(`Enter ${name}`);
    if (lengthOf(item[name]) > max) errors.push(`${name} can have at most ${max} characters`);
  }
  try {
    item.reference = verseOf(text("reference")).reference;
  } catch (error) {
    if (error.status !== 400) throw error;
    errors.push(error.message);
  }
  if (errors.length) throw Object.assign(new Error(errors.join(". ")), { status: 400, messages: errors });
  return item;
}

function saveDay(key, item) {
  const at = iso();
  run(`INSERT INTO journey_days (journey_key, day, fruit, title, reference, reflection, prayer, step, journal_prompt, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (journey_key, day) DO UPDATE SET fruit = excluded.fruit, title = excluded.title, reference = excluded.reference,
       reflection = excluded.reflection, prayer = excluded.prayer, step = excluded.step, journal_prompt = excluded.journal_prompt, updated_at = excluded.updated_at`,
  key, item.day, item.fruit, item.title, item.reference, item.reflection, item.prayer, item.step, item.journal_prompt, at, at);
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

async function readRows(filename, buffer) {
  const name = filename.toLowerCase();
  if (name.endsWith(".csv")) return { rows: parseCsv(buffer.toString("utf8")).map((cells, i) => ({ line: i + 1, cells })) };
  if (!name.endsWith(".xlsx")) return { error: "Choose an .xlsx or .csv file" };
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    return { error: "This Excel file could not be read. Save it again as .xlsx or .csv." };
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) return { error: "The workbook has no sheet" };
  const rows = [];
  sheet.eachRow((row, line) => {
    const cells = [];
    for (let column = 1; column <= Math.min(row.cellCount, 50); column += 1) cells.push(cellText(row.getCell(column).value));
    rows.push({ line, cells });
  });
  return { rows };
}

async function parseDays(journey, filename, buffer) {
  const result = { items: [], errors: [], rowsRead: 0 };
  const reject = (row, error) => result.errors.push({ row, error });
  const { rows, error } = await readRows(filename, buffer);
  if (error) { reject(1, error); return result; }
  if (rows[0]?.line !== 1 || !rows[0].cells.some((cell) => cell.trim())) { reject(1, "The first row must name the columns"); return result; }
  const map = {};
  rows[0].cells.forEach((cell, i) => { const key = cell.trim().toLowerCase(); if (key) map[key] ??= i; });
  const optional = journey.kind === "fruit" ? ["journal_prompt"] : ["journal_prompt", "fruit"];
  const missing = JOURNEY_COLUMNS.filter((column) => map[column] == null && !optional.includes(column));
  if (missing.length) { reject(1, `Missing columns ${missing.join(", ")}`); return result; }

  const seen = new Map();
  for (const { line, cells } of rows.slice(1)) {
    const fields = Object.fromEntries(JOURNEY_COLUMNS.map((column) => [column, cells[map[column]] ?? ""]));
    // The template lists every day in advance. Rows left unfilled are skipped.
    if (["title", "reference", "reflection", "prayer", "step", "journal_prompt"].every((column) => !fields[column].trim())) continue;
    result.rowsRead += 1;
    try {
      const item = validateDay(journey, fields);
      if (seen.has(item.day)) { reject(line, `Day ${item.day} is already in row ${seen.get(item.day)}`); continue; }
      seen.set(item.day, line);
      result.items.push({ ...item, line });
    } catch (failure) {
      if (!failure.messages) throw failure;
      for (const message of failure.messages) reject(line, message);
    }
  }
  return result;
}

async function template(journey, format) {
  const base = `${journey.key.replace(/_/g, "-")}-template`;
  const rows = [JOURNEY_COLUMNS];
  for (let day = 1; day <= journey.total_days; day += 1) rows.push([journey.key, day, journey.kind === "fruit" ? fruitFor(day) : "", "", "", "", "", "", ""]);
  if (format === "csv") return { filename: `${base}.csv`, mime: "text/csv", data: Buffer.from(`${rows.map((row) => row.join(",")).join("\r\n")}\r\n`).toString("base64") };
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Days");
  sheet.addRows(rows);
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  sheet.columns.forEach((column, i) => {
    column.width = [16, 6, 15, 28, 18, 50, 50, 36, 36][i];
    column.alignment = { vertical: "top", wrapText: true };
  });
  sheet.getColumn(5).numFmt = "@";
  return { filename: `${base}.xlsx`, mime: XLSX, data: Buffer.from(await workbook.xlsx.writeBuffer()).toString("base64") };
}

// ---------- Member progress ----------

const LIVE = "j.enabled = 1 AND EXISTS (SELECT 1 FROM journey_days d WHERE d.journey_key = j.key AND d.hidden_at IS NULL)";
const liveJourney = (key) => (typeof key === "string" && get(`SELECT * FROM journeys j WHERE j.key = ? AND ${LIVE}`, key)) || fail(404, "This journey is not available right now.");
const liveDay = (key, day) => get("SELECT * FROM journey_days WHERE journey_key = ? AND day = ? AND hidden_at IS NULL", key, day);
const progressOf = (userId, key) => get("SELECT * FROM journey_progress WHERE user_id = ? AND journey_key = ?", userId, key);
const completionsOf = (userId, key) => all("SELECT day, calendar_day AS date, completed_at FROM journey_completions WHERE user_id = ? AND journey_key = ? ORDER BY day", userId, key)
  .map((row) => ({ ...row }));

function statusOf(journey, progress, today, completed = completionsOf(progress.user_id, journey.key)) {
  return journeyStatus({ total: journey.total_days, completed, startedOn: dateOf(progress.resumed_at), finished: Boolean(progress.completed_at) }, today);
}

function dayContent(row) {
  return {
    day: row.day, fruit: row.fruit, title: row.title, reference: row.reference, verse: verseOf(row.reference).text,
    reflection: row.reflection, prayer: row.prayer, step: row.step, journal_prompt: row.journal_prompt,
  };
}

const pausedStatus = ({ completed_count: done }) => ({ state: "paused", day: done + 1, completed_count: done, next_day: null, welcome_back: "", previous_day: done || null });
const memberStatus = (journey, progress, today, completed) => {
  const status = statusOf(journey, progress, today, completed);
  return !progress.active && status.state !== "completed" ? pausedStatus(status) : status;
};

function overview(user) {
  const today = dateOf();
  const journeys = all(`SELECT * FROM journeys j WHERE ${LIVE} ORDER BY sort_order`).map((journey) => {
    const progress = progressOf(user.id, journey.key);
    const base = { key: journey.key, name: journey.name, kind: journey.kind, total_days: journey.total_days };
    if (!progress) return { ...base, status: { state: "new" } };
    const completed = completionsOf(user.id, journey.key);
    return { ...base, started_on: dateOf(progress.resumed_at), active: Boolean(progress.active), completed: completed.map(({ day, date }) => ({ day, date })), status: memberStatus(journey, progress, today, completed) };
  });
  return { journeys, today, timezone: APP_TIMEZONE, premium: isPremium(user) };
}

function start(user, key) {
  withTransaction(() => {
    const journey = liveJourney(key);
    const progress = progressOf(user.id, journey.key);
    if (progress?.completed_at || progress?.active) return;
    run("UPDATE journey_progress SET active = 0 WHERE user_id = ? AND kind = ? AND active = 1", user.id, journey.kind);
    const at = iso();
    if (progress) run("UPDATE journey_progress SET active = 1, resumed_at = ? WHERE user_id = ? AND journey_key = ?", at, user.id, key);
    else run("INSERT INTO journey_progress (user_id, journey_key, kind, started_at, resumed_at) VALUES (?, ?, ?, ?, ?)", user.id, key, journey.kind, at, at);
  });
  return detail(user, key);
}

/** Everything this member may read in a journey: completed days and the day open now. */
function detail(user, key) {
  const journey = liveJourney(key);
  const progress = progressOf(user.id, key) || fail(404, "Start this journey first.");
  const at = now();
  const today = dateOf(at);
  const completed = completionsOf(user.id, key);
  const status = memberStatus(journey, progress, today, completed);
  let reachable = completed.length;
  if (status.state === "open" && liveDay(key, status.day)) {
    reachable = status.day;
    if (progress.opened_day < status.day) run("UPDATE journey_progress SET opened_day = ?, opened_at = ? WHERE user_id = ? AND journey_key = ?", status.day, iso(at), user.id, key);
  }
  const days = all("SELECT * FROM journey_days WHERE journey_key = ? AND day <= ? AND hidden_at IS NULL ORDER BY day", key, reachable).map(dayContent);
  return {
    key, name: journey.name, kind: journey.kind, total_days: journey.total_days, active: Boolean(progress.active),
    started_on: dateOf(progress.resumed_at), completed: completed.map(({ day, date }) => ({ day, date })), status, days,
    today, timezone: APP_TIMEZONE, next_midnight: nextMidnightIso(new Date(at)), premium: isPremium(user),
  };
}

function complete(userId, key, day, at, source) {
  const journey = liveJourney(key);
  if (!Number.isInteger(day) || day < 1 || day > journey.total_days) fail(400, "Choose a valid day.");
  const progress = progressOf(userId, key) || fail(409, "Start this journey first.");
  const completed = completionsOf(userId, key);
  if (day <= completed.length) fail(409, `Day ${day} is already done.`);
  if (!progress.active) fail(409, "Continue this journey first.");
  const date = dateOf(at);
  const status = statusOf(journey, progress, date, completed);
  if (source === "offline" && (day !== progress.opened_day || at < Date.parse(progress.opened_at) || at < Date.parse(progress.resumed_at))) fail(409, `Day ${day} was not open at that time.`);
  if (status.state !== "open" || day !== status.day) {
    fail(409, status.state === "done_today" && day === status.next_day ? `Day ${day} opens tomorrow.` : `Day ${day} is not open yet.`);
  }
  if (!liveDay(key, day)) fail(409, `Day ${day} is not available right now.`);
  run("INSERT INTO journey_completions (user_id, journey_key, day, calendar_day, completed_at, synced_at, source) VALUES (?, ?, ?, ?, ?, ?, ?)", userId, key, day, date, iso(at), iso(), source);
  if (day === journey.total_days) run("UPDATE journey_progress SET completed_at = ?, active = 0, opened_day = ? WHERE user_id = ? AND journey_key = ?", iso(at), day, userId, key);
  else run("UPDATE journey_progress SET opened_day = MAX(opened_day, ?) WHERE user_id = ? AND journey_key = ?", day, userId, key);
}

// ---------- Journal (always scoped to its owner) ----------

function entryView(row) {
  return {
    id: row.id, date: row.entry_date, title: row.title, text: row.text, created_at: row.created_at, updated_at: row.updated_at,
    journey_key: row.journey_key, journey_day: row.journey_day,
    journey_name: row.journey_key ? get("SELECT name FROM journeys WHERE key = ?", row.journey_key)?.name || "" : "",
  };
}

function listEntries(userId, query = "") {
  const words = typeof query === "string" ? query.slice(0, 200) : "";
  return all("SELECT * FROM journal_entries WHERE user_id = ? AND deleted_at IS NULL ORDER BY entry_date DESC, created_at DESC, rowid DESC", userId)
    .filter((row) => matchesWords(row, words)).map(entryView);
}

const anyEntry = (userId, id) => (typeof id === "string" && ID.test(id) ? get("SELECT * FROM journal_entries WHERE user_id = ? AND id = ?", userId, id) : undefined);
function ownEntry(userId, id) {
  const row = anyEntry(userId, id);
  return row && !row.deleted_at ? row : fail(404, "This journal entry was not found.");
}

function linkChoices(userId) {
  return all("SELECT j.key, j.name, p.opened_day AS up_to FROM journey_progress p JOIN journeys j ON j.key = p.journey_key WHERE p.user_id = ? AND p.opened_day > 0 ORDER BY j.sort_order", userId)
    .map((row) => ({ ...row }));
}

function cleanEntry(userId, body, today, previous) {
  const problem = journalProblem(body, today);
  if (problem) fail(400, problem);
  const key = body.journey_key || null;
  const day = key ? body.journey_day : null;
  if (key && !(previous && previous.journey_key === key && previous.journey_day === day)) {
    const choice = linkChoices(userId).find((item) => item.key === key);
    if (!choice || !Number.isInteger(day) || day < 1 || day > choice.up_to) fail(400, "Choose a journey day you have opened.");
  }
  return { date: body.date || previous?.entry_date || today, title: (body.title || "").trim(), text: body.text.trim(), key, day };
}

function createEntry(userId, body, at = now()) {
  const id = body.id === undefined ? crypto.randomUUID() : body.id;
  if (typeof id !== "string" || !ID.test(id)) fail(400, "This journal entry could not be saved.");
  const existing = anyEntry(userId, id);
  if (existing) return ownEntry(userId, id); // Sent twice.
  const entry = cleanEntry(userId, body, dateOf(at));
  run("INSERT INTO journal_entries (user_id, id, entry_date, journey_key, journey_day, title, text, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    userId, id, entry.date, entry.key, entry.day, entry.title, entry.text, iso(at), iso());
  return ownEntry(userId, id);
}

function editEntry(userId, body) {
  const row = ownEntry(userId, body.id);
  const entry = cleanEntry(userId, body, dateOf(), row);
  run("UPDATE journal_entries SET entry_date = ?, journey_key = ?, journey_day = ?, title = ?, text = ?, updated_at = ? WHERE user_id = ? AND id = ?",
    entry.date, entry.key, entry.day, entry.title, entry.text, iso(), userId, row.id);
  return ownEntry(userId, row.id);
}

// The words are erased. The empty row stops a repeated request from bringing the entry back.
function deleteEntry(userId, id) {
  const row = ownEntry(userId, id);
  run("UPDATE journal_entries SET title = '', text = '', journey_key = NULL, journey_day = NULL, deleted_at = ? WHERE user_id = ? AND id = ?", iso(), userId, row.id);
}

// ---------- Saved work from the installed app ----------

function validAnchor(userId, serverTime, signature) {
  if (typeof signature !== "string") return false;
  const key = get("SELECT key FROM offline_anchor_keys WHERE id = 1")?.key;
  if (!key) return false;
  const expected = Buffer.from(crypto.createHmac("sha256", key).update(`${userId}:${serverTime}`).digest("base64url"));
  const actual = Buffer.from(signature);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

const parseTime = (value) => {
  const parsed = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
};

/** Recomputes when a saved action happened, using the same checks as Daily Commit. */
function savedTime(userId, op, syncDevice) {
  const current = now();
  const anchor = op.anchor && typeof op.anchor === "object" ? op.anchor : {};
  const [device, server, anchorDevice, highest] = [op.device_time, anchor.server_time, anchor.device_time, op.highest_device_time].map(parseTime);
  if ([device, server, anchorDevice, highest].includes(null)) fail(400, "The saved day was missing its time information.");
  if (!validAnchor(userId, anchor.server_time, anchor.signature)) fail(400, "The saved time could not be verified.");
  const estimated = server + (device - anchorDevice);
  if (op.tampered === true || device < highest || device < anchorDevice) fail(400, "The phone clock was set back.");
  if (estimated > current) fail(400, "The saved time is in the future.");
  if (server > current || syncDevice === null || Math.abs((current - server) - (syncDevice - anchorDevice)) > FIVE_MINUTES) fail(400, "The saved time does not match the last time the phone was online.");
  return estimated;
}

function applySaved(userId, op, syncDevice) {
  const entry = op.entry && typeof op.entry === "object" ? op.entry : {};
  if (op.type === "complete") complete(userId, op.key, op.day, savedTime(userId, op, syncDevice), "offline");
  else if (op.type === "create") {
    let at = now();
    try { at = savedTime(userId, op, syncDevice); } catch (error) { if (!error.status) throw error; }
    if (typeof entry.id !== "string") fail(400, "This journal entry could not be saved.");
    // Private notes are kept even when the clock was wrong. Only the time is corrected.
    createEntry(userId, entry.date > dateOf() ? { ...entry, date: dateOf() } : entry, at);
  } else if (op.type === "edit") editEntry(userId, entry);
  else if (op.type === "delete") {
    if (!anyEntry(userId, entry.id)?.deleted_at) deleteEntry(userId, entry.id);
  } else fail(400, "This saved change was not understood.");
}

function sync(userId, body) {
  if (!Array.isArray(body.ops)) fail(400, "Send a list of saved changes");
  if (body.ops.length > 200) fail(400, "Too many saved changes in one request");
  const syncDevice = parseTime(body.device_time);
  return withTransaction(() => body.ops.map((op) => {
    if (!op || typeof op !== "object" || typeof op.id !== "string" || !ID.test(op.id)) return { id: typeof op?.id === "string" ? op.id : null, status: "rejected", reason: "This saved change was invalid." };
    const previous = get("SELECT status, reason FROM devotion_sync WHERE user_id = ? AND op_id = ?", userId, op.id);
    if (previous) return { id: op.id, ...previous };
    let status = "accepted";
    let reason = "";
    try {
      applySaved(userId, op, syncDevice);
    } catch (error) {
      if (!error.status) throw error;
      status = "rejected";
      reason = error.message;
    }
    run("INSERT INTO devotion_sync (user_id, op_id, status, reason, synced_at) VALUES (?, ?, ?, ?, ?)", userId, op.id, status, reason, iso());
    return { id: op.id, status, reason };
  }));
}

// ---------- Reminders and Premium extras ----------

const reminderOn = (userId) => Boolean(get("SELECT enabled FROM journey_reminders WHERE user_id = ?", userId)?.enabled);

export function sendJourneyReminders(at = now()) {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: APP_TIMEZONE, hour: "2-digit", hourCycle: "h23" }).format(new Date(at)));
  if (hour !== 6) return 0;
  const today = dateOf(at);
  return withTransaction(() => {
    const due = all(`SELECT j.key, j.total_days, p.user_id, p.resumed_at, p.completed_at FROM journey_reminders r
      JOIN users u ON u.id = r.user_id
      JOIN journey_progress p ON p.user_id = r.user_id AND p.active = 1
      JOIN journeys j ON j.key = p.journey_key
      WHERE r.enabled = 1 AND (r.last_sent_day IS NULL OR r.last_sent_day < ?) AND u.deleted_at IS NULL AND u.suspended_at IS NULL AND ${LIVE}`, today);
    const sent = new Set();
    for (const row of due) {
      if (sent.has(row.user_id)) continue;
      const status = statusOf(row, row, today);
      if (status.state !== "open" || !liveDay(row.key, status.day)) continue;
      sent.add(row.user_id);
      run("UPDATE journey_reminders SET last_sent_day = ? WHERE user_id = ?", today, row.user_id);
      // Written directly so this stays a quiet bell note with no push.
      run("INSERT INTO notifications (id, user_id, type, body, created_at) VALUES (?, ?, 'journey', ?, ?)", crypto.randomUUID(), row.user_id, REMINDER_TEXT, iso(at));
    }
    return sent.size;
  });
}

export function startJourneyScheduler() {
  setInterval(() => {
    try { sendJourneyReminders(); } catch { console.error("Journey reminders could not be sent"); }
  }, 60_000).unref();
}

function requirePremium(user) {
  if (!isPremium(user)) fail(403, "This extra comes with Premium.");
}

function achievements(user) {
  const finished = all("SELECT j.key, j.name, p.completed_at FROM journey_progress p JOIN journeys j ON j.key = p.journey_key WHERE p.user_id = ? AND p.completed_at IS NOT NULL ORDER BY p.completed_at", user.id);
  if (!isPremium(user)) return { completed: finished.length > 0, premium: false, badges: [] };
  return { completed: finished.length > 0, premium: true, badges: finished.map((row) => ({ key: row.key, name: row.name, completed_on: dateOf(row.completed_at) })) };
}

function shareCard(user, { key, day }) {
  requirePremium(user);
  const content = detail(user, key);
  const found = content.days.find((item) => item.day === day) || fail(404, "This day is not open.");
  return { card: { journey: content.name, day, total_days: content.total_days, reference: found.reference } };
}

function backup(user, format) {
  requirePremium(user);
  const entries = listEntries(user.id);
  if (format === "print") return { entries };
  const filename = `my-journal-${dateOf()}`;
  if (format === "json") return { filename: `${filename}.json`, mime: "application/json", text: JSON.stringify({ exported_at: iso(), entries }, null, 2) };
  if (format !== "text") fail(400, "Choose text, JSON or print.");
  const blocks = entries.map((entry) => [
    entry.title ? `${entry.date} - ${entry.title}` : entry.date,
    ...(entry.journey_key ? [`${entry.journey_name}, day ${entry.journey_day}`] : []),
    "", entry.text,
  ].join("\n"));
  return { filename: `${filename}.txt`, mime: "text/plain", text: ["My Journal", ...blocks].join("\n\n----------\n\n") + "\n" };
}

// ---------- Admin ----------

function adminSummary(journey) {
  const days = all("SELECT day, hidden_at FROM journey_days WHERE journey_key = ?", journey.key);
  const have = new Set(days.map((row) => row.day));
  const hidden = days.filter((row) => row.hidden_at).length;
  const counts = get("SELECT COUNT(*) AS started, COUNT(completed_at) AS completed FROM journey_progress WHERE journey_key = ?", journey.key);
  return {
    key: journey.key, name: journey.name, kind: journey.kind, total_days: journey.total_days, enabled: Boolean(journey.enabled),
    live: Boolean(journey.enabled) && days.length > hidden, imported: days.length, hidden,
    missing: Array.from({ length: journey.total_days }, (_, i) => i + 1).filter((day) => !have.has(day)),
    members_started: counts.started, members_completed: counts.completed,
    import_columns: JOURNEY_COLUMNS, import_max_bytes: hooks.importLimit(),
  };
}

async function readUpload(req) {
  const limit = hooks.importLimit();
  const tooLarge = (bytes) => fail(413, `Your file is ${(bytes / 1048576).toFixed(2)} MB; the limit is ${(limit / 1048576).toFixed(0)} MB, split it in two`);
  const contentType = String(req.headers["content-type"] || "");
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) fail(400, "Choose an .xlsx or .csv file");
  const raw = await readRaw(req, limit + 1_048_576).catch((error) => (error.status === 413 ? tooLarge(error.bytes || limit) : Promise.reject(error)));
  const { file } = parseMultipart(raw, contentType);
  if (!file?.filename) fail(400, "Choose an .xlsx or .csv file");
  if (file.body.length > limit) tooLarge(file.body.length);
  return { name: file.filename.split(/[/\\]/).pop(), buffer: file.body };
}

async function handleAdmin(req, res, url, user, send, readJson) {
  requirePermission(user, "contests");
  const [key, action] = url.pathname.slice("/api/admin/journeys".length).split("/").filter(Boolean);
  const load = () => get("SELECT * FROM journeys WHERE key = ?", key) || fail(404, "Journey not found");
  const summary = () => adminSummary(load());
  if (!key && req.method === "GET") return send(200, { journeys: all("SELECT * FROM journeys ORDER BY sort_order").map(adminSummary) });
  if (!key) fail(404, "Journey not found");
  const journey = load();

  if (req.method === "GET" && !action) {
    let query = (url.searchParams.get("q") || "").toLowerCase().trim();
    const wanted = query.match(/^(?:day\s*)?(\d{1,3})$/)?.[1];
    if (wanted) query = "";
    const words = query.split(/\s+/).filter(Boolean);
    const days = all("SELECT * FROM journey_days WHERE journey_key = ? ORDER BY day", key)
      .filter((row) => {
        if (wanted) return row.day === Number(wanted);
        const haystack = `day ${row.day} ${row.fruit || ""} ${row.title} ${row.reference} ${row.reflection} ${row.prayer} ${row.step} ${row.journal_prompt}`.toLowerCase();
        return words.every((word) => haystack.includes(word));
      })
      .map((row) => ({ ...dayContent(row), hidden: Boolean(row.hidden_at) }));
    return send(200, { journey: adminSummary(journey), days });
  }
  if (req.method === "GET" && action === "template") return send(200, await template(journey, url.searchParams.get("format")));
  if (req.method !== "POST") fail(404, "Not found");

  if (action === "preview" || action === "import") {
    const { name, buffer } = await readUpload(req);
    const { items, errors, rowsRead } = await parseDays(journey, name, buffer);
    const updated = items.filter((item) => get("SELECT 1 FROM journey_days WHERE journey_key = ? AND day = ?", key, item.day)).length;
    const created = items.length - updated;
    const rejected = rowsRead - items.length;
    let body = { count: items.length, rows_read: rowsRead, created, updated, rejected, errors, summary: `${created} new, ${updated} updated, ${rejected} rejected`, file_name: name, preview: items };
    let status = 200;
    if (action === "import") {
      if (items.length) {
        backupBeforeImport(items.length);
        withTransaction(() => items.forEach((item) => saveDay(key, item)));
        hooks.audit(user.id, "import_journey_days", `${key} ${name} ${items.length}`);
        body = { ...body, imported: items.length, journey: summary() };
      } else {
        status = 400;
        body = { ...body, imported: 0, error: errors[0]?.error || "The file has no rows to import" };
      }
    }
    if (req.headers["x-import-progress"] !== "1") return send(status, body);
    res.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" });
    res.end(`${JSON.stringify({ checked: rowsRead, total: rowsRead })}\n${JSON.stringify({ done: true, status, ...body })}\n`);
    return true;
  }

  const body = await readJson(100_000);
  if (action === "enabled") {
    if (typeof body.enabled !== "boolean") fail(400, "Choose whether the journey is enabled");
    run("UPDATE journeys SET enabled = ? WHERE key = ?", body.enabled ? 1 : 0, key);
    hooks.audit(user.id, "journey_enabled", `${key} ${body.enabled}`);
  } else if (action === "edit") {
    const item = validateDay(journey, { ...body, journey: key, fruit: journey.kind === "fruit" ? fruitFor(Number(body.day)) : "" });
    saveDay(key, item);
    hooks.audit(user.id, "edit_journey_day", `${key} ${item.day}`);
  } else if (action === "hide") {
    if (typeof body.hidden !== "boolean" || !Number.isInteger(body.day)) fail(400, "Choose a day");
    if (!run("UPDATE journey_days SET hidden_at = ? WHERE journey_key = ? AND day = ?", body.hidden ? iso() : null, key, body.day).changes) fail(404, "Day not found");
    hooks.audit(user.id, "hide_journey_day", `${key} ${body.day} ${body.hidden}`);
  } else fail(404, "Not found");
  return send(200, { journey: summary() });
}

// ---------- Routes ----------

export async function handleJourneys(req, res, { requireUser }) {
  const url = new URL(req.url, "http://127.0.0.1");
  const path = url.pathname;
  const admin = path === "/api/admin/journeys" || path.startsWith("/api/admin/journeys/");
  if (!admin && !path.startsWith("/api/devotion/")) return false;
  const user = await requireUser(req);
  const send = (status, body) => { hooks.json(res, status, body); return true; };
  const readJson = async (limit = 64_000) => {
    const body = await hooks.readBody(req, limit);
    return body && typeof body === "object" && !Array.isArray(body) ? body : {};
  };
  if (admin) return handleAdmin(req, res, url, user, send, readJson);

  if (req.method === "GET") {
    if (path === "/api/devotion/journeys") return send(200, overview(user));
    if (path === "/api/devotion/achievements") return send(200, achievements(user));
    if (path === "/api/devotion/reminder") return send(200, { enabled: reminderOn(user.id) });
    if (path === "/api/devotion/backup") return send(200, backup(user, url.searchParams.get("format")));
    if (path === "/api/devotion/journal") return send(200, { entries: listEntries(user.id), links: linkChoices(user.id), today: dateOf(), timezone: APP_TIMEZONE, max: JOURNAL_MAX });
    const one = path.match(/^\/api\/devotion\/(journeys|journal)\/([a-zA-Z0-9_-]+)$/);
    if (one?.[1] === "journeys") return send(200, detail(user, one[2]));
    if (one?.[1] === "journal") return send(200, { entry: entryView(ownEntry(user.id, one[2])) });
    fail(404, "Not found");
  }
  if (req.method !== "POST") fail(404, "Not found");

  const body = await readJson(path === "/api/devotion/sync" ? 2_000_000 : 64_000);
  switch (path) {
    case "/api/devotion/start": return send(200, start(user, body.key));
    case "/api/devotion/complete":
      withTransaction(() => complete(user.id, body.key, body.day, now(), "online"));
      return send(200, detail(user, body.key));
    case "/api/devotion/sync": return send(200, { results: sync(user.id, body) });
    case "/api/devotion/share-card": return send(200, shareCard(user, body));
    case "/api/devotion/journal/search": return send(200, { entries: listEntries(user.id, body.q) });
    case "/api/devotion/journal/create": return send(200, { entry: entryView(createEntry(user.id, body)) });
    case "/api/devotion/journal/edit": return send(200, { entry: entryView(editEntry(user.id, body)) });
    case "/api/devotion/journal/delete":
      deleteEntry(user.id, body.id);
      return send(200, { ok: true });
    case "/api/devotion/reminder":
      if (typeof body.enabled !== "boolean") fail(400, "Choose on or off");
      run("INSERT INTO journey_reminders (user_id, enabled) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET enabled = excluded.enabled", user.id, body.enabled ? 1 : 0);
      return send(200, { enabled: body.enabled });
    default: return fail(404, "Not found");
  }
}
