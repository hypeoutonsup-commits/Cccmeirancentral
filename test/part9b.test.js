import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test, { after, before, beforeEach } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { Window } from "happy-dom";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-part9b-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";
process.env.WORLDWIDE_SKIP_FETCH = "1";
process.env.CONTEST_EMAIL_ENABLED = "false";

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb } = await import("../db.js");


const people = ["master", "member", "premium", "ada", "bola", "chidi", "dayo", "emi", "femi", "guestless"];
setTestVerifier(async (token) => {
  if (!people.includes(token)) throw Object.assign(new Error("Invalid token"), { status: 401 });
  return { uid: token, email: `${token}@example.com`, name: token, picture: "" };
});

const realFetch = globalThis.fetch;
const server = http.createServer((req, res) => handleApi(req, res));
let base;

async function request(method, url, { token = "member", body } = {}) {
  const response = await realFetch(base + url, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: await response.json() };
}
const post = (url, body, token) => request("POST", url, { token, body });
// The real client runs in a small browser page against the real server.
const page = { user: null, installed: false, onLine: true, network: "ok", requests: [], hook: null };
const store = new Map();
let win;
let client;
let mounted = null;

async function buildClient() {
  const outfile = path.join(dir, "client.cjs");
  await build({
    stdin: {
      contents: `
        export { default as React } from "react";
        export { createRoot } from "react-dom/client";
        export { MemoryRouter } from "react-router-dom";
        export { AuthProvider, useAuth } from "./src/context/AuthContext.jsx";
        export { default as App } from "./src/App.jsx";
        export { default as JourneyPage } from "./src/pages/JourneyPage.jsx";
        export { default as JournalPage } from "./src/pages/JournalPage.jsx";
        export { default as AdminPage } from "./src/pages/AdminPage.jsx";
        export { default as SettingsPage } from "./src/pages/SettingsPage.jsx";
        export { JourneyBadges } from "./src/components/JourneyExtras.jsx";
        export { default as DevotionPage } from "./src/pages/DevotionPage.jsx";
        export { Route, Routes } from "react-router-dom";
        export * as devotion from "./src/offline/devotion.js";
        export { clearPersonalOfflineData } from "./src/offline/lessons.js";
      `,
      resolveDir: root,
      loader: "jsx",
    },
    outfile, bundle: true, platform: "node", format: "cjs", jsx: "automatic", logLevel: "silent",
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env": "{}" },
    plugins: [{
      name: "mocks",
      setup(b) {
        b.onResolve({ filter: /(firebase\/|^\.\/)config$/ }, () => ({ path: "config", namespace: "mock" }));
        b.onResolve({ filter: /^firebase\/auth$/ }, () => ({ path: "auth", namespace: "mock" }));
        b.onResolve({ filter: /^\.\/storage$/ }, () => ({ path: "storage", namespace: "mock" }));
        b.onLoad({ filter: /.*/, namespace: "mock" }, (args) => ({
          contents: {
            config: "export const auth = globalThis.__part9.auth; export const authPersistence = Promise.resolve();",
            auth: `
              export const onAuthStateChanged = (auth, fn) => { queueMicrotask(() => fn(auth.currentUser)); return () => {}; };
              export const getAuth = () => globalThis.__part9.auth;
              export const signOut = async () => {};
              export const getRedirectResult = async () => null;
              export class GoogleAuthProvider { setCustomParameters() {} addScope() {} }
              export const signInWithPopup = async () => {};
              export const signInWithRedirect = async () => {};
            `,
            storage: `
              const d = globalThis.__part9.store;
              const get = (k, fallback) => (d.has(k) ? structuredClone(d.get(k)) : fallback);
              export async function readData(k, fallback = null) { return get(k, fallback); }
              export async function writeData(k, v) { d.set(k, structuredClone(v)); }
              export async function updateData(k, fallback, fn) { const v = fn(get(k, fallback)); d.set(k, structuredClone(v)); return v; }
              export async function updateMany(defaults, fn) {
                const result = fn(Object.fromEntries(Object.entries(defaults).map(([k, v]) => [k, get(k, v)])));
                for (const [k, v] of Object.entries(result)) d.set(k, structuredClone(v));
                return result;
              }
              export async function removeData(fn) { for (const k of [...d.keys()]) if (fn(k)) d.delete(k); }
              export async function listData(fn = () => true) { return [...d].filter(([k]) => fn(k)).map(([key, value]) => ({ key, value: structuredClone(value) })); }
            `,
          }[args.path],
        }));
      },
    }],
  });
  return createRequire(import.meta.url)(outfile);
}

const originals = new Map();
function setGlobal(name, value) {
  if (!originals.has(name)) originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });
}

before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const token of people) await request("GET", "/api/me", { token });
  const db = getDb();
  db.prepare("UPDATE users SET terms_accepted_at = ?").run(new Date().toISOString());
  db.prepare("UPDATE users SET premium_until = ? WHERE id = 'premium'").run(new Date(Date.now() + 864e5).toISOString());
  win = new Window({ url: "http://localhost/", width: 360, height: 800 });
  win.matchMedia = (query) => ({ matches: page.installed && query === "(display-mode: standalone)", addEventListener() {}, removeEventListener() {} });
  win.scrollTo = () => {};
  win.HTMLElement.prototype.scrollIntoView = () => {};
  win.fetch = (...args) => globalThis.fetch(...args);
  for (const name of ["document", "localStorage", "sessionStorage", "Event", "CustomEvent", "MouseEvent", "Node", "Element", "HTMLElement", "HTMLIFrameElement", "HTMLMediaElement", "MutationObserver"]) setGlobal(name, win[name]);
  setGlobal("window", win);
  setGlobal("requestAnimationFrame", (fn) => setTimeout(fn, 0));
  setGlobal("navigator", { get onLine() { return page.onLine; }, get userAgent() { return page.agent || "Test"; } });
  setGlobal("indexedDB", {});
  setGlobal("fetch", async (input, init = {}) => {
    const url = String(input);
    page.requests.push({ url, method: init.method || "GET", body: typeof init.body === "string" ? JSON.parse(init.body) : null });
    const held = page.hook?.(url, init);
    if (held) return held;
    if (page.network === "lost" || !page.onLine) throw new TypeError("Failed to fetch");
    if (page.network === "hang") {
      return new Promise((resolve, reject) => { init.signal?.addEventListener("abort", () => reject(new Error("aborted"))); });
    }
    if (!url.startsWith("/")) throw new TypeError("Blocked");
    return realFetch(base + url, init);
  });
  page.auth = { get currentUser() { return page.user; } };
  page.store = store;
  globalThis.__part9 = page;
  client = await buildClient();
});

beforeEach(() => {
  journeyClock.now = () => Date.now();
  mounted?.unmount();
  mounted = null;
  document.body.innerHTML = "";
  localStorage.clear();
  sessionStorage.clear();
  store.clear();
  Object.assign(page, { user: null, installed: false, onLine: true, network: "ok", requests: [], hook: null, agent: "Test" });
});

after(async () => {
  mounted?.unmount();
  await new Promise((resolve) => setTimeout(resolve, 300));
  await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
  await win.happyDOM.close();
  for (const [name, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const text = () => document.body.textContent;
async function until(check, label, ms = 6000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out: ${label}\n${text()}`);
    await wait(10);
  }
}
const buttons = () => [...document.querySelectorAll("button, a")];
const button = (name) => buttons().find((item) => (item.getAttribute("aria-label") || document.getElementById(item.getAttribute("aria-labelledby") || "-")?.textContent || item.textContent).trim() === name);
const press = async (name) => (await until(() => button(name), name)).click();
const OFFLINE = /offline|internet|install the app|connect to|no connection/i;

function show(element, { uid = "member", app = false, at = "/" } = {}) {
  page.user = uid ? { uid, displayName: uid, email: `${uid}@example.com`, getIdToken: async () => uid } : null;
  const { React, MemoryRouter, AuthProvider, createRoot } = client;
  const holder = document.createElement("div");
  document.body.appendChild(holder);
  const view = createRoot(holder);
  view.render(app ? element : React.createElement(MemoryRouter, { initialEntries: [at] }, React.createElement(AuthProvider, null, element)));
  mounted = view;
}
const h = (...args) => client.React.createElement(...args);

const { journeyClock, sendJourneyReminders, validateDay } = await import("../journeys.js");
const { resolveBibleReference } = await import("../bible-reference.js");
const { saveAdmin } = await import("../permissions.js");
const { FRUITS, fruitFor, JOURNEY_COLUMNS } = await import("../src/devotion.js");
const { default: ExcelJS } = await import("exceljs");

const db = () => getDb();
const DAY = 864e5;
const HOUR = 3600e3;
const T0 = Date.parse("2026-03-10T09:00:00Z"); // 10:00 in Lagos
const clock = (ms) => { journeyClock.now = () => ms; };
const iso = (ms) => new Date(ms).toISOString();
const csv = (rows) => rows.map((row) => row.map((cell) => `"${cell}"`).join(",")).join("\n");
const fields = (day) => ({ day, title: `Sample title ${day}`, reference: "John 11:35", reflection: `Sample reflection ${day}`, prayer: `Sample prayer ${day}`, step: `Sample step ${day}`, journal_prompt: `Sample question ${day}?` });
const rowFor = (key, day, change = {}) => {
  const all = { journey: key, fruit: key === "fruit_of_the_spirit" ? fruitFor(day) : "", ...fields(day), ...change };
  return JOURNEY_COLUMNS.map((column) => all[column]);
};
async function upload(key, action, text, name = "days.csv", token = "master") {
  const form = new FormData();
  form.append("file", new Blob([text]), name);
  const response = await realFetch(`${base}/api/admin/journeys/${key}/${action}`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: form });
  return { status: response.status, data: await response.json() };
}
const fill = async (key, count) => {
  const result = await upload(key, "import", csv([JOURNEY_COLUMNS, ...Array.from({ length: count }, (_, i) => rowFor(key, i + 1))]));
  assert.equal(result.data.imported, count);
};
const start = (token, key = "prayer_7") => post("/api/devotion/start", { key }, token);
const done = (token, day, key = "prayer_7") => post("/api/devotion/complete", { key, day }, token);
const view = async (token, key = "prayer_7") => (await request("GET", `/api/devotion/journeys/${key}`, { token })).data;
const journal = (action, body, token) => post(`/api/devotion/journal/${action}`, body, token);
async function finish(token, key = "prayer_7") {
  clock(T0);
  await start(token, key);
  let last;
  for (let day = 1; day <= 7; day += 1) { clock(T0 + (day - 1) * DAY); last = await done(token, day, key); }
  journeyClock.now = () => Date.now();
  return last.data;
}
function anchor(uid, ms) {
  const key = db().prepare("SELECT key FROM offline_anchor_keys WHERE id = 1").get().key;
  return { server_time: iso(ms), device_time: iso(ms), signature: crypto.createHmac("sha256", key).update(`${uid}:${iso(ms)}`).digest("base64url") };
}
const saved = (uid, from, at, extra) => ({ id: crypto.randomUUID(), device_time: iso(at), highest_device_time: iso(at), anchor: anchor(uid, from), ...extra });
const sync = async (uid, ops, deviceNow = journeyClock.now()) => (await post("/api/devotion/sync", { ops, device_time: iso(deviceNow) }, uid)).data.results;
function type(selector, value) {
  const input = document.querySelector(selector);
  const proto = input.tagName === "TEXTAREA" ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value").set.call(input, value);
  input.dispatchEvent(new win.Event("input", { bubbles: true }));
}
const signIn = (uid) => { page.user = { uid, getIdToken: async () => uid }; page.installed = true; };

test("only empty journey shells are seeded and they stay hidden", async () => {
  const rows = db().prepare("SELECT kind, total_days FROM journeys ORDER BY sort_order").all().map((r) => [r.kind, r.total_days]);
  assert.deepEqual(rows, [["prayer", 7], ["prayer", 21], ["prayer", 40], ["fruit", 63]]);
  assert.equal(db().prepare("SELECT COUNT(*) AS n FROM journey_days").get().n, 0);
  assert.deepEqual(FRUITS, ["love", "joy", "peace", "longsuffering", "gentleness", "goodness", "faith", "meekness", "temperance"]);
  assert.equal(fruitFor(63), "temperance");
  assert.deepEqual((await request("GET", "/api/devotion/journeys")).data.journeys, []);
  assert.equal((await start("member")).status, 404);
  assert.equal((await request("GET", "/api/devotion/journeys", { token: "" })).status, 401);

  const sql = fs.readFileSync(path.join(root, "migrations/024_devotion_journeys.sql"), "utf8");
  assert.doesNotMatch(sql, /\b(DROP|DELETE|ALTER|UPDATE)\b/);
  db().exec(sql);

  show(h(client.DevotionPage));
  await until(() => page.requests.some((r) => r.url === "/api/devotion/journeys") && button("My Journal"), "journal row");
  await wait(100);
  assert.deepEqual([...document.querySelectorAll("nav a")].map((a) => a.getAttribute("href")), ["/bible", "/daily", "/devotion/journal"]);
});

test("admin preview and import keep valid rows and explain rejected ones", async () => {
  saveAdmin("femi@example.com", ["events"], "master");
  for (const token of ["member", "femi"]) {
    assert.equal((await request("GET", "/api/admin/journeys", { token })).status, 403);
    assert.equal((await upload("prayer_7", "import", "x", "a.csv", token)).status, 403);
    assert.equal((await post("/api/admin/journeys/prayer_7/enabled", { enabled: false }, token)).status, 403);
  }
  saveAdmin("guestless@example.com", ["contests"], "master");
  assert.equal((await request("GET", "/api/admin/journeys", { token: "guestless" })).status, 200);

  const template = (await request("GET", "/api/admin/journeys/fruit_of_the_spirit/template", { token: "master" })).data;
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(Buffer.from(template.data, "base64"));
  const sheet = book.worksheets[0];
  assert.deepEqual(sheet.getRow(1).values.slice(1), ["journey", "day", "fruit", "title", "reference", "reflection", "prayer", "step", "journal_prompt"]);
  assert.equal(sheet.rowCount, 64);
  assert.equal(sheet.getCell("C9").value, "joy");
  assert.ok(!sheet.getCell("D2").value, "the template holds no content");
  rowFor("fruit_of_the_spirit", 1, { journal_prompt: "" }).forEach((value, i) => { sheet.getRow(2).getCell(i + 1).value = value; });
  const excel = await upload("fruit_of_the_spirit", "import", await book.xlsx.writeBuffer(), "f.xlsx");
  assert.deepEqual([excel.data.imported, excel.data.rows_read, excel.data.errors.length], [1, 1, 0]);

  const file = csv([JOURNEY_COLUMNS,
    rowFor("prayer_7", 1), rowFor("prayer_7", 1), rowFor("prayer_7", 8),
    rowFor("prayer_7", 2, { reference: "Nowhere 1:1" }), rowFor("prayer_7", 3, { reference: "John 3:99" }),
    rowFor("prayer_7", 4, { fruit: "love" }), rowFor("prayer_21", 5), rowFor("prayer_7", 6, { prayer: "" }), rowFor("prayer_7", 7)]);
  const preview = (await upload("prayer_7", "preview", file)).data;
  assert.equal(preview.summary, "2 new, 0 updated, 7 rejected");
  assert.deepEqual(preview.errors.map((e) => e.row), [3, 4, 5, 6, 7, 8, 9]);
  assert.match(preview.errors[3].error, /not found/);
  assert.equal(db().prepare("SELECT COUNT(*) AS n FROM journey_days WHERE journey_key = 'prayer_7'").get().n, 0, "preview saves nothing");

  const fruit = db().prepare("SELECT * FROM journeys WHERE kind = 'fruit'").get();
  assert.throws(() => validateDay(fruit, { ...fields(8), journey: fruit.key, fruit: "love" }), /belongs to joy/);

  const imported = (await upload("prayer_7", "import", file)).data;
  assert.equal(imported.imported, 2);
  assert.deepEqual(imported.journey.missing, [2, 3, 4, 5, 6]);
  assert.equal((await upload("prayer_7", "import", csv([JOURNEY_COLUMNS, rowFor("prayer_7", 99)]))).status, 400);
  assert.match((await upload("prayer_7", "preview", "a,b\n1,2")).data.errors[0].error, /Missing columns/);

  process.env.IMPORT_MAX_BYTES = "100";
  try { assert.equal((await upload("prayer_7", "preview", file)).status, 413); } finally { delete process.env.IMPORT_MAX_BYTES; }

  const admin = (action, body) => post(`/api/admin/journeys/prayer_7/${action}`, body, "master");
  assert.equal((await admin("edit", { ...fields(7), title: "Changed" })).status, 200);
  assert.equal((await admin("edit", { ...fields(7), reference: "Fake 1:1" })).status, 400);
  const found = (await request("GET", "/api/admin/journeys/prayer_7?q=changed", { token: "master" })).data;
  assert.deepEqual(found.days.map((d) => d.day), [7]);
  assert.equal((await admin("enabled", { enabled: false })).data.journey.live, false);
  assert.equal((await start("member")).status, 404);
  await admin("enabled", { enabled: true });
  await fill("prayer_7", 7);
  await fill("prayer_21", 21);
  await fill("fruit_of_the_spirit", 63);
  const keys = (await request("GET", "/api/devotion/journeys")).data.journeys.map((j) => j.key);
  assert.deepEqual(keys, ["prayer_7", "prayer_21", "fruit_of_the_spirit"]);
});

test("one day opens per Lagos calendar day", async () => {
  const lateEvening = Date.parse("2026-03-10T22:50:00Z"); // 23:50 Lagos
  clock(lateEvening);
  const first = (await start("ada")).data;
  assert.equal(first.status.day, 1);
  assert.equal(first.days.length, 1);
  assert.equal(first.days[0].verse, resolveBibleReference("John 11:35").text);
  assert.equal((await done("ada", 2)).status, 409, "no future day");
  assert.equal((await done("ada", "1")).status, 400);
  assert.equal((await done("bola", 1)).status, 409, "must start first");
  const after1 = await done("ada", 1);
  assert.equal(after1.data.status.state, "done_today");
  assert.equal((await done("ada", 1)).status, 409, "no double completion");
  assert.match((await done("ada", 2)).data.error, /opens tomorrow/);

  clock(Date.parse("2026-03-10T23:01:00Z")); // 00:01 Lagos, same UTC date
  const next = await view("ada");
  assert.deepEqual([next.status.state, next.status.day, next.status.welcome_back], ["open", 2, ""]);
  assert.deepEqual(next.days.map((d) => d.day), [1, 2], "past days stay readable");

  clock(lateEvening + 5 * DAY);
  const later = await view("ada");
  assert.equal(later.status.welcome_back, "Welcome back. Continue with day 2.");
  assert.equal((await done("ada", 2)).data.status.completed_count, 2);
});

test("one journey per kind runs at a time and switching keeps progress", async () => {
  clock(T0 + 10 * DAY);
  await start("ada", "fruit_of_the_spirit");
  await start("ada", "prayer_21");
  assert.equal((await view("ada")).status.state, "paused");
  assert.equal((await view("ada", "fruit_of_the_spirit")).active, true);
  assert.equal((await done("ada", 3)).status, 409);
  clock(T0 + 20 * DAY);
  const back = (await start("ada")).data;
  assert.deepEqual([back.status.day, back.status.completed_count], [3, 2]);

  await post("/api/admin/journeys/prayer_7/hide", { day: 3, hidden: true }, "master");
  assert.equal((await done("ada", 3)).status, 409);
  assert.equal((await view("ada")).days.length, 2);
  await post("/api/admin/journeys/prayer_7/hide", { day: 3, hidden: false }, "master");
  assert.equal((await done("ada", 3)).status, 200);
});

test("journal entries belong only to their owner", async () => {
  const secret = "Zebrafish private thought";
  const { entry } = (await journal("create", { text: secret, title: "Mine", date: "2026-01-02", journey_key: "prayer_7", journey_day: 2 }, "ada")).data;
  await journal("create", { text: "Newer entry", date: "2026-01-05" }, "ada");
  assert.equal((await journal("create", { text: "x".repeat(2001) }, "ada")).status, 400);
  assert.equal((await journal("create", { text: "  " }, "ada")).status, 400);
  assert.equal((await journal("create", { text: "x", journey_key: "prayer_7", journey_day: 6 }, "ada")).status, 400);
  assert.equal((await journal("create", { text: "x", date: "2999-01-01" }, "ada")).status, 400);
  const list = (await request("GET", "/api/devotion/journal", { token: "ada" })).data.entries;
  assert.deepEqual(list.map((e) => e.text), ["Newer entry", secret]);
  assert.equal((await journal("search", { q: "thought ZEBRAFISH" }, "ada")).data.entries.length, 1);

  for (const other of ["bola", "master", "premium"]) {
    assert.equal((await request("GET", `/api/devotion/journal/${entry.id}`, { token: other })).status, 404);
    assert.equal((await journal("search", { q: "zebrafish" }, other)).data.entries.length, 0);
    assert.equal((await journal("edit", { id: entry.id, text: "hacked" }, other)).status, 404);
    assert.equal((await journal("delete", { id: entry.id }, other)).status, 404);
    const [result] = await sync(other, [{ id: crypto.randomUUID(), type: "edit", entry: { id: entry.id, text: "hacked" } }]);
    assert.equal(result.status, "rejected");
  }
  const temp = (await journal("create", { text: "edited" + "zebrafishlogged" }, "ada")).data.entry;
  assert.equal((await journal("edit", { ...temp, text: secret + " two" }, "ada")).data.entry.text, `${secret} two`);

  for (const url of ["/api/search?q=zebrafish", "/api/leaderboard", "/api/admin/journeys", "/api/admin/journeys/prayer_7", "/api/admin/audit", "/api/admin/members?q=ada", "/api/profile"]) {
    const result = await request("GET", url, { token: "master" });
    assert.equal(result.status, 200, url);
    assert.doesNotMatch(JSON.stringify(result.data), /zebrafish private/i, url);
  }
  assert.equal((await request("GET", "/api/search?q=zebrafish", { token: "ada" })).data.count, 0);
  const readers = fs.readdirSync(root, { recursive: false }).filter((f) => f.endsWith(".js") && fs.readFileSync(path.join(root, f), "utf8").includes("journal_entries"));
  assert.deepEqual(readers, ["journeys.js"]);
  const summary = (await request("GET", "/api/admin/journeys", { token: "master" })).data.journeys[0];
  assert.deepEqual([summary.members_started, summary.members_completed], [1, 0]);

  assert.equal((await journal("delete", { id: temp.id }, "ada")).status, 200);
  assert.equal((await request("GET", `/api/devotion/journal/${temp.id}`, { token: "ada" })).status, 404);
  assert.equal(db().prepare("SELECT text FROM journal_entries WHERE id = ?").get(temp.id).text, "");
  assert.equal((await journal("create", { id: temp.id, text: "again" }, "ada")).status, 404, "a resend cannot restore it");
});

test("Premium extras are enforced on the server", async () => {
  assert.equal((await finish("chidi")).status.state, "completed");
  await finish("premium");
  await journal("create", { text: "Premium note", title: "Hello" }, "premium");
  assert.deepEqual((await request("GET", "/api/devotion/achievements", { token: "chidi" })).data, { completed: true, premium: false, badges: [] });
  assert.equal((await request("GET", "/api/devotion/achievements", { token: "premium" })).data.badges[0].name, "Prayer Journey 7 days");

  for (const format of ["text", "json", "print"]) assert.equal((await request("GET", `/api/devotion/backup?format=${format}`, { token: "chidi" })).status, 403);
  assert.equal((await post("/api/devotion/share-card", { key: "prayer_7", day: 1 }, "chidi")).status, 403);
  assert.equal((await view("chidi")).days.length, 7, "free members keep the whole journey");

  const card = (await post("/api/devotion/share-card", { key: "prayer_7", day: 1 }, "premium")).data.card;
  assert.deepEqual(card, { journey: "Prayer Journey 7 days", day: 1, total_days: 7, reference: "John 11:35" });
  const backup = async (format) => (await request("GET", `/api/devotion/backup?format=${format}`, { token: "premium" })).data;
  assert.match((await backup("text")).text, /Hello\n\nPremium note/);
  assert.ok(!(await backup("json")).text.includes("Zebrafish"));
  assert.equal(JSON.parse((await backup("json")).text).entries.length, 1);
  assert.equal((await backup("print")).entries.length, 1);
});

test("the reminder is off by default and comes once a day at about 06:00", async () => {
  clock(T0);
  await start("dayo");
  await start("dayo", "fruit_of_the_spirit");
  assert.equal((await request("GET", "/api/devotion/reminder", { token: "dayo" })).data.enabled, false);
  const six = Date.parse("2026-03-11T05:02:00Z");
  assert.equal(sendJourneyReminders(six), 0);
  await post("/api/devotion/reminder", { enabled: true }, "dayo");
  assert.equal(sendJourneyReminders(six - HOUR), 0);
  assert.equal(sendJourneyReminders(six), 1);
  await post("/api/devotion/reminder", { enabled: false }, "dayo");
  await post("/api/devotion/reminder", { enabled: true }, "dayo");
  assert.equal(sendJourneyReminders(six + 10 * 60e3), 0);
  const notes = (await request("GET", "/api/notifications", { token: "dayo" })).data.items;
  assert.deepEqual(notes.map((n) => n.body), ["Today's journey step is ready"]);
  await post("/api/devotion/reminder", { enabled: false }, "dayo");
  assert.equal(sendJourneyReminders(six + DAY), 0);
});

test("the server validates queued work", async () => {
  clock(T0);
  await start("emi");
  clock(T0 + 2 * DAY);
  const op = (at, day = 1, extra = {}) => saved("emi", T0, at, { type: "complete", key: "prayer_7", day, date: "2020-01-01", ...extra });
  const bad = [
    op(T0 + HOUR, 2),
    op(T0 + 3 * DAY),
    op(T0 + HOUR, 1, { anchor: anchor("ada", T0) }),
    op(T0 + HOUR, 1, { tampered: true }),
    saved("emi", T0 - DAY, T0 - HOUR, { type: "complete", key: "prayer_7", day: 1 }),
  ];
  assert.deepEqual((await sync("emi", bad)).map((r) => r.status), bad.map(() => "rejected"));
  assert.equal((await sync("emi", [op(T0 + HOUR)], T0 + 2 * DAY + HOUR))[0].status, "rejected", "clock drift");

  const good = op(T0 + HOUR);
  const note = { id: crypto.randomUUID(), text: "Written on the road", date: "" };
  const results = await sync("emi", [good, op(T0 + 2 * HOUR), op(T0 + DAY, 2), { id: crypto.randomUUID(), type: "create", entry: note }]);
  assert.deepEqual(results.map((r) => r.status), ["accepted", "rejected", "rejected", "accepted"]);
  assert.equal((await sync("emi", [good]))[0].status, "accepted", "a repeated sync is harmless");
  const row = db().prepare("SELECT calendar_day, source FROM journey_completions WHERE user_id = 'emi'").all();
  assert.deepEqual(row.map((r) => [r.calendar_day, r.source]), [["2026-03-10", "offline"]]);
  assert.doesNotMatch(JSON.stringify(db().prepare("SELECT * FROM devotion_sync").all()), /road/);
});

test("the installed app queues work and syncs it later", async () => {
  signIn("bola");
  const d = client.devotion;
  await request("GET", "/api/me", { token: "bola" });
  const seen = await realFetch(`${base}/api/me`, { headers: { authorization: "Bearer bola" } });
  localStorage.setItem("ccc-anchor-bola", JSON.stringify({ server_time: seen.headers.get("x-server-time"), device_time: seen.headers.get("x-server-time"), signature: seen.headers.get("x-daily-anchor") }));
  await d.startJourney("bola", "prayer_7");
  await d.loadJourneys("bola");
  await d.loadJournal("bola");
  await wait(5);

  page.onLine = false;
  const open = await d.loadJourney("bola", "prayer_7");
  const after1 = await d.completeDay("bola", open);
  assert.equal(after1.status.state, "done_today");
  await assert.rejects(d.completeDay("bola", open), /not open/);
  const meta = { today: (await d.loadJournal("bola")).today };
  const entry = await d.changeJournal("bola", "create", { text: "Queued words", journey_key: "prayer_7", journey_day: 1 }, meta);
  await d.changeJournal("bola", "edit", { ...entry, text: "Queued and edited" }, meta);
  const gone = await d.changeJournal("bola", "create", { text: "Throw away" }, meta);
  await d.changeJournal("bola", "delete", { id: gone.id }, meta);
  const local = await d.loadJournal("bola");
  assert.deepEqual(local.entries.map((e) => e.text), ["Queued and edited"]);
  assert.equal((await d.searchJournal("bola", "edited", local)).entries.length, 1);
  assert.equal(localStorage.getItem("ccc-pending-bola"), null, "Daily Commit's flag is untouched");

  page.onLine = true;
  await d.syncDevotion("bola");
  assert.deepEqual(await d.getQueue("bola"), []);
  assert.deepEqual(await d.readNotices("bola"), []);
  assert.equal((await view("bola")).status.completed_count, 1);
  assert.deepEqual((await request("GET", "/api/devotion/journal", { token: "bola" })).data.entries.map((e) => e.text), ["Queued and edited"]);

  await client.clearPersonalOfflineData("bola");
  assert.ok(![...store.keys()].some((k) => k.startsWith("devotion:")));
  store.clear();
  page.installed = false;
  assert.equal((await d.loadJournal("bola")).entries.length, 1);
  assert.equal(store.size, 0, "a browser tab stores nothing");
});

test("members can use Devotion, journeys and the journal", async () => {
  const app = h(client.Routes, null,
    h(client.Route, { path: "/devotion", element: h(client.DevotionPage) }),
    h(client.Route, { path: "/devotion/prayer", element: h(client.JourneyPage, { kind: "prayer" }) }),
    h(client.Route, { path: "/devotion/fruit", element: h(client.JourneyPage, { kind: "fruit" }) }),
    h(client.Route, { path: "/devotion/journal", element: h(client.JournalPage) }));
  show(app, { uid: "guestless", at: "/devotion" });
  await until(() => button("Fruit of the Spirit"), "rows");
  assert.deepEqual([...document.querySelectorAll("nav a")].map((a) => a.getAttribute("href")), ["/bible", "/daily", "/devotion/prayer", "/devotion/fruit", "/devotion/journal"]);
  await press("Prayer Journey");
  await press("Start, Prayer Journey 7 days");
  await until(() => text().includes("Day 1 of 7"), "day 1");
  for (const part of ["Jesus wept.", "Sample reflection 1", "Sample prayer 1", "Today's step", "Sample step 1"]) assert.ok(text().includes(part), part);
  assert.equal(document.querySelector("#day-journal").value, "Sample question 1?\n");
  type("#day-journal", "Sample question 1?\nMy own answer");
  await press("Save to My Journal");
  await until(() => text().includes("Saved in My Journal"), "saved");
  await press("Create a share card");
  await until(() => button("Go Premium"), "upsell");
  await press("Done for today");
  await until(() => text().includes("Day 2 opens after midnight"), "done");
  assert.doesNotMatch(text(), OFFLINE);

  clock(Date.now() + DAY);
  document.dispatchEvent(new win.Event("visibilitychange"));
  await press("Day 1: Sample title 1");
  await until(() => text().includes("You have completed this day."), "past day");
  await press("Return to journey");
  await until(() => text().includes("Day 2 of 7"), "day 2");
  journeyClock.now = () => Date.now();

  await press("Open My Journal");
  await until(() => text().includes("My own answer"), "journal");
  await press("New entry");
  await until(() => document.querySelector("#journal-text"), "editor");
  type("#journal-title", "Second");
  type("#journal-text", "Another thought");
  await press("Save entry");
  await until(() => text().includes("Entry saved."), "second");
  type("#journal-search", "another");
  await press("Search journal");
  await until(() => !text().includes("My own answer"), "search");
  await press("Show all entries");
  await press("Delete Second");
  await press("Keep it");
  await until(() => !button("Keep it"), "cancelled");
  await press("Delete Second");
  await press("Delete entry");
  await until(() => text().includes("Entry deleted."), "deleted");
  await press("Download as JSON");
  await until(() => button("Go Premium"), "backup upsell");
  assert.doesNotMatch(text(), OFFLINE);
});

test("fruit overview, completion, badges, settings and admin screens", async () => {
  show(h(client.JourneyPage, { kind: "fruit" }), { uid: "ada" });
  await until(() => text().includes("Fruit: Love"), "fruit");
  assert.equal(document.querySelectorAll("ol li").length, 9);
  mounted.unmount();

  show(h(client.JourneyPage, { kind: "prayer" }), { uid: "chidi", at: "/?journey=prayer_7" });
  await until(() => button("Begin another journey"), "finished");
  assert.doesNotMatch(text(), /start again|restart/i);
  mounted.unmount();

  show(h(client.JourneyBadges), { uid: "chidi" });
  await until(() => text().includes("Journey completed"), "plain line");
  mounted.unmount();
  show(h(client.JourneyBadges), { uid: "premium" });
  await until(() => text().includes("Prayer Journey 7 days"), "badge");
  mounted.unmount();

  show(h(client.JournalPage), { uid: "premium" });
  await press("Printable page");
  await until(() => button("Print") && text().includes("Premium note"), "print");
  mounted.unmount();

  show(h(client.SettingsPage), { uid: "guestless" });
  const box = await until(() => [...document.querySelectorAll("input")].find((i) => i.closest("label").textContent.includes("journey reminder") && !i.disabled), "toggle");
  assert.equal(box.checked, false);
  mounted.unmount();

  show(h(client.AdminPage), { uid: "master" });
  await press("Devotion");
  await press("Manage Prayer Journey 40 days");
  await until(() => text().includes("Missing days (40): 1-40"), "admin");
});

test("the devotion screens show no offline banners", () => {
  for (const file of ["src/pages/DevotionPage.jsx", "src/pages/JourneyPage.jsx", "src/pages/JournalPage.jsx", "src/components/DevotionParts.jsx", "src/components/JourneyExtras.jsx"]) {
    assert.doesNotMatch(fs.readFileSync(path.join(root, file), "utf8").replace(/^import .*$/gm, ""), OFFLINE, file);
  }
});
