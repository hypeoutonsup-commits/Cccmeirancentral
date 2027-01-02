import crypto from "node:crypto";
import { validateSponsor } from "./sponsorship.js";
import { getDb } from "./db.js";
import { verifyIdToken } from "./auth-verify.js";
import { storageProvider } from "./storage.js";
import { serveStored } from "./media-serve.js";
import { queryReady, searchHymns } from "./hymn-search.js";
import { KJV_VERSES, MONTH_THEMES, WISH_TEMPLATES } from "./seed-birthdays.js";
import { BIRTHDAY_TEMPLATES } from "./seed-birthday-templates.js";
import { activatePermissions, isMasterUser, isStaff, notificationText, permissionsFor, requirePermission } from "./permissions.js";
import { publicAppUrl } from "./public-url.js";
import { createYoutubePost } from "./discovery.js";
import { refreshAllMostLoved } from "./most-loved.js";
import { accountStateError, needsRestore, reopenExpiredAccount } from "./account-state.js";
import { listCupOrganisers } from "./cup-organiser.js";

function memberNotice(body) {
  return String(body || "")
    .replace(/^New contest:/, "New Hallelujah Cup:")
    .replace(/ has started, join now$/, " has started. Join the Hallelujah Cup now");
}

export const FREE_MONTHLY_VIDEOS = 5;
export const FREE_MONTHLY_PHOTOS = 30;
export const PREMIUM_MONTHLY_VIDEOS = 20;
export const PREMIUM_MONTHLY_PHOTOS = 100;

const CHURCH_ID = "church-account";

function flag(name, fallback = false) {
  const value = String(process.env[name] ?? "").trim().toLowerCase();
  if (!value) return fallback;
  return value === "1" || value === "true" || value === "yes";
}

export function flags() {
  return {
    premium_payments_enabled: flag("PREMIUM_PAYMENTS_ENABLED", false),
    push_enabled: flag("PUSH_ENABLED", false),
    auth_signup_flow_enabled: flag("AUTH_SIGNUP_FLOW_ENABLED", false),
    birthday_autopost: flag("BIRTHDAY_AUTOPOST", false),
    contest_email_enabled: flag("CONTEST_EMAIL_ENABLED", false),
    prayer_email_enabled: flag("PRAYER_EMAIL_ENABLED", false),
    is_store_app: flag("IS_STORE_APP", false),
    email_provider: String(process.env.EMAIL_PROVIDER || "none").trim().toLowerCase() || "none",
  };
}

function nowIso() {
  return new Date().toISOString();
}

function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

function readRaw(req, limit = 1_000_000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error("Request too large"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function readJson(req) {
  const raw = await readRaw(req);
  if (!raw.length) return {};
  try {
    return JSON.parse(raw.toString("utf8"));
  } catch {
    const error = new Error("Invalid JSON");
    error.status = 400;
    throw error;
  }
}

function masterEmail() {
  return String(process.env.MASTER_ADMIN_EMAIL || "").trim().toLowerCase();
}

export function roleOf(user) {
  if (isMasterUser(user)) return "master_admin";
  if (user?.role === "admin" || isStaff(user)) return "admin";
  return "member";
}

export function isAdminRole(role) {
  return role === "admin" || role === "master_admin";
}

export function isPremium(user) {
  if (user?.deleted_at) return false;
  return Boolean(user?.premium_until && new Date(user.premium_until).getTime() > Date.now());
}

function lagosParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Lagos",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    hour: Number(get("hour")),
    minute: Number(get("minute")),
  };
}

function isLeap(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function birthdayMatches(user, parts = lagosParts()) {
  if (!user?.birth_month || !user?.birth_day) return false;
  if (user.birth_month === parts.month && user.birth_day === parts.day) return true;
  return user.birth_month === 2 && user.birth_day === 29 && !isLeap(parts.year) && parts.month === 2 && parts.day === 28;
}

function signingKey() {
  const db = getDb();
  const row = db.prepare("SELECT value FROM app_secrets WHERE id = 'download'").get();
  if (row) return row.value;
  const value = crypto.randomBytes(32).toString("hex");
  db.prepare("INSERT INTO app_secrets (id, value) VALUES ('download', ?)").run(value);
  return value;
}

function audit(actorId, action, target) {
  getDb()
    .prepare("INSERT INTO audit_log (id, actor_id, action, target, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(crypto.randomUUID(), actorId, action, target || "", nowIso());
}

async function identityFrom(req) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) {
    const error = new Error("Please login");
    error.status = 401;
    throw error;
  }
  return verifyIdToken(token);
}

async function requireUser(req, { create = !flags().auth_signup_flow_enabled } = {}) {
  const identity = await identityFrom(req);
  const db = getDb();
  let user = db.prepare("SELECT * FROM users WHERE id = ?").get(identity.uid);
  if (!user && create) {
    db.prepare(
      `INSERT INTO users (id, email, display_name, photo_url, role, created_at, first_login_at)
       VALUES (?, ?, ?, ?, 'member', ?, ?)`
    ).run(identity.uid, identity.email || "", identity.name || "", identity.picture || "", nowIso(), nowIso());
    user = db.prepare("SELECT * FROM users WHERE id = ?").get(identity.uid);
  }
  if (user && needsRestore(user) && flags().auth_signup_flow_enabled) throw accountStateError("restore");
  if (!user || user.deleted_at) {
    if (flags().auth_signup_flow_enabled) throw accountStateError("signup");
    const error = new Error("Please login");
    error.status = 401;
    throw error;
  }
  if (user.suspended_at) {
    const error = new Error("This account is suspended");
    error.status = 403;
    throw error;
  }
  activatePermissions(user);
  return getDb().prepare("SELECT * FROM users WHERE id = ?").get(user.id);
}

function requireAdmin(user) {
  if (!isStaff(user)) {
    const error = new Error("Admin only");
    error.status = 403;
    throw error;
  }
}

export function requireTerms(user) {
  if (!user.terms_accepted_at) {
    const error = new Error("Please accept the Terms of Use before posting");
    error.status = 403;
    throw error;
  }
}

export function blockedIds(userId) {
  if (!userId) return new Set();
  return new Set(
    getDb().prepare("SELECT blocked_id FROM blocks WHERE blocker_id = ?").all(userId).map((row) => row.blocked_id)
  );
}

function monthStartIso() {
  const parts = lagosParts();
  return new Date(Date.UTC(parts.year, parts.month - 1, 1) - 60 * 60 * 1000).toISOString();
}

export function uploadAllowance(user, kind) {
  if (isAdminRole(roleOf(user))) return { allowed: true, used: 0, limit: null };
  const premium = isPremium(user);
  const counted = kind === "photo" ? "photo" : "video";
  const limit = counted === "video"
    ? (premium ? PREMIUM_MONTHLY_VIDEOS : FREE_MONTHLY_VIDEOS)
    : (premium ? PREMIUM_MONTHLY_PHOTOS : FREE_MONTHLY_PHOTOS);
  const media = counted === "video" ? ["video", "audio"] : ["photo"];
  const used = getDb()
    .prepare(
      `SELECT COUNT(*) AS count FROM posts
       WHERE author_id = ? AND created_at >= ? AND media_type IN (${media.map(() => "?").join(",")}) AND status != 'deleted'`
    )
    .get(user.id, monthStartIso(), ...media).count;
  return { allowed: used < limit, used, limit, premium };
}

export function seedPart2() {
  const db = getDb();
  if (!db.prepare("SELECT id FROM users WHERE id = ?").get(CHURCH_ID)) {
    db.prepare(
      `INSERT INTO users (id, email, display_name, role, created_at, terms_accepted_at)
       VALUES (?, '', 'CCC Meiran Central Parish', 'admin', ?, ?)`
    ).run(CHURCH_ID, nowIso(), nowIso());
  }
  if (!db.prepare("SELECT id FROM home_content WHERE id = 1").get()) {
    db.prepare(
      `INSERT INTO home_content (id, watchword, address, service_times, directions_url)
       VALUES (1, ?, ?, ?, ?)`
    ).run(
      "The love and light of the glory of God is our watchword.",
      "22 Along Ajasa Command Rd, off Abule Egba, Lagos State, Nigeria",
      "",
      "https://maps.google.com/?q=22+Along+Ajasa+Command+Rd+Abule+Egba+Lagos"
    );
  }
  const sections = [
    ["who", "Who we are", 1],
    ["beliefs", "Our beliefs", 2],
    ["aims", "Aims and objectives", 3],
    ["leadership", "Leadership and parish team", 4],
    ["visit", "Visit us", 5],
  ];
  for (const [id, title, order] of sections) {
    db.prepare("INSERT OR IGNORE INTO about_sections (id, title, body, sort_order) VALUES (?, ?, '', ?)").run(id, title, order);
  }
  for (const [month, theme] of MONTH_THEMES) {
    db.prepare("INSERT OR IGNORE INTO month_themes (month, theme) VALUES (?, ?)").run(month, theme);
  }
  KJV_VERSES.forEach(([reference, text], index) => {
    db.prepare("INSERT OR IGNORE INTO verse_bank (id, reference, text, themes, approved) VALUES (?, ?, ?, '', 0)").run(
      `verse-${index + 1}`,
      reference,
      text
    );
  });
  WISH_TEMPLATES.forEach((text, index) => {
    db.prepare("INSERT OR IGNORE INTO wish_templates (id, text, themes, approved) VALUES (?, ?, '', 0)").run(`wish-${index + 1}`, text);
  });
  db.prepare("INSERT OR IGNORE INTO sponsor_rotation (id, next_index) VALUES (1, 0)").run();
}

function needView(row) {
  const confirmed = getDb()
    .prepare("SELECT COALESCE(SUM(amount), 0) AS total, COUNT(*) AS count FROM donations WHERE need_id = ? AND status = 'confirmed'")
    .get(row.id);
  const manual = getDb()
    .prepare("SELECT COALESCE(SUM(amount_minor), 0) AS total FROM manual_payments WHERE type = 'Need' AND need_id = ? AND status = 'confirmed' AND currency = 'NGN'")
    .get(row.id);
  const raised = (confirmed.count > 0 ? confirmed.total : Number(row.raised_amount || row.raised || 0)) + manual.total / 100;
  const target = Number(row.target_amount || row.goal || 0);
  const percent = target > 0 ? Math.min(100, Math.round((raised / target) * 100)) : 0;
  return {
    id: row.id,
    title: row.title,
    description: row.description || "",
    target,
    raised,
    percent,
    goal_reached: target > 0 && raised >= target,
    end_date: row.end_date || "",
    pinned: Boolean(row.pinned),
  };
}

function activeSponsors() {
  const now = nowIso();
  return getDb()
    .prepare(
      `SELECT * FROM sponsors
       WHERE active = 1
         AND (start_at IS NULL OR start_at = '' OR start_at <= ?)
         AND (end_at IS NULL OR end_at = '' OR end_at >= ?)
       ORDER BY created_at ASC`
    )
    .all(now, now);
}

function nextSponsor() {
  const sponsors = activeSponsors();
  if (!sponsors.length) return null;
  const db = getDb();
  const rotation = db.prepare("SELECT next_index FROM sponsor_rotation WHERE id = 1").get();
  const index = (rotation?.next_index || 0) % sponsors.length;
  db.prepare("UPDATE sponsor_rotation SET next_index = ? WHERE id = 1").run(index + 1);
  const sponsor = sponsors[index];
  db.prepare("UPDATE sponsors SET impressions = impressions + 1 WHERE id = ?").run(sponsor.id);
  return sponsor;
}

function accountAgeDays(user) {
  const start = user.first_login_at || user.created_at;
  return (Date.now() - new Date(start).getTime()) / 864e5;
}

export function createBirthdayDrafts(parts = lagosParts()) {
  seedPart2();
  const db = getDb();
  if (!db.prepare("SELECT id FROM birthday_templates LIMIT 1").get()) {
    const insertTemplate = db.prepare("INSERT INTO birthday_templates (id, text, verse_ref, verse_text, active, note) VALUES (?, ?, ?, ?, 1, ?)");
    for (const row of BIRTHDAY_TEMPLATES) insertTemplate.run(crypto.randomUUID(), row[0], row[1], row[2], "starter, please review");
  }
  const verses = db.prepare("SELECT * FROM verse_bank WHERE approved = 1").all();
  const wishes = db.prepare("SELECT * FROM wish_templates WHERE approved = 1").all();
  const templatesReady = db.prepare("SELECT id FROM birthday_templates WHERE active = 1 LIMIT 1").get();
  if (!templatesReady && (!verses.length || !wishes.length)) return [];
  const celebrants = db
    .prepare("SELECT * FROM users WHERE birthday_share_consent = 1 AND deleted_at IS NULL AND birth_month IS NOT NULL AND birth_day IS NOT NULL")
    .all()
    .filter((user) => birthdayMatches(user, parts));
  const usedVerses = new Set();
  const usedWishes = new Set();
  const drafts = [];
  for (const user of celebrants) {
    const existing = db.prepare("SELECT * FROM birthday_drafts WHERE user_id = ? AND year = ?").get(user.id, parts.year);
    if (existing) {
      drafts.push(existing);
      continue;
    }
    const recent = db
      .prepare("SELECT verse_id, wish_id FROM birthday_history WHERE user_id = ? AND year >= ?")
      .all(user.id, parts.year - 3);
    const recentVerses = new Set(recent.map((row) => row.verse_id));
    const recentWishes = new Set(recent.map((row) => row.wish_id));
    const first = String(user.display_name || "Friend").trim().split(/\s+/)[0];
    const templates = db.prepare("SELECT * FROM birthday_templates WHERE active = 1").all();
    let verse;
    let wish;
    let wishText;
    if (templates.length) {
      const open = templates.filter((item) => !usedWishes.has(item.id));
      const pool = open.length ? open : templates;
      const template = pool[crypto.randomInt(pool.length)];
      usedWishes.add(template.id);
      usedVerses.add(template.id);
      verse = { id: template.id, reference: template.verse_ref, text: template.verse_text };
      wish = { id: template.id };
      wishText = template.text.replaceAll("{name}", first);
    } else {
      verse = verses.find((item) => !usedVerses.has(item.id) && !recentVerses.has(item.id)) || verses.find((item) => !usedVerses.has(item.id));
      wish = wishes.find((item) => !usedWishes.has(item.id) && !recentWishes.has(item.id)) || wishes.find((item) => !usedWishes.has(item.id));
      if (!verse || !wish) continue;
      usedVerses.add(verse.id);
      usedWishes.add(wish.id);
      wishText = wish.text.replaceAll("{name}", first);
    }
    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO birthday_drafts
       (id, user_id, year, first_name, verse_id, verse_reference, verse_text, wish_id, wish_text, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?)`
    ).run(id, user.id, parts.year, first, verse.id, verse.reference, verse.text, wish.id, wishText, nowIso());
    drafts.push(db.prepare("SELECT * FROM birthday_drafts WHERE id = ?").get(id));
  }
  return drafts;
}

export function startBirthdayScheduler() {
  let lastRun = "";
  setInterval(() => {
    const parts = lagosParts();
    const key = `${parts.year}-${parts.month}-${parts.day}`;
    if (parts.hour === 5 && parts.minute < 2 && lastRun !== key) {
      lastRun = key;
      try {
        createBirthdayDrafts(parts);
        console.log("Birthday drafts prepared for", key);
      } catch (error) {
        console.error("Birthday draft job failed", error.message);
      }
    }
  }, 60 * 1000).unref?.();
}

function addMonth(iso) {
  const date = iso && new Date(iso).getTime() > Date.now() ? new Date(iso) : new Date();
  date.setUTCMonth(date.getUTCMonth() + 1);
  return date.toISOString();
}

function extendPremium(userId) {
  const user = getDb().prepare("SELECT premium_until FROM users WHERE id = ?").get(userId);
  if (!user) return;
  getDb().prepare("UPDATE users SET premium_until = ? WHERE id = ?").run(addMonth(user.premium_until), userId);
}

export async function handlePart2(req, res) {
  seedPart2();
  const url = new URL(req.url, "http://127.0.0.1");
  const path = url.pathname;
  const method = req.method || "GET";

  if (method === "GET" && path === "/.well-known/assetlinks.json") {
    const raw = process.env.ASSETLINKS_JSON || "[]";
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(raw);
    return true;
  }

  if (method === "POST" && path === "/api/paystack/webhook") {
    const raw = await readRaw(req);
    const secret = process.env.PAYSTACK_SECRET_KEY || "";
    const signature = String(req.headers["x-paystack-signature"] || "");
    const expected = crypto.createHmac("sha512", secret).update(raw).digest("hex");
    const valid = secret && signature.length === expected.length && crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
    if (!valid) {
      json(res, 401, { error: "Invalid signature" });
      return true;
    }
    const event = JSON.parse(raw.toString("utf8") || "{}");
    const reference = event?.data?.reference || event?.data?.subscription_code || crypto.randomUUID();
    const db = getDb();
    if (db.prepare("SELECT reference FROM payment_events WHERE reference = ?").get(reference)) {
      json(res, 200, { ok: true, duplicate: true });
      return true;
    }
    const userId = event?.data?.metadata?.user_id || "";
    db.prepare("INSERT INTO payment_events (reference, user_id, event, created_at) VALUES (?, ?, ?, ?)").run(
      reference,
      userId,
      event.event || "",
      nowIso()
    );
    if (event.event === "charge.success" && userId) extendPremium(userId);
    if ((event.event === "subscription.disable" || event.event === "invoice.payment_failed") && userId) {
      audit(userId, event.event, reference);
    }
    json(res, 200, { ok: true });
    return true;
  }

  if ((method === "GET" || method === "HEAD") && path.startsWith("/media/") && (path.endsWith("/view") || path.endsWith("/thumb") || path.endsWith("/play") || path.endsWith("/stream"))) {
    const stream = path.endsWith("/stream");
    const play = path.endsWith("/play");
    const thumb = path.endsWith("/thumb");
    const suffix = stream ? "/stream" : play ? "/play" : thumb ? "/thumb" : "/view";
    const id = path.slice("/media/".length, -suffix.length);
    let user = null;
    if (stream) {
      const ticket = url.searchParams.get("ticket") || "";
      const row = getDb().prepare("SELECT * FROM media_tickets WHERE ticket = ? AND media_id = ?").get(ticket, id);
      if (!row || new Date(row.expires_at).getTime() < Date.now()) {
        json(res, 403, { error: "Playback link expired" });
        return true;
      }
      user = getDb().prepare("SELECT * FROM users WHERE id = ?").get(row.user_id);
    } else {
      user = await requireUser(req);
    }
    const field = thumb || url.searchParams.get("field") === "thumb" ? "thumb" : "view";
    const post = getDb().prepare("SELECT * FROM posts WHERE id = ?").get(id);
    const announcement = post ? null : getDb().prepare("SELECT * FROM announcements WHERE id = ?").get(id);
    const hymn = post || announcement ? null : getDb().prepare("SELECT * FROM hymns WHERE id = ?").get(id);
    const hiddenPost = post && post.status !== "visible" && !["admin", "master_admin"].includes(roleOf(user || {}));
    const hiddenAnnouncement = announcement && announcement.status !== "visible" && !["admin", "master_admin"].includes(roleOf(user || {}));
    const source = hiddenPost || hiddenAnnouncement
      ? ""
      : field === "thumb"
        ? (post?.thumb_url || announcement?.thumb_url || "")
        : (post?.media_url || announcement?.media_url || hymn?.media_url || "");
    if (!source || post?.youtube_id || announcement?.youtube_id) {
      json(res, 404, { error: "File not available" });
      return true;
    }
    if (play) {
      const ticket = crypto.randomBytes(16).toString("hex");
      const expires = new Date(Date.now() + 10 * 60 * 1000).toISOString();
      getDb().prepare("INSERT INTO media_tickets (ticket, media_id, field, user_id, expires_at) VALUES (?, ?, ?, ?, ?)").run(ticket, id, field, user.id, expires);
      json(res, 200, { url: `/media/${id}/stream?ticket=${ticket}${field === "thumb" ? "&field=thumb" : ""}`, expires_at: expires });
      return true;
    }
    const forceDownload = post?.media_type === "document";
    await serveStored(req, res, source, {
      storedType: field === "thumb" ? "image/jpeg" : post?.content_type || "",
      fileName: post?.download_name || post?.title || "parish-file",
      forceDownload,
    });
    return true;
  }

  if (method === "GET" && path.startsWith("/media/") && path.endsWith("/download")) {
    const id = path.slice("/media/".length, -"/download".length);
    const user = await requireUser(req);
    const post = getDb().prepare("SELECT * FROM posts WHERE id = ?").get(id);
    if (!post || !post.media_url || post.youtube_id) {
      json(res, 404, { error: "Download not available" });
      return true;
    }
    const author = getDb().prepare("SELECT * FROM users WHERE id = ?").get(post.author_id);
    const allowed = isAdminRole(roleOf(author || {})) || user.id === post.author_id;
    if (!allowed) {
      json(res, 403, { error: "Download not allowed" });
      return true;
    }
    const token = crypto.randomBytes(16).toString("hex");
    const expires = new Date(Date.now() + 5 * 60 * 1000).toISOString();
    getDb().prepare("INSERT INTO download_tokens (token, post_id, user_id, expires_at) VALUES (?, ?, ?, ?)").run(token, post.id, user.id, expires);
    const fileName = `${String(post.download_name || post.body || "parish-media").replace(/[^\w.-]+/g, "-").slice(0, 60) || "parish-media"}`;
    json(res, 200, {
      url: `/media/${post.id}/file?token=${token}`,
      file_name: fileName,
      expires_at: expires,
    });
    return true;
  }

  if (method === "GET" && path.startsWith("/media/") && path.includes("/file")) {
    const id = path.slice("/media/".length, path.indexOf("/file"));
    const token = url.searchParams.get("token") || "";
    const row = getDb().prepare("SELECT * FROM download_tokens WHERE token = ? AND post_id = ?").get(token, id);
    if (!row || new Date(row.expires_at).getTime() < Date.now()) {
      json(res, 403, { error: "Download link expired" });
      return true;
    }
    const post = getDb().prepare("SELECT * FROM posts WHERE id = ?").get(id);
    if (!post?.media_url) {
      json(res, 404, { error: "Download not available" });
      return true;
    }
    const fileName = `${String(post.download_name || post.title || "parish-media").replace(/[^\w.-]+/g, "-")}`;
    await serveStored(req, res, post.media_url, {
      storedType: post.content_type || "",
      fileName,
      forceDownload: post.media_type === "document" || !["photo", "audio", "video"].includes(post.media_type),
    });
    return true;
  }

  const owned =
    path.startsWith("/api/sponsors") ||
    path.startsWith("/api/premium") ||
    path.startsWith("/api/home") ||
    path.startsWith("/api/about") ||
    path.startsWith("/api/birthdays") ||
    path === "/api/notifications/read" ||
    path.startsWith("/api/push") ||
    path.startsWith("/api/notifications") ||
    path.startsWith("/api/blocks") ||
    path.startsWith("/api/terms") ||
    path.startsWith("/api/account") ||
    path.startsWith("/api/admin/sponsors") ||
    path.startsWith("/api/admin/premium") ||
    path.startsWith("/api/admin/home") ||
    path.startsWith("/api/admin/about") ||
    path.startsWith("/api/admin/birthdays") ||
    path.startsWith("/api/admin/verses") ||
    path.startsWith("/api/admin/wishes") ||
    path.startsWith("/api/admin/month-themes") ||
    path.startsWith("/api/admin/suspend") ||
    path === "/api/admin/members" ||
    path === "/api/admin/members/restore" ||
    path.startsWith("/api/admin/needs") ||
    path === "/api/hymns" ||
    path === "/api/hymns/search" ||
    path === "/api/needs" ||
    path === "/api/signup" ||
    path === "/api/allowance";
  if (!owned) return false;

  if (method === "GET" && path === "/api/allowance") {
    const user = await requireUser(req);
    json(res, 200, { photo: uploadAllowance(user, "photo"), video: uploadAllowance(user, "video") });
    return true;
  }

  if (method === "GET" && path === "/api/hymns/search") {
    const user = await requireUser(req);
    const query = String(url.searchParams.get("q") || "");
    if (!queryReady(query)) {
      json(res, 200, { ready: false, count: 0, hymns: [], message: "Type at least 3 letters" });
      return true;
    }
    const blocked = blockedIds(user.id);
    const rows = getDb()
      .prepare("SELECT * FROM posts WHERE category = 'hymn' AND status = 'visible'")
      .all()
      .filter((row) => !blocked.has(row.author_id));
    const hymns = searchHymns(rows, query).map((post) => ({
      id: post.id,
      title: post.title || post.body || "Hymn",
      body: post.body || "",
      hymn_number: post.hymn_number || "",
      media_url: post.media_url ? `/media/${post.id}/view` : "",
      thumb_url: post.thumb_url ? `/media/${post.id}/thumb` : "",
      media_type: post.media_type,
      youtube_id: post.youtube_id || "",
      created_at: post.created_at,
    }));
    json(res, 200, { ready: true, count: hymns.length, hymns });
    return true;
  }

  if (method === "GET" && path === "/api/hymns") {
    const posts = getDb()
      .prepare("SELECT * FROM posts WHERE category = 'hymn' AND status = 'visible' ORDER BY created_at DESC")
      .all()
      .map((post) => ({
        id: post.id,
        title: post.title || post.body || post.download_name || "Hymn",
        media_url: post.media_url ? `/media/${post.id}/view` : "",
        media_type: post.media_type,
        created_at: post.created_at,
        shared_post: true,
        can_download: Boolean(post.media_url),
      }));
    const legacy = getDb().prepare("SELECT id, title, media_url, created_at FROM hymns ORDER BY created_at DESC").all()
      .map((row) => ({ ...row, media_url: row.media_url ? `/media/${row.id}/view` : "" }));
    json(res, 200, { hymns: [...posts, ...legacy] });
    return true;
  }

  if (method === "POST" && path === "/api/hymns") {
    const user = await requireUser(req);
    requirePermission(user, "hymns");
    const body = await readJson(req);
    const title = String(body.title || "").trim();
    if (!title) {
      json(res, 400, { error: "Title is required" });
      return true;
    }
    if (body.youtube_url !== undefined && body.youtube_url !== "") {
      const post = createYoutubePost(user, body, "hymn");
      notifyMembers("admin_media", "A new hymn is available");
      json(res, 201, { id: post.id, post_id: post.id });
      return true;
    }
    if (body.youtube_id || body.media_type === "youtube") {
      json(res, 400, { error: "Paste a valid YouTube or YouTube Music link" });
      return true;
    }
    const mediaType = ["photo", "audio", "video", "document"].includes(body.media_type)
      ? body.media_type
      : body.media_url
        ? "audio"
        : "";
    if (!mediaType || !body.media_url) {
      json(res, 400, { error: "Add an allowed file" });
      return true;
    }
    const id = crypto.randomUUID();
    getDb()
      .prepare(
        `INSERT INTO posts (id, author_id, author_name, author_photo, category, title, body, media_type, media_url, thumb_url, youtube_id, status, created_at, download_name, content_type, hymn_number)
         VALUES (?, ?, ?, ?, 'hymn', ?, ?, ?, ?, '', '', 'visible', ?, ?, ?, ?)`
      )
      .run(
        id,
        user.id,
        user.display_name || "Member",
        user.photo_url || "",
        title.slice(0, 200),
        String(body.body || body.description || "").slice(0, 1000),
        mediaType,
        body.media_url || "",
        nowIso(),
        title.slice(0, 200),
        String(body.content_type || "").slice(0, 120),
        String(body.hymn_number || "").replace(/[^\d]/g, "").slice(0, 12)
      );
    audit(user.id, "create_hymn", id);
    notifyMembers("admin_media", "A new hymn is available");
    json(res, 201, { id, post_id: id });
    return true;
  }

  if (method === "GET" && path === "/api/needs") {
    const needs = getDb().prepare("SELECT * FROM needs ORDER BY pinned DESC, created_at DESC").all().map(needView);
    json(res, 200, { needs, fund: needs.find((need) => need.pinned) || null });
    return true;
  }

  if (method === "POST" && path === "/api/admin/needs") {
    const user = await requireUser(req);
    requirePermission(user, "needs");
    const body = await readJson(req);
    const need = getDb().prepare("SELECT * FROM needs WHERE id = ?").get(body.id);
    if (!need) {
      json(res, 404, { error: "Need not found" });
      return true;
    }
    if (body.raised_amount !== undefined) {
      getDb().prepare("UPDATE needs SET raised_amount = ? WHERE id = ?").run(Number(body.raised_amount) || 0, need.id);
      audit(user.id, "edit_raised_amount", need.id);
    }
    if (body.pin) {
      getDb().prepare("UPDATE needs SET pinned = 0").run();
      getDb().prepare("UPDATE needs SET pinned = 1 WHERE id = ?").run(need.id);
      audit(user.id, "pin_need", need.id);
    }
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "GET" && path === "/api/sponsors/banner") {
    const user = await optionalPremiumUser(req);
    if (!user || isPremium(user) || isAdminRole(roleOf(user)) || accountAgeDays(user) < 3) {
      json(res, 200, { sponsor: null });
      return true;
    }
    const sponsor = activeSponsors().find((item) => item.kind === "banner") || null;
    if (sponsor) getDb().prepare("UPDATE sponsors SET impressions = impressions + 1 WHERE id = ?").run(sponsor.id);
    json(res, 200, { sponsor: sponsor ? publicSponsor(sponsor) : null });
    return true;
  }

  if (method === "POST" && path === "/api/sponsors/placement") {
    const user = await requireUser(req);
    const body = await readJson(req);
    const placement = body.placement === "videos" ? "videos" : "community";
    if (isPremium(user) || isAdminRole(roleOf(user)) || accountAgeDays(user) < 3) {
      json(res, 200, { sponsor: null });
      return true;
    }
    const seen = getDb().prepare("SELECT last_seen_at FROM sponsor_views WHERE user_id = ? AND placement = ?").get(user.id, placement);
    if (seen && Date.now() - new Date(seen.last_seen_at).getTime() < 24 * 36e5) {
      json(res, 200, { sponsor: null });
      return true;
    }
    const videos = activeSponsors().filter((item) => item.kind === "video");
    const sponsor = videos.length ? nextSponsorFrom(videos) : null;
    if (!sponsor) {
      json(res, 200, { sponsor: null });
      return true;
    }
    getDb()
      .prepare(
        `INSERT INTO sponsor_views (user_id, placement, last_seen_at) VALUES (?, ?, ?)
         ON CONFLICT(user_id, placement) DO UPDATE SET last_seen_at = excluded.last_seen_at`
      )
      .run(user.id, placement, nowIso());
    getDb().prepare("UPDATE sponsors SET impressions = impressions + 1 WHERE id = ?").run(sponsor.id);
    json(res, 200, { sponsor: publicSponsor(sponsor) });
    return true;
  }

  if (method === "POST" && path === "/api/sponsors/click") {
    const body = await readJson(req);
    if (body.id) getDb().prepare("UPDATE sponsors SET clicks = clicks + 1 WHERE id = ?").run(body.id);
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "GET" && path === "/api/admin/sponsors") {
    const user = await requireUser(req);
    requirePermission(user, "sponsors");
    json(res, 200, { sponsors: getDb().prepare("SELECT * FROM sponsors ORDER BY created_at DESC").all() });
    return true;
  }

  if (method === "POST" && path === "/api/admin/sponsors") {
    const user = await requireUser(req);
    requirePermission(user, "sponsors");
    const input = await readJson(req);
    const body = validateSponsor(input);
    if (input.id !== undefined && input.id !== null && input.id !== "" && typeof input.id !== "string") {
      json(res, 400, { error: "Invalid sponsor" });
      return true;
    }
    const id = input.id || crypto.randomUUID();
    const existing = input.id ? getDb().prepare("SELECT id FROM sponsors WHERE id = ?").get(id) : null;
    if (input.id && !existing) {
      json(res, 404, { error: "Sponsor not found" });
      return true;
    }
    if (existing) {
      getDb()
        .prepare(
          `UPDATE sponsors SET title = ?, kind = ?, image_url = ?, media_url = ?, youtube_id = ?, link_url = ?, start_at = ?, end_at = ?, active = ?, category_confirmed = 1 WHERE id = ?`
        )
        .run(body.title, body.kind, body.image_url, body.media_url, body.youtube_id, body.link_url, body.start_at, body.end_at, body.active, id);
    } else {
      getDb()
        .prepare(
          `INSERT INTO sponsors (id, title, kind, image_url, media_url, youtube_id, link_url, start_at, end_at, active, impressions, clicks, created_at, category_confirmed)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 1)`
        )
        .run(id, body.title, body.kind, body.image_url, body.media_url, body.youtube_id, body.link_url, body.start_at, body.end_at, body.active, nowIso());
    }
    audit(user.id, existing ? "edit_sponsor" : "create_sponsor", id);
    json(res, 200, { id });
    return true;
  }

  if (method === "DELETE" && path.startsWith("/api/admin/sponsors/")) {
    const user = await requireUser(req);
    requirePermission(user, "sponsors");
    const id = path.slice("/api/admin/sponsors/".length);
    getDb().prepare("DELETE FROM sponsors WHERE id = ?").run(id);
    audit(user.id, "delete_sponsor", id);
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "GET" && path === "/api/premium") {
    const wall = getDb()
      .prepare("SELECT display_name, photo_url, avatar_url FROM users WHERE premium_wall_opt_in = 1 AND premium_until > ? AND deleted_at IS NULL")
      .all(nowIso())
      .map((row) => ({ display_name: row.display_name, photo_url: row.avatar_url || row.photo_url || "" }));
    json(res, 200, {
      payments_enabled: flags().premium_payments_enabled,
      is_store_app: flags().is_store_app,
      wall,
    });
    return true;
  }

  if (method === "POST" && path === "/api/premium/subscribe") {
    const user = await requireUser(req);
    if (flags().is_store_app || !flags().premium_payments_enabled) {
      json(res, 200, { coming_soon: true, message: "Coming soon" });
      return true;
    }
    const secret = process.env.PAYSTACK_SECRET_KEY;
    const plan = process.env.PAYSTACK_PLAN_CODE;
    if (!secret || !plan || !user.email) {
      json(res, 503, { error: "Payments are not configured" });
      return true;
    }
    const response = await fetch("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
      body: JSON.stringify({ email: user.email, plan, metadata: { user_id: user.id } }),
    });
    const data = await response.json();
    json(res, response.ok ? 200 : 502, { authorization_url: data?.data?.authorization_url || "", reference: data?.data?.reference || "" });
    return true;
  }

  if (method === "POST" && path === "/api/admin/premium") {
    const user = await requireUser(req);
    if (roleOf(user) !== "master_admin") {
      json(res, 403, { error: "Master admin only" });
      return true;
    }
    const body = await readJson(req);
    const email = String(body.email || "").trim().toLowerCase();
    const target = body.user_id
      ? getDb().prepare("SELECT * FROM users WHERE id = ?").get(body.user_id)
      : email
        ? getDb().prepare("SELECT * FROM users WHERE lower(email) = ?").get(email)
        : null;
    if (!target) {
      json(res, 404, { error: "Member not found" });
      return true;
    }
    const until = body.revoke ? null : new Date(Date.now() + 31 * 864e5).toISOString();
    getDb().prepare("UPDATE users SET premium_until = ? WHERE id = ?").run(until, target.id);
    audit(user.id, body.revoke ? "revoke_premium" : "grant_premium", target.id);
    json(res, 200, { ok: true, premium_until: until });
    return true;
  }

  if (method === "GET" && path === "/api/home") {
    const user = await requireUser(req);
    const content = getDb().prepare("SELECT * FROM home_content WHERE id = 1").get() || {};
    const hymn = content.hymn_post_id ? getDb().prepare("SELECT id, body, media_url, media_type FROM posts WHERE id = ? AND status = 'visible'").get(content.hymn_post_id) : null;
    const events = getDb().prepare("SELECT id, title, body, starts_at, created_at FROM events ORDER BY created_at DESC LIMIT 2").all();
    const fundRow = getDb().prepare("SELECT * FROM needs WHERE pinned = 1").get();
    const parts = lagosParts();
    const celebrants = getDb()
      .prepare("SELECT id, display_name, photo_url, avatar_url, birth_month, birth_day, birthday_share_consent FROM users WHERE birthday_share_consent = 1 AND deleted_at IS NULL")
      .all()
      .filter((user) => birthdayMatches(user, parts))
      .map((user) => ({ id: user.id, first_name: String(user.display_name || "Member").split(/\s+/)[0], photo_url: user.avatar_url || user.photo_url || "" }));
    json(res, 200, {
      content: {
        hymn_post_id: content.hymn_post_id || "",
        prayer_text: content.prayer_text || "",
        memory_reference: content.memory_reference || "",
        memory_text: content.memory_text || "",
        watchword: content.watchword || "",
        address: content.address || "",
        service_times: content.service_times || "",
        directions_url: content.directions_url || "",
      },
      hymn: hymn ? { id: hymn.id, title: hymn.title || hymn.body, media_url: hymn.media_url ? `/media/${hymn.id}/view` : "", media_type: hymn.media_type } : null,
      events,
      fund: fundRow ? needView(fundRow) : null,
      celebrants,
      lagos_date: `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`,
      cup_open: getDb().prepare("SELECT starts_at, status FROM contests").all().some((contest) => {
        const start = contest.starts_at ? new Date(contest.starts_at).getTime() : 0;
        return Boolean(start) && Date.now() < start + 60 * 60 * 1000 && contest.status !== "ended";
      }),
      journey: (() => {
        const row = getDb().prepare(
          `SELECT j.name, j.kind, p.opened_day FROM journey_progress p
           JOIN journeys j ON j.key = p.journey_key
           WHERE p.user_id = ? AND p.active = 1 AND j.enabled = 1
           ORDER BY j.sort_order LIMIT 1`
        ).get(user.id);
        return row ? { name: row.name, kind: row.kind, day: row.opened_day || 1, active: true } : null;
      })(),
    });
    return true;
  }

  if (method === "POST" && path === "/api/admin/home") {
    const user = await requireUser(req);
    requirePermission(user, "home_content");
    const body = await readJson(req);
    getDb()
      .prepare(
        `UPDATE home_content SET hymn_post_id = ?, prayer_text = ?, memory_reference = ?, memory_text = ?, watchword = ?, address = ?, service_times = ?, directions_url = ? WHERE id = 1`
      )
      .run(
        body.hymn_post_id || "",
        body.prayer_text || "",
        body.memory_reference || "",
        body.memory_text || "",
        body.watchword || "",
        body.address || "",
        body.service_times || "",
        body.directions_url || ""
      );
    audit(user.id, "edit_home", "home");
    json(res, 200, { ok: true });
    return true;
  }

  if (path === "/api/about" || path.startsWith("/api/about/") || path === "/api/admin/about" || path.startsWith("/api/admin/about/")) {
    json(res, 404, { error: "Not found" });
    return true;
  }

  if (method === "GET" && path === "/api/admin/birthdays") {
    const user = await requireUser(req);
    requirePermission(user, "birthdays");
    const parts = lagosParts();
    json(res, 200, {
      drafts: getDb().prepare("SELECT * FROM birthday_drafts WHERE year = ? ORDER BY created_at DESC").all(parts.year),
      verses: getDb().prepare("SELECT id, reference, text, approved FROM verse_bank ORDER BY reference").all(),
      wishes: getDb().prepare("SELECT id, text, approved FROM wish_templates").all(),
      themes: getDb().prepare("SELECT month, theme FROM month_themes ORDER BY month").all(),
    });
    return true;
  }

  if (method === "POST" && path === "/api/admin/birthdays/drafts") {
    const user = await requireUser(req);
    requirePermission(user, "birthdays");
    json(res, 200, { drafts: createBirthdayDrafts() });
    return true;
  }

  if (method === "POST" && path === "/api/admin/birthdays/reject") {
    const user = await requireUser(req);
    requirePermission(user, "birthdays");
    const body = await readJson(req);
    getDb().prepare("UPDATE birthday_drafts SET status = 'rejected' WHERE id = ? AND status != 'published'").run(body.id);
    audit(user.id, "reject_birthday", body.id);
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "POST" && path === "/api/admin/birthdays/edit") {
    const user = await requireUser(req);
    requirePermission(user, "birthdays");
    const body = await readJson(req);
    const text = String(body.text || "").trim();
    if (!text) {
      json(res, 400, { error: "Write the greeting" });
      return true;
    }
    getDb().prepare("UPDATE birthday_drafts SET wish_text = ? WHERE id = ? AND status = 'draft'").run(text, body.id);
    audit(user.id, "edit_birthday", body.id);
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "POST" && path === "/api/admin/birthdays/publish") {
    const user = await requireUser(req);
    requirePermission(user, "birthdays");
    const body = await readJson(req);
    const draft = getDb().prepare("SELECT * FROM birthday_drafts WHERE id = ?").get(body.id);
    if (!draft || draft.status === "published") {
      json(res, 404, { error: "Draft not found" });
      return true;
    }
    const text = String(body.text || `${draft.wish_text} ${draft.verse_reference}: ${draft.verse_text}`).trim();
    const postId = crypto.randomUUID();
    getDb()
      .prepare(
        `INSERT INTO posts (id, author_id, author_name, author_photo, category, body, media_type, media_url, thumb_url, youtube_id, status, created_at)
         VALUES (?, ?, 'CCC Meiran Central Parish', '', 'general', ?, 'none', '', '', '', 'visible', ?)`
      )
      .run(postId, CHURCH_ID, text, nowIso());
    getDb().prepare("UPDATE birthday_drafts SET status = 'published', post_id = ?, wish_text = ? WHERE id = ?").run(postId, text, draft.id);
    getDb()
      .prepare("INSERT INTO birthday_history (id, user_id, year, verse_id, wish_id, message, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(crypto.randomUUID(), draft.user_id, draft.year, draft.verse_id, draft.wish_id, text, nowIso());
    audit(user.id, "publish_birthday", draft.id);
    json(res, 200, { post_id: postId });
    return true;
  }

  if (method === "POST" && path === "/api/admin/verses") {
    const user = await requireUser(req);
    requirePermission(user, "birthdays");
    const body = await readJson(req);
    getDb().prepare("UPDATE verse_bank SET approved = ? WHERE id = ?").run(body.approved ? 1 : 0, body.id);
    audit(user.id, "approve_verse", body.id);
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "POST" && path === "/api/admin/wishes") {
    const user = await requireUser(req);
    requirePermission(user, "birthdays");
    const body = await readJson(req);
    if (body.id) getDb().prepare("UPDATE wish_templates SET text = ?, approved = ? WHERE id = ?").run(body.text || "", body.approved ? 1 : 0, body.id);
    else getDb().prepare("INSERT INTO wish_templates (id, text, themes, approved) VALUES (?, ?, '', ?)").run(crypto.randomUUID(), body.text || "", body.approved ? 1 : 0);
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "POST" && path === "/api/admin/month-themes") {
    const user = await requireUser(req);
    requirePermission(user, "birthdays");
    const body = await readJson(req);
    getDb().prepare("UPDATE month_themes SET theme = ? WHERE month = ?").run(body.theme || "", Number(body.month));
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "POST" && path === "/api/terms") {
    const user = await requireUser(req);
    getDb().prepare("UPDATE users SET terms_accepted_at = ? WHERE id = ?").run(nowIso(), user.id);
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "POST" && path === "/api/blocks") {
    const user = await requireUser(req);
    const body = await readJson(req);
    if (!body.user_id || body.user_id === user.id) {
      json(res, 400, { error: "Choose a member to block" });
      return true;
    }
    getDb().prepare("INSERT OR IGNORE INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)").run(user.id, body.user_id, nowIso());
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "GET" && path === "/api/admin/members") {
    const user = await requireUser(req);
    requirePermission(user, "suspend");
    const members = getDb()
      .prepare("SELECT id, display_name, role, premium_until, suspended_at, deleted_at FROM users WHERE id != ? ORDER BY display_name")
      .all(CHURCH_ID)
      .map((row) => ({
        id: row.id,
        display_name: row.display_name || "Member",
        role: roleOf(row),
        premium: isPremium(row),
        suspended: Boolean(row.suspended_at),
        deleted: Boolean(row.deleted_at),
        deleted_at: row.deleted_at || null,
        cup_organiser: Boolean(getDb().prepare("SELECT 1 FROM cup_organisers WHERE user_id = ?").get(row.id)),
      }));
    json(res, 200, { members, cup_organisers: isMasterUser(user) ? listCupOrganisers() : [] });
    return true;
  }

  if (method === "POST" && path === "/api/admin/suspend") {
    const user = await requireUser(req);
    requirePermission(user, "suspend");
    const body = await readJson(req);
    getDb().prepare("UPDATE users SET suspended_at = ? WHERE id = ?").run(body.suspend === false ? null : nowIso(), body.user_id);
    refreshAllMostLoved();
    audit(user.id, body.suspend === false ? "unsuspend" : "suspend", body.user_id);
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "POST" && path === "/api/account/delete") {
    const user = await requireUser(req);
    getDb().prepare("UPDATE users SET deleted_at = ? WHERE id = ?").run(nowIso(), user.id);
    audit(user.id, "delete_account", user.id);
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "POST" && path === "/api/admin/members/restore") {
    const user = await requireUser(req);
    if (!isMasterUser(user)) {
      json(res, 403, { error: "Master admin only" });
      return true;
    }
    const body = await readJson(req);
    const target = getDb().prepare("SELECT id, deleted_at FROM users WHERE id = ?").get(body.user_id);
    if (!target?.deleted_at) {
      json(res, 404, { error: "Deleted member not found" });
      return true;
    }
    getDb().prepare("UPDATE users SET deleted_at = NULL WHERE id = ?").run(target.id);
    audit(user.id, "restore_account", target.id);
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "POST" && path === "/api/account/profile") {
    const user = await requireUser(req);
    const body = await readJson(req);
    const month = body.birth_month === "" || body.birth_month == null ? null : Number(body.birth_month);
    const day = body.birth_day === "" || body.birth_day == null ? null : Number(body.birth_day);
    if (month && (month < 1 || month > 12)) {
      json(res, 400, { error: "Birth month must be from 1 to 12" });
      return true;
    }
    if (day && (day < 1 || day > 31)) {
      json(res, 400, { error: "Birth day must be from 1 to 31" });
      return true;
    }
    getDb()
      .prepare(
        `UPDATE users SET display_name = ?, phone = ?, birth_month = ?, birth_day = ?, birthday_share_consent = ?,
         birthday_decor_off = ?, premium_wall_opt_in = ?, profile_banner = ?, pinned_post_id = ? WHERE id = ?`
      )
      .run(
        String(body.display_name || user.display_name || "Member").slice(0, 80),
        String(body.phone || "").slice(0, 30),
        month,
        day,
        body.birthday_share_consent ? 1 : 0,
        body.birthday_decor_off ? 1 : 0,
        body.premium_wall_opt_in ? 1 : 0,
        ["blue-900", "blue-700", "blue-600", "blue-100"].includes(body.profile_banner) ? body.profile_banner : user.profile_banner || "blue-700",
        body.pinned_post_id || user.pinned_post_id || "",
        user.id
      );
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "POST" && path === "/api/signup") {
    if (!flags().auth_signup_flow_enabled) {
      json(res, 404, { error: "Not found" });
      return true;
    }
    const identity = await identityFrom(req);
    let existing = getDb().prepare("SELECT * FROM users WHERE id = ?").get(identity.uid);
    if (existing && needsRestore(existing)) {
      json(res, 409, { error: "Restore your account?", restore_available: true });
      return true;
    }
    if (existing?.deleted_at) existing = reopenExpiredAccount(identity);
    if (!existing) {
      getDb()
        .prepare(
          `INSERT INTO users (id, email, display_name, photo_url, role, created_at, first_login_at)
           VALUES (?, ?, ?, ?, 'member', ?, ?)`
        )
        .run(identity.uid, identity.email || "", identity.name || "", identity.picture || "", nowIso(), nowIso());
    }
    json(res, 200, { ok: true, created: !existing });
    return true;
  }

  if (method === "POST" && path === "/api/account/contest-email") {
    const user = await requireUser(req);
    const body = await readJson(req);
    getDb().prepare("UPDATE users SET email_contests = ? WHERE id = ?").run(body.email_contests ? 1 : 0, user.id);
    json(res, 200, { ok: true, email_contests: Boolean(body.email_contests) });
    return true;
  }

  if (method === "POST" && path === "/api/account/welcome") {
    const user = await requireUser(req, { create: true });
    const body = await readJson(req);
    if (!body.terms_accepted) {
      json(res, 400, { error: "Please accept the Terms and Privacy Policy" });
      return true;
    }
    getDb()
      .prepare(
        `UPDATE users SET display_name = ?, phone = ?, photo_url = ?, birth_month = ?, birth_day = ?, birthday_share_consent = ?,
         terms_accepted_at = ?, onboarding_completed_at = ? WHERE id = ?`
      )
      .run(
        String(body.display_name || user.display_name || "Member").slice(0, 80),
        String(body.phone || "").slice(0, 30),
        String(body.photo_url || user.photo_url || ""),
        body.birth_month ? Number(body.birth_month) : null,
        body.birth_day ? Number(body.birth_day) : null,
        body.birthday_share_consent ? 1 : 0,
        nowIso(),
        nowIso(),
        user.id
      );
    const { applyInvite, finishInviteGift, grantWelcomeGift } = await import("./gifts.js");
    grantWelcomeGift(user.id);
    let inviteError = "";
    if (body.invite_code) {
      try {
        const address = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.socket?.remoteAddress || "unknown";
        applyInvite(user, body.invite_code, address);
      } catch (error) {
        inviteError = error.message;
      }
    }
    finishInviteGift(user.id);
    sendWelcomeEmail(user, publicAppUrl(req)).catch(() => {});
    json(res, 200, { ok: true, ...(inviteError ? { invite_error: inviteError } : {}) });
    return true;
  }

  if (method === "GET" && path === "/api/birthdays/today") {
    const user = await optionalPremiumUser(req);
    const parts = lagosParts();
    const mine = user && user.birthday_share_consent && !user.birthday_decor_off && birthdayMatches(user, parts);
    const draft = mine
      ? getDb().prepare("SELECT verse_reference, verse_text, wish_text, status FROM birthday_drafts WHERE user_id = ? AND year = ?").get(user.id, parts.year)
      : null;
    json(res, 200, {
      lagos_date: `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`,
      birthday_today: Boolean(mine),
      greeting: mine
        ? {
            first_name: String(user.display_name || "Friend").split(/\s+/)[0],
            verse_reference: draft?.verse_reference || "",
            verse_text: draft?.verse_text || "",
            wish_text: draft?.status === "published" ? draft.wish_text : "",
          }
        : null,
    });
    return true;
  }

  if (method === "GET" && path === "/api/notifications/unread") {
    const user = await requireUser(req);
    const unread = getDb()
      .prepare(
        `SELECT COUNT(*) AS n FROM notifications
         WHERE user_id = ? AND read_at IS NULL
           AND type IN ('love', 'amen', 'reply', 'loved', 'liked', 'replied', 'contest', 'constitution', 'prayer', 'payment', 'journey', 'team')`
      )
      .get(user.id).n;
    json(res, 200, { unread });
    return true;
  }

  if (method === "POST" && path === "/api/notifications/read") {
    const user = await requireUser(req);
    const body = await readJson(req);
    if (body.id) {
      getDb().prepare("UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ?").run(nowIso(), body.id, user.id);
    } else {
      getDb().prepare("UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL").run(nowIso(), user.id);
    }
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "GET" && path === "/api/notifications") {
    const user = await requireUser(req);
    const rows = getDb()
      .prepare(
        `SELECT id, type, body, actor_id, target_type, target_id, count, latest_actor_names, read_at, created_at
         FROM notifications
         WHERE user_id = ? AND type IN ('love', 'amen', 'reply', 'loved', 'liked', 'replied', 'contest', 'constitution', 'prayer', 'payment', 'journey', 'team')
         ORDER BY created_at DESC LIMIT 50`
      )
      .all(user.id);
    const items = rows.map((row) => {
      let postId = row.target_type === "post" ? row.target_id : "";
      if (row.target_type === "reply" && row.target_id) {
        postId = getDb().prepare("SELECT post_id FROM replies WHERE id = ?").get(row.target_id)?.post_id || "";
      }
      const type = row.type === "liked" ? "amen" : row.type === "loved" ? "love" : row.type === "replied" ? "reply" : row.type;
      return {
        ...row,
        type,
        post_id: postId,
        body: memberNotice(row.target_id ? notificationText({ ...row, type }) : row.body),
      };
    });
    const unread = getDb()
      .prepare(
        `SELECT COUNT(*) AS n FROM notifications
         WHERE user_id = ? AND read_at IS NULL
           AND type IN ('love', 'amen', 'reply', 'loved', 'liked', 'replied', 'contest', 'constitution', 'prayer', 'payment', 'journey', 'team')`
      )
      .get(user.id).n;
    json(res, 200, { items, unread });
    return true;
  }

  if (method === "GET" && path === "/api/push/settings") {
    const user = await requireUser(req);
    const settings = getDb().prepare("SELECT * FROM push_settings WHERE user_id = ?").get(user.id) || {
      loved: 0, liked: 0, replied: 0, admin_media: 0, daily_commit: 0, birthday: 0,
    };
    json(res, 200, { push_enabled: flags().push_enabled, vapid_public_key: flags().push_enabled ? process.env.VAPID_PUBLIC_KEY || "" : "", settings });
    return true;
  }

  if (method === "POST" && path === "/api/push/settings") {
    const user = await requireUser(req);
    const body = await readJson(req);
    getDb()
      .prepare(
        `INSERT INTO push_settings (user_id, loved, liked, replied, admin_media, daily_commit, birthday)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET loved = excluded.loved, liked = excluded.liked, replied = excluded.replied,
         admin_media = excluded.admin_media, daily_commit = excluded.daily_commit, birthday = excluded.birthday`
      )
      .run(user.id, body.loved ? 1 : 0, body.liked ? 1 : 0, body.replied ? 1 : 0, body.admin_media ? 1 : 0, body.daily_commit ? 1 : 0, body.birthday ? 1 : 0);
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "POST" && path === "/api/push/subscribe") {
    const user = await requireUser(req);
    if (!flags().push_enabled) {
      json(res, 200, { ok: false, skipped: true });
      return true;
    }
    const body = await readJson(req);
    getDb()
      .prepare("INSERT OR IGNORE INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(crypto.randomUUID(), user.id, body.endpoint || "", body.keys?.p256dh || "", body.keys?.auth || "", nowIso());
    json(res, 200, { ok: true });
    return true;
  }

  json(res, 404, { error: "Not found" });
  return true;
}

async function optionalPremiumUser(req) {
  try {
    return await requireUser(req);
  } catch {
    return null;
  }
}

function nextSponsorFrom(sponsors) {
  const db = getDb();
  const rotation = db.prepare("SELECT next_index FROM sponsor_rotation WHERE id = 1").get();
  const index = (rotation?.next_index || 0) % sponsors.length;
  db.prepare("UPDATE sponsor_rotation SET next_index = ? WHERE id = 1").run(index + 1);
  return sponsors[index];
}

function publicSponsor(sponsor) {
  return {
    id: sponsor.id,
    title: sponsor.title,
    kind: sponsor.kind,
    image_url: sponsor.image_url || "",
    media_url: sponsor.media_url || "",
    youtube_id: sponsor.youtube_id || "",
    link_url: sponsor.link_url || "",
  };
}

async function sendWelcomeEmail(user, site = "") {
  const provider = flags().email_provider;
  if (provider === "none") {
    console.log("Welcome email skipped");
    return;
  }
  if (!user.email || user.welcome_email_sent_at) return;
  const subject = "Welcome to CCC Meiran Central Parish";
  const base = String(site || process.env.PUBLIC_APP_URL || "").trim().replace(/\/$/, "");
  const text = base
    ? `Welcome to CCC Meiran Central Parish. We are glad you are here. ${base}`
    : "Welcome to CCC Meiran Central Parish. We are glad you are here.";
  if (provider === "resend" && process.env.EMAIL_API_KEY && process.env.EMAIL_FROM) {
    await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.EMAIL_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM,
        to: user.email,
        subject,
        text,
        html: `<div style="background:#F2F6FF;color:#0B1B3F;padding:24px"><h1 style="color:#0B3D91">${subject}</h1><p>${text}</p></div>`,
      }),
    });
  }
  getDb().prepare("UPDATE users SET welcome_email_sent_at = ? WHERE id = ?").run(nowIso(), user.id);
}

export function notify(userId, type, body) {
  if (!userId) return;
  getDb()
    .prepare("INSERT INTO notifications (id, user_id, type, body, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(crypto.randomUUID(), userId, type, body, nowIso());
  sendPush(userId, type, body).catch(() => {});
}

export function notifyActivity({ userId, actor, type, targetType, targetId, postId }) {
  if (!userId || !actor?.id || userId === actor.id) return;
  const actorName = actor.display_name || "A member";
  const now = nowIso();
  if (type === "reply") {
    getDb()
      .prepare(
        `INSERT INTO notifications (id, user_id, type, body, actor_id, target_type, target_id, count, latest_actor_names, created_at)
         VALUES (?, ?, 'reply', ?, ?, ?, ?, 1, ?, ?)`
      )
      .run(crypto.randomUUID(), userId, `${actorName} replied to your post`, actor.id, targetType, targetId, actorName, now);
    sendPush(userId, "replied", `${actorName} replied to your post`).catch(() => {});
    return;
  }
  const existing = getDb()
    .prepare(
      `SELECT id, count FROM notifications
       WHERE user_id = ? AND type = ? AND target_type = ? AND target_id = ? AND read_at IS NULL
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(userId, type, targetType, targetId);
  if (existing) {
    getDb()
      .prepare("UPDATE notifications SET count = ?, actor_id = ?, latest_actor_names = ?, created_at = ? WHERE id = ?")
      .run(Number(existing.count || 1) + 1, actor.id, actorName, now, existing.id);
  } else {
    getDb()
      .prepare(
        `INSERT INTO notifications (id, user_id, type, body, actor_id, target_type, target_id, count, latest_actor_names, created_at)
         VALUES (?, ?, ?, '', ?, ?, ?, 1, ?, ?)`
      )
      .run(crypto.randomUUID(), userId, type, actor.id, targetType, targetId, actorName, now);
  }
  const pushType = type === "love" ? "loved" : "liked";
  sendPush(userId, pushType, notificationText({ type, target_type: targetType, count: (existing?.count || 0) + 1, latest_actor_names: actorName })).catch(() => {});
}

export function notifyMembers(type, body) {
  const members = getDb().prepare("SELECT id FROM users WHERE deleted_at IS NULL AND suspended_at IS NULL").all();
  for (const member of members) notify(member.id, type, body);
}

async function sendPush(userId, type, body) {
  if (!flags().push_enabled) return;
  const settings = getDb().prepare("SELECT * FROM push_settings WHERE user_id = ?").get(userId);
  const key = type === "loved" || type === "liked" || type === "replied" || type === "admin_media" || type === "daily_commit" || type === "birthday" ? type : null;
  if (!key || !settings?.[key]) return;
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT;
  if (!publicKey || !privateKey || !subject) return;
  let webpush;
  try {
    webpush = await import("web-push");
  } catch {
    console.log("Push skipped: web-push is not installed");
    return;
  }
  webpush.setVapidDetails(subject, publicKey, privateKey);
  const rows = getDb().prepare("SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?").all(userId);
  for (const row of rows) {
    try {
      await webpush.sendNotification(
        { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
        JSON.stringify({ title: "CCC Meiran Central Parish", body })
      );
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 410) {
        getDb().prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").run(row.endpoint);
      }
    }
  }
}
