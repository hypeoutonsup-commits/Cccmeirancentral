import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-batch1-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";
process.env.AUTH_SIGNUP_FLOW_ENABLED = "true";
process.env.WORLDWIDE_SKIP_FETCH = "1";

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb, databasePath } = await import("../db.js");
const { grantWelcomeGift } = await import("../gifts.js");
const { purgeExpiredDeletedAccounts } = await import("../account-state.js");
const backups = await import("../backups.js");

const people = {
  master: { uid: "master", email: "master@example.com", name: "Master", picture: "" },
  admin: { uid: "admin", email: "admin@example.com", name: "Admin", picture: "" },
  member: { uid: "member", email: "member@example.com", name: "Member", picture: "" },
  newbie: { uid: "newbie", email: "newbie@example.com", name: "New Person", picture: "" },
  gone: { uid: "gone", email: "gone@example.com", name: "Gone", picture: "" },
  late: { uid: "late", email: "late@example.com", name: "Late", picture: "" },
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

before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  await request("POST", "/api/signup", { token: "master" });
  await request("POST", "/api/signup", { token: "admin" });
  await request("POST", "/api/signup", { token: "member" });
  getDb().prepare("UPDATE users SET role = 'admin', terms_accepted_at = ?, onboarding_completed_at = ? WHERE id = 'admin'").run(new Date().toISOString(), new Date().toISOString());
  getDb().prepare("UPDATE users SET terms_accepted_at = ?, onboarding_completed_at = ? WHERE id IN ('master', 'member')").run(new Date().toISOString(), new Date().toISOString());
});

after(async () => {
  await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
});

test("the old tagline is empty for members and stays editable in admin", async () => {
  const config = await request("GET", "/api/config");
  assert.equal(config.data.tagline, "");
  const home = fs.readFileSync(path.join(root, "src/pages/HomePage.jsx"), "utf8");
  const login = fs.readFileSync(path.join(root, "src/pages/LoginPage.jsx"), "utf8");
  assert.match(home, /brand\.tagline \?/);
  assert.match(login, /Continue with Google/);
  assert.doesNotMatch(login, />Log in</);
  assert.doesNotMatch(login, />Sign up</);
  const saved = await request("POST", "/api/admin/church-information", { token: "master", body: { tagline: "" } });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.tagline, "");
});

test("a new Google account is sent to sign-up and an existing member goes straight in", async () => {
  const fresh = await request("GET", "/api/me", { token: "newbie" });
  assert.equal(fresh.status, 200);
  assert.equal(fresh.data.needs_signup, true);
  assert.equal(JSON.stringify(fresh.data).includes("No account found"), false);
  const blocked = await request("GET", "/api/posts", { token: "newbie" });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.data.needs_signup, true);
  const created = await request("POST", "/api/signup", { token: "newbie" });
  assert.equal(created.status, 200);
  const after = await request("GET", "/api/me", { token: "newbie" });
  assert.equal(after.data.needs_signup, undefined);
  assert.equal(after.data.onboarding_completed, false);
  const existing = await request("GET", "/api/me", { token: "member" });
  assert.equal(existing.status, 200);
  assert.equal(existing.data.id, "member");
  assert.equal(existing.data.onboarding_completed, true);
});

test("deleted accounts hide content, restore inside 30 days, and stay hidden after 30 days", async () => {
  await request("POST", "/api/signup", { token: "gone" });
  getDb().prepare("UPDATE users SET terms_accepted_at = ?, onboarding_completed_at = ? WHERE id = 'gone'").run(new Date().toISOString(), new Date().toISOString());
  const post = await request("POST", "/api/posts", { token: "gone", body: { body: "Gone post" } });
  assert.equal(post.status, 201);
  const reply = await request("POST", "/api/replies", { token: "member", body: { post_id: post.data.post.id, body: "Still here" } });
  assert.equal(reply.status, 201);
  const deleted = await request("POST", "/api/account/delete", { token: "gone" });
  assert.equal(deleted.status, 200);
  const kept = getDb().prepare("SELECT display_name, deleted_at FROM users WHERE id = 'gone'").get();
  assert.equal(kept.display_name, "Gone");
  assert.ok(kept.deleted_at);

  const feed = await request("GET", "/api/posts", { token: "member" });
  assert.equal(feed.data.posts.some((item) => item.id === post.data.post.id), false);
  const detail = await request("GET", `/api/posts/${post.data.post.id}`, { token: "member" });
  assert.equal(detail.status, 200);
  assert.equal(detail.data.post.body, "This post is unavailable");
  assert.equal(detail.data.replies.some((item) => item.body === "Still here"), true);

  const again = await request("GET", "/api/me", { token: "gone" });
  assert.equal(again.status, 200);
  assert.equal(again.data.restore_available, true);
  const restored = await request("POST", "/api/account/restore", { token: "gone" });
  assert.equal(restored.status, 200);
  assert.equal(getDb().prepare("SELECT deleted_at FROM users WHERE id = 'gone'").get().deleted_at, null);
  const visible = await request("GET", "/api/posts", { token: "member" });
  assert.equal(visible.data.posts.some((item) => item.id === post.data.post.id), true);

  await request("POST", "/api/account/delete", { token: "gone" });
  const old = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString();
  getDb().prepare("UPDATE users SET deleted_at = ? WHERE id = 'gone'").run(old);
  const expired = await request("GET", "/api/me", { token: "gone" });
  assert.equal(expired.data.needs_signup, true);
  assert.equal(expired.data.restore_available, undefined);
  const refused = await request("POST", "/api/account/restore", { token: "gone" });
  assert.equal(refused.status, 409);
  purgeExpiredDeletedAccounts();
  const purged = getDb().prepare("SELECT display_name, email, purged_at FROM users WHERE id = 'gone'").get();
  assert.equal(purged.display_name, "Deleted member");
  assert.equal(purged.email, "");
  assert.ok(purged.purged_at);
  const log = getDb().prepare("SELECT action FROM audit_log WHERE action = 'purge_deleted_account' AND target = 'gone'").get();
  assert.ok(log);
});

test("the welcome gift is claimed once per Google account", async () => {
  await request("POST", "/api/signup", { token: "late" });
  const first = grantWelcomeGift("late");
  assert.equal(typeof first.granted, "boolean");
  getDb().prepare("UPDATE users SET welcome_gift_closed = 0, premium_until = NULL, gift_until = NULL WHERE id = 'late'").run();
  const second = grantWelcomeGift("late");
  assert.equal(second.granted, false);
  const claim = getDb().prepare("SELECT firebase_uid FROM welcome_gift_claims WHERE firebase_uid = 'late'").get();
  assert.equal(claim.firebase_uid, "late");
});

test("the home feed shows admin posts and community still shows member posts", async () => {
  const memberPost = await request("POST", "/api/posts", { token: "member", body: { body: "Community only" } });
  assert.equal(memberPost.status, 201);
  const adminPost = await request("POST", "/api/posts", { token: "admin", body: { body: "Admin notice" } });
  assert.equal(adminPost.status, 201);
  const news = await request("GET", "/api/news?limit=50", { token: "member" });
  assert.equal(news.data.items.some((item) => String(item.body || "").includes("Admin notice")), true);
  assert.equal(news.data.items.some((item) => String(item.body || "").includes("Community only")), false);
  const community = await request("GET", "/api/posts?limit=20", { token: "member" });
  assert.equal(community.data.posts.some((item) => item.id === memberPost.data.post.id), true);

  await request("POST", "/api/signup", { token: "gone" });
  getDb().prepare("UPDATE users SET deleted_at = ? WHERE id = 'admin'").run(new Date().toISOString());
  const hidden = await request("GET", "/api/news?limit=50", { token: "member" });
  assert.equal(hidden.data.items.some((item) => String(item.body || "").includes("Admin notice")), false);
  getDb().prepare("UPDATE users SET deleted_at = NULL WHERE id = 'admin'").run();
});

test("master admin can restore a deleted member and the action is logged", async () => {
  getDb().prepare("UPDATE users SET deleted_at = ? WHERE id = 'member'").run(new Date().toISOString());
  const denied = await request("POST", "/api/admin/members/restore", { token: "admin", body: { user_id: "member" } });
  assert.equal(denied.status, 403);
  const listed = await request("GET", "/api/admin/members", { token: "master" });
  const row = listed.data.members.find((item) => item.id === "member");
  assert.equal(row.deleted, true);
  assert.ok(row.deleted_at);
  const restored = await request("POST", "/api/admin/members/restore", { token: "master", body: { user_id: "member" } });
  assert.equal(restored.status, 200);
  assert.equal(getDb().prepare("SELECT deleted_at FROM users WHERE id = 'member'").get().deleted_at, null);
  assert.ok(getDb().prepare("SELECT action FROM audit_log WHERE action = 'restore_account' AND target = 'member'").get());
});

test("backups report storage and an off-site copy, and startup keeps existing rows", async () => {
  await import("../backups.js");
  const listed = await request("GET", "/api/admin/backups", { token: "master" });
  assert.equal(listed.status, 200);
  assert.equal(listed.data.storage_label, "Storage: NOT persistent");
  assert.equal(listed.data.offsite_label, "Off-site copy: not configured");
  const copy = await backups.copyBackupOffsite("missing.sqlite");
  assert.equal(copy.status, "not configured");

  const marker = `keep-${Date.now()}`;
  getDb().prepare("INSERT INTO users (id, email, display_name, role, created_at) VALUES (?, '', ?, 'member', ?)").run(marker, marker, new Date().toISOString());
  const file = databasePath();
  const again = spawnSync(process.execPath, ["--experimental-sqlite", "--input-type=module", "-e", `
    const { getDb } = await import("./db.js");
    const row = getDb().prepare("SELECT id FROM users WHERE id = ?").get(${JSON.stringify(marker)});
    console.log(row ? row.id : "missing");
  `], { cwd: root, env: { ...process.env, SQLITE_PATH: file }, encoding: "utf8" });
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, new RegExp(marker));

  const other = path.join(dir, "staging.sqlite");
  const isolated = spawnSync(process.execPath, ["--experimental-sqlite", "--input-type=module", "-e", `
    const { getDb } = await import("./db.js");
    console.log(getDb().prepare("SELECT id FROM users WHERE id = ?").get(${JSON.stringify(marker)}) ? "shared" : "separate");
  `], { cwd: root, env: { ...process.env, SQLITE_PATH: other, DATABASE_PATH: "" }, encoding: "utf8" });
  assert.equal(isolated.status, 0, isolated.stderr);
  assert.match(isolated.stdout, /separate/);
  const check = new DatabaseSync(file, { readOnly: true });
  assert.equal(check.prepare("SELECT id FROM users WHERE id = ?").get(marker).id, marker);
  check.close();
});
