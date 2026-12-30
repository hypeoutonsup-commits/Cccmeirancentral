import crypto from "node:crypto";
import { getDb, withTransaction } from "./db.js";
import { calendarDate } from "./calendar.js";
import { resolveBibleReference } from "./bible-reference.js";
import { BUILTIN_READINGS } from "./builtin-readings.js";
import { explainReference, explanationLabel, fail, providerConfig, savedExplanation, stripPastorNote } from "./explanations.js";

export const REFLECTION = "Reflect on this verse: what is God saying to you today?";

export function addDays(date, days) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
}

const builtinPool = BUILTIN_READINGS.map((reference) => ({
  reading_key: `builtin:${reference.toLowerCase()}`,
  reference,
}));

export function activePool(db = getDb()) {
  const rows = db.prepare("SELECT id, reference FROM daily_readings WHERE hidden = 0 ORDER BY id").all();
  if (rows.length) {
    return {
      source: "custom",
      readings: rows.map((row) => ({ reading_key: `custom:${row.id}`, reference: row.reference })),
    };
  }
  return { source: "builtin", readings: builtinPool };
}

function latestCycle(db) {
  return db.prepare(
    `SELECT c.* FROM daily_reading_assignments a
     JOIN daily_reading_cycles c ON c.id = a.cycle_id
     ORDER BY a.date DESC LIMIT 1`
  ).get() || null;
}

function createCycle(db, source, deferred = []) {
  const result = db.prepare("INSERT INTO daily_reading_cycles (source, deferred, created_at) VALUES (?, ?, ?)")
    .run(source, JSON.stringify(deferred), new Date().toISOString());
  return db.prepare("SELECT * FROM daily_reading_cycles WHERE id = ?").get(Number(result.lastInsertRowid));
}

function pick(list) {
  return list[crypto.randomInt(list.length)];
}

function assignDate(db, date, pool) {
  let cycle = latestCycle(db);
  if (!cycle || cycle.source !== pool.source) {
    cycle = createCycle(db, pool.source);
  }

  const usedIn = (id) => new Set(
    db.prepare("SELECT reading_key FROM daily_reading_assignments WHERE cycle_id = ?").all(id).map((row) => row.reading_key)
  );
  let used = usedIn(cycle.id);
  let available = pool.readings.filter((reading) => !used.has(reading.reading_key));

  if (!available.length) {
    const previous = db.prepare(
      "SELECT reading_key, reference FROM daily_reading_assignments WHERE cycle_id = ? ORDER BY date DESC LIMIT 14"
    ).all(cycle.id);
    // Store oldest first so small collections can reuse the least recent reading first.
    const deferred = previous.reverse().map((row) => row.reading_key);
    cycle = createCycle(db, pool.source, deferred);
    used = new Set();
    available = [...pool.readings];
  }

  const deferred = JSON.parse(cycle.deferred || "[]");
  const blocked = new Set(deferred);
  let candidates = available.filter((reading) => !blocked.has(reading.reading_key));
  if (!candidates.length) {
    // All remaining readings were near the end of the previous cycle.
    // If the whole collection is small, release the least recent readings first.
    const total = pool.readings.length;
    if (total <= 14) {
      const ordered = deferred.filter((key) => available.some((reading) => reading.reading_key === key));
      const first = available.find((reading) => reading.reading_key === ordered[0]);
      candidates = first ? [first] : available;
    } else {
      candidates = available;
    }
  }
  const chosen = pick(candidates);
  db.prepare(
    "INSERT INTO daily_reading_assignments (date, cycle_id, reading_key, reference, created_at) VALUES (?, ?, ?, ?, ?)"
  ).run(date, cycle.id, chosen.reading_key, chosen.reference, new Date().toISOString());
}

function ensureWithin(db, today, count = 30) {
  const pool = activePool(db);
  const find = db.prepare("SELECT 1 FROM daily_reading_assignments WHERE date = ?");
  for (let i = 0; i < count; i += 1) {
    const date = addDays(today, i);
    if (!find.get(date)) assignDate(db, date, pool);
  }
}

// The offline cache contains today and the following 29 days.
export function ensureDailyAssignments(now = Date.now(), count = 30) {
  const today = calendarDate(new Date(now));
  const db = getDb();
  const last = addDays(today, count - 1);
  const existing = db.prepare("SELECT COUNT(*) AS n FROM daily_reading_assignments WHERE date >= ? AND date <= ?").get(today, last).n;
  if (existing === count) return;
  withTransaction((database) => ensureWithin(database, today, count));
}

function archive(db, rows) {
  const now = new Date().toISOString();
  for (const row of rows) {
    db.prepare(
      `INSERT INTO daily_reading_assignment_history (date, cycle_id, reading_key, reference, created_at, replaced_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(row.date, row.cycle_id, row.reading_key, row.reference, row.created_at, now);
    db.prepare("DELETE FROM daily_reading_assignments WHERE date = ?").run(row.date);
  }
}

// Keep saved assignments stable unless an administrator changes the available
// readings. Replaced assignments are retained in history.
export function reconcileAssignments(db, { added = false, now = Date.now() } = {}) {
  const today = calendarDate(new Date(now));
  const pool = activePool(db);
  const visible = new Set(pool.readings.map((reading) => reading.reading_key));
  const upcoming = db.prepare(
    `SELECT a.*, c.source FROM daily_reading_assignments a
     JOIN daily_reading_cycles c ON c.id = a.cycle_id
     WHERE a.date >= ? ORDER BY a.date`
  ).all(today);

  if (!upcoming.length) {
    ensureWithin(db, today);
    return;
  }

  const invalid = upcoming.find((row) => row.source !== pool.source || !visible.has(row.reading_key));
  if (invalid) {
    // Rebuild from the first affected date so later cycles remain consistent.
    const affected = upcoming.filter((row) => row.date >= invalid.date);
    archive(db, affected);
  } else if (added) {
    // Keep today's reading and let newly available readings join future days.
    archive(db, upcoming.filter((row) => row.date > today));
  }
  ensureWithin(db, today);
}


function contentFor(row) {
  const db = getDb();
  let reference = row.reference;
  let own = "";
  let day = "";
  if (row.reading_key.startsWith("custom:")) {
    const reading = db.prepare("SELECT * FROM daily_readings WHERE id = ?").get(Number(row.reading_key.slice(7)));
    if (reading) {
      reference = row.reference;
      own = reading.explanation.trim();
      day = reading.day_label;
    }
  }
  const passage = resolveBibleReference(reference);
  const result = { date: row.date, reference: passage.reference, text: passage.text, day };
  if (own) return { ...result, explanation: stripPastorNote(own) || own, explanation_source: "admin", explanation_label: "admin-written" };
  const saved = savedExplanation(passage.reference);
  if (saved) {
    return {
      ...result,
      explanation: stripPastorNote(saved.explanation) || saved.explanation,
      explanation_source: saved.source,
      explanation_label: explanationLabel(saved.source),
    };
  }
  return { ...result, explanation: REFLECTION, explanation_source: "fallback", explanation_label: "" };
}

export function scheduledReadings(now = Date.now(), count = 30) {
  ensureDailyAssignments(now, count);
  const today = calendarDate(new Date(now));
  const rows = getDb().prepare(
    "SELECT * FROM daily_reading_assignments WHERE date >= ? AND date <= ? ORDER BY date"
  ).all(today, addDays(today, count - 1));
  return rows.map(contentFor);
}

let background = null;
let cooldownUntil = 0;

export function resetDailyGenerationCooldown() {
  cooldownUntil = 0;
}

async function fillExplanations(now, count) {
  const days = scheduledReadings(now, count);
  const missing = [...new Set(days.filter((day) => day.explanation_source === "fallback").map((day) => day.reference))];
  let index = 0;
  let stopped = false;
  const worker = async () => {
    while (!stopped && index < missing.length) {
      const reference = missing[index++];
      if (!providerConfig() || Date.now() < cooldownUntil) return;
      try {
        await explainReference(reference);
      } catch {
        stopped = true;
        cooldownUntil = Date.now() + 5 * 60 * 1000;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, missing.length) }, worker));
}

export function prepareDailyExplanations(now = Date.now(), count = 30) {
  if (background) return background;
  if (!providerConfig() || Date.now() < cooldownUntil) return Promise.resolve();
  background = fillExplanations(now, count)
    .catch(() => {})
    .finally(() => { background = null; });
  return background;
}

export function dailyExplanationsPending() {
  return Boolean(background);
}

export async function dailyContent(now = Date.now(), { waitMs = 3000 } = {}) {
  let days = scheduledReadings(now);
  if (days.some((day) => day.explanation_source === "fallback") && providerConfig()) {
    const task = prepareDailyExplanations(now);
    if (waitMs > 0) {
      let timer;
      await Promise.race([
        task,
        new Promise((resolve) => { timer = setTimeout(resolve, waitMs); }),
      ]);
      clearTimeout(timer);
    }
    days = scheduledReadings(now);
  }
  return days;
}

export function listDailyReadings({ q = "", usage = "", now = Date.now() } = {}) {
  ensureDailyAssignments(now);
  const db = getDb();
  const today = calendarDate(new Date(now));
  const current = db.prepare(
    `SELECT a.cycle_id, c.source FROM daily_reading_assignments a
     JOIN daily_reading_cycles c ON c.id = a.cycle_id WHERE a.date = ?`
  ).get(today);
  const pool = activePool(db);
  const assignments = current
    ? db.prepare("SELECT reading_key, date FROM daily_reading_assignments WHERE cycle_id = ? ORDER BY date").all(current.cycle_id)
    : [];
  const byKey = new Map(assignments.map((row) => [row.reading_key, row.date]));

  let readings;
  if (pool.source === "custom" || db.prepare("SELECT 1 FROM daily_readings LIMIT 1").get()) {
    readings = db.prepare("SELECT * FROM daily_readings ORDER BY id").all().map((row) => ({
      id: row.id,
      reading_key: `custom:${row.id}`,
      day: row.day_label,
      reference: row.reference,
      explanation: row.explanation,
      hidden: Boolean(row.hidden),
      builtin: false,
    }));
  } else {
    readings = builtinPool.map((row) => ({
      id: null,
      reading_key: row.reading_key,
      day: "",
      reference: row.reference,
      explanation: "",
      hidden: false,
      builtin: true,
    }));
  }

  const query = String(q || "").trim().toLowerCase();
  readings = readings.map((row) => {
    const assigned = byKey.get(row.reading_key) || null;
    const saved = savedExplanation(row.reference);
    return {
      ...row,
      text: resolveBibleReference(row.reference).text,
      used: Boolean(assigned),
      assigned_date: assigned,
      effective_explanation: stripPastorNote(row.explanation || saved?.explanation || "") || row.explanation || saved?.explanation || REFLECTION,
      explanation_label: row.explanation ? "admin-written" : saved ? explanationLabel(saved.source) : "",
    };
  });
  const total = readings.length;
  const used = readings.filter((row) => row.used).length;
  readings = readings.filter((row) => {
    if (usage === "used" && !row.used) return false;
    if (usage === "unused" && row.used) return false;
    if (usage === "hidden" && !row.hidden) return false;
    if (!query) return true;
    return [row.day, row.reference, row.explanation, row.text, row.effective_explanation]
      .some((value) => String(value || "").toLowerCase().includes(query));
  });
  return {
    source: pool.source,
    cycle: current?.cycle_id || null,
    total,
    used,
    unused: total - used,
    readings,
  };
}

function textField(value, name, max) {
  if (value == null) return "";
  if (typeof value !== "string" && typeof value !== "number") fail(400, `${name} must be text`);
  const text = String(value).trim();
  if (text.length > max) fail(400, `${name} must be at most ${max} characters`);
  return text;
}

export function validateReading(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) fail(400, "Enter a reading");
  const day = textField(body.day, "Day", 100);
  const explanation = stripPastorNote(textField(body.explanation, "Explanation", 5000));
  const passage = resolveBibleReference(body.reference, { requireVerse: true });
  return { day, explanation, reference: passage.reference, key: passage.key, text: passage.text };
}

function upsert(db, reading) {
  const now = new Date().toISOString();
  const existing = db.prepare("SELECT id FROM daily_readings WHERE reference_key = ?").get(reading.key);
  if (existing) {
    db.prepare("UPDATE daily_readings SET day_label = ?, explanation = ?, updated_at = ? WHERE id = ?")
      .run(reading.day, reading.explanation, now, existing.id);
    return { id: existing.id, updated: true };
  }
  const result = db.prepare(
    `INSERT INTO daily_readings (reference_key, reference, day_label, explanation, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(reading.key, reading.reference, reading.day, reading.explanation, now, now);
  return { id: Number(result.lastInsertRowid), updated: false };
}

export function addDailyReading(body) {
  const reading = validateReading(body);
  return withTransaction((db) => {
    if (db.prepare("SELECT 1 FROM daily_readings WHERE reference_key = ?").get(reading.key)) {
      fail(409, "This reference already exists. Edit the existing reading.");
    }
    const result = upsert(db, reading);
    reconcileAssignments(db, { added: true });
    return result;
  });
}

export function editDailyReading(id, body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) fail(400, "Enter a reading");
  return withTransaction((db) => {
    const existing = db.prepare("SELECT * FROM daily_readings WHERE id = ?").get(id);
    if (!existing) fail(404, "Reading not found");
    const reading = validateReading({
      day: body.day === undefined ? existing.day_label : body.day,
      reference: body.reference === undefined ? existing.reference : body.reference,
      explanation: body.explanation === undefined ? existing.explanation : body.explanation,
    });
    const duplicate = db.prepare("SELECT id FROM daily_readings WHERE reference_key = ? AND id != ?").get(reading.key, id);
    if (duplicate) fail(409, "Another reading already uses this reference");
    if (body.hidden !== undefined && typeof body.hidden !== "boolean") fail(400, "Hidden must be true or false");
    const hidden = body.hidden === undefined ? existing.hidden : Number(body.hidden);
    const now = new Date().toISOString();
    db.prepare("UPDATE daily_readings SET reference_key = ?, reference = ?, day_label = ?, explanation = ?, hidden = ?, updated_at = ? WHERE id = ?")
      .run(reading.key, reading.reference, reading.day, reading.explanation, hidden, now, id);

    if (reading.reference !== existing.reference) {
      const today = calendarDate(new Date());
      const affected = db.prepare("SELECT * FROM daily_reading_assignments WHERE reading_key = ? AND date >= ?")
        .all(`custom:${id}`, today);
      for (const row of affected) {
        db.prepare(
          `INSERT INTO daily_reading_assignment_history (date, cycle_id, reading_key, reference, created_at, replaced_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        ).run(row.date, row.cycle_id, row.reading_key, row.reference, row.created_at, now);
        db.prepare("UPDATE daily_reading_assignments SET reference = ? WHERE date = ?").run(reading.reference, row.date);
      }
    }
    reconcileAssignments(db, { added: Boolean(existing.hidden && !hidden) });
    return { id };
  });
}
