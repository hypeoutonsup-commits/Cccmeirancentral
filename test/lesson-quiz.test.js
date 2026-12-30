import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-lesson-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";
process.env.WORLDWIDE_SKIP_FETCH = "1";

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb } = await import("../db.js");
const { seedWorldwide } = await import("../worldwide.js");

setTestVerifier(async (token) => {
  if (token !== "member" && token !== "master") {
    const error = new Error("Invalid token");
    error.status = 401;
    throw error;
  }
  if (token === "master") return { uid: "master-1", email: "master@example.com", name: "Master", picture: "" };
  return { uid: "member-1", email: "member@example.com", name: "Member One", picture: "" };
});

function request(method, urlPath, { token, body } = {}) {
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
          },
          body: body ? JSON.stringify(body) : undefined,
        });
        resolve({ status: response.status, data: await response.json() });
      } catch (error) {
        reject(error);
      } finally {
        server.close();
      }
    });
  });
}

test("lesson import keeps the old format and rejects a bad lesson by line", async () => {
  await request("GET", "/api/me", { token: "master" });
  const old = await request("POST", "/api/admin/questions/import", {
    token: "master",
    body: { text: "topic: ccc_constitution\ndifficulty: 2\nquestion: Old format question\na: One\nb: Two\nc: Three\nd: Four\ncorrect: b" },
  });
  assert.equal(old.status, 200);
  const bad = await request("POST", "/api/admin/questions/preview", {
    token: "master",
    body: { text: "topic: ccc_constitution\ndifficulty: 2\nquestion: Bad lesson\na: One\nb: Two\nc: Three\nd: Four\ncorrect: a\nlesson: 40" },
  });
  assert.ok(bad.data.errors.some((error) => error.line === 9 && /Lesson/.test(error.error)));
  const good = await request("POST", "/api/admin/questions/import", {
    token: "master",
    body: { text: "topic: ccc_constitution\ndifficulty: 2\nquestion: Lesson one question\na: One\nb: Two\nc: Three\nd: Four\ncorrect: c\nlesson: 1" },
  });
  assert.equal(good.status, 200);
  const found = await request("GET", "/api/admin/questions?lesson=1", { token: "master" });
  assert.ok(found.data.questions.some((item) => item.question === "Lesson one question" && item.lesson_day === 1));
  const untagged = getDb().prepare("SELECT lesson_day FROM question_bank WHERE question = 'Old format question'").get();
  assert.equal(untagged.lesson_day, null);
});

test("lesson quiz hides the answer, and saves the best score", async () => {
  await seedWorldwide();
  await request("GET", "/api/me", { token: "member" });
  await request("GET", "/api/me", { token: "master" });
  const now = new Date().toISOString();
  getDb().prepare(
    `INSERT INTO question_bank
     (id, question, option_a, option_b, option_c, option_d, correct, difficulty, topic, lesson_day, status, active, created_at, updated_at)
     VALUES ('lesson-q1', 'Who is the head of the parish?', 'A', 'B', 'C', 'D', 'b', 1, 'ccc_constitution', 1, 'approved', 1, ?, ?)`
  ).run(now, now);

  const marked = await request("POST", "/api/constitution/read", { token: "member", body: { day: 1 } });
  assert.equal(marked.status, 200);
  const lesson = await request("GET", "/api/constitution/1", { token: "member" });
  assert.ok(lesson.data.lesson.quiz_count >= 1);

  const started = await request("POST", "/api/constitution/quiz/start", { token: "member", body: { day: 1 } });
  assert.equal(started.status, 200);
  assert.ok(started.data.question.question);
  assert.equal(Object.hasOwn(started.data.question, "correct"), false);
  assert.ok(started.data.question.token);

  const wrongToken = await request("POST", "/api/constitution/quiz/answer", {
    token: "member",
    body: { session_id: started.data.session_id, token: "nope", option: 0 },
  });
  assert.equal(wrongToken.status, 409);

  let token = started.data.question.token;
  let answered;
  for (let step = 0; step < 10; step += 1) {
    const session = getDb().prepare("SELECT * FROM lesson_quiz_sessions WHERE id = ?").get(started.data.session_id);
    const served = getDb().prepare("SELECT correct FROM question_bank WHERE id = ?").get(session.current_question_id);
    const order = JSON.parse(session.option_order);
    answered = await request("POST", "/api/constitution/quiz/answer", {
      token: "member",
      body: { session_id: started.data.session_id, token, option: order.indexOf(served.correct) },
    });
    assert.equal(answered.status, 200);
    if (answered.data.finished) break;
    token = answered.data.question.token;
  }
  assert.equal(answered.data.finished, true);
  assert.equal(answered.data.score >= 1, true);
  const again = await request("POST", "/api/constitution/quiz/answer", {
    token: "member",
    body: { session_id: started.data.session_id, token, option: 0 },
  });
  assert.equal(again.status, 200);
  assert.deepEqual(again.data, answered.data);
  const progress = getDb().prepare("SELECT best_quiz_score FROM constitution_progress WHERE user_id = 'member-1' AND day = 1").get();
  assert.equal(progress.best_quiz_score, answered.data.score);
  const course = getDb().prepare("SELECT best_quiz_score, quiz_passed FROM course_progress WHERE course_key = 'constitution' AND user_id = 'member-1' AND day = 1").get();
  assert.equal(course.best_quiz_score, answered.data.score);
});
