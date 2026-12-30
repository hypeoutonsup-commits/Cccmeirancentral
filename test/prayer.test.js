import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-prayer-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";
process.env.PRAYER_EMAIL_ENABLED = "false";

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb } = await import("../db.js");

const users = {
  member: { uid: "member-1", email: "member@example.com", name: "Member One", picture: "" },
  other: { uid: "other-1", email: "other@example.com", name: "Other One", picture: "" },
  admin: { uid: "admin-1", email: "admin@example.com", name: "Admin One", picture: "" },
  prayer: { uid: "prayer-1", email: "prayer@example.com", name: "Prayer Admin", picture: "" },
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

function grant(id, email, permissions) {
  getDb().prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(id);
  const now = new Date().toISOString();
  for (const permission of ["_pending", ...permissions]) {
    getDb()
      .prepare("INSERT OR REPLACE INTO admin_permissions (email, user_id, permission, granted_by, granted_at) VALUES (?, ?, ?, 'test', ?)")
      .run(email, id, permission, now);
  }
}

test("private prayer stays hidden, replies reach the member, and hidden public prayers leave the list", async () => {
  await request("GET", "/api/me", { token: "member" });
  await request("GET", "/api/me", { token: "other" });
  await request("GET", "/api/me", { token: "admin" });
  await request("GET", "/api/me", { token: "prayer" });
  await request("GET", "/api/me", { token: "master" });
  grant("admin-1", "admin@example.com", ["reports", "events"]);
  grant("prayer-1", "prayer@example.com", ["prayer"]);

  const created = await request("POST", "/api/prayers", {
    token: "member",
    body: { visibility: "private", title: "Family", body: "Please pray for healing", contact_requested: true },
  });
  assert.equal(created.status, 201);

  const otherRead = await request("GET", `/api/prayers/${created.data.id}`, { token: "other" });
  assert.equal(otherRead.status, 403);
  assert.equal(JSON.stringify(otherRead.data).includes("healing"), false);

  const adminRead = await request("GET", `/api/prayers/${created.data.id}`, { token: "admin" });
  assert.equal(adminRead.status, 403);
  const adminList = await request("GET", "/api/admin/prayers", { token: "admin" });
  assert.equal(adminList.status, 403);

  const publicList = await request("GET", "/api/prayers", { token: "other" });
  assert.equal(publicList.data.prayers.some((item) => item.id === created.data.id), false);
  const news = await request("GET", "/api/news?limit=20", { token: "other" });
  assert.equal(JSON.stringify(news.data).includes("healing"), false);

  const prayerAdmin = await request("GET", "/api/admin/prayers", { token: "prayer" });
  assert.equal(prayerAdmin.status, 200);
  assert.equal(prayerAdmin.data.requests[0].id, created.data.id);
  const viewed = getDb().prepare("SELECT action FROM audit_log WHERE action = 'view_private_prayer' AND target = ?").get(created.data.id);
  assert.ok(viewed);

  const replied = await request("POST", "/api/admin/prayers/reply", {
    token: "prayer",
    body: { id: created.data.id, body: "We are praying with you" },
  });
  assert.equal(replied.status, 200);
  const mine = await request("GET", "/api/prayers/mine", { token: "member" });
  assert.equal(mine.data.requests[0].replies[0].body, "We are praying with you");
  assert.equal(mine.data.requests[0].status, "replied");
  const notes = await request("GET", "/api/notifications", { token: "member" });
  assert.ok(notes.data.items.some((item) => item.body === "Your prayer request has a reply"));

  const publicPrayer = await request("POST", "/api/prayers", { token: "member", body: { body: "Please pray for travel" } });
  assert.equal(publicPrayer.status, 201);
  const beforeHide = await request("GET", "/api/prayers", { token: "other" });
  assert.ok(beforeHide.data.prayers.some((item) => item.id === publicPrayer.data.id));
  const hidden = await request("POST", "/api/prayers/hide", { token: "admin", body: { id: publicPrayer.data.id } });
  assert.equal(hidden.status, 200);
  const afterHide = await request("GET", "/api/prayers", { token: "other" });
  assert.equal(afterHide.data.prayers.some((item) => item.id === publicPrayer.data.id), false);

  const settings = await request("GET", "/api/admin/prayers/settings", { token: "prayer" });
  assert.equal(settings.data.prayer_email_enabled, false);
  const saved = await request("POST", "/api/admin/prayers/settings", { token: "master", body: { emails: ["one@example.com", "two@example.com"] } });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.emails.length, 2);
});
