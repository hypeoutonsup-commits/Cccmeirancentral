import crypto from "node:crypto";
import { getDb } from "./db.js";
import { hasPermission, isMasterUser } from "./permissions.js";
import { resolveBibleReference } from "./bible-reference.js";
import {
  dailyLimit, explainReference, fail, markExplanationChanged, providerConfig,
  savedExplanation, serializeExplanation,
} from "./explanations.js";
import { addDailyReading, editDailyReading, listDailyReadings } from "./daily-readings.js";
import { exportDailyReadings, importDailyReadings, previewDailyImport } from "./daily-readings-import.js";

function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

function audit(user, action, target) {
  getDb().prepare("INSERT INTO audit_log (id, actor_id, action, target, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(crypto.randomUUID(), user.id, action, String(target || ""), new Date().toISOString());
}

function allowed(user) {
  return Boolean(user && (isMasterUser(user) || hasPermission(user, "about") || hasPermission(user, "home_content")));
}

export async function handleReadings(req, res, { requireUser, readBody }) {
  const url = new URL(req.url, "http://127.0.0.1");
  const path = url.pathname;
  const method = req.method;
  const member = path === "/api/explanations" || path.startsWith("/api/explanations/");
  const adminExplanations = path === "/api/admin/explanations" || path.startsWith("/api/admin/explanations/");
  const adminReadings = path === "/api/admin/daily-readings" || path.startsWith("/api/admin/daily-readings/");
  if (!member && !adminExplanations && !adminReadings) return false;

  const user = await requireUser(req);
  const db = getDb();
  const bodyOf = async (limit = 50000) => {
    const body = await readBody(req, limit);
    if (!body || typeof body !== "object" || Array.isArray(body)) fail(400, "Invalid request");
    return body;
  };
  const done = (status, body) => {
    json(res, status, body);
    return true;
  };

  if (member) {
    if (method === "GET" && path === "/api/explanations/status") {
      return done(200, { enabled: Boolean(providerConfig()) });
    }
    if (method === "POST" && path === "/api/explanations") {
      const body = await bodyOf(5000);
      resolveBibleReference(body.reference);
      if (!providerConfig()) fail(503, "Explanations are not configured. Try again later");
      return done(200, await explainReference(body.reference, { userId: user.id }));
    }
    if (method === "POST" && path === "/api/explanations/report") {
      const body = await bodyOf(5000);
      const passage = resolveBibleReference(body.reference);
      const saved = savedExplanation(passage.reference);
      if (!saved) fail(404, "Explanation not found");
      if (body.reason != null && typeof body.reason !== "string") fail(400, "Invalid report reason");
      const reason = String(body.reason || "Reported explanation").trim().slice(0, 500) || "Reported explanation";
      db.prepare(
        `INSERT INTO verse_explanation_reports (id, reference_key, user_id, reason, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(reference_key, user_id) DO UPDATE SET reason = excluded.reason`
      ).run(crypto.randomUUID(), passage.key, user.id, reason, new Date().toISOString());
      return done(200, { ok: true });
    }
    fail(404, "Not found");
  }

  if (!allowed(user)) fail(403, "Admin permission required");

  if (adminExplanations) {
    if (method === "GET" && path === "/api/admin/explanations") {
      const q = String(url.searchParams.get("q") || "").trim().toLowerCase();
      const reportedOnly = url.searchParams.get("reported") === "1";
      const reports = db.prepare(
        "SELECT reference_key, reason, created_at FROM verse_explanation_reports ORDER BY created_at DESC"
      ).all();
      const byReference = new Map();
      for (const report of reports) {
        if (!byReference.has(report.reference_key)) byReference.set(report.reference_key, []);
        byReference.get(report.reference_key).push({ reason: report.reason, created_at: report.created_at });
      }
      const items = db.prepare("SELECT * FROM verse_explanations ORDER BY updated_at DESC, reference").all()
        .map((row) => ({ ...serializeExplanation(row), reports: byReference.get(row.reference_key) || [] }))
        .filter((item) => (!reportedOnly || item.reports.length) &&
          (!q || item.reference.toLowerCase().includes(q) || item.explanation.toLowerCase().includes(q)));
      items.sort((a, b) => b.reports.length - a.reports.length);
      const config = providerConfig();
      return done(200, {
        enabled: Boolean(config),
        provider: config?.provider || null,
        model: config?.model || null,
        daily_limit: dailyLimit(),
        explanations: items,
      });
    }

    if (method === "PUT" && path === "/api/admin/explanations/settings") {
      const body = await bodyOf();
      const limit = body.daily_limit;
      if (!Number.isInteger(limit) || limit < 0 || limit > 10000) fail(400, "Daily limit must be a whole number from 0 to 10000");
      db.prepare("UPDATE verse_explanation_settings SET daily_limit = ? WHERE id = 1").run(limit);
      audit(user, "explanation_settings", limit);
      return done(200, { daily_limit: limit });
    }

    if (method === "PUT" && path === "/api/admin/explanations") {
      const body = await bodyOf();
      const passage = resolveBibleReference(body.reference);
      if (typeof body.explanation !== "string" || !body.explanation.trim()) fail(400, "Write an explanation");
      const text = body.explanation.trim();
      if (text.length > 5000) fail(400, "Explanation must be at most 5000 characters");
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO verse_explanations (reference_key, reference, explanation, source, provider, model, created_at, updated_at)
         VALUES (?, ?, ?, 'admin', '', '', ?, ?)
         ON CONFLICT(reference_key) DO UPDATE SET explanation = excluded.explanation, source = 'admin',
           provider = '', model = '', updated_at = excluded.updated_at`
      ).run(passage.key, passage.reference, text, now, now);
      markExplanationChanged(passage.key);
      audit(user, "edit_explanation", passage.reference);
      return done(200, serializeExplanation(savedExplanation(passage.reference)));
    }

    if (method === "POST" && path === "/api/admin/explanations/replace") {
      const body = await bodyOf();
      const passage = resolveBibleReference(body.reference);
      if (!savedExplanation(passage.reference)) fail(404, "Explanation not found");
      const result = await explainReference(passage.reference, { regenerate: true });
      audit(user, "replace_explanation", passage.reference);
      return done(200, result);
    }

    if (method === "DELETE" && path === "/api/admin/explanations") {
      const body = await bodyOf();
      const passage = resolveBibleReference(body.reference);
      const result = db.prepare("DELETE FROM verse_explanations WHERE reference_key = ?").run(passage.key);
      if (!result.changes) fail(404, "Explanation not found");
      markExplanationChanged(passage.key);
      audit(user, "delete_explanation", passage.reference);
      return done(200, { ok: true });
    }
    fail(404, "Not found");
  }

  const filters = () => ({
    q: url.searchParams.get("q") || "",
    usage: url.searchParams.get("usage") || "",
  });

  if (method === "GET" && path === "/api/admin/daily-readings") {
    return done(200, listDailyReadings(filters()));
  }
  if (method === "GET" && path === "/api/admin/daily-readings/export") {
    const list = listDailyReadings(filters());
    return done(200, await exportDailyReadings(list.readings, url.searchParams.get("format") || "csv"));
  }
  if (method === "POST" && path === "/api/admin/daily-readings") {
    const body = await bodyOf();
    const result = addDailyReading(body);
    audit(user, "add_daily_reading", result.id);
    return done(201, result);
  }
  if (method === "POST" && path === "/api/admin/daily-readings/preview") {
    return done(200, await previewDailyImport(user, await bodyOf(7_100_000)));
  }
  if (method === "POST" && path === "/api/admin/daily-readings/import") {
    const result = await importDailyReadings(user, await bodyOf(7_100_000));
    audit(user, "import_daily_readings", `${result.created} created, ${result.updated} updated`);
    return done(200, result);
  }
  const match = path.match(/^\/api\/admin\/daily-readings\/(\d+)$/);
  if (method === "PATCH" && match) {
    const result = editDailyReading(Number(match[1]), await bodyOf());
    audit(user, "edit_daily_reading", result.id);
    return done(200, result);
  }
  fail(404, "Not found");
}
