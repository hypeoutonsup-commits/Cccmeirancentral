import ExcelJS from "exceljs";

const TOPICS = new Set(["bible", "ccc_hymns", "ccc_constitution", "ccc_history", "order_of_service"]);
const HEADERS = ["topic", "difficulty", "clause", "lesson", "question", "a", "b", "c", "d", "correct"];

function isEnglish(value) {
  return /^[\t\n\r\x20-\x7E\u00A0-\u024F\u2010-\u2027\u2030-\u205E]*$/.test(String(value || ""));
}

function cellText(value) {
  if (value == null) return "";
  if (typeof value === "object") {
    if (Array.isArray(value.richText)) return value.richText.map((part) => part.text || "").join("");
    if (value.text != null) return String(value.text);
    if (value.result != null) return cellText(value.result);
    if (value instanceof Date) return value.toISOString();
  }
  return String(value);
}

export function parseCsv(text) {
  let source = String(text ?? "");
  if (source.charCodeAt(0) === 0xfeff) source = source.slice(1);
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const ch = source[index];
    if (quoted) {
      if (ch === '"') {
        if (source[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') {
      quoted = true;
      continue;
    }
    if (ch === ",") {
      row.push(cell);
      cell = "";
      continue;
    }
    if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && source[index + 1] === "\n") index += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      continue;
    }
    cell += ch;
  }
  if (quoted || cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function headerMap(cells) {
  const map = {};
  cells.forEach((cell, index) => {
    const key = cellText(cell).replace(/^\uFEFF/, "").trim().toLowerCase();
    if (key) map[key] = index;
  });
  return map;
}

function validateRow(fields, line) {
  const errors = [];
  const missing = ["topic", "difficulty", "question", "a", "b", "c", "d", "correct"].filter((key) => !String(fields[key] ?? "").trim());
  if (missing.length) errors.push({ line, row: line, error: `Missing ${missing.join(", ")}` });
  const topic = String(fields.topic || "").trim().toLowerCase();
  const difficulty = Number(String(fields.difficulty ?? "").trim());
  const correct = String(fields.correct || "").trim().toLowerCase();
  if (String(fields.topic || "").trim() && !TOPICS.has(topic)) errors.push({ line, row: line, error: "Unknown topic" });
  if (String(fields.difficulty ?? "").trim() && (!Number.isInteger(difficulty) || difficulty < 1 || difficulty > 10)) {
    errors.push({ line, row: line, error: "Difficulty must be 1 to 10" });
  }
  if (String(fields.correct || "").trim() && !["a", "b", "c", "d"].includes(correct)) {
    errors.push({ line, row: line, error: "Correct must be a, b, c, or d" });
  }
  const lessonRaw = String(fields.lesson ?? "").trim();
  const lessonDay = lessonRaw === "" ? null : Number(lessonRaw);
  if (lessonRaw && (!Number.isInteger(lessonDay) || lessonDay < 1 || lessonDay > 30)) {
    errors.push({ line, row: line, error: "Lesson must be a whole number from 1 to 30" });
  }
  const clauseRaw = String(fields.clause ?? "").trim();
  const clauseNumber = clauseRaw === "" ? null : Number(clauseRaw);
  if (clauseRaw && (!Number.isInteger(clauseNumber) || clauseNumber < 1 || clauseNumber > 200)) {
    errors.push({ line, row: line, error: "Clause must be a whole number from 1 to 200" });
  }
  const question = String(fields.question ?? "");
  const optionA = String(fields.a ?? "");
  const optionB = String(fields.b ?? "");
  const optionC = String(fields.c ?? "");
  const optionD = String(fields.d ?? "");
  const english = [question, optionA, optionB, optionC, optionD].filter(Boolean).join(" ");
  if (english && !isEnglish(english)) errors.push({ line, row: line, error: "Questions must be in English" });
  return {
    errors,
    question: {
      line,
      topic,
      difficulty,
      question,
      option_a: optionA,
      option_b: optionB,
      option_c: optionC,
      option_d: optionD,
      correct,
      lesson_day: Number.isInteger(lessonDay) && lessonDay >= 1 && lessonDay <= 30 ? lessonDay : null,
      clause_number: Number.isInteger(clauseNumber) && clauseNumber >= 1 && clauseNumber <= 200 ? clauseNumber : null,
    },
  };
}

function rowsFromTable(table) {
  if (!table.length) return { questions: [], errors: [{ line: 1, row: 1, error: "The first row must name the columns" }], rowsRead: 0 };
  const map = headerMap(table[0]);
  const missing = HEADERS.filter((name) => map[name] == null);
  if (missing.length) {
    return { questions: [], errors: [{ line: 1, row: 1, error: `Missing columns ${missing.join(", ")}` }], rowsRead: 0 };
  }
  const questions = [];
  const errors = [];
  let rowsRead = 0;
  for (let index = 1; index < table.length; index += 1) {
    const cells = table[index] || [];
    const empty = HEADERS.every((name) => !cellText(cells[map[name]]).trim());
    if (empty) continue;
    rowsRead += 1;
    const fields = {};
    for (const name of HEADERS) fields[name] = cellText(cells[map[name]]);
    const checked = validateRow(fields, index + 1);
    questions.push(checked.question);
    errors.push(...checked.errors);
  }
  return { questions, errors, rowsRead };
}

export async function parseQuestionFile(filename, buffer) {
  const name = String(filename || "").toLowerCase();
  if (name.endsWith(".csv")) {
    const text = Buffer.from(buffer).toString("utf8");
    return rowsFromTable(parseCsv(text));
  }
  if (name.endsWith(".xlsx")) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    const sheet = workbook.worksheets[0];
    if (!sheet) return { questions: [], errors: [{ line: 1, row: 1, error: "The workbook has no sheet" }], rowsRead: 0 };
    const table = [];
    sheet.eachRow({ includeEmpty: true }, (row, rowNumber) => {
      const cells = [];
      const width = Math.max(row.cellCount, HEADERS.length);
      for (let column = 1; column <= width; column += 1) cells.push(cellText(row.getCell(column).value));
      table[rowNumber - 1] = cells;
    });
    for (let index = 0; index < table.length; index += 1) {
      if (!table[index]) table[index] = [];
    }
    return rowsFromTable(table);
  }
  if (name.endsWith(".txt")) {
    let text = Buffer.from(buffer).toString("utf8");
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    return { text };
  }
  return { questions: [], errors: [{ line: 1, row: 1, error: "Choose an .xlsx, .csv, or .txt file" }], rowsRead: 0 };
}

export function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let failed = false;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        if (!failed) {
          failed = true;
          reject(Object.assign(new Error("too large"), { status: 413, bytes: size }));
        }
        return;
      }
      if (!failed) chunks.push(chunk);
    });
    req.on("end", () => {
      if (failed) return;
      resolve(Buffer.concat(chunks));
    });
    req.on("error", reject);
  });
}

export function parseMultipart(buffer, contentType) {
  const match = String(contentType || "").match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  if (!match) throw Object.assign(new Error("The file upload is missing a boundary"), { status: 400 });
  const boundary = Buffer.from(`--${match[1] || match[2]}`);
  const parts = [];
  let start = buffer.indexOf(boundary);
  while (start !== -1) {
    const next = buffer.indexOf(boundary, start + boundary.length);
    if (next === -1) break;
    let part = buffer.subarray(start + boundary.length, next);
    if (part.subarray(0, 2).toString() === "\r\n") part = part.subarray(2);
    if (part.subarray(part.length - 2).toString() === "\r\n") part = part.subarray(0, part.length - 2);
    const split = part.indexOf("\r\n\r\n");
    if (split !== -1) {
      const header = part.subarray(0, split).toString("utf8");
      const body = part.subarray(split + 4);
      const name = header.match(/name="([^"]+)"/i)?.[1] || "";
      const filename = header.match(/filename="([^"]*)"/i)?.[1] || "";
      parts.push({ name, filename, body });
    }
    start = next;
  }
  const file = parts.find((part) => part.filename);
  return { file, parts };
}

export function importBreakdown(questions) {
  const byTopic = {};
  const byDifficulty = {};
  for (const item of questions) {
    byTopic[item.topic] = (byTopic[item.topic] || 0) + 1;
    const key = String(item.difficulty);
    byDifficulty[key] = (byDifficulty[key] || 0) + 1;
  }
  return { by_topic: byTopic, by_difficulty: byDifficulty };
}
