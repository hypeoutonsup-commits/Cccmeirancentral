import crypto from "node:crypto";
import { getDb } from "./db.js";
import { flags, notify } from "./part2.js";
import { hasPermission, requirePermission } from "./permissions.js";
import { publicAppUrl } from "./public-url.js";

function nowIso() {
  return new Date().toISOString();
}

function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

function audit(actorId, action, target) {
  getDb()
    .prepare("INSERT INTO audit_log (id, actor_id, action, target, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(crypto.randomUUID(), actorId, action, target || "", nowIso());
}

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

function publicPrayer(row, viewer) {
  const comments = getDb()
    .prepare("SELECT id, user_id, author_name, body, created_at FROM prayer_comments WHERE request_id = ? ORDER BY created_at")
    .all(row.id);
  const likes = getDb()
    .prepare("SELECT COUNT(*) AS count FROM reactions WHERE target_type = 'prayer' AND target_id = ? AND kind = 'like'")
    .get(row.id).count;
  const liked = viewer
    ? Boolean(getDb().prepare("SELECT id FROM reactions WHERE user_id = ? AND target_type = 'prayer' AND target_id = ? AND kind = 'like'").get(viewer.id, row.id))
    : false;
  return {
    id: row.id,
    author_name: row.author_name || "Member",
    body: row.body,
    created_at: row.created_at,
    status: row.status,
    likes,
    liked,
    replies: comments,
  };
}

function repliesFor(requestId) {
  return getDb()
    .prepare("SELECT id, body, created_at FROM prayer_replies WHERE request_id = ? ORDER BY created_at")
    .all(requestId);
}

function canReadPrivate(user, row) {
  if (!row || row.visibility !== "private") return false;
  if (row.user_id === user.id) return true;
  return hasPermission(user, "prayer");
}

function teamEmails() {
  const row = getDb().prepare("SELECT value FROM prayer_settings WHERE key = 'team_emails'").get();
  if (!row?.value) return [];
  try {
    const parsed = JSON.parse(row.value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

async function sendPrayerNotice(memberName, site = "") {
  if (!flags().prayer_email_enabled) return;
  const provider = flags().email_provider;
  if (provider !== "resend" || !process.env.EMAIL_API_KEY || !process.env.EMAIL_FROM) return;
  const recipients = teamEmails();
  if (!recipients.length) return;
  const base = String(site || process.env.PUBLIC_APP_URL || "").trim().replace(/\/$/, "");
  const text = base
    ? `New private prayer request from ${memberName}, open the Admin Panel to read it. ${base}`
    : `New private prayer request from ${memberName}, open the Admin Panel to read it`;
  await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.EMAIL_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM,
      to: recipients,
      subject: "New private prayer request",
      text,
    }),
  }).catch(() => {});
}

export async function handlePrayer(req, res, { requireUser, readBody }) {
  const url = new URL(req.url, "http://127.0.0.1");
  const path = url.pathname;
  const method = req.method || "GET";
  const owned =
    path === "/api/prayers" ||
    path.startsWith("/api/prayers/") ||
    path.startsWith("/api/admin/prayers");
  if (!owned) return false;

  if (method === "GET" && path === "/api/prayers") {
    const user = await requireUser(req);
    const rows = getDb()
      .prepare("SELECT * FROM prayer_requests WHERE visibility = 'public' AND status != 'hidden' ORDER BY created_at DESC")
      .all();
    json(res, 200, { prayers: rows.map((row) => publicPrayer(row, user)) });
    return true;
  }

  if (method === "POST" && path === "/api/prayers") {
    const user = await requireUser(req);
    const body = await readBody(req);
    const text = String(body.body || "").trim();
    if (!text) fail(400, "Write a prayer request");
    const visibility = body.visibility === "private" ? "private" : "public";
    const limit = visibility === "private" ? 2000 : 1000;
    if (text.length > limit) fail(400, `Prayer request must be ${limit} characters or fewer`);
    const id = crypto.randomUUID();
    getDb()
      .prepare(
        `INSERT INTO prayer_requests (id, user_id, visibility, title, body, status, created_at, author_name, contact_requested)
         VALUES (?, ?, ?, ?, ?, 'new', ?, ?, ?)`
      )
      .run(
        id,
        user.id,
        visibility,
        visibility === "private" ? String(body.title || "").trim().slice(0, 120) : "",
        text,
        nowIso(),
        user.display_name || "Member",
        visibility === "private" && body.contact_requested ? 1 : 0
      );
    if (visibility === "private") {
      await sendPrayerNotice(user.display_name || "Member", publicAppUrl(req));
    }
    json(res, 201, { id });
    return true;
  }

  if (method === "GET" && path === "/api/prayers/mine") {
    const user = await requireUser(req);
    const rows = getDb()
      .prepare("SELECT * FROM prayer_requests WHERE user_id = ? AND visibility = 'private' ORDER BY created_at DESC")
      .all(user.id);
    json(res, 200, {
      requests: rows.map((row) => ({
        id: row.id,
        title: row.title || "",
        body: row.body,
        status: row.status,
        created_at: row.created_at,
        replies: repliesFor(row.id),
      })),
    });
    return true;
  }

  if (method === "GET" && path.startsWith("/api/prayers/") && !path.endsWith("/close") && !path.endsWith("/reply") && !path.endsWith("/amen")) {
    const user = await requireUser(req);
    const id = path.slice("/api/prayers/".length);
    const row = getDb().prepare("SELECT * FROM prayer_requests WHERE id = ?").get(id);
    if (!row) fail(404, "Prayer request not found");
    if (row.visibility === "private") {
      if (!canReadPrivate(user, row)) fail(403, "Not allowed");
      if (hasPermission(user, "prayer") && row.user_id !== user.id) audit(user.id, "view_private_prayer", row.id);
      json(res, 200, {
        request: {
          id: row.id,
          title: row.title || "",
          body: row.body,
          status: row.status,
          created_at: row.created_at,
          visibility: "private",
          replies: repliesFor(row.id),
        },
      });
      return true;
    }
    if (row.status === "hidden" && !hasPermission(user, "reports")) fail(404, "Prayer request not found");
    json(res, 200, { request: publicPrayer(row, user) });
    return true;
  }

  if (method === "POST" && path === "/api/prayers/reply") {
    const user = await requireUser(req);
    const body = await readBody(req);
    const row = getDb().prepare("SELECT * FROM prayer_requests WHERE id = ?").get(body.id);
    if (!row || row.visibility !== "public" || row.status === "hidden") fail(404, "Prayer request not found");
    const text = String(body.body || "").trim();
    if (!text) fail(400, "Write a reply");
    const id = crypto.randomUUID();
    getDb()
      .prepare("INSERT INTO prayer_comments (id, request_id, user_id, author_name, body, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(id, row.id, user.id, user.display_name || "Member", text.slice(0, 1000), nowIso());
    json(res, 201, { id });
    return true;
  }

  if (method === "POST" && path === "/api/prayers/amen") {
    const user = await requireUser(req);
    const body = await readBody(req);
    const row = getDb().prepare("SELECT * FROM prayer_requests WHERE id = ?").get(body.id);
    if (!row || row.visibility !== "public" || row.status === "hidden") fail(404, "Prayer request not found");
    const existing = getDb()
      .prepare("SELECT id FROM reactions WHERE user_id = ? AND target_type = 'prayer' AND target_id = ? AND kind = 'like'")
      .get(user.id, row.id);
    if (existing) getDb().prepare("DELETE FROM reactions WHERE id = ?").run(existing.id);
    else {
      getDb()
        .prepare("INSERT INTO reactions (id, user_id, target_type, target_id, kind, created_at) VALUES (?, ?, 'prayer', ?, 'like', ?)")
        .run(crypto.randomUUID(), user.id, row.id, nowIso());
    }
    json(res, 200, publicPrayer(row, user));
    return true;
  }

  if (method === "POST" && path === "/api/prayers/close") {
    const user = await requireUser(req);
    const body = await readBody(req);
    const row = getDb().prepare("SELECT * FROM prayer_requests WHERE id = ?").get(body.id);
    if (!row || row.visibility !== "private" || row.user_id !== user.id) fail(403, "Not allowed");
    getDb().prepare("UPDATE prayer_requests SET status = 'closed' WHERE id = ?").run(row.id);
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "POST" && path === "/api/prayers/hide") {
    const user = await requireUser(req);
    requirePermission(user, "reports");
    const body = await readBody(req);
    const row = getDb().prepare("SELECT * FROM prayer_requests WHERE id = ?").get(body.id);
    if (!row || row.visibility !== "public") fail(404, "Prayer request not found");
    getDb().prepare("UPDATE prayer_requests SET status_before_hide = ?, status = 'hidden' WHERE id = ?").run(row.status, row.id);
    audit(user.id, "hide_public_prayer", row.id);
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "POST" && path === "/api/prayers/restore") {
    const user = await requireUser(req);
    requirePermission(user, "reports");
    const body = await readBody(req);
    const row = getDb().prepare("SELECT * FROM prayer_requests WHERE id = ?").get(body.id);
    if (!row || row.visibility !== "public" || row.status !== "hidden") fail(404, "Prayer request not found");
    const restored = ["new", "replied", "closed"].includes(row.status_before_hide) ? row.status_before_hide : "new";
    getDb().prepare("UPDATE prayer_requests SET status = ?, status_before_hide = NULL WHERE id = ?").run(restored, row.id);
    audit(user.id, "restore_public_prayer", row.id);
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "GET" && path === "/api/admin/prayers") {
    const user = await requireUser(req);
    requirePermission(user, "prayer");
    const phrase = String(url.searchParams.get("q") || "").trim().toLowerCase();
    const counts = {
      new: getDb().prepare("SELECT COUNT(*) AS count FROM prayer_requests WHERE visibility = 'private' AND status = 'new'").get().count,
      replied: getDb().prepare("SELECT COUNT(*) AS count FROM prayer_requests WHERE visibility = 'private' AND status = 'replied'").get().count,
      closed: getDb().prepare("SELECT COUNT(*) AS count FROM prayer_requests WHERE visibility = 'private' AND status = 'closed'").get().count,
    };
    let rows = getDb()
      .prepare("SELECT * FROM prayer_requests WHERE visibility = 'private' ORDER BY created_at DESC")
      .all();
    if (phrase) {
      rows = rows.filter((row) => `${row.author_name} ${row.title} ${row.body}`.toLowerCase().includes(phrase));
    }
    const latest = rows.slice(0, 10);
    for (const row of latest) audit(user.id, "view_private_prayer", row.id);
    json(res, 200, {
      counts,
      requests: latest.map((row) => ({
        id: row.id,
        member_name: row.author_name || "Member",
        title: row.title || "",
        body: row.body,
        status: row.status,
        created_at: row.created_at,
        contact_requested: Boolean(row.contact_requested),
        replies: repliesFor(row.id),
      })),
    });
    return true;
  }

  if (method === "POST" && path === "/api/admin/prayers/reply") {
    const user = await requireUser(req);
    requirePermission(user, "prayer");
    const body = await readBody(req);
    const row = getDb().prepare("SELECT * FROM prayer_requests WHERE id = ?").get(body.id);
    if (!row || row.visibility !== "private") fail(404, "Prayer request not found");
    const text = String(body.body || "").trim();
    if (!text) fail(400, "Write a reply");
    getDb()
      .prepare("INSERT INTO prayer_replies (id, request_id, admin_id, body, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(crypto.randomUUID(), row.id, user.id, text.slice(0, 2000), nowIso());
    if (row.status !== "closed") getDb().prepare("UPDATE prayer_requests SET status = 'replied' WHERE id = ?").run(row.id);
    audit(user.id, "reply_private_prayer", row.id);
    notify(row.user_id, "prayer", "Your prayer request has a reply");
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "POST" && path === "/api/admin/prayers/close") {
    const user = await requireUser(req);
    requirePermission(user, "prayer");
    const body = await readBody(req);
    const row = getDb().prepare("SELECT * FROM prayer_requests WHERE id = ?").get(body.id);
    if (!row || row.visibility !== "private") fail(404, "Prayer request not found");
    getDb().prepare("UPDATE prayer_requests SET status = 'closed' WHERE id = ?").run(row.id);
    audit(user.id, "close_private_prayer", row.id);
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "POST" && path === "/api/admin/prayers/reopen") {
    const user = await requireUser(req);
    requirePermission(user, "prayer");
    const body = await readBody(req);
    const row = getDb().prepare("SELECT * FROM prayer_requests WHERE id = ?").get(body.id);
    if (!row || row.visibility !== "private") fail(404, "Prayer request not found");
    const hasReply = getDb().prepare("SELECT id FROM prayer_replies WHERE request_id = ? LIMIT 1").get(row.id);
    getDb().prepare("UPDATE prayer_requests SET status = ? WHERE id = ?").run(hasReply ? "replied" : "new", row.id);
    audit(user.id, "reopen_private_prayer", row.id);
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "GET" && path === "/api/admin/prayers/settings") {
    const user = await requireUser(req);
    requirePermission(user, "prayer");
    json(res, 200, {
      emails: teamEmails(),
      prayer_email_enabled: Boolean(flags().prayer_email_enabled),
      email_provider: flags().email_provider,
    });
    return true;
  }

  if (method === "POST" && path === "/api/admin/prayers/settings") {
    const user = await requireUser(req);
    requirePermission(user, "prayer");
    const body = await readBody(req);
    const raw = Array.isArray(body.emails) ? body.emails : String(body.emails || "").split(/[,\n]/);
    const emails = [...new Set(raw.map((item) => String(item || "").trim().toLowerCase()).filter(Boolean))];
    if (emails.length > 5) fail(400, "Use up to 5 email addresses");
    if (emails.some((email) => !validEmail(email))) fail(400, "Enter a valid email address");
    getDb()
      .prepare("INSERT INTO prayer_settings (key, value) VALUES ('team_emails', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(JSON.stringify(emails));
    audit(user.id, "save_prayer_settings", String(emails.length));
    json(res, 200, { emails, prayer_email_enabled: Boolean(flags().prayer_email_enabled) });
    return true;
  }

  if (method === "GET" && path === "/api/admin/prayers/hidden") {
    const user = await requireUser(req);
    requirePermission(user, "reports");
    const rows = getDb()
      .prepare("SELECT id, author_name, body, created_at, status FROM prayer_requests WHERE visibility = 'public' AND status = 'hidden' ORDER BY created_at DESC")
      .all();
    json(res, 200, { prayers: rows });
    return true;
  }

  fail(404, "Not found");
}
