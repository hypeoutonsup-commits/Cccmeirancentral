import crypto from "node:crypto";
import { getDb, withTransaction } from "./db.js";
import { verifyIdToken } from "./auth-verify.js";
import {
  LIMITS,
  allowedType,
  deleteMedia,
  isPublicMediaUrl,
  normalizeContentType,
  readObjectBytes,
  runStorageCheck,
  storageProvider,
  typeFromFilename,
  uploadMedia,
} from "./storage.js";
import { SAFETY_MESSAGE, inspectName, inspectUpload } from "./file-safety.js";
import {
  birthdayMatches,
  blockedIds,
  flags,
  handlePart2,
  isPremium,
  notifyActivity,
  notifyMembers,
  requireTerms,
  uploadAllowance,
} from "./part2.js";
import { activatePermissions, hasPermission, isMasterUser, isStaff, permissionsFor, requirePermission } from "./permissions.js";
import { contestWins, handleGame, seedGame, winnerBadge } from "./game.js";
import { ENGINE_PUBLIC_GET, ENGINE_PUBLIC_POST, handleEngine } from "./game-engine.js";
import { handleJourneys } from "./journeys.js";
import { handleTeams } from "./teams.js";
import { personalGameProgress } from "./offline-game.js";
import { constitutionSummary, handleWorldwide, seedWorldwide } from "./worldwide.js";
import { handlePrayer } from "./prayer.js";
import { handleManualPayments } from "./manual-payments.js";
import { attachTimeHeaders, handleOfflineDaily, recordOnlineCommit, trackAuthenticated } from "./offline-daily.js";
import { handleSponsorship } from "./sponsorship.js";
import { handleReadings } from "./readings-api.js";
import { handleBibleCross } from "./bible-cross.js";
import { handlePostActivity, showActivityCounts, viewCount } from "./post-activity.js";
import { publicAppUrl } from "./public-url.js";
import { canStartNewDay, nextMidnightIso, nextStreak } from "./calendar.js";
import { handleCourses, syncConstitutionCourse } from "./courses.js";
import { discoverySettings } from "./most-loved.js";
import { publicBrand } from "./brand.js";
import {
  accountStateError,
  authorHiddenFromMembers,
  lookupAccount,
  needsRestore,
  needsSignup,
  reopenExpiredAccount,
  withinRestoreWindow,
} from "./account-state.js";
import { replayRequest } from "./request-replay.js";
import { createYoutubePost, handleDiscovery } from "./discovery.js";
import { handleBackups } from "./backups-api.js";
import { handleGifts, noteMemberRequest, photoOf } from "./gifts-api.js";
import { handleCupOrganiser, isCupOrganiser, listCupOrganisers } from "./cup-organiser.js";
import { largePhoto } from "./gifts.js";
import { refreshMostLovedForPost } from "./most-loved.js";
import { isVideoId, youtubeVideoId } from "./youtube-links.js";

const COOLDOWN_HOURS = 24;
const STREAK_GRACE_HOURS = 48;
const REPORT_HIDE_THRESHOLD = 10;
const REPORT_ALERT_THRESHOLD = 3;
const REPORT_MIN_ACCOUNT_AGE_HOURS = 24;
const CONTACT_COOLDOWN_MS = 60 * 1000;
const POST_LIMIT_PER_HOUR = 10;
const FEATURED_CACHE_MS = 5 * 60 * 1000;

let featuredCache = { at: 0, value: null };

function nowIso() {
  return new Date().toISOString();
}

function hoursBetween(later, earlier) {
  return (new Date(later).getTime() - new Date(earlier).getTime()) / 36e5;
}

function json(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(payload);
}

function readBody(req, limit = 1_000_000) {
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
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(Object.assign(new Error("Invalid JSON"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function masterEmail() {
  return String(process.env.MASTER_ADMIN_EMAIL || "").trim().toLowerCase();
}

function roleOf(user) {
  if (isMasterUser(user)) return "master_admin";
  if (user?.role === "admin" || isStaff(user)) return "admin";
  return "member";
}

function isAdminRole(role) {
  return role === "admin" || role === "master_admin";
}

function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    display_name: row.display_name || "Member",
    photo_url: photoOf(row),
    role: roleOf(row),
  };
}

function ensureUser(identity) {
  const db = getDb();
  const existing = db.prepare("SELECT * FROM users WHERE id = ?").get(identity.uid);
  if (existing) {
    if (needsRestore(existing)) throw accountStateError("restore");
    if (existing.deleted_at) {
      if (flags().auth_signup_flow_enabled) throw accountStateError("signup");
      const error = new Error("Please login");
      error.status = 401;
      throw error;
    }
    if (existing.suspended_at) {
      const error = new Error("This account is suspended");
      error.status = 403;
      throw error;
    }
    if (!existing.onboarding_completed_at || !flags().auth_signup_flow_enabled) {
      db.prepare("UPDATE users SET email = ?, display_name = ?, photo_url = ? WHERE id = ?").run(
        identity.email || existing.email,
        identity.name || existing.display_name,
        identity.picture || existing.photo_url,
        identity.uid
      );
    }
    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(identity.uid);
    activatePermissions(user);
    return db.prepare("SELECT * FROM users WHERE id = ?").get(identity.uid);
  }
  if (flags().auth_signup_flow_enabled) throw accountStateError("signup");
  db.prepare(
    `INSERT INTO users (id, email, display_name, photo_url, role, created_at)
     VALUES (?, ?, ?, ?, 'member', ?)`
  ).run(identity.uid, identity.email || "", identity.name || "", identity.picture || "", nowIso());
  const created = db.prepare("SELECT * FROM users WHERE id = ?").get(identity.uid);
  activatePermissions(created);
  return db.prepare("SELECT * FROM users WHERE id = ?").get(identity.uid);
}

async function requireUser(req) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) {
    const error = new Error("Please login");
    error.status = 401;
    throw error;
  }
  const identity = await verifyIdToken(token);
  const user = ensureUser(identity);
  trackAuthenticated(req, user);
  noteMemberRequest(user);
  return user;
}

function requireAdmin(user) {
  if (!isStaff(user) && !isAdminRole(roleOf(user))) {
    const error = new Error("Admin only");
    error.status = 403;
    throw error;
  }
}

function requireMaster(user) {
  if (roleOf(user) !== "master_admin") {
    const error = new Error("Master admin only");
    error.status = 403;
    throw error;
  }
}

function audit(actorId, action, target) {
  getDb()
    .prepare("INSERT INTO audit_log (id, actor_id, action, target, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(crypto.randomUUID(), actorId, action, target || "", nowIso());
}

function reactionCounts(targetType, targetId) {
  const rows = getDb()
    .prepare(
      "SELECT kind, COUNT(*) AS count FROM reactions WHERE target_type = ? AND target_id = ? GROUP BY kind"
    )
    .all(targetType, targetId);
  const counts = { love: 0, like: 0 };
  for (const row of rows) counts[row.kind] = row.count;
  return counts;
}

function viewerReactions(userId, targetType, targetId) {
  if (!userId) return { love: false, like: false };
  const rows = getDb()
    .prepare("SELECT kind FROM reactions WHERE user_id = ? AND target_type = ? AND target_id = ?")
    .all(userId, targetType, targetId);
  return {
    love: rows.some((row) => row.kind === "love"),
    like: rows.some((row) => row.kind === "like"),
  };
}

function canSeeHidden(viewer) {
  return viewer && (roleOf(viewer) === "master_admin" || hasPermission(viewer, "reports"));
}

function authorRole(authorId) {
  const author = getDb().prepare("SELECT * FROM users WHERE id = ?").get(authorId);
  return roleOf(author || {});
}

function protectedMedia(row, field) {
  if (!row?.[field]) return "";
  if (field === "thumb_url") return `/media/${row.id}/thumb`;
  return `/media/${row.id}/view`;
}

function authorRow(authorId) {
  return getDb().prepare("SELECT id, deleted_at, purged_at, suspended_at, premium_until, avatar_url, photo_url, birth_month, birth_day, birthday_share_consent, birthday_decor_off FROM users WHERE id = ?").get(authorId) || null;
}

function serializePost(row, viewer) {
  const counts = reactionCounts("post", row.id);
  const mine = viewerReactions(viewer?.id, "post", row.id);
  const replies = getDb()
    .prepare("SELECT COUNT(*) AS count FROM replies WHERE post_id = ? AND status = 'visible'")
    .get(row.id).count;
  return {
    id: row.id,
    author_id: row.author_id,
    author_name: row.author_name || "Member",
    author_photo: photoOf(getDb().prepare("SELECT avatar_thumb_url, avatar_url, photo_url FROM users WHERE id = ?").get(row.author_id) || {}) || row.author_photo || "",
    author_photo_large: largePhoto(getDb().prepare("SELECT avatar_url, photo_url FROM users WHERE id = ?").get(row.author_id) || {}) || row.author_photo || "",
    author_role: authorRole(row.author_id),
    category: row.category,
    title: row.title || "",
    body: row.body || "",
    media_type: row.media_type,
    content_type: row.content_type || "",
    hymn_number: row.hymn_number || "",
    media_url: row.youtube_id ? "" : protectedMedia(row, "media_url"),
    thumb_url: protectedMedia(row, "thumb_url"),
    youtube_id: row.youtube_id || "",
    status: row.status,
    created_at: row.created_at,
    loves: counts.love,
    likes: counts.like,
    replies,
    views: viewCount(row.id),
    loved: mine.love,
    liked: mine.like,
    can_report: !isAdminRole(authorRole(row.author_id)),
    premium: isPremium(getDb().prepare("SELECT premium_until, deleted_at FROM users WHERE id = ?").get(row.author_id) || {}),
    birthday_today: (() => {
      const author = getDb().prepare("SELECT birth_month, birth_day, birthday_share_consent, birthday_decor_off, deleted_at FROM users WHERE id = ?").get(row.author_id);
      return Boolean(author && author.birthday_share_consent && !author.birthday_decor_off && !author.deleted_at && birthdayMatches(author));
    })(),
    winner_badge: winnerBadge(row.author_id),
    can_download: Boolean(viewer) && Boolean(row.media_url) && !row.youtube_id && (isAdminRole(authorRole(row.author_id)) || viewer?.id === row.author_id),
  };
}

function dailyStatus(user) {
  const serverNow = nowIso();
  if (!user.last_commit_at) {
    return {
      streak_current: user.streak_current,
      streak_longest: user.streak_longest,
      total_commits: user.total_commits,
      can_commit: true,
      next_available_at: null,
      server_now: serverNow,
    };
  }
  const can = canStartNewDay(user.last_commit_at, new Date(serverNow));
  return {
    streak_current: user.streak_current,
    streak_longest: user.streak_longest,
    total_commits: user.total_commits,
    can_commit: can,
    next_available_at: can ? null : nextMidnightIso(new Date(serverNow)),
    server_now: serverNow,
  };
}

function commitDaily(userId) {
  return withTransaction((db) => {
    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(userId);
    const serverNow = nowIso();
    if (user.last_commit_at && !canStartNewDay(user.last_commit_at, new Date(serverNow))) {
      const next = nextMidnightIso(new Date(serverNow));
      const error = new Error("Daily Commit is locked");
      error.status = 409;
      error.body = { next_available_at: next, server_now: serverNow, ...dailyStatus(user) };
      throw error;
    }
    const streak = nextStreak(user.streak_current, user.last_commit_at, new Date(serverNow));
    const longest = Math.max(user.streak_longest, streak);
    const total = user.total_commits + 1;
    db.prepare(
      `UPDATE users
       SET streak_current = ?, streak_longest = ?, total_commits = ?, last_commit_at = ?
       WHERE id = ?`
    ).run(streak, longest, total, serverNow, userId);
    recordOnlineCommit(db, user, serverNow);
    return dailyStatus(db.prepare("SELECT * FROM users WHERE id = ?").get(userId));
  });
}

function featuredPayload() {
  if (featuredCache.value && Date.now() - featuredCache.at < FEATURED_CACHE_MS) return featuredCache.value;
  const since = new Date(Date.now() - 24 * 36e5).toISOString();
  const pick = (mediaTypes) => {
    const placeholders = mediaTypes.map(() => "?").join(",");
    return getDb()
      .prepare(
        `SELECT p.*, COUNT(r.id) AS love_count
         FROM posts p
         JOIN reactions r ON r.target_type = 'post' AND r.target_id = p.id AND r.kind = 'love' AND r.created_at >= ?
         WHERE p.status = 'visible' AND p.category = 'general' AND p.media_type IN (${placeholders})
         GROUP BY p.id
         HAVING love_count >= 1
         ORDER BY love_count DESC, p.created_at DESC
         LIMIT 1`
      )
      .get(since, ...mediaTypes);
  };
  const video = pick(["video", "youtube"]);
  const photo = pick(["photo"]);
  const value = {
    video: video ? { ...serializePost(video, null), loves: video.love_count } : null,
    photo: photo ? { ...serializePost(photo, null), loves: photo.love_count } : null,
  };
  featuredCache = { at: Date.now(), value };
  return value;
}

function hideIfNeeded(targetType, targetId) {
  const count = getDb()
    .prepare("SELECT COUNT(*) AS count FROM reports WHERE target_type = ? AND target_id = ?")
    .get(targetType, targetId).count;
  if (count < REPORT_HIDE_THRESHOLD) return count;
  const table = targetType === "reply" ? "replies" : "posts";
  getDb()
    .prepare(`UPDATE ${table} SET status = 'hidden', hidden_at = ?, hidden_reason = ? WHERE id = ? AND status = 'visible'`)
    .run(nowIso(), "Hidden after member reports", targetId);
  return count;
}

function excerptText(value) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > 140 ? `${text.slice(0, 137)}...` : text;
}

function announcementView(row) {
  return {
    id: row.id,
    author_id: row.author_id || row.created_by || "",
    title: row.title,
    body: row.body || "",
    excerpt: excerptText(row.body),
    media_type: row.media_type || "none",
    media_url: row.youtube_id || !row.media_url ? "" : `/media/${row.id}/view`,
    thumb_url: row.thumb_url ? `/media/${row.id}/thumb` : "",
    youtube_id: row.youtube_id || "",
    status: row.status || "visible",
    pinned: Boolean(row.pinned),
    created_at: row.created_at,
    updated_at: row.updated_at || row.created_at,
  };
}

function parseAnnouncement(body, { keepYoutubeId = false } = {}) {
  const title = String(body.title || "").trim();
  const text = String(body.body || "").trim();
  if (!title) return { error: "Title is required", status: 400 };
  if (text.length > 4000) return { error: "Announcements can be at most 4000 characters", status: 400 };
  let mediaType = ["photo", "video", "youtube"].includes(body.media_type) ? body.media_type : "none";
  let youtubeId = "";
  if (body.youtube_url) {
    youtubeId = youtubeIdFrom(body.youtube_url) || "";
    if (!youtubeId) return { error: "Paste a valid YouTube link", status: 400 };
    mediaType = "youtube";
  } else if (keepYoutubeId && mediaType === "youtube") {
    youtubeId = String(body.youtube_id || "");
    if (!isVideoId(youtubeId)) return { error: "Paste a valid YouTube link", status: 400 };
  }
  if ((mediaType === "photo" || mediaType === "video") && storageProvider() === "none") {
    return { error: "Photo and video uploads will be available soon.", status: 503 };
  }
  if ((mediaType === "photo" || mediaType === "video") && !body.media_url) {
    return { error: "Add the uploaded file", status: 400 };
  }
  if (mediaType === "none") {
    return { title, body: text, media_type: "none", media_url: "", thumb_url: "", youtube_id: "" };
  }
  if (mediaType === "youtube") {
    return { title, body: text, media_type: "youtube", media_url: "", thumb_url: "", youtube_id: youtubeId };
  }
  return {
    title,
    body: text,
    media_type: mediaType,
    media_url: String(body.media_url || ""),
    thumb_url: String(body.thumb_url || ""),
    youtube_id: "",
  };
}

function newsFeedItems() {
  const announcements = getDb()
    .prepare("SELECT * FROM announcements WHERE status = 'visible'")
    .all()
    .map((row) => ({
      kind: "announcement",
      ...announcementView(row),
      date: row.created_at,
      event_date: "",
      sort_at: row.created_at,
    }));
  const events = getDb()
    .prepare("SELECT id, title, body, starts_at, created_at, pinned, status FROM events WHERE status = 'visible' OR status IS NULL")
    .all()
    .map((row) => ({
      kind: "event",
      id: row.id,
      title: row.title,
      body: row.body || "",
      excerpt: excerptText(row.body),
      media_type: "none",
      media_url: "",
      thumb_url: "",
      youtube_id: "",
      pinned: Boolean(row.pinned),
      created_at: row.created_at,
      date: row.created_at,
      event_date: row.starts_at || "",
      sort_at: row.created_at,
    }));
  const master = String(process.env.MASTER_ADMIN_EMAIL || "").trim().toLowerCase();
  const posts = getDb()
    .prepare(
      `SELECT posts.* FROM posts
       JOIN users ON users.id = posts.author_id
       WHERE posts.status = 'visible'
         AND (users.deleted_at IS NULL OR users.deleted_at = '')
         AND (users.suspended_at IS NULL OR users.suspended_at = '')
         AND (users.purged_at IS NULL OR posts.created_at > users.purged_at)
         AND (users.role = 'admin' OR lower(COALESCE(users.email, '')) = ?)`
    )
    .all(master)
    .map((row) => ({
      kind: row.category === "video" ? "message" : row.category === "hymn" ? "hymn" : "post",
      id: row.id,
      title: row.title || row.body || (row.category === "video" ? "New Message" : row.category === "hymn" ? "New hymn" : "New community post"),
      body: row.body || "",
      excerpt: excerptText(row.body || ""),
      media_type: row.media_type || "none",
      media_url: row.youtube_id ? "" : protectedMedia(row, "media_url"),
      thumb_url: protectedMedia(row, "thumb_url"),
      youtube_id: row.youtube_id || "",
      pinned: false,
      created_at: row.created_at,
      date: row.created_at,
      event_date: "",
      sort_at: row.created_at,
    }));
  return [...announcements, ...events, ...posts].sort((a, b) => String(b.sort_at).localeCompare(String(a.sort_at)));
}

function publicApi(method, path, url) {
  if (method === "POST" && path === "/api/signup") return true;
  if (method === "GET" && (path === "/api/config" || path === "/api/ping")) return true;
  if (method === "GET" && (path === "/api/bible/passage" || path === "/api/bible/related")) return true;
  if (method === "GET" && path === "/.well-known/assetlinks.json") return true;
  if (method === "POST" && path === "/api/paystack/webhook") return true;
  if (method === "GET" && path === "/api/contests/unsubscribe") return true;
  if (method === "POST" && ["/api/practice/start", "/api/practice/answer", "/api/practice/leave", "/api/game/answer", "/api/game/leave"].includes(path)) return true;
  if (method === "GET" && path === "/api/practice/sponsor") return true;
  if (method === "GET" && ENGINE_PUBLIC_GET.includes(path)) return true;
  if (method === "GET" && (path === "/api/teams" || path === "/api/teams/standings" || /^\/api\/teams\/[a-zA-Z0-9-]{8,80}$/.test(path))) return true;
  if (method === "POST" && ENGINE_PUBLIC_POST.includes(path)) return true;
  if (method === "GET" && (path === "/api/game/offline-pack" || path === "/api/game/study")) return true;
  if (method === "GET" && (path === "/api/sponsors/strip" || path === "/api/sponsorship")) return true;
  if (method === "GET" && path.startsWith("/media/") && path.includes("/file") && url.searchParams.get("token")) return true;
  if ((method === "GET" || method === "HEAD") && path.startsWith("/media/") && path.endsWith("/stream") && url.searchParams.get("ticket")) return true;
  return false;
}

function youtubeIdFrom(link) {
  return youtubeVideoId(link);
}

async function optionalUser(req) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) return null;
  try {
    return await requireUser(req);
  } catch {
    return null;
  }
}

export async function handleApi(req, res) {
  const url = new URL(req.url, "http://127.0.0.1");
  const path = url.pathname;
  const method = req.method || "GET";

  try {
    attachTimeHeaders(req, res);
    if (publicApi(method, path, url) && String(req.headers.authorization || "").startsWith("Bearer ")) {
      await optionalUser(req);
    }
    publicAppUrl(req);
    if (method === "GET" && path === "/api/ping") return json(res, 200, { ok: true });
    if (method === "GET" && path === "/api/config") {
      return json(res, 200, {
        storage_provider: storageProvider(),
        uploads_enabled: storageProvider() !== "none",
        upload_message:
          storageProvider() === "none" ? "Photo and video uploads will be available soon." : "",
        ...flags(),
        public_app_url: publicAppUrl(req),
        android_app_url: discoverySettings().android_app_url || "",
        ...publicBrand(discoverySettings()),
        show_activity_counts: showActivityCounts(),
      });
    }

    if (method === "GET" && path === "/api/me") {
      const header = req.headers.authorization || "";
      const token = header.startsWith("Bearer ") ? header.slice(7) : "";
      if (!token) return json(res, 401, { error: "Please login" });
      const identity = await verifyIdToken(token);
      const existing = lookupAccount(identity.uid);
      if (flags().auth_signup_flow_enabled && needsRestore(existing)) {
        return json(res, 200, { restore_available: true, deleted_at: existing.deleted_at });
      }
      if (flags().auth_signup_flow_enabled && needsSignup(existing)) {
        return json(res, 200, { needs_signup: true });
      }
    }
    if (method === "POST" && path === "/api/account/restore") {
      const header = req.headers.authorization || "";
      const token = header.startsWith("Bearer ") ? header.slice(7) : "";
      if (!token) return json(res, 401, { error: "Please login" });
      const identity = await verifyIdToken(token);
      const existing = lookupAccount(identity.uid);
      if (!existing || !needsRestore(existing)) return json(res, 409, { error: "This account cannot be restored." });
      getDb().prepare("UPDATE users SET deleted_at = NULL WHERE id = ?").run(existing.id);
      getDb().prepare("INSERT INTO audit_log (id, actor_id, action, target, created_at) VALUES (?, ?, ?, ?, ?)")
        .run(crypto.randomUUID(), existing.id, "restore_account", existing.id, new Date().toISOString());
      return json(res, 200, { ok: true, restored: true });
    }
    if (!publicApi(method, path, url)) await requireUser(req);
    if (await replayRequest(req, res, path)) return;

    if (await handleOfflineDaily(req, res, { requireUser, readBody, dailyStatus })) return;
    if (await handleReadings(req, res, { requireUser, readBody })) return;
    if (await handleBibleCross(req, res, { requireUser, isMaster: (user) => roleOf(user) === "master_admin" })) return;
    if (await handleSponsorship(req, res, { requireUser, optionalUser, readBody, isPremium })) return;
    if (await handleManualPayments(req, res, { requireUser, readBody })) return;
    if (await handleDiscovery(req, res, { requireUser, readBody, serializePost })) return;
    if (await handleBackups(req, res, { requireUser })) return;
    if (await handleGifts(req, res, { requireUser, readBody })) return;

    seedGame();
    if (path.startsWith("/api/worldwide") || path.startsWith("/api/constitution") || path.startsWith("/api/admin/worldwide") || path.startsWith("/api/courses") || path.startsWith("/api/admin/courses")) {
      await seedWorldwide();
      syncConstitutionCourse();
    }
    if (await handleJourneys(req, res, { requireUser })) return;
    if (await handleTeams(req, res, { requireUser, optionalUser })) return;
    if (await handleCupOrganiser(req, res, { requireUser, readBody, json })) return;
    if (await handleEngine(req, res)) return;
    if (await handleGame(req, res)) return;
    if (await handleWorldwide(req, res)) return;
    if (await handleCourses(req, res, { requireUser, readBody })) return;
    if (await handlePart2(req, res)) return;
    if (await handlePrayer(req, res, { requireUser, readBody })) return;

    if (method === "GET" && path === "/api/me") {
      const user = await requireUser(req);
      return json(res, 200, {
        id: user.id,
        display_name: user.display_name || "Member",
        photo_url: photoOf(user),
        photo_large: largePhoto(user) || user.photo_url || "",
        role: roleOf(user),
        permissions: permissionsFor(user),
        cup_organiser: isCupOrganiser(user),
        premium: isPremium(user),
        premium_until: user.premium_until || null,
        gift_until: user.gift_until || null,
        premium_since: user.premium_since || null,
        terms_accepted: Boolean(user.terms_accepted_at),
        onboarding_completed: Boolean(user.onboarding_completed_at),
        welcome_tour_seen: Boolean(user.welcome_tour_seen_at),
        first_name: String(user.display_name || "").trim().split(/\s+/)[0] || "",
        birthday_decor_off: Boolean(user.birthday_decor_off),
        birthday_today: Boolean(user.birthday_share_consent && !user.birthday_decor_off && birthdayMatches(user)),
      });
    }

    if (method === "POST" && path === "/api/welcome-tour") {
      const user = await requireUser(req);
      if (!user.welcome_tour_seen_at) {
        getDb().prepare("UPDATE users SET welcome_tour_seen_at = ? WHERE id = ?").run(new Date().toISOString(), user.id);
      }
      return json(res, 200, { ok: true, welcome_tour_seen: true });
    }

    if (method === "GET" && path === "/daily-commit/status") {
      const user = await requireUser(req);
      return json(res, 200, dailyStatus(user));
    }

    if (method === "POST" && path === "/daily-commit") {
      const user = await requireUser(req);
      return json(res, 200, commitDaily(user.id));
    }

    if (method === "POST" && path === "/api/contact") {
      const user = await requireUser(req);
      const body = await readBody(req);
      const subject = String(body.subject || "").trim();
      const message = String(body.message || "").trim();
      if (!subject || !message) return json(res, 400, { error: "Subject and message are required" });
      if (subject.length > 120 || message.length > 2000) return json(res, 400, { error: "Message is too long" });
      if (user.last_contact_at && Date.now() - new Date(user.last_contact_at).getTime() < CONTACT_COOLDOWN_MS) {
        const next = new Date(new Date(user.last_contact_at).getTime() + CONTACT_COOLDOWN_MS).toISOString();
        return json(res, 409, { error: "Please wait before sending another message", next_available_at: next });
      }
      const id = crypto.randomUUID();
      const created = nowIso();
      getDb()
        .prepare("INSERT INTO contact_messages (id, user_id, subject, message, created_at) VALUES (?, ?, ?, ?, ?)")
        .run(id, user.id, subject, message, created);
      getDb().prepare("UPDATE users SET last_contact_at = ? WHERE id = ?").run(created, user.id);
      return json(res, 200, { ok: true, message: "Message sent successfully!" });
    }

    if (method === "GET" && path === "/api/contact/replies") {
      const user = await requireUser(req);
      const replies = getDb()
        .prepare(
          `SELECT contact_replies.id, contact_replies.body, contact_replies.created_at, contact_messages.subject
           FROM contact_replies
           JOIN contact_messages ON contact_messages.id = contact_replies.message_id
           WHERE contact_replies.user_id = ?
           ORDER BY contact_replies.created_at DESC`
        )
        .all(user.id);
      return json(res, 200, { replies });
    }

    if (method === "GET" && path === "/api/profile") {
      const user = await requireUser(req);
      const status = dailyStatus(user);
      const personal = personalGameProgress(user);
      return json(res, 200, {
        display_name: user.display_name || "Member",
        photo_url: photoOf(user),
        photo_large: largePhoto(user) || user.photo_url || "",
        role: roleOf(user),
        premium: isPremium(user),
        premium_until: user.premium_until || null,
        gift_until: user.gift_until || null,
        premium_since: user.premium_since || null,
        profile_banner: user.profile_banner || "blue-700",
        pinned_post_id: user.pinned_post_id || "",
        birth_month: user.birth_month || null,
        birth_day: user.birth_day || null,
        birthday_share_consent: Boolean(user.birthday_share_consent),
        birthday_decor_off: Boolean(user.birthday_decor_off),
        terms_accepted: Boolean(user.terms_accepted_at),
        streak_current: status.streak_current,
        streak_longest: status.streak_longest,
        total_commits: status.total_commits,
        practice_best: personal.practice_best,
        practice_level: personal.practice_level,
        practice_score: personal.practice_score,
        rank: personal.rank,
        achievements: personal.achievements,
        practice_streak: personal.practice_streak,
        practice_longest_streak: personal.practice_longest_streak,
        personal_streak: personal.streak_current,
        personal_longest_streak: personal.streak_longest,
        offline_practice_runs: personal.offline_runs,
        email_contests: user.email_contests !== 0,
        premium_wall_opt_in: Boolean(user.premium_wall_opt_in),
        winner_badge: winnerBadge(user.id),
        contest_wins: contestWins(user.id),
        ...constitutionSummary(user.id),
      });
    }

    if (method === "POST" && path === "/api/practice-score") {
      await requireUser(req);
      return json(res, 410, { error: "Practice scores are saved by the game server" });
    }

    if (method === "POST" && path === "/api/account/contest-email") {
      const user = await requireUser(req);
      const body = await readBody(req);
      getDb().prepare("UPDATE users SET email_contests = ? WHERE id = ?").run(body.email_contests ? 1 : 0, user.id);
      return json(res, 200, { ok: true });
    }

    if (await handlePostActivity(req, res, {
      requireUser,
      optionalUser,
      authorHidden: authorHiddenFromMembers,
      authorRow,
      serializePost,
      blockedIds,
    })) return;

    if (method === "GET" && path === "/api/posts") {
      const viewer = await optionalUser(req);
      const limit = Math.min(Number(url.searchParams.get("limit") || 10), 20);
      const before = url.searchParams.get("before");
      const since = url.searchParams.get("since");
      const category = url.searchParams.get("category");
      const ids = String(url.searchParams.get("ids") || "")
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean)
        .slice(0, 20);
      const clauses = [];
      const params = [];
      if (!canSeeHidden(viewer)) clauses.push("status = 'visible'");
      else clauses.push("status != 'deleted'");
      if (category) {
        clauses.push("category = ?");
        params.push(category);
      }
      if (before) {
        clauses.push("created_at < ?");
        params.push(before);
      }
      if (since) {
        clauses.push("created_at > ?");
        params.push(since);
      }
      const blocked = blockedIds(viewer?.id);
      const rows = getDb()
        .prepare(`SELECT * FROM posts WHERE ${clauses.join(" AND ")} ORDER BY created_at DESC LIMIT ?`)
        .all(...params, since ? Math.min(limit, 20) : limit)
        .filter((row) => !blocked.has(row.author_id) && !authorHiddenFromMembers(authorRow(row.author_id), row.created_at));
      const updates = ids.length
        ? getDb()
            .prepare(`SELECT * FROM posts WHERE id IN (${ids.map(() => "?").join(",")}) AND status != 'deleted'`)
            .all(...ids)
            .filter((row) => !blocked.has(row.author_id) && !authorHiddenFromMembers(authorRow(row.author_id), row.created_at))
            .map((row) => serializePost(row, viewer))
        : [];
      return json(res, 200, {
        posts: rows.map((row) => serializePost(row, viewer)),
        updates,
        next_before: rows.length === limit ? rows[rows.length - 1].created_at : null,
        server_now: nowIso(),
      });
    }

    if (method === "GET" && path.startsWith("/api/posts/")) {
      const id = path.slice("/api/posts/".length);
      const viewer = await optionalUser(req);
      const row = getDb().prepare("SELECT * FROM posts WHERE id = ?").get(id);
      if (!row || row.status === "deleted" || (row.status !== "visible" && !canSeeHidden(viewer))) {
        return json(res, 404, { error: "Post not found" });
      }
      if (blockedIds(viewer?.id).has(row.author_id)) return json(res, 404, { error: "Post not found" });
      const hiddenAuthor = authorHiddenFromMembers(authorRow(row.author_id), row.created_at);
      const replies = getDb()
        .prepare(
          `SELECT * FROM replies WHERE post_id = ? AND ${canSeeHidden(viewer) ? "status != 'deleted'" : "status = 'visible'"} ORDER BY created_at ASC`
        )
        .all(id)
        .filter((reply) => !blockedIds(viewer?.id).has(reply.author_id) && !authorHiddenFromMembers(authorRow(reply.author_id), reply.created_at))
        .map((reply) => {
          const counts = reactionCounts("reply", reply.id);
          const mine = viewerReactions(viewer?.id, "reply", reply.id);
          return {
            id: reply.id,
            post_id: reply.post_id,
            author_id: reply.author_id,
            author_name: reply.author_name || "Member",
            author_photo: photoOf(getDb().prepare("SELECT avatar_thumb_url, avatar_url, photo_url FROM users WHERE id = ?").get(reply.author_id) || {}) || reply.author_photo || "",
            author_photo_large: largePhoto(getDb().prepare("SELECT avatar_url, photo_url FROM users WHERE id = ?").get(reply.author_id) || {}) || reply.author_photo || "",
            body: reply.body || "",
            photo_url: reply.photo_url || "",
            status: reply.status,
            created_at: reply.created_at,
            loves: counts.love,
            likes: counts.like,
            loved: mine.love,
            liked: mine.like,
            premium: isPremium(getDb().prepare("SELECT premium_until, deleted_at FROM users WHERE id = ?").get(reply.author_id) || {}),
            can_report: !isAdminRole(authorRole(reply.author_id)),
          };
        });
      if (hiddenAuthor) {
        return json(res, 200, {
          post: {
            id: row.id,
            unavailable: true,
            body: "This post is unavailable",
            title: "",
            author_name: "",
            author_photo: "",
            created_at: row.created_at,
            media_type: "none",
            media_url: "",
            status: row.status,
          },
          replies,
        });
      }
      return json(res, 200, { post: serializePost(row, viewer), replies });
    }

    if (method === "POST" && path === "/api/posts") {
      const user = await requireUser(req);
      requireTerms(user);
      const body = await readBody(req);
      const text = String(body.body || "").trim();
      const category = body.category === "video" || body.category === "hymn" ? body.category : "general";
      if (category === "video") requirePermission(user, "videos");
      if (category === "hymn") requirePermission(user, "hymns");
      if (category === "hymn" || category === "video") {
        if (body.youtube_url || body.media_type === "youtube" || body.youtube_id) {
          const post = createYoutubePost(user, body, category);
          featuredCache = { at: 0, value: null };
          notifyMembers("admin_media", category === "hymn" ? "A new hymn is available" : "A new Message is available");
          return json(res, 201, { post: serializePost(post, user) });
        }
      }
      if (!text && !body.media_url && !body.youtube_id && !body.youtube_url) return json(res, 400, { error: "Write something to post" });
      if (text.length > 1000) return json(res, 400, { error: "Posts can be at most 1000 characters" });
      if (!isStaff(user)) {
        const since = new Date(Date.now() - 36e5).toISOString();
        const recent = getDb()
          .prepare("SELECT COUNT(*) AS count FROM post_rate WHERE user_id = ? AND created_at >= ?")
          .get(user.id, since).count;
        if (recent >= POST_LIMIT_PER_HOUR) return json(res, 429, { error: "You can post 10 times per hour" });
      }
      const allowedPostTypes = category === "hymn" ? ["photo", "video", "audio", "document"] : ["photo", "video", "youtube", "audio"];
      const mediaType = body.youtube_url ? "youtube" : allowedPostTypes.includes(body.media_type) ? body.media_type : "none";
      let postYoutubeId = "";
      if (mediaType === "youtube" || body.youtube_id) {
        postYoutubeId = body.youtube_url ? youtubeVideoId(body.youtube_url) : isVideoId(body.youtube_id) ? body.youtube_id : null;
        if (!postYoutubeId || mediaType !== "youtube") return json(res, 400, { error: "Paste a valid YouTube link" });
      }
      if (category === "video" && mediaType !== "audio" && mediaType !== "video") {
        return json(res, 400, { error: "A Message can be audio or video only" });
      }
      if (category === "hymn" && mediaType === "none") {
        return json(res, 400, { error: "Add a file to this hymn" });
      }
      if ((mediaType === "photo" || mediaType === "video" || mediaType === "audio") && !uploadAllowance(user, mediaType).allowed) {
        return json(res, 403, { error: "You have reached this month's upload limit. Premium members receive a bigger allowance." });
      }
      if (mediaType !== "none" && mediaType !== "youtube" && storageProvider() === "none") {
        return json(res, 503, { error: "Photo and video uploads will be available soon." });
      }
      const id = crypto.randomUUID();
      const created = nowIso();
      getDb()
        .prepare(
          `INSERT INTO posts (id, author_id, author_name, author_photo, category, title, body, media_type, media_url, thumb_url, youtube_id, status, created_at, content_type)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'visible', ?, ?)`
        )
        .run(
          id,
          user.id,
          user.display_name || "Member",
          user.photo_url || "",
          category,
          String(body.title || "").slice(0, 200),
          text,
          mediaType,
          body.media_url || "",
          body.thumb_url || "",
          postYoutubeId,
          created,
          String(body.content_type || "").slice(0, 120)
        );
      getDb().prepare("INSERT INTO post_rate (id, user_id, created_at) VALUES (?, ?, ?)").run(crypto.randomUUID(), user.id, created);
      featuredCache = { at: 0, value: null };
      return json(res, 201, { post: serializePost(getDb().prepare("SELECT * FROM posts WHERE id = ?").get(id), user) });
    }

    if (method === "DELETE" && path.startsWith("/api/posts/")) {
      const user = await requireUser(req);
      const id = path.slice("/api/posts/".length);
      const row = getDb().prepare("SELECT * FROM posts WHERE id = ?").get(id);
      if (!row || row.status === "deleted") return json(res, 404, { error: "Post not found" });
      if (row.author_id !== user.id && roleOf(user) !== "master_admin") return json(res, 403, { error: "Not allowed" });
      getDb().prepare("UPDATE posts SET status = 'deleted' WHERE id = ?").run(id);
      refreshMostLovedForPost(id);
      audit(user.id, "delete_post", id);
      return json(res, 200, { ok: true });
    }

    if (method === "POST" && path === "/api/replies") {
      const user = await requireUser(req);
      requireTerms(user);
      const body = await readBody(req);
      const post = getDb().prepare("SELECT * FROM posts WHERE id = ?").get(body.post_id);
      if (!post || post.status !== "visible") return json(res, 404, { error: "Post not found" });
      const text = String(body.body || "").trim();
      if (!text) return json(res, 400, { error: "Write a reply" });
      if (text.length > 1000) return json(res, 400, { error: "Replies can be at most 1000 characters" });
      const id = crypto.randomUUID();
      getDb()
        .prepare(
          `INSERT INTO replies (id, post_id, author_id, author_name, author_photo, body, photo_url, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'visible', ?)`
        )
        .run(id, post.id, user.id, user.display_name || "Member", user.photo_url || "", text, body.photo_url || "", nowIso());
      if (post.author_id !== user.id) {
        notifyActivity({
          userId: post.author_id,
          actor: user,
          type: "reply",
          targetType: "post",
          targetId: post.id,
          postId: post.id,
        });
      }
      return json(res, 201, { id });
    }

    if (method === "DELETE" && path.startsWith("/api/replies/")) {
      const user = await requireUser(req);
      const id = path.slice("/api/replies/".length);
      const reply = getDb().prepare("SELECT * FROM replies WHERE id = ?").get(id);
      if (!reply || reply.status === "deleted") return json(res, 404, { error: "Reply not found" });
      if (reply.author_id !== user.id && roleOf(user) !== "master_admin") return json(res, 403, { error: "Not allowed" });
      getDb().prepare("UPDATE replies SET status = 'deleted' WHERE id = ?").run(id);
      audit(user.id, "delete_reply", id);
      return json(res, 200, { ok: true });
    }

    if (method === "POST" && path === "/api/reactions") {
      const user = await requireUser(req);
      const body = await readBody(req);
      const targetType = body.target_type === "reply" ? "reply" : "post";
      const kind = body.kind === "like" ? "like" : body.kind === "love" ? "love" : null;
      if (!kind || !body.target_id) return json(res, 400, { error: "Invalid reaction" });
      const existing = getDb()
        .prepare("SELECT id FROM reactions WHERE user_id = ? AND target_type = ? AND target_id = ? AND kind = ?")
        .get(user.id, targetType, body.target_id, kind);
      if (existing) {
        getDb().prepare("DELETE FROM reactions WHERE id = ?").run(existing.id);
      } else {
        getDb()
          .prepare("INSERT INTO reactions (id, user_id, target_type, target_id, kind, created_at) VALUES (?, ?, ?, ?, ?, ?)")
          .run(crypto.randomUUID(), user.id, targetType, body.target_id, kind, nowIso());
        const target = targetType === "reply"
          ? getDb().prepare("SELECT author_id, post_id FROM replies WHERE id = ?").get(body.target_id)
          : getDb().prepare("SELECT author_id, id AS post_id FROM posts WHERE id = ?").get(body.target_id);
        if (target && target.author_id !== user.id) {
          notifyActivity({
            userId: target.author_id,
            actor: user,
            type: kind === "love" ? "love" : "amen",
            targetType,
            targetId: body.target_id,
            postId: target.post_id,
          });
        }
      }
      featuredCache = { at: 0, value: null };
      if (kind === "love" && targetType === "post") refreshMostLovedForPost(body.target_id);
      const counts = reactionCounts(targetType, body.target_id);
      const mine = viewerReactions(user.id, targetType, body.target_id);
      return json(res, 200, { loves: counts.love, likes: counts.like, loved: mine.love, liked: mine.like });
    }

    if (method === "POST" && path === "/api/reports") {
      const user = await requireUser(req);
      const body = await readBody(req);
      const targetType = body.target_type === "reply" ? "reply" : "post";
      const targetId = String(body.target_id || "");
      const table = targetType === "reply" ? "replies" : "posts";
      const target = getDb().prepare(`SELECT * FROM ${table} WHERE id = ?`).get(targetId);
      if (!target || target.status !== "visible") return json(res, 404, { error: "Not found" });
      if (isAdminRole(authorRole(target.author_id))) return json(res, 403, { error: "This post cannot be reported" });
      if (hoursBetween(nowIso(), user.created_at) < REPORT_MIN_ACCOUNT_AGE_HOURS) {
        return json(res, 403, { error: "New accounts cannot report yet" });
      }
      try {
        getDb()
          .prepare("INSERT INTO reports (id, user_id, target_type, target_id, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)")
          .run(crypto.randomUUID(), user.id, targetType, targetId, String(body.reason || "Reported").slice(0, 300), nowIso());
      } catch {
        return json(res, 409, { error: "Already reported" });
      }
      const count = hideIfNeeded(targetType, targetId);
      if (targetType === "post") refreshMostLovedForPost(targetId);
      return json(res, 200, { ok: true, reports: count, alert: count >= REPORT_ALERT_THRESHOLD });
    }

    if (method === "GET" && path === "/api/featured") {
      return json(res, 200, featuredPayload());
    }

    if (method === "POST" && path === "/api/media/presign") {
      const user = await requireUser(req);
      const body = await readBody(req);
      const filename = String(body.filename || "");
      let kind = body.kind;
      if (filename) {
        try {
          const named = inspectName(filename);
          if (kind && kind !== named.kind) {
            audit(user.id, "blocked_upload", user.id);
            return json(res, 400, { error: SAFETY_MESSAGE });
          }
          kind = named.kind;
        } catch (error) {
          if (error.blocked) {
            audit(user.id, "blocked_upload", user.id);
            return json(res, 400, { error: SAFETY_MESSAGE });
          }
          throw error;
        }
      }
      if (!["photo", "video", "audio", "document"].includes(kind)) return json(res, 400, { error: SAFETY_MESSAGE });
      const contentType = normalizeContentType(body.content_type || (filename ? typeFromFilename(filename) : ""));
      if (!allowedType(kind, contentType)) {
        audit(user.id, "blocked_upload", user.id);
        return json(res, 400, { error: SAFETY_MESSAGE });
      }
      const duration = Number(body.duration);
      if (kind === "video" && Number.isFinite(duration) && duration > 60) return json(res, 400, { error: "Videos can be at most 60 seconds" });
      if (kind === "audio" && Number.isFinite(duration) && duration > 600) return json(res, 400, { error: "Audio can be at most 10 minutes" });
      if (kind === "audio" && Number(body.size) > 20 * 1024 * 1024) return json(res, 400, { error: "Audio can be at most 20 MB" });
      if (kind === "photo" && Number(body.size) > 5 * 1024 * 1024) return json(res, 400, { error: "Photos can be at most 5 MB" });
      if (kind === "video" && Number(body.size) > 50 * 1024 * 1024) return json(res, 400, { error: "Videos can be at most 50 MB" });
      if (kind === "document" && Number(body.size) > 20 * 1024 * 1024) return json(res, 400, { error: "Documents can be at most 20 MB" });
      if ((kind === "photo" || kind === "video" || kind === "audio") && !isAdminRole(roleOf(user))) {
        requireTerms(user);
        const allowance = uploadAllowance(user, kind);
        if (!allowance.allowed) {
          return json(res, 403, { error: "You have reached this month's upload limit. Premium members receive a bigger allowance." });
        }
      }
      if (kind === "document" && !isAdminRole(roleOf(user))) {
        return json(res, 403, { error: "Only an admin can upload this file" });
      }
      const signed = await uploadMedia({ kind, contentType, size: Number(body.size) });
      return json(res, 200, signed);
    }

    if (method === "POST" && path === "/api/media/verify") {
      const user = await requireUser(req);
      const body = await readBody(req);
      const contentType = normalizeContentType(body.content_type);
      const publicUrl = String(body.url || "");
      const filename = String(body.filename || publicUrl.split("/").pop() || "");
      if (!isPublicMediaUrl(publicUrl)) {
        console.error("media verify failed", "public URL is not from this storage");
        return json(res, 400, { error: "Uploaded file could not be confirmed" });
      }
      let bytes = null;
      try {
        bytes = await readObjectBytes(publicUrl);
      } catch {
        bytes = null;
      }
      if (!bytes) {
        console.error("media verify failed", "public URL not reachable");
        return json(res, 400, { error: "Uploaded file could not be read back from storage" });
      }
      try {
        const checked = inspectUpload({ filename, bytes, declaredType: contentType });
        return json(res, 200, { ok: true, content_type: checked.contentType, kind: checked.kind, user_id: user.id });
      } catch (error) {
        await deleteMedia(publicUrl).catch(() => {});
        if (error.blocked || error.message === SAFETY_MESSAGE) {
          audit(user.id, "blocked_upload", user.id);
          return json(res, 400, { error: SAFETY_MESSAGE });
        }
        return json(res, error.status || 400, { error: error.message || SAFETY_MESSAGE });
      }
    }

    if (method === "POST" && path === "/api/media/upload-failure") {
      const user = await requireUser(req);
      const body = await readBody(req);
      const status = Number(body.status) || 0;
      const detail = String(body.detail || "Upload failed").replace(/https?:\/\/\S+/gi, "[url]").slice(0, 180);
      console.error("media upload failed", { user_id: user.id, status, detail });
      return json(res, 200, { ok: true });
    }

    if (method === "GET" && path === "/api/events") {
      const since = url.searchParams.get("since");
      const events = since
        ? getDb().prepare("SELECT id, title, body, starts_at, created_at, pinned, status FROM events WHERE (status = 'visible' OR status IS NULL) AND created_at > ? ORDER BY created_at DESC").all(since)
        : getDb().prepare("SELECT id, title, body, starts_at, created_at, pinned, status FROM events WHERE status = 'visible' OR status IS NULL ORDER BY pinned DESC, created_at DESC").all();
      return json(res, 200, { events, server_now: nowIso() });
    }

    if (method === "GET" && path.startsWith("/api/events/")) {
      const id = decodeURIComponent(path.slice("/api/events/".length));
      const event = getDb().prepare("SELECT id, title, body, starts_at, created_at, pinned, status FROM events WHERE id = ?").get(id);
      if (!event || (event.status && event.status !== "visible")) return json(res, 404, { error: "Event not found" });
      return json(res, 200, { event });
    }

    if (method === "GET" && path === "/api/news") {
      const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit") || 5)));
      const since = url.searchParams.get("since");
      const items = newsFeedItems();
      const fresh = since ? items.filter((item) => String(item.created_at || item.sort_at) > since) : items;
      return json(res, 200, { items: (since ? fresh : items).slice(0, since ? 20 : limit), total: items.length, server_now: nowIso() });
    }

    if (method === "POST" && path === "/api/events") {
      const user = await requireUser(req);
      requirePermission(user, "events");
      const body = await readBody(req);
      const title = String(body.title || "").trim();
      if (!title) return json(res, 400, { error: "Title is required" });
      const id = crypto.randomUUID();
      getDb()
        .prepare("INSERT INTO events (id, title, body, starts_at, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(id, title, String(body.body || ""), body.starts_at || "", user.id, nowIso());
      audit(user.id, "create_event", id);
      return json(res, 201, { id });
    }

    if (method === "GET" && path === "/api/hymns") {
      const hymns = getDb().prepare("SELECT id, title, media_url, created_at FROM hymns ORDER BY created_at DESC").all();
      return json(res, 200, { hymns });
    }

    if (method === "POST" && path === "/api/hymns") {
      const user = await requireUser(req);
      requirePermission(user, "hymns");
      const body = await readBody(req);
      const title = String(body.title || "").trim();
      if (!title) return json(res, 400, { error: "Title is required" });
      const id = crypto.randomUUID();
      getDb()
        .prepare("INSERT INTO hymns (id, title, media_url, created_by, created_at) VALUES (?, ?, ?, ?, ?)")
        .run(id, title, String(body.media_url || ""), user.id, nowIso());
      audit(user.id, "create_hymn", id);
      return json(res, 201, { id });
    }

    if (method === "GET" && path === "/api/needs") {
      const needs = getDb().prepare("SELECT id, title, description, goal, raised, created_at FROM needs ORDER BY created_at DESC").all();
      return json(res, 200, { needs });
    }

    if (method === "POST" && path === "/api/needs") {
      const user = await requireUser(req);
      requirePermission(user, "needs");
      const body = await readBody(req);
      const title = String(body.title || "").trim();
      if (!title) return json(res, 400, { error: "Title is required" });
      const id = crypto.randomUUID();
      getDb()
        .prepare("INSERT INTO needs (id, title, description, goal, raised, created_by, created_at, target_amount, raised_amount, end_date) VALUES (?, ?, ?, ?, 0, ?, ?, ?, 0, ?)")
        .run(id, title, String(body.description || ""), String(body.goal || ""), user.id, nowIso(), Number(body.goal) || 0, body.end_date || "");
      audit(user.id, "create_need", id);
      return json(res, 201, { id });
    }

    if (method === "GET" && path === "/api/announcements") {
      const announcements = getDb()
        .prepare("SELECT * FROM announcements WHERE status = 'visible' ORDER BY pinned DESC, created_at DESC")
        .all()
        .map(announcementView);
      return json(res, 200, { announcements });
    }

    if (method === "GET" && path === "/api/admin/announcements") {
      const user = await requireUser(req);
      requirePermission(user, "announcements");
      const announcements = getDb()
        .prepare("SELECT * FROM announcements ORDER BY pinned DESC, created_at DESC")
        .all()
        .map(announcementView);
      return json(res, 200, { announcements });
    }

    if (method === "GET" && path.startsWith("/api/announcements/")) {
      const id = decodeURIComponent(path.slice("/api/announcements/".length));
      const row = getDb().prepare("SELECT * FROM announcements WHERE id = ?").get(id);
      const viewer = await optionalUser(req);
      if (!row || (row.status !== "visible" && !hasPermission(viewer, "announcements"))) {
        return json(res, 404, { error: "Announcement not found" });
      }
      return json(res, 200, { announcement: announcementView(row) });
    }

    if (method === "POST" && path === "/api/announcements") {
      const user = await requireUser(req);
      requirePermission(user, "announcements");
      const body = await readBody(req);
      const parsed = parseAnnouncement(body);
      if (parsed.error) return json(res, parsed.status, { error: parsed.error });
      const id = crypto.randomUUID();
      const created = nowIso();
      getDb()
        .prepare(
          `INSERT INTO announcements (id, title, body, created_by, created_at, author_id, media_type, media_url, thumb_url, youtube_id, status, pinned, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'visible', ?, ?)`
        )
        .run(id, parsed.title, parsed.body, user.id, created, user.id, parsed.media_type, parsed.media_url, parsed.thumb_url, parsed.youtube_id, body.pinned ? 1 : 0, created);
      audit(user.id, "create_announcement", id);
      return json(res, 201, { id, announcement: announcementView(getDb().prepare("SELECT * FROM announcements WHERE id = ?").get(id)) });
    }

    if (method === "PATCH" && path.startsWith("/api/announcements/")) {
      const user = await requireUser(req);
      requirePermission(user, "announcements");
      const id = decodeURIComponent(path.slice("/api/announcements/".length));
      const row = getDb().prepare("SELECT * FROM announcements WHERE id = ?").get(id);
      if (!row) return json(res, 404, { error: "Announcement not found" });
      const body = await readBody(req);
      if (String(body.media_url || "").startsWith("/media/")) body.media_url = row.media_url;
      if (String(body.thumb_url || "").startsWith("/media/")) body.thumb_url = row.thumb_url;
      const next = {
        title: body.title === undefined ? row.title : body.title,
        body: body.body === undefined ? row.body : body.body,
        media_type: body.media_type === undefined ? row.media_type : body.media_type,
        media_url: body.media_url === undefined ? row.media_url : body.media_url,
        thumb_url: body.thumb_url === undefined ? row.thumb_url : body.thumb_url,
        youtube_url: body.youtube_url,
        youtube_id: body.youtube_id === undefined ? row.youtube_id : body.youtube_id,
      };
      const parsed = parseAnnouncement(next, { keepYoutubeId: body.youtube_url === undefined });
      if (parsed.error) return json(res, parsed.status, { error: parsed.error });
      const status = body.status === "hidden" || body.status === "visible" ? body.status : row.status;
      const pinned = body.pinned === undefined ? row.pinned : body.pinned ? 1 : 0;
      getDb()
        .prepare(
          `UPDATE announcements
           SET title = ?, body = ?, media_type = ?, media_url = ?, thumb_url = ?, youtube_id = ?, status = ?, pinned = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(parsed.title, parsed.body, parsed.media_type, parsed.media_url, parsed.thumb_url, parsed.youtube_id, status, pinned, nowIso(), id);
      if (body.title !== undefined || body.body !== undefined || body.media_type !== undefined || body.media_url !== undefined || body.youtube_url !== undefined) {
        audit(user.id, "edit_announcement", id);
      }
      if (body.status === "hidden" && row.status !== "hidden") audit(user.id, "hide_announcement", id);
      if (body.status === "visible" && row.status !== "visible") audit(user.id, "show_announcement", id);
      if (body.pinned !== undefined && Boolean(body.pinned) !== Boolean(row.pinned)) {
        audit(user.id, body.pinned ? "pin_announcement" : "unpin_announcement", id);
      }
      return json(res, 200, { announcement: announcementView(getDb().prepare("SELECT * FROM announcements WHERE id = ?").get(id)) });
    }

    if (method === "DELETE" && path.startsWith("/api/announcements/")) {
      const user = await requireUser(req);
      requireMaster(user);
      const id = decodeURIComponent(path.slice("/api/announcements/".length));
      const row = getDb().prepare("SELECT id FROM announcements WHERE id = ?").get(id);
      if (!row) return json(res, 404, { error: "Announcement not found" });
      getDb().prepare("DELETE FROM announcements WHERE id = ?").run(id);
      audit(user.id, "delete_announcement", id);
      return json(res, 200, { ok: true });
    }

    if (method === "POST" && path === "/api/videos") {
      const user = await requireUser(req);
      requirePermission(user, "videos");
      const body = await readBody(req);
      if (body.youtube_url !== undefined && body.youtube_url !== "") {
        const post = createYoutubePost(user, body, "video");
        featuredCache = { at: 0, value: null };
        notifyMembers("admin_media", "A new Message is available");
        return json(res, 201, { post: serializePost(post, user) });
      }
      if (body.youtube_url || body.youtube_id || (body.media_type && !["audio", "video"].includes(body.media_type))) {
        return json(res, 400, { error: "A Message can be audio or video only" });
      }
      const mediaType = body.media_type === "audio" ? "audio" : body.media_type === "video" ? "video" : "";
      if (mediaType !== "audio" && mediaType !== "video") {
        return json(res, 400, { error: "A Message can be audio or video only" });
      }
      const title = String(body.title || "").trim();
      if (!title) return json(res, 400, { error: "Title is required" });
      if (!body.media_url) return json(res, 400, { error: "Add an audio or video file" });
      if (storageProvider() === "none") {
        return json(res, 503, { error: "Photo and video uploads will be available soon." });
      }
      const id = crypto.randomUUID();
      getDb()
        .prepare(
          `INSERT INTO posts (id, author_id, author_name, author_photo, category, title, body, media_type, media_url, thumb_url, youtube_id, status, created_at, content_type)
           VALUES (?, ?, ?, ?, 'video', ?, ?, ?, ?, ?, ?, 'visible', ?, ?)`
        )
        .run(
          id,
          user.id,
          user.display_name || "Member",
          user.photo_url || "",
          title.slice(0, 200),
          String(body.body || body.description || "").slice(0, 1000),
          mediaType,
          body.media_url,
          body.thumb_url || "",
          "",
          nowIso(),
          String(body.content_type || "").slice(0, 120)
        );
      audit(user.id, "create_message", id);
      notifyMembers("admin_media", "A new Message is available");
      return json(res, 201, { post: serializePost(getDb().prepare("SELECT * FROM posts WHERE id = ?").get(id), user) });
    }

    if (method === "GET" && path === "/api/admin/reported") {
      const user = await requireUser(req);
      requirePermission(user, "reports");
      const rows = getDb()
        .prepare(
          `SELECT target_type, target_id, COUNT(*) AS report_count, GROUP_CONCAT(reason, ' | ') AS reasons
           FROM reports GROUP BY target_type, target_id HAVING report_count >= ? ORDER BY report_count DESC`
        )
        .all(REPORT_ALERT_THRESHOLD);
      const items = rows.map((row) => {
        const table = row.target_type === "reply" ? "replies" : "posts";
        const target = getDb().prepare(`SELECT * FROM ${table} WHERE id = ?`).get(row.target_id);
        return { ...row, status: target?.status || "deleted", body: target?.body || "" };
      });
      return json(res, 200, { items });
    }

    if (method === "POST" && path === "/api/admin/restore") {
      const user = await requireUser(req);
      requirePermission(user, "reports");
      const body = await readBody(req);
      const table = body.target_type === "reply" ? "replies" : "posts";
      getDb()
        .prepare(`UPDATE ${table} SET status = 'visible', hidden_at = NULL, hidden_reason = NULL WHERE id = ?`)
        .run(body.target_id);
      if (body.target_type !== "reply") refreshMostLovedForPost(body.target_id);
      audit(user.id, "restore", `${body.target_type}:${body.target_id}`);
      return json(res, 200, { ok: true });
    }

    if (method === "POST" && path === "/api/admin/delete") {
      const user = await requireUser(req);
      requireMaster(user);
      const body = await readBody(req);
      const table = body.target_type === "reply" ? "replies" : "posts";
      const target = getDb().prepare(`SELECT * FROM ${table} WHERE id = ?`).get(body.target_id);
      if (target?.media_url) await deleteMedia(target.media_url);
      if (target?.thumb_url) await deleteMedia(target.thumb_url);
      if (target?.photo_url) await deleteMedia(target.photo_url);
      getDb().prepare(`UPDATE ${table} SET status = 'deleted' WHERE id = ?`).run(body.target_id);
      if (table === "posts") refreshMostLovedForPost(body.target_id);
      audit(user.id, "permanent_delete", `${body.target_type}:${body.target_id}`);
      return json(res, 200, { ok: true });
    }

    if (method === "POST" && path === "/api/admin/role") {
      const user = await requireUser(req);
      requireMaster(user);
      const body = await readBody(req);
      const role = body.role === "admin" ? "admin" : "member";
      const email = String(body.email || "").trim().toLowerCase();
      if (role === "member") {
        const { removeAdmin } = await import("./permissions.js");
        const removed = removeAdmin(email);
        audit(user.id, "remove_admin", removed.user_id || email);
        return json(res, 200, { ok: true });
      }
      const { saveAdmin } = await import("./permissions.js");
      const saved = saveAdmin(email, body.permissions || [], user.id);
      audit(user.id, "set_role", `${saved.user_id || email}:admin`);
      return json(res, 200, { ok: true, admin: saved });
    }

    if (method === "GET" && path === "/api/admin/admins") {
      const user = await requireUser(req);
      requireMaster(user);
      const { listAdmins } = await import("./permissions.js");
      return json(res, 200, { admins: listAdmins(), permissions: ["events", "announcements", "videos", "hymns", "needs", "contests", "reports", "home_content", "about", "sponsors", "birthdays", "suspend", "prayer", "payments"] });
    }

    if (method === "POST" && path === "/api/admin/admins") {
      const user = await requireUser(req);
      requireMaster(user);
      const body = await readBody(req);
      const { saveAdmin } = await import("./permissions.js");
      const saved = saveAdmin(body.email, body.permissions || [], user.id);
      audit(user.id, body.permissions ? "set_admin_permissions" : "add_admin", `${saved.email}:${saved.permissions.join(",")}`);
      return json(res, 200, { admin: saved });
    }

    if (method === "DELETE" && path === "/api/admin/admins") {
      const user = await requireUser(req);
      requireMaster(user);
      const body = await readBody(req);
      const { removeAdmin } = await import("./permissions.js");
      const removed = removeAdmin(body.email || url.searchParams.get("email"));
      audit(user.id, "remove_admin", removed.user_id || removed.email);
      return json(res, 200, { ok: true });
    }

    if (method === "GET" && path === "/api/admin/audit") {
      const user = await requireUser(req);
      requireMaster(user);
      const items = getDb().prepare("SELECT id, actor_id, action, target, created_at FROM audit_log ORDER BY created_at DESC LIMIT 200").all();
      return json(res, 200, { items });
    }

    if (method === "POST" && path === "/api/admin/storage-check") {
      const user = await requireUser(req);
      requireMaster(user);
      const result = await runStorageCheck();
      const summary = result.steps.map((step) => `${step.step}:${step.ok ? "ok" : step.detail}`).join(" | ").slice(0, 300);
      audit(user.id, "storage_check", summary);
      if (!result.ok) console.error("storage check failed", summary);
      return json(res, 200, result);
    }

    if (method === "GET" && path === "/api/admin/contact") {
      const user = await requireUser(req);
      requireMaster(user);
      const messages = getDb()
        .prepare("SELECT id, user_id, subject, message, created_at FROM contact_messages ORDER BY created_at DESC")
        .all();
      return json(res, 200, { messages });
    }

    if (method === "POST" && path === "/api/admin/contact/reply") {
      const user = await requireUser(req);
      requireMaster(user);
      const body = await readBody(req);
      const message = getDb().prepare("SELECT * FROM contact_messages WHERE id = ?").get(body.message_id);
      if (!message) return json(res, 404, { error: "Message not found" });
      const text = String(body.body || "").trim();
      if (!text) return json(res, 400, { error: "Write a reply" });
      getDb()
        .prepare("INSERT INTO contact_replies (id, message_id, user_id, body, created_at) VALUES (?, ?, ?, ?, ?)")
        .run(crypto.randomUUID(), message.id, message.user_id, text, nowIso());
      audit(user.id, "contact_reply", message.id);
      return json(res, 200, { ok: true });
    }

    return json(res, 404, { error: "Not found" });
  } catch (error) {
    const status = error.status || 500;
    if (res.headersSent) {
      res.end();
      return;
    }
    if (error.body) return json(res, status, error.body);
    return json(res, status, { error: status === 500 ? "Server error" : error.message });
  }
}

export const constants = {
  COOLDOWN_HOURS,
  STREAK_GRACE_HOURS,
  REPORT_HIDE_THRESHOLD,
  REPORT_ALERT_THRESHOLD,
  REPORT_MIN_ACCOUNT_AGE_HOURS,
  LIMITS,
};
