import { getDb } from "./db.js";

export const PERMISSIONS = [
  "events",
  "announcements",
  "videos",
  "hymns",
  "needs",
  "contests",
  "reports",
  "home_content",
  "about",
  "sponsors",
  "birthdays",
  "suspend",
  "prayer",
  "payments",
];

const PENDING = "_pending";

function masterEmail() {
  return String(process.env.MASTER_ADMIN_EMAIL || "").trim().toLowerCase();
}

export function isMasterUser(user) {
  return Boolean(user?.email && masterEmail() && String(user.email).trim().toLowerCase() === masterEmail());
}

function emailOf(user) {
  return String(user?.email || "").trim().toLowerCase();
}

export function activatePermissions(user) {
  if (!user?.id) return;
  const email = emailOf(user);
  if (!email) return;
  getDb()
    .prepare("UPDATE admin_permissions SET user_id = ? WHERE lower(email) = ? AND (user_id IS NULL OR user_id = '')")
    .run(user.id, email);
  const invited = getDb()
    .prepare("SELECT 1 FROM admin_permissions WHERE user_id = ? OR lower(email) = ? LIMIT 1")
    .get(user.id, email);
  if (invited && user.role !== "admin" && !isMasterUser(user)) {
    getDb().prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(user.id);
    user.role = "admin";
  }
}

export function permissionsFor(user) {
  if (!user) return [];
  if (isMasterUser(user)) return [...PERMISSIONS];
  activatePermissions(user);
  const email = emailOf(user);
  return getDb()
    .prepare("SELECT DISTINCT permission FROM admin_permissions WHERE user_id = ? OR lower(email) = ?")
    .all(user.id, email)
    .map((row) => row.permission)
    .filter((permission) => PERMISSIONS.includes(permission));
}

export function hasPermission(user, permission) {
  if (!user) return false;
  if (isMasterUser(user)) return true;
  return permissionsFor(user).includes(permission);
}

export function requirePermission(user, permission) {
  if (!hasPermission(user, permission)) {
    const error = new Error("Admin permission required");
    error.status = 403;
    throw error;
  }
}

export function isStaff(user) {
  if (!user) return false;
  if (isMasterUser(user)) return true;
  if (user.role === "admin") return true;
  return permissionsFor(user).length > 0 || Boolean(
    getDb()
      .prepare("SELECT 1 FROM admin_permissions WHERE user_id = ? OR lower(email) = ? LIMIT 1")
      .get(user.id, emailOf(user))
  );
}

export function listAdmins() {
  const rows = getDb()
    .prepare("SELECT email, user_id, permission, granted_by, granted_at FROM admin_permissions ORDER BY email, permission")
    .all();
  const byEmail = new Map();
  for (const row of rows) {
    const email = String(row.email || "").toLowerCase();
    if (!byEmail.has(email)) {
      byEmail.set(email, { email, user_id: row.user_id || null, permissions: [], granted_at: row.granted_at });
    }
    const entry = byEmail.get(email);
    if (row.user_id) entry.user_id = row.user_id;
    if (PERMISSIONS.includes(row.permission) && !entry.permissions.includes(row.permission)) {
      entry.permissions.push(row.permission);
    }
  }
  return [...byEmail.values()];
}

export function saveAdmin(email, permissions, grantedBy) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes("@")) {
    const error = new Error("Enter a valid email");
    error.status = 400;
    throw error;
  }
  if (masterEmail() && cleanEmail === masterEmail()) {
    const error = new Error("The lead administrator already has every permission");
    error.status = 400;
    throw error;
  }
  const selected = [...new Set((permissions || []).filter((item) => PERMISSIONS.includes(item)))];
  const existing = getDb().prepare("SELECT id FROM users WHERE lower(email) = ?").get(cleanEmail);
  const now = new Date().toISOString();
  getDb().prepare("DELETE FROM admin_permissions WHERE lower(email) = ?").run(cleanEmail);
  getDb()
    .prepare("INSERT INTO admin_permissions (email, user_id, permission, granted_by, granted_at) VALUES (?, ?, ?, ?, ?)")
    .run(cleanEmail, existing?.id || null, PENDING, grantedBy, now);
  for (const permission of selected) {
    getDb()
      .prepare("INSERT INTO admin_permissions (email, user_id, permission, granted_by, granted_at) VALUES (?, ?, ?, ?, ?)")
      .run(cleanEmail, existing?.id || null, permission, grantedBy, now);
  }
  if (existing) getDb().prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(existing.id);
  return { email: cleanEmail, user_id: existing?.id || null, permissions: selected, pending: !existing };
}

export function removeAdmin(email) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  const existing = getDb().prepare("SELECT id FROM users WHERE lower(email) = ?").get(cleanEmail);
  getDb().prepare("DELETE FROM admin_permissions WHERE lower(email) = ?").run(cleanEmail);
  if (existing) getDb().prepare("UPDATE users SET role = 'member' WHERE id = ?").run(existing.id);
  return { email: cleanEmail, user_id: existing?.id || null };
}

export function notificationText(row) {
  const name = String(row.latest_actor_names || "Someone").split(",")[0].trim() || "Someone";
  const noun = row.target_type === "reply" ? "reply" : "post";
  const count = Number(row.count || 1);
  const type = row.type === "liked" || row.type === "amen" ? "amen" : row.type === "loved" || row.type === "love" ? "love" : row.type === "replied" ? "reply" : row.type;
  if (type === "reply") return `${name} replied to your ${noun === "reply" ? "reply" : "post"}`;
  const verb = type === "love" ? "loved" : "said Amen to";
  if (count <= 1) return `${name} ${verb} your ${noun}`;
  if (count === 2) return `${name} and 1 other ${verb} your ${noun}`;
  return `${name} and ${count - 1} others ${verb} your ${noun}`;
}
