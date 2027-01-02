import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { findBibleRefs } from "../src/bibleRefs.js";
import { kjvCompleteness, parseCrossReferenceText, replaceCrossReferences } from "../bible-cross.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-batch2-bible-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";
process.env.AUTH_SIGNUP_FLOW_ENABLED = "true";
process.env.WORLDWIDE_SKIP_FETCH = "1";

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb } = await import("../db.js");

const people = {
  master: { uid: "master", email: "master@example.com", name: "Master", picture: "" },
  member: { uid: "member", email: "member@example.com", name: "Member", picture: "" },
};

setTestVerifier(async (token) => {
  const person = people[token];
  if (!person) throw Object.assign(new Error("Invalid token"), { status: 401 });
  return person;
});

const server = http.createServer((req, res) => handleApi(req, res));
let base;

async function request(method, url, { token, body, headers } = {}) {
  const response = await fetch(base + url, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let data = {};
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  return { status: response.status, data };
}

before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  await request("POST", "/api/signup", { token: "master" });
  await request("POST", "/api/signup", { token: "member" });
  getDb().prepare("UPDATE users SET terms_accepted_at = ?, onboarding_completed_at = ? WHERE id IN ('master', 'member')").run(new Date().toISOString(), new Date().toISOString());
});

after(async () => {
  await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
});

const CASES = [
  ["John 3:16", "John 3:16"],
  ["Jn 3:16", "John 3:16"],
  ["jn. 3:16", "John 3:16"],
  ["1 Cor 13:4-7", "1 Corinthians 13:4-7"],
  ["Luke 2:34-38", "Luke 2:34-38"],
  ["John 3:16, 18", "John 3:16, 18"],
  ["Psalm 23", "Psalm 23"],
  ["Psalms 23", "Psalm 23"],
  ["Ps 23", "Psalm 23"],
  ["Gen 1:1", "Genesis 1:1"],
  ["Ex 20:3", "Exodus 20:3"],
  ["Matt 5:9", "Matthew 5:9"],
  ["Mt 5:9", "Matthew 5:9"],
  ["Mk 1:1", "Mark 1:1"],
  ["Lk 2:1", "Luke 2:1"],
  ["Rom 8:28", "Romans 8:28"],
  ["2 Cor 5:17", "2 Corinthians 5:17"],
  ["Gal 5:22", "Galatians 5:22"],
  ["Eph 2:8", "Ephesians 2:8"],
  ["Phil 4:13", "Philippians 4:13"],
  ["Heb 11:1", "Hebrews 11:1"],
  ["Jas 1:5", "James 1:5"],
  ["1 Pet 5:7", "1 Peter 5:7"],
  ["Rev 21:4", "Revelation 21:4"],
  ["Jean 3:16", "John 3:16"],
  ["Math 5:9", "Matthew 5:9"],
  ["Marc 1:1", "Mark 1:1"],
  ["Mc 1:1", "Mark 1:1"],
  ["Luc 2:1", "Luke 2:1"],
  ["Actes 2:1", "Acts 2:1"],
  ["Apoc 21:4", "Revelation 21:4"],
  ["Jacq 1:5", "James 1:5"],
  ["Jér 29:11", "Jeremiah 29:11"],
  ["Es 40:31", "Isaiah 40:31"],
  ["Ez 36:26", "Ezekiel 36:26"],
  ["1 Rois 3:9", "1 Kings 3:9"],
  ["Juges 6:12", "Judges 6:12"],
  ["Néh 8:10", "Nehemiah 8:10"],
  ["Esdras 7:10", "Ezra 7:10"],
  ["Éph 2:8", "Ephesians 2:8"],
  ["Hébr 11:1", "Hebrews 11:1"],
  ["1 Thss 5:16", "1 Thessalonians 5:16"],
  ["1 Pi 5:7", "1 Peter 5:7"],
  ["Tite 2:11", "Titus 2:11"],
  ["Zac 4:6", "Zechariah 4:6"],
  ["Mich 6:8", "Micah 6:8"],
];

test("the bundled KJV used by the Bible page has all 66 books", () => {
  const check = kjvCompleteness();
  assert.equal(check.books, 66);
  assert.deepEqual(check.missing, []);
  assert.equal(check.complete, true);
});

test("the reference finder recognises English, French, ranges, lists and whole chapters", () => {
  assert.ok(CASES.length >= 40);
  for (const [text, label] of CASES) {
    const found = findBibleRefs(`Read ${text} today`);
    assert.equal(found.length, 1, text);
    assert.equal(found[0].label, label, text);
  }
});

test("ordinary words, longer words, and clock times stay plain", () => {
  for (const text of ["I will mark the door", "the job is done", "John said hello", "Meet at 3:16 PM", "chapter 3", "3:16", "Johnson 3:16", ""]) {
    assert.deepEqual(findBibleRefs(text), [], text);
  }
  assert.doesNotThrow(() => findBibleRefs(null));
  assert.doesNotThrow(() => findBibleRefs({ odd: true }));
});

test("passage text, a missing verse, and related verses follow the Bible page sign-in rules", async () => {
  const single = await request("GET", "/api/bible/passage?ref=" + encodeURIComponent("John 3:16"));
  assert.equal(single.status, 200);
  assert.equal(single.data.found, true);
  assert.equal(single.data.single, true);
  assert.match(single.data.verses[0].text, /God so loved the world/);

  const range = await request("GET", "/api/bible/passage?ref=" + encodeURIComponent("John 3:16-18"));
  assert.equal(range.data.verses.length, 3);
  assert.equal(range.data.verses[0].preview.split(" ").length <= 8, true);

  const missing = await request("GET", "/api/bible/passage?ref=" + encodeURIComponent("John 3:99"));
  assert.equal(missing.status, 200);
  assert.equal(missing.data.found, false);

  const sample = [
    "From Verse\tTo Verse\tVotes\t#sample",
    "John.3.16\tRom.5.8\t80",
    "John.3.16\t1John.4.9\t40",
    "John.3.16\tGen.1.1\t-3",
    "John.3.16\tEph.2.8\t12",
  ].join("\n");
  const parsed = parseCrossReferenceText(sample);
  assert.equal(parsed.rows.length, 3);
  assert.equal(parsed.rows.some((row) => row.votes < 0), false);
  replaceCrossReferences(sample);
  replaceCrossReferences(sample);
  assert.equal(getDb().prepare("SELECT COUNT(*) AS n FROM cross_references").get().n, 3);

  const related = await request("GET", "/api/bible/related?book=John&chapter=3&verse=16");
  assert.equal(related.status, 200);
  assert.equal(related.data.items.length, 3);
  assert.equal(related.data.items[0].reference, "Romans 5:8");
  assert.match(related.data.items[0].text, /God commendeth/);
});

test("only the master admin can import cross references, and a sample file can be imported twice", async () => {
  const sample = "From Verse\tTo Verse\tVotes\nJohn.3.16\tRom.5.8\t9\nJohn.3.16\tPs.23.1\t4\n";
  const denied = await request("POST", "/api/admin/cross-references/import", { token: "member", body: { text: sample } });
  assert.equal(denied.status, 403);
  const first = await request("POST", "/api/admin/cross-references/import", { token: "master", body: { text: sample } });
  assert.equal(first.status, 200);
  assert.equal(first.data.count, 2);
  const second = await request("POST", "/api/admin/cross-references/import", { token: "master", body: { text: sample } });
  assert.equal(second.status, 200);
  assert.equal(second.data.count, 2);
  assert.equal(getDb().prepare("SELECT COUNT(*) AS n FROM cross_references WHERE from_verse = 16").get().n, 2);
  const log = getDb().prepare("SELECT action FROM audit_log WHERE action = 'import_cross_references'").all();
  assert.ok(log.length >= 2);
});
