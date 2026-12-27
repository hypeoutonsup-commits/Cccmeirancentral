import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { getDb, withTransaction } from "./db.js";
import { APP_TIMEZONE, calendarDate, nextStreak } from "./calendar.js";
import { hasPermission, isMasterUser } from "./permissions.js";

const root = path.dirname(fileURLToPath(import.meta.url));
const FIVE_MINUTES = 5 * 60 * 1000;

const DAILY_READINGS = [
  ["Psalms", 122, 1, "This verse expresses joy in gathering to worship God."],
  ["Psalms", 23, 1, "God cares for his people as a shepherd cares for his sheep, so we can trust him to provide."],
  ["John", 3, 16, "God's love led him to give his Son, so that everyone who believes in him may have everlasting life."],
  ["Isaiah", 41, 10, "When we feel afraid, we can remember that God is with us and will strengthen and help us."],
  ["Proverbs", 3, 5, "We are invited to trust God completely, even when we cannot understand everything ourselves."],
  ["Philippians", 4, 13, "Christ gives us the strength to face every situation."],
  ["Psalms", 46, 1, "God is our safe place and our help, especially when trouble comes."],
  ["Romans", 8, 28, "God works for good in the lives of those who love him and are called according to his purpose."],
  ["Joshua", 1, 9, "We can be strong and courageous because God goes with us wherever we go."],
  ["Psalms", 118, 24, "Each day is a gift from God, and we can rejoice and be glad in it."],
  ["Matthew", 5, 16, "Our good actions can show others the light of God and lead them to glorify him."],
  ["Lamentations", 3, 22, "God's mercy and compassion keep us, and they never come to an end."],
  ["Isaiah", 40, 31, "Those who wait on the Lord receive new strength."],
  ["John", 14, 27, "Jesus gives his followers peace, so our hearts need not be troubled or afraid."],
  ["Psalms", 119, 105, "God's word guides us and shows us the way forward."],
  ["1 Thessalonians", 5, 16, "We are encouraged to keep rejoicing, because our joy rests in God."],
  ["Galatians", 6, 9, "We should keep doing good, because in time we will see the harvest if we do not give up."],
  ["Hebrews", 11, 1, "Faith gives us confidence in what we hope for and assurance of what we cannot yet see."],
  ["Psalms", 34, 8, "We are invited to experience God's goodness; those who trust in him are blessed."],
  ["Jeremiah", 29, 11, "God's plans for his people are plans of peace, giving them hope for the future."],
  ["Matthew", 11, 28, "Jesus invites everyone who is tired and burdened to come to him and find rest."],
  ["Romans", 12, 12, "We can rejoice in hope, remain patient in trouble, and continue in prayer."],
  ["1 Corinthians", 13, 4, "Love is patient and kind, and it is neither envious nor boastful."],
  ["Psalms", 121, 1, "Our help comes from the Lord, who made heaven and earth; this psalm begins by looking up for help."],
  ["2 Corinthians", 5, 7, "We live by trusting God, even when we cannot see everything ahead."],
  ["James", 1, 5, "If we need wisdom, we can ask God, who gives generously to everyone."],
  ["Psalms", 100, 4, "We come before God with thanksgiving and praise."],
  ["Colossians", 3, 14, "Above all, we should put on love, which binds everything together in unity."],
  ["Philippians", 4, 6, "Instead of being anxious, we can bring every concern to God in prayer with thanksgiving."],
  ["Numbers", 6, 24, "This blessing asks God to bless his people and keep them safe."],
];

let bible;
function loadBible() {
  if (!bible) {
    const file = fs.readdirSync(path.join(root, "public")).find((name) => /^kjv-.*\.json\.gz$/.test(name));
    bible = JSON.parse(gunzipSync(fs.readFileSync(path.join(root, "public", file))).toString("utf8"));
  }
  return bible;
}

export function dailyReadings(now = Date.now(), count = 30) {
  const today = calendarDate(new Date(now));
  const start = Date.parse(`${today}T00:00:00Z`);
  const data = loadBible();
  return Array.from({ length: count }, (_, i) => {
    const time = start + i * 864e5;
    const [book, chapter, verse, explanation] = DAILY_READINGS[Math.floor(time / 864e5) % DAILY_READINGS.length];
    const text = data.find(([name]) => name === book)[1][chapter - 1][verse - 1];
    return {
      date: new Date(time).toISOString().slice(0, 10),
      reference: `${book === "Psalms" ? "Psalm" : book} ${chapter}:${verse}`,
      text,
      explanation,
    };
  });
}

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

let signingKey;
function key() {
  if (signingKey) return signingKey;
  const db = getDb();
  db.prepare("INSERT OR IGNORE INTO offline_anchor_keys (id, key) VALUES (1, ?)").run(crypto.randomBytes(32).toString("hex"));
  signingKey = db.prepare("SELECT key FROM offline_anchor_keys WHERE id = 1").get().key;
  return signingKey;
}

function sign(userId, serverTime) {
  return crypto.createHmac("sha256", key()).update(`${userId}:${serverTime}`).digest("base64url");
}

function validSignature(userId, serverTime, signature) {
  if (typeof signature !== "string") return false;
  const expected = Buffer.from(sign(userId, serverTime));
  const actual = Buffer.from(signature);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

const tracked = new WeakSet();

function deviceOf(req) {
  const value = String(req.headers["x-ccc-device"] || "");
  return /^[a-zA-Z0-9-]{8,80}$/.test(value) ? value : "";
}

// The reconnecting device must not make its own earlier offline commits invalid.
// Preserve the previous last-seen time until that device finishes syncing.
export function trackAuthenticated(req, user) {
  if (!user?.id || tracked.has(req)) return;
  tracked.add(req);
  const db = getDb();
  const now = new Date().toISOString();
  const device = deviceOf(req);
  const pathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
  const pending = Boolean(device) && (req.headers["x-ccc-offline-pending"] === "1" || pathname === "/daily-commit/sync");
  const current = db.prepare("SELECT last_seen_at FROM users WHERE id = ?").get(user.id);
  const session = db.prepare("SELECT * FROM offline_sync_sessions WHERE user_id = ?").get(user.id);

  if (pending) {
    if (!session) {
      db.prepare("INSERT INTO offline_sync_sessions (user_id, device_id, cutoff_at, started_at) VALUES (?, ?, ?, ?)")
        .run(user.id, device, current?.last_seen_at || null, now);
    } else if (session.device_id !== device) {
      db.prepare("UPDATE offline_sync_sessions SET cutoff_at = ? WHERE user_id = ?").run(current?.last_seen_at || now, user.id);
    }
  } else if (session) {
    // Any other online activity after reconnection becomes the latest online time.
    db.prepare("UPDATE offline_sync_sessions SET cutoff_at = ? WHERE user_id = ?").run(now, user.id);
  }
  db.prepare("UPDATE users SET last_seen_at = ? WHERE id = ?").run(now, user.id);
  req.cccSeen = { userId: user.id, time: now };
}

export function attachTimeHeaders(req, res) {
  const original = res.writeHead;
  res.writeHead = function (...args) {
    if (req.cccSeen && !res.headersSent) {
      res.setHeader("X-Server-Time", req.cccSeen.time);
      res.setHeader("X-Daily-Anchor", sign(req.cccSeen.userId, req.cccSeen.time));
    }
    return original.apply(this, args);
  };
}

function ensureBaseline(db, user) {
  db.prepare(
    `INSERT OR IGNORE INTO daily_commit_baselines (user_id, streak_current, streak_longest, total_commits, last_commit_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(user.id, user.streak_current || 0, user.streak_longest || 0, user.total_commits || 0, user.last_commit_at || null);
}

function recompute(db, userId) {
  const base = db.prepare("SELECT * FROM daily_commit_baselines WHERE user_id = ?").get(userId);
  const rows = db.prepare(
    "SELECT committed_at FROM daily_commits WHERE user_id = ? AND status = 'accepted' ORDER BY committed_at, rowid"
  ).all(userId);
  let streak = base.streak_current;
  let longest = base.streak_longest;
  let total = base.total_commits;
  let last = base.last_commit_at;
  for (const row of rows) {
    if (last && calendarDate(row.committed_at) <= calendarDate(last)) {
      // An older day before the baseline still counts as a recorded commit.
      total += 1;
      continue;
    }
    streak = nextStreak(streak, last, new Date(row.committed_at));
    longest = Math.max(longest, streak);
    total += 1;
    last = row.committed_at;
  }
  db.prepare("UPDATE users SET streak_current = ?, streak_longest = ?, total_commits = ?, last_commit_at = ? WHERE id = ?")
    .run(streak, longest, total, last, userId);
}

function dayTaken(db, user, day) {
  if (db.prepare("SELECT 1 FROM daily_commits WHERE user_id = ? AND calendar_day = ? AND status = 'accepted'").get(user.id, day)) return true;
  if (user.last_commit_at && calendarDate(user.last_commit_at) === day) return true;
  const base = db.prepare("SELECT last_commit_at FROM daily_commit_baselines WHERE user_id = ?").get(user.id);
  return Boolean(base?.last_commit_at && calendarDate(base.last_commit_at) === day);
}

// If existing data was changed outside this history, start a new baseline from it.
function reconcile(db, user) {
  const base = db.prepare("SELECT * FROM daily_commit_baselines WHERE user_id = ?").get(user.id);
  if (!base) {
    ensureBaseline(db, user);
    return;
  }
  const latest = db.prepare(
    "SELECT committed_at FROM daily_commits WHERE user_id = ? AND status = 'accepted' ORDER BY committed_at DESC, rowid DESC LIMIT 1"
  ).get(user.id);
  const expected = latest && (!base.last_commit_at || latest.committed_at > base.last_commit_at)
    ? latest.committed_at
    : base.last_commit_at;
  if ((expected || null) !== (user.last_commit_at || null)) {
    // Preserve recorded history by recording only the difference through the existing online path.
    return "changed";
  }
  return "same";
}

export function recordOnlineCommit(db, before, serverNow) {
  reconcile(db, before);
  db.prepare(
    `INSERT OR IGNORE INTO daily_commits (id, user_id, calendar_day, committed_at, synced_at, source, status)
     VALUES (?, ?, ?, ?, ?, 'online', 'accepted')`
  ).run(crypto.randomUUID(), before.id, calendarDate(serverNow), serverNow, serverNow);
}

function parseTime(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function syncOfflineCommits(userId, body, cutoff) {
  if (!body || !Array.isArray(body.commits)) fail(400, "Send a list of offline commits");
  if (body.commits.length > 1000) fail(400, "Too many offline commits in one request");
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const syncDevice = parseTime(body.device_time);

  return withTransaction((db) => {
    const results = [];
    const entries = body.commits.map((commit, index) => ({ commit, index }));
    entries.sort((a, b) => {
      const ta = parseTime(a.commit?.device_time) ?? 0;
      const tb = parseTime(b.commit?.device_time) ?? 0;
      return ta - tb || a.index - b.index;
    });

    for (const { commit } of entries) {
      if (!commit || typeof commit !== "object" || typeof commit.id !== "string" || !/^[a-zA-Z0-9-]{8,80}$/.test(commit.id)) {
        results.push({ id: typeof commit?.id === "string" ? commit.id : null, status: "rejected", reason: "The saved commit was invalid." });
        continue;
      }
      const previous = db.prepare("SELECT * FROM daily_commits WHERE user_id = ? AND client_id = ?").get(userId, commit.id);
      if (previous) {
        results.push({ id: commit.id, status: previous.status, reason: previous.reason, date: previous.calendar_day });
        continue;
      }

      const user = db.prepare("SELECT * FROM users WHERE id = ?").get(userId);
      const device = parseTime(commit.device_time);
      const anchor = commit.anchor && typeof commit.anchor === "object" ? commit.anchor : {};
      const anchorServer = parseTime(anchor.server_time);
      const anchorDevice = parseTime(anchor.device_time);
      const highest = parseTime(commit.highest_device_time);
      let reason = "";
      let estimated = null;

      if (device === null || anchorServer === null || anchorDevice === null || highest === null) {
        reason = "The saved commit was missing its time information.";
      } else if (!validSignature(userId, anchor.server_time, anchor.signature)) {
        reason = "The saved time could not be verified.";
      } else {
        estimated = anchorServer + (device - anchorDevice);
        const claimed = commit.claimed_time === undefined ? estimated : parseTime(commit.claimed_time);
        if (commit.tampered === true || device < highest || device < anchorDevice) {
          reason = "The phone clock was set back.";
        } else if (estimated > now || (claimed !== null && claimed > now)) {
          reason = "The commit time is in the future.";
        } else if (
          claimed === null ||
          Math.abs(claimed - estimated) > 1000 ||
          anchorServer > now ||
          (syncDevice === null || Math.abs((now - anchorServer) - (syncDevice - anchorDevice)) > FIVE_MINUTES)
        ) {
          reason = "The commit time does not match the last time the phone was online.";
        } else if (cutoff && estimated < Date.parse(cutoff)) {
          reason = "The commit time is earlier than the last time you were online.";
        } else if (dayTaken(db, user, calendarDate(new Date(estimated)))) {
          reason = "You already made a Daily Commit on that day.";
        }
      }

      const committed = estimated !== null && Number.isFinite(estimated) && Math.abs(estimated) < 8.64e15
        ? new Date(estimated).toISOString()
        : nowIso;
      const day = calendarDate(committed);
      const status = reason ? "rejected" : "accepted";
      const state = reason ? null : reconcile(db, user);
      db.prepare(
        `INSERT INTO daily_commits (id, user_id, client_id, calendar_day, committed_at, device_time, synced_at, source, status, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'offline', ?, ?)`
      ).run(
        crypto.randomUUID(), userId, commit.id, day, committed,
        device !== null ? new Date(device).toISOString() : null,
        nowIso, status, reason
      );
      if (!reason) {
        if (state === "changed") {
          // Keep totals that were changed outside the recorded history.
          let streak = user.streak_current || 0;
          let last = user.last_commit_at;
          if (!last || calendarDate(committed) > calendarDate(last)) {
            streak = nextStreak(streak, last, new Date(committed));
            last = committed;
          }
          db.prepare("UPDATE users SET streak_current = ?, streak_longest = ?, total_commits = ?, last_commit_at = ? WHERE id = ?")
            .run(streak, Math.max(user.streak_longest || 0, streak), (user.total_commits || 0) + 1, last, userId);
        } else {
          recompute(db, userId);
        }
      }
      results.push({ id: commit.id, status, reason, date: day });
    }
    db.prepare("DELETE FROM offline_sync_sessions WHERE user_id = ?").run(userId);
    return {
      results,
      synced: results.filter((r) => r.status === "accepted").length,
      rejected: results.filter((r) => r.status === "rejected").length,
      server_now: nowIso,
      timezone: APP_TIMEZONE,
    };
  });
}

export function syncCutoff(userId) {
  const db = getDb();
  const session = db.prepare("SELECT cutoff_at FROM offline_sync_sessions WHERE user_id = ?").get(userId);
  if (session) return session.cutoff_at;
  return db.prepare("SELECT last_seen_at FROM users WHERE id = ?").get(userId)?.last_seen_at || null;
}

export async function handleOfflineDaily(req, res, { requireUser, readBody, dailyStatus }) {
  const url = new URL(req.url, "http://127.0.0.1");
  const pathname = url.pathname;
  const method = req.method;

  if (method === "GET" && pathname === "/daily-commit/offline") {
    const user = await requireUser(req);
    json(res, 200, { timezone: APP_TIMEZONE, days: dailyReadings(), status: dailyStatus(user) });
    return true;
  }
  if (method === "POST" && pathname === "/daily-commit/sync") {
    const user = await requireUser(req);
    const cutoff = syncCutoff(user.id);
    const body = await readBody(req, 1_000_000);
    const result = syncOfflineCommits(user.id, body, cutoff);
    const fresh = getDb().prepare("SELECT * FROM users WHERE id = ?").get(user.id);
    json(res, 200, { ...result, status: dailyStatus(fresh) });
    return true;
  }
  if (method === "GET" && pathname === "/api/admin/daily-commits") {
    const user = await requireUser(req);
    if (!isMasterUser(user) && !hasPermission(user, "suspend")) fail(403, "Admin permission required");
    const commits = getDb().prepare(
      `SELECT d.id, d.user_id, u.display_name, d.calendar_day, d.committed_at, d.synced_at, d.source, d.status, d.reason
       FROM daily_commits d JOIN users u ON u.id = d.user_id
       ORDER BY d.synced_at DESC, d.rowid DESC LIMIT 100`
    ).all();
    json(res, 200, { commits });
    return true;
  }
  return false;
}
