import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb } = await import("../db.js");

const users = {
  member: { uid: "member-1", email: "member@example.com", name: "Member One", picture: "" },
  admin: { uid: "admin-1", email: "admin@example.com", name: "Admin One", picture: "" },
  master: { uid: "master-1", email: "master@example.com", name: "Master", picture: "" },
  young: { uid: "young-1", email: "young@example.com", name: "Young", picture: "" },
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

test("daily commit locks for 24 hours and keeps the streak", async () => {
  const first = await request("POST", "/daily-commit", { token: "member" });
  assert.equal(first.status, 200);
  assert.equal(first.data.streak_current, 1);
  assert.equal(first.data.can_commit, false);
  const second = await request("POST", "/daily-commit", { token: "member" });
  assert.equal(second.status, 409);
  assert.ok(second.data.next_available_at);
  const status = await request("GET", "/daily-commit/status", { token: "member" });
  assert.equal(status.data.can_commit, false);
  assert.equal(status.data.streak_current, 1);
  assert.ok(status.data.server_now);
});

test("members cannot post admin videos or hymns", async () => {
  await request("GET", "/api/me", { token: "member" });
  const video = await request("POST", "/api/videos", { token: "member", body: { youtube_url: "https://youtu.be/dQw4w9WgXcQ" } });
  assert.equal(video.status, 403);
  const hymn = await request("POST", "/api/hymns", { token: "member", body: { title: "Hymn" } });
  assert.equal(hymn.status, 403);
  const event = await request("POST", "/api/events", { token: "member", body: { title: "Service" } });
  assert.equal(event.status, 403);
});

test("admin youtube video is one shared post", async () => {
  await request("GET", "/api/me", { token: "admin" });
  getDb().prepare("UPDATE users SET role = 'admin' WHERE id = ?").run("admin-1");
  const created = await request("POST", "/api/videos", {
    token: "admin",
    body: { youtube_url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", body: "Sunday clip" },
  });
  assert.equal(created.status, 201);
  const videos = await request("GET", "/api/posts?category=video");
  const posts = await request("GET", "/api/posts");
  assert.equal(videos.data.posts[0].id, created.data.post.id);
  assert.ok(posts.data.posts.some((post) => post.id === created.data.post.id));
  const report = await request("POST", "/api/reports", {
    token: "member",
    body: { target_type: "post", target_id: created.data.post.id, reason: "spam" },
  });
  assert.equal(report.status, 403);
});

test("ten reports hide a member post and only master can delete", async () => {
  await request("POST", "/api/terms", { token: "member" });
  const created = await request("POST", "/api/posts", { token: "member", body: { body: "Please pray" } });
  assert.equal(created.status, 201);
  const postId = created.data.post.id;
  getDb().prepare("UPDATE users SET created_at = ? WHERE id = ?").run("2020-01-01T00:00:00.000Z", "member-1");

  for (let i = 0; i < 10; i += 1) {
    const uid = `reporter-${i}`;
    users[uid] = { uid, email: `${uid}@example.com`, name: uid, picture: "" };
    await request("GET", "/api/me", { token: uid });
    getDb().prepare("UPDATE users SET created_at = ? WHERE id = ?").run("2020-01-01T00:00:00.000Z", uid);
    const report = await request("POST", "/api/reports", {
      token: uid,
      body: { target_type: "post", target_id: postId, reason: "spam" },
    });
    assert.equal(report.status, 200);
  }

  const hidden = await request("GET", `/api/posts/${postId}`);
  assert.equal(hidden.status, 404);
  const adminView = await request("GET", `/api/posts/${postId}`, { token: "admin" });
  assert.equal(adminView.status, 200);
  assert.equal(adminView.data.post.status, "hidden");

  const restored = await request("POST", "/api/admin/restore", {
    token: "admin",
    body: { target_type: "post", target_id: postId },
  });
  assert.equal(restored.status, 200);
  const visible = await request("GET", `/api/posts/${postId}`);
  assert.equal(visible.status, 200);

  const adminDelete = await request("POST", "/api/admin/delete", {
    token: "admin",
    body: { target_type: "post", target_id: postId },
  });
  assert.equal(adminDelete.status, 403);
  const masterDelete = await request("POST", "/api/admin/delete", {
    token: "master",
    body: { target_type: "post", target_id: postId },
  });
  assert.equal(masterDelete.status, 200);
});

test("love on a video can feature it", async () => {
  const videos = await request("GET", "/api/posts?category=video");
  const videoId = videos.data.posts[0].id;
  const love = await request("POST", "/api/reactions", {
    token: "member",
    body: { target_type: "post", target_id: videoId, kind: "love" },
  });
  assert.equal(love.status, 200);
  assert.equal(love.data.loves, 1);
  const featured = await request("GET", "/api/featured");
  assert.equal(featured.data.video.id, videoId);
  assert.equal(featured.data.photo, null);
});

test("contact cooldown and no email in responses", async () => {
  const first = await request("POST", "/api/contact", {
    token: "member",
    body: { subject: "Hello", message: "Please pray with us" },
  });
  assert.equal(first.status, 200);
  assert.equal(JSON.stringify(first.data).includes("@"), false);
  const second = await request("POST", "/api/contact", {
    token: "member",
    body: { subject: "Hello", message: "Again" },
  });
  assert.equal(second.status, 409);
});

test("uploads stay unavailable when storage provider is none", async () => {
  const config = await request("GET", "/api/config");
  assert.equal(config.data.uploads_enabled, false);
  assert.match(config.data.upload_message, /available soon/);
  const presign = await request("POST", "/api/media/presign", {
    token: "member",
    body: { kind: "photo", content_type: "image/jpeg", size: 1000 },
  });
  assert.equal(presign.status, 503);
});

test("home news feed shows admin announcements and events only", async () => {
  await request("GET", "/api/me", { token: "member" });
  await request("GET", "/api/me", { token: "admin" });
  await request("GET", "/api/me", { token: "master" });
  getDb().prepare("UPDATE users SET role = 'admin' WHERE id = ?").run("admin-1");

  const memberPost = await request("POST", "/api/posts", { token: "member", body: { body: "Member post must stay off Home" } });
  assert.equal(memberPost.status, 201);
  const hymn = await request("POST", "/api/hymns", { token: "admin", body: { title: "Hymn post", media_url: "https://example.com/hymn.mp3" } });
  assert.equal(hymn.status, 201);

  const blocked = await request("POST", "/api/announcements", { token: "member", body: { title: "Nope", body: "Member" } });
  assert.equal(blocked.status, 403);

  const created = await request("POST", "/api/announcements", {
    token: "admin",
    body: { title: "Service change", body: "The evening service starts at 5.", youtube_url: "https://youtu.be/dQw4w9WgXcQ" },
  });
  assert.equal(created.status, 201);
  const photo = await request("POST", "/api/announcements", {
    token: "admin",
    body: { title: "Photo note", body: "See the hall", media_type: "photo", media_url: "https://example.com/hall.jpg" },
  });
  assert.equal(photo.status, 503);
  assert.match(photo.data.error, /available soon/);

  const event = await request("POST", "/api/events", { token: "admin", body: { title: "Harvest", body: "Bring fruit", starts_at: "2026-12-25" } });
  assert.equal(event.status, 201);

  const feed = await request("GET", "/api/news?limit=5");
  assert.equal(feed.status, 200);
  assert.ok(feed.data.items.some((item) => item.kind === "announcement" && item.title === "Service change"));
  assert.ok(feed.data.items.some((item) => item.kind === "event" && item.title === "Harvest" && item.event_date === "2026-12-25"));
  assert.equal(feed.data.items.some((item) => item.kind === "post" || String(item.body || "").includes("Member post")), false);
  assert.equal(JSON.stringify(feed.data).includes("@"), false);

  const detail = await request("GET", `/api/announcements/${created.data.id}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.data.announcement.youtube_id, "dQw4w9WgXcQ");

  const hidden = await request("PATCH", `/api/announcements/${created.data.id}`, { token: "admin", body: { status: "hidden", pinned: true } });
  assert.equal(hidden.status, 200);
  const publicList = await request("GET", "/api/announcements");
  assert.equal(publicList.data.announcements.some((item) => item.id === created.data.id), false);

  const memberDelete = await request("DELETE", `/api/announcements/${created.data.id}`, { token: "admin" });
  assert.equal(memberDelete.status, 403);
  const removed = await request("DELETE", `/api/announcements/${created.data.id}`, { token: "master" });
  assert.equal(removed.status, 200);

  const actions = getDb().prepare("SELECT action FROM audit_log WHERE target = ?").all(created.data.id).map((row) => row.action);
  assert.ok(actions.includes("create_announcement"));
  assert.ok(actions.includes("hide_announcement"));
  assert.ok(actions.includes("pin_announcement"));
  assert.ok(actions.includes("delete_announcement"));
});
