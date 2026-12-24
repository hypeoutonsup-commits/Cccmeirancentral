import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { calendarDate, calendarDaysBetween, canStartNewDay, nextMidnightIso, nextStreak, zoneOffsetMinutes } from "../calendar.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-e-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";
process.env.WORLDWIDE_SKIP_FETCH = "1";

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb } = await import("../db.js");
const { seedWorldwide } = await import("../worldwide.js");
const { chooseQuestion, settingsMix } = await import("../game.js");
const { passMark } = await import("../courses.js");

const users = {
  member: { uid: "member-1", email: "member@example.com", name: "Member One", picture: "" },
  master: { uid: "master-1", email: "master@example.com", name: "Master", picture: "" },
};

setTestVerifier(async (token) => {
  const user = users[token];
  if (!user) {
    const error = new Error("Invalid token");
    error.status = 401;
    throw error;
  }
  return user;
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

function addQuestion(id, topic, difficulty = 1) {
  const now = new Date().toISOString();
  getDb().prepare(
    `INSERT INTO question_bank
     (id, question, option_a, option_b, option_c, option_d, correct, difficulty, topic, status, active, created_at, updated_at)
     VALUES (?, ?, 'A', 'B', 'C', 'D', 'a', ?, ?, 'approved', 1, ?, ?)`
  ).run(id, `Question ${id}`, difficulty, topic, now, now);
}

async function finishGuestRun(guest) {
  const started = await request("POST", "/api/practice/start", { body: { guest_id: guest, guest_key: guest } });
  assert.equal(started.status, 200);
  const session = getDb().prepare("SELECT * FROM game_sessions WHERE id = ?").get(started.data.session_id);
  const order = JSON.parse(session.option_order);
  const question = getDb().prepare("SELECT correct FROM question_bank WHERE id = ?").get(session.current_question_id);
  const wrong = order.findIndex((key) => key !== question.correct);
  const answered = await request("POST", "/api/game/answer", { body: { session_id: session.id, option_index: wrong, guest_id: guest, guest_key: guest } });
  assert.equal(answered.data.finished, true);
  return session.current_question_id;
}

test("Africa/Lagos calendar day opens at midnight and keeps one grace day", () => {
  const late = new Date("2026-12-24T22:59:00.000Z");
  const early = new Date("2026-12-24T23:01:00.000Z");
  assert.equal(calendarDate(late), "2026-12-24");
  assert.equal(calendarDate(early), "2026-12-25");
  assert.equal(zoneOffsetMinutes(late), 60);
  assert.equal(zoneOffsetMinutes(new Date("2026-06-24T12:00:00.000Z")), 60);
  assert.equal(canStartNewDay(late.toISOString(), early), true);
  assert.equal(canStartNewDay(late.toISOString(), new Date("2026-12-24T22:59:30.000Z")), false);
  assert.equal(nextMidnightIso(late), "2026-12-24T23:00:00.000Z");
  assert.equal(nextStreak(4, "2026-12-23T10:00:00.000Z", new Date("2026-12-24T10:00:00.000Z")), 5);
  assert.equal(nextStreak(4, "2026-12-22T10:00:00.000Z", new Date("2026-12-24T10:00:00.000Z")), 5);
  assert.equal(nextStreak(4, "2026-12-21T10:00:00.000Z", new Date("2026-12-24T10:00:00.000Z")), 1);
  assert.equal(nextStreak(4, "2026-12-24T08:00:00.000Z", new Date("2026-12-24T20:00:00.000Z")), 4);
  assert.equal(calendarDaysBetween("2026-12-25T00:01:00+01:00", "2026-12-24T23:59:00+01:00"), 1);
  assert.equal(passMark(10), 7);
  assert.equal(passMark(5), 4);
});

test("daily commit waits for the next Lagos calendar day", async () => {
  await request("GET", "/api/me", { token: "member" });
  const first = await request("POST", "/daily-commit", { token: "member" });
  assert.equal(first.status, 200);
  const again = await request("POST", "/daily-commit", { token: "member" });
  assert.equal(again.status, 409);
  const yesterday = new Date(Date.now() - 26 * 36e5).toISOString();
  getDb().prepare("UPDATE users SET last_commit_at = ? WHERE id = 'member-1'").run(yesterday);
  const status = await request("GET", "/daily-commit/status", { token: "member" });
  if (calendarDate(yesterday) < calendarDate(new Date())) {
    assert.equal(status.data.can_commit, true);
    const second = await request("POST", "/daily-commit", { token: "member" });
    assert.equal(second.status, 200);
    assert.equal(second.data.streak_current, 2);
  }
});

test("recent questions stay out of the next runs and the fallback uses the oldest", async () => {
  getDb().prepare("UPDATE question_bank SET active = 0").run();
  addQuestion("keep-a", "bible");
  addQuestion("keep-b", "bible");
  addQuestion("keep-c", "bible");
  await request("POST", "/api/admin/game-mix", { token: "master", body: { practice_mix: { bible: 100 } } });
  const firstId = await finishGuestRun("guest-history");
  const second = await request("POST", "/api/practice/start", { body: { guest_key: "guest-history" } });
  assert.equal(second.status, 200);
  assert.notEqual(second.data.question.id, firstId);
  const history = getDb().prepare("SELECT question_id FROM question_history WHERE guest_key = 'guest-history'").all();
  assert.ok(history.length >= 2);

  getDb().prepare("UPDATE question_bank SET active = 0").run();
  addQuestion("only-one", "bible");
  const only = await finishGuestRun("guest-fallback");
  assert.equal(only, "only-one");
  const fallback = await request("POST", "/api/practice/start", { body: { guest_key: "guest-fallback" } });
  assert.equal(fallback.status, 200);
  assert.equal(fallback.data.question.id, "only-one");
});

test("practice mix stays near 70 percent Bible over 1000 questions", async () => {
  getDb().prepare("UPDATE question_bank SET active = 0").run();
  for (let i = 0; i < 20; i += 1) addQuestion(`bible-${i}`, "bible", 1);
  for (let i = 0; i < 8; i += 1) {
    addQuestion(`hymn-${i}`, "ccc_hymns", 1);
    addQuestion(`const-${i}`, "ccc_constitution", 1);
    addQuestion(`hist-${i}`, "ccc_history", 1);
  }
  await request("POST", "/api/admin/game-mix", { token: "master", body: { reset: true } });
  const mix = settingsMix();
  let bible = 0;
  for (let i = 0; i < 1000; i += 1) {
    const question = chooseQuestion(1, mix, []);
    if (question.topic === "bible") bible += 1;
  }
  assert.ok(bible >= 640 && bible <= 760, `bible count ${bible}`);
});

test("clause import updates the same question and a 70 percent quiz unlocks the next lesson", async () => {
  await seedWorldwide();
  await request("GET", "/api/me", { token: "member" });
  await request("GET", "/api/me", { token: "master" });
  const preview = await request("POST", "/api/admin/questions/preview", {
    token: "master",
    body: { text: "topic: ccc_constitution\ndifficulty: 2\nquestion: Clause question\na: One\nb: Two\nc: Three\nd: Four\ncorrect: a\nclause: 3" },
  });
  assert.equal(preview.data.summary, "1 new, 0 updated, 0 errors");
  const imported = await request("POST", "/api/admin/questions/import", {
    token: "master",
    body: { text: "topic: ccc_constitution\ndifficulty: 2\nquestion: Clause question\na: One\nb: Two\nc: Three\nd: Four\ncorrect: a\nclause: 3" },
  });
  assert.equal(imported.status, 200);
  const again = await request("POST", "/api/admin/questions/import", {
    token: "master",
    body: { text: "topic: ccc_constitution\ndifficulty: 2\nquestion: Clause question\na: One\nb: Two\nc: Three\nd: Four\ncorrect: b\nclause: 4" },
  });
  assert.equal(again.data.updated, 1);
  const rows = getDb().prepare("SELECT clause_number, correct FROM question_bank WHERE question = 'Clause question'").all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].clause_number, 4);
  const found = await request("GET", "/api/admin/questions?clause=4", { token: "master" });
  assert.ok(found.data.questions.some((item) => item.question === "Clause question"));

  const courses = await request("GET", "/api/courses", { token: "member" });
  assert.equal(courses.data.order_of_service, false);
  const saved = await request("POST", "/api/admin/courses/order_of_service/lesson", {
    token: "master",
    body: { title: "Opening", body: "The service begins.", clause_from: 1, clause_to: 2 },
  });
  assert.equal(saved.status, 200);
  const visible = await request("GET", "/api/courses", { token: "member" });
  assert.equal(visible.data.order_of_service, true);

  const started = await request("POST", "/api/constitution/quiz/start", { token: "member", body: { day: 1 } });
  assert.equal(started.status, 200);
  assert.match(started.data.rule, /You need/);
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
    if (answered.data.finished) break;
    token = answered.data.question.token;
  }
  assert.equal(answered.data.passed, true);
  const marked = await request("POST", "/api/constitution/read", { token: "member", body: { day: 1 } });
  assert.equal(marked.status, 200);
  const locked = await request("GET", "/api/constitution/2", { token: "member" });
  assert.equal(locked.status, 403);
  const past = new Date(Date.now() - 26 * 36e5).toISOString();
  getDb().prepare("UPDATE course_progress SET read_at = ? WHERE course_key = 'constitution' AND user_id = 'member-1' AND day = 1").run(past);
  getDb().prepare("UPDATE course_state SET last_read_at = ? WHERE course_key = 'constitution' AND user_id = 'member-1'").run(past);
  if (calendarDate(past) < calendarDate(new Date())) {
    const open = await request("GET", "/api/constitution/2", { token: "member" });
    assert.equal(open.status, 200);
  }
});
