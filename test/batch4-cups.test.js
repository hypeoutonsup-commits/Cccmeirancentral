import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-batch4-cups-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";
process.env.WORLDWIDE_SKIP_FETCH = "1";

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb } = await import("../db.js");
const { gameType, gameTypes } = await import("../game-registry.js");
const { tickContests } = await import("../game.js");

const people = {
  master: { uid: "master", email: "master@example.com", name: "Master", picture: "" },
  organiser: { uid: "organiser", email: "organiser@example.com", name: "Ada Organiser", picture: "" },
  other: { uid: "other", email: "other@example.com", name: "Bola", picture: "" },
  member: { uid: "member", email: "member@example.com", name: "Chioma", picture: "" },
};

setTestVerifier(async (token) => {
  const person = people[token];
  if (!person) throw Object.assign(new Error("Invalid token"), { status: 401 });
  return person;
});

const server = http.createServer((req, res) => handleApi(req, res));
let base;

async function request(method, url, { token, body, raw, headers } = {}) {
  const response = await fetch(base + url, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
      ...(headers || {}),
    },
    body: raw || (body ? JSON.stringify(body) : undefined),
  });
  const type = response.headers.get("content-type") || "";
  const data = type.includes("json") ? await response.json().catch(() => ({})) : await response.text();
  return { status: response.status, data };
}

function multipart(filename, content) {
  const boundary = "cupboundary";
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
    Buffer.isBuffer(content) ? content : Buffer.from(content),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { raw: body, headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}

function cupBody(extra = {}) {
  return {
    title: "Parish quiz cup",
    description: "A short cup",
    prize_text: "A Bible",
    game_type: "trivia",
    starts_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    ends_at: new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString(),
    question_count: 2,
    seconds_per_question: 15,
    attempts_allowed: 1,
    join_rule: "all",
    ...extra,
  };
}

function triviaCsv(rows) {
  const header = "topic,difficulty,clause,lesson,question,a,b,c,d,correct";
  return [header, ...rows].join("\n");
}

before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const token of Object.keys(people)) {
    await request("GET", "/api/me", { token });
    getDb().prepare("UPDATE users SET terms_accepted_at = ?, onboarding_completed_at = ? WHERE id = ?")
      .run(new Date().toISOString(), new Date().toISOString(), token);
  }
  await request("POST", "/api/admin/cup-organisers", { token: "master", body: { user_id: "organiser", enabled: true } });
  await request("POST", "/api/admin/cup-organisers", { token: "master", body: { user_id: "other", enabled: true } });
});

after(async () => {
  await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
});

test("server refuses cup routes without the permission and validates create", async () => {
  const refused = await request("POST", "/api/organiser/cups", { token: "member", body: cupBody() });
  assert.equal(refused.status, 403);
  const past = await request("POST", "/api/organiser/cups", { token: "organiser", body: cupBody({ starts_at: new Date(Date.now() - 60000).toISOString() }) });
  assert.equal(past.status, 400);
  const order = await request("POST", "/api/organiser/cups", { token: "organiser", body: cupBody({ ends_at: new Date(Date.now() + 1000).toISOString() }) });
  assert.match(order.data.error, /end must be after the start/);
  const created = await request("POST", "/api/organiser/cups", { token: "organiser", body: cupBody() });
  assert.equal(created.status, 201);
  assert.equal(created.data.cup.status, "draft");
  const hidden = await request("GET", "/api/contests", { token: "member" });
  assert.equal(hidden.data.contests.some((row) => row.id === created.data.cup.id), false);
  const publish = await request("POST", `/api/organiser/cups/${created.data.cup.id}/publish`, { token: "organiser", body: {} });
  assert.match(publish.data.error, /at least 2 questions/);
  const games = await request("GET", "/api/organiser/options", { token: "organiser" });
  assert.deepEqual(games.data.games.map((game) => game.name), gameTypes().map((game) => game.name));
});

test("templates match each import and upload errors stay in plain words", async () => {
  for (const type of gameTypes()) {
    const csv = await request("GET", `/api/organiser/templates/${type.key}?format=csv`, { token: "organiser" });
    assert.equal(csv.status, 200);
    const text = Buffer.from(csv.data.data, "base64").toString("utf8").replace(/^\uFEFF/, "");
    assert.equal(text.split(/\r?\n/)[0], type.import_columns.join(","));
    assert.match(text, /How to fill this in/);
    const xlsx = await request("GET", `/api/organiser/templates/${type.key}?format=xlsx`, { token: "organiser" });
    assert.equal(xlsx.data.filename.endsWith(".xlsx"), true);
    assert.deepEqual(xlsx.data.columns, type.import_columns);
  }
  const created = await request("POST", "/api/organiser/cups", { token: "organiser", body: cupBody({ title: "Upload cup" }) });
  const id = created.data.cup.id;
  const bad = triviaCsv([
    "bible,1,,,Who built the ark?,Noah,Moses,David,Abraham,z",
    "bible,1,,,Who built the ark?,Noah,Moses,David,Abraham,a",
  ]);
  const preview = await request("POST", `/api/organiser/cups/${id}/questions/preview`, { token: "organiser", ...multipart("bad.csv", bad) });
  assert.equal(preview.status, 200);
  assert.equal(preview.data.errors[0], "Row 2: the correct answer is not one of a, b, c, d");
  assert.equal(getDb().prepare("SELECT COUNT(*) AS n FROM cup_questions WHERE contest_id = ?").get(id).n, 0);
  const good = `\uFEFF${triviaCsv([
    "bible,1,,,Who built the ark?,Noah,Moses,David,Abraham,a",
    "bible,1,,,Who saw the burning bush?,Moses,Aaron,Noah,David,a",
    "bible,1,,,Who built the ark?,Noah,Moses,David,Abraham,a",
  ])}`;
  const shown = await request("POST", `/api/organiser/cups/${id}/questions/preview`, { token: "organiser", ...multipart("good.csv", good) });
  assert.equal(shown.data.count, 2);
  assert.equal(shown.data.preview.length, 2);
  assert.match(shown.data.duplicates[0], /skipped/);
  assert.equal(getDb().prepare("SELECT COUNT(*) AS n FROM cup_questions WHERE contest_id = ?").get(id).n, 0);
  const saved = await request("POST", `/api/organiser/cups/${id}/questions/confirm`, { token: "organiser", ...multipart("good.csv", good) });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.saved, 2);
  const added = await request("POST", `/api/organiser/cups/${id}/questions`, {
    token: "organiser",
    body: { fields: { topic: "bible", difficulty: "1", clause: "", lesson: "", question: "Who led Israel out of Egypt?", a: "Moses", b: "Aaron", c: "Joshua", d: "Caleb", correct: "a" } },
  });
  assert.equal(added.status, 200);
  const questionId = getDb().prepare("SELECT id FROM cup_questions WHERE contest_id = ? AND dedupe_key = ?").get(id, "who led israel out of egypt?").id;
  const edited = await request("POST", `/api/organiser/cups/${id}/questions/edit`, {
    token: "organiser",
    body: { id: questionId, fields: { topic: "bible", difficulty: "2", clause: "", lesson: "", question: "Who led Israel out of Egypt?", a: "Moses", b: "Aaron", c: "Joshua", d: "Caleb", correct: "a" } },
  });
  assert.equal(edited.status, 200);
  const cupIds = getDb().prepare("SELECT id FROM cup_questions WHERE contest_id = ?").all(id).map((row) => row.id);
  assert.equal(cupIds.length, 3);
  assert.equal(cupIds.some((questionId) => getDb().prepare("SELECT id FROM question_bank WHERE id = ?").get(questionId)), false);
});

test("published organiser cups play with cup questions and stay out of Practice", async () => {
  const created = await request("POST", "/api/organiser/cups", {
    token: "organiser",
    body: cupBody({ title: "Play cup", starts_at: new Date(Date.now() + 2000).toISOString(), ends_at: new Date(Date.now() + 60 * 60 * 1000).toISOString() }),
  });
  const id = created.data.cup.id;
  const csv = triviaCsv([
    "bible,1,,,Cup only question one?,Yes,No,Maybe,Later,a",
    "bible,1,,,Cup only question two?,Yes,No,Maybe,Later,a",
  ]);
  await request("POST", `/api/organiser/cups/${id}/questions/confirm`, { token: "organiser", ...multipart("play.csv", csv) });
  const published = await request("POST", `/api/organiser/cups/${id}/publish`, { token: "organiser", body: {} });
  assert.equal(published.data.cup.status, "scheduled");
  getDb().prepare("UPDATE contests SET starts_at = ? WHERE id = ?").run(new Date(Date.now() - 1000).toISOString(), id);
  tickContests();
  const listed = await request("GET", "/api/contests", { token: "member" });
  const row = listed.data.contests.find((item) => item.id === id);
  assert.equal(row.organised_by, "Ada Organiser");
  assert.equal(row.play_open, true);
  const played = await request("POST", "/api/contests/play", { token: "member", body: { contest_id: id } });
  assert.equal(played.status, 200);
  assert.match(played.data.question.question, /Cup only/);
  assert.equal(played.data.question.correct, undefined);
  assert.equal(getDb().prepare("SELECT id FROM question_bank WHERE id = ?").get(played.data.question.id), undefined);
  const locked = await request("POST", `/api/organiser/cups/${id}/questions/remove`, { token: "organiser", body: { id: played.data.question.id } });
  assert.equal(locked.status, 409);
  const practice = await request("POST", "/api/practice/start", { token: "member", body: {} });
  assert.equal(practice.status, 200);
  assert.doesNotMatch(practice.data.question.question, /Cup only/);
  const stranger = await request("GET", `/api/organiser/cups/${id}/results`, { token: "other" });
  assert.equal(stranger.status, 404);
  const results = await request("GET", `/api/organiser/cups/${id}/results`, { token: "organiser" });
  assert.equal(results.status, 200);
});

test("suspension, hall approval, permission removal, and hidden members", async () => {
  const created = await request("POST", "/api/organiser/cups", {
    token: "organiser",
    body: cupBody({ title: "Safe cup", starts_at: new Date(Date.now() + 60_000).toISOString() }),
  });
  const id = created.data.cup.id;
  const csv = triviaCsv([
    "bible,1,,,Safe cup question one?,Yes,No,Maybe,Later,a",
    "bible,1,,,Safe cup question two?,Yes,No,Maybe,Later,a",
  ]);
  await request("POST", `/api/organiser/cups/${id}/questions/confirm`, { token: "organiser", ...multipart("safe.csv", csv) });
  await request("POST", `/api/organiser/cups/${id}/publish`, { token: "organiser", body: {} });
  const denied = await request("POST", "/api/admin/organiser-cups/suspend", { token: "member", body: { id } });
  assert.equal(denied.status, 403);
  const suspended = await request("POST", "/api/admin/organiser-cups/suspend", { token: "master", body: { id } });
  assert.equal(suspended.status, 200);
  getDb().prepare("UPDATE contests SET starts_at = ? WHERE id = ?").run(new Date(Date.now() - 1000).toISOString(), id);
  tickContests();
  const blocked = await request("POST", "/api/contests/play", { token: "member", body: { contest_id: id } });
  assert.equal(blocked.status, 409);
  assert.equal(getDb().prepare("SELECT action FROM audit_log WHERE action = 'suspend_organiser_cup' AND target = ?").get(id).action, "suspend_organiser_cup");

  const open = await request("POST", "/api/organiser/cups", {
    token: "organiser",
    body: cupBody({ title: "Hall cup", starts_at: new Date(Date.now() + 60_000).toISOString(), ends_at: new Date(Date.now() + 2 * 60_000).toISOString() }),
  });
  const hallId = open.data.cup.id;
  await request("POST", `/api/organiser/cups/${hallId}/questions/confirm`, { token: "organiser", ...multipart("hall.csv", csv) });
  await request("POST", `/api/organiser/cups/${hallId}/publish`, { token: "organiser", body: {} });
  getDb().prepare("UPDATE contests SET starts_at = ? WHERE id = ?").run(new Date(Date.now() - 1000).toISOString(), hallId);
  tickContests();
  const play = await request("POST", "/api/contests/play", { token: "member", body: { contest_id: hallId } });
  assert.equal(play.status, 200);
  getDb().prepare("UPDATE users SET deleted_at = ? WHERE id = 'member'").run(new Date().toISOString());
  const visible = await request("GET", `/api/organiser/cups/${hallId}/results`, { token: "organiser" });
  assert.equal(visible.data.results.some((row) => row.name === "Chioma"), false);
  getDb().prepare("UPDATE users SET deleted_at = NULL WHERE id = 'member'").run();
  getDb().prepare("UPDATE contests SET ends_at = ? WHERE id = ?").run(new Date(Date.now() - 1000).toISOString(), hallId);
  tickContests();
  assert.equal(getDb().prepare("SELECT COUNT(*) AS n FROM hall_of_fame WHERE contest_id = ?").get(hallId).n, 0);
  const approved = await request("POST", "/api/admin/organiser-cups/approve-hall", { token: "master", body: { id: hallId } });
  assert.equal(approved.status, 200);
  assert.equal(getDb().prepare("SELECT COUNT(*) AS n FROM hall_of_fame WHERE contest_id = ?").get(hallId).n > 0, true);

  await request("POST", "/api/admin/cup-organisers", { token: "master", body: { user_id: "organiser", enabled: false } });
  const again = await request("POST", "/api/organiser/cups", { token: "organiser", body: cupBody({ title: "Another cup" }) });
  assert.equal(again.status, 403);
  const still = await request("GET", "/api/organiser/cups", { token: "organiser" });
  assert.equal(still.status, 200);
  assert.equal(still.data.can_create, false);
  const page = fs.readFileSync(path.join(root, "src/pages/GamePage.jsx"), "utf8");
  assert.match(page, /Organised by/);
  assert.equal(gameType("trivia").import_columns.includes("correct"), true);
  void crypto;
});
