import crypto from "node:crypto";
import { getDb, setAccountStateModule } from "./db.js";

export const RESTORE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const OLD_TAGLINE = "The No. 1 social, gamified app by CCC Meiran Central Parish.";

export function emailHash(email) {
  const value = String(email || "").trim().toLowerCase();
  if (!value) return "";
  return crypto.createHash("sha256").update(value).digest("hex");
}

function deletedTime(user) {
  if (!user?.deleted_at) return null;
  const time = new Date(user.deleted_at).getTime();
  return Number.isFinite(time) ? time : null;
}

export function withinRestoreWindow(user, now = Date.now()) {
  const time = deletedTime(user);
  return time != null && now - time < RESTORE_WINDOW_MS;
}

export function accountStateError(kind) {
  const restore = kind === "restore";
  const error = new Error(restore ? "Restore your account?" : "Finish signing up to continue.");
  error.status = 409;
  error.body = restore
    ? { error: error.message, restore_available: true }
    : { error: error.message, needs_signup: true };
  return error;
}

export function lookupAccount(uid) {
  if (!uid) return null;
  return getDb().prepare("SELECT * FROM users WHERE id = ?").get(uid) || null;
}

/** Signed in, but this Google account still needs the sign-up screens. */
export function needsSignup(user, now = Date.now()) {
  if (!user) return true;
  if (user.deleted_at && !withinRestoreWindow(user, now)) return true;
  return false;
}

export function needsRestore(user, now = Date.now()) {
  return Boolean(user?.deleted_at) && withinRestoreWindow(user, now);
}

export function purgePersonalDetails(userId) {
  const db = getDb();
  db.prepare(
    `UPDATE users SET email = '', display_name = 'Deleted member', photo_url = '', avatar_url = '', avatar_thumb_url = '', phone = '',
     birth_month = NULL, birth_day = NULL, birthday_share_consent = 0, premium_wall_opt_in = 0
     WHERE id = ?`
  ).run(userId);
  db.prepare("UPDATE posts SET author_name = 'Deleted member', author_photo = '' WHERE author_id = ?").run(userId);
  db.prepare("UPDATE replies SET author_name = 'Deleted member', author_photo = '' WHERE author_id = ?").run(userId);
}

function auditSystem(action, target) {
  getDb().prepare("INSERT INTO audit_log (id, actor_id, action, target, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(crypto.randomUUID(), "system", action, String(target || "").slice(0, 500), new Date().toISOString());
}

/** After 30 days, remove personal details and keep the member hidden. */
export function purgeExpiredDeletedAccounts(now = Date.now()) {
  const rows = getDb().prepare(
    "SELECT id, deleted_at, purged_at, display_name, email FROM users WHERE deleted_at IS NOT NULL AND deleted_at != ''"
  ).all();
  const purged = [];
  for (const row of rows) {
    if (withinRestoreWindow(row, now)) continue;
    if (row.purged_at) continue;
    purgePersonalDetails(row.id);
    const at = new Date(now).toISOString();
    getDb().prepare("UPDATE users SET purged_at = ? WHERE id = ?").run(at, row.id);
    auditSystem("purge_deleted_account", row.id);
    purged.push(row.id);
  }
  return purged;
}

export function startDeletedAccountScheduler() {
  purgeExpiredDeletedAccounts();
  const timer = setInterval(() => {
    try {
      purgeExpiredDeletedAccounts();
    } catch (error) {
      console.warn("Warning: the deleted-account cleanup did not finish.", error.message);
    }
  }, 60 * 60 * 1000);
  timer.unref?.();
  return timer;
}

export function welcomeGiftAlreadyClaimed(user) {
  if (!user) return false;
  const hash = emailHash(user.email);
  const row = getDb().prepare(
    "SELECT id FROM welcome_gift_claims WHERE firebase_uid = ? OR (email_hash != '' AND email_hash = ?) LIMIT 1"
  ).get(user.id, hash);
  return Boolean(row);
}

export function recordWelcomeGiftClaim(user) {
  if (!user?.id) return;
  const hash = emailHash(user.email);
  getDb().prepare(
    `INSERT OR IGNORE INTO welcome_gift_claims (id, firebase_uid, email_hash, claimed_at)
     VALUES (?, ?, ?, ?)`
  ).run(crypto.randomUUID(), user.id, hash, new Date().toISOString());
}

export function backfillWelcomeGiftClaims() {
  const rows = getDb().prepare(
    "SELECT id, email FROM users WHERE welcome_gift_closed = 1"
  ).all();
  for (const row of rows) recordWelcomeGiftClaim(row);
}

export function clearSavedOldTagline() {
  try {
    getDb().prepare("UPDATE discovery_settings SET app_tagline = '' WHERE app_tagline = ?").run(OLD_TAGLINE);
  } catch {
    // The brand columns appear in a later migration. Startup continues either way.
  }
}

export function authorHiddenFromMembers(author, createdAt) {
  if (!author) return false;
  if (author.deleted_at) return true;
  if (author.purged_at && String(createdAt || "") <= String(author.purged_at)) return true;
  return false;
}

export function reopenExpiredAccount(identity) {
  const user = lookupAccount(identity.uid);
  if (!user || !user.deleted_at || withinRestoreWindow(user)) return user;
  if (!user.purged_at) {
    purgePersonalDetails(user.id);
    getDb().prepare("UPDATE users SET purged_at = ? WHERE id = ?").run(new Date().toISOString(), user.id);
    auditSystem("purge_deleted_account", user.id);
  }
  getDb().prepare(
    `UPDATE users SET deleted_at = NULL, email = ?, display_name = ?, photo_url = ?,
     onboarding_completed_at = NULL, terms_accepted_at = NULL, welcome_tour_seen_at = NULL
     WHERE id = ?`
  ).run(identity.email || "", identity.name || "", identity.picture || "", user.id);
  return lookupAccount(identity.uid);
}

setAccountStateModule({ backfillWelcomeGiftClaims, clearSavedOldTagline });
