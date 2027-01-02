import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { activityLabel, compactCount } from "../src/compactCount.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-batch3-activity-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";
process.env.WORLDWIDE_SKIP_FETCH = "1";

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb } = await import("../db.js");
const { popularScore } = await import("../post-activity.js");

const people = {
  master: { uid: "master", email: "master@example.com", name: "Master", picture: "" },
  member: { uid: "member", email: "member@example.com", name: "Ada", picture: "" },
  second: { uid: "second", email: "second@example.com", name: "Bola", picture: "" },
  gone: { uid: "gone", email: "gone@example.com", name: "Gone", picture: "" },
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

function addPost(id, authorId, createdAt, status = "visible") {
  getDb().prepare(`INSERT INTO posts (id, author_id, author_name, category, title, body, media_type, status, created_at)
    VALUES (?, ?, ?, 'general', ?, 'A kind word', 'none', ?, ?)`).run(id, authorId, authorId, id, status, createdAt);
}

before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const token of Object.keys(people)) {
    await request("GET", "/api/me", { token });
    getDb().prepare("UPDATE users SET terms_accepted_at = ?, onboarding_completed_at = ? WHERE id = ?")
      .run(new Date().toISOString(), new Date().toISOString(), token);
  }
});

after(async () => {
  await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
});

test("counts use 999, 1.2K and 3.4M and the activity label", () => {
  assert.equal(compactCount(999), "999");
  assert.equal(compactCount(1200), "1.2K");
  assert.equal(compactCount(3400000), "3.4M");
  assert.equal(activityLabel({ amens: 12, comments: 3, views: 240 }), "12 Amens, 3 comments, 240 views");
});

test("a view is counted once per member", async () => {
  const now = new Date().toISOString();
  addPost("view-post", "master", now);
  const first = await request("POST", "/api/posts/view-post/view", { token: "member", body: {} });
  const again = await request("POST", "/api/posts/view-post/view", { token: "member", body: {} });
  const other = await request("POST", "/api/posts/view-post/view", { token: "second", body: {} });
  assert.equal(first.status, 200);
  assert.equal(first.data.views, 1);
  assert.equal(again.data.views, 1);
  assert.equal(other.data.views, 2);
  const post = await request("GET", "/api/posts/view-post", { token: "member" });
  assert.equal(post.data.post.views, 2);
  assert.equal(post.data.post.likes, 0);
});

test("Popular ranks recent posts and leaves out old, deleted and hidden authors", async () => {
  const recent = new Date().toISOString();
  const older = new Date(Date.now() - 3 * 36e5).toISOString();
  const stale = new Date(Date.now() - 50 * 36e5).toISOString();
  addPost("rank-high", "member", recent);
  addPost("rank-low", "second", older);
  addPost("rank-stale", "master", stale);
  addPost("rank-deleted", "gone", recent);
  addPost("rank-hidden", "quiet", recent);
  getDb().prepare("UPDATE users SET deleted_at = ? WHERE id = 'gone'").run(recent);
  getDb().prepare("UPDATE users SET suspended_at = ? WHERE id = 'quiet'").run(recent);
  getDb().prepare("INSERT INTO replies (id, post_id, author_id, author_name, body, status, created_at) VALUES ('r1', 'rank-high', 'second', 'Bola', 'Amen', 'visible', ?)").run(recent);
  getDb().prepare("INSERT INTO replies (id, post_id, author_id, author_name, body, status, created_at) VALUES ('r2', 'rank-high', 'master', 'Master', 'Thank you', 'visible', ?)").run(recent);
  await request("POST", "/api/posts/rank-low/view", { token: "member", body: {} });
  await request("POST", "/api/reactions", { token: "member", body: { target_type: "post", target_id: "rank-stale", kind: "like" } });

  const high = getDb().prepare("SELECT * FROM posts WHERE id = 'rank-high'").get();
  const low = getDb().prepare("SELECT * FROM posts WHERE id = 'rank-low'").get();
  assert.ok(popularScore(high) > popularScore(low));

  const popular = await request("GET", "/api/posts/popular", { token: "member" });
  assert.equal(popular.status, 200);
  const ids = popular.data.posts.map((post) => post.id);
  assert.ok(ids.indexOf("rank-high") < ids.indexOf("rank-low"));
  assert.equal(ids.includes("rank-stale"), false);
  assert.equal(ids.includes("rank-deleted"), false);
  assert.equal(ids.includes("rank-hidden"), false);
  assert.equal(popular.data.posts.find((post) => post.id === "rank-high").replies, 2);
});

test("existing Amen counts stay and the Amen list names the members", async () => {
  const now = new Date().toISOString();
  addPost("amen-post", "master", now);
  await request("POST", "/api/reactions", { token: "member", body: { target_type: "post", target_id: "amen-post", kind: "like" } });
  await request("POST", "/api/reactions", { token: "second", body: { target_type: "post", target_id: "amen-post", kind: "love" } });
  const post = await request("GET", "/api/posts/amen-post", { token: "member" });
  assert.equal(post.data.post.likes, 1);
  assert.equal(post.data.post.loves, 1);
  const amens = await request("GET", "/api/posts/amen-post/amens", { token: "member" });
  assert.deepEqual(amens.data.people, ["Ada"]);
});

test("the admin switch hides counts and Community shows the activity row", async () => {
  const off = await request("POST", "/api/admin/church-information", { token: "master", body: { show_activity_counts: false } });
  assert.equal(off.status, 200);
  assert.equal(off.data.show_activity_counts, false);
  const config = await request("GET", "/api/config");
  assert.equal(config.data.show_activity_counts, false);
  const on = await request("POST", "/api/admin/church-information", { token: "master", body: { show_activity_counts: true } });
  assert.equal(on.data.show_activity_counts, true);

  const card = fs.readFileSync(path.join(root, "src/components/PostCard.jsx"), "utf8");
  const community = fs.readFileSync(path.join(root, "src/pages/CommunityPage.jsx"), "utf8");
  const admin = fs.readFileSync(path.join(root, "src/components/AdminDiscovery.jsx"), "utf8");
  assert.match(card, /Comments/);
  assert.match(card, /Post activity/);
  assert.match(card, /activityLabel/);
  assert.match(card, /1000/);
  assert.match(community, /"Popular"/);
  assert.match(community, /\/api\/posts\/popular/);
  assert.match(admin, /Show activity counts/);
});
