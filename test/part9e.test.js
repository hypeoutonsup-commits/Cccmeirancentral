import assert from "node:assert/strict";
import http from "node:http";
import test, { after, before } from "node:test";
import ExcelJS from "exceljs";
import { bundledBible } from "../bible-reference.js";
import { BIBLE_BOOKS } from "../src/bible.js";

process.env.SQLITE_PATH = `/tmp/parish-part9e-${process.pid}.sqlite`;
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";
process.env.WORLDWIDE_SKIP_FETCH = "1";

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb } = await import("../db.js");

setTestVerifier(async (token) => {
  if (!["master", "member"].includes(token)) throw Object.assign(new Error("Invalid token"), { status: 401 });
  return { uid: token, email: `${token}@example.com`, name: token, picture: "" };
});

const server = http.createServer((req, res) => handleApi(req, res));
let base;

before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const token of ["master", "member"]) {
    await fetch(`${base}/api/me`, { headers: { authorization: `Bearer ${token}` } });
  }
  getDb().prepare("UPDATE users SET terms_accepted_at = ?").run(new Date().toISOString());
});

after(async () => {
  await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
});

async function download(token) {
  const response = await fetch(`${base}/api/admin/kjv.xlsx`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  const type = response.headers.get("content-type") || "";
  if (!type.includes("spreadsheet")) return { status: response.status, data: await response.json() };
  return { status: response.status, disposition: response.headers.get("content-disposition"), bytes: Buffer.from(await response.arrayBuffer()) };
}

test("only church-information admins can download the KJV workbook", async () => {
  assert.equal((await download()).status, 401);
  assert.equal((await download("member")).status, 403);
});

test("the workbook has every bundled verse once, in canonical order", async () => {
  const file = await download("master");
  assert.equal(file.status, 200);
  assert.match(file.disposition, /CCC-KJV-Bible\.xlsx/);
  assert.ok(file.bytes.length < 10 * 1024 * 1024, `file is ${file.bytes.length} bytes`);
  console.log(`KJV workbook size: ${file.bytes.length} bytes`);

  const book = new ExcelJS.Workbook();
  await book.xlsx.load(file.bytes);
  assert.deepEqual(book.worksheets.map((sheet) => sheet.name), ["KJV", "Info"]);
  const sheet = book.getWorksheet("KJV");
  assert.deepEqual(sheet.getRow(1).values.slice(1), ["Book", "Chapter", "Verse", "Reference", "Text"]);

  const source = bundledBible();
  assert.equal(source.length, 66);
  assert.deepEqual(source.map(([name]) => name), BIBLE_BOOKS.map(([name]) => name));

  const seen = new Set();
  let row = 2;
  let verses = 0;
  for (const [name, chapters] of source) {
    chapters.forEach((chapter, chapterIndex) => {
      chapter.forEach((text, verseIndex) => {
        const values = sheet.getRow(row).values.slice(1);
        const reference = `${name} ${chapterIndex + 1}:${verseIndex + 1}`;
        assert.deepEqual(values, [name, chapterIndex + 1, verseIndex + 1, reference, text]);
        assert.equal(seen.has(reference), false);
        seen.add(reference);
        verses += 1;
        row += 1;
      });
    });
  }
  assert.equal(verses, 31102);
  assert.equal(seen.size, 31102);
  assert.equal(sheet.rowCount, 31103);

  const info = book.getWorksheet("Info");
  assert.equal(info.getRow(1).getCell(2).value, "King James Version");
  assert.equal(info.getRow(2).getCell(2).value, 31102);
  assert.match(String(info.getRow(3).getCell(2).value), /2026|2027/);
  assert.equal(info.getRow(4).getCell(1).value, "Public domain outside the United Kingdom.");
});

test("the download button is labelled and the reader still uses the bundled Bible", async () => {
  const source = await import("node:fs").then((fs) => fs.readFileSync(new URL("../src/components/AdminDiscovery.jsx", import.meta.url), "utf8"));
  assert.match(source, /Download KJV as Excel/);
  assert.match(source, /Download started/);
  assert.equal(bundledBible()[42][0], "John");
  assert.match(bundledBible()[42][1][2][15], /God so loved the world/);
});
