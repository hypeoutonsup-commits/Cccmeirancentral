import { PassThrough } from "node:stream";
import ExcelJS from "exceljs";
import { bundledBible } from "./bible-reference.js";
import { APP_TIMEZONE } from "./calendar.js";

export const KJV_FILE = "CCC-KJV-Bible.xlsx";

function exportDate(at = new Date()) {
  return new Intl.DateTimeFormat("en-GB", { timeZone: APP_TIMEZONE, day: "numeric", month: "long", year: "numeric" }).format(at);
}

/** Builds the workbook from the bundled KJV. Nothing is fetched from the internet. */
export async function buildKjvWorkbook(at = new Date()) {
  const books = bundledBible();
  const chunks = [];
  const out = new PassThrough();
  out.on("data", (chunk) => chunks.push(chunk));
  const finished = new Promise((resolve, reject) => {
    out.on("end", resolve);
    out.on("error", reject);
  });
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
    stream: out,
    useStyles: false,
    useSharedStrings: true,
    zip: { zlib: { level: 9 } },
  });
  const sheet = workbook.addWorksheet("KJV");
  sheet.addRow(["Book", "Chapter", "Verse", "Reference", "Text"]).commit();
  let verses = 0;
  for (const [book, chapters] of books) {
    chapters.forEach((chapter, chapterIndex) => {
      chapter.forEach((text, verseIndex) => {
        verses += 1;
        sheet.addRow([book, chapterIndex + 1, verseIndex + 1, `${book} ${chapterIndex + 1}:${verseIndex + 1}`, text]).commit();
      });
    });
  }
  await sheet.commit();
  const info = workbook.addWorksheet("Info");
  info.addRow(["Translation", "King James Version"]).commit();
  info.addRow(["Verses", verses]).commit();
  info.addRow(["Export date", exportDate(at)]).commit();
  info.addRow(["Public domain outside the United Kingdom."]).commit();
  await info.commit();
  await workbook.commit();
  await finished;
  return { buffer: Buffer.concat(chunks), books: books.length, verses };
}
