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
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-part9-"));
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
const session = (id) => getDb().prepare("SELECT * FROM game_sessions WHERE id = ?").get(id);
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
        export { default as GameHubPage } from "./src/pages/GameHubPage.jsx";
        export { default as MorePage } from "./src/pages/MorePage.jsx";
        export { default as DevotionPage } from "./src/pages/DevotionPage.jsx";
        export { Route, Routes } from "react-router-dom";
        export * as game from "./src/offline/game.js";
        export * as engine from "./src/offline/engine.js";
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
    page.requests.push({ url, method: init.method || "GET", body: init.body ? JSON.parse(init.body) : null });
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
const answers = () => [...document.querySelectorAll("[aria-label='Answer choices'] button")];
const live = () => document.querySelector("[aria-live='assertive']")?.textContent || "";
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

const registry = await import("../game-registry.js");
const { insertItem, itemTemplate } = await import("../game-items.js");
const { questionHash, questionPool } = await import("../question-pool.js");
const { bundledBible } = await import("../bible-reference.js");
const rules = await import("../src/offline/engineRules.js");
const { gunzipSync } = await import("node:zlib");
const { default: ExcelJS } = await import("exceljs");

const db = () => getDb();
const iso = (offset = 0) => new Date(Date.now() + offset).toISOString();
const csv = (rows) => rows.map((row) => row.map((cell) => `"${cell}"`).join(",")).join("\n");
const WHO = "difficulty,topic,clue1,clue2,clue3,clue4,answer,wrong1,wrong2,wrong3";
const FILL = registry.gameType("fill_blank").import_columns;
const admin = (url, body, token = "master") => post(`/api/admin/engine/${url}`, body, token);

let counter = 0;
function addWho(pool, difficulty = 1) {
  counter += 1;
  let id = `who-${counter}`;
  for (let n = 0; questionPool(id) !== pool; n += 1) id = `who-${counter}-${n}`;
  const fields = { difficulty, topic: "Kings", clue1: `Hard ${counter}`, clue2: `Medium ${counter}`, clue3: `Easier ${counter}`, clue4: `Easy ${counter}`, answer: `Right${counter}`, wrong1: "Saul", wrong2: "Herod", wrong3: "Ahab" };
  insertItem("who_am_i", registry.gameType("who_am_i").validate(fields), id);
  return id;
}
function addFill(verse, word) {
  return insertItem("fill_blank", registry.gameType("fill_blank").validate({ difficulty: 1, reference: `Genesis 1:${verse}`, blank_word: word, wrong1: "alpha", wrong2: "beta", wrong3: "gamma" }));
}
const clearItems = () => db().prepare("UPDATE game_items SET active = 0").run();
const row = (id) => db().prepare("SELECT * FROM game_engine_sessions WHERE id = ?").get(id);
const right = (id) => JSON.parse(row(id).option_order).indexOf("a");
const wrong = (id) => (right(id) + 1) % 4;
const back = (id, ms) => {
  const s = row(id);
  const move = (value) => new Date(Date.parse(value) - ms).toISOString();
  db().prepare("UPDATE game_engine_sessions SET served_at = ?, deadline_at = ? WHERE id = ?").run(move(s.served_at), move(s.deadline_at), id);
};
const answer = (round, option, token = "ada", extra = {}) => post("/api/engine/answer", { session_id: round.session_id, token: round.question.token, option_index: option, hold_next: true, ...extra }, token);
const clue = (round, tap, token = "ada") => post("/api/engine/clue", { session_id: round.session_id, token: round.question.token, ...(tap ? { tap } : {}) }, token);
async function upload(url, name, bytes) {
  const form = new FormData();
  form.append("file", new Blob([bytes]), name);
  const response = await realFetch(`${base}/api/admin/engine/${url}`, { method: "POST", headers: { authorization: "Bearer master" }, body: form });
  return { status: response.status, data: await response.json() };
}
async function pack(token) {
  const response = await realFetch(`${base}/api/game/offline-pack`, { headers: { authorization: `Bearer ${token}` } });
  return JSON.parse(gunzipSync(Buffer.from(await response.arrayBuffer())));
}

test("the registry describes every game type", () => {
  assert.deepEqual(registry.gameTypes().map((type) => type.key), ["trivia", "who_am_i", "fill_blank", "bible_order", "verse_builder"]);
  for (const type of registry.gameTypes()) {
    assert.ok(type.name && type.schema && type.scoring.kind && type.import_columns.length);
    assert.equal(typeof type.validate, "function");
    assert.equal(type.items_per_level, 10);
    assert.equal(type.points_per_item, 10);
    assert.equal(type.timer.practice_seconds, 20);
    assert.deepEqual([1, 5, 6, 11, 16].map((level) => rules.contestSecondsFor(level, type.timer.contest_timers)), [15, 15, 13, 11, 10]);
    assert.deepEqual(type.flags, { practice: true, contest_eligible: true, offline_eligible: true });
    assert.equal(type.score(false, 1), 0);
    assert.throws(() => type.validate({}));
  }
  assert.equal(registry.gameType("trivia").engine, false, "Trivia keeps its own code");
  assert.deepEqual([1, 2, 3, 4].map((n) => registry.gameType("who_am_i").score(true, n)), [10, 7, 5, 3]);
  assert.equal(registry.gameType("who_am_i").import_columns.join(), WHO);
  assert.deepEqual(FILL, ["difficulty", "reference", "blank_word", "wrong1", "wrong2", "wrong3"]);
  assert.equal(registry.gameType("fill_blank").score(true), 10);
  assert.equal(rules.difficultyFor(5), 3);
});

test("Fill in the Blank hides the first whole word of a KJV verse and rejects bad rows", async () => {
  const type = registry.gameType("fill_blank");
  const parse = (reference, blank_word, wrong1 = "joy") => type.validate({ difficulty: "3", reference, blank_word, wrong1, wrong2: "hope", wrong3: "peace", prompt: "ignored" });
  const item = parse("gen 1:1", "BEGINNING");
  assert.equal(item.payload.prompt, "In the _____ God created the heaven and the earth.");
  assert.equal(item.payload.reference, "Genesis 1:1");
  assert.equal(item.payload.options[0], "beginning");
  assert.equal(item.topic, "Genesis");
  assert.equal(parse("Genesis 1:1", "the").payload.prompt, "In _____ beginning God created the heaven and the earth.");
  assert.equal(parse("Genesis 1:1", "god", "lord").payload.options[1], "Lord");
  assert.equal(registry.hideWord("Whether he went", "he").prompt, "Whether _____ went");
  assert.throws(() => parse("Genesis 1:1", "begin"), /"begin" is not in Genesis 1:1/);
  assert.throws(() => parse("Nowhere 1:1", "god"), /Invalid Bible reference/);
  assert.throws(() => parse("John 99:1", "god"), /not found/);
  assert.throws(() => parse("John 3:16-17", "god"), /single verse/);
  assert.throws(() => parse("John 3", "god"), /verse number/);

  const preview = await admin("fill_blank/preview", { text: csv([FILL, [1, "John 3:16", "loved", "saw", "made", "left"], [1, "Narnia 2:1", "lion", "a", "b", "c"], [2, "John 11:35", "laughed", "a", "b", "c"]]) });
  assert.equal(preview.status, 200);
  assert.equal(preview.data.count, 1);
  assert.deepEqual(preview.data.errors.map((error) => error.row), [3, 4]);
  assert.match(preview.data.errors[0].error, /Narnia 2:1/);
  assert.match(preview.data.errors[1].error, /laughed.*John 11:35/);
});

test("admins preview and import both games from CSV and Excel, then manage items", async () => {
  assert.equal((await admin("who_am_i/import", { text: "" }, "ada")).status, 403);
  assert.equal((await request("GET", "/api/admin/engine", { token: "ada" })).status, 403);
  assert.deepEqual((await request("GET", "/api/engine/games", { token: null })).data.games, []);

  for (const type of registry.engineGameTypes().filter((item) => ["who_am_i", "fill_blank"].includes(item.key))) {
    const file = await upload(`${type.key}/preview`, "sample.csv", Buffer.from((await itemTemplate(type, "csv")).data, "base64"));
    assert.equal(file.data.created, 1);
    const sheet = await (await request("GET", `/api/admin/engine/${type.key}/template?format=xlsx`, { token: "master" })).data;
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(Buffer.from(sheet.data, "base64"));
    assert.deepEqual(book.worksheets[0].getRow(1).values.slice(1), type.import_columns);
    book.worksheets[0].addRow([11, ...type.example.slice(1)]);
    const done = await upload(`${type.key}/import`, "items.xlsx", await book.xlsx.writeBuffer());
    assert.equal(done.status, 200);
    assert.equal(done.data.imported, 1);
    assert.equal(done.data.errors[0].row, 3);
    assert.deepEqual(done.data.game.by_difficulty[0], { difficulty: 1, count: 1 });
    assert.equal(done.data.game.offline_share, 25);
    const again = await admin(`${type.key}/import`, { text: csv([type.import_columns, type.example]) });
    assert.equal(again.data.updated, 1);

    const found = (await request("GET", `/api/admin/engine/${type.key}?q=${type.example[type.key === "who_am_i" ? 6 : 2]}`, { token: "master" })).data.items;
    assert.equal(found.length, 1);
    const { id, fields, pool } = found[0];
    assert.equal((await admin(`${type.key}/edit`, { id, fields: { ...fields, wrong1: fields.wrong2 } })).status, 400);
    const edited = await admin(`${type.key}/edit`, { id, fields: { ...fields, difficulty: 4 } });
    assert.equal(edited.data.item.difficulty, 4);
    assert.equal(edited.data.item.pool, pool);
    assert.equal((await admin(`${type.key}/hide`, { id })).data.game.total, 0);
    assert.equal((await admin(`${type.key}/restore`, { id })).data.game.total, 1);
    await admin(`${type.key}/enabled`, { enabled: false });
    assert.ok(!(await request("GET", "/api/engine/games")).data.games.some((game) => game.key === type.key));
    assert.equal((await post("/api/engine/start", { type: type.key })).status, 404);
    await admin(`${type.key}/enabled`, { enabled: true });
  }
  assert.equal((await upload("who_am_i/preview", "x.exe", "abc")).data.errors.length, 1);
  assert.equal((await admin("who_am_i/import", { text: "a,b" })).status, 400);
  process.env.IMPORT_MAX_BYTES = "20";
  assert.equal((await upload("who_am_i/preview", "x.csv", WHO)).status, 413);
  delete process.env.IMPORT_MAX_BYTES;
});

test("new items are split by the same stable hash and offline share", async () => {
  clearItems();
  const rows = (from) => `${WHO}\n${csv(Array.from({ length: 400 }, (_, i) => [1, "Split", `Split clue ${from + i}`, "b", "c", "d", `Person ${from + i}`, "x", "y", "z"]))}`;
  assert.equal((await admin("who_am_i/import", { text: rows(0) })).data.imported, 400);
  const items = db().prepare("SELECT * FROM game_items WHERE topic = 'Split'").all();
  for (const item of items) {
    assert.equal(item.pool_hash, questionHash(item.id));
    assert.equal(item.item_pool, questionPool(item.id, 25));
  }
  const offline = items.filter((item) => item.item_pool === "offline").map((item) => item.id).sort();
  assert.ok(offline.length > 60 && offline.length < 140);
  const download = await pack("ada");
  assert.deepEqual(download.games.find((game) => game.key === "who_am_i").items.map((item) => item.id).sort(), offline);
  assert.ok(Array.isArray(download.questions));

  await post("/api/admin/game-offline", { offline_share: 0 }, "master");
  await admin("who_am_i/import", { text: rows(1000) });
  assert.equal((await request("GET", "/api/admin/engine/who_am_i", { token: "master" })).data.game.offline_items, offline.length);
  await post("/api/admin/game-offline", { offline_share: 25 }, "master");
});

test("the server decides which clues were shown and what an answer is worth", async () => {
  clearItems();
  for (let i = 0; i < 16; i += 1) addWho("server");
  assert.equal(rules.clueState(4999).shown, 1);
  assert.equal(rules.clueState(5000).shown, 2);
  assert.equal(rules.clueState(19000).shown, 4);
  assert.equal(rules.clueState(1500, [1000]).shown, 2);
  assert.equal(rules.clueState(6000, [1000]).shown, 3);

  let round = (await post("/api/engine/start", { type: "who_am_i" }, "ada")).data;
  const id = round.session_id;
  assert.equal(round.question.clues.length, 1);
  assert.equal(round.question.seconds, 20);
  assert.doesNotMatch(JSON.stringify(round), /Medium|Easy/);

  assert.equal((await clue(round)).data.clues.length, 1);
  let reply = (await answer(round, right(id))).data;
  assert.equal(reply.points, 10);
  assert.equal((await answer(round, wrong(id))).data.score, 10, "the same token is judged once");
  assert.equal((await answer(reply, 0, "ada", { token: "made-up" })).status, 409);
  assert.equal((await answer(reply, 0, "bola")).status, 404);

  back(id, 5500);
  assert.equal((await clue(reply)).data.clues.length, 2);
  round = (await answer(reply, right(id), "ada", { clues_shown: 1, points: 1000 })).data;
  assert.equal(round.points, 7);

  assert.equal((await clue(round, 2)).data.clues.length, 2);
  assert.equal((await clue(round, 2)).data.clues.length, 2, "a repeated tap counts once");
  back(id, 5500);
  round = (await answer(round, right(id))).data;
  assert.equal(round.clues_shown, 3);
  assert.equal(round.points, 5);

  back(id, 15500);
  round = (await answer(round, right(id))).data;
  assert.equal(round.points, 3);
  assert.equal(round.score, 25);

  for (let i = 4; i < 10; i += 1) round = (await answer(round, right(id))).data;
  assert.equal(round.level, 2);
  assert.equal(round.score, 85);

  const served = JSON.parse(row(id).used_ids);
  back(id, 40000);
  const skipped = (await answer(round, wrong(id))).data;
  assert.equal(skipped.skipped, true);
  assert.equal(skipped.score, 85);
  const lost = (await answer(skipped, wrong(id))).data;
  assert.equal(lost.finished, true);
  assert.match(lost.reveal.correct_text, /^Right/);

  const next = (await post("/api/engine/start", { type: "who_am_i" }, "ada")).data;
  assert.ok(!served.includes(next.question.id), "recent items are avoided");

  const board = (await request("GET", "/api/engine/leaderboard/who_am_i")).data.leaders;
  assert.deepEqual([board[0].name, board[0].level, board[0].score], ["ada", 2, 85]);
  assert.deepEqual((await request("GET", "/api/engine/leaderboard/fill_blank")).data.leaders, []);
  assert.deepEqual((await request("GET", "/api/leaderboard")).data.leaders, [], "the Trivia leaderboard is separate");
  assert.equal((await post("/api/engine/start", { type: "who_am_i", guest_id: "g1" }, null)).status, 200);
});

test("contests choose an eligible game and draw at least 90% from the server-only pool", async () => {
  clearItems();
  for (let i = 0; i < 30; i += 1) addWho("server");
  for (let i = 0; i < 10; i += 1) addWho("offline");
  registry.registerGameType({ key: "calm", name: "Calm", flags: { practice: true, contest_eligible: false, offline_eligible: false }, import_columns: ["difficulty"] });
  const make = (game_type, extra = {}) => post("/api/admin/contests", { title: "Cup", starts_at: iso(-60000), game_type, ...extra }, "master");
  assert.match((await make("calm")).data.error, /cannot be used for contests/);
  assert.equal((await make("nope")).status, 400);
  assert.equal((await make("fill_blank")).status, 400, "no content");
  const plain = (await make(undefined)).data.id;
  assert.equal(db().prepare("SELECT game_type FROM contests WHERE id = ?").get(plain).game_type, "trivia");
  await post("/api/admin/contests/force-end", { id: plain }, "master");

  const made = await make("who_am_i");
  assert.equal(made.status, 201);
  const contest_id = made.data.id;
  assert.equal((await post("/api/contests/play", { contest_id }, "bola")).status, 409);
  let round = (await post("/api/engine/contest", { contest_id }, "bola")).data;
  const id = round.session_id;
  assert.equal(round.question.seconds, 15);
  assert.equal(round.lives_total, 1);
  assert.equal((await make("trivia", { id: contest_id })).status, 409);
  back(id, 20000);
  round = (await answer(round, right(id), "bola")).data;
  assert.equal(round.correct, true, "inside the six second allowance");
  for (let i = 1; i < 20; i += 1) round = (await answer(round, right(id), "bola")).data;
  const pools = JSON.parse(row(id).used_ids).map((item) => db().prepare("SELECT item_pool FROM game_items WHERE id = ?").get(item).item_pool);
  assert.equal(pools.filter((pool) => pool === "server").length, 19);
  back(id, 23000);
  assert.equal((await answer(round, right(id), "bola")).status, 409);
  assert.equal((await post("/api/engine/contest", { contest_id }, "bola")).status, 409);

  const second = (await post("/api/engine/contest", { contest_id }, "premium")).data;
  assert.equal(second.lives_total, 2);
  assert.equal((await answer(second, wrong(second.session_id), "premium")).data.waiting, true);
  const resumed = (await post("/api/engine/next", { session_id: second.session_id }, "premium")).data;
  assert.notEqual(resumed.question.token, second.question.token);
  await post("/api/admin/contests/force-end", { id: contest_id }, "master");
  assert.equal(row(second.session_id).status, "finished");
  assert.equal(db().prepare("SELECT user_id FROM hall_of_fame WHERE contest_id = ? AND place = 1").get(contest_id).user_id, "bola");
});

test("free members get the sponsor video and Premium members do not", async () => {
  db().prepare("INSERT INTO sponsors (id, title, kind, media_url, active, impressions, clicks, created_at, category_confirmed) VALUES ('v9', 'Video', 'video', 'https://example.com/v.mp4', 1, 0, 0, ?, 1)").run(iso());
  for (const token of ["dayo", "premium"]) {
    db().prepare("UPDATE users SET practice_runs = 19, first_login_at = '2020-01-01T00:00:00Z' WHERE id = ?").run(token);
    const round = (await post("/api/engine/start", { type: "who_am_i" }, token)).data;
    const lost = (await answer(round, wrong(round.session_id), token)).data;
    assert.equal(lost.show_sponsor, token === "dayo");
  }
  db().prepare("UPDATE sponsors SET active = 0").run();
});

test("saved rounds are recomputed by the server and never reach public rankings", async () => {
  const download = await pack("chidi");
  const ids = download.games[0].items.map((item) => item.id);
  const serverId = db().prepare("SELECT id FROM game_items WHERE type = 'who_am_i' AND item_pool = 'server' AND active = 1").get().id;
  const run = (answers, extra = {}) => ({ id: crypto.randomUUID(), type: "who_am_i", finished: true, started_at: iso(-120000), completed_at: iso(-1000), answers, score: 9999, ...extra });
  const a = (i, extra = {}) => ({ question_id: ids[i], chosen: "a", elapsed_ms: 2000, level: 1, ...extra });
  const end = a(2, { chosen: "b" });
  const good = run([a(0, { taps: [500] }), a(1, { elapsed_ms: 11000 }), end]);
  const sync = (runs, token = "chidi") => post("/api/engine/offline-sync", { user_id: token, runs }, token);
  const { results } = (await sync([
    good, good,
    run([a(0, { question_id: serverId }), end]),
    run([end], { contest_id: "x" }),
    run([a(0, { elapsed_ms: 300 }), end]),
    run([a(0), a(0), end]),
    run([a(0, { level: 2 }), end]),
    run([a(0, { taps: [9000] }), end]),
  ])).data;
  assert.deepEqual(results.map((result) => result.status), ["accepted", "duplicate", ...Array(6).fill("rejected")]);
  assert.equal(results[0].score, 12);
  const many = Array.from({ length: 101 }, (_, i) => a(0, { level: i + 1 }));
  assert.equal((await sync([run(many)])).status, 400);
  assert.equal((await request("GET", "/api/engine/games", { token: "chidi" })).data.games[0].progress.score, 12);
  assert.ok(!(await request("GET", "/api/engine/leaderboard/who_am_i")).data.leaders.some((leader) => leader.name === "chidi"));
  assert.equal(db().prepare("SELECT COUNT(*) AS n FROM contest_entries WHERE user_id = 'chidi'").get().n, 0);
  assert.equal(db().prepare("SELECT COUNT(*) AS n FROM hall_of_fame WHERE user_id = 'chidi'").get().n, 0);
  assert.equal(db().prepare("SELECT COUNT(*) AS n FROM game_sessions WHERE user_id = 'chidi'").get().n, 0);
});

test("the Game hub groups its tiles and opens each game", async () => {
  clearItems();
  show(h(client.GameHubPage), { uid: null, at: "/game" });
  await until(() => button("Trivia Practice"), "hub");
  await until(() => page.requests.some((item) => item.url === "/api/engine/games"), "list");
  await wait(80);
  assert.doesNotMatch(text(), /Bible Games|Who Am I/);
  assert.equal(button("Contests").getAttribute("href"), "/game?tab=contests");
  await press("Study");
  await until(() => document.querySelector("#game-tab-study")?.getAttribute("aria-selected") === "true", "study");
  mounted.unmount();

  const verses = bundledBible()[0][1][0];
  for (let i = 1; i <= 12; i += 1) addFill(i, verses[i - 1].match(/[a-z]{5,}/i)[0]);
  for (let i = 0; i < 4; i += 1) addWho("offline");
  show(h(client.GameHubPage), { uid: "emi", at: "/game" });
  await until(() => button("Fill in the Blank"), "tiles");
  assert.match(text(), /Bible Games/);
  await press("Who Am I?");
  await press("Start practice");
  await until(() => answers().length === 4, "round");
  assert.equal(document.querySelectorAll("[aria-label='Clues'] li").length, 1);
  await press("Next clue");
  await until(() => /worth 7 points/.test(text()), "second clue");
  const { id } = db().prepare("SELECT id FROM game_engine_sessions WHERE user_id = 'emi'").get();
  const picked = right(id);
  answers()[picked].click();
  await wait(50);
  assert.equal(answers()[picked].dataset.state, "chosen");
  await until(() => text().includes("+7 points"), "scored");
  await until(() => text().includes("2 of 10"), "next");
  answers()[wrong(id)].click();
  await press("See my score");
  await until(() => text().includes("Round finished"), "end");
  mounted.unmount();

  const contest = (await post("/api/admin/contests", { title: "Verse cup", starts_at: iso(-1000), game_type: "fill_blank" }, "master")).data.id;
  show(h(client.GameHubPage), { uid: "emi", at: "/game?tab=contests" });
  const card = await until(() => [...document.querySelectorAll("article")].find((item) => item.textContent.includes("Verse cup")), "contest");
  assert.match(card.textContent, /Game: Fill in the Blank/);
  [...card.querySelectorAll("button")].find((item) => item.textContent === "Play").click();
  await until(() => answers().length === 4 && text().includes("Genesis 1:"), "contest round");
  assert.ok(db().prepare("SELECT 1 FROM game_engine_sessions WHERE contest_id = ?").get(contest));
});

test("installed Practice for the new games works without a connection and syncs later", async () => {
  page.installed = true;
  page.user = { uid: "femi", getIdToken: async () => "femi" };
  assert.ok(await client.game.refreshGamePack("femi"));
  page.onLine = false;
  show(h(client.GameHubPage), { uid: "femi", at: "/game" });
  await press("Who Am I?");
  await press("Start practice");
  await until(() => answers().length === 4, "saved round");
  assert.doesNotMatch(text(), OFFLINE);
  await press("Next clue");
  await until(() => document.querySelectorAll("[aria-label='Clues'] li").length === 2, "clue");
  answers().find((item) => item.textContent.startsWith("Right")).click();
  await until(() => text().includes("2 of 10"), "next");
  answers().find((item) => !item.textContent.startsWith("Right")).click();
  await until(() => button("See my score"), "lost");
  page.onLine = true;
  await client.engine.syncEngineGames("femi");
  assert.equal(db().prepare("SELECT score FROM game_offline_progress WHERE user_id = 'femi'").get().score, 7);
  assert.deepEqual(store.get(client.engine.engineQueueKey("femi")), []);
});

test("Devotion replaces the two More rows and old links still work", async () => {
  db().prepare("UPDATE users SET streak_current = 4, streak_longest = 4, total_commits = 4, last_commit_at = ? WHERE id = 'emi'").run(iso(-1000));
  show(h(client.Routes, null,
    h(client.Route, { path: "/more", element: h(client.MorePage) }),
    h(client.Route, { path: "/devotion", element: h(client.DevotionPage) })), { uid: "emi", at: "/more" });
  await until(() => button("Devotion"), "row");
  assert.equal(button("Bible"), undefined);
  assert.equal(button("Daily Commit"), undefined);
  assert.equal(button("Game").getAttribute("href"), "/game");
  await press("Devotion");
  await until(() => text().includes("4-day streak"), "streak");
  assert.equal(document.querySelector("h1").textContent, "Devotion");
  assert.equal(document.activeElement, document.querySelector("h1"));
  assert.deepEqual([...document.querySelectorAll("nav a")].map((link) => link.getAttribute("href")), ["/bible", "/daily", "/devotion/journal"]);
  assert.doesNotMatch(text(), /Prayer Journey|Fruit of the Spirit/);
  assert.doesNotMatch(text(), OFFLINE);

  const app = fs.readFileSync(path.join(root, "src/App.jsx"), "utf8");
  for (const route of ["/game", "/bible", "/daily", "/devotion"]) assert.ok(app.includes(`<Route path="${route}"`));
  assert.match(fs.readFileSync(path.join(root, "src/pages/HomePage.jsx"), "utf8"), /to="\/daily"/);
  mounted.unmount();
  window.history.pushState({}, "", "/daily");
  show(h(client.App), { app: true, uid: "emi" });
  await until(() => text().includes("4 days"), "old Daily Commit link", 10000);
  window.history.pushState({}, "", "/");
});

test("the new screens show no offline banners", () => {
  for (const file of ["src/pages/GameHubPage.jsx", "src/pages/DevotionPage.jsx", "src/components/BibleGame.jsx"]) {
    const visible = fs.readFileSync(path.join(root, file), "utf8").replace(/^import .*$/gm, "").replace(/isOffline\(\)|ccc-offline-cleared/g, "");
    assert.doesNotMatch(visible, OFFLINE, file);
  }
});
