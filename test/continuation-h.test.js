import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import ExcelJS from "exceljs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-h-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";
process.env.WORLDWIDE_SKIP_FETCH = "1";

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb } = await import("../db.js");

setTestVerifier(async (token) => {
  if (token !== "master") {
    const error = new Error("Invalid token");
    error.status = 401;
    throw error;
  }
  return { uid: "master-1", email: "master@example.com", name: "Master", picture: "" };
});

const HEADERS = ["topic", "difficulty", "clause", "lesson", "question", "a", "b", "c", "d", "correct"];

function row(index) {
  const question = index === 0
    ? "What is café, and hope?"
    : `File question ${index}, with a comma`;
  return ["bible", "2", "", "", question, "One", "Two", "Three", "Four", "b"];
}

function csvText() {
  const lines = [HEADERS.join(",")];
  for (let index = 0; index < 1019; index += 1) {
    const cells = row(index).map((cell) => (cell.includes(",") || cell.includes('"') ? `"${cell.replace(/"/g, '""')}"` : cell));
    lines.push(cells.join(","));
  }
  return `\uFEFF${lines.join("\n")}\n`;
}

async function xlsxBuffer() {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Questions");
  sheet.addRow(HEADERS);
  sheet.addRow([]);
  for (let index = 0; index < 1019; index += 1) sheet.addRow(row(index));
  const other = workbook.addWorksheet("Ignore");
  other.addRow(HEADERS);
  other.addRow(["bible", "2", "", "", "Second sheet must be ignored", "One", "Two", "Three", "Four", "a"]);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function request(method, urlPath, { token, body, headers, raw } = {}) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => handleApi(req, res));
    server.listen(0, "127.0.0.1", async () => {
      const { port } = server.address();
      try {
        const response = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
          method,
          headers: {
            ...(token ? { authorization: `Bearer ${token}` } : {}),
            ...(headers || {}),
          },
          body: raw ?? (body ? JSON.stringify(body) : undefined),
        });
        const data = await response.json();
        resolve({ status: response.status, data });
      } catch (error) {
        reject(error);
      } finally {
        server.close();
      }
    });
  });
}

async function upload(urlPath, filename, bytes, type) {
  const form = new FormData();
  form.append("file", new Blob([bytes], { type }), filename);
  return request("POST", urlPath, { token: "master", raw: form });
}

test("csv and xlsx imports read all 1019 rows", async () => {
  await request("GET", "/api/me", { token: "master" });
  const csv = await upload("/api/admin/questions/preview", "questions.csv", csvText(), "text/csv");
  assert.equal(csv.status, 200);
  assert.equal(csv.data.rows_read, 1019);
  assert.equal(csv.data.count, 1019);
  assert.equal(csv.data.errors.length, 0);
  assert.equal(csv.data.by_topic.bible, 1019);
  assert.equal(csv.data.by_difficulty["2"], 1019);
  assert.equal(csv.data.created, 1019);
  const csvImport = await upload("/api/admin/questions/import", "questions.csv", csvText(), "text/csv");
  assert.equal(csvImport.status, 200);
  assert.equal(csvImport.data.imported, 1019);
  assert.match(csvImport.data.summary, /1019 new, 0 updated, 0 errors/);
  assert.ok((csvImport.data.totals || []).some((item) => item.topic === "bible" && item.count >= 1019));
  const accent = getDb().prepare("SELECT question FROM question_bank WHERE question = ?").get("What is café, and hope?");
  assert.equal(accent.question, "What is café, and hope?");
  const comma = getDb().prepare("SELECT COUNT(*) AS count FROM question_bank WHERE question LIKE 'File question %, with a comma'").get();
  assert.equal(comma.count, 1018);
  const audit = getDb().prepare("SELECT target FROM audit_log WHERE action = 'import_questions' ORDER BY created_at DESC").get();
  assert.match(audit.target, /questions\.csv/);

  const book = await xlsxBuffer();
  const preview = await upload("/api/admin/questions/preview", "questions.xlsx", book, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  assert.equal(preview.status, 200);
  assert.equal(preview.data.rows_read, 1019);
  assert.equal(preview.data.count, 1019);
  assert.equal(preview.data.errors.length, 0);
  assert.equal(preview.data.updated, 1019);
  const imported = await upload("/api/admin/questions/import", "questions.xlsx", book, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  assert.equal(imported.status, 200);
  assert.equal(imported.data.imported, 1019);
  assert.match(imported.data.summary, /0 new, 1019 updated, 0 errors/);
  const ignored = getDb().prepare("SELECT id FROM question_bank WHERE question = ?").get("Second sheet must be ignored");
  assert.equal(ignored, undefined);
  const stored = getDb().prepare("SELECT COUNT(*) AS count FROM question_bank WHERE question = 'What is café, and hope?' OR question LIKE 'File question %, with a comma'").get();
  assert.equal(stored.count, 1019);
});
