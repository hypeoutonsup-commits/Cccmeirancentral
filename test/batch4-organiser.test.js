import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-batch4-organiser-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";
process.env.WORLDWIDE_SKIP_FETCH = "1";

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb } = await import("../db.js");

const people = {
  master: { uid: "master", email: "master@example.com", name: "Master", picture: "" },
  member: { uid: "member", email: "member@example.com", name: "Ada", picture: "" },
  helper: { uid: "helper", email: "helper@example.com", name: "Bola", picture: "" },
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
  for (const token of Object.keys(people)) {
    await request("GET", "/api/me", { token });
    getDb().prepare("UPDATE users SET terms_accepted_at = ?, onboarding_completed_at = ? WHERE id = ?")
      .run(new Date().toISOString(), new Date().toISOString(), token);
  }
});

after(async () => {
  await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
});

test("only the master admin can grant or remove Cup organiser", async () => {
  const denied = await request("POST", "/api/admin/cup-organisers", { token: "member", body: { user_id: "helper", enabled: true } });
  assert.equal(denied.status, 403);
  const granted = await request("POST", "/api/admin/cup-organisers", { token: "master", body: { user_id: "helper", enabled: true } });
  assert.equal(granted.status, 200);
  assert.equal(granted.data.cup_organiser, true);
  const me = await request("GET", "/api/me", { token: "helper" });
  assert.equal(me.data.cup_organiser, true);
  assert.equal(me.data.role, "member");
  const listed = await request("GET", "/api/admin/cup-organisers", { token: "master" });
  assert.equal(listed.data.organisers.some((row) => row.id === "helper"), true);
  const audit = getDb().prepare("SELECT action FROM audit_log WHERE action = 'grant_cup_organiser' AND target = 'helper'").get();
  assert.equal(audit.action, "grant_cup_organiser");
  const removed = await request("POST", "/api/admin/cup-organisers", { token: "master", body: { user_id: "helper", enabled: false } });
  assert.equal(removed.data.cup_organiser, false);
  assert.equal((await request("GET", "/api/me", { token: "helper" })).data.cup_organiser, false);
  assert.equal(getDb().prepare("SELECT action FROM audit_log WHERE action = 'remove_cup_organiser' AND target = 'helper'").get().action, "remove_cup_organiser");
});

test("a member without the permission is refused and the button is only for organisers", async () => {
  const refused = await request("GET", "/api/organiser/cups", { token: "member" });
  assert.equal(refused.status, 403);
  const create = await request("POST", "/api/organiser/cups", { token: "member", body: { title: "Parish quiz" } });
  assert.equal(create.status, 403);
  await request("POST", "/api/admin/cup-organisers", { token: "master", body: { user_id: "helper", enabled: true } });
  const allowed = await request("GET", "/api/organiser/cups", { token: "helper" });
  assert.equal(allowed.status, 200);
  const game = fs.readFileSync(path.join(root, "src/pages/GamePage.jsx"), "utf8");
  const admin = fs.readFileSync(path.join(root, "src/pages/AdminPage.jsx"), "utf8");
  assert.match(game, /me\?\.cup_organiser && <Link to="\/game\/organise"/);
  assert.match(game, /Organise a cup/);
  assert.match(admin, /Cup organisers/);
  assert.match(admin, /Make Cup organiser/);
});
