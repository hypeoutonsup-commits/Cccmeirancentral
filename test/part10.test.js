import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-part10-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "r2";
process.env.R2_ACCOUNT_ID = "testaccount";
process.env.R2_ACCESS_KEY_ID = "testaccess";
process.env.R2_SECRET_ACCESS_KEY = "testsecret";
process.env.R2_BUCKET = "parish-media";
process.env.R2_PUBLIC_BASE_URL = "https://media.example.test";
process.env.PUBLIC_APP_URL = "https://app.example.test";
process.env.WORLDWIDE_SKIP_FETCH = "1";
process.env.PREMIUM_PAYMENTS_ENABLED = "false";

const deleted = [];
const nativeFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const href = String(input);
  if (href.includes("r2.cloudflarestorage.com")) {
    const key = new URL(href).pathname;
    if ((init.method || "GET") === "PUT") return new Response(null, { status: 200 });
    if (init.method === "DELETE") {
      deleted.push(key);
      return new Response(null, { status: 204 });
    }
  }
  return nativeFetch(input, init);
};

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb } = await import("../db.js");
const { calendarDate } = await import("../calendar.js");
const { addMonths } = await import("../manual-payments.js");

setTestVerifier(async (token) => {
  if (!/^[a-z][a-z0-9-]{0,40}$/.test(token)) throw Object.assign(new Error("Invalid token"), { status: 401 });
  return {
    uid: token,
    email: `${token}@example.com`,
    name: token === "master" ? "Master Admin" : `Person ${token}`,
    picture: token === "photo" ? "https://example.com/google.png" : "",
  };
});

const server = http.createServer((req, res) => handleApi(req, res));
let base;
let ip = 1;

before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  await request("GET", "/api/me", { token: "master" });
});

after(async () => {
  globalThis.fetch = nativeFetch;
  await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
});

async function request(method, urlPath, { token = "member", body, raw, headers = {} } = {}) {
  const response = await fetch(base + urlPath, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      "x-forwarded-for": headers["x-forwarded-for"] || `203.0.113.${(ip++ % 200) + 1}`,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(raw ? { "content-type": "application/octet-stream" } : {}),
      ...headers,
    },
    body: raw || (body !== undefined ? JSON.stringify(body) : undefined),
  });
  const type = response.headers.get("content-type") || "";
  return { status: response.status, data: type.includes("json") ? await response.json() : Buffer.from(await response.arrayBuffer()) };
}

async function welcome(token, extra = {}) {
  await request("GET", "/api/me", { token });
  const result = await request("POST", "/api/account/welcome", {
    token,
    body: { display_name: `Person ${token}`, terms_accepted: true, birth_month: 4, birth_day: 2, ...extra },
  });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data;
}

function jpeg(size = 32) {
  const bytes = Buffer.alloc(size, 1);
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  return bytes;
}

function png() {
  return Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
}

function moneyKeys(value, found = []) {
  if (!value || typeof value !== "object") return found;
  for (const [key, child] of Object.entries(value)) {
    if (/amount|money|commission|earning|naira|price|payment/i.test(key)) found.push(key);
    moneyKeys(child, found);
  }
  return found;
}

test("onboarding keeps the Google photo or initials and a chosen photo is stored", async () => {
  await request("GET", "/api/me", { token: "photo" });
  const kept = await request("GET", "/api/me", { token: "photo" });
  assert.equal(kept.data.photo_url, "https://example.com/google.png");
  await welcome("photo");
  assert.equal((await request("GET", "/api/me", { token: "photo" })).data.photo_url, "https://example.com/google.png");

  await request("GET", "/api/me", { token: "nophoto" });
  assert.equal((await request("GET", "/api/me", { token: "nophoto" })).data.photo_url, "");
  await welcome("nophoto");
  assert.equal((await request("GET", "/api/profile", { token: "nophoto" })).data.photo_url, "");

  const saved = await request("POST", "/api/account/avatar", { token: "photo", raw: jpeg() });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.match(saved.data.photo_url, /^https:\/\/media\.example\.test\/avatars\/photo\//);
  assert.equal((await request("GET", "/api/me", { token: "photo" })).data.photo_url, saved.data.photo_url);
});

test("avatar upload checks the real file type and size, and keeps the Google photo without storage", async () => {
  await request("GET", "/api/me", { token: "photo" });
  const named = await request("POST", "/api/account/avatar", { token: "photo", raw: png() });
  assert.equal(named.status, 400);
  assert.match(named.data.error, /JPEG or WebP/);
  const big = await request("POST", "/api/account/avatar", { token: "photo", raw: jpeg(2 * 1024 * 1024 + 20) });
  assert.equal(big.status, 400);
  assert.match(big.data.error, /2 MB/);

  const before = getDb().prepare("SELECT avatar_url FROM users WHERE id = 'photo'").get().avatar_url;
  const previous = process.env.STORAGE_PROVIDER;
  process.env.STORAGE_PROVIDER = "none";
  const blocked = await request("POST", "/api/account/avatar", { token: "photo", raw: jpeg() });
  process.env.STORAGE_PROVIDER = previous;
  assert.equal(blocked.status, 503);
  assert.match(blocked.data.error, /Google photo/);
  assert.equal(getDb().prepare("SELECT avatar_url FROM users WHERE id = 'photo'").get().avatar_url, before);
});

test("replacing a photo removes only that member's previous avatar", async () => {
  await request("GET", "/api/me", { token: "photo" });
  await request("GET", "/api/me", { token: "otherpic" });
  const first = await request("POST", "/api/account/avatar", { token: "photo", raw: jpeg(40) });
  const other = await request("POST", "/api/account/avatar", { token: "otherpic", raw: jpeg(41) });
  assert.equal(first.status, 200);
  assert.equal(other.status, 200);
  deleted.length = 0;
  const second = await request("POST", "/api/account/avatar", { token: "photo", raw: jpeg(42) });
  assert.equal(second.status, 200);
  assert.equal(deleted.length, 1);
  assert.match(deleted[0], /\/avatars\/photo\//);
  assert.equal(deleted.some((key) => key.includes("/avatars/otherpic/")), false);
  assert.equal(getDb().prepare("SELECT avatar_url FROM users WHERE id = 'otherpic'").get().avatar_url, other.data.photo_url);
});

test("stored avatars appear on posts, comments, search, leaderboards, and teams", async () => {
  const db = getDb();
  await welcome("photo");
  db.prepare("UPDATE users SET terms_accepted_at = ? WHERE id = 'photo'").run(new Date().toISOString());
  const avatar = (await request("POST", "/api/account/avatar", { token: "photo", raw: jpeg(48) })).data.photo_url;
  const post = await request("POST", "/api/posts", { token: "photo", body: { body: "Avatar post" } });
  assert.equal(post.status, 201, JSON.stringify(post.data));
  assert.equal(post.data.post.author_photo, avatar);
  const reply = await request("POST", "/api/replies", { token: "photo", body: { post_id: post.data.post.id, body: "Avatar reply" } });
  assert.equal(reply.status, 201, JSON.stringify(reply.data));
  const thread = await request("GET", `/api/posts/${post.data.post.id}`, { token: "photo" });
  assert.equal(thread.data.post.author_photo, avatar);
  assert.equal(thread.data.replies[0].author_photo, avatar);

  db.prepare("UPDATE users SET display_name = ? WHERE id = 'photo'").run("Avatar Person");
  const search = await request("GET", "/api/search?q=Avatar", { token: "master" });
  assert.equal(search.data.groups.people.find((row) => row.id === "photo").photo_url, avatar);
  const member = await request("GET", "/api/members/photo", { token: "master" });
  assert.equal(member.data.member.photo_url, avatar);

  db.prepare("UPDATE users SET practice_level = 2, practice_score = 10 WHERE id = 'photo'").run();
  const board = await request("GET", "/api/leaderboard", { token: "master" });
  assert.equal(board.data.leaders.find((row) => row.name === "Avatar Person").photo_url, avatar);

  const now = new Date().toISOString();
  db.prepare("INSERT INTO teams (id, name, description, leader_id, active, created_by, created_at, updated_at) VALUES ('team-avatar-1', 'Avatar Team', '', 'photo', 1, 'master', ?, ?)").run(now, now);
  db.prepare("INSERT INTO team_members (id, team_id, user_id, role, status, joined_at, created_at) VALUES ('tm-avatar-1', 'team-avatar-1', 'photo', 'leader', 'active', ?, ?)").run(now, now);
  const team = await request("GET", "/api/teams/team-avatar-1", { token: "master" });
  assert.equal(team.status, 200, JSON.stringify(team.data));
  assert.equal(team.data.members[0].photo_url, avatar);
});

test("welcome gift is granted once to a new member and skipped when off, ended, or already a member", async () => {
  const db = getDb();
  await welcome("newbie");
  const first = db.prepare("SELECT premium_until, gift_until, welcome_gift_closed FROM users WHERE id = 'newbie'").get();
  assert.equal(first.welcome_gift_closed, 1);
  assert.ok(new Date(first.gift_until).getTime() > Date.now() + 6 * 864e5);
  assert.equal((await request("GET", "/api/me", { token: "newbie" })).data.premium, true);
  await welcome("newbie");
  const again = db.prepare("SELECT premium_until, gift_until FROM users WHERE id = 'newbie'").get();
  assert.equal(again.gift_until, first.gift_until);
  assert.equal(again.premium_until, first.premium_until);
  const payments = await request("GET", "/api/manual-payments/mine?type=Premium", { token: "newbie" });
  assert.deepEqual(payments.data.payments, []);
  const supporters = await request("GET", "/api/manual-payments/supporters", { token: "newbie" });
  assert.equal(supporters.data.supporters.some((row) => row.name === "Person newbie"), false);

  await request("POST", "/api/admin/welcome-gift", { token: "master", body: { enabled: false, days: 7, ends_on: "" } });
  await welcome("gift-off");
  assert.equal(db.prepare("SELECT gift_until FROM users WHERE id = 'gift-off'").get().gift_until, null);

  const yesterday = calendarDate(new Date(Date.now() - 864e5));
  await request("POST", "/api/admin/welcome-gift", { token: "master", body: { enabled: true, days: 7, ends_on: yesterday } });
  await welcome("gift-ended");
  assert.equal(db.prepare("SELECT gift_until FROM users WHERE id = 'gift-ended'").get().gift_until, null);

  await request("POST", "/api/admin/welcome-gift", { token: "master", body: { enabled: true, days: 7, ends_on: "" } });
  await request("GET", "/api/me", { token: "existing" });
  db.prepare("UPDATE users SET onboarding_completed_at = ?, terms_accepted_at = ?, welcome_gift_closed = 1 WHERE id = 'existing'")
    .run(new Date().toISOString(), new Date().toISOString());
  await welcome("existing");
  assert.equal(db.prepare("SELECT gift_until, premium_until FROM users WHERE id = 'existing'").get().gift_until, null);
});

test("a purchase adds Premium time after an active welcome gift", async () => {
  const db = getDb();
  await welcome("buyer");
  const before = db.prepare("SELECT premium_until, gift_until FROM users WHERE id = 'buyer'").get();
  const started = await request("POST", "/api/manual-payments/start", { token: "buyer", body: { type: "Premium" } });
  assert.equal(started.status, 200, JSON.stringify(started.data));
  const submitted = await request("POST", `/api/manual-payments/${started.data.payment.id}/submit`, {
    token: "buyer",
    body: { amount: "3000", plan_months: 1, payment_from: "Buyer", bank_from: "Test Bank", account_id: "main-account" },
  });
  assert.equal(submitted.status, 200, JSON.stringify(submitted.data));
  const confirmed = await request("POST", `/api/admin/manual-payments/${started.data.payment.id}/confirm`, { token: "master", body: {} });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.data));
  const afterPay = db.prepare("SELECT premium_until, gift_until FROM users WHERE id = 'buyer'").get();
  assert.equal(afterPay.gift_until, before.gift_until);
  assert.equal(afterPay.premium_until, addMonths(before.premium_until, 1));
  assert.ok(new Date(afterPay.premium_until) > new Date(afterPay.gift_until));
});

test("invite codes are unique, case-insensitive, and block self-referral and a second referrer", async () => {
  const source = fs.readFileSync(path.join(root, "gifts.js"), "utf8");
  assert.match(source, /crypto\.randomInt/);
  assert.match(source, /23456789ABCDEFGHJKMNPQRSTUVWXYZ/);
  assert.equal(source.includes("0O1I"), false);

  await welcome("host");
  await welcome("guest");
  const made = await request("POST", "/api/invites/code", { token: "host", body: {} });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  assert.match(made.data.code, /^CCC-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{5}$/);
  const again = await request("POST", "/api/invites/code", { token: "host", body: {} });
  assert.equal(again.data.code, made.data.code);
  await welcome("host-two");
  const other = await request("POST", "/api/invites/code", { token: "host-two", body: {} });
  assert.notEqual(other.data.code, made.data.code);
  assert.equal(made.data.link, `https://app.example.test/?invite=${made.data.code}`);
  assert.equal(made.data.share_text, `Join CCC Meiran Central Parish on our app. ${made.data.link}`);

  const own = await request("POST", "/api/invites/apply", { token: "host", body: { code: made.data.code } });
  assert.equal(own.status, 400);
  const bad = await request("POST", "/api/invites/apply", { token: "guest", body: { code: "CCC-ZZZZZ" } });
  assert.equal(bad.status, 400);
  assert.equal(bad.data.error, "That invite code could not be used");
  const applied = await request("POST", "/api/invites/apply", { token: "guest", body: { code: made.data.code.toLowerCase() } });
  assert.equal(applied.status, 200, JSON.stringify(applied.data));
  const second = await request("POST", "/api/invites/apply", { token: "guest", body: { code: other.data.code } });
  assert.equal(second.status, 409);
  const summary = await request("GET", "/api/invites", { token: "host" });
  assert.equal(summary.data.invited, 1);
  assert.equal(summary.data.friends[0].first_name, "Person");
  assert.equal(summary.data.friends[0].status, "Joined");
  assert.deepEqual(moneyKeys(summary.data), []);
  assert.equal(JSON.stringify(summary.data).includes("commission"), false);
});

test("a late invite works within 7 days and stops after that, and attempts are limited", async () => {
  const db = getDb();
  await welcome("late-host");
  const code = (await request("POST", "/api/invites/code", { token: "late-host", body: {} })).data.code;
  await welcome("late-friend");
  const late = await request("POST", "/api/invites/apply", { token: "late-friend", body: { code } });
  assert.equal(late.status, 200, JSON.stringify(late.data));
  const gifted = db.prepare("SELECT gift_until FROM users WHERE id = 'late-friend'").get().gift_until;
  assert.ok(new Date(gifted).getTime() > Date.now() + 9 * 864e5);

  await welcome("too-late");
  db.prepare("UPDATE users SET created_at = ? WHERE id = 'too-late'").run(new Date(Date.now() - 8 * 864e5).toISOString());
  const expired = await request("POST", "/api/invites/apply", { token: "too-late", body: { code } });
  assert.equal(expired.status, 400);
  assert.match(expired.data.error, /7 days/);

  await request("GET", "/api/me", { token: "limited" });
  let last;
  for (let i = 0; i < 9; i += 1) {
    last = await request("POST", "/api/invites/apply", { token: "limited", body: { code: "CCC-22222" }, headers: { "x-forwarded-for": "198.51.100.9" } });
  }
  assert.equal(last.status, 429);
});

test("the referrer is rewarded after two sign-in days, the monthly cap holds, and void cancels the gift", async () => {
  const db = getDb();
  await request("POST", "/api/admin/invites", { token: "master", body: { enabled: true, friend_days: 3, referrer_days: 3, monthly_cap: 3 } });
  await welcome("cap-host");
  const code = (await request("POST", "/api/invites/code", { token: "cap-host", body: {} })).data.code;
  await welcome("cap-one", { invite_code: code });
  await welcome("cap-two", { invite_code: code });
  const before = db.prepare("SELECT gift_until FROM users WHERE id = 'cap-host'").get().gift_until;
  assert.ok(before);

  const yesterday = calendarDate(new Date(Date.now() - 864e5));
  db.prepare("INSERT OR IGNORE INTO sign_in_days (user_id, day) VALUES ('cap-one', ?)").run(yesterday);
  await request("GET", "/api/me", { token: "cap-one" });
  const rewarded = db.prepare("SELECT gift_until FROM users WHERE id = 'cap-host'").get().gift_until;
  assert.ok(new Date(rewarded).getTime() > new Date(before).getTime());
  const summary = await request("GET", "/api/invites", { token: "cap-host" });
  assert.equal(summary.data.days_earned, 3);
  assert.equal(summary.data.friends.find((row) => row.status === "Active")?.status, "Active");

  db.prepare("INSERT OR IGNORE INTO sign_in_days (user_id, day) VALUES ('cap-two', ?)").run(yesterday);
  await request("GET", "/api/me", { token: "cap-two" });
  assert.equal((await request("GET", "/api/invites", { token: "cap-host" })).data.days_earned, 3);

  const invite = db.prepare("SELECT id FROM invites WHERE friend_id = 'cap-one'").get();
  const memberVoid = await request("POST", "/api/admin/invites/void", { token: "cap-one", body: { id: invite.id } });
  assert.equal(memberVoid.status, 403);
  const voided = await request("POST", "/api/admin/invites/void", { token: "master", body: { id: invite.id } });
  assert.equal(voided.status, 200, JSON.stringify(voided.data));
  assert.equal(db.prepare("SELECT referrer_days FROM invites WHERE id = ?").get(invite.id).referrer_days, 3);
  assert.ok(db.prepare("SELECT voided_at FROM invites WHERE id = ?").get(invite.id).voided_at);
  const afterVoid = db.prepare("SELECT gift_until FROM users WHERE id = 'cap-host'").get().gift_until;
  assert.ok(new Date(afterVoid).getTime() < new Date(rewarded).getTime());

  await request("POST", "/api/admin/invites", { token: "master", body: { enabled: true, friend_days: 3, referrer_days: 3, monthly_cap: 30 } });
});

test("only an admin can change welcome gift and invite settings", async () => {
  await request("GET", "/api/me", { token: "plain" });
  assert.equal((await request("GET", "/api/admin/welcome-gift", { token: "plain" })).status, 403);
  assert.equal((await request("POST", "/api/admin/welcome-gift", { token: "plain", body: { days: 3 } })).status, 403);
  assert.equal((await request("GET", "/api/admin/invites", { token: "plain" })).status, 403);
  const admin = await request("GET", "/api/admin/invites", { token: "master" });
  assert.equal(admin.status, 200);
  assert.deepEqual(moneyKeys(admin.data), []);
  assert.equal(JSON.stringify(admin.data).toLowerCase().includes("commission"), false);
  assert.equal(JSON.stringify(admin.data).toLowerCase().includes("earnings"), false);
});
