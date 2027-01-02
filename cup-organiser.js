import crypto from "node:crypto";
import { getDb } from "./db.js";
import { isMasterUser } from "./permissions.js";

const nowIso = () => new Date().toISOString();

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function audit(actorId, action, target) {
  getDb()
    .prepare("INSERT INTO audit_log (id, actor_id, action, target, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(crypto.randomUUID(), actorId, action, String(target || "").slice(0, 500), nowIso());
}

export function isCupOrganiser(user) {
  if (!user?.id || user.deleted_at || user.suspended_at) return false;
  return Boolean(getDb().prepare("SELECT 1 FROM cup_organisers WHERE user_id = ?").get(user.id));
}

export function listCupOrganisers() {
  return getDb()
    .prepare(
      `SELECT users.id, users.display_name, users.email, cup_organisers.granted_at
       FROM cup_organisers
       JOIN users ON users.id = cup_organisers.user_id
       WHERE users.deleted_at IS NULL
       ORDER BY users.display_name`
    )
    .all()
    .map((row) => ({
      id: row.id,
      display_name: row.display_name || "Member",
      email: row.email || "",
      granted_at: row.granted_at,
    }));
}

export function setCupOrganiser(actor, userId, enabled) {
  if (!isMasterUser(actor)) fail(403, "Only the master admin can change Cup organiser");
  const member = getDb().prepare("SELECT id, display_name, deleted_at FROM users WHERE id = ?").get(userId);
  if (!member || member.deleted_at) fail(404, "That member is not available");
  if (enabled) {
    getDb()
      .prepare("INSERT OR IGNORE INTO cup_organisers (user_id, granted_by, granted_at) VALUES (?, ?, ?)")
      .run(member.id, actor.id, nowIso());
    audit(actor.id, "grant_cup_organiser", member.id);
  } else {
    getDb().prepare("DELETE FROM cup_organisers WHERE user_id = ?").run(member.id);
    audit(actor.id, "remove_cup_organiser", member.id);
  }
  return { id: member.id, cup_organiser: Boolean(enabled) };
}

export async function handleCupOrganiser(req, res, { requireUser, readBody, json }) {
  const url = new URL(req.url, "http://localhost");
  const path = url.pathname;
  const method = req.method || "GET";
  const owned =
    path === "/api/admin/cup-organisers" ||
    path === "/api/organiser/cups" ||
    path.startsWith("/api/organiser/");
  if (!owned) return false;

  const user = await requireUser(req);

  if (path === "/api/admin/cup-organisers") {
    if (!isMasterUser(user)) fail(403, "Only the master admin can change Cup organiser");
    if (method === "GET") {
      json(res, 200, { organisers: listCupOrganisers() });
      return true;
    }
    if (method === "POST") {
      const body = await readBody(req);
      json(res, 200, setCupOrganiser(user, String(body.user_id || ""), body.enabled !== false));
      return true;
    }
    fail(405, "Method not allowed");
  }

  if (!isCupOrganiser(user) && !isMasterUser(user)) fail(403, "Cup organiser permission required");

  if (method === "GET" && path === "/api/organiser/cups") {
    const cups = getDb()
      .prepare("SELECT id, title, status, starts_at, ends_at, game_type FROM contests WHERE organiser_id = ? ORDER BY created_at DESC")
      .all(user.id);
    json(res, 200, { cups, can_create: isCupOrganiser(user) });
    return true;
  }

  if (method === "POST" && path === "/api/organiser/cups") {
    if (!isCupOrganiser(user)) fail(403, "Cup organiser permission required");
    fail(400, "Finish the cup details before saving");
  }

  fail(404, "This is not available right now. Please try again.");
}
