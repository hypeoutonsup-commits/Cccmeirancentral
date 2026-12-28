import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-play-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";
process.env.WORLDWIDE_SKIP_FETCH = "1";
process.env.CONTEST_EMAIL_ENABLED = "false";

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb } = await import("../db.js");
const { seedGame } = await import("../game.js");
const { seedWorldwide } = await import("../worldwide.js");

const users = {
  member: { uid: "member-1", email: "member@example.com", name: "Member One", picture: "" },
  other: { uid: "other-1", email: "other@example.com", name: "Other One", picture: "" },
  third: { uid: "third-1", email: "third@example.com", name: "Third One", picture: "" },
  premium: { uid: "premium-1", email: "premium@example.com", name: "Premium One", picture: "" },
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
        const data = await response.json();
        resolve({ status: response.status, data });
      } catch (error) {
        reject(error);
      } finally {
        server.close();
      }
    });
  });
}

function correctIndex(sessionId) {
  const session = getDb().prepare("SELECT * FROM game_sessions WHERE id = ?").get(sessionId);
  const question = getDb().prepare("SELECT * FROM question_bank WHERE id = ?").get(session.current_question_id);
  const order = JSON.parse(session.option_order);
  return order.indexOf(question.correct);
}

function ensureQuestions() {
  const count = getDb().prepare("SELECT COUNT(*) AS count FROM question_bank WHERE topic = 'bible' AND active = 1").get().count;
  if (count >= 12) return;
  const now = new Date().toISOString();
  const insert = getDb().prepare(
    `INSERT INTO question_bank
     (id, question, option_a, option_b, option_c, option_d, correct, difficulty, topic, status, active, created_at, updated_at)
     VALUES (?, ?, 'A', 'B', 'C', 'D', 'a', 1, 'bible', 'approved', 1, ?, ?)`
  );
  for (let i = 0; i < 12; i += 1) insert.run(`bible-fixture-${i}`, `Fixture bible question ${i}`, now, now);
}

async function ready() {
  seedGame();
  ensureQuestions();
  await request("GET", "/api/me", { token: "member" });
  await request("GET", "/api/me", { token: "other" });
  await request("GET", "/api/me", { token: "third" });
  await request("GET", "/api/me", { token: "premium" });
  await request("GET", "/api/me", { token: "master" });
}

test("only approved active questions are served and a run does not repeat", async () => {
  await ready();
  getDb().prepare("UPDATE question_bank SET active = 0, hidden_at = ? WHERE topic = 'bible'").run(new Date().toISOString());
  const blocked = await request("POST", "/api/practice/start", { body: { guest_id: "guest-a" } });
  assert.equal(blocked.status, 409);
  getDb().prepare("UPDATE question_bank SET status = 'approved', active = 1, hidden_at = NULL WHERE topic = 'bible'").run();
  const started = await request("POST", "/api/practice/start", { body: { guest_id: "guest-b" } });
  assert.equal(started.status, 200);
  assert.equal(started.data.question.correct, undefined);
  const seen = new Set([started.data.question.id]);
  let sessionId = started.data.session_id;
  for (let i = 0; i < 9; i += 1) {
    const answered = await request("POST", "/api/game/answer", { body: { session_id: sessionId, option_index: correctIndex(sessionId), guest_id: "guest-b" } });
    assert.equal(answered.status, 200);
    assert.equal(answered.data.correct, true);
    assert.ok(answered.data.question?.id);
    assert.equal(seen.has(answered.data.question.id), false);
    seen.add(answered.data.question.id);
  }
  assert.equal(seen.size, 10);
});

test("topic mix is respected", async () => {
  await ready();
  const id = "ccc-test-1";
  getDb().prepare(
    `INSERT OR REPLACE INTO question_bank
     (id, question, option_a, option_b, option_c, option_d, correct, difficulty, topic, status, active, created_at, updated_at)
     VALUES (?, 'Test topic question', 'A', 'B', 'C', 'D', 'a', 1, 'ccc_history', 'approved', 1, ?, ?)`
  ).run(id, new Date().toISOString(), new Date().toISOString());
  await request("POST", "/api/admin/game-mix", { token: "master", body: { group_mix: { bible: 0, constitution: 100, hymns: 0, order_of_service: 0 } } });
  const started = await request("POST", "/api/practice/start", { body: { guest_id: "guest-mix" } });
  const question = getDb().prepare("SELECT topic FROM question_bank WHERE id = ?").get(started.data.question.id);
  assert.equal(question.topic, "ccc_history");
  await request("POST", "/api/admin/game-mix", { token: "master", body: { reset: true } });
  getDb().prepare("UPDATE question_bank SET active = 0 WHERE id = ?").run(id);
});

test("server rejects a late answer", async () => {
  await ready();
  const started = await request("POST", "/api/practice/start", { body: { guest_id: "guest-late" } });
  getDb().prepare("UPDATE game_sessions SET deadline_at = ? WHERE id = ?").run(new Date(Date.now() - 10_000).toISOString(), started.data.session_id);
  const late = await request("POST", "/api/game/answer", { body: { session_id: started.data.session_id, option_index: 0, guest_id: "guest-late" } });
  assert.equal(late.status, 409);
  assert.equal(late.data.timed_out, true);
});

test("practice counter marks every 20th completed run", async () => {
  await ready();
  getDb().prepare("UPDATE users SET practice_runs = 19, created_at = '2020-01-01T00:00:00.000Z', first_login_at = '2020-01-01T00:00:00.000Z' WHERE id = 'member-1'").run();
  const started = await request("POST", "/api/practice/start", { token: "member", body: {} });
  getDb().prepare("UPDATE game_sessions SET deadline_at = ? WHERE id = ?").run(new Date(Date.now() - 10_000).toISOString(), started.data.session_id);
  const finished = await request("POST", "/api/game/answer", { token: "member", body: { session_id: started.data.session_id, option_index: 0 } });
  assert.equal(finished.data.finished, true);
  const user = getDb().prepare("SELECT practice_runs FROM users WHERE id = 'member-1'").get();
  assert.equal(user.practice_runs, 20);
});

async function makeContest(extra = {}) {
  const starts = extra.starts_at || new Date(Date.now() - 5 * 60 * 1000).toISOString();
  const created = await request("POST", "/api/admin/contests", {
    token: "master",
    body: {
      title: extra.title || "Parish contest",
      description: "A test contest",
      starts_at: starts,
      max_participants: extra.max_participants ?? "",
      prize_first: "Bible plus cash",
      prize_second: "Bible",
      prize_third: "Certificate",
      topic_mix: { bible: 100 },
    },
  });
  assert.equal(created.status, 201);
  return created.data.id;
}

test("contest entry window, late join, cap, and one attempt", async () => {
  await ready();
  const future = await makeContest({ title: "Future", starts_at: new Date(Date.now() + 60 * 60 * 1000).toISOString() });
  const entered = await request("POST", "/api/contests/enter", { token: "member", body: { contest_id: future } });
  assert.equal(entered.status, 200);
  const earlyPlay = await request("POST", "/api/contests/play", { token: "member", body: { contest_id: future } });
  assert.equal(earlyPlay.status, 409);

  const live = await makeContest({ title: "Live now" });
  const late = await request("POST", "/api/contests/play", { token: "other", body: { contest_id: live } });
  assert.equal(late.status, 200);
  const again = await request("POST", "/api/contests/play", { token: "other", body: { contest_id: live } });
  assert.equal(again.status, 200);
  assert.equal(again.data.session_id, late.data.session_id, "a repeated Play returns the same first question");
  const missed = late.data.question.options.findIndex((_, index) => index !== correctIndex(late.data.session_id));
  await request("POST", "/api/game/answer", { token: "other", body: { session_id: late.data.session_id, option_index: missed } });
  const replay = await request("POST", "/api/contests/play", { token: "other", body: { contest_id: live } });
  assert.equal(replay.status, 409);

  const capped = await makeContest({ title: "Capped", max_participants: 1 });
  const first = await request("POST", "/api/contests/enter", { token: "member", body: { contest_id: capped } });
  assert.equal(first.status, 200);
  const second = await request("POST", "/api/contests/enter", { token: "third", body: { contest_id: capped } });
  assert.equal(second.status, 409);

  const closed = await makeContest({ title: "Closed", starts_at: new Date(Date.now() + 60 * 60 * 1000).toISOString() });
  await request("POST", "/api/contests/enter", { token: "member", body: { contest_id: closed } });
  getDb().prepare("UPDATE contests SET starts_at = ? WHERE id = ?").run(new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(), closed);
  const listed = await request("GET", "/api/contests", { token: "member" });
  const row = listed.data.contests.find((item) => item.id === closed);
  assert.equal(row.entry_open, false);
  const entry = getDb().prepare("SELECT status FROM contest_entries WHERE contest_id = ? AND user_id = 'member-1'").get(closed);
  assert.equal(entry.status, "forfeited");
});

test("premium members have two lives", async () => {
  await ready();
  getDb().prepare("UPDATE users SET premium_until = ? WHERE id = 'premium-1'").run(new Date(Date.now() + 864e5).toISOString());
  const contestId = await makeContest({ title: "Lives" });
  const started = await request("POST", "/api/contests/play", { token: "premium", body: { contest_id: contestId } });
  assert.equal(started.status, 200);
  assert.equal(started.data.lives_total, 2);
  const wrong = started.data.question.options.findIndex((_, index) => index !== correctIndex(started.data.session_id));
  const firstMiss = await request("POST", "/api/game/answer", { token: "premium", body: { session_id: started.data.session_id, option_index: wrong } });
  assert.equal(firstMiss.data.finished, false);
  assert.equal(firstMiss.data.lives_left, 1);
});

test("hall of fame fills when a contest is forced to end", async () => {
  await ready();
  const contestId = await makeContest({ title: "Finale" });
  const started = await request("POST", "/api/contests/play", { token: "member", body: { contest_id: contestId } });
  await request("POST", "/api/game/answer", { token: "member", body: { session_id: started.data.session_id, option_index: correctIndex(started.data.session_id) } });
  const ended = await request("POST", "/api/admin/contests/force-end", { token: "master", body: { id: contestId } });
  assert.equal(ended.status, 200);
  const hall = getDb().prepare("SELECT * FROM hall_of_fame WHERE contest_id = ? ORDER BY place").all(contestId);
  assert.equal(hall[0].place, 1);
  assert.equal(hall[0].user_id, "member-1");
  assert.equal(hall[0].prize_text, "Bible plus cash");
});

test("bulk import reports line errors and accepts 500 questions", async () => {
  await ready();
  const bad = await request("POST", "/api/admin/questions/preview", { token: "master", body: { text: "topic: bible\nquestion: Missing fields" } });
  assert.ok(bad.data.errors.length > 0);
  assert.ok(bad.data.errors[0].line >= 1);
  const blocks = [];
  for (let i = 0; i < 500; i += 1) {
    blocks.push(`topic: bible\ndifficulty: 2\nquestion: Imported question ${i}\na: One\nb: Two\nc: Three\nd: Four\ncorrect: b`);
  }
  const imported = await request("POST", "/api/admin/questions/import", { token: "master", body: { text: blocks.join("\n\n") } });
  assert.equal(imported.status, 200);
  assert.equal(imported.data.imported, 500);
  const live = getDb().prepare("SELECT COUNT(*) AS count FROM question_bank WHERE status = 'approved' AND question LIKE 'Imported question %' AND active = 1").get();
  assert.equal(live.count, 500);
  const audit = getDb().prepare("SELECT target FROM audit_log WHERE action = 'import_questions' ORDER BY created_at DESC").get();
  assert.equal(audit.target, "paste 500");
  const listed = await request("GET", "/api/admin/questions", { token: "master" });
  assert.equal(listed.status, 200);
  assert.equal((listed.data.questions || []).length, 0);
  const found = await request("GET", "/api/admin/questions?q=Imported%20question%2012", { token: "master" });
  assert.ok(found.data.questions.length >= 1);
});

test("constitution lessons unlock when the previous lesson is finished and keep a streak", async () => {
  await ready();
  await seedWorldwide();
  const first = await request("GET", "/api/constitution", { token: "member" });
  assert.equal(first.status, 200);
  assert.equal(first.data.lessons[0].unlocked, true);
  assert.equal(first.data.lessons[1].unlocked, false);
  const locked = await request("GET", "/api/constitution/2", { token: "member" });
  assert.equal(locked.status, 403);
  const marked = await request("POST", "/api/constitution/read", { token: "member", body: { day: 1 } });
  assert.equal(marked.status, 200);
  assert.equal(marked.data.streak, 1);
  const open = await request("GET", "/api/constitution/2", { token: "member" });
  assert.equal(open.status, 200);
  const past = new Date(Date.now() - 25 * 36e5).toISOString();
  getDb().prepare("UPDATE course_state SET last_read_at = ? WHERE course_key = 'constitution' AND user_id = 'member-1'").run(past);
  const second = await request("POST", "/api/constitution/read", { token: "member", body: { day: 2 } });
  assert.equal(second.status, 200);
  assert.equal(second.data.streak, 2);
});
