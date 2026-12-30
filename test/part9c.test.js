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
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-part9c-"));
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
        export { default as GlobalSearch } from "./src/components/GlobalSearch.jsx";
        export { default as GameHubPage } from "./src/pages/GameHubPage.jsx";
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
const admin = (url, body, token = "master") => post(`/api/admin/engine/${url}`, body, token);

let counter = 0;
const clearItems = () => db().prepare("UPDATE game_items SET active = 0").run();
const row = (id) => db().prepare("SELECT * FROM game_engine_sessions WHERE id = ?").get(id);
const keysOf = (id) => JSON.parse(row(id).option_order);
const right = (id) => [...keysOf(id)].sort().map((key) => keysOf(id).indexOf(key));
const wrong = (id) => right(id).reverse();
const answer = (round, order, token = "ada") => post("/api/engine/answer", { session_id: round.session_id, token: round.question.token, order, hold_next: true }, token);
const back = (id, ms) => {
  const s = row(id);
  const move = (value) => new Date(Date.parse(value) - ms).toISOString();
  db().prepare("UPDATE game_engine_sessions SET served_at = ?, deadline_at = ? WHERE id = ?").run(move(s.served_at), move(s.deadline_at), id);
};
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

const { automaticParts, splitVerse, verseWords } = await import("../verse-split.js");
const { resolveBibleReference } = await import("../bible-reference.js");
const GAMES = ["bible_order", "verse_builder"];
const order = registry.gameType("bible_order");
const builder = registry.gameType("verse_builder");
const EVENTS = ["Creation", "The Flood", "The Exodus", "David becomes king", "The Temple", "Exile"];
const orderRow = (instruction, items = EVENTS.slice(0, 4), extra = {}) => ({ difficulty: 1, topic: "Events", instruction, ...Object.fromEntries(items.map((item, i) => [`item${i + 1}`, item])), ...extra });
const asCsv = (type, rows) => csv([type.import_columns, ...rows.map((r) => type.import_columns.map((c) => r[c] ?? ""))]);

const verses = [];
bundledBible().slice(0, 45).forEach(([book, chapters]) => chapters.forEach((chapter, c) => chapter.forEach((verse, v) => {
  if (verse) verses.push({ ref: `${book} ${c + 1}:${v + 1}`, text: verse, words: verseWords(verse).length });
})));
const ofLength = (n) => verses.find((v) => v.words === n);
let nextVerse = 0;
const usable = verses.filter((v) => v.words >= 10 && v.words <= 24 && new Set(splitVerse(v.text).map((p) => p.toLowerCase())).size === automaticParts(v.words));
function add(key, pool, difficulty = 1) {
  counter += 1;
  let id = `${key}-${counter}`;
  for (let n = 0; questionPool(id) !== pool; n += 1) id = `${key}-${counter}-${n}`;
  const item = key === "bible_order" ? order.validate(orderRow(`Order set ${counter}`, EVENTS, { difficulty })) : builder.validate({ difficulty, reference: usable[nextVerse++].ref });
  return insertItem(key, item, id);
}
const stored = (id) => JSON.parse(row(id).current_payload);
const choices = () => [...document.querySelectorAll("[aria-label='Items to put in order'] button")];

test("both games are registered with the shared engine rules", async () => {
  assert.deepEqual(GAMES.map((key) => registry.engineGameType(key).name), ["Bible Order", "Verse Builder"]);
  const other = registry.gameType("fill_blank");
  for (const key of GAMES) {
    const type = registry.gameType(key);
    assert.equal(type.group, "Bible Games");
    assert.deepEqual([type.items_per_level, type.points_per_item, type.timer, type.flags], [10, 10, other.timer, { practice: true, contest_eligible: true, offline_eligible: true }]);
    assert.deepEqual([type.score(true), type.score(false)], [10, 0]);
  }
  assert.equal(order.import_columns.join(), "difficulty,topic,instruction,item1,item2,item3,item4,item5,item6");
  assert.equal(builder.import_columns.join(), "difficulty,reference,parts");
  assert.deepEqual((await request("GET", "/api/engine/games", { token: null })).data.games, []);
});

test("Bible Order import rules reject bad rows and keep good ones", async () => {
  const text = asCsv(order, [
    orderRow("Three", EVENTS.slice(0, 3)), orderRow("Six", EVENTS), orderRow("Two", EVENTS.slice(0, 2)),
    orderRow("Dup", ["Adam", "Eve", "adam"]), orderRow(""), orderRow("Gap", ["Adam", "", "Eve", "Seth"]), orderRow("Bad", EVENTS, { difficulty: 0 }),
  ]);
  assert.equal((await admin("bible_order/preview", { text }, "ada")).status, 403);
  const preview = (await admin("bible_order/preview", { text })).data;
  assert.equal(preview.summary, "2 new, 0 updated, 5 rejected");
  const why = preview.errors.map((e) => `${e.row} ${e.error}`).join("\n");
  for (const pattern of [/4 At least 3 items/, /5 "adam" appears more than once/, /6 Missing instruction/, /7 item2 is blank/, /8 Difficulty/]) assert.match(why, pattern);
  assert.equal(db().prepare("SELECT COUNT(*) AS n FROM game_items").get().n, 0);
  const done = await upload("bible_order/import", "o.csv", Buffer.from(text));
  assert.equal(done.data.imported, 2);
  assert.equal((await upload("bible_order/preview", "o.csv", Buffer.from("difficulty,topic,instruction,item1,item2,item3\n2,Kings,Order the kings,Saul,David,Solomon"))).data.count, 1);
  process.env.IMPORT_MAX_BYTES = "20";
  try { assert.equal((await upload("bible_order/preview", "o.csv", Buffer.from(text))).status, 413); } finally { delete process.env.IMPORT_MAX_BYTES; }
});

test("Verse Builder splits verses at natural boundaries", async () => {
  assert.deepEqual([6, 12, 13, 20, 21, 40].map((n) => builder.validate({ difficulty: 7, reference: ofLength(n).ref }).payload.options.length), [3, 3, 4, 4, 5, 6]);
  assert.equal(automaticParts(30), 5);
  assert.deepEqual(splitVerse(resolveBibleReference("Genesis 1:3").text), ["And God said,", "Let there be light:", "and there was light."]);
  assert.equal(splitVerse(resolveBibleReference("John 3:16").text, 4)[0], "For God so loved the world,");
  for (const parts of [3, 4, 5, 6]) {
    const item = builder.validate({ difficulty: 9, reference: "john 3:16", parts: String(parts) });
    assert.deepEqual([item.difficulty, item.topic, item.payload.reference, item.payload.options.length], [9, "John", "John 3:16", parts]);
  }
  for (const v of verses.filter((item, i) => i % 7 === 0 && item.words >= 6 && item.words <= 40)) {
    for (const parts of [0, 6]) {
      const pieces = splitVerse(v.text, parts);
      assert.equal(pieces.length, parts || automaticParts(v.words));
      assert.ok(pieces.every((piece) => /[\p{L}\p{N}]/u.test(piece)));
      assert.equal(pieces.join(" "), verseWords(v.text).join(" "));
      const sizes = pieces.map((piece) => piece.split(" ").length);
      assert.ok(Math.max(...sizes) <= Math.ceil(v.words / pieces.length) * 2.5, pieces.join(" | "));
    }
  }
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Items");
  sheet.addRows([builder.import_columns, [2, "Psalm 23:1", ""], [3, "John 3:16", 4], [1, "Narnia 1:1", ""], [1, "John 99:1", ""], [1, ofLength(5).ref, ""], [1, ofLength(41).ref, ""], [1, "Genesis 1:1", 7], ["", "Genesis 1:2", ""]]);
  const bytes = await book.xlsx.writeBuffer();
  const preview = (await upload("verse_builder/preview", "v.xlsx", bytes)).data;
  assert.equal(preview.summary, "2 new, 0 updated, 6 rejected");
  assert.deepEqual(preview.errors.map((e) => e.row), [4, 5, 6, 7, 8, 9]);
  assert.match(preview.errors[2].error, /has 5 words/);
  assert.match(preview.errors[3].error, /has 41 words/);
  assert.equal((await upload("verse_builder/import", "v.xlsx", bytes)).data.imported, 2);
});

test("admins get templates and can manage both games", async () => {
  const list = (await request("GET", "/api/admin/engine", { token: "master" })).data.games;
  assert.deepEqual(list.map((g) => g.key), ["who_am_i", "fill_blank", ...GAMES]);
  for (const [key, q] of [["bible_order", "Three"], ["verse_builder", "for god so loved the world, that"]]) {
    const type = registry.gameType(key);
    for (const format of ["csv", "xlsx"]) {
      const file = (await request("GET", `/api/admin/engine/${key}/template?format=${format}`, { token: "master" })).data;
      assert.equal((await upload(`${key}/import`, file.filename, Buffer.from(file.data, "base64"))).data.imported, 1);
    }
    const found = (await request("GET", `/api/admin/engine/${key}?q=${encodeURIComponent(q)}`, { token: "master" })).data;
    assert.equal(found.game.offline_share, 25);
    assert.equal(found.game.by_difficulty.length, 10);
    const { id, fields } = found.items[0];
    assert.equal((await admin(`${key}/edit`, { id, fields: { ...fields, difficulty: 5 } })).data.item.difficulty, 5);
    assert.equal((await admin(`${key}/hide`, { id })).data.item.active, false);
    assert.equal((await admin(`${key}/restore`, { id })).data.item.active, true);
    await admin(`${key}/enabled`, { enabled: false });
    assert.equal((await post("/api/engine/start", { type: key })).status, 404);
    await admin(`${key}/enabled`, { enabled: true });
  }
});

test("new items are split into pools by the stable hash", async () => {
  clearItems();
  await admin("bible_order/import", { text: asCsv(order, Array.from({ length: 300 }, (_, i) => orderRow(`Pool ${i}`, undefined, { topic: "Pool" }))) });
  await admin("verse_builder/import", { text: asCsv(builder, usable.slice(500, 700).map((v) => ({ difficulty: 1, reference: v.ref }))) });
  const download = await pack("ada");
  for (const key of GAMES) {
    const rows = db().prepare("SELECT * FROM game_items WHERE type = ? AND active = 1").all(key);
    for (const item of rows) assert.deepEqual([item.pool_hash, item.item_pool], [questionHash(item.id), questionPool(item.id, 25)]);
    const offline = rows.filter((r) => r.item_pool === "offline").map((r) => r.id).sort();
    assert.ok(offline.length > rows.length * 0.1 && offline.length < rows.length * 0.4);
    assert.deepEqual(download.games.find((g) => g.key === key).items.map((i) => i.id).sort(), offline);
  }
});

test("the server checks the order and reveals it only after an answer", async () => {
  clearItems();
  for (const key of GAMES) {
    for (let i = 0; i < 12; i += 1) add(key, "server");
    let round = (await post("/api/engine/start", { type: key }, "ada")).data;
    const id = round.session_id;
    for (let i = 0; i < 10; i += 1) {
      const { question } = round;
      const payload = stored(id);
      assert.equal(question.seconds, 20);
      assert.equal(question.reference, "");
      assert.deepEqual(question.options.map((o) => Object.keys(o)), payload.options.map(() => ["index", "text"]));
      assert.deepEqual(question.options.map((o) => o.text), keysOf(id).map((k) => rules.orderText(payload, k)));
      assert.ok(!rules.orderIsRight(payload, keysOf(id).join("")));
      assert.doesNotMatch(JSON.stringify(round), /correct_order|correct_text|option_order|"[a-f]{3,6}"[,}\]]/);
      if (i === 0) {
        for (const bad of [[0, 0, 1], [9], ["a"], "abc"]) assert.equal((await answer(round, bad)).status, 400);
        assert.equal((await post("/api/engine/answer", { session_id: id, token: question.token, option_index: 1 }, "ada")).status, 409);
      }
      round = (await answer(round, right(id))).data;
      assert.deepEqual([round.correct, round.points], [true, 10]);
      assert.equal(round.reveal.reference, payload.reference || "");
      delete round.reveal;
    }
    assert.deepEqual([round.level, round.score, round.lives_left], [2, 100, 1]);
    const payload = stored(id);
    const mine = wrong(id).map((i) => round.question.options[i].text);
    const lost = (await answer(round, wrong(id))).data;
    assert.deepEqual([lost.correct, lost.points, lost.lives_left, lost.finished], [false, 0, 0, true]);
    assert.deepEqual([lost.reveal.correct_order, lost.reveal.chosen_order], [payload.options, mine]);
    assert.equal((await request("GET", `/api/engine/leaderboard/${key}`)).data.leaders[0].score, 100);

    const again = (await post("/api/engine/start", { type: key }, "bola")).data;
    const late = (await answer(again, right(again.session_id).slice(0, 2), "bola")).data;
    assert.deepEqual([late.correct, late.reveal.timed_out, late.reveal.chosen_order.length, late.lives_left], [false, true, 2, 0]);
  }
  assert.ok(rules.orderIsRight({ options: ["Holy", "and", "Holy"] }, "cba"));
});

test("both games can run contests with the existing lives, timers and pools", async () => {
  clearItems();
  for (const key of GAMES) {
    const player = key === "bible_order" ? "bola" : "guestless";
    for (let i = 0; i < 30; i += 1) add(key, "server");
    for (let i = 0; i < 10; i += 1) add(key, "offline");
    const made = await post("/api/admin/contests", { title: key, starts_at: iso(-60000), game_type: key }, "master");
    assert.equal(made.status, 201);
    const contest_id = made.data.id;
    let round = (await post("/api/engine/contest", { contest_id }, player)).data;
    const id = round.session_id;
    assert.equal(round.question.seconds, 15);
    back(id, 20000);
    round = (await answer(round, right(id), player)).data;
    assert.equal(round.correct, true, "inside the six second allowance");
    for (let i = 1; i < 20; i += 1) round = (await answer(round, right(id), player)).data;
    const pools = JSON.parse(row(id).used_ids).map((item) => db().prepare("SELECT item_pool FROM game_items WHERE id = ?").get(item).item_pool);
    assert.equal(pools.filter((pool) => pool === "server").length, 19);
    back(id, 23000);
    assert.equal((await answer(round, right(id), player)).status, 409);

    const second = (await post("/api/engine/contest", { contest_id }, "premium")).data;
    assert.equal(second.lives_total, 2);
    const hit = (await answer(second, wrong(second.session_id), "premium")).data;
    assert.deepEqual([hit.lives_left, hit.waiting, hit.finished], [1, true, false]);
    await post("/api/admin/contests/force-end", { id: contest_id }, "master");
  }
});

test("saved rounds are checked by the server and stay private", async () => {
  for (const key of GAMES) {
    const game = (await pack("chidi")).games.find((g) => g.key === key);
    const good = (i) => rules.orderKeys(game.items[i].payload).join("");
    const a = (i, chosen, elapsed_ms = 3000) => ({ question_id: game.items[i].id, chosen, elapsed_ms, level: 1 });
    const run = (answers, extra = {}) => ({ id: crypto.randomUUID(), type: key, finished: true, started_at: iso(-120000), completed_at: iso(-1000), answers, score: 9999, ...extra });
    const { results } = (await post("/api/engine/offline-sync", { user_id: "chidi", runs: [
      run([a(0, good(0)), a(1, "ba", 20000)]), run([a(0, "aa")]), run([a(0, "ab")]), run([a(0, null, 20000)], { contest_id: "x" }),
    ] }, "chidi")).data;
    assert.deepEqual(results.map((r) => r.status), ["accepted", "rejected", "rejected", "rejected"]);
    assert.equal(results[0].score, 10);
    assert.ok(!(await request("GET", `/api/engine/leaderboard/${key}`)).data.leaders.some((l) => l.name === "chidi"));
  }
  assert.equal(db().prepare("SELECT COUNT(*) AS n FROM game_offline_progress WHERE user_id = 'chidi'").get().n, 2);
});

test("members tap, undo and hear results", async () => {
  show(h(client.GameHubPage), { uid: "emi", at: "/game" });
  await until(() => button("Verse Builder"), "tiles");
  await press("Bible Order");
  await press("Start practice");
  await until(() => choices().length === 6, "round");
  assert.equal(document.querySelectorAll("[draggable='true']").length, 0);
  const tap = async (name) => { choices().find((c) => c.textContent.endsWith(name)).click(); await wait(20); };
  await tap("The Flood");
  assert.equal(live(), "1 of 6 chosen: The Flood");
  const flood = choices().find((c) => c.textContent.endsWith("The Flood"));
  assert.equal(flood.dataset.state, "chosen");
  assert.equal(flood.textContent, "1The Flood");
  await press("Undo last tap");
  await until(() => !flood.dataset.state, "undone");
  assert.match(live(), /Removed The Flood/);
  await tap("Creation");
  assert.equal(live(), "1 of 6 chosen: Creation");
  for (const name of EVENTS.slice(1)) await tap(name);
  await until(() => /Correct\. 10 points/.test(live()), "correct");
  assert.ok(document.querySelector("[data-state='correct']"));
  assert.ok(page.requests.some((r) => r.body?.order?.length === 6));
  await until(() => text().includes("2 of 10"), "next");
  await tap("Exile");
  for (const name of EVENTS.slice(0, 5)) await tap(name);
  await until(() => /Not correct\. Correct order: Creation, The Flood/.test(live()), "wrong");
  assert.ok(document.querySelector("[data-state='wrong']"));
  assert.equal(button("Undo last tap"), undefined);
  mounted.unmount();

  show(h(client.GameHubPage), { uid: "emi", at: "/game?play=verse_builder" });
  await press("Start practice");
  await until(() => choices().length >= 3, "verse");
  const id = db().prepare("SELECT id FROM game_engine_sessions WHERE user_id = 'emi' AND type = 'verse_builder'").get().id;
  const { reference } = stored(id);
  assert.ok(!text().includes(reference));
  const picked = choices();
  for (const i of right(id)) picked[i].click();
  await until(() => text().includes(`${reference} (KJV)`), "reference after");
});

test("the installed app plays saved rounds without a banner", async () => {
  page.installed = true;
  page.user = { uid: "femi", getIdToken: async () => "femi" };
  assert.ok(await client.game.refreshGamePack("femi"));
  page.onLine = false;
  show(h(client.GameHubPage), { uid: "femi", at: "/game?play=bible_order" });
  await press("Start practice");
  await until(() => choices().length === 6, "saved round");
  assert.doesNotMatch(text(), OFFLINE);
  const play = (names) => names.forEach((name) => choices().find((c) => c.textContent.endsWith(name)).click());
  play(EVENTS);
  await until(() => text().includes("2 of 10"), "next");
  play([...EVENTS].reverse());
  await until(() => button("See my score"), "lost");
  assert.doesNotMatch(text(), OFFLINE);
  page.onLine = true;
  await wait(50);
  await client.engine.syncEngineGames("femi");
  assert.equal(db().prepare("SELECT score FROM game_offline_progress WHERE user_id = 'femi'").get().score, 10);
});

test("global search finds live games and old links still work", async () => {
  const find = async (q) => (await request("GET", `/api/search?q=${encodeURIComponent(q)}`)).data.groups.games;
  assert.equal((await find("verse builder"))[0].link, "/game?play=verse_builder");
  assert.equal((await find("Bible Order"))[0].title, "Bible Order");
  assert.equal((await find("trivia"))[0].link, "/game?play=trivia");
  assert.equal(await find("who am i"), undefined, "games without content stay hidden");

  show(h(client.GlobalSearch), { uid: "emi" });
  await press("Search");
  const input = await until(() => document.querySelector("#global-search-input"), "input");
  Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value").set.call(input, "verse builder");
  input.dispatchEvent(new win.Event("input", { bubbles: true }));
  await until(() => document.querySelector("a[href='/game?play=verse_builder']"), "search result");
  mounted.unmount();
  show(h(client.GameHubPage), { uid: "emi", at: "/game?tab=study" });
  await until(() => document.querySelector("#game-tab-study")?.getAttribute("aria-selected") === "true", "old link");
});

test("the new screens show no offline banners", () => {
  const source = fs.readFileSync(path.join(root, "src/components/OrderOptions.jsx"), "utf8");
  assert.doesNotMatch(source, OFFLINE);
});
