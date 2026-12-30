import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { gunzipSync } from "node:zlib";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-final-game-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";
process.env.WORLDWIDE_SKIP_FETCH = "1";
process.env.CONTEST_EMAIL_ENABLED = "false";

// Create a database from before the offline game migration to verify backfilling.
{
  const legacy = new DatabaseSync(process.env.SQLITE_PATH);
  legacy.exec("CREATE TABLE schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
  const files = fs.readdirSync(path.join(root, "migrations")).filter((name) => name.endsWith(".sql")).sort();
  for (const file of files) {
    if (file >= "017") break;
    legacy.exec(fs.readFileSync(path.join(root, "migrations", file), "utf8"));
    legacy.prepare("INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)").run(file.slice(0, -4), new Date().toISOString());
  }
  const now = new Date().toISOString();
  for (let i = 0; i < 40; i += 1) {
    legacy.prepare(
      `INSERT INTO question_bank (id, question, option_a, option_b, option_c, option_d, correct, difficulty, topic, status, active, created_at, updated_at)
       VALUES (?, ?, 'A', 'B', 'C', 'D', 'a', 1, 'bible', 'approved', 1, ?, ?)`
    ).run(`legacy-${i}`, `Legacy question ${i}`, now, now);
  }
  legacy.close();
}

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb } = await import("../db.js");
const { chooseQuestion } = await import("../game.js");
const { questionPool } = await import("../question-pool.js");
const { seedWorldwide } = await import("../worldwide.js");
const rules = await import("../src/offline/gameRules.js");

const users = {
  member: { uid: "member-1", email: "member@example.com", name: "Member One", picture: "" },
  other: { uid: "other-1", email: "other@example.com", name: "Other One", picture: "" },
  master: { uid: "master-1", email: "master@example.com", name: "Master", picture: "" },
};
setTestVerifier(async (token) => {
  if (!users[token]) throw Object.assign(new Error("Invalid token"), { status: 401 });
  return users[token];
});

let server;
let base;
let client;
const store = new Map();
const local = new Map();
const nativeFetch = globalThis.fetch;

async function raw(method, urlPath, { token, body } = {}) {
  return nativeFetch(`${base}${urlPath}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

async function request(method, urlPath, options = {}) {
  const response = await raw(method, urlPath, options);
  return { status: response.status, data: await response.json() };
}

async function download(token) {
  const response = await raw("GET", "/api/game/offline-pack", { token });
  const bytes = Buffer.from(await response.arrayBuffer());
  return { response, bytes, pack: JSON.parse(gunzipSync(bytes).toString("utf8")) };
}

function offlineQuestions() {
  return getDb().prepare("SELECT * FROM question_bank WHERE question_pool = 'offline' AND active = 1 ORDER BY id").all();
}

function makeRun(correctCount = 1, { lose = true } = {}) {
  const questions = offlineQuestions();
  const answers = [];
  let level = 1;
  let index = 0;
  for (let i = 0; i < correctCount; i += 1) {
    const q = questions[i % questions.length];
    answers.push({ question_id: q.id, chosen: q.correct, elapsed_ms: 2000, level });
    index += 1;
    if (index === 10) {
      level += 1;
      index = 0;
    }
  }
  if (lose) {
    const q = questions[correctCount % questions.length];
    answers.push({ question_id: q.id, chosen: ["a", "b", "c", "d"].find((key) => key !== q.correct), elapsed_ms: 3000, level });
  }
  const started = Date.now() - 60 * 60_000;
  return {
    id: crypto.randomUUID(),
    offset: 0,
    mode: "practice",
    answers,
    finished: lose,
    started_at: new Date(started).toISOString(),
    completed_at: new Date(started + answers.length * 3000 + 1000).toISOString(),
  };
}

const sync = (runs, token = "member") => request("POST", "/api/game/offline-sync", { token, body: { runs } });

before(async () => {
  server = http.createServer((req, res) => handleApi(req, res));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const token of Object.keys(users)) await request("GET", "/api/me", { token });
  await seedWorldwide();

  globalThis.__gameTest = {
    store,
    auth: { currentUser: null },
    listeners: new Set(),
  };
  globalThis.window = new EventTarget();
  // Offline features work only in the installed app.
  window.matchMedia = (query) => ({ matches: query === "(display-mode: standalone)" });
  window.setInterval = setInterval;
  window.clearInterval = clearInterval;
  globalThis.localStorage = {
    getItem: (key) => (local.has(key) ? local.get(key) : null),
    setItem: (key, value) => local.set(key, String(value)),
    removeItem: (key) => local.delete(key),
  };
  globalThis.fetch = (url, options) => nativeFetch(typeof url === "string" && url.startsWith("/") ? `${base}${url}` : url, options);

  const outfile = path.join(dir, "client.cjs");
  await build({
    stdin: {
      contents: `
        export * from "./src/offline/game.js";
        import React from "react";
        import { renderToStaticMarkup } from "react-dom/server";
        import GameStudy from "./src/components/GameStudy.jsx";
        export function renderStudy() { return renderToStaticMarkup(React.createElement(GameStudy, { uid: null, online: false })); }
      `,
      resolveDir: root,
      loader: "js",
    },
    outfile,
    bundle: true,
    platform: "node",
    format: "cjs",
    jsx: "automatic",
    logLevel: "silent",
    plugins: [{
      name: "mocks",
      setup(b) {
        b.onResolve({ filter: /(^|\/)firebase\/config$/ }, () => ({ path: "config", namespace: "mock" }));
        b.onResolve({ filter: /^firebase\/auth$/ }, () => ({ path: "auth", namespace: "mock" }));
        b.onResolve({ filter: /(^|\/)storage$/ }, () => ({ path: "storage", namespace: "mock" }));
        b.onResolve({ filter: /(^|\/)apiClient$/ }, () => ({ path: "api", namespace: "mock" }));
        b.onLoad({ filter: /.*/, namespace: "mock" }, (args) => {
          if (args.path === "config") return { contents: "export const auth = globalThis.__gameTest.auth;" };
          if (args.path === "auth") return {
            contents: `export function onAuthStateChanged(auth, fn) {
              globalThis.__gameTest.listeners.add(fn);
              fn(auth.currentUser);
              return () => globalThis.__gameTest.listeners.delete(fn);
            }`,
          };
          if (args.path === "api") return { contents: "export const api = async () => ({});" };
          return {
            contents: `
              const d = globalThis.__gameTest.store;
              export async function readData(k, fallback = null) { return d.has(k) ? structuredClone(d.get(k)) : fallback; }
              export async function writeData(k, v) { d.set(k, structuredClone(v)); return v; }
              export async function updateData(k, fallback, fn) { const v = fn(d.has(k) ? structuredClone(d.get(k)) : fallback); d.set(k, structuredClone(v)); return v; }
              export async function updateMany(defaults, fn) {
                const values = Object.fromEntries(Object.entries(defaults).map(([k, v]) => [k, d.has(k) ? structuredClone(d.get(k)) : v]));
                const result = fn(values);
                for (const [k, v] of Object.entries(result)) d.set(k, structuredClone(v));
                return result;
              }
              export async function removeData(fn) { for (const k of [...d.keys()]) if (fn(k)) d.delete(k); }
            `,
          };
        });
      },
    }],
  });
  client = createRequire(import.meta.url)(outfile);
});

after(async () => {
  globalThis.fetch = nativeFetch;
  if (server) await new Promise((resolve) => server.close(resolve));
  fs.rmSync(dir, { recursive: true, force: true });
});

test("offline split backfills existing questions with a stable hash and persists new assignments", async () => {
  const db = getDb();
  const initial = await request("GET", "/api/admin/game-offline", { token: "master" });
  assert.equal(initial.status, 200);
  assert.equal(initial.data.offline_share, 25);
  for (const row of db.prepare("SELECT id, question_pool FROM question_bank").all()) {
    assert.equal(row.question_pool, questionPool(row.id, 25));
  }

  const sample = Array.from({ length: 2000 }, (_, i) => `sample-${i}`);
  const offline = sample.filter((id) => questionPool(id) === "offline").length;
  assert.ok(offline > 400 && offline < 600, `offline count ${offline}`);
  assert.equal(questionPool("legacy-1"), questionPool("legacy-1"));

  const forbidden = await request("POST", "/api/admin/game-offline", { token: "member", body: { offline_share: 100 } });
  assert.equal(forbidden.status, 403);
  const invalid = await request("POST", "/api/admin/game-offline", { token: "master", body: { offline_share: 101 } });
  assert.equal(invalid.status, 400);

  const beforeRows = db.prepare("SELECT id, question_pool FROM question_bank ORDER BY id").all();
  const changed = await request("POST", "/api/admin/game-offline", { token: "master", body: { offline_share: 100 } });
  assert.equal(changed.status, 200);
  assert.deepEqual(db.prepare("SELECT id, question_pool FROM question_bank ORDER BY id").all(), beforeRows);

  const text = "topic: ccc_constitution\ndifficulty: 1\nquestion: Imported constitution study question\na: One\nb: Two\nc: Three\nd: Four\ncorrect: b\nclause: 1\nlesson: 1";
  const imported = await request("POST", "/api/admin/questions/import", { token: "master", body: { text } });
  assert.equal(imported.status, 200);
  const importedRow = db.prepare("SELECT * FROM question_bank WHERE question = ?").get("Imported constitution study question");
  assert.equal(importedRow.question_pool, "offline");

  await request("POST", "/api/admin/game-offline", { token: "master", body: { offline_share: 0 } });
  await request("POST", "/api/admin/questions/import", { token: "master", body: { text } });
  assert.equal(db.prepare("SELECT question_pool FROM question_bank WHERE id = ?").get(importedRow.id).question_pool, "offline");
  const created = await request("POST", "/api/admin/questions", {
    token: "master",
    body: { topic: "bible", difficulty: 1, question: "Server only manual question", option_a: "A", option_b: "B", option_c: "C", option_d: "D", correct: "a" },
  });
  assert.equal(created.status, 201);
  assert.equal(db.prepare("SELECT question_pool FROM question_bank WHERE id = ?").get(created.data.id).question_pool, "server");

  await request("POST", "/api/admin/game-offline", { token: "master", body: { offline_share: 25 } });
  const now = new Date().toISOString();
  const insert = db.prepare(
    `INSERT INTO question_bank (id, question, option_a, option_b, option_c, option_d, correct, difficulty, topic, status, active, created_at, updated_at)
     VALUES (?, ?, 'A', 'B', 'C', 'D', 'a', 1, 'bible', 'approved', 1, ?, ?)`
  );
  for (let i = 0; i < 400; i += 1) insert.run(`new-${i}`, `New question ${i}`, now, now);
  const added = db.prepare("SELECT id, question_pool FROM question_bank WHERE id LIKE 'new-%'").all();
  const count = added.filter((row) => row.question_pool === "offline").length;
  assert.ok(count >= 70 && count <= 130, `new offline count ${count}`);
  for (const row of added) assert.equal(row.question_pool, questionPool(row.id, 25));
});

test("compressed offline pack excludes server-only, hidden, and inactive questions", async () => {
  const db = getDb();
  const offline = offlineQuestions();
  const hidden = offline[0].id;
  const inactive = offline[1].id;
  db.prepare("UPDATE question_bank SET hidden_at = ? WHERE id = ?").run(new Date().toISOString(), hidden);
  db.prepare("UPDATE question_bank SET active = 0 WHERE id = ?").run(inactive);
  try {
    for (const token of [undefined, "member"]) {
      const { response, bytes, pack } = await download(token);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.equal(bytes[0], 0x1f);
      assert.equal(bytes[1], 0x8b);
      assert.equal(Number(response.headers.get("x-pack-compressed-bytes")), bytes.length);
      const expected = offlineQuestions().filter((q) => !q.hidden_at).map((q) => q.id).sort();
      assert.deepEqual(pack.questions.map((q) => q.id).sort(), expected);
      const serialized = JSON.stringify(pack);
      for (const row of db.prepare("SELECT id FROM question_bank WHERE question_pool = 'server'").all()) {
        assert.equal(serialized.includes(`"${row.id}"`), false);
      }
      for (const q of pack.questions) assert.ok(["a", "b", "c", "d"].includes(q.correct));
      assert.equal(pack.settings.practice_seconds, 20);
      assert.equal(pack.settings.questions_per_level, 10);
      assert.equal(pack.settings.points_per_correct, 10);
      assert.deepEqual(pack.settings.topic_mix, { bible: 70, constitution: 13, hymns: 12, order_of_service: 5 });
      assert.ok(pack.settings.lives);
    }
  } finally {
    db.prepare("UPDATE question_bank SET hidden_at = NULL, active = 1 WHERE id IN (?, ?)").run(hidden, inactive);
  }
});

test("contests draw at least 90 percent of questions from the server-only pool", async () => {
  const db = getDb();
  const created = await request("POST", "/api/admin/contests", {
    token: "master",
    body: { title: "Offline split contest", starts_at: new Date(Date.now() - 60_000).toISOString(), topic_mix: { bible: 100 } },
  });
  assert.equal(created.status, 201);
  const started = await request("POST", "/api/contests/play", { token: "other", body: { contest_id: created.data.id } });
  assert.equal(started.status, 200);
  const session = db.prepare("SELECT * FROM game_sessions WHERE id = ?").get(started.data.session_id);
  assert.equal(db.prepare("SELECT question_pool FROM question_bank WHERE id = ?").get(session.current_question_id).question_pool, "server");

  const used = [session.current_question_id];
  for (let i = 1; i < 40; i += 1) {
    const q = chooseQuestion(Math.floor(i / 10) + 1, { bible: 70, constitution: 13, hymns: 12, order_of_service: 5 }, used, session);
    assert.ok(q);
    used.push(q.id);
    const serverCount = used.filter((id) => db.prepare("SELECT question_pool FROM question_bank WHERE id = ?").get(id).question_pool === "server").length;
    assert.ok(serverCount / used.length >= 0.9, `server-only ${serverCount} of ${used.length}`);
  }
  assert.equal(new Set(used).size, used.length);
});

test("offline Practice follows online rules and the server recomputes scores", async () => {
  const { pack } = await download("member");
  let now = Date.now() - 120_000;
  let run = rules.createOfflineRun(pack, {}, { id: crypto.randomUUID(), now });
  assert.equal(run.level, 1);
  assert.equal(run.lives_left, 1);
  assert.equal(run.current.deadline_at - run.current.served_at, 20000);

  const recentId = pack.questions.find((q) => q.topic === "bible").id;
  const biblePack = { ...pack, settings: { ...pack.settings, topic_mix: { bible: 100, constitution: 0, hymns: 0, order_of_service: 0 } } };
  for (let i = 0; i < 10; i += 1) {
    const next = rules.chooseOfflineQuestion(biblePack, { level: 1, used: [], level_used: [] }, { recent: [[recentId]] });
    assert.notEqual(next.id, recentId);
  }

  for (let i = 0; i < 10; i += 1) {
    now += 2000;
    const index = run.current.options.findIndex((option) => option.key === run.current.correct);
    const result = rules.answerOfflineRun(pack, run, index, {}, { now });
    assert.equal(result.correct, true);
    run = result.run;
  }
  assert.equal(run.level, 2);
  assert.equal(run.score, 100);
  assert.equal(new Set(run.used).size, run.used.length);

  now += 3000;
  const wrong = run.current.options.find((option) => option.key !== run.current.correct);
  const lost = rules.answerOfflineRun(pack, run, wrong.index, {}, { now });
  assert.equal(lost.run.status, "finished");
  assert.equal(lost.run.review.chosen_index, wrong.index);
  assert.notEqual(lost.run.review.correct_index, wrong.index);
  assert.throws(() => rules.answerOfflineRun(pack, lost.run, 0, {}, { now }));

  const timeoutRun = rules.createOfflineRun(pack, {}, { id: crypto.randomUUID(), now });
  const timeout = rules.answerOfflineRun(pack, timeoutRun, -1, {}, { now: now + 25000 });
  assert.equal(timeout.run.answers[0].elapsed_ms, 20000);
  assert.equal(timeout.run.review.timed_out, true);

  const payload = {
    id: lost.run.id,
    offset: 0,
    answers: lost.run.answers,
    finished: true,
    score: 99999,
    started_at: new Date(lost.run.started_at).toISOString(),
    completed_at: new Date(now).toISOString(),
  };
  const synced = await sync([payload]);
  assert.equal(synced.status, 200);
  assert.equal(synced.data.results[0].status, "accepted");
  assert.equal(synced.data.results[0].score, 100);
  assert.equal(synced.data.results[0].level, 2);
  assert.equal(synced.data.results[0].source, "offline");

  const duplicate = await sync([payload]);
  assert.equal(duplicate.data.results[0].status, "duplicate");
  assert.equal(getDb().prepare("SELECT COUNT(*) AS count FROM practice_runs WHERE user_id = 'member-1' AND source = 'offline'").get().count, 1);

  const cases = [
    (r) => { r.answers[0].question_id = "unknown-question"; },
    (r) => { r.answers[0].elapsed_ms = 999; },
    (r) => { r.answers[0].elapsed_ms = 20001; },
    (r) => { r.answers[0].level = 2; },
    (r) => { r.answers[0].chosen = "z"; },
    (r) => { r.answers[0].question_id = getDb().prepare("SELECT id FROM question_bank WHERE question_pool = 'server' LIMIT 1").get().id; },
    (r) => { r.mode = "contest"; },
  ];
  for (const change of cases) {
    const bad = makeRun(1);
    change(bad);
    const result = await sync([bad]);
    assert.equal(result.status, 200);
    assert.equal(result.data.results[0].status, "rejected");
    assert.equal(getDb().prepare("SELECT 1 FROM offline_game_runs WHERE client_id = ?").get(bad.id), undefined);
  }

  const tooMany = Array.from({ length: 101 }, () => makeRun(0));
  const limited = await sync(tooMany);
  assert.equal(limited.status, 400);
  assert.equal((await request("POST", "/api/game/offline-sync", { body: { runs: [makeRun(1)] } })).status, 401);

  const partial = makeRun(10, { lose: false });
  const first = await sync([partial]);
  assert.equal(first.data.results[0].status, "accepted");
  const q = offlineQuestions().find((item) => item.id !== partial.answers.at(-1).question_id);
  const continuation = {
    ...partial,
    offset: 10,
    finished: true,
    answers: [{ question_id: q.id, chosen: null, elapsed_ms: 20000, level: 2 }],
    completed_at: new Date(Date.parse(partial.completed_at) + 20000).toISOString(),
  };
  const second = await sync([continuation]);
  assert.equal(second.data.results[0].status, "accepted");
  assert.equal(second.data.results[0].score, 100);
});

test("offline runs update personal progress and never affect contests or public rankings", async () => {
  const db = getDb();
  const beforeLeaders = await request("GET", "/api/leaderboard", { token: "member" });
  const beforeHall = db.prepare("SELECT * FROM hall_of_fame").all();
  const beforeEntries = db.prepare("SELECT * FROM contest_entries").all();

  const run = makeRun(30);
  const result = await sync([run], "member");
  assert.equal(result.data.results[0].status, "accepted");

  const profile = await request("GET", "/api/profile", { token: "member" });
  assert.equal(profile.data.practice_level, 4);
  assert.equal(profile.data.practice_score, 300);
  assert.ok(profile.data.achievements.includes("Practice level 4, score 300"));
  assert.ok(profile.data.practice_streak >= 1);
  assert.ok(profile.data.personal_streak >= 1);
  assert.equal(profile.data.winner_badge, null);

  const afterLeaders = await request("GET", "/api/leaderboard", { token: "member" });
  assert.deepEqual(afterLeaders.data, beforeLeaders.data);
  assert.deepEqual(db.prepare("SELECT * FROM hall_of_fame").all(), beforeHall);
  assert.deepEqual(db.prepare("SELECT * FROM contest_entries").all(), beforeEntries);
  assert.equal(db.prepare("SELECT practice_level FROM users WHERE id = 'member-1'").get().practice_level, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM game_sessions WHERE user_id = 'member-1' AND source = 'offline' AND mode = 'contest'").get().count, 0);

  // Online play still contributes to the public leaderboard independently.
  const started = await request("POST", "/api/practice/start", { token: "member", body: {} });
  const session = db.prepare("SELECT * FROM game_sessions WHERE id = ?").get(started.data.session_id);
  const question = db.prepare("SELECT * FROM question_bank WHERE id = ?").get(session.current_question_id);
  const order = JSON.parse(session.option_order);
  const wrong = order.findIndex((key) => key !== question.correct);
  await request("POST", "/api/game/answer", { token: "member", body: { session_id: session.id, option_index: wrong } });
  const leaders = await request("GET", "/api/leaderboard", { token: "member" });
  const entry = leaders.data.leaders.find((leader) => leader.name === "Member One");
  assert.equal(entry.level, 1);
  assert.equal(entry.score, 0);
});

function setOnline(value) {
  Object.defineProperty(globalThis.navigator, "onLine", { value, configurable: true });
}

function signIn(token) {
  globalThis.__gameTest.auth.currentUser = token
    ? { uid: users[token].uid, getIdToken: async () => token }
    : null;
  for (const listener of globalThis.__gameTest.listeners) listener(globalThis.__gameTest.auth.currentUser);
}

async function waitFor(check) {
  for (let i = 0; i < 100; i += 1) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("Timed out waiting for offline game state");
}

async function loseRound(uid, pack) {
  let run = await client.startOfflineGame(uid, pack);
  const wrong = run.current.options.find((option) => option.key !== run.current.correct);
  const result = await client.submitOfflineAnswer(uid, pack, run.id, run.current.id, wrong.index, { elapsed: 2000 });
  return result.run;
}

test("client downloads packs for guests and members, saves progress, syncs, and clears data on logout", async () => {
  setOnline(true);
  signIn(null);
  const stop = client.startGameSync();
  try {
    await waitFor(() => store.has("game-pack:guest"));
    const stored = store.get("game-pack:guest");
    assert.ok(stored.compressed instanceof Uint8Array);
    assert.equal(stored.compressed[0], 0x1f);

    const guestPack = await client.readGamePack(null);
    setOnline(false);
    await loseRound(null, guestPack);
    assert.equal((await client.readGameProgress(null)).runs, 1);
    assert.equal(store.has("game-progress:guest:queue"), false);

    setOnline(true);
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => { throw new Error("Network failure"); };
    try {
      const kept = await client.refreshGamePack(null);
      assert.deepEqual(kept.questions.map((q) => q.id), guestPack.questions.map((q) => q.id));
    } finally {
      globalThis.fetch = originalFetch;
    }

    getDb().prepare("UPDATE users SET premium_until = ? WHERE id = 'other-1'").run(new Date(Date.now() + 864e5).toISOString());
    signIn("other");
    await waitFor(() => store.has(client.packKey("other-1")));
    const memberPack = await client.readGamePack("other-1");
    assert.equal(memberPack.membership.premium, true);

    setOnline(false);
    const lost = await loseRound("other-1", memberPack);
    assert.equal((await client.readGameProgress("other-1")).active.id, lost.id);
    assert.equal((await client.readGameQueue("other-1")).length, 1);

    await client.clearGameOfflineData("other-1");
    assert.equal(store.has(client.packKey("other-1")), false);
    assert.equal(store.has(client.progressKey("other-1")), false);
    assert.equal((await client.readGameQueue("other-1")).length, 1);
    assert.equal((await client.readGameProgress(null)).runs, 1);

    setOnline(true);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    window.dispatchEvent(new Event("online"));
    await waitFor(async () => (await client.readGameQueue("other-1")).length === 0);
    assert.equal(getDb().prepare("SELECT source FROM offline_game_runs WHERE user_id = 'other-1' AND client_id = ?").get(lost.id).source, "offline");

    setOnline(false);
    const partial = await client.startOfflineGame("other-1", memberPack);
    const right = partial.current.options.find((option) => option.key === partial.current.correct);
    await client.submitOfflineAnswer("other-1", memberPack, partial.id, partial.current.id, right.index, { elapsed: 2000 });
    const paused = await client.setOfflineGamePaused("other-1", partial.id, true);
    assert.ok(Number.isFinite(paused.active.current.paused_elapsed));
    const resumed = await client.setOfflineGamePaused("other-1", partial.id, false);
    assert.equal(resumed.active.current.paused_elapsed, undefined);
    assert.equal(resumed.active.current.deadline_at - resumed.active.current.served_at, 20000);

    setOnline(true);
    await client.syncOfflineGames("other-1");
    const partialSaved = getDb().prepare("SELECT score, status FROM offline_game_runs WHERE user_id = 'other-1' AND client_id = ?").get(partial.id);
    assert.equal(partialSaved.score, 10);
    assert.equal(partialSaved.status, "playing");

    const next = (await client.readGameProgress("other-1")).active;
    const wrong = next.current.options.find((option) => option.key !== next.current.correct);
    await client.submitOfflineAnswer("other-1", memberPack, next.id, next.current.id, wrong.index, { elapsed: 2000 });
    await client.syncOfflineGames("other-1");
    const finished = getDb().prepare("SELECT score, status FROM offline_game_runs WHERE user_id = 'other-1' AND client_id = ?").get(partial.id);
    assert.equal(finished.score, 10);
    assert.equal(finished.status, "finished");
  } finally {
    setOnline(true);
    stop();
  }
});

test("Study provides read-only offline-pool questions with answers, clauses, and lessons", async () => {
  const db = getDb();
  const before = db.prepare("SELECT COUNT(*) AS count FROM practice_runs").get().count;
  const study = await request("GET", "/api/game/study");
  assert.equal(study.status, 200);
  const serverIds = new Set(db.prepare("SELECT id FROM question_bank WHERE question_pool = 'server'").all().map((row) => row.id));
  assert.ok(study.data.questions.length > 0);
  for (const q of study.data.questions) assert.equal(serverIds.has(q.id), false);

  const constitution = rules.filterStudy(study.data, "ccc_constitution", "Imported constitution");
  assert.equal(constitution.length, 1);
  const refs = constitution[0].refs.map((key) => study.data.references[key]);
  assert.ok(refs.some((ref) => ref.type === "clause" && ref.title === "Clause 1" && ref.body.length > 0));
  assert.ok(refs.some((ref) => ref.type === "lesson" && ref.title.startsWith("Lesson 1")));
  assert.equal(rules.filterStudy(study.data, "ccc_hymns", "").length, 0);
  assert.equal(rules.filterStudy(study.data, "", "no matching phrase xyz").length, 0);

  const source = fs.readFileSync(path.join(root, "src/components/GameStudy.jsx"), "utf8");
  assert.match(source, /Correct answer:/);
  assert.match(source, /htmlFor="study-topic"/);
  assert.match(source, /htmlFor="study-search"/);
  assert.match(source, /aria-live="polite"/);
  assert.doesNotMatch(source, /setInterval|setTimeout|method:\s*["']POST/);

  // Render the populated component by supplying its initial content through React state.
  const outfile = path.join(dir, "study.cjs");
  globalThis.__studyContent = study.data;
  await build({
    stdin: {
      contents: `
        import React from "react";
        import { renderToStaticMarkup } from "react-dom/server";
        import GameStudy from "./src/components/GameStudy.jsx";
        export const html = renderToStaticMarkup(React.createElement(GameStudy, { uid: null, online: false }));
      `,
      resolveDir: root,
    },
    outfile,
    bundle: true,
    platform: "node",
    format: "cjs",
    jsx: "automatic",
    logLevel: "silent",
    plugins: [{
      name: "study",
      setup(b) {
        b.onLoad({ filter: /GameStudy\.jsx$/ }, (args) => {
          const contents = fs.readFileSync(args.path, "utf8")
            .replace("const [content, setContent] = useState(null);", "const [content, setContent] = useState(globalThis.__studyContent);")
            .replace("const [loading, setLoading] = useState(true);", "const [loading, setLoading] = useState(false);");
          return { contents, loader: "jsx", resolveDir: path.dirname(args.path) };
        });
        b.onResolve({ filter: /offline\/game$/ }, () => ({ path: "game", namespace: "study" }));
        b.onResolve({ filter: /apiClient$/ }, () => ({ path: "api", namespace: "study" }));
        b.onLoad({ filter: /.*/, namespace: "study" }, (args) => {
          if (args.path === "game") return { contents: "export async function readGamePack() { return null; }" };
          return { contents: "export async function api() { return {}; }" };
        });
      },
    }],
  });
  const { html } = createRequire(import.meta.url)(outfile);
  assert.match(html, /<h1[^>]*>Study<\/h1>/);
  assert.match(html, /Correct answer:/);
  assert.match(html, /<label[^>]*for="study-topic"/);
  assert.match(html, /<article/);
  assert.match(client.renderStudy(), /Study/);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM practice_runs").get().count, before);
});
