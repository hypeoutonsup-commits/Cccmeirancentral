import { inflateRawSync } from "node:zlib";
import { BIBLE_BOOKS } from "./src/bible.js";
import { findBibleRefs } from "./src/bibleRefs.js";
import { bundledBible } from "./bible-reference.js";
import { getDb, withTransaction } from "./db.js";

const OSIS = {
  Gen: 0, Exod: 1, Lev: 2, Num: 3, Deut: 4, Josh: 5, Judg: 6, Ruth: 7,
  "1Sam": 8, "2Sam": 9, "1Kgs": 10, "2Kgs": 11, "1Chr": 12, "2Chr": 13,
  Ezra: 14, Neh: 15, Esth: 16, Job: 17, Ps: 18, Prov: 19, Eccl: 20, Song: 21,
  Isa: 22, Jer: 23, Lam: 24, Ezek: 25, Dan: 26, Hos: 27, Joel: 28, Amos: 29,
  Obad: 30, Jonah: 31, Mic: 32, Nah: 33, Hab: 34, Zeph: 35, Hag: 36, Zech: 37, Mal: 38,
  Matt: 39, Mark: 40, Luke: 41, John: 42, Acts: 43, Rom: 44, "1Cor": 45, "2Cor": 46,
  Gal: 47, Eph: 48, Phil: 49, Col: 50, "1Thess": 51, "2Thess": 52, "1Tim": 53, "2Tim": 54,
  Titus: 55, Phlm: 56, Heb: 57, Jas: 58, "1Pet": 59, "2Pet": 60, "1John": 61, "2John": 62,
  "3John": 63, Jude: 64, Rev: 65,
};

const passageCache = new Map();
const relatedCache = new Map();

function bookIndex(name) {
  return BIBLE_BOOKS.findIndex((entry) => entry[0] === name);
}

function bookName(index) {
  return BIBLE_BOOKS[index]?.[0] || "";
}

function verseText(book, chapter, verse) {
  return bundledBible()[book]?.[1]?.[chapter - 1]?.[verse - 1] || "";
}

function chapterVerses(book, chapter) {
  return bundledBible()[book]?.[1]?.[chapter - 1] || null;
}

export function kjvCompleteness() {
  const bible = bundledBible();
  const missing = BIBLE_BOOKS.map((entry) => entry[0]).filter((name, index) => {
    const chapters = bible[index]?.[1];
    return bible[index]?.[0] !== name || !chapters?.length || chapters.some((verses) => !verses?.length);
  });
  return { books: bible.length, missing, complete: bible.length === 66 && missing.length === 0 };
}

function parseQuery(url) {
  const raw = url.searchParams.get("ref") || "";
  if (raw) {
    const found = findBibleRefs(raw)[0];
    if (found) return found;
  }
  const book = url.searchParams.get("book") || "";
  const chapter = Number(url.searchParams.get("chapter"));
  const verse = Number(url.searchParams.get("verse") || 0);
  const end = Number(url.searchParams.get("end") || verse || 0);
  const list = String(url.searchParams.get("verses") || "")
    .split(",")
    .map((item) => Number(item))
    .filter((item) => Number.isInteger(item) && item > 0);
  if (!book || !Number.isInteger(chapter) || chapter < 1) return null;
  const index = bookIndex(book);
  if (index < 0) return null;
  return {
    book,
    chapter,
    verse: verse || null,
    end: end || null,
    verses: list.length ? list : verse ? null : null,
    list: list.length > 1,
    label: raw || book,
  };
}

export function passageFor(ref) {
  const index = bookIndex(ref.book);
  const chapter = chapterVerses(index, ref.chapter);
  if (!chapter) return { found: false, reference: ref.label || ref.book, verses: [] };
  const numbers = ref.verses?.length
    ? ref.verses
    : ref.verse
      ? Array.from({ length: (ref.end || ref.verse) - ref.verse + 1 }, (_, offset) => ref.verse + offset)
      : chapter.map((_, offset) => offset + 1);
  const verses = [];
  for (const number of numbers) {
    const text = chapter[number - 1];
    if (!text) return { found: false, reference: ref.label || ref.book, verses: [] };
    verses.push({
      book: ref.book,
      chapter: ref.chapter,
      verse: number,
      reference: `${ref.book === "Psalms" ? "Psalm" : ref.book} ${ref.chapter}:${number}`,
      text,
      preview: text.split(/\s+/).slice(0, 8).join(" "),
    });
  }
  const single = verses.length === 1;
  return {
    found: true,
    reference: ref.label || verses[0].reference,
    single,
    verses,
  };
}

function relatedFor(book, chapter, verse) {
  const index = bookIndex(book);
  if (index < 0) return [];
  const key = `${index}:${chapter}:${verse}`;
  if (relatedCache.has(key)) return relatedCache.get(key);
  const rows = getDb()
    .prepare(
      `SELECT to_book, to_chapter, to_verse, to_end_verse, votes
       FROM cross_references
       WHERE from_book = ? AND from_chapter = ? AND from_verse = ?
       ORDER BY votes DESC, to_book, to_chapter, to_verse
       LIMIT 8`
    )
    .all(index, chapter, verse);
  const items = rows.map((row) => {
    const name = bookName(row.to_book);
    const label = row.to_end_verse !== row.to_verse
      ? `${name === "Psalms" ? "Psalm" : name} ${row.to_chapter}:${row.to_verse}-${row.to_end_verse}`
      : `${name === "Psalms" ? "Psalm" : name} ${row.to_chapter}:${row.to_verse}`;
    const text = verseText(row.to_book, row.to_chapter, row.to_verse);
    return {
      reference: label,
      book: name,
      chapter: row.to_chapter,
      verse: row.to_verse,
      end: row.to_end_verse,
      votes: row.votes,
      text,
      preview: text.split(/\s+/).slice(0, 8).join(" "),
    };
  });
  relatedCache.set(key, items);
  return items;
}

function parseOsis(token) {
  const match = String(token || "").trim().match(/^((?:[1-3])?[A-Za-z]+)\.(\d+)\.(\d+)$/);
  if (!match) return null;
  const book = OSIS[match[1]];
  if (book == null) return null;
  return { book, chapter: Number(match[2]), verse: Number(match[3]) };
}

export function parseCrossReferenceText(text) {
  const lines = String(text || "").split(/\r?\n/);
  const best = new Map();
  let read = 0;
  for (const line of lines) {
    if (!line.trim() || line.startsWith("From Verse") || line.startsWith("#")) continue;
    const [fromRaw, toRaw, votesRaw] = line.split("\t");
    const votes = Number(votesRaw);
    if (!Number.isFinite(votes) || votes < 0) continue;
    const from = parseOsis(fromRaw);
    const [startRaw, endRaw] = String(toRaw || "").split("-");
    const start = parseOsis(startRaw);
    const end = endRaw ? parseOsis(endRaw) : start;
    if (!from || !start || !end) continue;
    read += 1;
    const key = `${from.book}:${from.chapter}:${from.verse}`;
    const row = {
      from,
      toBook: start.book,
      toChapter: start.chapter,
      toVerse: start.verse,
      toEnd: end.book === start.book && end.chapter === start.chapter ? end.verse : start.verse,
      votes,
    };
    const list = best.get(key) || [];
    list.push(row);
    list.sort((a, b) => b.votes - a.votes);
    best.set(key, list.slice(0, 8));
  }
  return { read, rows: [...best.values()].flat() };
}

function unzipFirstText(buffer) {
  if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) return buffer.toString("utf8");
  let offset = 0;
  while (offset + 30 < buffer.length) {
    if (buffer.readUInt32LE(offset) !== 0x04034b50) break;
    const method = buffer.readUInt16LE(offset + 8);
    const compressed = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const name = buffer.slice(offset + 30, offset + 30 + nameLength).toString("utf8");
    const start = offset + 30 + nameLength + extraLength;
    const data = buffer.slice(start, start + compressed);
    offset = start + compressed;
    if (!name.endsWith(".txt")) continue;
    if (method === 0) return data.toString("utf8");
    if (method === 8) return inflateRawSync(data).toString("utf8");
  }
  throw Object.assign(new Error("The cross-reference file could not be read."), { status: 400 });
}

export function replaceCrossReferences(text) {
  const parsed = parseCrossReferenceText(text);
  withTransaction(() => {
    getDb().prepare("DELETE FROM cross_references").run();
    const insert = getDb().prepare(
      `INSERT INTO cross_references
        (from_book, from_chapter, from_verse, to_book, to_chapter, to_verse, to_end_verse, votes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const row of parsed.rows) {
      insert.run(row.from.book, row.from.chapter, row.from.verse, row.toBook, row.toChapter, row.toVerse, row.toEnd, row.votes);
    }
  });
  relatedCache.clear();
  return { read: parsed.read, kept: parsed.rows.length };
}

async function downloadCrossReferences() {
  const response = await fetch("https://a.openbible.info/data/cross-references.zip");
  if (!response.ok) throw new Error("download failed");
  const buffer = Buffer.from(await response.arrayBuffer());
  return unzipFirstText(buffer);
}

function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readRaw(req, limit = 20_000_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error("Request too large"), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function multipartFile(buffer, contentType) {
  const boundary = String(contentType || "").split("boundary=")[1];
  if (!boundary) return null;
  const text = buffer.toString("latin1");
  const parts = text.split(`--${boundary}`);
  for (const part of parts) {
    if (!/filename=/i.test(part)) continue;
    const split = part.indexOf("\r\n\r\n");
    if (split < 0) continue;
    let body = part.slice(split + 4);
    if (body.endsWith("\r\n")) body = body.slice(0, -2);
    return Buffer.from(body, "latin1");
  }
  return null;
}

export async function handleBibleCross(req, res, { requireUser, isMaster }) {
  const url = new URL(req.url, "http://localhost");
  const path = url.pathname;
  const method = req.method;

  if (method === "GET" && path === "/api/bible/passage") {
    const ref = parseQuery(url);
    const cacheKey = url.search;
    if (!passageCache.has(cacheKey)) passageCache.set(cacheKey, ref ? passageFor(ref) : { found: false, reference: "", verses: [] });
    json(res, 200, passageCache.get(cacheKey));
    return true;
  }

  if (method === "GET" && path === "/api/bible/related") {
    const ref = parseQuery(url);
    const verse = ref?.verse || Number(url.searchParams.get("verse"));
    if (!ref || !verse) {
      json(res, 200, { items: [] });
      return true;
    }
    json(res, 200, { items: relatedFor(ref.book, ref.chapter, verse) });
    return true;
  }

  if (method === "POST" && path === "/api/admin/cross-references/import") {
    const user = await requireUser(req);
    if (!isMaster(user)) {
      json(res, 403, { error: "Master admin only" });
      return true;
    }
    const wantsProgress = req.headers["x-import-progress"] === "1";
    const sendProgress = (event) => {
      if (wantsProgress) res.write(`${JSON.stringify(event)}\n`);
    };
    if (wantsProgress) {
      res.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" });
      sendProgress({ stage: "starting", checked: 0 });
    }
    try {
      const raw = await readRaw(req);
      let text = "";
      const type = String(req.headers["content-type"] || "");
      if (type.includes("application/json")) {
        const body = JSON.parse(raw.toString("utf8") || "{}");
        if (body.text) {
          text = String(body.text);
        } else {
          sendProgress({ stage: "downloading" });
          text = await downloadCrossReferences();
        }
      } else if (type.includes("multipart/form-data")) {
        const file = multipartFile(raw, type);
        if (!file) throw Object.assign(new Error("Choose the cross-reference file."), { status: 400 });
        text = unzipFirstText(file);
      } else {
        text = unzipFirstText(raw);
      }
      sendProgress({ stage: "reading" });
      const result = replaceCrossReferences(text);
      getDb()
        .prepare("INSERT INTO audit_log (id, actor_id, action, target, created_at) VALUES (?, ?, ?, ?, ?)")
        .run(crypto.randomUUID(), user.id, "import_cross_references", String(result.kept), new Date().toISOString());
      const body = { ok: true, count: result.kept, read: result.read, summary: `${result.kept} cross references kept` };
      if (wantsProgress) {
        sendProgress({ done: true, status: 200, ...body });
        res.end();
      } else json(res, 200, body);
    } catch (error) {
      const downloadFailed = /download failed|fetch/i.test(error.message || "");
      const body = {
        error: downloadFailed
          ? "The server could not download the cross references. Upload the extracted data file instead."
          : error.message || "Import failed",
        upload: downloadFailed,
      };
      if (wantsProgress) {
        sendProgress({ done: true, status: error.status || 400, ...body, errors: [{ error: body.error }] });
        res.end();
      } else json(res, error.status || 400, body);
    }
    return true;
  }

  return false;
}
