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

test("admin message is one shared post and rejects other file types", async () => {
  await request("GET", "/api/me", { token: "admin" });
  grantAdmin("admin-1", "admin@example.com");
  const rejected = await request("POST", "/api/videos", {
    token: "admin",
    body: { youtube_url: "https://vimeo.com/123456", title: "Sunday clip", body: "Sunday clip" },
  });
  assert.equal(rejected.status, 400);
  const photo = await request("POST", "/api/videos", {
    token: "admin",
    body: { media_type: "photo", media_url: "https://example.com/clip.jpg", body: "Not a message" },
  });
  assert.equal(photo.status, 400);
  getDb().prepare(
    `INSERT INTO posts (id, author_id, author_name, category, body, media_type, media_url, status, created_at)
     VALUES ('message-1', 'admin-1', 'Admin One', 'video', 'Sunday clip', 'video', 'https://example.com/clip.mp4', 'visible', ?)`
  ).run(new Date().toISOString());
  const videos = await request("GET", "/api/posts?category=video", { token: "member" });
  const posts = await request("GET", "/api/posts", { token: "member" });
  assert.equal(videos.data.posts[0].id, "message-1");
  assert.ok(posts.data.posts.some((post) => post.id === "message-1"));
  assert.equal(videos.data.posts[0].media_url, "/media/message-1/view");
  const report = await request("POST", "/api/reports", {
    token: "member",
    body: { target_type: "post", target_id: "message-1", reason: "spam" },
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

  const loggedOut = await request("GET", `/api/posts/${postId}`);
  assert.equal(loggedOut.status, 401);
  const hidden = await request("GET", `/api/posts/${postId}`, { token: "member" });
  assert.equal(hidden.status, 404);
  const adminView = await request("GET", `/api/posts/${postId}`, { token: "admin" });
  assert.equal(adminView.status, 200);
  assert.equal(adminView.data.post.status, "hidden");

  const restored = await request("POST", "/api/admin/restore", {
    token: "admin",
    body: { target_type: "post", target_id: postId },
  });
  assert.equal(restored.status, 200);
  const visible = await request("GET", `/api/posts/${postId}`, { token: "member" });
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

test("love on a community video can feature it and message posts are never featured", async () => {
  getDb().prepare(
    `INSERT INTO posts (id, author_id, author_name, category, body, media_type, media_url, status, created_at)
     VALUES ('community-video', 'member-1', 'Member One', 'general', 'Hall clip', 'video', 'https://example.com/hall.mp4', 'visible', ?)`
  ).run(new Date().toISOString());
  const love = await request("POST", "/api/reactions", {
    token: "member",
    body: { target_type: "post", target_id: "community-video", kind: "love" },
  });
  assert.equal(love.status, 200);
  assert.equal(love.data.loves, 1);
  await request("POST", "/api/reactions", {
    token: "member",
    body: { target_type: "post", target_id: "message-1", kind: "love" },
  });
  const featured = await request("GET", "/api/featured", { token: "member" });
  assert.equal(featured.data.video.id, "community-video");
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

test("home news feed includes posts, messages, hymns, announcements and events", async () => {
  await request("GET", "/api/me", { token: "member" });
  await request("GET", "/api/me", { token: "admin" });
  await request("GET", "/api/me", { token: "master" });
  grantAdmin("admin-1", "admin@example.com");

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

  const feed = await request("GET", "/api/news?limit=20", { token: "member" });
  assert.equal(feed.status, 200);
  assert.ok(feed.data.items.some((item) => item.kind === "announcement" && item.title === "Service change"));
  assert.ok(feed.data.items.some((item) => item.kind === "event" && item.title === "Harvest" && item.event_date === "2026-12-25"));
  assert.equal(feed.data.items.some((item) => item.kind === "post" && String(item.body || "").includes("Member post must stay off Home")), false);
  assert.ok(feed.data.items.some((item) => item.kind === "hymn" && String(item.title || "").includes("Hymn post")));
  assert.ok(feed.data.items.some((item) => item.kind === "message" && item.id === "message-1"));
  const newest = feed.data.items.map((item) => item.sort_at || item.created_at);
  assert.deepEqual(newest, [...newest].sort((a, b) => String(b).localeCompare(String(a))));
  assert.equal(JSON.stringify(feed.data).includes("@"), false);

  const detail = await request("GET", `/api/announcements/${created.data.id}`, { token: "member" });
  assert.equal(detail.status, 200);
  assert.equal(detail.data.announcement.youtube_id, "dQw4w9WgXcQ");

  const hidden = await request("PATCH", `/api/announcements/${created.data.id}`, { token: "admin", body: { status: "hidden", pinned: true } });
  assert.equal(hidden.status, 200);
  const publicList = await request("GET", "/api/announcements", { token: "member" });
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

test("events-only admin cannot use other admin endpoints", async () => {
  await request("GET", "/api/me", { token: "admin" });
  await request("GET", "/api/me", { token: "master" });
  const saved = await request("POST", "/api/admin/admins", {
    token: "master",
    body: { email: "admin@example.com", permissions: ["events"] },
  });
  assert.equal(saved.status, 200);
  const event = await request("POST", "/api/events", { token: "admin", body: { title: "Only events" } });
  assert.equal(event.status, 201);
  const announcement = await request("POST", "/api/announcements", { token: "admin", body: { title: "Nope", body: "No" } });
  assert.equal(announcement.status, 403);
  const video = await request("POST", "/api/videos", { token: "admin", body: { title: "Sunday Message", media_type: "video", media_url: "https://example.com/clip.mp4" } });
  assert.equal(video.status, 403);
  grantAdmin("admin-1", "admin@example.com");
});

test("love and amen notifications group and skip the actor", async () => {
  await request("POST", "/api/terms", { token: "member" });
  await request("GET", "/api/me", { token: "other" }).catch(() => {});
  users.other = { uid: "other-1", email: "other@example.com", name: "Other One", picture: "" };
  await request("GET", "/api/me", { token: "other" });
  const created = await request("POST", "/api/posts", { token: "member", body: { body: "Notify me" } });
  const postId = created.data.post.id;
  await request("POST", "/api/reactions", { token: "member", body: { target_type: "post", target_id: postId, kind: "love" } });
  const own = await request("GET", "/api/notifications", { token: "member" });
  assert.equal(own.data.items.some((item) => item.target_id === postId), false);
  await request("POST", "/api/reactions", { token: "other", body: { target_type: "post", target_id: postId, kind: "like" } });
  users.third = { uid: "third-1", email: "third@example.com", name: "Third One", picture: "" };
  await request("GET", "/api/me", { token: "third" });
  await request("POST", "/api/reactions", { token: "third", body: { target_type: "post", target_id: postId, kind: "like" } });
  const notes = await request("GET", "/api/notifications", { token: "member" });
  const amen = notes.data.items.filter((item) => item.type === "amen" && item.target_id === postId);
  assert.equal(amen.length, 1);
  assert.equal(amen[0].count, 2);
  assert.match(amen[0].body, /and 1 other said Amen to your post/);
});

test("pending admin permissions activate on first login", async () => {
  await request("GET", "/api/me", { token: "master" });
  const saved = await request("POST", "/api/admin/admins", {
    token: "master",
    body: { email: "future@example.com", permissions: ["events"] },
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.admin.pending, true);
  users.future = { uid: "future-1", email: "future@example.com", name: "Future Admin", picture: "" };
  const me = await request("GET", "/api/me", { token: "future" });
  assert.equal(me.data.role, "admin");
  assert.deepEqual(me.data.permissions, ["events"]);
  const event = await request("POST", "/api/events", { token: "future", body: { title: "Activated event" } });
  assert.equal(event.status, 201);
});

test("community posts since returns only newer posts", async () => {
  const before = new Date(Date.now() - 1000).toISOString();
  await request("POST", "/api/terms", { token: "member" });
  const created = await request("POST", "/api/posts", { token: "member", body: { body: "Live post" } });
  const live = await request("GET", `/api/posts?since=${encodeURIComponent(before)}`, { token: "member" });
  assert.ok(live.data.posts.some((post) => post.id === created.data.post.id));
});

test("storage check is master only and reports missing storage", async () => {
  await request("GET", "/api/me", { token: "member" });
  await request("GET", "/api/me", { token: "admin" });
  await request("GET", "/api/me", { token: "master" });
  const member = await request("POST", "/api/admin/storage-check", { token: "member", body: {} });
  assert.equal(member.status, 403);
  const admin = await request("POST", "/api/admin/storage-check", { token: "admin", body: {} });
  assert.equal(admin.status, 403);
  const master = await request("POST", "/api/admin/storage-check", { token: "master", body: {} });
  assert.equal(master.status, 200);
  assert.equal(master.data.ok, false);
  assert.match(master.data.steps[0].detail, /not r2|missing/i);
  assert.equal(JSON.stringify(master.data).includes("SECRET"), false);
});

test("video presign allows a missing duration and rejects a long video", async () => {
  const previous = {
    STORAGE_PROVIDER: process.env.STORAGE_PROVIDER,
    R2_ACCOUNT_ID: process.env.R2_ACCOUNT_ID,
    R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
    R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY,
    R2_BUCKET: process.env.R2_BUCKET,
    R2_PUBLIC_BASE_URL: process.env.R2_PUBLIC_BASE_URL,
  };
  process.env.STORAGE_PROVIDER = "r2";
  process.env.R2_ACCOUNT_ID = "abc123account";
  process.env.R2_ACCESS_KEY_ID = "AKIAEXAMPLEKEY";
  process.env.R2_SECRET_ACCESS_KEY = "secretExampleKeyValue";
  process.env.R2_BUCKET = "parish-media";
  process.env.R2_PUBLIC_BASE_URL = "https://media.example.test";
  try {
    await request("GET", "/api/me", { token: "master" });
    const missing = await request("POST", "/api/media/presign", {
      token: "master",
      body: { kind: "video", content_type: "video/mp4", size: 1200 },
    });
    assert.equal(missing.status, 200);
    assert.equal(missing.data.headers["Content-Type"], "video/mp4");
    assert.match(missing.data.uploadUrl, /^https:\/\/abc123account\.r2\.cloudflarestorage\.com\/parish-media\/videos\//);
    const long = await request("POST", "/api/media/presign", {
      token: "master",
      body: { kind: "video", content_type: "video/quicktime", size: 1200, duration: 90 },
    });
    assert.equal(long.status, 400);
    const huge = await request("POST", "/api/media/presign", {
      token: "master",
      body: { kind: "video", content_type: "video/webm", size: 51 * 1024 * 1024 },
    });
    assert.equal(huge.status, 400);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    process.env.STORAGE_PROVIDER = "none";
  }
});

test("logged out visitors cannot read parish content or media", async () => {
  for (const path of ["/api/posts", "/api/news", "/api/featured", "/api/home", "/api/hymns", "/api/events", "/api/needs", "/api/announcements", "/api/worldwide/documents", "/media/message-1/view"]) {
    const response = await request("GET", path);
    assert.equal(response.status, 401, path);
  }
  const upload = await request("POST", "/api/posts", { body: { body: "Nope" } });
  assert.equal(upload.status, 401);
  const now = new Date().toISOString();
  getDb().prepare(
    `INSERT OR IGNORE INTO question_bank
     (id, question, option_a, option_b, option_c, option_d, correct, difficulty, topic, status, active, created_at, updated_at)
     VALUES ('guest-bible-1', 'Who created the heavens?', 'God', 'Man', 'Angel', 'King', 'a', 1, 'bible', 'approved', 1, ?, ?)`
  ).run(now, now);
  const practice = await request("POST", "/api/practice/start", { body: { guest_id: "guest-open" } });
  assert.equal(practice.status, 200);
});
