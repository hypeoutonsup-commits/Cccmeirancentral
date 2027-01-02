import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-batch3-learn-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";
process.env.WORLDWIDE_SKIP_FETCH = "1";

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");

const people = {
  master: { uid: "master", email: "master@example.com", name: "Master", picture: "" },
  member: { uid: "member", email: "member@example.com", name: "Member", picture: "" },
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
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const type = response.headers.get("content-type") || "";
  const data = type.includes("json") ? await response.json() : await response.text();
  return { status: response.status, data };
}

before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  await request("GET", "/api/me", { token: "master" });
  await request("GET", "/api/me", { token: "member" });
});

after(async () => {
  await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
});

test("Learn More opens with the default sections", async () => {
  const more = fs.readFileSync(path.join(root, "src/pages/MorePage.jsx"), "utf8");
  const app = fs.readFileSync(path.join(root, "src/App.jsx"), "utf8");
  assert.match(more, /learnMoreReady = true/);
  assert.match(more, /Learn More/);
  assert.match(app, /path="\/learn-more"/);
  const page = await request("GET", "/api/learn-more", { token: "member" });
  assert.equal(page.status, 200);
  assert.deepEqual(page.data.sections.map((section) => section.title), [
    "Welcome",
    "Bible and Devotion",
    "Games and Practice",
    "Hallelujah Cup",
    "Teams",
    "Premium",
    "Invite friends",
    "Give",
    "Community",
    "Hymns and Order of Service",
  ]);
  const text = page.data.sections.map((section) => section.body).join(" ");
  assert.doesNotMatch(text, /No\. 1|\bfirst\b/i);
});

test("an admin can edit Learn More and the app text export includes it", async () => {
  const denied = await request("POST", "/api/admin/learn-more", { token: "member", body: { sections: [] } });
  assert.equal(denied.status, 403);
  const current = await request("GET", "/api/admin/learn-more", { token: "master" });
  const sections = current.data.sections.map((section) => section.key === "welcome" ? { ...section, body: "Welcome to our parish app. We are glad you are here." } : section);
  const saved = await request("POST", "/api/admin/learn-more", { token: "master", body: { sections } });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.sections[0].body, "Welcome to our parish app. We are glad you are here.");
  const page = await request("GET", "/api/learn-more", { token: "member" });
  assert.equal(page.data.sections[0].body, "Welcome to our parish app. We are glad you are here.");
  const file = await request("GET", "/api/admin/app-text", { token: "master" });
  assert.equal(file.status, 200);
  assert.match(file.data, /Learn More/);
  assert.match(file.data, /Welcome to our parish app/);
  assert.match(file.data, /Hymns and Order of Service/);
});
