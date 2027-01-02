import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish2-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";
process.env.PREMIUM_PAYMENTS_ENABLED = "false";
process.env.AUTH_SIGNUP_FLOW_ENABLED = "false";
process.env.PAYSTACK_SECRET_KEY = "test-secret";

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb } = await import("../db.js");
const { createBirthdayDrafts } = await import("../part2.js");

const users = {
  member: { uid: "member-1", email: "member@example.com", name: "Member One", picture: "" },
  other: { uid: "other-1", email: "other@example.com", name: "Other One", picture: "" },
  admin: { uid: "admin-1", email: "admin@example.com", name: "Admin One", picture: "" },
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

const ALL_PERMISSIONS = ["events", "announcements", "videos", "hymns", "needs", "contests", "reports", "home_content", "about", "sponsors", "birthdays", "suspend"];

function grantAdmin(id, email) {
  getDb().prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(id);
  const now = new Date().toISOString();
  for (const permission of ["_pending", ...ALL_PERMISSIONS]) {
    getDb()
      .prepare("INSERT OR REPLACE INTO admin_permissions (email, user_id, permission, granted_by, granted_at) VALUES (?, ?, ?, 'test', ?)")
      .run(email, id, permission, now);
  }
}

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
            ...headers,
          },
          body: body ? JSON.stringify(body) : undefined,
        });
        const text = await response.text();
        let data = {};
        try { data = JSON.parse(text); } catch { data = { text }; }
        resolve({ status: response.status, data, headers: response.headers });
      } catch (error) {
        reject(error);
      } finally {
        server.close();
      }
    });
  });
}

test("admin hymn is one shared post and download rules hold", async () => {
  await request("GET", "/api/me", { token: "admin" });
  grantAdmin("admin-1", "admin@example.com");
  const created = await request("POST", "/api/hymns", {
    token: "admin",
    body: { title: "Great is Thy faithfulness", media_url: "https://example.com/hymn.mp3", media_type: "audio" },
  });
  assert.equal(created.status, 201);
  const hymns = await request("GET", "/api/hymns", { token: "member" });
  const posts = await request("GET", "/api/posts", { token: "member" });
  assert.equal(hymns.data.hymns[0].id, created.data.id);
  assert.ok(posts.data.posts.some((post) => post.id === created.data.id && post.category === "hymn"));

  await request("GET", "/api/me", { token: "member" });
  const allowed = await request("GET", `/media/${created.data.id}/download`, { token: "member" });
  assert.equal(allowed.status, 200);
  assert.ok(allowed.data.url);

  await request("POST", "/api/terms", { token: "member" });
  getDb().prepare(
    `INSERT INTO posts (id, author_id, author_name, category, body, media_type, media_url, status, created_at)
     VALUES ('member-file', 'member-1', 'Member One', 'general', 'Mine', 'photo', 'https://example.com/mine.jpg', 'visible', ?)`
  ).run(new Date().toISOString());
  await request("GET", "/api/me", { token: "other" });
  const denied = await request("GET", "/media/member-file/download", { token: "other" });
  assert.equal(denied.status, 403);
  const own = await request("GET", "/media/member-file/download", { token: "member" });
  assert.equal(own.status, 200);
});

test("upload limit is enforced and premium raises it", async () => {
  await request("GET", "/api/me", { token: "member" });
  await request("POST", "/api/terms", { token: "member" });
  const stamp = new Date().toISOString();
  for (let i = 0; i < 30; i += 1) {
    getDb().prepare(
      `INSERT INTO posts (id, author_id, author_name, category, body, media_type, media_url, status, created_at)
       VALUES (?, 'member-1', 'Member One', 'general', 'photo', 'photo', 'https://example.com/p.jpg', 'visible', ?)`
    ).run(`photo-${i}`, stamp);
  }
  const blocked = await request("POST", "/api/posts", {
    token: "member",
    body: { body: "one more", media_type: "photo", media_url: "https://example.com/p.jpg" },
  });
  assert.equal(blocked.status, 403);
  assert.match(blocked.data.error, /Premium/);

  await request("GET", "/api/me", { token: "master" });
  const grant = await request("POST", "/api/admin/premium", { token: "master", body: { user_id: "member-1" } });
  assert.equal(grant.status, 200);
  const allowance = await request("GET", "/api/allowance", { token: "member" });
  assert.equal(allowance.data.photo.allowed, true);
  assert.equal(allowance.data.photo.limit, 100);
});

test("sponsor placement is once per day and hidden for new or premium members", async () => {
  await request("GET", "/api/me", { token: "admin" });
  grantAdmin("admin-1", "admin@example.com");
  await request("POST", "/api/admin/sponsors", {
    token: "admin",
    body: { category_confirmed: true, title: "Parish friend", kind: "video", media_url: "https://example.com/sponsor.mp4", link_url: "https://example.com" },
  });
  await request("GET", "/api/me", { token: "member" });
  getDb().prepare("UPDATE users SET created_at = ?, first_login_at = ?, premium_until = NULL WHERE id = 'member-1'").run("2020-01-01T00:00:00.000Z", "2020-01-01T00:00:00.000Z");
  const first = await request("POST", "/api/sponsors/placement", { token: "member", body: { placement: "community" } });
  assert.equal(first.status, 200);
  assert.ok(first.data.sponsor);
  const second = await request("POST", "/api/sponsors/placement", { token: "member", body: { placement: "community" } });
  assert.equal(second.data.sponsor, null);
  const videos = await request("POST", "/api/sponsors/placement", { token: "member", body: { placement: "videos" } });
  assert.ok(videos.data.sponsor);

  await request("GET", "/api/me", { token: "other" });
  const fresh = await request("POST", "/api/sponsors/placement", { token: "other", body: { placement: "community" } });
  assert.equal(fresh.data.sponsor, null);

  await request("POST", "/api/admin/premium", { token: "master", body: { user_id: "member-1" } });
  getDb().prepare("DELETE FROM sponsor_views WHERE user_id = 'member-1'").run();
  const premium = await request("POST", "/api/sponsors/placement", { token: "member", body: { placement: "community" } });
  assert.equal(premium.data.sponsor, null);
});

test("payments off stays safe and webhook rejects a bad signature", async () => {
  await request("GET", "/api/me", { token: "member" });
  const sub = await request("POST", "/api/premium/subscribe", { token: "member" });
  assert.equal(sub.data.coming_soon, true);
  const bad = await request("POST", "/api/paystack/webhook", {
    body: { event: "charge.success", data: { reference: "ref-1" } },
    headers: { "x-paystack-signature": "nope" },
  });
  assert.equal(bad.status, 401);
});

test("fund progress uses raised amount and target", async () => {
  await request("GET", "/api/me", { token: "admin" });
  grantAdmin("admin-1", "admin@example.com");
  getDb().prepare(
    `INSERT INTO needs (id, title, description, goal, raised, created_by, created_at, target_amount, raised_amount, pinned)
     VALUES ('need-1', 'Hosting and Media Fund', 'Keep the site running', '10000', 0, 'admin-1', ?, 10000, 2500, 1)`
  ).run(new Date().toISOString());
  const needs = await request("GET", "/api/needs", { token: "member" });
  assert.equal(needs.data.fund.percent, 25);
  assert.equal(needs.data.fund.raised, 2500);
  assert.equal(needs.data.fund.goal_reached, false);
});

test("birthday drafts use different approved verses and stay unpublished", async () => {
  await request("GET", "/api/me", { token: "member" });
  await request("GET", "/api/me", { token: "other" });
  getDb().prepare("UPDATE verse_bank SET approved = 1").run();
  getDb().prepare("UPDATE wish_templates SET approved = 1").run();
  getDb().prepare("UPDATE users SET birth_month = 4, birth_day = 2, birthday_share_consent = 1, display_name = 'Ada Member' WHERE id = 'member-1'").run();
  getDb().prepare("UPDATE users SET birth_month = 4, birth_day = 2, birthday_share_consent = 1, display_name = 'Bola Other' WHERE id = 'other-1'").run();
  const drafts = createBirthdayDrafts({ year: 2026, month: 4, day: 2, hour: 5, minute: 0 });
  assert.equal(drafts.length, 2);
  assert.notEqual(drafts[0].verse_id, drafts[1].verse_id);
  assert.notEqual(drafts[0].wish_id, drafts[1].wish_id);
  const posts = await request("GET", "/api/posts", { token: "member" });
  assert.equal(posts.data.posts.some((post) => String(post.body).includes("Happy birthday")), false);
});

test("terms, block, and account deletion", async () => {
  users.fresh = { uid: "fresh-1", email: "fresh@example.com", name: "Fresh Member", picture: "" };
  await request("GET", "/api/me", { token: "fresh" });
  const before = await request("POST", "/api/posts", { token: "fresh", body: { body: "Hello" } });
  assert.equal(before.status, 403);
  await request("POST", "/api/terms", { token: "fresh" });
  const created = await request("POST", "/api/posts", { token: "fresh", body: { body: "Hello parish" } });
  assert.equal(created.status, 201);
  await request("GET", "/api/me", { token: "other" });
  await request("POST", "/api/blocks", { token: "other", body: { user_id: "fresh-1" } });
  const feed = await request("GET", "/api/posts", { token: "other" });
  assert.equal(feed.data.posts.some((post) => post.id === created.data.post.id), false);
  const deleted = await request("POST", "/api/account/delete", { token: "fresh" });
  assert.equal(deleted.status, 200);
  const after = getDb().prepare("SELECT display_name, email, birth_month, deleted_at FROM users WHERE id = 'fresh-1'").get();
  assert.equal(after.display_name, "Fresh Member");
  assert.equal(after.email, "fresh@example.com");
  assert.ok(after.deleted_at);
  assert.equal(after.birth_month, null);
});

test("audio uploads count toward the monthly video allowance", async () => {
  await request("GET", "/api/me", { token: "other" });
  await request("POST", "/api/terms", { token: "other" });
  const stamp = new Date().toISOString();
  for (let i = 0; i < 5; i += 1) {
    getDb().prepare(
      `INSERT INTO posts (id, author_id, author_name, category, body, media_type, media_url, status, created_at)
       VALUES (?, 'other-1', 'Other One', 'general', 'clip', 'audio', 'https://example.com/a.mp3', 'visible', ?)`
    ).run(`audio-${i}`, stamp);
  }
  const blocked = await request("POST", "/api/posts", {
    token: "other",
    body: { body: "one more audio", media_type: "audio", media_url: "https://example.com/a.mp3" },
  });
  assert.equal(blocked.status, 403);
  assert.match(blocked.data.error, /Premium/);
});

test("signup flag stays off and config does not enable payments", async () => {
  const config = await request("GET", "/api/config");
  assert.equal(config.data.auth_signup_flow_enabled, false);
  assert.equal(config.data.premium_payments_enabled, false);
  const signup = await request("POST", "/api/signup", { token: "member" });
  assert.equal(signup.status, 404);
});
