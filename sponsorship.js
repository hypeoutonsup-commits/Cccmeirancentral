import crypto from "node:crypto";
import { getDb, withTransaction } from "./db.js";
import { canEditChurchInformation } from "./discovery.js";
import { requirePermission } from "./permissions.js";

export const SPONSOR_CONFIRMATION = "This sponsor is not in a banned category (alcohol, betting and gambling, adult content, or anything against church teaching)";

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function json(res, status, data) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(data));
}

function audit(db, user, action, target) {
  db.prepare("INSERT INTO audit_log (id, actor_id, action, target, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(crypto.randomUUID(), user.id, action, String(target), new Date().toISOString());
}

export function safeWebUrl(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  try {
    const url = new URL(value.trim());
    return ["http:", "https:"].includes(url.protocol) ? value.trim() : "";
  } catch {
    return "";
  }
}

function safeLogo(value) {
  if (typeof value !== "string") return "";
  if (value.startsWith("/") && !value.startsWith("//") && !value.includes("\\")) return value;
  return safeWebUrl(value);
}

function boundary(value, end = false) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Date(`${value}${end ? "T23:59:59.999" : "T00:00:00.000"}+01:00`).getTime();
  }
  return new Date(value).getTime();
}

export function validateSponsor(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) fail(400, "Invalid sponsor");
  if (body.category_confirmed !== true) {
    fail(400, `Confirm before saving: ${SPONSOR_CONFIRMATION}`);
  }
  if (body.kind === "video" && Number(body.duration) > 60) fail(400, "Sponsor videos can be at most 60 seconds");

  const fields = [
    ["title", "Sponsor name", 120],
    ["image_url", "Logo", 2000],
    ["link_url", "Link", 2000],
    ["media_url", "Video URL", 2000],
    ["youtube_id", "YouTube ID", 100],
    ["start_at", "Start date", 40],
    ["end_at", "End date", 40],
  ];
  const clean = {};
  for (const [key, label, max] of fields) {
    const value = body[key] ?? "";
    if (typeof value !== "string") fail(400, `${label} must be text`);
    clean[key] = value.trim();
    if (clean[key].length > max) fail(400, `${label} can be at most ${max} characters`);
  }
  if (!clean.title) fail(400, "Enter the sponsor name");
  if (clean.link_url && !safeWebUrl(clean.link_url)) fail(400, "Enter a valid http or https sponsor link");
  if (clean.image_url && !safeLogo(clean.image_url)) fail(400, "Enter a valid logo link");
  if (clean.media_url && !safeLogo(clean.media_url)) fail(400, "Enter a valid video link");
  for (const [key, label] of [["start_at", "Start date"], ["end_at", "End date"]]) {
    const value = clean[key];
    if (!value) continue;
    if (Number.isNaN(boundary(value))) fail(400, `${label} is invalid`);
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const date = new Date(`${value}T00:00:00Z`);
      if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) fail(400, `${label} is invalid`);
    }
  }
  if (clean.start_at && clean.end_at && boundary(clean.end_at, true) < boundary(clean.start_at)) {
    fail(400, "End date must be on or after the start date");
  }
  // Store full timestamps so existing sponsor placements include the entire end date.
  for (const [key, end] of [["start_at", false], ["end_at", true]]) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(clean[key])) {
      clean[key] = new Date(boundary(clean[key], end)).toISOString();
    }
  }
  if (body.active !== undefined && ![true, false, 0, 1].includes(body.active)) fail(400, "Choose whether the sponsor is active");
  clean.active = body.active === false || body.active === 0 ? 0 : 1;
  clean.kind = body.kind === "video" ? "video" : "banner";
  return clean;
}

export function stripSponsors(now = Date.now()) {
  return getDb()
    .prepare("SELECT * FROM sponsors WHERE active = 1 ORDER BY created_at ASC, rowid ASC")
    .all()
    .filter((row) => {
      if (row.start_at && boundary(row.start_at) > now) return false;
      if (row.end_at && boundary(row.end_at, true) < now) return false;
      return true;
    })
    .map((row) => ({
      id: row.id,
      name: row.title,
      logo: safeLogo(row.image_url || ""),
      link: safeWebUrl(row.link_url || ""),
    }));
}

function pageInfo() {
  return getDb().prepare("SELECT body, whatsapp, email FROM sponsorship_page WHERE id = 1").get();
}

function field(value, label, max, required = false) {
  if (typeof value !== "string") fail(400, `${label} must be text`);
  const clean = value.trim();
  if (required && !clean) fail(400, `${label} is required`);
  if (clean.length > max) fail(400, `${label} can be at most ${max} characters`);
  return clean;
}

export async function handleSponsorship(req, res, { requireUser, optionalUser, readBody, isPremium }) {
  const path = new URL(req.url, "http://127.0.0.1").pathname;
  const method = req.method;

  if (method === "GET" && path === "/api/sponsors/strip") {
    const user = await optionalUser(req);
    json(res, 200, { sponsors: user && isPremium(user) ? [] : stripSponsors() });
    return true;
  }

  if (method === "GET" && path === "/api/sponsorship") {
    json(res, 200, pageInfo());
    return true;
  }

  if (path === "/api/admin/sponsorship" && (method === "GET" || method === "POST")) {
    const user = await requireUser(req);
    if (!canEditChurchInformation(user)) fail(403, "Admin permission required");
    if (method === "GET") {
      json(res, 200, pageInfo());
      return true;
    }
    const input = await readBody(req);
    if (!input || typeof input !== "object" || Array.isArray(input)) fail(400, "Invalid request");
    const body = field(input.body, "Text", 3000, true);
    const whatsapp = field(input.whatsapp ?? "", "WhatsApp number", 30);
    const email = field(input.email ?? "", "Email address", 254);
    if (whatsapp) {
      const digits = whatsapp.replace(/\D/g, "");
      if (!/^\+?[0-9 ()-]+$/.test(whatsapp) || digits.length < 7 || digits.length > 15) {
        fail(400, "Enter a valid WhatsApp number with its country code");
      }
    }
    if (email && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) fail(400, "Enter a valid email address");
    withTransaction((db) => {
      db.prepare("UPDATE sponsorship_page SET body = ?, whatsapp = ?, email = ? WHERE id = 1").run(body, whatsapp, email);
      audit(db, user, "edit_sponsorship_page", "sponsorship_page");
    });
    json(res, 200, pageInfo());
    return true;
  }

  const pause = path.match(/^\/api\/admin\/sponsors\/([^/]+)\/pause$/);
  if (method === "POST" && pause) {
    const user = await requireUser(req);
    requirePermission(user, "sponsors");
    const id = decodeURIComponent(pause[1]);
    withTransaction((db) => {
      const result = db.prepare("UPDATE sponsors SET active = 0 WHERE id = ?").run(id);
      if (!result.changes) fail(404, "Sponsor not found");
      audit(db, user, "pause_sponsor", id);
    });
    json(res, 200, { ok: true });
    return true;
  }
  return false;
}
