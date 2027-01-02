import crypto from "node:crypto";
import ExcelJS from "exceljs";
import { getDb } from "./db.js";
import { parseCsv } from "./question-import.js";
import { gameType } from "./game-registry.js";

const HOW = {
  trivia: "Use the same columns as the Trivia import. correct must be a, b, c, or d. topic is bible, ccc_hymns, ccc_constitution, ccc_history, or order_of_service. clause and lesson may be left blank.",
  who_am_i: "Use the same columns as the Who Am I? import. Give four clues, the answer, and three wrong answers.",
  fill_blank: "Use the same columns as the Fill in the Blank import. blank_word must be one word from that single KJV verse.",
  bible_order: "Use the same columns as the Bible Order import. Write 3 to 6 items in the correct order, with no gaps.",
  verse_builder: "Use the same columns as the Verse Builder import. Give one verse of 6 to 40 words. parts may be left blank, or be 3 to 6.",
};

const SAMPLES = {
  trivia: [
    ["bible", "1", "", "", "Who built the ark?", "Noah", "Moses", "David", "Abraham", "a"],
    ["bible", "2", "", "", "Who was swallowed by a great fish?", "Jonah", "Peter", "Paul", "Elijah", "a"],
    ["ccc_hymns", "1", "", "", "How many hymns are in the sample set?", "One", "Two", "Three", "Four", "a"],
  ],
  who_am_i: [
    ["1", "Prophets", "I anointed a king.", "My sons did not walk in my ways.", "As a boy I slept near Eli.", "I answered, Speak; for thy servant heareth.", "Samuel", "Eli", "Nathan", "Elijah"],
    ["2", "Kings", "I built the temple.", "My father was David.", "The queen of Sheba visited me.", "I asked God for wisdom.", "Solomon", "Saul", "Rehoboam", "Hezekiah"],
    ["1", "Disciples", "I was a fisherman.", "Jesus called me a rock.", "I walked on water for a moment.", "I denied Jesus three times.", "Peter", "Andrew", "James", "John"],
  ],
  fill_blank: [
    ["1", "Psalm 23:1", "shepherd", "king", "father", "rock"],
    ["1", "John 3:16", "world", "church", "city", "nation"],
    ["2", "Genesis 1:1", "beginning", "ending", "middle", "morning"],
  ],
  bible_order: [
    ["1", "Events", "Put these events in the order they happened.", "Creation", "The Flood", "The Exodus", "David becomes king", "", ""],
    ["1", "People", "Put these people in Bible order.", "Adam", "Noah", "Abraham", "Moses", "", ""],
    ["2", "Books", "Put these books in Bible order.", "Genesis", "Exodus", "Leviticus", "Numbers", "", ""],
  ],
  verse_builder: [
    ["1", "John 3:16", ""],
    ["1", "Psalm 23:1", ""],
    ["2", "Genesis 1:1", "4"],
  ],
};

function plainError(message) {
  const text = String(message || "");
  if (/Correct must be a, b, c, or d/i.test(text)) return "the correct answer is not one of a, b, c, d";
  if (/^Missing /i.test(text)) return text.replace(/^Missing /, "these columns are empty: ");
  return text.charAt(0).toLowerCase() + text.slice(1);
}

function rowMessage(line, message) {
  return `Row ${line}: ${plainError(message)}`;
}

function cellText(value) {
  if (value == null) return "";
  if (typeof value === "object") {
    if (Array.isArray(value.richText)) return value.richText.map((part) => part.text || "").join("");
    if (value.text != null) return String(value.text);
    if (value.result != null) return cellText(value.result);
  }
  return String(value);
}

async function readTable(filename, buffer) {
  const name = String(filename || "").toLowerCase();
  if (name.endsWith(".csv") || name.endsWith(".txt")) {
    const text = buffer.toString("utf8");
    return parseCsv(text);
  }
  if (!name.endsWith(".xlsx")) throw Object.assign(new Error("Upload an Excel or CSV file"), { status: 400 });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.worksheets[0];
  const table = [];
  sheet?.eachRow((row) => {
    const cells = [];
    for (let column = 1; column <= Math.min(row.cellCount, 40); column += 1) cells.push(cellText(row.getCell(column).value));
    table.push(cells);
  });
  return table;
}

function triviaItem(fields, line) {
  const errors = [];
  const topic = String(fields.topic || "").trim().toLowerCase();
  const difficulty = Number(String(fields.difficulty ?? "").trim());
  const correct = String(fields.correct || "").trim().toLowerCase();
  const needed = ["topic", "difficulty", "question", "a", "b", "c", "d", "correct"];
  const missing = needed.filter((key) => !String(fields[key] ?? "").trim());
  if (missing.length) errors.push(`Missing ${missing.join(", ")}`);
  const topics = new Set(["bible", "ccc_hymns", "ccc_constitution", "ccc_history", "order_of_service"]);
  if (topic && !topics.has(topic)) errors.push("Unknown topic");
  if (String(fields.difficulty ?? "").trim() && (!Number.isInteger(difficulty) || difficulty < 1 || difficulty > 10)) errors.push("Difficulty must be 1 to 10");
  if (String(fields.correct || "").trim() && !["a", "b", "c", "d"].includes(correct)) errors.push("Correct must be a, b, c, or d");
  if (errors.length) return { errors: errors.map((message) => rowMessage(line, message)) };
  const question = String(fields.question).trim();
  return {
    item: {
      line,
      difficulty,
      topic,
      dedupe_key: question.toLowerCase(),
      fields: {
        topic,
        difficulty: String(difficulty),
        clause: String(fields.clause || ""),
        lesson: String(fields.lesson || ""),
        question,
        a: String(fields.a).trim(),
        b: String(fields.b).trim(),
        c: String(fields.c).trim(),
        d: String(fields.d).trim(),
        correct,
      },
      payload: { question, options: [fields.a, fields.b, fields.c, fields.d], correct },
    },
  };
}

export function columnsFor(gameKey) {
  const type = gameType(gameKey);
  if (!type) return [];
  return type.import_columns;
}

export async function cupTemplate(gameKey, format) {
  const type = gameType(gameKey);
  if (!type) throw Object.assign(new Error("Choose a game"), { status: 400 });
  const columns = type.import_columns;
  const samples = SAMPLES[gameKey] || [];
  const note = HOW[gameKey] || "Fill one question on each row.";
  const base = `${gameKey.replace(/_/g, "-")}-cup-template`;
  if (format === "xlsx") {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Questions");
    sheet.addRow(columns);
    for (const sample of samples) sheet.addRow(sample);
    sheet.getRow(1).font = { bold: true };
    sheet.columns.forEach((column) => { column.width = 24; });
    const help = workbook.addWorksheet("How to fill this in");
    help.addRow(["How to fill this in"]);
    help.addRow([note]);
    help.addRow(["Keep the first row as the column names. Replace the three sample rows with your questions."]);
    help.getColumn(1).width = 90;
    const data = Buffer.from(await workbook.xlsx.writeBuffer()).toString("base64");
    return { filename: `${base}.xlsx`, mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", data, note, columns };
  }
  const lines = [columns, ...samples].map((row) => row.map((cell) => (/[",\n]/.test(String(cell)) ? `"${String(cell).replace(/"/g, '""')}"` : String(cell))).join(","));
  lines.push("");
  lines.push(`How to fill this in: ${note}`);
  return { filename: `${base}.csv`, mime: "text/csv", data: Buffer.from(`${lines.join("\r\n")}\r\n`).toString("base64"), note, columns };
}

export async function parseCupFile(gameKey, filename, buffer) {
  const type = gameType(gameKey);
  if (!type) throw Object.assign(new Error("Choose a game"), { status: 400 });
  if (buffer.length > 2 * 1024 * 1024) throw Object.assign(new Error("The file is larger than 2 MB"), { status: 413 });
  const table = await readTable(filename, buffer);
  const result = { items: [], errors: [], duplicates: [], rowsRead: 0 };
  if (!table.length) {
    result.errors.push("Row 1: the first row must name the columns");
    return result;
  }
  const map = {};
  table[0].forEach((cell, index) => {
    const key = cellText(cell).replace(/^\uFEFF/, "").trim().toLowerCase();
    if (key) map[key] ??= index;
  });
  const missing = type.import_columns.filter((column) => map[column] == null && !type.optional_columns?.includes(column));
  if (missing.length) {
    result.errors.push(`Row 1: missing columns ${missing.join(", ")}`);
    return result;
  }
  const seen = new Map();
  for (let index = 1; index < table.length; index += 1) {
    const cells = table[index] || [];
    const first = cellText(cells[0]).trim();
    if (!first && type.import_columns.every((column) => !cellText(cells[map[column]]).trim())) continue;
    if (/^how to fill this in/i.test(first)) continue;
    result.rowsRead += 1;
    if (result.rowsRead > 300) {
      result.errors.push("Row " + (index + 1) + ": the file has more than 300 questions");
      break;
    }
    const fields = Object.fromEntries(type.import_columns.map((column) => [column, cellText(cells[map[column]] ?? "")]));
    const line = index + 1;
    let item = null;
    if (gameKey === "trivia") {
      const checked = triviaItem(fields, line);
      if (checked.errors) {
        result.errors.push(...checked.errors);
        continue;
      }
      item = checked.item;
    } else {
      try {
        const validated = type.validate(fields);
        item = {
          line,
          difficulty: validated.difficulty,
          topic: validated.topic,
          dedupe_key: validated.dedupe_key,
          fields,
          payload: validated.payload,
        };
      } catch (error) {
        const messages = error.messages || [error.message];
        result.errors.push(...messages.map((message) => rowMessage(line, message)));
        continue;
      }
    }
    if (seen.has(item.dedupe_key)) {
      result.duplicates.push(`Row ${line}: this question is the same as row ${seen.get(item.dedupe_key)} and was skipped`);
      continue;
    }
    seen.set(item.dedupe_key, line);
    result.items.push(item);
  }
  return result;
}

export function previewCupFile(parsed, filename) {
  return {
    count: parsed.items.length,
    rows_read: parsed.rowsRead,
    preview: parsed.items.slice(0, 5).map((item) => ({ line: item.line, fields: item.fields })),
    errors: parsed.errors,
    duplicates: parsed.duplicates,
    file_name: filename,
  };
}

export function saveCupItems(contestId, gameKey, items) {
  const now = new Date().toISOString();
  const insert = getDb().prepare(
    `INSERT INTO cup_questions (id, contest_id, game_type, difficulty, topic, fields, payload, dedupe_key, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  let saved = 0;
  for (const item of items) {
    const existing = getDb().prepare("SELECT id FROM cup_questions WHERE contest_id = ? AND dedupe_key = ?").get(contestId, item.dedupe_key);
    if (existing) continue;
    insert.run(crypto.randomUUID(), contestId, gameKey, item.difficulty, item.topic || "", JSON.stringify(item.fields), JSON.stringify(item.payload), item.dedupe_key, now, now);
    saved += 1;
  }
  return saved;
}

export function publicCupQuestion(row) {
  return {
    id: row.id,
    difficulty: row.difficulty,
    topic: row.topic,
    fields: JSON.parse(row.fields),
  };
}
