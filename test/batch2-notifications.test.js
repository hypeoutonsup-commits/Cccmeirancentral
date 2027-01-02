import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { notificationsLabel, unreadBadge } from "../src/notificationCount.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-batch2-notes-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";
process.env.AUTH_SIGNUP_FLOW_ENABLED = "true";
process.env.WORLDWIDE_SKIP_FETCH = "1";

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb } = await import("../db.js");

const people = {
  member: { uid: "member", email: "member@example.com", name: "Member", picture: "" },
  quiet: { uid: "quiet", email: "quiet@example.com", name: "Quiet", picture: "" },
};

setTestVerifier(async (token) => {
  const person = people[token];
  if (!person) throw Object.assign(new Error("Invalid token"), { status: 401 });
  return person;
});

const server = http.createServer((req, res) => handleApi(req, res));
let base;

async function request(method, url, { token, body } = {}) {
  const response = await fetch(base + url, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

function addNote(userId, body, read = false) {
  const id = crypto.randomUUID();
  getDb()
    .prepare("INSERT INTO notifications (id, user_id, type, body, read_at, created_at) VALUES (?, ?, 'journey', ?, ?, ?)")
    .run(id, userId, body, read ? new Date().toISOString() : null, new Date().toISOString());
  return id;
}

before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  await request("POST", "/api/signup", { token: "member" });
  await request("POST", "/api/signup", { token: "quiet" });
  getDb().prepare("UPDATE users SET terms_accepted_at = ?, onboarding_completed_at = ? WHERE id IN ('member', 'quiet')").run(new Date().toISOString(), new Date().toISOString());
});

after(async () => {
  await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
});

test("the unread count, badge and TalkBack label cover zero, a few, and more than nine", () => {
  assert.equal(unreadBadge(0), "");
  assert.equal(unreadBadge(2), "2");
  assert.equal(unreadBadge(9), "9");
  assert.equal(unreadBadge(10), "9+");
  assert.equal(notificationsLabel(0), "Notifications");
  assert.equal(notificationsLabel(2), "Notifications, 2 new");
});

test("a person with no unread notifications gets zero", async () => {
  const count = await request("GET", "/api/notifications/unread", { token: "quiet" });
  assert.equal(count.status, 200);
  assert.equal(count.data.unread, 0);
  const list = await request("GET", "/api/notifications", { token: "quiet" });
  assert.equal(list.data.unread, 0);
});

test("reading one notification lowers the unread count", async () => {
  const first = addNote("member", "First note");
  addNote("member", "Second note");
  addNote("member", "Already read", true);
  const before = await request("GET", "/api/notifications/unread", { token: "member" });
  assert.equal(before.data.unread, 2);
  const marked = await request("POST", "/api/notifications/read", { token: "member", body: { id: first } });
  assert.equal(marked.status, 200);
  const after = await request("GET", "/api/notifications/unread", { token: "member" });
  assert.equal(after.data.unread, 1);
  const list = await request("GET", "/api/notifications", { token: "member" });
  assert.equal(list.data.items.find((item) => item.id === first).read_at != null, true);
  assert.equal(list.data.items.filter((item) => !item.read_at).length, 1);
});

test("mark all as read clears the unread count", async () => {
  for (let index = 0; index < 10; index += 1) addNote("member", `Extra ${index}`);
  const many = await request("GET", "/api/notifications/unread", { token: "member" });
  assert.ok(many.data.unread > 9);
  assert.equal(unreadBadge(many.data.unread), "9+");
  const marked = await request("POST", "/api/notifications/read", { token: "member", body: {} });
  assert.equal(marked.status, 200);
  const cleared = await request("GET", "/api/notifications/unread", { token: "member" });
  assert.equal(cleared.data.unread, 0);
  const quiet = await request("GET", "/api/notifications/unread", { token: "quiet" });
  assert.equal(quiet.data.unread, 0);
});
