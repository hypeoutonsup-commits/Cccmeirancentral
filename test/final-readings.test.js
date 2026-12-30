import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test, { after, before, beforeEach } from "node:test";
import ExcelJS from "exceljs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-readings-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";
process.env.WORLDWIDE_SKIP_FETCH = "1";

const ENV_NAMES = ["AI_PROVIDER", "GEMINI_API_KEY", "GEMINI_MODEL", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_AI_TOKEN", "CLOUDFLARE_AI_MODEL"];
for (const name of ENV_NAMES) delete process.env[name];

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb } = await import("../db.js");
const { calendarDate } = await import("../calendar.js");
const { resolveBibleReference } = await import("../bible-reference.js");
const { BUILTIN_READINGS, LEGACY_READINGS } = await import("../builtin-readings.js");
const explanations = await import("../explanations.js");
const daily = await import("../daily-readings.js");
const { parseCsv } = await import("../question-import.js");

setTestVerifier(async (token) => {
  if (!["master", "member", "other", "staff"].includes(token)) throw Object.assign(new Error("Invalid token"), { status: 401 });
  return { uid: token, email: `${token}@example.com`, name: `Private ${token}`, picture: "" };
});

const server = http.createServer((req, res) => handleApi(req, res));
const realFetch = globalThis.fetch;
let base;
let calls = [];
let providerMode = "ok";

const GENERATED = "This passage invites readers to trust in God's care and to remember his goodness in daily life. Its words offer hope when people face uncertainty, and they encourage a patient and thankful response. Reading it slowly can help a person notice what the passage says and consider how its message applies to ordinary choices. The invitation is to turn toward God with an open heart, seeking understanding and showing kindness to others. These words still speak to readers today and invite a careful response.";

globalThis.fetch = async (input, init = {}) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.startsWith("https://generativelanguage.googleapis.com/") || url.startsWith("https://api.cloudflare.com/")) {
    calls.push({ url, init, body: JSON.parse(init.body) });
    if (providerMode === "429") return new Response(JSON.stringify({ error: "limited" }), { status: 429 });
    if (providerMode === "500") return new Response("failure", { status: 500 });
    if (providerMode === "network") throw new Error("network failure");
    if (providerMode === "invalid") {
      return Response.json(url.includes("googleapis")
        ? { candidates: [{ content: { parts: [{ text: "Too short." }] } }] }
        : { success: true, result: { response: "Too short." } });
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
    if (url.includes("googleapis")) {
      return Response.json({ candidates: [{ content: { parts: [{ text: GENERATED }] } }] });
    }
    return Response.json({ success: true, result: { choices: [{ message: { content: GENERATED } }] } });
  }
  if (base && url.startsWith(base)) return realFetch(input, init);
  throw new Error(`Unexpected network request: ${url}`);
};

async function request(method, url, { token = "member", body } = {}) {
  const response = await realFetch(base + url, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: await response.json(), cache: response.headers.get("cache-control") };
}

const admin = (method, url, body) => request(method, url, { token: "master", body });

function gemini() {
  process.env.AI_PROVIDER = "gemini";
  process.env.GEMINI_API_KEY = "test-gemini-secret";
}

function cloudflare() {
  process.env.AI_PROVIDER = "cloudflare";
  process.env.CLOUDFLARE_ACCOUNT_ID = "testaccount";
  process.env.CLOUDFLARE_AI_TOKEN = "test-cloudflare-secret";
}

function csv(text) {
  return { filename: "readings.csv", data: Buffer.from(text).toString("base64") };
}

async function importFile(file) {
  const preview = await admin("POST", "/api/admin/daily-readings/preview", file);
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  const imported = await admin("POST", "/api/admin/daily-readings/import", { ...file, preview_token: preview.data.preview_token });
  return { preview, imported };
}

// Reset only this test file's temporary database between tests.
function reset() {
  const db = getDb();
  db.exec(`
    DELETE FROM verse_explanation_reports;
    DELETE FROM verse_explanations;
    DELETE FROM verse_explanation_clicks;
    DELETE FROM verse_explanation_usage;
    DELETE FROM daily_reading_assignments;
    DELETE FROM daily_reading_assignment_history;
    DELETE FROM daily_reading_cycles;
    DELETE FROM daily_readings;
    DELETE FROM daily_reading_import_previews;
    UPDATE verse_explanation_settings SET daily_limit = 15;
  `);
}

before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const token of ["master", "member", "other", "staff"]) await request("GET", "/api/me", { token });
  getDb().prepare("INSERT INTO admin_permissions (email, user_id, permission, granted_by, granted_at) VALUES (?, ?, ?, ?, ?)")
    .run("staff@example.com", "staff", "events", "master", new Date().toISOString());
});

beforeEach(() => {
  for (const name of ENV_NAMES) delete process.env[name];
  calls = [];
  providerMode = "ok";
  daily.resetDailyGenerationCooldown();
  reset();
});

after(async () => {
  globalThis.fetch = realFetch;
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(dir, { recursive: true, force: true });
});

test("migration is registered and legacy explanations are preserved", () => {
  assert.ok(getDb().prepare("SELECT 1 FROM schema_migrations WHERE id = '018_explanations_daily_readings'").get());
  assert.equal(BUILTIN_READINGS.length, 366);
  assert.equal(new Set(BUILTIN_READINGS.map((ref) => resolveBibleReference(ref).key)).size, 366);
  for (const ref of BUILTIN_READINGS) assert.ok(resolveBibleReference(ref).text);
});

test("explanations require login and cache normalized references", async () => {
  gemini();
  assert.equal((await request("POST", "/api/explanations", { token: null, body: { reference: "Mark 4:39" } })).status, 401);

  const [first, second] = await Promise.all([
    request("POST", "/api/explanations", { body: { reference: "Mark 4:39" } }),
    request("POST", "/api/explanations", { token: "other", body: { reference: "mark 4:39-39" } }),
  ]);
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(second.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(first.data.label, "Verse Reflection");
  assert.equal(first.cache, "no-store");
  const words = first.data.explanation.split(/\s+/).length;
  assert.ok(words >= 80 && words <= 150);

  const cached = await request("POST", "/api/explanations", { body: { reference: "  MARK   4:39 " } });
  assert.equal(cached.data.cached, true);
  assert.equal(cached.data.explanation, first.data.explanation);
  assert.equal(calls.length, 1);

  const sent = JSON.stringify(calls[0].body);
  assert.ok(sent.includes("Mark 4:39"));
  assert.ok(sent.includes(resolveBibleReference("Mark 4:39").text));
  assert.ok(!sent.includes("Private"));
  assert.ok(!sent.includes("member@example.com"));
  assert.ok(!JSON.stringify(first.data).includes("test-gemini-secret"));

  assert.equal((await request("POST", "/api/explanations", { body: { reference: "John 99:1" } })).status, 400);
  assert.equal((await request("POST", "/api/explanations", { body: { reference: "John" } })).status, 400);
});

test("Gemini and Cloudflare use configured models and default models", async () => {
  gemini();
  let result = await request("POST", "/api/explanations", { body: { reference: "John 3:16-18" } });
  assert.equal(result.status, 200);
  assert.match(calls[0].url, new RegExp(`/models/${explanations.DEFAULT_GEMINI_MODEL}:generateContent$`));
  assert.equal(calls[0].init.headers["x-goog-api-key"], "test-gemini-secret");

  getDb().exec("DELETE FROM verse_explanation_clicks");
  process.env.GEMINI_MODEL = "custom-gemini";
  result = await request("POST", "/api/explanations", { body: { reference: "John 3:17" } });
  assert.equal(result.status, 200);
  assert.match(calls[1].url, /models\/custom-gemini:generateContent$/);

  getDb().exec("DELETE FROM verse_explanation_clicks");
  cloudflare();
  result = await request("POST", "/api/explanations", { body: { reference: "John 3:18" } });
  assert.equal(result.status, 200);
  assert.equal(calls[2].url, `https://api.cloudflare.com/client/v4/accounts/testaccount/ai/run/${explanations.DEFAULT_CLOUDFLARE_MODEL}`);
  assert.equal(calls[2].init.headers.authorization, "Bearer test-cloudflare-secret");

  getDb().exec("DELETE FROM verse_explanation_clicks");
  process.env.CLOUDFLARE_AI_MODEL = "@cf/meta/llama-4-scout-17b-16e-instruct";
  result = await request("POST", "/api/explanations", { body: { reference: "John 3:19" } });
  assert.equal(result.status, 200);
  assert.match(calls[3].url, /llama-4-scout-17b-16e-instruct$/);
});

test("provider errors and invalid output return a safe retry message", async () => {
  gemini();
  for (const mode of ["429", "500", "network", "invalid"]) {
    providerMode = mode;
    const result = await request("POST", "/api/explanations", { body: { reference: "Luke 2:11" } });
    assert.equal(result.status, mode === "429" ? 429 : 503);
    assert.equal(result.data.error, "Try again later");
    assert.equal(explanations.savedExplanation("Luke 2:11"), null);
  }
  providerMode = "ok";
  assert.equal((await request("POST", "/api/explanations", { body: { reference: "Luke 2:11" } })).status, 200);
});

test("daily explanation limit is enforced per member and configurable by admin", async () => {
  gemini();
  const initial = await admin("GET", "/api/admin/explanations");
  assert.equal(initial.data.daily_limit, 15);
  assert.equal((await request("PUT", "/api/admin/explanations/settings", { body: { daily_limit: 100 } })).status, 403);
  assert.equal((await admin("PUT", "/api/admin/explanations/settings", { daily_limit: -1 })).status, 400);
  assert.equal((await admin("PUT", "/api/admin/explanations/settings", { daily_limit: 2 })).status, 200);

  for (const reference of ["Acts 1:1", "Acts 1:2", "Acts 1:3"]) {
    assert.equal((await request("POST", "/api/explanations", { body: { reference } })).status, 200);
  }
  const limited = await request("POST", "/api/explanations", { body: { reference: "Acts 1:4" } });
  assert.equal(limited.status, 429);
  assert.match(limited.data.error, /daily limit/);
  assert.equal((await request("POST", "/api/explanations", { body: { reference: "Acts 1:1" } })).status, 200);
  assert.equal((await request("POST", "/api/explanations", { token: "other", body: { reference: "Acts 1:4" } })).status, 200);

  getDb().prepare("UPDATE verse_explanation_clicks SET created_at = '2000-01-01T00:00:00.000Z' WHERE user_id = 'member'").run();
  assert.equal((await request("POST", "/api/explanations", { body: { reference: "Acts 1:5" } })).status, 200);
});

test("missing provider configuration disables explanations", async () => {
  for (const configure of [
    () => {},
    () => { process.env.AI_PROVIDER = "gemini"; },
    () => { process.env.AI_PROVIDER = "cloudflare"; process.env.CLOUDFLARE_ACCOUNT_ID = "testaccount"; },
    () => { process.env.AI_PROVIDER = "unknown"; process.env.GEMINI_API_KEY = "unused"; },
  ]) {
    for (const name of ENV_NAMES) delete process.env[name];
    configure();
    const status = await request("GET", "/api/explanations/status");
    assert.equal(status.data.enabled, false);
    const result = await request("POST", "/api/explanations", { body: { reference: "John 1:1" } });
    assert.equal(result.status, 503);
    const listing = await admin("GET", "/api/admin/explanations");
    assert.equal(listing.data.enabled, false);
  }
  assert.equal(calls.length, 0);
});

test("members report explanations and admins edit, replace, and delete them", async () => {
  gemini();
  await request("POST", "/api/explanations", { body: { reference: "Romans 5:8" } });
  assert.equal((await request("POST", "/api/explanations/report", { body: { reference: "Romans 5:8", reason: "Please review" } })).status, 200);
  assert.equal((await request("GET", "/api/admin/explanations")).status, 403);
  assert.equal((await request("GET", "/api/admin/explanations", { token: "staff" })).status, 403);

  let listing = await admin("GET", "/api/admin/explanations?reported=1");
  assert.equal(listing.data.explanations.length, 1);
  assert.equal(listing.data.explanations[0].reports[0].reason, "Please review");

  const edited = await admin("PUT", "/api/admin/explanations", { reference: "Romans 5:8", explanation: "An explanation written by the church." });
  assert.equal(edited.status, 200);
  assert.equal(edited.data.label, "admin-written");
  const read = await request("POST", "/api/explanations", { body: { reference: "Romans 5:8" } });
  assert.equal(read.data.explanation, "An explanation written by the church.");
  assert.equal(read.data.label, "admin-written");

  const replaced = await admin("POST", "/api/admin/explanations/replace", { reference: "Romans 5:8" });
  assert.equal(replaced.status, 200);
  assert.equal(replaced.data.label, "Verse Reflection");

  assert.equal((await request("DELETE", "/api/admin/explanations", { body: { reference: "Romans 5:8" } })).status, 403);
  assert.equal((await admin("DELETE", "/api/admin/explanations", { reference: "Romans 5:8" })).status, 200);
  listing = await admin("GET", "/api/admin/explanations");
  assert.equal(listing.data.explanations.length, 0);
});

test("CSV and Excel imports preview, update, and validate daily readings", async () => {
  const file = csv('day,reference,explanation\n9,John 3:16,"Love, shown to all.\nSecond line."\n2,Psalms 23:1-3,\n');
  assert.equal((await request("POST", "/api/admin/daily-readings/preview", { body: file })).status, 403);
  const preview = await admin("POST", "/api/admin/daily-readings/preview", file);
  assert.equal(preview.status, 200);
  assert.equal(preview.data.created, 2);
  assert.deepEqual(preview.data.errors, []);
  assert.equal(getDb().prepare("SELECT COUNT(*) AS n FROM daily_readings").get().n, 0);

  assert.equal((await admin("POST", "/api/admin/daily-readings/import", file)).status, 400);
  const imported = await admin("POST", "/api/admin/daily-readings/import", { ...file, preview_token: preview.data.preview_token });
  assert.equal(imported.status, 200, JSON.stringify(imported.data));
  assert.equal(imported.data.created, 2);

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Readings");
  sheet.addRow(["day", "reference", "explanation"]);
  sheet.addRow([5, "jn 3:16", "Updated explanation"]);
  sheet.addRow([6, "Romans 12:2", ""]);
  const xlsx = { filename: "readings.xlsx", data: Buffer.from(await workbook.xlsx.writeBuffer()).toString("base64") };
  const second = await importFile(xlsx);
  assert.equal(second.preview.data.created, 1);
  assert.equal(second.preview.data.updated, 1);
  assert.equal(second.imported.status, 200);

  const invalid = csv("day,reference,explanation\n1,John 99:1,Bad\n2,Genesis 1:1,Good\n");
  const bad = await importFile(invalid);
  assert.equal(bad.preview.data.errors.length, 1);
  assert.equal(bad.preview.data.errors[0].row, 2);
  assert.equal(bad.imported.status, 400);

  let list = await admin("GET", "/api/admin/daily-readings?q=Updated");
  assert.equal(list.data.readings.length, 1);
  const john = list.data.readings[0];
  assert.equal(john.day, "5");
  assert.equal(john.text, resolveBibleReference("John 3:16").text);

  assert.equal((await admin("POST", "/api/admin/daily-readings", { day: "A", reference: "Acts 2:1", explanation: "Manual" })).status, 201);
  assert.equal((await admin("POST", "/api/admin/daily-readings", { day: "A", reference: "Acts 2:1", explanation: "Duplicate" })).status, 409);
  assert.equal((await admin("PATCH", `/api/admin/daily-readings/${john.id}`, { explanation: "=Edited" })).status, 200);
  assert.equal((await admin("PATCH", `/api/admin/daily-readings/${john.id}`, { hidden: true })).status, 200);

  list = await admin("GET", "/api/admin/daily-readings");
  assert.equal(list.data.readings.find((row) => row.id === john.id).hidden, true);
  const content = await request("GET", "/daily-commit/offline");
  assert.ok(content.data.days.every((day) => day.reference !== "John 3:16"));

  const exported = await admin("GET", "/api/admin/daily-readings/export?format=csv");
  assert.equal(exported.status, 200);
  const table = parseCsv(Buffer.from(exported.data.data, "base64").toString("utf8"));
  assert.deepEqual(table[0], ["day", "reference", "explanation"]);
  assert.equal(table.length, 5);
  const roundTrip = await admin("POST", "/api/admin/daily-readings/preview", { filename: "export.csv", data: exported.data.data });
  assert.equal(roundTrip.data.rows.find((row) => row.reference === "John 3:16").explanation, "=Edited");

  const excel = await admin("GET", "/api/admin/daily-readings/export?format=xlsx");
  const exportedBook = new ExcelJS.Workbook();
  await exportedBook.xlsx.load(Buffer.from(excel.data.data, "base64"));
  assert.equal(exportedBook.worksheets[0].rowCount, 5);

  assert.equal((await admin("PATCH", `/api/admin/daily-readings/${john.id}`, { hidden: false })).status, 200);
});

test("daily assignments are random, saved, shared, and preassigned for 30 days", async (t) => {
  const random = t.mock.method(crypto, "randomInt");
  const first = await request("GET", "/daily-commit/offline");
  assert.equal(first.status, 200);
  assert.equal(first.data.days.length, 30);
  assert.equal(first.data.days[0].date, calendarDate(new Date()));
  assert.equal(new Set(first.data.days.map((day) => day.reference)).size, 30);
  assert.ok(random.mock.callCount() >= 30);

  const second = await request("GET", "/daily-commit/offline", { token: "other" });
  assert.deepEqual(second.data.days, first.data.days);
  assert.equal(getDb().prepare("SELECT COUNT(*) AS n FROM daily_reading_assignments").get().n, 30);

  const tomorrow = daily.scheduledReadings(Date.now() + 86400000);
  assert.deepEqual(tomorrow.slice(0, 29), first.data.days.slice(1));

  // 23:30 UTC is already the following day in Lagos.
  const boundary = new Date(Date.now() + 40 * 86400000);
  boundary.setUTCHours(23, 30, 0, 0);
  const lagos = daily.scheduledReadings(boundary.getTime(), 1)[0];
  assert.equal(lagos.date, calendarDate(boundary, "Africa/Lagos"));
});

test("cycles avoid repeats, defer the last 14 readings, and include newly added readings", () => {
  const refs = BUILTIN_READINGS.slice(0, 20);
  for (const [index, reference] of refs.entries()) {
    daily.addDailyReading({ day: String(index + 1), reference, explanation: `Explanation ${index + 1}` });
  }
  resetAssignments();
  const start = Date.now();
  const at = (day) => start + day * 86400000;

  const first = daily.scheduledReadings(at(0), 1);
  const added = daily.addDailyReading({ day: "new", reference: BUILTIN_READINGS[30], explanation: "New reading" });
  const listing = daily.listDailyReadings({ now: at(0) });
  assert.notEqual(listing.readings.find((row) => row.id === added.id).assigned_date, first[0].date);
  assert.equal(daily.scheduledReadings(at(0), 1)[0].reference, first[0].reference);

  const rest = daily.scheduledReadings(at(1), 20);
  const cycle = [...first, ...rest].map((day) => day.reference);
  assert.equal(cycle.length, 21);
  assert.equal(new Set(cycle).size, 21);
  assert.ok(cycle.includes(BUILTIN_READINGS[30]));

  const next = daily.scheduledReadings(at(21), 21).map((day) => day.reference);
  assert.equal(new Set(next).size, 21);
  const last14 = new Set(cycle.slice(-14));
  for (const reference of next.slice(0, 7)) assert.ok(!last14.has(reference), `${reference} repeated too soon`);
});

function resetAssignments() {
  getDb().exec("DELETE FROM daily_reading_assignments; DELETE FROM daily_reading_cycles;");
}

test("small collections continue through new cycles", () => {
  daily.addDailyReading({ reference: "John 1:1", explanation: "One" });
  daily.addDailyReading({ reference: "John 1:2", explanation: "Two" });
  const days = daily.scheduledReadings(Date.now(), 30);
  assert.equal(days.length, 30);
  for (let i = 1; i < days.length; i += 1) assert.notEqual(days[i].reference, days[i - 1].reference);
});

test("daily explanations follow imported, saved or generated, and reflection fallbacks", async () => {
  daily.addDailyReading({ reference: "John 3:16", explanation: "Imported explanation" });
  daily.addDailyReading({ reference: "John 3:17", explanation: "" });
  daily.addDailyReading({ reference: "John 3:18", explanation: "" });
  await admin("PUT", "/api/admin/explanations", { reference: "John 3:16", explanation: "Lower priority" });
  await admin("PUT", "/api/admin/explanations", { reference: "John 3:17", explanation: "Saved admin explanation" });

  let days = daily.scheduledReadings();
  const find = (reference) => days.find((day) => day.reference === reference);
  assert.equal(find("John 3:16").explanation, "Imported explanation");
  assert.equal(find("John 3:16").explanation_label, "admin-written");
  assert.equal(find("John 3:17").explanation, "Saved admin explanation");
  assert.equal(find("John 3:17").explanation_label, "admin-written");
  assert.equal(find("John 3:18").explanation, daily.REFLECTION);
  assert.equal(find("John 3:18").explanation_label, "");

  gemini();
  providerMode = "429";
  days = await daily.dailyContent();
  assert.equal(find("John 3:18").explanation, daily.REFLECTION);
  assert.equal(calls.length, 1);

  daily.resetDailyGenerationCooldown();
  providerMode = "ok";
  calls = [];
  const response = await request("GET", "/daily-commit/offline");
  days = response.data.days;
  assert.equal(find("John 3:18").explanation, GENERATED);
  assert.equal(find("John 3:18").explanation_label, "Verse Reflection");
  assert.equal(calls.length, 1);
  assert.equal(getDb().prepare("SELECT COUNT(*) AS n FROM verse_explanation_usage").get().n, 0);
});

test("switching from built-in readings to church readings preserves assignment history", async () => {
  const initial = daily.scheduledReadings();
  assert.equal(initial.length, 30);
  await admin("POST", "/api/admin/daily-readings", { reference: "Acts 3:1", explanation: "Church reading" });
  const next = daily.scheduledReadings();
  assert.ok(next.every((day) => day.reference === "Acts 3:1"));
  assert.equal(getDb().prepare("SELECT COUNT(*) AS n FROM daily_reading_assignment_history").get().n, 30);

  const id = getDb().prepare("SELECT id FROM daily_readings").get().id;
  await admin("PATCH", `/api/admin/daily-readings/${id}`, { hidden: true });
  const fallback = daily.scheduledReadings();
  assert.ok(fallback.every((day) => BUILTIN_READINGS.includes(day.reference)));
});

test("migration seeds all previous explanations", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE users (id TEXT PRIMARY KEY);");
    db.exec(fs.readFileSync(new URL("../migrations/018_explanations_daily_readings.sql", import.meta.url), "utf8"));
    const rows = db.prepare("SELECT reference, explanation FROM verse_explanations").all();
    const initialLegacy = Object.fromEntries(rows.map((row) => [row.reference, row.explanation]));
    assert.deepEqual(initialLegacy, Object.fromEntries(LEGACY_READINGS));
  } finally {
    db.close();
  }
});
