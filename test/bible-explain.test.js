import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test, { after, before, beforeEach } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-bible-explain-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";
process.env.WORLDWIDE_SKIP_FETCH = "1";

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb, prepareExplanations } = await import("../db.js");
const { stripPastorNote } = await import("../explanation-text.js");
const jobs = await import("../explanation-jobs.js");
const explanations = await import("../explanations.js");

setTestVerifier(async (token) => {
  if (!["master", "member"].includes(token)) throw Object.assign(new Error("Invalid token"), { status: 401 });
  return { uid: token, email: `${token}@example.com`, name: token, picture: "" };
});

const BODY = "This passage invites readers to trust in God's care and to remember his goodness in daily life. Its words offer hope when people face uncertainty, and they encourage a patient and thankful response. Reading it slowly can help a person notice what the passage says and consider how its message applies to ordinary choices. The invitation is to turn toward God with an open heart, seeking understanding and showing kindness to others. These words still speak to readers today and invite a careful response.";
const PASTOR = "Speak with your pastor about your church's teaching.";
const SECRET = "bible-explain-key";
const realFetch = globalThis.fetch;
const server = http.createServer((req, res) => handleApi(req, res));
let base;
let providerCalls = [];
let clock = Date.parse("2027-03-10T08:00:00.000Z");

async function request(method, url, { token = "member", body } = {}) {
  const response = await realFetch(base + url, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: await response.json() };
}

before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const token of ["master", "member"]) await request("GET", "/api/me", { token });
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith("https://generativelanguage.googleapis.com/")) {
      providerCalls.push(JSON.parse(init.body));
      return Response.json({ candidates: [{ content: { parts: [{ text: `${BODY} ${PASTOR}` }] } }] });
    }
    if (url.startsWith("/")) return realFetch(base + url, init);
    throw new Error(`Unexpected network request: ${url}`);
  };
});

beforeEach(() => {
  const db = getDb();
  db.exec("DELETE FROM verse_explanations; DELETE FROM explanation_jobs; DELETE FROM explanation_job_requests;");
  db.prepare("UPDATE verse_explanation_settings SET bulk_daily_cap = 450").run();
  process.env.AI_PROVIDER = "gemini";
  process.env.GEMINI_API_KEY = SECRET;
  providerCalls = [];
  clock += 3 * 24 * 60 * 60_000;
});

after(async () => {
  globalThis.fetch = realFetch;
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(dir, { recursive: true, force: true });
});

test("the pastor sentence is never requested, saved, or returned", async () => {
  assert.equal(BODY.trim().split(/\s+/).length >= 80, true);
  const made = await request("POST", "/api/explanations", { body: { reference: "Genesis 1:1" } });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  assert.equal(made.data.label, "Verse Reflection");
  assert.equal(made.data.explanation, BODY);
  assert.doesNotMatch(made.data.explanation, /pastor/i);
  const sent = JSON.stringify(providerCalls[0]);
  assert.doesNotMatch(sent, /Speak with your pastor/);
  const row = getDb().prepare("SELECT * FROM verse_explanations WHERE reference = 'Genesis 1:1'").get();
  assert.equal(row.explanation, BODY);
  assert.deepEqual([row.book, row.chapter, row.verse, row.verse_end], [0, 1, 1, 1]);

  getDb().prepare("UPDATE verse_explanations SET explanation = ? WHERE reference_key = 'genesis 1:1'").run(`${BODY} ${PASTOR}`);
  const shown = await request("GET", "/api/explanations/saved?reference=Genesis%201:1");
  assert.equal(shown.data.explanation.explanation, BODY);
  prepareExplanations();
  assert.equal(getDb().prepare("SELECT explanation FROM verse_explanations WHERE reference_key = 'genesis 1:1'").get().explanation, BODY);
  assert.equal(stripPastorNote(`Keep this. ${PASTOR}`), "Keep this.");
});

test("a saved explanation is found by book, chapter, and verse without calling the provider again", async () => {
  const first = await request("POST", "/api/explanations", { body: { reference: "Psalm 23:1" } });
  assert.equal(first.status, 200);
  assert.equal(providerCalls.length, 1);
  const again = await request("POST", "/api/explanations", { body: { reference: "Psalms 23:1" } });
  assert.equal(again.data.cached, true);
  assert.equal(again.data.explanation, first.data.explanation);
  assert.equal(providerCalls.length, 1);
  const row = getDb().prepare("SELECT book, chapter, verse FROM verse_explanations").get();
  assert.deepEqual([row.book, row.chapter, row.verse], [18, 23, 1]);
});

test("background generation walks Genesis onward, waits 10 seconds, and stops at 450 in a rolling day", async () => {
  assert.equal(jobs.PACE_MS, 10_000);
  assert.equal(jobs.jobStatus(clock).daily_cap, 450);
  getDb().prepare(
    `INSERT INTO verse_explanations (reference_key, reference, explanation, source, book, chapter, verse, verse_end, created_at, updated_at)
     VALUES ('genesis 1:1', 'Genesis 1:1', 'Already saved.', 'admin', 0, 1, 1, 1, ?, ?)`
  ).run(new Date(clock).toISOString(), new Date(clock).toISOString());

  jobs.startExplanationJob({ start_book: 0, start_chapter: 1, end_book: 0, end_chapter: 1 }, "master", clock);
  assert.equal(await jobs.runExplanationStep(clock), jobs.PACE_MS);
  assert.match(providerCalls[0].contents[0].parts[0].text, /^Bible reference: Genesis 1:2\n/);
  assert.equal(jobs.jobStatus(clock).job.position, "Genesis 1:3");

  clock += 1000;
  assert.equal(await jobs.runExplanationStep(clock), jobs.PACE_MS - 1000);
  assert.equal(providerCalls.length, 1);

  // 450 requests inside the last 24 hours block the next one, even after Pacific midnight.
  getDb().exec("DELETE FROM explanation_job_requests");
  const start = clock;
  const insert = getDb().prepare("INSERT INTO explanation_job_requests (requested_at) VALUES (?)");
  for (let i = 0; i < 450; i += 1) insert.run(new Date(start - (449 - i) * 60_000).toISOString());
  const blocked = await jobs.runExplanationStep(clock);
  assert.equal(providerCalls.length, 1);
  assert.equal(jobs.jobStatus(clock).job.wait_reason, "cap");
  assert.ok(blocked > 0);
  clock = start - 449 * 60_000 + 24 * 60 * 60_000 + 1;
  assert.equal(await jobs.runExplanationStep(clock), jobs.PACE_MS);
  assert.equal(providerCalls.length, 2);
  assert.equal(explanations.explanationLabel("ai"), "Verse Reflection");
});
