import crypto from "node:crypto";
import { getDb } from "./db.js";
import { calendarDate } from "./calendar.js";

const DAY = 864e5;

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

export function displayPhoto(user) {
  return user?.avatar_thumb_url || user?.avatar_url || user?.photo_url || "";
}

export function largePhoto(user) {
  return user?.avatar_url || user?.photo_url || "";
}

export function welcomeSettings() {
  return getDb().prepare("SELECT enabled, days, ends_on FROM welcome_gift_settings WHERE id = 1").get()
    || { enabled: 1, days: 7, ends_on: null };
}

export function inviteSettings() {
  return getDb().prepare("SELECT enabled, friend_days, referrer_days, monthly_cap FROM invite_settings WHERE id = 1").get()
    || { enabled: 1, friend_days: 3, referrer_days: 3, monthly_cap: 30 };
}

function later(iso, days) {
  const base = iso && new Date(iso).getTime() > Date.now() ? new Date(iso).getTime() : Date.now();
  return new Date(base + days * DAY).toISOString();
}

/** Adds gift days after any Premium time already on the account. */
export function addGiftDays(userId, days) {
  if (!days) return getDb().prepare("SELECT premium_until, gift_until FROM users WHERE id = ?").get(userId);
  const user = getDb().prepare("SELECT premium_until, gift_until, premium_since FROM users WHERE id = ?").get(userId);
  if (!user) return null;
  const premiumUntil = later(user.premium_until, days);
  const giftBase = user.gift_until && new Date(user.gift_until).getTime() > Date.now() ? user.gift_until : new Date().toISOString();
  const giftUntil = later(giftBase, days);
  const now = new Date().toISOString();
  getDb().prepare("UPDATE users SET premium_until = ?, gift_until = ?, premium_since = COALESCE(premium_since, ?) WHERE id = ?")
    .run(premiumUntil, giftUntil, now, userId);
  return { premium_until: premiumUntil, gift_until: giftUntil };
}

function shortenGift(userId, days) {
  if (!days) return;
  const user = getDb().prepare("SELECT premium_until, gift_until FROM users WHERE id = ?").get(userId);
  if (!user?.gift_until) return;
  const giftEnd = new Date(user.gift_until).getTime();
  if (giftEnd <= Date.now()) return;
  const nextGift = new Date(Math.max(Date.now(), giftEnd - days * DAY)).toISOString();
  const premiumEnd = user.premium_until ? new Date(user.premium_until).getTime() : giftEnd;
  const paidExtra = Math.max(0, premiumEnd - giftEnd);
  const nextPremium = new Date(new Date(nextGift).getTime() + paidExtra).toISOString();
  getDb().prepare("UPDATE users SET gift_until = ?, premium_until = ? WHERE id = ?").run(nextGift, nextPremium, userId);
}

export function grantWelcomeGift(userId) {
  const user = getDb().prepare("SELECT id, email, welcome_gift_closed, onboarding_completed_at FROM users WHERE id = ?").get(userId);
  if (!user || user.welcome_gift_closed) return { granted: false };
  const claimed = getDb().prepare(
    "SELECT id FROM welcome_gift_claims WHERE firebase_uid = ? OR (email_hash != '' AND email_hash = ?) LIMIT 1"
  ).get(user.id, emailHash(user.email));
  if (claimed) {
    getDb().prepare("UPDATE users SET welcome_gift_closed = 1 WHERE id = ?").run(userId);
    return { granted: false };
  }
  const settings = welcomeSettings();
  const today = calendarDate(new Date());
  const open = Boolean(settings.enabled) && (!settings.ends_on || today <= settings.ends_on);
  getDb().prepare("UPDATE users SET welcome_gift_closed = 1 WHERE id = ? AND welcome_gift_closed = 0").run(userId);
  getDb().prepare(
    "INSERT OR IGNORE INTO welcome_gift_claims (id, firebase_uid, email_hash, claimed_at) VALUES (?, ?, ?, ?)"
  ).run(crypto.randomUUID(), user.id, emailHash(user.email), new Date().toISOString());
  if (!open) return { granted: false };
  addGiftDays(userId, settings.days);
  return { granted: true, days: settings.days };
}

function emailHash(email) {
  const value = String(email || "").trim().toLowerCase();
  if (!value) return "";
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function recordSignIn(userId) {
  if (!userId) return;
  getDb().prepare("INSERT OR IGNORE INTO sign_in_days (user_id, day) VALUES (?, ?)").run(userId, calendarDate(new Date()));
  rewardReadyInvites(userId);
}

function signInCount(userId) {
  return getDb().prepare("SELECT COUNT(*) AS n FROM sign_in_days WHERE user_id = ?").get(userId).n;
}

function monthKey(at = new Date()) {
  return calendarDate(at).slice(0, 7);
}

function earnedThisMonth(referrerId) {
  return getDb().prepare(
    "SELECT COALESCE(SUM(referrer_days), 0) AS n FROM invites WHERE referrer_id = ? AND referrer_month = ? AND voided_at IS NULL"
  ).get(referrerId, monthKey()).n;
}

export function rewardReadyInvites(friendId) {
  const settings = inviteSettings();
  if (!settings.enabled) return;
  const friend = getDb().prepare("SELECT onboarding_completed_at FROM users WHERE id = ?").get(friendId);
  if (!friend?.onboarding_completed_at || signInCount(friendId) < 2) return;
  const invite = getDb().prepare("SELECT * FROM invites WHERE friend_id = ? AND voided_at IS NULL").get(friendId);
  if (!invite || invite.referrer_days > 0) return;
  const room = Math.max(0, settings.monthly_cap - earnedThisMonth(invite.referrer_id));
  const days = Math.min(settings.referrer_days, room);
  if (!days) return;
  addGiftDays(invite.referrer_id, days);
  getDb().prepare("UPDATE invites SET referrer_days = ?, referrer_month = ? WHERE id = ? AND referrer_days = 0")
    .run(days, monthKey(), invite.id);
}

const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

export function newInviteCode() {
  let code = "CCC-";
  for (let i = 0; i < 5; i += 1) code += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return code;
}

export function ensureInviteCode(userId) {
  const settings = inviteSettings();
  if (!settings.enabled) fail(403, "Invites are turned off");
  const existing = getDb().prepare("SELECT invite_code FROM users WHERE id = ?").get(userId);
  if (existing?.invite_code) return existing.invite_code;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = newInviteCode();
    try {
      getDb().prepare("UPDATE users SET invite_code = ? WHERE id = ? AND invite_code IS NULL").run(code, userId);
      const saved = getDb().prepare("SELECT invite_code FROM users WHERE id = ?").get(userId);
      if (saved?.invite_code) return saved.invite_code;
    } catch {
      // Another member received this code first. Try a new one.
    }
  }
  fail(500, "Could not create an invite code");
}

function noteAttempt(userId, address) {
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const mine = getDb().prepare("SELECT COUNT(*) AS n FROM invite_attempts WHERE user_id = ? AND created_at > ?").get(userId, since).n;
  const network = getDb().prepare("SELECT COUNT(*) AS n FROM invite_attempts WHERE address = ? AND created_at > ?").get(address, since).n;
  if (mine >= 8 || network >= 20) fail(429, "Please wait before trying another invite code");
  getDb().prepare("INSERT INTO invite_attempts (id, user_id, address, created_at) VALUES (?, ?, ?, ?)")
    .run(crypto.randomUUID(), userId, address, new Date().toISOString());
}

export function applyInvite(user, rawCode, address) {
  const settings = inviteSettings();
  if (!settings.enabled) fail(403, "Invites are turned off");
  noteAttempt(user.id, address || "unknown");
  const code = String(rawCode || "").trim().toUpperCase();
  const generic = "That invite code could not be used";
  if (!/^CCC-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{5}$/.test(code)) fail(400, generic);
  const current = getDb().prepare("SELECT referred_by, created_at, onboarding_completed_at, invite_code FROM users WHERE id = ?").get(user.id);
  if (current.referred_by) fail(409, "An invite is already saved for this account");
  if (current.invite_code && current.invite_code === code) fail(400, "You cannot use your own invite code");
  const age = Date.now() - new Date(current.created_at).getTime();
  if (current.onboarding_completed_at && age > 7 * DAY) fail(400, "An invite code can be added within 7 days of joining");
  const referrer = getDb().prepare("SELECT id FROM users WHERE invite_code = ? AND deleted_at IS NULL").get(code);
  if (!referrer) fail(400, generic);
  if (referrer.id === user.id) fail(400, "You cannot use your own invite code");
  const id = crypto.randomUUID();
  getDb().prepare("UPDATE users SET referred_by = ? WHERE id = ? AND referred_by IS NULL").run(referrer.id, user.id);
  const linked = getDb().prepare("SELECT referred_by FROM users WHERE id = ?").get(user.id);
  if (linked.referred_by !== referrer.id) fail(409, "An invite is already saved for this account");
  let friendDays = 0;
  if (current.onboarding_completed_at && settings.friend_days) {
    addGiftDays(user.id, settings.friend_days);
    friendDays = settings.friend_days;
  }
  getDb().prepare(
    "INSERT INTO invites (id, referrer_id, friend_id, code, friend_days, created_at) VALUES (?, ?, ?, ?, ?, ?)"
  ).run(id, referrer.id, user.id, code, friendDays, new Date().toISOString());
  rewardReadyInvites(user.id);
  return { ok: true };
}

export function finishInviteGift(userId) {
  const settings = inviteSettings();
  const invite = getDb().prepare("SELECT * FROM invites WHERE friend_id = ? AND voided_at IS NULL").get(userId);
  if (!invite || invite.friend_days > 0 || !settings.enabled || !settings.friend_days) return;
  addGiftDays(userId, settings.friend_days);
  getDb().prepare("UPDATE invites SET friend_days = ? WHERE id = ?").run(settings.friend_days, invite.id);
}

export function inviteSummary(userId, appUrl) {
  const code = getDb().prepare("SELECT invite_code FROM users WHERE id = ?").get(userId)?.invite_code || "";
  const rows = getDb().prepare(
    `SELECT invites.friend_id, invites.friend_days, invites.referrer_days, invites.voided_at, users.display_name, users.onboarding_completed_at
     FROM invites JOIN users ON users.id = invites.friend_id
     WHERE invites.referrer_id = ? ORDER BY invites.created_at DESC`
  ).all(userId);
  const friends = rows.map((row) => ({
    first_name: String(row.display_name || "Member").split(/\s+/)[0],
    status: row.onboarding_completed_at && signInCount(row.friend_id) >= 2 ? "Active" : "Joined",
  }));
  const earned = rows.filter((row) => !row.voided_at).reduce((sum, row) => sum + row.referrer_days, 0);
  const link = code && appUrl ? `${appUrl}/?invite=${encodeURIComponent(code)}` : "";
  return {
    code,
    link,
    invited: rows.length,
    days_earned: earned,
    friends,
    share_text: link ? `Join CCC Meiran Central Parish on our app. ${link}` : "",
  };
}

export function adminInvites() {
  return getDb().prepare(
    `SELECT users.id, users.display_name, COUNT(invites.id) AS invited,
            COALESCE(SUM(CASE WHEN invites.voided_at IS NULL THEN invites.referrer_days ELSE 0 END), 0) AS days_earned
     FROM users JOIN invites ON invites.referrer_id = users.id
     GROUP BY users.id
     ORDER BY invited DESC, users.display_name`
  ).all().map((row) => ({
    id: row.id,
    first_name: String(row.display_name || "Member").split(/\s+/)[0],
    invited: row.invited,
    days_earned: row.days_earned,
  }));
}

export function adminInviteRows() {
  return getDb().prepare(
    `SELECT invites.id, invites.voided_at, invites.referrer_days, invites.friend_days,
            referrer.display_name AS referrer_name, friend.display_name AS friend_name
     FROM invites
     JOIN users referrer ON referrer.id = invites.referrer_id
     JOIN users friend ON friend.id = invites.friend_id
     ORDER BY invites.created_at DESC LIMIT 100`
  ).all().map((row) => ({
    id: row.id,
    referrer: String(row.referrer_name || "Member").split(/\s+/)[0],
    friend: String(row.friend_name || "Member").split(/\s+/)[0],
    voided: Boolean(row.voided_at),
    reward_given: row.referrer_days > 0 || row.friend_days > 0,
  }));
}

export function voidInvite(id) {
  const invite = getDb().prepare("SELECT * FROM invites WHERE id = ?").get(id);
  if (!invite) fail(404, "Invite not found");
  if (invite.voided_at) return { ok: true };
  if (invite.friend_days) shortenGift(invite.friend_id, invite.friend_days);
  if (invite.referrer_days) shortenGift(invite.referrer_id, invite.referrer_days);
  getDb().prepare("UPDATE invites SET voided_at = ? WHERE id = ?").run(new Date().toISOString(), id);
  return { ok: true };
}

export function saveWelcomeSettings(body) {
  const current = welcomeSettings();
  const enabled = body.enabled === undefined ? current.enabled : body.enabled ? 1 : 0;
  const days = body.days === undefined ? current.days : Number(body.days);
  const ends = body.ends_on === undefined ? current.ends_on : String(body.ends_on || "").trim() || null;
  if (!Number.isInteger(days) || days < 1 || days > 90) fail(400, "Welcome gift days must be from 1 to 90");
  if (ends && !/^\d{4}-\d{2}-\d{2}$/.test(ends)) fail(400, "Enter the end date as year-month-day");
  getDb().prepare("UPDATE welcome_gift_settings SET enabled = ?, days = ?, ends_on = ? WHERE id = 1").run(enabled, days, ends);
  return welcomeSettings();
}

export function saveInviteSettings(body) {
  const current = inviteSettings();
  const enabled = body.enabled === undefined ? current.enabled : body.enabled ? 1 : 0;
  const friend = body.friend_days === undefined ? current.friend_days : Number(body.friend_days);
  const referrer = body.referrer_days === undefined ? current.referrer_days : Number(body.referrer_days);
  const cap = body.monthly_cap === undefined ? current.monthly_cap : Number(body.monthly_cap);
  for (const [value, label, max] of [[friend, "Friend gift days", 30], [referrer, "Referrer gift days", 30], [cap, "Monthly gift-day cap", 365]]) {
    if (!Number.isInteger(value) || value < 0 || value > max) fail(400, `${label} must be a whole number`);
  }
  getDb().prepare("UPDATE invite_settings SET enabled = ?, friend_days = ?, referrer_days = ?, monthly_cap = ? WHERE id = 1")
    .run(enabled, friend, referrer, cap);
  return inviteSettings();
}
