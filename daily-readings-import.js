import crypto from "node:crypto";
import ExcelJS from "exceljs";
import { getDb, withTransaction } from "./db.js";
import { parseCsv } from "./question-import.js";
import { fail } from "./explanations.js";
import { reconcileAssignments, validateReading } from "./daily-readings.js";
import { backupBeforeImport } from "./backups.js";

function cellText(value) {
  if (value == null) return "";
  if (typeof value === "object") {
    if (Array.isArray(value.richText)) return value.richText.map((part) => part.text || "").join("");
    if (value.text != null) return cellText(value.text);
    if (value.result != null) return cellText(value.result);
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    if (value.error) return String(value.error);
    return "";
  }
  return String(value);
}

function decodeFile(body) {
  const filename = String(body?.filename || "");
  const lower = filename.toLowerCase();
  if (!lower.endsWith(".csv") && !lower.endsWith(".xlsx")) fail(400, "Choose an .xlsx or .csv file");
  if (typeof body.data !== "string" || !body.data) fail(400, "Choose a file to import");
  if (body.data.length > 7_000_000) fail(413, "The file must be at most 5 MB");
  const buffer = Buffer.from(body.data, "base64");
  if (!buffer.length) fail(400, "The file is empty");
  if (buffer.length > 5 * 1024 * 1024) fail(413, "The file must be at most 5 MB");
  return { filename, lower, buffer };
}

async function readTable(file) {
  if (file.lower.endsWith(".csv")) {
    let text;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(file.buffer);
    } catch {
      fail(400, "Save the CSV file with UTF-8 encoding");
    }
    // Detect an unterminated quoted field.
    let quoted = false;
    for (let i = 0; i < text.length; i += 1) {
      if (text[i] === '"') {
        if (quoted && text[i + 1] === '"') i += 1;
        else quoted = !quoted;
      }
    }
    if (quoted) fail(400, "The CSV file contains an unclosed quoted field");
    return parseCsv(text);
  }
  try {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(file.buffer);
    const sheet = workbook.worksheets[0];
    if (!sheet) fail(400, "The workbook has no sheet");
    if (sheet.rowCount > 5001) fail(400, "Import at most 5000 readings at a time");
    const table = [];
    sheet.eachRow({ includeEmpty: true }, (row, number) => {
      const cells = [];
      const width = Math.min(row.cellCount, 100);
      for (let column = 1; column <= width; column += 1) cells.push(cellText(row.getCell(column).value));
      table[number - 1] = cells;
    });
    return Array.from(table, (row) => row || []);
  } catch (error) {
    if (error?.status) throw error;
    fail(400, "Could not read the Excel file");
  }
}

function unescapeExport(value) {
  return /^'[=+\-@\t\r]/.test(value) ? value.slice(1) : value;
}

async function analyze(body) {
  const file = decodeFile(body);
  const table = await readTable(file);
  if (!table.length) fail(400, "The file is empty");
  const headers = (table[0] || []).map((cell) => String(cell || "").replace(/^\uFEFF/, "").trim().toLowerCase());
  const columns = ["day", "reference", "explanation"];
  const missing = columns.filter((name) => !headers.includes(name));
  if (missing.length) fail(400, `Missing columns: ${missing.join(", ")}`);
  if (columns.some((name) => headers.indexOf(name) !== headers.lastIndexOf(name))) fail(400, "The file contains duplicate column names");
  if (table.length > 5001) fail(400, "Import at most 5000 readings at a time");

  const db = getDb();
  const rows = [];
  const errors = [];
  const seen = new Set();
  let created = 0;
  let updated = 0;
  let duplicates = 0;
  let total = 0;

  for (let index = 1; index < table.length; index += 1) {
    const cells = table[index] || [];
    if (cells.every((cell) => !String(cell ?? "").trim())) continue;
    total += 1;
    const line = index + 1;
    try {
      const fields = {};
      for (const name of columns) {
        const value = String(cells[headers.indexOf(name)] ?? "");
        fields[name] = file.lower.endsWith(".csv") ? unescapeExport(value) : value;
      }
      const reading = validateReading(fields);
      const duplicate = seen.has(reading.key);
      const exists = db.prepare("SELECT 1 FROM daily_readings WHERE reference_key = ?").get(reading.key);
      const action = duplicate || exists ? "update" : "create";
      if (duplicate) duplicates += 1;
      if (action === "create") created += 1;
      else if (!duplicate) updated += 1;
      seen.add(reading.key);
      rows.push({
        row: line,
        day: reading.day,
        reference: reading.reference,
        text: reading.text,
        explanation: reading.explanation,
        action,
        duplicate,
      });
    } catch (error) {
      if (!error?.status) throw error;
      errors.push({ row: line, error: error.message });
    }
  }
  if (!total) errors.push({ row: 1, error: "The file contains no readings" });
  const hash = crypto.createHash("sha256")
    .update(file.lower.endsWith(".xlsx") ? "xlsx:" : "csv:")
    .update(file.buffer)
    .digest("hex");
  return {
    hash,
    preview: { total, valid: rows.length, created, updated, duplicates, errors, rows },
  };
}

export async function previewDailyImport(user, body) {
  const { hash, preview } = await analyze(body);
  const token = crypto.randomUUID();
  getDb().prepare(
    "INSERT INTO daily_reading_import_previews (token, user_id, content_hash, created_at) VALUES (?, ?, ?, ?)"
  ).run(token, user.id, hash, new Date().toISOString());
  return { ...preview, preview_token: token };
}

export async function importDailyReadings(user, body) {
  const { hash, preview } = await analyze(body);
  if (preview.errors.length) fail(400, "Fix the errors in the file and preview it again");
  backupBeforeImport(preview.rows.length);
  return withTransaction((db) => {
    const saved = typeof body.preview_token === "string"
      ? db.prepare("SELECT * FROM daily_reading_import_previews WHERE token = ? AND user_id = ?").get(body.preview_token, user.id)
      : null;
    if (!saved || saved.content_hash !== hash || Date.now() - Date.parse(saved.created_at) > 24 * 60 * 60 * 1000) {
      fail(400, "Preview this file before importing it");
    }
    let created = 0;
    let updated = 0;
    const now = new Date().toISOString();
    for (const row of preview.rows) {
      const key = row.reference.toLowerCase();
      const existing = db.prepare("SELECT id FROM daily_readings WHERE reference_key = ?").get(key);
      if (existing) {
        db.prepare("UPDATE daily_readings SET day_label = ?, explanation = ?, updated_at = ? WHERE id = ?")
          .run(row.day, row.explanation, now, existing.id);
        updated += 1;
      } else {
        db.prepare(
          `INSERT INTO daily_readings (reference_key, reference, day_label, explanation, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        ).run(key, row.reference, row.day, row.explanation, now, now);
        created += 1;
      }
    }
    reconcileAssignments(db, { added: created > 0 });
    return { created, updated, total: preview.rows.length };
  });
}

function csvCell(value) {
  let text = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export async function exportDailyReadings(readings, format) {
  if (format === "xlsx") {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Daily Commit readings");
    sheet.addRow(["day", "reference", "explanation"]);
    for (const row of readings) sheet.addRow([row.day, row.reference, row.explanation]);
    sheet.getColumn(1).width = 12;
    sheet.getColumn(2).width = 28;
    sheet.getColumn(3).width = 80;
    const buffer = await workbook.xlsx.writeBuffer();
    return {
      filename: "daily-commit-readings.xlsx",
      mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      data: Buffer.from(buffer).toString("base64"),
    };
  }
  if (format !== "csv") fail(400, "Choose CSV or Excel export");
  const lines = [["day", "reference", "explanation"], ...readings.map((row) => [row.day, row.reference, row.explanation])];
  const csv = "\uFEFF" + lines.map((line) => line.map(csvCell).join(",")).join("\r\n") + "\r\n";
  return {
    filename: "daily-commit-readings.csv",
    mime: "text/csv;charset=utf-8",
    data: Buffer.from(csv, "utf8").toString("base64"),
  };
}
