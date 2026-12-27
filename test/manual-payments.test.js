import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-manual-payments-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";
process.env.WORLDWIDE_SKIP_FETCH = "1";
process.env.PREMIUM_PAYMENTS_ENABLED = "false";

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb } = await import("../db.js");
const { addMonths } = await import("../manual-payments.js");

const tokens = ["master", "member", "other", "cashier", "limited"];
setTestVerifier(async (token) => {
  if (!tokens.includes(token)) throw Object.assign(new Error("Invalid token"), { status: 401 });
  return { uid: token, email: `${token}@example.com`, name: `Person ${token}`, picture: "" };
});

const server = http.createServer((req, res) => handleApi(req, res));
let base;

async function request(method, urlPath, { token = "member", body } = {}) {
  const response = await fetch(base + urlPath, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const type = response.headers.get("content-type") || "";
  return {
    status: response.status,
    headers: response.headers,
    data: type.includes("application/json") ? await response.json() : Buffer.from(await response.arrayBuffer()),
  };
}

const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const receipt = { filename: "receipt.png", content_type: "image/png", data: png.toString("base64") };

async function start(type, token = "member", extra = {}) {
  const result = await request("POST", "/api/manual-payments/start", { token, body: { type, ...extra } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data.payment;
}

function details(type, extra = {}) {
  return {
    amount: "1500.50",
    payment_from: "Test Payer",
    bank_from: "Test Bank",
    account_id: "main-account",
    ...(type === "Premium" ? { amount: "3000", plan_months: 1 } : {}),
    ...(type === "Need" ? { need_id: "need-1" } : {}),
    ...extra,
  };
}

async function submit(type, extra = {}, token = "member") {
  const draft = await start(type, token, type === "Need" ? { need_id: "need-1" } : {});
  const result = await request("POST", `/api/manual-payments/${draft.id}/submit`, { token, body: details(type, extra) });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data.payment;
}

function review(id, action = "confirm", body = {}, token = "master") {
  return request("POST", `/api/admin/manual-payments/${id}/${action}`, { token, body });
}

before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const token of tokens) await request("GET", "/api/me", { token });
  getDb().prepare("INSERT INTO needs (id, title, description, goal, raised, created_by, created_at, target_amount, raised_amount) VALUES ('need-1', 'Roof repair', '', '100000', 500, 'master', ?, 100000, 500)")
    .run(new Date().toISOString());
});

after(() => new Promise((resolve) => server.close(resolve)));

test("seeds the main bank account and keeps automatic payments off", async () => {
  const result = await request("GET", "/api/manual-payments/accounts");
  assert.equal(result.status, 200);
  assert.equal(result.data.accounts.length, 1);
  const account = result.data.accounts[0];
  assert.deepEqual(
    [account.label, account.bank_name, account.account_number, account.account_name, account.currency],
    ["Main account", "Sterling Bank", "0084379088", "CCC Meiran Central Parish", "NGN"]
  );
  const config = await request("GET", "/api/config", { token: null });
  assert.equal(config.data.premium_payments_enabled, false);
  assert.equal((await request("GET", "/api/manual-payments/accounts", { token: null })).status, 401);
});

test("reference numbers are unique while open and reused after closing or 30 days", async () => {
  const db = getDb();
  const first = await start("Give");
  assert.match(first.reference, /^\d{4}$/);
  assert.equal(first.remark, `Give ${first.reference}`);
  assert.equal((await start("Give")).id, first.id);

  const others = await Promise.all([
    start("Tithe"), start("Need"), start("Premium"),
    start("Give", "other"), start("Tithe", "other"),
  ]);
  const refs = [first.reference, ...others.map((item) => item.reference)];
  assert.equal(new Set(refs).size, refs.length);

  // Occupy every other reference so the only free numbers are controlled.
  const used = new Set(refs);
  const insert = db.prepare("INSERT INTO manual_payments (id, user_id, type, reference, status, created_at, submitted_at) VALUES (?, 'limited', 'Give', ?, 'pending', ?, ?)");
  const now = new Date().toISOString();
  db.exec("BEGIN");
  for (let n = 1000; n <= 9999; n += 1) {
    const ref = String(n);
    if (!used.has(ref)) insert.run(`filler-${n}`, ref, now, now);
  }
  db.exec("COMMIT");

  const exhausted = await request("POST", "/api/manual-payments/start", { token: "cashier", body: { type: "Give" } });
  assert.equal(exhausted.status, 503);

  const sent = await request("POST", `/api/manual-payments/${first.id}/submit`, { body: details("Give") });
  assert.equal(sent.status, 200);
  assert.equal((await request("POST", "/api/manual-payments/start", { token: "cashier", body: { type: "Give" } })).status, 503);

  assert.equal((await review(first.id)).status, 200);
  const afterConfirm = await start("Give", "cashier");
  assert.equal(afterConfirm.reference, first.reference);

  const tithe = await request("POST", `/api/manual-payments/${others[0].id}/submit`, { body: details("Tithe") });
  assert.equal(tithe.status, 200);
  assert.equal((await review(others[0].id, "reject", { reason: "Transfer not found" })).status, 200);
  const afterReject = await start("Tithe", "cashier");
  assert.equal(afterReject.reference, others[0].reference);

  const old = new Date(Date.now() - 31 * 864e5).toISOString();
  db.prepare("UPDATE manual_payments SET created_at = ? WHERE id = ?").run(old, others[1].id);
  const afterExpiry = await start("Need", "cashier");
  assert.equal(afterExpiry.reference, others[1].reference);

  const recent = new Date(Date.now() - 29 * 864e5).toISOString();
  db.prepare("UPDATE manual_payments SET created_at = ? WHERE id = ?").run(recent, others[2].id);
  assert.equal((await request("POST", "/api/manual-payments/start", { token: "cashier", body: { type: "Premium" } })).status, 503);

  const late = await request("POST", `/api/manual-payments/${others[1].id}/submit`, { body: details("Need") });
  assert.equal(late.status, 409);

  db.prepare("DELETE FROM manual_payments WHERE id LIKE 'filler-%'").run();
});

test("validates amounts, text, plans, and payment-specific fields", async () => {
  const draft = await start("Give", "other");
  for (const amount of ["0", "-1", "1.234", "abc", "", "1e3", null, true]) {
    const result = await request("POST", `/api/manual-payments/${draft.id}/submit`, { token: "other", body: details("Give", { amount }) });
    assert.equal(result.status, 400, `amount ${amount}`);
  }
  for (const extra of [
    { payment_from: "" },
    { payment_from: "x".repeat(121) },
    { bank_from: "x".repeat(101) },
    { purpose: "x".repeat(301) },
    { account_id: "missing" },
  ]) {
    const result = await request("POST", `/api/manual-payments/${draft.id}/submit`, { token: "other", body: details("Give", extra) });
    assert.equal(result.status, 400, JSON.stringify(extra));
  }
  const foreign = await request("POST", `/api/manual-payments/${draft.id}/submit`, { token: "member", body: details("Give") });
  assert.equal(foreign.status, 404);

  const tithe = await start("Tithe", "other");
  assert.equal((await request("POST", `/api/manual-payments/${tithe.id}/submit`, { token: "other", body: details("Tithe", { purpose: "x".repeat(301) }) })).status, 400);

  const premium = await start("Premium", "other");
  for (const extra of [{ plan_months: 2 }, { plan_months: 3, amount: "3000" }]) {
    assert.equal((await request("POST", `/api/manual-payments/${premium.id}/submit`, { token: "other", body: details("Premium", extra) })).status, 400);
  }

  const usd = await request("POST", "/api/admin/payment-accounts", {
    token: "master",
    body: { label: "Dollar account", bank_name: "Example Bank", account_number: "123456789", account_name: "CCC Meiran Central Parish", currency: "USD", swift: "ABCDEFGH", routing: "123456789" },
  });
  assert.equal(usd.status, 201);
  const payment = await submit("Give", { account_id: usd.data.account.id, amount: "12.34", anonymous: true }, "other");
  assert.equal(payment.currency, "USD");
  assert.equal(payment.amount, 12.34);
  assert.equal(payment.status, "pending");
});

test("confirming is idempotent and Premium payments extend membership", async () => {
  const db = getDb();
  db.prepare("UPDATE users SET premium_until = NULL WHERE id = 'member'").run();
  const first = await submit("Premium", { show_supporter: true });
  assert.equal(db.prepare("SELECT premium_until FROM users WHERE id = 'member'").get().premium_until, null);

  const results = await Promise.all([review(first.id), review(first.id)]);
  assert.deepEqual(results.map((r) => r.status), [200, 200]);
  assert.equal(results.filter((r) => r.data.changed).length, 1);
  const user1 = db.prepare("SELECT premium_until, premium_since FROM users WHERE id = 'member'").get();
  assert.ok(new Date(user1.premium_until) > new Date());
  assert.ok(user1.premium_since);

  const second = await submit("Premium", { plan_months: 3, amount: "8500" });
  const confirmed = await review(second.id, "confirm", { amount: "8400.25" });
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.data.payment.amount, 8400.25);
  const user2 = db.prepare("SELECT premium_until, premium_since FROM users WHERE id = 'member'").get();
  assert.equal(user2.premium_until, addMonths(user1.premium_until, 3));
  assert.equal(user2.premium_since, user1.premium_since);

  assert.equal((await review(second.id)).data.changed, false);
  assert.equal((await review(second.id, "reject", { reason: "No" })).status, 409);
  assert.equal(db.prepare("SELECT premium_until FROM users WHERE id = 'member'").get().premium_until, user2.premium_until);

  const audits = db.prepare("SELECT target FROM audit_log WHERE action = 'confirm_manual_payment'").all();
  assert.equal(audits.filter((row) => row.target.includes(first.id)).length, 1);
  const notes = await request("GET", "/api/notifications");
  assert.equal(notes.data.items.filter((item) => item.type === "payment" && item.body.includes("Thank you for supporting our growth.")).length, 2);

  db.prepare("UPDATE users SET premium_until = ? WHERE id = 'other'").run("2020-01-01T00:00:00.000Z");
  const expired = await submit("Premium", { plan_months: 12, amount: "25000" }, "other");
  assert.equal((await review(expired.id)).status, 200);
  const renewed = new Date(db.prepare("SELECT premium_until FROM users WHERE id = 'other'").get().premium_until);
  assert.ok(Math.abs(renewed - new Date(addMonths(new Date().toISOString(), 12))) < 10000);

  assert.equal(addMonths("2027-01-31T10:00:00.000Z", 1), "2027-02-28T10:00:00.000Z");

  const rejected = await submit("Tithe");
  assert.equal((await review(rejected.id, "reject", {})).status, 400);
  assert.equal((await review(rejected.id, "reject", { reason: "Wrong account" })).status, 200);
  const afterNotes = await request("GET", "/api/notifications");
  assert.ok(afterNotes.data.items.some((item) => item.body.includes("Wrong account")));
});

test("public lists show only confirmed Give and Need payments and hide anonymous names", async () => {
  const give = await submit("Give", { amount: "111" });
  const anonymous = await submit("Give", { amount: "222", anonymous: true });
  const need = await submit("Need", { amount: "333" });
  const anonymousNeed = await submit("Need", { amount: "444", anonymous: true });
  const tithe = await submit("Tithe", { amount: "555" });
  const premium = await submit("Premium", { show_supporter: false }, "limited");

  const list = async (type, token = "other") => (await request("GET", `/api/manual-payments/donations?type=${type}`, { token }));
  assert.equal((await list("Give")).data.donations.some((d) => d.amount === 111), false);

  for (const payment of [give, anonymous, need, anonymousNeed, tithe, premium]) {
    assert.equal((await review(payment.id)).status, 200);
  }

  const gifts = (await list("Give")).data.donations;
  assert.equal(gifts.find((d) => d.amount === 111).name, "Person member");
  assert.equal(gifts.find((d) => d.amount === 222).name, "Anonymous");
  const needs = (await list("Need")).data.donations;
  assert.equal(needs.find((d) => d.amount === 333).need_title, "Roof repair");
  assert.equal(needs.find((d) => d.amount === 444).name, "Anonymous");

  const all = JSON.stringify([gifts, needs]);
  assert.equal([...gifts, ...needs].some((d) => d.amount === 555 || d.amount === 3000), false);
  assert.equal(all.includes("receipt"), false);
  for (const type of ["Tithe", "Premium"]) assert.equal((await list(type)).status, 400);

  const adminGifts = (await list("Give", "master")).data.donations;
  assert.equal(adminGifts.find((d) => d.amount === 222).name, "Person member");

  const supporters = await request("GET", "/api/manual-payments/supporters", { token: "other" });
  assert.deepEqual(supporters.data.supporters, [{ name: "Person member" }]);

  const needList = await request("GET", "/api/needs");
  assert.equal(needList.data.needs.find((n) => n.id === "need-1").raised, 500 + 333 + 444);
});

test("only the master admin and permitted admins can manage payments", async () => {
  const payment = await submit("Give");
  const grant = await request("POST", "/api/admin/admins", { token: "master", body: { email: "limited@example.com", permissions: ["events"] } });
  assert.equal(grant.status, 200);

  for (const token of ["member", "limited", "cashier"]) {
    assert.equal((await request("GET", "/api/admin/manual-payments?type=Give", { token })).status, 403);
    assert.equal((await request("GET", "/api/admin/payment-accounts", { token })).status, 403);
    assert.equal((await request("POST", "/api/admin/payment-accounts/main-account/visibility", { token, body: { active: false } })).status, 403);
    assert.equal((await review(payment.id, "confirm", {}, token)).status, 403);
  }

  const selfGrant = await request("POST", "/api/admin/admins", { token: "limited", body: { email: "limited@example.com", permissions: ["payments"] } });
  assert.equal(selfGrant.status, 403);

  assert.equal((await request("POST", "/api/admin/admins", { token: "master", body: { email: "cashier@example.com", permissions: ["payments"] } })).status, 200);
  const me = await request("GET", "/api/me", { token: "cashier" });
  assert.ok(me.data.permissions.includes("payments"));

  const found = await request("GET", `/api/admin/manual-payments?type=Give&reference=${payment.reference}`, { token: "cashier" });
  assert.equal(found.status, 200);
  assert.ok(found.data.pending.some((item) => item.id === payment.id));
  assert.ok(found.data.pending.every((item) => item.reference.includes(payment.reference)));
  assert.equal((await review(payment.id, "confirm", {}, "cashier")).status, 200);

  await request("POST", "/api/admin/admins", { token: "master", body: { email: "cashier@example.com", permissions: ["events"] } });
  assert.equal((await request("GET", "/api/admin/manual-payments?type=Give", { token: "cashier" })).status, 403);
});

test("hidden accounts remain attached to old payments and accounts can be reordered", async () => {
  const invalid = await request("POST", "/api/admin/payment-accounts", {
    token: "master",
    body: { label: "Bad", bank_name: "Bank", account_number: "12", account_name: "Parish", currency: "NGN" },
  });
  assert.equal(invalid.status, 400);
  const badCurrency = await request("POST", "/api/admin/payment-accounts", {
    token: "master",
    body: { label: "Bad", bank_name: "Bank", account_number: "1234567890", account_name: "Parish", currency: "EUR" },
  });
  assert.equal(badCurrency.status, 400);

  const created = await request("POST", "/api/admin/payment-accounts", {
    token: "master",
    body: { label: "Second account", bank_name: "Second Bank", account_number: "1234567890", account_name: "Parish", currency: "NGN" },
  });
  assert.equal(created.status, 201);
  const id = created.data.account.id;
  const payment = await submit("Give", { account_id: id });

  const all = (await request("GET", "/api/admin/payment-accounts", { token: "master" })).data.accounts;
  const order = [id, ...all.filter((a) => a.id !== id).map((a) => a.id)];
  const reordered = await request("POST", "/api/admin/payment-accounts/reorder", { token: "master", body: { ids: order } });
  assert.equal(reordered.status, 200);
  assert.equal((await request("GET", "/api/manual-payments/accounts")).data.accounts[0].id, id);

  const edited = await request("POST", `/api/admin/payment-accounts/${id}`, {
    token: "master",
    body: { label: "Renamed account", bank_name: "Second Bank", account_number: "1234567890", account_name: "Parish", currency: "NGN" },
  });
  assert.equal(edited.status, 200);

  assert.equal((await request("POST", `/api/admin/payment-accounts/${id}/visibility`, { token: "master", body: { active: false } })).status, 200);
  assert.equal((await request("GET", "/api/manual-payments/accounts")).data.accounts.some((a) => a.id === id), false);
  assert.equal((await request("DELETE", `/api/admin/payment-accounts/${id}`, { token: "master" })).status, 405);
  assert.ok(getDb().prepare("SELECT id FROM payment_accounts WHERE id = ?").get(id));

  const admin = await request("GET", `/api/admin/manual-payments?type=Give&reference=${payment.reference}`, { token: "master" });
  const old = admin.data.pending.find((p) => p.id === payment.id);
  assert.equal(old.account.id, id);
  assert.equal(old.account.account_number, "1234567890");

  const draft = await start("Give");
  assert.equal((await request("POST", `/api/manual-payments/${draft.id}/submit`, { body: details("Give", { account_id: id }) })).status, 400);
});

test("receipts use upload safety rules and are private to the member and payment admins", async () => {
  const draft = await start("Tithe");
  for (const bad of [
    { filename: "receipt.html", content_type: "text/html", data: Buffer.from("<html><script>alert(1)</script></html>").toString("base64") },
    { filename: "receipt.png", content_type: "image/png", data: Buffer.from("MZ executable content").toString("base64") },
    { filename: "receipt.pdf", content_type: "application/pdf", data: Buffer.from("%PDF-1.4 /JavaScript (alert)").toString("base64") },
  ]) {
    const result = await request("POST", `/api/manual-payments/${draft.id}/submit`, { body: details("Tithe", { receipt: bad }) });
    assert.equal(result.status, 400);
    assert.equal(getDb().prepare("SELECT status FROM manual_payments WHERE id = ?").get(draft.id).status, "draft");
  }

  const payment = await submit("Tithe", { receipt });
  assert.ok(payment.receipt);
  const url = payment.receipt.url;
  const own = await request("GET", url);
  assert.equal(own.status, 200);
  assert.deepEqual(own.data, png);
  assert.match(own.headers.get("cache-control"), /no-store/);
  assert.equal(own.headers.get("x-content-type-options"), "nosniff");

  assert.equal((await request("GET", url, { token: "master" })).status, 200);
  assert.equal((await request("GET", url, { token: "other" })).status, 404);
  assert.equal((await request("GET", url, { token: "limited" })).status, 404);
  assert.equal((await request("GET", url, { token: null })).status, 401);

  await request("POST", "/api/admin/admins", { token: "master", body: { email: "cashier@example.com", permissions: ["payments"] } });
  assert.equal((await request("GET", url, { token: "cashier" })).status, 200);

  const without = await submit("Tithe");
  assert.equal(without.receipt, null);
});
