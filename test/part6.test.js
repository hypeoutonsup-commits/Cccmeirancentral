import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test, { after, before, beforeEach } from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-part6-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";
process.env.WORLDWIDE_SKIP_FETCH = "1";
for (const name of ["AI_PROVIDER", "GEMINI_API_KEY", "GEMINI_MODEL", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_AI_TOKEN", "CLOUDFLARE_AI_MODEL"]) {
  delete process.env[name];
}

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb } = await import("../db.js");
const { calendarDate } = await import("../calendar.js");
const { explanationChunkId } = await import("../explanation-chunks.js");
const jobs = await import("../explanation-jobs.js");
const { BIBLE_URL } = await import("../src/bible.js");

setTestVerifier(async (token) => {
  if (!["master", "member"].includes(token)) throw Object.assign(new Error("Invalid token"), { status: 401 });
  return { uid: token, email: `${token}@example.com`, name: `Private ${token}`, picture: "" };
});

const GENERATED = "This passage invites readers to trust in God's care and to remember his goodness in daily life. Its words offer hope when people face uncertainty, and they encourage a patient and thankful response. Reading it slowly can help a person notice what the passage says and consider how its message applies to ordinary choices. The invitation is to turn toward God with an open heart, seeking understanding and showing kindness to others. These words still speak to readers today and invite a careful response.";
const SECRET = "part6-test-key";
const realFetch = globalThis.fetch;
const server = http.createServer((req, res) => handleApi(req, res));
let base;
let provider;
let providerCalls = [];
// Each test starts on its own day, so pacing and the daily cap never carry over.
let clock = Date.parse("2027-01-10T08:00:00.000Z");
const good = () => Response.json({ candidates: [{ content: { parts: [{ text: GENERATED }] } }] });

async function request(method, url, { token = "member", body } = {}) {
  const response = await realFetch(base + url, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: await response.json(), headers: response.headers };
}
const admin = (method, url, body) => request(method, url, { token: "master", body });
const JOB = "/api/admin/explanations/job";
const PSALM_117 = { start_book: 18, start_chapter: 117, end_book: 18, end_chapter: 117 };

function saveExplanation(reference, explanation, source = "ai", updated = "2026-12-01T00:00:00.000Z") {
  getDb().prepare(
    `INSERT INTO verse_explanations (reference_key, reference, explanation, source, provider, model, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'test', 'test', ?, ?)`
  ).run(reference.toLowerCase(), reference, explanation, source, updated, updated);
}
const explanation = (reference) => getDb().prepare("SELECT * FROM verse_explanations WHERE reference = ?").get(reference);

// Client code runs against in-memory storage and a scripted API.
const store = new Map();
const local = new Map();
const state = { installed: false, online: true, api: async () => ({}), fetched: [] };
let client;

async function buildClient() {
  const outfile = path.join(dir, "client.cjs");
  await build({
    stdin: {
      contents: `
        export * from "./src/offline/installed.js";
        export * from "./src/offline/explanations.js";
        export * as daily from "./src/offline/daily.js";
        export * as content from "./src/offline/content.js";
        export * as game from "./src/offline/game.js";
        export * as lessons from "./src/offline/lessons.js";
        export { loadBible } from "./src/bible.js";
      `,
      resolveDir: root,
    },
    outfile, bundle: true, platform: "node", format: "cjs", logLevel: "silent",
    plugins: [{
      name: "mocks",
      setup(b) {
        b.onResolve({ filter: /(^|\/)apiClient$/ }, () => ({ path: "api", namespace: "mock" }));
        b.onResolve({ filter: /firebase\/config$/ }, () => ({ path: "firebase", namespace: "mock" }));
        b.onResolve({ filter: /^\.\/storage$/ }, () => ({ path: "storage", namespace: "mock" }));
        b.onLoad({ filter: /.*/, namespace: "mock" }, (args) => ({
          contents: {
            api: "export const api = (...args) => globalThis.__part6.api(...args);",
            firebase: `export const auth = { currentUser: { uid: "member", getIdToken: async () => "member" } };`,
            storage: `
              const d = globalThis.__part6Store;
              export async function readData(k, fallback = null) { return d.has(k) ? structuredClone(d.get(k)) : fallback; }
              export async function writeData(k, v) { d.set(k, structuredClone(v)); }
              export async function updateData(k, fallback, fn) { const v = fn(d.has(k) ? structuredClone(d.get(k)) : fallback); d.set(k, structuredClone(v)); return v; }
              export async function updateMany() { throw new Error("Not used in these tests"); }
              export async function removeData(fn) { for (const k of [...d.keys()]) if (fn(k)) d.delete(k); }
              export async function listData(fn = () => true) { return [...d].filter(([k]) => fn(k)).map(([key, value]) => ({ key, value: structuredClone(value) })); }
            `,
          }[args.path],
        }));
      },
    }],
  });
  const load = createRequire(import.meta.url);
  // A fresh copy each time stands for a newly opened page.
  return () => {
    delete load.cache[load.resolve(outfile)];
    return load(outfile);
  };
}

let openPage;

before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const token of ["master", "member"]) await request("GET", "/api/me", { token });

  globalThis.fetch = async (input, init = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith("https://generativelanguage.googleapis.com/")) {
      providerCalls.push(JSON.parse(init.body));
      return provider();
    }
    state.fetched.push(url);
    if (!navigator.onLine) throw new TypeError("Failed to fetch");
    if (url === BIBLE_URL) return new Response(fs.readFileSync(path.join(root, "public", url)));
    if (url.startsWith("/")) return realFetch(base + url, init);
    throw new Error(`Unexpected network request: ${url}`);
  };

  globalThis.__part6 = state;
  globalThis.__part6Store = store;
  globalThis.indexedDB = {};
  globalThis.window = new EventTarget();
  window.matchMedia = (query) => ({ matches: state.installed && query === "(display-mode: standalone)" });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { get onLine() { return state.online; } } });
  globalThis.localStorage = {
    getItem: (key) => (local.has(key) ? local.get(key) : null),
    setItem: (key, value) => local.set(key, String(value)),
    removeItem: (key) => local.delete(key),
  };
  openPage = await buildClient();
});

beforeEach(() => {
  const db = getDb();
  db.exec(`
    DELETE FROM verse_explanations;
    DELETE FROM explanation_jobs;
    DELETE FROM explanation_job_usage;
    DELETE FROM explanation_job_requests;
    UPDATE verse_explanation_settings SET bulk_daily_cap = 450;
  `);
  process.env.AI_PROVIDER = "gemini";
  process.env.GEMINI_API_KEY = SECRET;
  provider = good;
  providerCalls = [];
  clock += 3 * 24 * 60 * 60_000;
  store.clear();
  local.clear();
  Object.assign(state, { installed: false, online: true, api: async () => ({}), fetched: [] });
  delete globalThis.caches;
  client = openPage();
});

after(async () => {
  globalThis.fetch = realFetch;
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(dir, { recursive: true, force: true });
});

const step = () => jobs.runExplanationStep(clock);
const job = () => jobs.jobStatus(clock).job;

test("a bulk job generates only missing explanations, one paced request at a time", async () => {
  saveExplanation("Psalm 117:1", "Written by an administrator.", "admin");
  const started = jobs.startExplanationJob({ ...PSALM_117, end_chapter: 118 }, "master", clock);
  assert.equal(started.job.status, "running");
  assert.equal(started.job.range, "Psalm 117 to Psalm 118");
  assert.equal(started.job.total, 31);

  assert.equal(await step(), jobs.PACE_MS);
  assert.equal(providerCalls.length, 1);
  assert.match(providerCalls[0].contents[0].parts[0].text, /^Bible reference: Psalm 117:2\nKJV text: /);
  assert.doesNotMatch(JSON.stringify(providerCalls), /master|Private|example\.com/);

  clock += 1000;
  assert.equal(await step(), jobs.PACE_MS - 1000, "a request that comes too soon waits");
  assert.equal(providerCalls.length, 1);
  clock += jobs.PACE_MS - 1000;
  await step();
  assert.equal(providerCalls.length, 2);

  for (let i = 0; i < 40 && job().status === "running"; i++) {
    clock += jobs.PACE_MS;
    await step();
  }
  const done = job();
  assert.equal(done.status, "finished");
  assert.equal(done.percent, 100);
  assert.deepEqual([done.created, done.already_saved, done.failed], [30, 1, 0]);
  assert.equal(explanation("Psalm 117:1").explanation, "Written by an administrator.");
  assert.equal(explanation("Psalm 117:1").source, "admin");
  assert.equal(explanation("Psalm 118:29").source, "ai");
  assert.equal(await step(), null);
});

test("a bulk job keeps an explanation that an administrator writes while it is running", async () => {
  jobs.startExplanationJob(PSALM_117, "master", clock);
  provider = async () => {
    const edit = await admin("PUT", "/api/admin/explanations", { reference: "Psalm 117:1", explanation: "The administrator's words." });
    assert.equal(edit.status, 200);
    return good();
  };
  await step();
  assert.equal(explanation("Psalm 117:1").explanation, "The administrator's words.");
  assert.equal(explanation("Psalm 117:1").source, "admin");
});

test("a bulk job backs off after a provider limit and continues by itself", async () => {
  jobs.startExplanationJob(PSALM_117, "master", clock);
  provider = () => new Response("{}", { status: 429 });
  assert.equal(await step(), 60_000);
  assert.equal(job().status, "running");
  assert.equal(job().wait_reason, "rate");
  assert.match(job().message, /limit was reached/);

  clock += 59_000;
  assert.equal(await step(), 1000);
  assert.equal(providerCalls.length, 1);
  clock += 1000;
  assert.equal(await step(), 120_000, "each new limit waits longer");

  // Pausing and resuming does not shorten the wait.
  jobs.pauseExplanationJob(clock);
  jobs.resumeExplanationJob(clock);
  assert.equal(await step(), 120_000);
  assert.equal(providerCalls.length, 2);

  clock += 120_000;
  provider = () => new Response("{}", { status: 429, headers: { "retry-after": "900" } });
  assert.equal(await step(), 900_000, "the provider's own waiting time is respected");
  clock += 900_000;
  provider = () => Response.json({ error: { details: [{ violations: [{ quotaId: "RequestsPerDayPerProject" }] }, { retryDelay: "20s" }] } }, { status: 429 });
  assert.equal(await step(), 3_600_000);

  clock += 3_600_000;
  provider = good;
  assert.equal(await step(), jobs.PACE_MS);
  assert.equal(job().created, 1);
  assert.equal(job().wait_until, null);
  assert.equal(job().message, "");
});

test("a bulk job can be paused, resumed, and stopped, and keeps its place after a restart", async () => {
  jobs.startExplanationJob({ ...PSALM_117, end_chapter: 118 }, "master", clock);
  await step();
  jobs.pauseExplanationJob(clock);
  clock += jobs.PACE_MS;
  assert.equal(await step(), null);
  assert.equal(providerCalls.length, 1);

  // The position is read from the database, so a restarted server continues from the same verse.
  jobs.resumeExplanationJob(clock);
  await step();
  assert.match(providerCalls[1].contents[0].parts[0].text, /Psalm 117:2/);

  // Work finished during a pause is counted, and the job stays paused.
  clock += jobs.PACE_MS;
  provider = () => { jobs.pauseExplanationJob(clock); return good(); };
  await step();
  assert.equal(job().status, "paused");
  assert.equal(job().created, 3);

  jobs.stopExplanationJob(clock);
  assert.equal(job().status, "stopped");
  assert.throws(() => jobs.resumeExplanationJob(clock), { status: 409 });
  assert.equal(await step(), null);
  assert.ok(explanation("Psalm 118:1"), "explanations made before stopping are kept");
});

test("the daily cap holds a bulk job until the next Pacific day, and raising it continues at once", async () => {
  jobs.setBulkDailyCap(1, clock);
  jobs.startExplanationJob({ ...PSALM_117, end_chapter: 118 }, "master", clock);
  await step();
  clock += jobs.PACE_MS;
  const delay = await step();
  assert.equal(providerCalls.length, 1);
  assert.equal(job().wait_reason, "cap");
  assert.match(job().message, /Generated today: 1 \/ 1/);
  const opens = Date.parse(jobs.jobStatus(clock).job.wait_until);
  assert.ok(opens - clock > 60_000);
  assert.equal(await jobs.runExplanationStep(opens - 1000) > 0, true);
  assert.equal(providerCalls.length, 1);

  jobs.setBulkDailyCap(2, clock);
  assert.equal(await step(), jobs.PACE_MS);
  assert.equal(jobs.jobStatus(clock).used_today, 2);
  clock += jobs.PACE_MS;
  const second = await step();
  clock += second + 1;
  await step();
  assert.equal(job().created, 3);
  assert.equal(jobs.jobStatus(clock).used_today, 1);
});

test("a bulk job survives a missing provider, refused keys, outages, and unusable answers", async () => {
  delete process.env.AI_PROVIDER;
  delete process.env.GEMINI_API_KEY;
  assert.throws(() => jobs.startExplanationJob(PSALM_117, "master", clock), { status: 503 });
  assert.equal(jobs.jobStatus(clock).enabled, false);

  process.env.AI_PROVIDER = "gemini";
  process.env.GEMINI_API_KEY = SECRET;
  jobs.startExplanationJob(PSALM_117, "master", clock);
  delete process.env.GEMINI_API_KEY;
  assert.equal(await step(), null);
  assert.equal(job().status, "paused");
  assert.match(job().message, /not configured/);
  assert.throws(() => jobs.resumeExplanationJob(clock), { status: 503 });

  process.env.GEMINI_API_KEY = SECRET;
  jobs.resumeExplanationJob(clock);
  provider = () => new Response(`Key ${SECRET} is not valid`, { status: 403 });
  assert.equal(await step(), null);
  assert.equal(job().status, "paused");
  assert.doesNotMatch(JSON.stringify(jobs.jobStatus(clock)), new RegExp(SECRET));

  jobs.resumeExplanationJob(clock);
  provider = () => { throw new Error("network failure"); };
  for (let i = 0; i < 10; i++) {
    clock += 2 * 60 * 60_000;
    await step();
  }
  assert.equal(job().status, "paused");
  assert.match(job().message, /not responding/);

  jobs.resumeExplanationJob(clock);
  provider = () => Response.json({ candidates: [{ content: { parts: [{ text: "Too short." }] } }] });
  for (let i = 0; i < 3; i++) {
    clock += jobs.PACE_MS;
    await step();
  }
  assert.equal(job().status, "running");
  assert.equal(job().failed, 1);
  assert.equal(explanation("Psalm 117:1"), undefined);
  provider = good;
  clock += jobs.PACE_MS;
  await step();
  assert.equal(job().status, "finished");
});

test("only administrators control bulk generation, and every change is audited", async () => {
  for (const [method, url, body] of [
    ["GET", JOB], ["POST", JOB, PSALM_117], ["PUT", `${JOB}/settings`, { daily_cap: 5 }],
    ["POST", `${JOB}/pause`, {}], ["POST", `${JOB}/resume`, {}], ["POST", `${JOB}/stop`, {}],
  ]) {
    assert.equal((await request(method, url, { body })).status, 403, `${method} ${url}`);
  }
  assert.equal((await admin("POST", JOB, { ...PSALM_117, end_chapter: 116 })).status, 400);
  assert.equal((await admin("POST", JOB, { ...PSALM_117, end_chapter: 151 })).status, 400);
  assert.equal((await admin("PUT", `${JOB}/settings`, { daily_cap: 0 })).status, 400);
  assert.equal((await admin("PUT", `${JOB}/settings`, { daily_cap: 50 })).data.daily_cap, 50);

  const started = await admin("POST", JOB, PSALM_117);
  assert.equal(started.status, 201, JSON.stringify(started.data));
  assert.equal((await admin("POST", JOB, PSALM_117)).status, 409);
  assert.equal((await admin("POST", `${JOB}/pause`, {})).data.job.status, "paused");
  assert.equal((await admin("POST", `${JOB}/resume`, {})).data.job.status, "running");
  assert.equal((await admin("POST", `${JOB}/stop`, {})).data.job.status, "stopped");
  const actions = getDb().prepare("SELECT action FROM audit_log WHERE action LIKE '%explanation_job%'").all().map((row) => row.action);
  for (const action of ["start_explanation_job", "explanation_job_daily_cap", "pause_explanation_job", "resume_explanation_job", "stop_explanation_job"]) {
    assert.ok(actions.includes(action), action);
  }
});

test("saved explanations are served in chunks and downloaded only by the installed app", async () => {
  saveExplanation("John 3:16", "God's love.", "admin");
  saveExplanation("John 3:17", "God's mercy.");
  saveExplanation("John 12:1", "Bethany.");
  assert.equal((await request("GET", "/api/explanations/offline", { token: null })).status, 401);
  assert.equal((await request("GET", "/api/explanations/offline/99-0")).status, 404);
  const manifest = (await request("GET", "/api/explanations/offline")).data;
  assert.equal(manifest.count, 3);
  assert.deepEqual(manifest.chunks.map((chunk) => chunk.count).sort(), [1, 2]);

  let requests = [];
  state.api = async (url) => {
    requests.push(url);
    return (await request("GET", url)).data;
  };
  await client.downloadExplanations("member");
  assert.deepEqual([requests, state.fetched, store.size], [[], [], 0], "a browser tab downloads nothing");

  state.installed = true;
  assert.deepEqual(await client.downloadExplanations("member"), { failed: 0 });
  assert.equal(state.fetched.length, 2);
  const usage = await client.explanationUsage();
  assert.equal(usage.count, 3);
  assert.ok(usage.bytes > 0);

  state.online = false;
  const offline = await client.readSavedExplanation("John 3:16");
  assert.equal(offline.explanation, "God's love.");
  assert.equal(offline.label, "admin-written");
  assert.equal(await client.readSavedExplanation("John 3:18"), null);
  state.installed = false;
  assert.equal(await client.readSavedExplanation("John 3:16"), null, "a tab does not read saved copies");
  assert.ok(store.size > 0, "a tab does not delete the installed app's copies");

  // Only the changed chunk is downloaded again.
  Object.assign(state, { installed: true, online: true, fetched: [] });
  const edit = await admin("PUT", "/api/admin/explanations", { reference: "John 12:1", explanation: "Edited." });
  assert.equal(edit.status, 200);
  await client.downloadExplanations("member", { force: true });
  assert.deepEqual(state.fetched, [`/api/explanations/offline/${explanationChunkId("John 12:1")}`]);
  assert.equal((await client.readSavedExplanation("John 12:1")).explanation, "Edited.");
});

test("a saved explanation can be opened when no provider is configured", async () => {
  saveExplanation("John 3:16", "God's love.");
  delete process.env.AI_PROVIDER;
  delete process.env.GEMINI_API_KEY;
  assert.equal((await request("GET", "/api/explanations/status")).data.enabled, false);
  assert.equal((await request("GET", "/api/explanations/saved?reference=John%203:16")).data.explanation.explanation, "God's love.");
  assert.equal((await request("GET", "/api/explanations/saved?reference=John%203:17")).data.explanation, null);
  assert.equal((await request("POST", "/api/explanations", { body: { reference: "John 3:16" } })).data.explanation, "God's love.");
  assert.equal((await request("POST", "/api/explanations", { body: { reference: "John 3:17" } })).status, 503);
});

test("the installed app is detected on Android, iPhone, and in native windows", () => {
  assert.equal(client.isInstalled(), false);
  state.installed = true;
  assert.equal(client.isInstalled(), true);
  state.installed = false;

  window.Capacitor = { isNativePlatform: () => true };
  assert.equal(client.isInstalled(), true);
  delete window.Capacitor;

  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { onLine: true, standalone: true } });
  assert.equal(client.isInstalled(), true);
  Object.defineProperty(globalThis, "navigator", original);

  // A link opened from another Android app is still a normal tab.
  globalThis.document = { referrer: "android-app://com.example.chat/" };
  assert.equal(client.isInstalled(), false);
  delete globalThis.document;
});

test("a normal browser tab saves no offline packs and queues no offline work", async () => {
  const today = calendarDate(new Date());
  const requests = [];
  state.api = async (url) => {
    requests.push(url);
    return { timezone: "Africa/Lagos", days: [{ date: today, text: "Live reading" }], status: { can_commit: true } };
  };
  const { daily, content, game, lessons } = client;
  assert.equal((await daily.readDailyContent("member")).reading.text, "Live reading");
  assert.deepEqual(requests, ["/daily-commit/offline?days=1"]);
  await content.refreshReading("member");
  await content.captureReading("member", "/api/events", "GET", { events: [{ id: "1", title: "Event" }] });
  await lessons.saveLesson("member", { id: "1", title: "Lesson" });
  await game.refreshGamePack("member");
  await client.loadBible();
  assert.equal(store.size, 0);
  assert.deepEqual(requests, ["/daily-commit/offline?days=1"]);

  state.online = false;
  await assert.rejects(daily.queueDailyCommit("member"), /only in the installed app/);
  await assert.rejects(game.startOfflineGame("member", {}), /only in the installed app/);
  assert.equal(await game.readGamePack("member"), null);
  let loaded = false;
  openPage().loadBible().then(() => { loaded = true; });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(loaded, false, "the Bible keeps trying quietly");
  state.online = true;
  window.dispatchEvent(new Event("online"));
  await new Promise((resolve) => setTimeout(resolve, 800));
  assert.equal(loaded, true);
});

test("work queued by the installed app still syncs when the site is opened in a tab", async () => {
  store.set("queue:member", [{ id: "c1", day: "2026-12-27" }]);
  let sent;
  state.api = async (url, options) => {
    assert.equal(url, "/daily-commit/sync");
    sent = options.body.commits;
    return { results: [{ id: "c1", status: "accepted" }], status: {} };
  };
  assert.equal(await client.daily.syncDailyCommits("member"), "");
  assert.equal(sent.length, 1);
  assert.deepEqual(store.get("queue:member"), []);
});

test("the installed app uses live content when online and saved copies only when offline", async () => {
  state.installed = true;
  const today = calendarDate(new Date());
  store.set("daily-content", { timezone: "Africa/Lagos", days: [{ date: today, text: "Old saved reading" }] });
  const requests = [];
  state.api = async (url) => {
    requests.push(url);
    if (!state.online) throw Object.assign(new Error("You are offline"), { offline: true });
    return { timezone: "Africa/Lagos", days: [{ date: today, text: "Live reading" }], status: {} };
  };
  assert.equal((await client.daily.readDailyContent("member")).reading.text, "Live reading");
  assert.deepEqual(requests, ["/daily-commit/offline"]);
  assert.equal(store.get("daily-content").days[0].text, "Live reading");

  // Opened again without a connection.
  state.online = false;
  assert.equal((await openPage().daily.readDailyContent("member")).reading.text, "Live reading");
  assert.equal(requests.length, 1);

  // Online with a failing server falls back to the saved copy.
  state.online = true;
  state.api = async () => { throw new Error("Server error"); };
  assert.equal((await openPage().daily.readDailyContent("member")).reading.text, "Live reading");
});

function memoryCaches() {
  const stores = new Map();
  const key = (value) => new URL(typeof value === "string" ? value : value.url, "https://parish.test").pathname;
  const open = async (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const items = stores.get(name);
    return {
      match: async (value) => items.get(key(value))?.clone(),
      put: async (value, response) => { items.set(key(value), response.clone()); },
      delete: async (value) => items.delete(key(value)),
      keys: async () => [...items.keys()].map((item) => ({ url: `https://parish.test${item}` })),
    };
  };
  return {
    stores,
    open,
    keys: async () => [...stores.keys()],
    delete: async (name) => stores.delete(name),
    match: async (value) => {
      for (const name of stores.keys()) {
        const found = await (await open(name)).match(value);
        if (found) return found;
      }
      return undefined;
    },
  };
}

test("only the installed app keeps the Bible, and an existing copy survives the update", async () => {
  globalThis.caches = memoryCaches();
  await client.loadBible();
  assert.deepEqual(await caches.keys(), []);

  state.installed = true;
  await openPage().loadBible();
  assert.ok((await (await caches.open("ccc-bible")).match(BIBLE_URL)));
  state.online = false;
  assert.equal((await openPage().loadBible())[0][0], "Genesis");

  // The new service worker moves a Bible saved by the previous version instead of deleting it.
  const old = memoryCaches();
  await (await old.open("ccc-shell-old")).put(BIBLE_URL, new Response("bible"));
  const handlers = {};
  const context = vm.createContext({
    URL, Response, Request, Promise, Set, console,
    caches: old,
    fetch: async () => new Response("app"),
    self: {
      location: { origin: "https://parish.test" },
      addEventListener: (name, handler) => { handlers[name] = handler; },
      skipWaiting: async () => {},
      clients: { claim: async () => {}, matchAll: async () => [] },
    },
  });
  const source = fs.readFileSync(path.join(root, "public/sw.js"), "utf8")
    .replaceAll("__CCC_VERSION__", "new")
    .replace("__CCC_PRECACHE__", JSON.stringify(["/index.html"]));
  vm.runInContext(source, context);
  const waits = [];
  handlers.activate({ waitUntil: (promise) => waits.push(promise) });
  await Promise.all(waits);
  assert.equal(await (await (await old.open("ccc-bible")).match(BIBLE_URL)).text(), "bible");
  assert.equal((await old.keys()).includes("ccc-shell-old"), false);
});

test("the service worker does not download the Bible for every browser", () => {
  const script = fs.readFileSync(path.join(root, "scripts/build-sw.mjs"), "utf8");
  const pattern = script.match(/\.filter\(\(file\) => (\/.+?\/)\.test\(file\)\)/)?.[1];
  assert.ok(pattern);
  assert.equal(new RegExp(pattern.slice(1, -1)).test(BIBLE_URL), false);
  assert.ok(gunzipSync(fs.readFileSync(path.join(root, "public", BIBLE_URL))).length > 4_000_000);
});
