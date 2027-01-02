import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { SAVE_ERROR, isSaveControl, saveButtonLabel } from "../src/saveNotice.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-batch3-profile-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";
process.env.WORLDWIDE_SKIP_FETCH = "1";
process.env.AUTH_SIGNUP_FLOW_ENABLED = "true";

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb } = await import("../db.js");

setTestVerifier(async (token) => {
  if (token !== "member") throw Object.assign(new Error("Invalid token"), { status: 401 });
  return { uid: "member", email: "member@example.com", name: "Member", picture: "" };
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
  await request("POST", "/api/signup", { token: "member", body: {} });
  getDb().prepare("UPDATE users SET onboarding_completed_at = ?, terms_accepted_at = ? WHERE id = 'member'")
    .run(new Date().toISOString(), new Date().toISOString());
});

after(async () => {
  await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
});

test("the shared save pattern uses Saving, Saved, and a clear error", () => {
  assert.equal(saveButtonLabel("saving", "Save"), "Saving...");
  assert.equal(saveButtonLabel("saved", "Save"), "Saved ✓");
  assert.equal(saveButtonLabel("idle", "Save entry"), "Save entry");
  assert.equal(SAVE_ERROR, "Could not save. Please try again.");
  assert.equal(isSaveControl("Save church information"), true);
  assert.equal(isSaveControl("Post"), true);
  assert.equal(isSaveControl("Search"), false);
  const notice = fs.readFileSync(path.join(root, "src/components/SaveNotice.jsx"), "utf8");
  const app = fs.readFileSync(path.join(root, "src/App.jsx"), "utf8");
  assert.match(notice, /aria-live="polite"/);
  assert.match(fs.readFileSync(path.join(root, "src/saveNotice.js"), "utf8"), /text: "Saved"/);
  assert.match(app, /SaveNotice/);
  assert.match(fs.readFileSync(path.join(root, "src/saveNotice.js"), "utf8"), /vibrate/);
});

test("Profile keeps each section and saves details, emails, and premium choices", async () => {
  const page = fs.readFileSync(path.join(root, "src/pages/ProfilePage.jsx"), "utf8");
  for (const title of ["My details", "Notifications and emails", "My activity", "Premium and gifts", "Account"]) {
    assert.match(page, new RegExp(title));
  }
  assert.match(page, /Invite friends/);
  assert.ok(page.lastIndexOf("Delete my account") > page.lastIndexOf("Account"));
  assert.match(page, /text-\[var\(--danger\)\]/);

  const details = await request("POST", "/api/account/profile", {
    token: "member",
    body: { display_name: "Ada Member", birth_month: 3, birth_day: 4, birthday_share_consent: true, birthday_decor_off: false, profile_banner: "blue-700" },
  });
  assert.equal(details.status, 200);
  assert.equal((await request("GET", "/api/profile", { token: "member" })).data.birth_month, 3);
  const email = await request("POST", "/api/account/contest-email", { token: "member", body: { email_contests: false } });
  assert.equal(email.status, 200);
  const notes = await request("POST", "/api/push/settings", { token: "member", body: { loved: 1, liked: 0, replied: 0, admin_media: 0, daily_commit: 0, birthday: 0 } });
  assert.equal(notes.status, 200);
  getDb().prepare("UPDATE users SET premium_until = ? WHERE id = 'member'").run(new Date(Date.now() + 86400000).toISOString());
  const premium = await request("POST", "/api/account/profile", {
    token: "member",
    body: { display_name: "Ada Member", birth_month: 3, birth_day: 4, birthday_share_consent: true, premium_wall_opt_in: true, profile_banner: "blue-900", pinned_post_id: "" },
  });
  assert.equal(premium.status, 200);
  const profile = await request("GET", "/api/profile", { token: "member" });
  assert.equal(profile.data.display_name, "Ada Member");
  assert.equal(profile.data.birth_month, 3);
  assert.equal(profile.data.email_contests, false);
  assert.equal(profile.data.premium_wall_opt_in, true);
  assert.equal(profile.data.profile_banner, "blue-900");
});
