import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-g-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";
process.env.WORLDWIDE_SKIP_FETCH = "1";
process.env.CONTEST_EMAIL_ENABLED = "false";

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb } = await import("../db.js");
const { seedWorldwide } = await import("../worldwide.js");

setTestVerifier(async (token) => {
  if (token !== "member" && token !== "master" && token !== "premium") {
    const error = new Error("Invalid token");
    error.status = 401;
    throw error;
  }
  if (token === "master") return { uid: "master-1", email: "master@example.com", name: "Master", picture: "" };
  if (token === "premium") return { uid: "premium-1", email: "premium@example.com", name: "Premium One", picture: "" };
  return { uid: "member-1", email: "member@example.com", name: "Member One", picture: "" };
});

function request(method, urlPath, { token, body, headers } = {}) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => handleApi(req, res));
    server.listen(0, "127.0.0.1", async () => {
      const { port } = server.address();
      try {
        const response = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
          method,
          headers: {
            ...(token ? { authorization: `Bearer ${token}` } : {}),
            ...(body ? { "content-type": "application/json" } : {}),
            ...(headers || {}),
          },
          body: body ? JSON.stringify(body) : undefined,
        });
        const text = await response.text();
        let data = {};
        try {
          data = text ? JSON.parse(text) : {};
        } catch {
          data = { raw: text };
        }
        resolve({ status: response.status, data, text });
      } catch (error) {
        reject(error);
      } finally {
        server.close();
      }
    });
  });
}

function block(index, question) {
  return `topic: bible\ndifficulty: 2\nquestion: ${question}\na: Alpha ${index}\nb: Bravo ${index}\nc: Charlie ${index}\nd: Delta ${index}\ncorrect: b`;
}

function assertNoReveal(payload) {
  const raw = JSON.stringify(payload);
  assert.equal(payload?.correct, undefined);
  assert.equal(payload?.correct_text, undefined);
  assert.equal(payload?.correct_index, undefined);
  assert.equal(payload?.reveal, undefined);
  assert.equal(raw.includes("correct_text"), false);
  assert.equal(raw.includes("correct_index"), false);
}

test("import keeps the paste exact and reads 8000 questions", async () => {
  const exact = "topic: bible\ndifficulty: 2\nquestion: What is “grace”, café & hope?\na: One — yes\nb: Two\nc: Three\nd: Four\ncorrect: a";
  const preview = await request("POST", "/api/admin/questions/preview", { token: "master", body: { text: exact } });
  assert.equal(preview.status, 200);
  assert.equal(preview.data.count, 1);
  assert.equal(preview.data.characters, exact.length);
  assert.equal(preview.data.preview[0].question, "What is “grace”, café & hope?");
  const imported = await request("POST", "/api/admin/questions/import", { token: "master", body: { text: exact } });
  assert.equal(imported.status, 200);
  const stored = getDb().prepare("SELECT question, option_a FROM question_bank WHERE question = ?").get("What is “grace”, café & hope?");
  assert.equal(stored.question, "What is “grace”, café & hope?");
  assert.equal(stored.option_a, "One — yes");

  const blocks = [];
  for (let i = 0; i < 8000; i += 1) blocks.push(block(i, `Bulk question ${i} café?`));
  const text = blocks.join("\n\n");
  assert.ok(text.length > 1_000_000);
  const bulk = await request("POST", "/api/admin/questions/preview", { token: "master", body: { text } });
  assert.equal(bulk.status, 200);
  assert.equal(bulk.data.count, 8000);
  assert.equal(bulk.data.errors.length, 0);
  assert.equal(bulk.data.characters, text.length);
  const saved = await request("POST", "/api/admin/questions/import", { token: "master", body: { text } });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.imported, 8000);
  assert.match(saved.data.summary, /8000 new, 0 updated, 0 errors/);
  const rows = getDb().prepare("SELECT question FROM question_bank WHERE question LIKE 'Bulk question %'").all();
  assert.equal(rows.length, 8000);
  const seen = new Set(rows.map((row) => row.question));
  for (let i = 0; i < 8000; i += 1) assert.equal(seen.has(`Bulk question ${i} café?`), true);
});

test("import progress stream and size limit", async () => {
  const text = `${block(1, "Progress one")}\n\n${block(2, "Progress two")}`;
  const streamed = await request("POST", "/api/admin/questions/preview", {
    token: "master",
    body: { text },
    headers: { "x-import-progress": "1" },
  });
  assert.equal(streamed.status, 200);
  assert.match(streamed.text, /"checked":/);
  assert.match(streamed.text, /"done":true/);

  const previous = process.env.IMPORT_MAX_BYTES;
  process.env.IMPORT_MAX_BYTES = "80";
  const huge = `${block(3, "Too large paste for the limit")}`.padEnd(200, "x");
  const rejected = await request("POST", "/api/admin/questions/preview", { token: "master", body: { text: huge } });
  if (previous === undefined) delete process.env.IMPORT_MAX_BYTES;
  else process.env.IMPORT_MAX_BYTES = previous;
  assert.equal(rejected.status, 413);
  assert.match(rejected.data.error, /Your paste is .* MB; the limit is .* MB, split it in two/);
});

test("correct answer stays hidden until a wrong or late answer", async () => {
  const now = new Date().toISOString();
  getDb().prepare(
    `INSERT OR REPLACE INTO question_bank
     (id, question, option_a, option_b, option_c, option_d, correct, difficulty, topic, status, active, created_at, updated_at)
     VALUES ('reveal-q', 'Reveal question', 'Right', 'Wrong', 'Other', 'Last', 'a', 1, 'bible', 'approved', 1, ?, ?)`
  ).run(now, now);
  getDb().prepare("UPDATE question_bank SET active = 0 WHERE id != 'reveal-q'").run();

  const started = await request("POST", "/api/practice/start", { body: { guest_id: "guest-reveal", guest_key: "guest-reveal" } });
  assert.equal(started.status, 200);
  assertNoReveal(started.data.question);
  assert.equal(JSON.stringify(started.data).includes('"correct"'), false);

  const session = getDb().prepare("SELECT * FROM game_sessions WHERE id = ?").get(started.data.session_id);
  const order = JSON.parse(session.option_order);
  const question = getDb().prepare("SELECT * FROM question_bank WHERE id = ?").get(session.current_question_id);
  const right = order.indexOf(question.correct);
  const wrong = order.findIndex((key) => key !== question.correct);

  const missed = await request("POST", "/api/game/answer", {
    body: { session_id: session.id, option_index: wrong, guest_id: "guest-reveal", guest_key: "guest-reveal" },
  });
  assert.equal(missed.data.correct, false);
  assert.equal(missed.data.reveal.correct_text, question[{ a: "option_a", b: "option_b", c: "option_c", d: "option_d" }[question.correct]]);
  assert.equal(missed.data.reveal.question, question.question);
  if (missed.data.question) assertNoReveal(missed.data.question);

  getDb().prepare("UPDATE question_bank SET active = 1 WHERE topic = 'bible'").run();
  const again = await request("POST", "/api/practice/start", { body: { guest_id: "guest-right", guest_key: "guest-right" } });
  assertNoReveal(again.data.question);
  const rightSession = getDb().prepare("SELECT * FROM game_sessions WHERE id = ?").get(again.data.session_id);
  const rightOrder = JSON.parse(rightSession.option_order);
  const rightQuestion = getDb().prepare("SELECT * FROM question_bank WHERE id = ?").get(rightSession.current_question_id);
  const hit = await request("POST", "/api/game/answer", {
    body: {
      session_id: rightSession.id,
      option_index: rightOrder.indexOf(rightQuestion.correct),
      guest_id: "guest-right",
      guest_key: "guest-right",
    },
  });
  assert.equal(hit.data.correct, true);
  assert.equal(hit.data.reveal, undefined);
  assert.equal(hit.data.correct_text, undefined);
  assertNoReveal(hit.data.question);

  const lateStart = await request("POST", "/api/practice/start", { body: { guest_id: "guest-late-g", guest_key: "guest-late-g" } });
  getDb().prepare("UPDATE game_sessions SET deadline_at = ? WHERE id = ?").run(new Date(Date.now() - 10_000).toISOString(), lateStart.data.session_id);
  const late = await request("POST", "/api/game/answer", {
    body: { session_id: lateStart.data.session_id, option_index: 0, guest_id: "guest-late-g", guest_key: "guest-late-g" },
  });
  assert.equal(late.status, 409);
  assert.equal(late.data.timed_out, true);
  assert.ok(late.data.reveal?.correct_text);
  assert.equal(late.data.reveal.timed_out, true);
  assert.equal(late.data.reveal.chosen_index, null);
});

test("lesson quiz reveals the answer only after a miss", async () => {
  await seedWorldwide();
  await request("GET", "/api/me", { token: "member" });
  const now = new Date().toISOString();
  getDb().prepare(
    `INSERT OR REPLACE INTO question_bank
     (id, question, option_a, option_b, option_c, option_d, correct, difficulty, topic, lesson_day, status, active, created_at, updated_at)
     VALUES ('quiz-g', 'Quiz reveal question', 'Yes', 'No', 'Maybe', 'Later', 'a', 1, 'ccc_constitution', 1, 'approved', 1, ?, ?)`
  ).run(now, now);
  const marked = await request("POST", "/api/constitution/read", { token: "member", body: { day: 1 } });
  assert.equal(marked.status, 200);

  const started = await request("POST", "/api/constitution/quiz/start", { token: "member", body: { day: 1 } });
  assert.equal(started.status, 200);
  assert.equal(started.data.empty, undefined);
  assertNoReveal(started.data.question);
  const session = getDb().prepare("SELECT * FROM lesson_quiz_sessions WHERE id = ?").get(started.data.session_id);
  const order = JSON.parse(session.option_order);
  const served = getDb().prepare("SELECT * FROM question_bank WHERE id = ?").get(session.current_question_id);
  const wrong = order.findIndex((key) => key !== served.correct);
  const answered = await request("POST", "/api/constitution/quiz/answer", {
    token: "member",
    body: { session_id: started.data.session_id, token: started.data.question.token, option: wrong },
  });
  assert.equal(answered.status, 200);
  assert.equal(answered.data.correct, false);
  assert.equal(answered.data.reveal.question, served.question);
  assert.equal(answered.data.reveal.correct_text, served[{ a: "option_a", b: "option_b", c: "option_c", d: "option_d" }[served.correct]]);
  if (answered.data.question) assertNoReveal(answered.data.question);
  const reused = await request("POST", "/api/constitution/quiz/answer", {
    token: "member",
    body: { session_id: started.data.session_id, token: started.data.question.token, option: wrong },
  });
  assert.equal(reused.status, 200);
  assert.deepEqual(reused.data, answered.data, "a repeated answer gets the first result and is not counted again");
});

test("public app url defaults to the current host", async () => {
  const previous = process.env.PUBLIC_APP_URL;
  delete process.env.PUBLIC_APP_URL;
  const local = await request("GET", "/api/config");
  assert.match(local.data.public_app_url, /^https?:\/\/127\.0\.0\.1:\d+$/);
  process.env.PUBLIC_APP_URL = "https://cccmeirancentral.com";
  const configured = await request("GET", "/api/config");
  if (previous === undefined) delete process.env.PUBLIC_APP_URL;
  else process.env.PUBLIC_APP_URL = previous;
  assert.equal(configured.data.public_app_url, "https://cccmeirancentral.com");
});
