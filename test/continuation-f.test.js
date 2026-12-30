import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-f-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb } = await import("../db.js");
const { chooseQuestion, DEFAULT_MIX, settingsMix } = await import("../game.js");

setTestVerifier(async (token) => {
  if (token !== "master") {
    const error = new Error("Invalid token");
    error.status = 401;
    throw error;
  }
  return { uid: "master-1", email: "master@example.com", name: "Master", picture: "" };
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

function addQuestion(id, topic) {
  const now = new Date().toISOString();
  getDb().prepare(
    `INSERT OR REPLACE INTO question_bank
     (id, question, option_a, option_b, option_c, option_d, correct, difficulty, topic, status, active, hidden_at, created_at, updated_at)
     VALUES (?, ?, 'A', 'B', 'C', 'D', 'a', 1, ?, 'approved', 1, NULL, ?, ?)`
  ).run(id, `Question ${id}`, topic, now, now);
}

let bankSerial = 0;

function fillBank({ hymns = true, order = true, constitution = true } = {}) {
  bankSerial += 1;
  const tag = `b${bankSerial}`;
  getDb().prepare("UPDATE question_bank SET active = 0").run();
  for (let i = 0; i < 20; i += 1) addQuestion(`${tag}-bible-${i}`, "bible");
  if (constitution) {
    for (let i = 0; i < 8; i += 1) {
      addQuestion(`${tag}-const-${i}`, "ccc_constitution");
      addQuestion(`${tag}-hist-${i}`, "ccc_history");
    }
  }
  if (hymns) for (let i = 0; i < 8; i += 1) addQuestion(`${tag}-hymn-${i}`, "ccc_hymns");
  if (order) for (let i = 0; i < 8; i += 1) addQuestion(`${tag}-order-${i}`, "order_of_service");
}

function groupOf(topic) {
  if (topic === "bible") return "bible";
  if (topic === "ccc_hymns") return "hymns";
  if (topic === "order_of_service") return "order_of_service";
  return "constitution";
}

function simulate(count) {
  const mix = settingsMix();
  const counts = { bible: 0, constitution: 0, hymns: 0, order_of_service: 0 };
  for (let i = 0; i < count; i += 1) {
    const question = chooseQuestion(1, mix, []);
    assert.ok(question);
    counts[groupOf(question.topic)] += 1;
  }
  return counts;
}

test("default mix stays near 70 13 12 5 over 2000 picks", async () => {
  await request("GET", "/api/me", { token: "master" });
  await request("POST", "/api/admin/game-mix", { token: "master", body: { reset: true } });
  assert.deepEqual(settingsMix(), DEFAULT_MIX);
  fillBank();
  const counts = simulate(2000);
  assert.ok(counts.bible >= 1300 && counts.bible <= 1500, `bible ${counts.bible}`);
  assert.ok(counts.constitution >= 200 && counts.constitution <= 330, `constitution ${counts.constitution}`);
  assert.ok(counts.hymns >= 180 && counts.hymns <= 310, `hymns ${counts.hymns}`);
  assert.ok(counts.order_of_service >= 60 && counts.order_of_service <= 150, `order ${counts.order_of_service}`);
});

test("empty Order of Service share goes to the other non-Bible topics", async () => {
  fillBank({ order: false });
  const counts = simulate(2000);
  assert.equal(counts.order_of_service, 0);
  assert.ok(counts.bible >= 1300 && counts.bible <= 1500, `bible ${counts.bible}`);
  assert.ok(counts.constitution > counts.hymns);
  assert.ok(counts.constitution + counts.hymns >= 500 && counts.constitution + counts.hymns <= 700);
});

test("empty Hymns share goes to Constitution and Order of Service", async () => {
  fillBank({ hymns: false });
  const counts = simulate(2000);
  assert.equal(counts.hymns, 0);
  assert.ok(counts.bible >= 1300 && counts.bible <= 1500, `bible ${counts.bible}`);
  assert.ok(counts.order_of_service > 0);
  assert.ok(counts.constitution > counts.order_of_service);
});

test("all non-Bible topics empty leaves Bible in charge", async () => {
  fillBank({ hymns: false, order: false, constitution: false });
  const counts = simulate(400);
  assert.equal(counts.bible, 400);
  const started = await request("POST", "/api/practice/start", { body: { guest_id: "guest-bible-only" } });
  assert.equal(started.status, 200);
  assert.equal(getDb().prepare("SELECT topic FROM question_bank WHERE id = ?").get(started.data.question.id).topic, "bible");
});

test("settings that do not add up to 100 are rejected", async () => {
  const bad = await request("POST", "/api/admin/game-mix", {
    token: "master",
    body: { group_mix: { bible: 70, constitution: 13, hymns: 12, order_of_service: 4 } },
  });
  assert.equal(bad.status, 400);
  assert.deepEqual(settingsMix(), DEFAULT_MIX);
  const imported = await request("POST", "/api/admin/questions/import", {
    token: "master",
    body: { text: "topic: order_of_service\ndifficulty: 2\nquestion: Opening hymn place\na: One\nb: Two\nc: Three\nd: Four\ncorrect: a" },
  });
  assert.equal(imported.status, 200);
  const found = await request("GET", "/api/admin/questions?topic=order_of_service", { token: "master" });
  assert.ok(found.data.questions.some((item) => item.topic === "order_of_service"));
});
