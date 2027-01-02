import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-batch3-polish-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";
process.env.WORLDWIDE_SKIP_FETCH = "1";

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");

setTestVerifier(async (token) => {
  if (token !== "member") throw Object.assign(new Error("Invalid token"), { status: 401 });
  return { uid: "member", email: "member@example.com", name: "Member", picture: "" };
});

const server = http.createServer((req, res) => handleApi(req, res));
let base;

async function request(method, url, { token, raw } = {}) {
  const response = await fetch(base + url, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(raw ? { "content-type": "image/jpeg" } : {}) },
    body: raw,
  });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  await request("GET", "/api/me", { token: "member" });
});

after(async () => {
  await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
});

test("avatars can enlarge, chips stay on one line, and browser dialogs are gone", () => {
  const avatar = fs.readFileSync(path.join(root, "src/components/Avatar.jsx"), "utf8");
  const photo = fs.readFileSync(path.join(root, "src/avatarPhoto.js"), "utf8");
  const css = fs.readFileSync(path.join(root, "src/index.css"), "utf8");
  const card = fs.readFileSync(path.join(root, "src/components/PostCard.jsx"), "utf8");
  assert.match(avatar, /Close/);
  assert.match(avatar, /popstate/);
  assert.match(photo, /squarePhoto\(file, 800\)/);
  assert.match(photo, /squarePhoto\(file, 96\)/);
  assert.match(css, /white-space: nowrap/);
  assert.match(card, /chip/);
  const src = [];
  const walk = (folder) => {
    for (const name of fs.readdirSync(folder)) {
      const full = path.join(folder, name);
      if (fs.statSync(full).isDirectory()) walk(full);
      else if (/\.(js|jsx)$/.test(name)) src.push(fs.readFileSync(full, "utf8"));
    }
  };
  walk(path.join(root, "src"));
  const joined = src.join("\n");
  assert.doesNotMatch(joined, /\balert\(/);
  assert.doesNotMatch(joined, /\bconfirm\(/);
  assert.match(fs.readFileSync(path.join(root, "src/apiClient.js"), "utf8"), /friendlyError/);
  assert.match(fs.readFileSync(path.join(root, "src/friendlyError.js"), "utf8"), /This is not available right now/);
  assert.match(fs.readFileSync(path.join(root, "src/pages/ProfilePage.jsx"), "utf8"), /photo_large/);
});

test("raw server errors become a friendly sentence", async () => {
  const { friendlyError } = await import("../src/friendlyError.js");
  assert.equal(friendlyError("Not found"), "This is not available right now. Please try again.");
  assert.equal(friendlyError("Post not found"), "This is not available right now. Please try again.");
  assert.equal(friendlyError("Server error"), "This is not available right now. Please try again.");
  assert.equal(friendlyError("Please login"), "This is not available right now. Please try again.");
  assert.equal(friendlyError("Write a reply"), "Write a reply");
});

test("profile and replies can open the large picture", async () => {
  const me = await request("GET", "/api/me", { token: "member" });
  assert.equal(me.status, 200);
  assert.equal(typeof me.data.photo_large, "string");
  const profile = await request("GET", "/api/profile", { token: "member" });
  assert.equal(profile.status, 200);
  assert.equal(typeof profile.data.photo_large, "string");
});

test("a thumbnail upload has its own route and existing photos still upload", async () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  const large = await request("POST", "/api/account/avatar", { token: "member", raw: jpeg });
  const thumb = await request("POST", "/api/account/avatar-thumb", { token: "member", raw: jpeg });
  assert.equal(large.status, 503);
  assert.equal(thumb.status, 503);
  assert.notEqual(thumb.status, 404);
});
