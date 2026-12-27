import crypto from "node:crypto";
import { getDb, withTransaction } from "./db.js";
import { hasPermission, isMasterUser, isStaff } from "./permissions.js";
import { SAFETY_MESSAGE, inspectUpload } from "./file-safety.js";

export const PREMIUM_PLANS = {
  1: 3000,
  3: 8500,
  6: 15000,
  12: 25000,
};
const TYPES = ["Premium", "Give", "Tithe", "Need"];
const THIRTY_DAYS = 30 * 864e5;

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

function audit(db, actor, action, target) {
  db.prepare("INSERT INTO audit_log (id, actor_id, action, target, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(crypto.randomUUID(), actor, action, String(target), new Date().toISOString());
}

function text(value, label, max, required = false) {
  if (value === undefined || value === null) value = "";
  if (typeof value !== "string") fail(400, `${label} must be text`);
  const clean = value.trim();
  if (required && !clean) fail(400, `${label} is required`);
  if (clean.length > max) fail(400, `${label} can be at most ${max} characters`);
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(clean)) fail(400, `${label} contains invalid characters`);
  return clean;
}

function bool(value, label) {
  if (value === undefined) return 0;
  if (typeof value !== "boolean") fail(400, `${label} must be true or false`);
  return value ? 1 : 0;
}

export function parseAmount(value) {
  if (typeof value !== "string" && typeof value !== "number") fail(400, "Enter a positive amount with at most 2 decimal places");
  const clean = String(value).trim();
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(clean)) fail(400, "Enter a positive amount with at most 2 decimal places");
  const [whole, fraction = ""] = clean.split(".");
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(minor) || minor <= 0 || minor > 100_000_000_000) {
    fail(400, "Enter a positive amount up to 1,000,000,000 with at most 2 decimal places");
  }
  return minor;
}

export function addMonths(from, months) {
  const date = new Date(from);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, last));
  return date.toISOString();
}

export function canManagePayments(user) {
  if (!user?.id) return false;
  const fresh = getDb().prepare("SELECT * FROM users WHERE id = ?").get(user.id);
  if (!fresh || fresh.deleted_at || fresh.suspended_at) return false;
  if (isMasterUser(fresh)) return true;
  return fresh.role === "admin" && hasPermission(fresh, "payments");
}

function requirePayments(user) {
  if (!canManagePayments(user)) fail(403, "You need permission to manage payments");
}

function accountView(row) {
  return {
    id: row.id,
    label: row.label,
    bank_name: row.bank_name,
    account_number: row.account_number,
    account_name: row.account_name,
    currency: row.currency,
    swift: row.swift,
    routing: row.routing,
    note: row.note,
    sort_order: row.sort_order,
    active: Boolean(row.active),
  };
}

function accounts(all = false) {
  return getDb()
    .prepare(`SELECT * FROM payment_accounts ${all ? "" : "WHERE active = 1"} ORDER BY sort_order, rowid`)
    .all()
    .map(accountView);
}

function validateAccount(body) {
  const account = {
    label: text(body.label, "Label", 80, true),
    bank_name: text(body.bank_name, "Bank name", 100, true),
    account_number: text(body.account_number, "Account number", 34, true),
    account_name: text(body.account_name, "Account name", 120, true),
    currency: body.currency,
    swift: text(body.swift, "SWIFT", 11, false).toUpperCase(),
    routing: text(body.routing, "Routing number", 20, false),
    note: text(body.note, "Note", 500, false),
  };
  if (!["NGN", "USD"].includes(account.currency)) fail(400, "Currency must be NGN or USD");
  if (account.currency === "NGN" && !/^\d{10}$/.test(account.account_number)) {
    fail(400, "An NGN account number must have 10 digits");
  }
  if (account.currency === "USD" && !/^[A-Za-z0-9]{4,34}$/.test(account.account_number)) {
    fail(400, "A USD account number must have 4 to 34 letters or digits");
  }
  if (account.swift && !/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(account.swift)) {
    fail(400, "SWIFT must have 8 or 11 letters and digits");
  }
  if (account.routing && !/^[A-Za-z0-9-]{3,20}$/.test(account.routing)) {
    fail(400, "Routing number must have 3 to 20 letters, digits, or hyphens");
  }
  return account;
}

function releaseExpired(db, now = Date.now()) {
  const cutoff = new Date(now - THIRTY_DAYS).toISOString();
  db.prepare(
    "UPDATE manual_payments SET reference_active = 0 WHERE reference_active = 1 AND COALESCE(submitted_at, created_at) <= ?"
  ).run(cutoff);
}

function expired(row, now = Date.now()) {
  return new Date(row.submitted_at || row.created_at).getTime() <= now - THIRTY_DAYS;
}

export function startPayment(userId, type, needId = null) {
  if (!TYPES.includes(type)) fail(400, "Choose a payment type");
  return withTransaction((db) => {
    releaseExpired(db);
    let need = null;
    if (type === "Need" && needId) {
      if (typeof needId !== "string") fail(400, "Choose a need");
      need = db.prepare("SELECT id FROM needs WHERE id = ?").get(needId);
      if (!need) fail(404, "Need not found");
    }
    let existing;
    if (type === "Need" && need) {
      existing = db.prepare(
        "SELECT * FROM manual_payments WHERE user_id = ? AND type = 'Need' AND status = 'draft' AND reference_active = 1 AND need_id = ? ORDER BY created_at DESC LIMIT 1"
      ).get(userId, need.id);
      if (!existing) {
        existing = db.prepare(
          "SELECT * FROM manual_payments WHERE user_id = ? AND type = 'Need' AND status = 'draft' AND reference_active = 1 AND need_id IS NULL ORDER BY created_at DESC LIMIT 1"
        ).get(userId);
        if (existing) {
          db.prepare("UPDATE manual_payments SET need_id = ? WHERE id = ?").run(need.id, existing.id);
          existing = db.prepare("SELECT * FROM manual_payments WHERE id = ?").get(existing.id);
        }
      }
    } else {
      existing = db.prepare(
        "SELECT * FROM manual_payments WHERE user_id = ? AND type = ? AND status = 'draft' AND reference_active = 1 ORDER BY created_at DESC LIMIT 1"
      ).get(userId, type);
    }
    if (existing) return existing;

    const used = new Set(db.prepare("SELECT reference FROM manual_payments WHERE reference_active = 1").all().map((row) => row.reference));
    const available = [];
    for (let number = 1000; number <= 9999; number += 1) {
      const value = String(number);
      if (!used.has(value)) available.push(value);
    }
    if (!available.length) fail(503, "No payment reference numbers are available right now. Please try again later.");
    const reference = available[crypto.randomInt(available.length)];

    const id = crypto.randomUUID();
    db.prepare("INSERT INTO manual_payments (id, user_id, type, reference, status, need_id, created_at) VALUES (?, ?, ?, ?, 'draft', ?, ?)")
      .run(id, userId, type, reference, need?.id || null, new Date().toISOString());
    return db.prepare("SELECT * FROM manual_payments WHERE id = ?").get(id);
  });
}

function paymentView(row, admin = false) {
  const db = getDb();
  const receipt = db.prepare("SELECT filename, content_type FROM manual_payment_receipts WHERE payment_id = ?").get(row.id);
  let account = null;
  if (row.account_snapshot) account = JSON.parse(row.account_snapshot);
  else if (row.account_id) {
    const current = db.prepare("SELECT * FROM payment_accounts WHERE id = ?").get(row.account_id);
    if (current) account = accountView(current);
  }
  const need = row.need_id ? db.prepare("SELECT title FROM needs WHERE id = ?").get(row.need_id) : null;
  const view = {
    id: row.id,
    type: row.type,
    reference: row.reference,
    remark: `${row.type} ${row.reference}`,
    status: row.status,
    need_id: row.need_id,
    need_title: need?.title || "",
    plan_months: row.plan_months,
    amount: row.amount_minor == null ? null : row.amount_minor / 100,
    currency: row.currency,
    payment_from: row.payment_from,
    bank_from: row.bank_from,
    account,
    purpose: row.purpose,
    anonymous: Boolean(row.anonymous),
    show_supporter: Boolean(row.show_supporter),
    rejection_reason: row.rejection_reason,
    created_at: row.created_at,
    submitted_at: row.submitted_at,
    reviewed_at: row.reviewed_at,
    receipt: receipt ? { filename: receipt.filename, content_type: receipt.content_type, url: `/api/manual-payments/${row.id}/receipt` } : null,
  };
  if (admin) {
    const member = db.prepare("SELECT display_name, email FROM users WHERE id = ?").get(row.user_id);
    view.member = { id: row.user_id, display_name: member?.display_name || "Member", email: member?.email || "" };
    view.original_amount = row.original_amount_minor == null ? null : row.original_amount_minor / 100;
  }
  return view;
}

function decodeReceipt(receipt, userId) {
  if (receipt === undefined || receipt === null) return null;
  if (typeof receipt !== "object" || Array.isArray(receipt)) fail(400, "Choose a valid receipt");
  const filename = text(receipt.filename, "Receipt filename", 255, true).split(/[\\/]/).pop();
  const data = receipt.data;
  if (typeof data !== "string" || !data.length || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
    fail(400, "Choose a valid receipt");
  }
  const bytes = Buffer.from(data, "base64");
  try {
    const checked = inspectUpload({ filename, bytes, declaredType: receipt.content_type || "" });
    return { filename, contentType: checked.contentType, bytes };
  } catch (error) {
    if (error.blocked || error.message === SAFETY_MESSAGE) {
      audit(getDb(), userId, "blocked_upload", userId);
      fail(400, SAFETY_MESSAGE);
    }
    throw error;
  }
}

export function submitPayment(user, id, body) {
  const db = getDb();
  const initial = db.prepare("SELECT * FROM manual_payments WHERE id = ? AND user_id = ?").get(id, user.id);
  if (!initial) fail(404, "Payment not found");
  if (initial.status !== "draft") return paymentView(initial);
  const receipt = decodeReceipt(body.receipt, user.id);

  return withTransaction((database) => {
    const payment = database.prepare("SELECT * FROM manual_payments WHERE id = ? AND user_id = ?").get(id, user.id);
    if (!payment) fail(404, "Payment not found");
    if (payment.status !== "draft") return paymentView(payment);

    releaseExpired(database);
    const conflict = database.prepare(
      "SELECT id FROM manual_payments WHERE reference = ? AND reference_active = 1 AND id != ?"
    ).get(payment.reference, payment.id);
    if (conflict) fail(409, "This reference number has expired and is now used by another payment. Please contact the parish so an admin can check your transfer.");

    const accountId = text(body.account_id, "Account paid into", 100, true);
    const account = database.prepare("SELECT * FROM payment_accounts WHERE id = ?").get(accountId);
    if (!account || !account.active) fail(400, "Choose an active account to pay into");
    if (body.currency !== undefined && body.currency !== account.currency) {
      fail(409, "The currency of this account has changed. Reload the page and check the account details.");
    }

    const paymentFrom = text(body.payment_from, "Payment from", 120, true);
    const bankFrom = text(body.bank_from, "Bank paid from", 100, true);
    let amount;
    let plan = null;
    let needId = null;
    let purpose = "";

    if (payment.type === "Premium") {
      const rawPlan = body.plan_months;
      if (!["number", "string"].includes(typeof rawPlan) || !Object.hasOwn(PREMIUM_PLANS, String(rawPlan))) {
        fail(400, "Choose a Premium plan");
      }
      plan = Number(rawPlan);
      if (account.currency === "NGN") {
        amount = PREMIUM_PLANS[plan] * 100;
        if (body.amount !== undefined && body.amount !== "" && parseAmount(body.amount) !== amount) {
          fail(400, "The amount must match the selected Premium plan");
        }
      } else {
        amount = parseAmount(body.amount);
      }
    } else {
      amount = parseAmount(body.amount);
    }

    if (payment.type === "Need") {
      needId = text(body.need_id, "Need", 100, true);
      if (!database.prepare("SELECT id FROM needs WHERE id = ?").get(needId)) fail(400, "Choose an existing need");
    }
    if (payment.type === "Give") purpose = text(body.purpose, "Purpose", 300, false);
    else if (body.purpose !== undefined && body.purpose !== "") fail(400, "Purpose is only available for Give");

    const anonymous = bool(body.anonymous, "Anonymous");
    const supporter = bool(body.show_supporter, "Show my name on the Supporters list");
    const now = new Date().toISOString();
    database.prepare(
      `UPDATE manual_payments SET status = 'pending', reference_active = 1, need_id = ?, plan_months = ?,
       amount_minor = ?, original_amount_minor = ?, currency = ?, payment_from = ?, bank_from = ?,
       account_id = ?, account_snapshot = ?, purpose = ?, anonymous = ?, show_supporter = ?, submitted_at = ?
       WHERE id = ? AND status = 'draft'`
    ).run(
      needId, plan, amount, amount, account.currency, paymentFrom, bankFrom,
      account.id, JSON.stringify(accountView(account)), purpose,
      payment.type === "Tithe" ? 1 : ["Give", "Need"].includes(payment.type) ? anonymous : 0,
      payment.type === "Premium" ? supporter : 0,
      now, id
    );
    if (receipt) {
      database.prepare("INSERT INTO manual_payment_receipts (payment_id, filename, content_type, bytes, created_at) VALUES (?, ?, ?, ?, ?)")
        .run(id, receipt.filename, receipt.contentType, receipt.bytes, now);
    }
    audit(database, user.id, "submit_manual_payment", `${id}:${payment.type} ${payment.reference}`);
    return paymentView(database.prepare("SELECT * FROM manual_payments WHERE id = ?").get(id));
  });
}

function money(minor, currency) {
  return `${currency === "USD" ? "$" : "₦"}${(minor / 100).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
}

export function reviewPayment(admin, id, action, body = {}) {
  return withTransaction((db) => {
    requirePayments(admin);
    const payment = db.prepare("SELECT * FROM manual_payments WHERE id = ?").get(id);
    if (!payment || payment.status === "draft") fail(404, "Payment not found");
    const target = action === "confirm" ? "confirmed" : "rejected";
    if (payment.status === target) return { changed: false, payment: paymentView(payment, true) };
    if (payment.status !== "pending") fail(409, `This payment has already been ${payment.status}`);

    const now = new Date().toISOString();
    let message;
    if (action === "confirm") {
      const amount = body.amount === undefined || body.amount === null ? payment.amount_minor : parseAmount(body.amount);
      db.prepare(
        "UPDATE manual_payments SET status = 'confirmed', reference_active = 0, amount_minor = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ? AND status = 'pending'"
      ).run(amount, now, admin.id, id);
      let until = null;
      if (payment.type === "Premium") {
        const member = db.prepare("SELECT premium_until FROM users WHERE id = ?").get(payment.user_id);
        if (!member) fail(404, "Member not found");
        const base = member.premium_until && new Date(member.premium_until).getTime() > Date.now()
          ? member.premium_until
          : now;
        until = addMonths(base, payment.plan_months);
        db.prepare("UPDATE users SET premium_until = ?, premium_since = COALESCE(premium_since, ?) WHERE id = ?")
          .run(until, now, payment.user_id);
        message = `Your payment ${payment.type} ${payment.reference} was confirmed. Thank you for supporting our growth.`;
      } else {
        message = `Your payment ${payment.type} ${payment.reference} of ${money(amount, payment.currency)} was confirmed. Thank you.`;
      }
      audit(db, admin.id, "confirm_manual_payment", JSON.stringify({
        id, reference: `${payment.type} ${payment.reference}`, currency: payment.currency,
        original_amount: payment.original_amount_minor / 100, amount: amount / 100,
        ...(until ? { premium_until: until } : {}),
      }));
    } else {
      const reason = text(body.reason, "Reason", 500, true);
      db.prepare(
        "UPDATE manual_payments SET status = 'rejected', reference_active = 0, rejection_reason = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ? AND status = 'pending'"
      ).run(reason, now, admin.id, id);
      message = `Your payment ${payment.type} ${payment.reference} was rejected. Reason: ${reason}`;
      audit(db, admin.id, "reject_manual_payment", JSON.stringify({ id, reference: `${payment.type} ${payment.reference}`, reason }));
    }
    db.prepare("INSERT INTO notifications (id, user_id, type, body, created_at) VALUES (?, ?, 'payment', ?, ?)")
      .run(crypto.randomUUID(), payment.user_id, message, now);
    return { changed: true, payment: paymentView(db.prepare("SELECT * FROM manual_payments WHERE id = ?").get(id), true) };
  });
}

export function publicDonations(user, type) {
  if (!["Give", "Need"].includes(type)) fail(400, "Only Give and Need donations are public");
  const admin = Boolean(user && isStaff(user));
  const rows = getDb().prepare(
    `SELECT p.id, p.type, p.amount_minor, p.currency, p.anonymous, p.need_id, p.reviewed_at,
            u.display_name, u.deleted_at, n.title AS need_title
     FROM manual_payments p
     JOIN users u ON u.id = p.user_id
     LEFT JOIN needs n ON n.id = p.need_id
     WHERE p.status = 'confirmed' AND p.type = ? AND p.type IN ('Give', 'Need')
     ORDER BY p.reviewed_at DESC, p.rowid DESC LIMIT 200`
  ).all(type);
  return rows.map((row) => {
    const hidden = Boolean(row.anonymous || row.deleted_at);
    const name = hidden && !admin ? "Anonymous" : row.display_name || "Member";
    return {
      name,
      amount: row.amount_minor / 100,
      currency: row.currency,
      ...(type === "Need" ? { need_id: row.need_id, need_title: row.need_title || "" } : {}),
      ...(admin && row.anonymous ? { anonymous: true } : {}),
    };
  });
}

export function supporters() {
  return getDb().prepare(
    `SELECT DISTINCT u.id, u.display_name
     FROM manual_payments p JOIN users u ON u.id = p.user_id
     WHERE p.type = 'Premium' AND p.status = 'confirmed' AND p.show_supporter = 1
       AND u.deleted_at IS NULL
     ORDER BY u.display_name COLLATE NOCASE`
  ).all().map((row) => ({ name: row.display_name || "Member" }));
}

export async function handleManualPayments(req, res, { requireUser, readBody }) {
  const url = new URL(req.url, "http://127.0.0.1");
  const path = url.pathname;
  const method = req.method;
  const owned =
    path === "/api/manual-payments" || path.startsWith("/api/manual-payments/") ||
    path === "/api/admin/manual-payments" || path.startsWith("/api/admin/manual-payments/") ||
    path === "/api/admin/payment-accounts" || path.startsWith("/api/admin/payment-accounts/");
  if (!owned) return false;

  const user = await requireUser(req);
  const db = getDb();
  const body = async (limit) => {
    const value = await readBody(req, limit);
    if (!value || typeof value !== "object" || Array.isArray(value)) fail(400, "Invalid request");
    return value;
  };
  const done = (status, data) => {
    json(res, status, data);
    return true;
  };

  if (method === "GET" && path === "/api/manual-payments/accounts") return done(200, { accounts: accounts() });

  if (method === "POST" && path === "/api/manual-payments/start") {
    const input = await body();
    const payment = startPayment(user.id, input.type, input.need_id || null);
    return done(200, { payment: paymentView(payment), accounts: accounts() });
  }

  if (method === "GET" && path === "/api/manual-payments/mine") {
    const type = url.searchParams.get("type");
    if (!TYPES.includes(type)) fail(400, "Choose a payment type");
    const rows = db.prepare(
      "SELECT * FROM manual_payments WHERE user_id = ? AND type = ? AND status != 'draft' ORDER BY submitted_at DESC LIMIT 50"
    ).all(user.id, type);
    return done(200, { payments: rows.map((row) => paymentView(row)) });
  }

  if (method === "GET" && path === "/api/manual-payments/donations") {
    return done(200, { donations: publicDonations(user, url.searchParams.get("type")) });
  }

  if (method === "GET" && path === "/api/manual-payments/supporters") {
    return done(200, { supporters: supporters() });
  }

  let match = path.match(/^\/api\/manual-payments\/([^/]+)\/(submit|receipt|need)$/);
  if (match) {
    const [, id, action] = match;
    if (method === "POST" && action === "submit") {
      const input = await body(72 * 1024 * 1024);
      return done(200, { payment: submitPayment(user, id, input) });
    }
    if (method === "POST" && action === "need") {
      const input = await body();
      const needId = text(input.need_id, "Need", 100, true);
      withTransaction((database) => {
        const payment = database.prepare("SELECT * FROM manual_payments WHERE id = ? AND user_id = ?").get(id, user.id);
        if (!payment || payment.type !== "Need" || payment.status !== "draft") fail(404, "Payment not found");
        if (!database.prepare("SELECT id FROM needs WHERE id = ?").get(needId)) fail(400, "Choose an existing need");
        database.prepare("UPDATE manual_payments SET need_id = ? WHERE id = ?").run(needId, id);
      });
      return done(200, { ok: true });
    }
    if (method === "GET" && action === "receipt") {
      const payment = db.prepare("SELECT user_id FROM manual_payments WHERE id = ?").get(id);
      if (!payment || (payment.user_id !== user.id && !canManagePayments(user))) fail(404, "Receipt not found");
      const receipt = db.prepare("SELECT * FROM manual_payment_receipts WHERE payment_id = ?").get(id);
      if (!receipt) fail(404, "Receipt not found");
      const bytes = Buffer.from(receipt.bytes);
      const checked = inspectUpload({ filename: receipt.filename, bytes, declaredType: receipt.content_type });
      const fallback = receipt.filename.replace(/[^A-Za-z0-9._-]/g, "_") || "receipt";
      res.writeHead(200, {
        "content-type": checked.contentType,
        "content-length": bytes.length,
        "content-disposition": `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(receipt.filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
      });
      res.end(bytes);
      return true;
    }
  }

  if (path === "/api/admin/payment-accounts" || path.startsWith("/api/admin/payment-accounts/")) {
    requirePayments(user);
    if (method === "GET" && path === "/api/admin/payment-accounts") return done(200, { accounts: accounts(true) });

    if (method === "POST" && path === "/api/admin/payment-accounts") {
      const input = validateAccount(await body());
      const result = withTransaction((database) => {
        requirePayments(user);
        const id = crypto.randomUUID();
        const order = database.prepare("SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM payment_accounts").get().next;
        database.prepare(
          `INSERT INTO payment_accounts (id, label, bank_name, account_number, account_name, currency, swift, routing, note, sort_order, active)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
        ).run(id, input.label, input.bank_name, input.account_number, input.account_name, input.currency, input.swift, input.routing, input.note, order);
        audit(database, user.id, "add_payment_account", id);
        return accountView(database.prepare("SELECT * FROM payment_accounts WHERE id = ?").get(id));
      });
      return done(201, { account: result });
    }

    if (method === "POST" && path === "/api/admin/payment-accounts/reorder") {
      const input = await body();
      withTransaction((database) => {
        requirePayments(user);
        const ids = input.ids;
        const existing = database.prepare("SELECT id FROM payment_accounts").all().map((row) => row.id);
        if (!Array.isArray(ids) || ids.length !== existing.length || new Set(ids).size !== ids.length ||
            ids.some((id) => typeof id !== "string" || !existing.includes(id))) {
          fail(400, "Include every payment account once when reordering");
        }
        ids.forEach((id, index) => database.prepare("UPDATE payment_accounts SET sort_order = ? WHERE id = ?").run(index, id));
        audit(database, user.id, "reorder_payment_accounts", ids.join(","));
      });
      return done(200, { accounts: accounts(true) });
    }

    match = path.match(/^\/api\/admin\/payment-accounts\/([^/]+)(?:\/(visibility))?$/);
    if (match && method === "POST") {
      const [, id, action] = match;
      const input = await body();
      const result = withTransaction((database) => {
        requirePayments(user);
        if (!database.prepare("SELECT id FROM payment_accounts WHERE id = ?").get(id)) fail(404, "Payment account not found");
        if (action === "visibility") {
          if (typeof input.active !== "boolean") fail(400, "Choose whether the account is active");
          database.prepare("UPDATE payment_accounts SET active = ? WHERE id = ?").run(input.active ? 1 : 0, id);
          audit(database, user.id, input.active ? "show_payment_account" : "hide_payment_account", id);
        } else {
          const clean = validateAccount(input);
          database.prepare(
            `UPDATE payment_accounts SET label = ?, bank_name = ?, account_number = ?, account_name = ?,
             currency = ?, swift = ?, routing = ?, note = ? WHERE id = ?`
          ).run(clean.label, clean.bank_name, clean.account_number, clean.account_name, clean.currency, clean.swift, clean.routing, clean.note, id);
          audit(database, user.id, "edit_payment_account", id);
        }
        return accountView(database.prepare("SELECT * FROM payment_accounts WHERE id = ?").get(id));
      });
      return done(200, { account: result });
    }
    fail(405, "Payment accounts can only be added, edited, reordered, or hidden");
  }

  if (path === "/api/admin/manual-payments" || path.startsWith("/api/admin/manual-payments/")) {
    requirePayments(user);
    if (method === "GET" && path === "/api/admin/manual-payments") {
      const type = url.searchParams.get("type");
      if (!TYPES.includes(type)) fail(400, "Choose a payment type");
      let search = text(url.searchParams.get("reference") || "", "Reference", 30, false);
      if (search) {
        const parts = search.match(/^(?:(Premium|Give|Tithe|Need)\s*)?(\d{1,4})$/i);
        if (!parts) fail(400, "Search by the 4-digit reference number");
        search = parts[2];
      }
      const params = [type];
      let where = "type = ? AND status != 'draft'";
      if (search) {
        where += " AND reference LIKE ?";
        params.push(`%${search}%`);
      }
      const pending = db.prepare(
        `SELECT * FROM manual_payments WHERE ${where} AND status = 'pending' ORDER BY submitted_at ASC`
      ).all(...params).map((row) => paymentView(row, true));
      const history = db.prepare(
        `SELECT * FROM manual_payments WHERE ${where} AND status IN ('confirmed', 'rejected') ORDER BY reviewed_at DESC LIMIT 100`
      ).all(...params).map((row) => paymentView(row, true));
      const result = { pending, history };
      if (type === "Premium") {
        result.members = db.prepare(
          `SELECT id, display_name, email, premium_until, premium_since FROM users
           WHERE premium_until IS NOT NULL AND julianday(premium_until) > julianday('now') AND deleted_at IS NULL
           ORDER BY premium_until`
        ).all();
      }
      return done(200, result);
    }
    match = path.match(/^\/api\/admin\/manual-payments\/([^/]+)\/(confirm|reject)$/);
    if (match && method === "POST") {
      const input = await body();
      return done(200, reviewPayment(user, match[1], match[2], input));
    }
  }

  fail(404, "Not found");
}
