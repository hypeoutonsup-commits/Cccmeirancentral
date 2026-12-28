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
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-part7-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";
process.env.WORLDWIDE_SKIP_FETCH = "1";
process.env.CONTEST_EMAIL_ENABLED = "false";

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb } = await import("../db.js");
const { seedWorldwide } = await import("../worldwide.js");

const people = ["master", "member", "premium", "ada", "bola", "chidi", "dayo", "learner", "quizzer"];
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

function rightIndex(id, table = "game_sessions") {
  const row = getDb().prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
  const { correct } = getDb().prepare("SELECT correct FROM question_bank WHERE id = ?").get(row.current_question_id);
  return JSON.parse(row.option_order).indexOf(correct);
}
const wrongIndex = (id, table) => (rightIndex(id, table) + 1) % 4;
const overdue = (id, seconds) => getDb().prepare("UPDATE game_sessions SET deadline_at = ? WHERE id = ?").run(new Date(Date.now() - seconds * 1000).toISOString(), id);

async function newContest(title) {
  const made = await post("/api/admin/contests", { title, starts_at: new Date(Date.now() - 60_000).toISOString(), prize_first: "Bible", topic_mix: { bible: 100 } }, "master");
  assert.equal(made.status, 201);
  return made.data.id;
}

function addQuestion(id, topic, extra = {}) {
  const now = new Date().toISOString();
  getDb().prepare(
    `INSERT INTO question_bank (id, question, option_a, option_b, option_c, option_d, correct, difficulty, topic, lesson_day, status, active, question_pool, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'b', 1, ?, ?, 'approved', 1, ?, ?, ?)`
  ).run(id, `Question ${id}?`, `${id} one`, `${id} two`, `${id} three`, `${id} four`, topic, extra.day || null, extra.pool || "server", now, now);
}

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
        export { default as GamePage } from "./src/pages/GamePage.jsx";
        export { default as ConstitutionPage } from "./src/pages/ConstitutionPage.jsx";
        export { default as MorePage } from "./src/pages/MorePage.jsx";
        export { default as AndroidInstallCard } from "./src/components/AndroidInstallCard.jsx";
        export { startPwa } from "./src/offline/pwa.js";
        export * as game from "./src/offline/game.js";
        export { api } from "./src/apiClient.js";
        export { pingServer } from "./src/offline/state.js";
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
            config: "export const auth = globalThis.__part7.auth; export const authPersistence = Promise.resolve();",
            auth: `
              export const onAuthStateChanged = (auth, fn) => { queueMicrotask(() => fn(auth.currentUser)); return () => {}; };
              export const getAuth = () => globalThis.__part7.auth;
              export const signOut = async () => {};
              export const getRedirectResult = async () => null;
              export class GoogleAuthProvider { setCustomParameters() {} addScope() {} }
              export const signInWithPopup = async () => {};
              export const signInWithRedirect = async () => {};
            `,
            storage: `
              const d = globalThis.__part7.store;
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
  await seedWorldwide();
  db.prepare("UPDATE question_bank SET active = 0").run();
  for (let i = 0; i < 40; i += 1) addQuestion(`bible-${i}`, "bible", { pool: i % 2 ? "offline" : "server" });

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
  globalThis.__part7 = page;
  client = await buildClient();
  client.startPwa();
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
const button = (name) => buttons().find((item) => (item.getAttribute("aria-label") || item.textContent).trim() === name);
const press = async (name) => (await until(() => button(name), name)).click();
const answers = () => [...document.querySelectorAll("[aria-label='Answer choices'] button")];
const live = () => document.querySelector("[aria-live='assertive']")?.textContent || "";
const OFFLINE = /offline|internet|install the app|connect to|no connection/i;

function show(element, { uid = "member", app = false } = {}) {
  page.user = uid ? { uid, displayName: uid, email: `${uid}@example.com`, getIdToken: async () => uid } : null;
  const { React, MemoryRouter, AuthProvider, createRoot } = client;
  const holder = document.createElement("div");
  document.body.appendChild(holder);
  const view = createRoot(holder);
  view.render(app ? element : React.createElement(MemoryRouter, null, React.createElement(AuthProvider, null, element)));
  mounted = view;
}
const h = (...args) => client.React.createElement(...args);
const openSession = () => getDb().prepare("SELECT * FROM game_sessions WHERE status = 'playing' ORDER BY rowid DESC LIMIT 1").get();

test("contest answers count for six seconds after the timer, and admins can change the allowance", async () => {
  const settings = await request("GET", "/api/admin/contests", { token: "master" });
  assert.equal(settings.data.contest_allowance_seconds, 6);

  const play = async (token) => (await post("/api/contests/play", { contest_id: await newContest(`Allowance ${token} ${crypto.randomUUID()}`) }, token)).data;
  const delayed = await play("ada");
  overdue(delayed.session_id, 5);
  const counted = await post("/api/game/answer", { session_id: delayed.session_id, question_id: delayed.question.id, option_index: rightIndex(delayed.session_id) }, "ada");
  assert.equal(counted.status, 200);
  assert.equal(counted.data.correct, true);
  assert.equal(counted.data.score, 10);

  const late = await play("bola");
  overdue(late.session_id, 7);
  // A time sent by the phone is ignored.
  const rejected = await post("/api/game/answer", { session_id: late.session_id, question_id: late.question.id, option_index: rightIndex(late.session_id), answered_at: "2020-01-01T00:00:00Z" }, "bola");
  assert.equal(rejected.status, 409);
  assert.equal(rejected.data.timed_out, true);
  assert.equal(rejected.data.finished, true);

  for (const bad of [-1, 31, 2.5, "6", null]) {
    assert.equal((await post("/api/admin/game-mix", { contest_allowance_seconds: bad }, "master")).status, 400, String(bad));
  }
  assert.equal((await post("/api/admin/game-mix", { contest_allowance_seconds: 1 }, "ada")).status, 403);
  assert.equal((await post("/api/admin/game-mix", { contest_allowance_seconds: 2 }, "master")).status, 200);
  const strict = await play("chidi");
  overdue(strict.session_id, 3);
  assert.equal((await post("/api/game/answer", { session_id: strict.session_id, option_index: rightIndex(strict.session_id) }, "chidi")).status, 409);
  await post("/api/admin/game-mix", { reset: true }, "master");
  assert.equal((await request("GET", "/api/admin/contests", { token: "master" })).data.contest_allowance_seconds, 6);
});

test("an answer sent twice counts once, and a delayed Practice answer is skipped without a judgement", async () => {
  const start = (await post("/api/practice/start", {})).data;
  const body = { session_id: start.session_id, question_id: start.question.id, option_index: rightIndex(start.session_id) };
  const first = await post("/api/game/answer", body);
  const second = await post("/api/game/answer", body);
  assert.equal(first.data.score, 10);
  assert.equal(second.data.score, 10);
  assert.equal(second.data.question.id, first.data.question.id);
  assert.equal(session(start.session_id).score, 10);

  overdue(start.session_id, 60);
  const skipped = await post("/api/game/answer", { session_id: start.session_id, question_id: first.data.question.id, option_index: wrongIndex(start.session_id) });
  assert.equal(skipped.status, 200);
  assert.equal(skipped.data.skipped, true);
  assert.equal(skipped.data.correct, undefined);
  assert.equal(skipped.data.reveal, undefined);
  assert.notEqual(skipped.data.question.id, first.data.question.id);
  assert.equal(session(start.session_id).status, "playing");

  overdue(start.session_id, 60);
  const noAnswer = await post("/api/game/answer", { session_id: start.session_id, question_id: skipped.data.question.id, option_index: -1 });
  assert.equal(noAnswer.data.timed_out, true, "no answer in 20 seconds is still a real timeout");
});

test("the top three enter the Hall of Fame when a contest ends, and everyone stays on the leaderboard", async () => {
  const contest = await newContest("Harvest contest");
  const scores = { ada: 3, bola: 2, chidi: 2, dayo: 1 };
  for (const [token, right] of Object.entries(scores)) {
    const { session_id: id } = (await post("/api/contests/play", { contest_id: contest }, token)).data;
    for (let i = 0; i < right; i += 1) await post("/api/game/answer", { session_id: id, option_index: rightIndex(id) }, token);
    await wait(5);
    assert.equal((await post("/api/game/answer", { session_id: id, option_index: wrongIndex(id) }, token)).data.finished, true);
  }
  const hall = async () => (await request("GET", "/api/hall-of-fame")).data.contests.find((item) => item.id === contest);
  assert.equal(await hall(), undefined, "a contest that is still open is not in the Hall of Fame");

  getDb().prepare("UPDATE contests SET starts_at = ? WHERE id = ?").run(new Date(Date.now() - 61 * 60_000).toISOString(), contest);
  await request("GET", "/api/contests");
  assert.deepEqual((await hall()).places.map((row) => [row.place, row.name, row.score]), [[1, "ada", 30], [2, "bola", 20], [3, "chidi", 20]]);
  const board = (await request("GET", `/api/contests/${contest}/leaderboard`)).data.leaders;
  assert.deepEqual(board.map((row) => row.name), ["ada", "bola", "chidi", "dayo"]);
});

test("a Practice round moved to the phone continues from its score and syncs once", async () => {
  const start = (await post("/api/practice/start", {}, "dayo")).data;
  await post("/api/game/answer", { session_id: start.session_id, option_index: rightIndex(start.session_id) }, "dayo");
  const offline = getDb().prepare("SELECT id FROM question_bank WHERE question_pool = 'offline' AND active = 1 LIMIT 2").all();
  const at = Date.now();
  const run = {
    id: crypto.randomUUID(), offset: 0, finished: true, base: { session_id: start.session_id, score: 10 },
    answers: [{ question_id: offline[0].id, chosen: "b", elapsed_ms: 2000, level: 1 }, { question_id: offline[1].id, chosen: "a", elapsed_ms: 2000, level: 1 }],
    started_at: new Date(at - 10_000).toISOString(), completed_at: new Date(at).toISOString(),
  };
  const synced = await post("/api/game/offline-sync", { user_id: "dayo", runs: [run] }, "dayo");
  assert.equal(synced.data.results[0].status, "accepted", JSON.stringify(synced.data));
  assert.equal(getDb().prepare("SELECT score FROM offline_game_runs WHERE client_id = ?").get(run.id).score, 20);
  assert.equal(session(start.session_id).status, "finished");
  const copy = await post("/api/game/offline-sync", { user_id: "dayo", runs: [{ ...run, id: crypto.randomUUID() }] }, "dayo");
  assert.equal(copy.data.results[0].status, "rejected");
  const stolen = await post("/api/game/offline-sync", { user_id: "ada", runs: [{ ...run, id: crypto.randomUUID() }] }, "ada");
  assert.equal(stolen.data.results[0].status, "rejected");
});

test("a finished lesson opens the next one at once with any score, on the same day", async () => {
  for (const day of [1, 2]) for (let i = 0; i < 4; i += 1) addQuestion(`lesson-${day}-${i}`, "ccc_constitution", { day });
  const take = async (day, right) => {
    const started = (await post("/api/constitution/quiz/start", { day }, "learner")).data;
    let { token } = started.question;
    for (let i = 0; ; i += 1) {
      const option = i < right ? rightIndex(started.session_id, "lesson_quiz_sessions") : wrongIndex(started.session_id, "lesson_quiz_sessions");
      const { data } = await post("/api/constitution/quiz/answer", { session_id: started.session_id, token, option }, "learner");
      if (data.finished) return data;
      ({ token } = data.question);
    }
  };
  assert.equal((await request("GET", "/api/constitution/2", { token: "learner" })).status, 403);
  const none = await take(1, 0);
  assert.equal(none.message, `You got 0 of ${none.total}`);
  assert.equal(none.advice, "Revisit this lesson to learn more");
  assert.equal(none.next_day, 2);
  assert.equal((await request("GET", "/api/constitution/2", { token: "learner" })).status, 200);
  const half = await take(2, Math.ceil(none.total / 2));
  assert.doesNotMatch(half.advice, /Revisit/);
  assert.equal(half.next_day, 3);
  assert.equal(half.streak, 1, "two lessons in one day count once for the lesson streak");
  assert.equal((await request("GET", "/api/constitution/3", { token: "learner" })).status, 200);
});

test("only admins set the Android app link, and only a safe https link is saved", async () => {
  const save = (link, token = "master") => post("/api/admin/church-information", { android_app_url: link }, token);
  assert.equal((await save("https://example.com/app.apk", "member")).status, 403);
  for (const bad of ["http://example.com/app.apk", "javascript:alert(1)", "https://user:pass@example.com/", "app.apk"]) {
    assert.equal((await save(bad)).status, 400, bad);
  }
  assert.equal((await save("https://example.com/app.apk")).status, 200);
  assert.equal((await request("GET", "/api/config", { token: null })).data.android_app_url, "https://example.com/app.apk");
  assert.equal((await save("")).status, 200);
  assert.equal((await request("GET", "/api/config", { token: null })).data.android_app_url, "");
});

test("a slow or lost connection never changes the screen or shows an offline message", async () => {
  for (const installed of [false, true]) {
    page.installed = installed;
    show(h(client.App), { app: true });
    await until(() => button("Game") && !document.querySelector(".skeleton"), "home");
    await wait(300);
    const clean = () => text().replace(/\s+/g, " ");
    const before = clean();
    assert.doesNotMatch(before, OFFLINE);

    page.network = "lost";
    assert.equal(await client.pingServer(), false);
    await client.api("/api/news", { retry: false }).catch(() => {});
    await wait(50);
    assert.equal(clean(), before);
    page.onLine = false;
    window.dispatchEvent(new Event("offline"));
    await wait(200);
    assert.equal(clean(), before);
    assert.equal(document.querySelector("[data-connecting]"), null);

    page.onLine = true;
    page.network = "ok";
    window.dispatchEvent(new Event("online"));
    await wait(200);
    assert.doesNotMatch(clean(), OFFLINE);
    mounted.unmount();
    mounted = null;
    document.body.innerHTML = "";
  }
});

test("no member screen has offline wording", () => {
  const skip = /AdminOfflineGame|AdminDailyCommits|storage\.js$/;
  const files = fs.readdirSync(path.join(root, "src"), { recursive: true }).filter((file) => /\.jsx?$/.test(file) && !skip.test(file));
  for (const file of [...files.map((name) => path.join("src", name)), "public/sw.js", "index.html"]) {
    const source = fs.readFileSync(path.join(root, file), "utf8");
    assert.doesNotMatch(source, /You are offline|Install the app to use|need(s)? (an )?internet|Connect to the internet|OfflinePage|InstallOffline/, file);
  }
});

test("Admin is hidden only when navigator.onLine is false", async () => {
  show(h(client.MorePage), { uid: "master" });
  const admin = () => button("Admin Panel");
  await until(admin, "Admin Panel");
  page.network = "lost";
  assert.equal(await client.pingServer(), false);
  await client.api("/api/me", { retry: false }).catch(() => {});
  await wait(100);
  assert.ok(admin(), "a failed ping keeps the Admin menu");
  page.onLine = false;
  window.dispatchEvent(new Event("offline"));
  await until(() => !admin(), "Admin hidden");
  page.onLine = true;
  window.dispatchEvent(new Event("online"));
  await until(admin, "Admin restored while the server is still slow");

  // Opened again with a server that does not reply: the saved role is used.
  mounted.unmount();
  document.body.innerHTML = "";
  show(h(client.MorePage), { uid: "master" });
  await until(admin, "Admin with a slow server");
});

test("an answer turns yellow at once, then green, or red with the correct answer in green", async () => {
  show(h(client.GamePage));
  await press("Start practice");
  await until(() => answers().length === 4, "question");
  let release;
  page.hook = (url, init) => (url === "/api/game/answer" ? new Promise((resolve) => { release = () => resolve(realFetch(base + url, init)); }) : null);

  let right = rightIndex(openSession().id);
  answers()[right].click();
  await wait(20);
  assert.equal(answers()[right].dataset.state, "chosen", "yellow before the server replies");
  assert.match(answers()[right].textContent, /You chose this/);
  assert.ok(answers().every((item) => item.getAttribute("aria-disabled") === "true"));
  assert.match(live(), /^You chose /);
  answers()[(right + 1) % 4].click();
  await wait(20);
  assert.equal(page.requests.filter((item) => item.url === "/api/game/answer").length, 1, "locked buttons do nothing");
  const first = document.querySelector("h2").textContent;
  release();
  await until(() => answers()[right]?.dataset.state === "correct", "green");
  assert.match(live(), /^Correct/);
  await until(() => document.querySelector("h2").textContent !== first && answers().length === 4, "next question");
  assert.equal(document.activeElement, document.querySelector("h2"));
  assert.ok(answers().every((item) => !item.dataset.state && !item.getAttribute("aria-disabled")));

  page.hook = null;
  right = rightIndex(openSession().id);
  const wrong = (right + 1) % 4;
  answers()[wrong].click();
  await wait(20);
  assert.equal(answers()[wrong].dataset.state, "chosen");
  await until(() => answers()[wrong].dataset.state === "wrong", "red");
  assert.equal(answers()[right].dataset.state, "correct");
  assert.match(live(), /^Not correct\. Correct answer: .+ Your answer: /);
  await wait(800);
  assert.equal(answers()[right].dataset.state, "correct", "the correct answer stays");
  assert.ok(button("Try again") && button("Back"));
});

test("in a contest a Premium member tries again once and then everyone sees a celebration screen", async () => {
  await newContest("Life contest");
  show(h(client.GamePage), { uid: "premium" });
  await press("Contests");
  await until(() => text().includes("Life contest"), "contest");
  const card = [...document.querySelectorAll("article")].find((item) => item.textContent.includes("Life contest"));
  [...card.querySelectorAll("button")].find((item) => item.textContent === "Play").click();
  await until(() => answers().length === 4, "question");
  const { id } = openSession();

  // The reply to the first answer is lost. It is sent again quietly and counts once.
  let lost = 0;
  page.hook = (url, init) => {
    if (url !== "/api/game/answer" || lost) return null;
    lost += 1;
    return realFetch(base + url, init).then(() => { throw new TypeError("Failed to fetch"); });
  };
  answers()[wrongIndex(id)].click();
  await until(() => lost && session(id).lives_left === 1, "judged");
  assert.doesNotMatch(text(), OFFLINE);
  assert.equal(document.querySelector("[data-connecting]"), null, "no note during a contest");
  const again = await until(() => button("Try again"), "Try again");
  assert.equal(session(id).lives_left, 1);
  assert.equal(session(id).awaiting_next, 1, "the next timer has not started");
  await until(() => again.getAttribute("aria-disabled") !== "true", "Try again ready");
  again.click();
  await until(() => answers().length === 4 && answers().every((item) => !item.dataset.state), "second question");

  answers()[rightIndex(id)].click();
  await until(() => text().includes("Score 10") && answers().every((item) => !item.dataset.state), "third question");
  answers()[wrongIndex(id)].click();
  await until(() => answers().some((item) => item.dataset.state === "wrong"), "red");
  assert.equal(button("Try again"), undefined, "no lives are left");
  await until(() => text().includes("Well done! You finished the contest"), "celebration");
  assert.match(text(), /Score 10/);
  assert.equal(button("Try again"), undefined);
  assert.ok(button("See contest leaderboard"));
});

test("installed Practice moves on silently to saved questions when the connection fails", async () => {
  page.installed = true;
  show(h(client.GamePage), { uid: "bola" });
  await until(() => [...store.keys()].some((key) => key.startsWith("game-pack:")) || page.requests.some((item) => item.url === "/api/game/offline-pack"), "pack request");
  await until(() => store.size > 0, "saved pack");
  await press("Start practice");
  await until(() => answers().length === 4, "question");
  const { id } = openSession();
  answers()[rightIndex(id)].click();
  await until(() => text().includes("Score 10") && answers().every((item) => !item.dataset.state), "second question");

  page.network = "lost";
  const unsent = document.querySelector("h2").textContent;
  answers()[wrongIndex(id)].click();
  await wait(20);
  assert.match(answers().map((item) => item.dataset.state).join(), /chosen/);
  await until(() => document.querySelector("h2").textContent !== unsent, "saved question", 12_000);
  assert.match(text(), /Score 10/);
  assert.doesNotMatch(text(), OFFLINE);
  assert.doesNotMatch(text(), /Not correct|Time is up|Correct answer/);
  const { active } = await client.game.readGameProgress("bola");
  assert.deepEqual(active.base, { session_id: id, score: 10 });
  assert.equal(active.score, 10);

  const current = active.current.options.findIndex((option) => option.key === active.current.correct);
  await wait(300);
  answers()[current].click();
  await until(() => text().includes("Score 20"), "saved questions keep the score");

  page.network = "ok";
  await client.game.syncOfflineGames("bola");
  assert.equal(getDb().prepare("SELECT score FROM offline_game_runs WHERE base_session_id = ?").get(id).score, 20);
});

test("a browser tab keeps trying a Practice answer with a small note and then skips it without a judgement", async () => {
  show(h(client.GamePage), { uid: "chidi" });
  await press("Start practice");
  await until(() => answers().length === 4, "question");
  const { id } = openSession();
  const first = document.querySelector("h2").textContent;
  page.network = "lost";
  answers()[wrongIndex(id)].click();
  await until(() => document.querySelector("[data-connecting]")?.textContent === "Connecting...", "note at the button");
  assert.equal(document.querySelector("h2").textContent, first);
  assert.doesNotMatch(text(), OFFLINE);
  overdue(id, 60);
  page.network = "ok";
  window.dispatchEvent(new Event("online"));
  await until(() => document.querySelector("h2").textContent !== first, "next question");
  assert.equal(document.querySelector("[data-connecting]"), null);
  assert.doesNotMatch(text(), /Not correct|Time is up/);
  assert.equal(session(id).status, "playing");
});

test("the lesson screen shows the score, the advice, and the next lesson", async () => {
  show(h(client.ConstitutionPage), { uid: "quizzer" });
  await press("I have read this lesson. Start the quiz");
  await until(() => answers().length === 4, "quiz");
  assert.doesNotMatch(text(), /70|percent|tomorrow|You need/i);
  const quiz = getDb().prepare("SELECT id FROM lesson_quiz_sessions WHERE user_id = 'quizzer' ORDER BY rowid DESC LIMIT 1").get();
  const { length: total } = JSON.parse(getDb().prepare("SELECT question_ids FROM lesson_quiz_sessions WHERE id = ?").get(quiz.id).question_ids);
  for (let i = 0; i < total; i += 1) {
    const wrong = wrongIndex(quiz.id, "lesson_quiz_sessions");
    answers()[wrong].click();
    await wait(20);
    assert.equal(answers()[wrong].dataset.state, "chosen");
    await until(() => answers()[wrong].dataset.state === "wrong", "red");
    assert.equal(answers().filter((item) => item.dataset.state === "correct").length, 1);
    await press(i === total - 1 ? "See my score" : "Next question");
    await until(() => !answers().some((item) => item.dataset.state), "next");
  }
  await until(() => text().includes(`You got 0 of ${total}`), "score");
  assert.match(text(), /Revisit this lesson to learn more/);
  await press("Next lesson");
  await until(() => [...document.querySelectorAll("h2")].some((item) => item.textContent.startsWith("Day 2:")), "lesson 2");
});

test("the Android card appears only for Android browsers without the app and returns after seven days", async () => {
  const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36";
  const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1";
  const DESKTOP = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36";
  const visible = async (agent, installed = false) => {
    mounted?.unmount();
    document.body.innerHTML = "";
    Object.assign(page, { agent, installed });
    show(h(client.AndroidInstallCard), { uid: null });
    await wait(80);
    return text().includes("Install our app for Android");
  };
  assert.equal(await visible(ANDROID), false, "no link and no install prompt");

  await post("/api/admin/church-information", { android_app_url: "https://example.com/app.apk" }, "master");
  assert.equal(await visible(IPHONE), false);
  assert.equal(await visible(DESKTOP), false);
  assert.equal(await visible(ANDROID, true), false, "installed app");
  localStorage.clear();
  assert.equal(await visible(ANDROID), true);
  assert.equal(button("Install").getAttribute("href"), "https://example.com/app.apk");

  await press("Not now");
  await until(() => !text().includes("Install our app"), "dismissed");
  assert.equal(await visible(ANDROID), false);
  const day = 24 * 60 * 60 * 1000;
  localStorage.setItem("ccc-android-card-dismissed", String(Date.now() - 6 * day));
  assert.equal(await visible(ANDROID), false);
  localStorage.setItem("ccc-android-card-dismissed", String(Date.now() - 7 * day - 1000));
  assert.equal(await visible(ANDROID), true);

  await post("/api/admin/church-information", { android_app_url: "" }, "master");
  let prompted = 0;
  const event = new Event("beforeinstallprompt", { cancelable: true });
  Object.assign(event, { prompt: async () => { prompted += 1; }, userChoice: Promise.resolve({ outcome: "accepted" }) });
  window.dispatchEvent(event);
  assert.equal(await visible(ANDROID), true, "uses the browser prompt");
  await press("Install");
  await wait(20);
  assert.equal(prompted, 1);
  window.dispatchEvent(new Event("appinstalled"));
  assert.equal(await visible(ANDROID), false);
});
