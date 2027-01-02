import crypto from "node:crypto";
import { getDb } from "./db.js";
import { verifyIdToken } from "./auth-verify.js";
import { flags, isPremium, notify } from "./part2.js";
import { activatePermissions, isMasterUser, requirePermission } from "./permissions.js";
import { BIBLE_QUESTIONS } from "./seed-bible-questions.js";
import { publicAppUrl } from "./public-url.js";
import { importBreakdown, parseMultipart, parseQuestionFile, readRaw } from "./question-import.js";
import { BIRTHDAY_TEMPLATES } from "./seed-birthday-templates.js";
import { DEFAULT_GAME_TYPE, gameType } from "./game-registry.js";
import { attemptsLeft, chooseCupTrivia, cupAttemptLimit, cupSecondsFor, cupStatusLabel, cupWindow, loadTriviaQuestion, memberCanJoin, organiserContest, organiserName, organiserResults, recordCupBest } from "./cup-runtime.js";
import { isGameLive, liveCount } from "./game-items.js";
import { buildGamePack, poolSummary, studyContent, syncOfflineGame } from "./offline-game.js";
import { backupBeforeImport } from "./backups.js";

const TOPICS = new Set(["bible", "ccc_hymns", "ccc_constitution", "ccc_history", "order_of_service"]);
const GROUPS = {
  bible: ["bible"],
  constitution: ["ccc_constitution", "ccc_history"],
  hymns: ["ccc_hymns"],
  order_of_service: ["order_of_service"],
};
export const DEFAULT_MIX = { bible: 70, constitution: 13, hymns: 12, order_of_service: 5 };
const attemptLog = new Map();
let requestBase = "";

function nowIso() {
  return new Date().toISOString();
}

function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

function importLimit() {
  const value = Number(process.env.IMPORT_MAX_BYTES);
  return Number.isFinite(value) && value > 0 ? value : 10_485_760;
}

function pasteTooLarge(bytes, limit) {
  const pasteMb = (bytes / (1024 * 1024)).toFixed(2);
  const limitMb = (limit / (1024 * 1024)).toFixed(0);
  return Object.assign(new Error(`Your paste is ${pasteMb} MB; the limit is ${limitMb} MB, split it in two`), { status: 413, bytes });
}

function readBody(req, limit = 1_000_000, paste = false) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let failed = false;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        if (!failed) {
          failed = true;
          reject(paste ? pasteTooLarge(size, limit) : Object.assign(new Error("Request too large"), { status: 413 }));
        }
        return;
      }
      if (!failed) chunks.push(chunk);
    });
    req.on("end", () => {
      if (failed) return;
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

function audit(actorId, action, target) {
  getDb()
    .prepare("INSERT INTO audit_log (id, actor_id, action, target, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(crypto.randomUUID(), actorId, action, String(target || "").slice(0, 500), nowIso());
}

async function optionalUser(req) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return null;
  const identity = await verifyIdToken(token);
  const db = getDb();
  let user = db.prepare("SELECT * FROM users WHERE id = ?").get(identity.uid);
  if (!user) {
    if (flags().auth_signup_flow_enabled) return null;
    db.prepare(
      `INSERT INTO users (id, email, display_name, photo_url, role, created_at)
       VALUES (?, ?, ?, ?, 'member', ?)`
    ).run(identity.uid, identity.email || "", identity.name || "", identity.picture || "", nowIso());
    user = db.prepare("SELECT * FROM users WHERE id = ?").get(identity.uid);
  }
  if (user.deleted_at || user.suspended_at) {
    const error = new Error(user.suspended_at ? "This account is suspended" : "Please login");
    error.status = user.suspended_at ? 403 : 401;
    throw error;
  }
  activatePermissions(user);
  return db.prepare("SELECT * FROM users WHERE id = ?").get(identity.uid);
}

async function requireUser(req) {
  const user = await optionalUser(req);
  if (!user) {
    const error = new Error("Please login");
    error.status = 401;
    throw error;
  }
  return user;
}

function shuffle(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function parseMix(raw) {
  try {
    const mix = typeof raw === "string" ? JSON.parse(raw || "{}") : raw || {};
    const clean = {};
    let total = 0;
    for (const [topic, value] of Object.entries(mix)) {
      if (!TOPICS.has(topic)) continue;
      const amount = Math.max(0, Number(value) || 0);
      clean[topic] = amount;
      total += amount;
    }
    if (!total) return { bible: 100 };
    return clean;
  } catch {
    return { bible: 100 };
  }
}

export function readGroupMix(raw) {
  const source = raw || {};
  const mix = {
    bible: Number(source.bible ?? source.mix_bible),
    constitution: Number(source.constitution ?? source.mix_constitution),
    hymns: Number(source.hymns ?? source.mix_hymns),
    order_of_service: Number(source.order_of_service ?? source.mix_order),
  };
  const values = Object.values(mix);
  if (values.some((value) => !Number.isInteger(value) || value < 0 || value > 100)) return null;
  if (values.reduce((sum, value) => sum + value, 0) !== 100) return null;
  return mix;
}

export function settingsMix() {
  const row = getDb().prepare("SELECT mix_bible, mix_constitution, mix_hymns, mix_order FROM game_settings WHERE id = 1").get();
  return readGroupMix(row) || { ...DEFAULT_MIX };
}

function pickWeighted(entries) {
  const usable = entries.filter(([, weight]) => weight > 0);
  if (!usable.length) return null;
  const total = usable.reduce((sum, [, weight]) => sum + weight, 0);
  let roll = crypto.randomInt(total);
  for (const [name, weight] of usable) {
    if (roll < weight) return name;
    roll -= weight;
  }
  return usable[0][0];
}

function targetDifficulty(level) {
  return Math.min(10, Math.ceil(Number(level) / 2));
}

function playerKey(session) {
  return session.user_id ? { userId: session.user_id, guestKey: null } : { userId: null, guestKey: session.guest_id };
}

function recentQuestionIds(session) {
  const key = playerKey(session);
  const runs = key.userId
    ? getDb().prepare("SELECT id FROM game_sessions WHERE user_id = ? AND status = 'finished' ORDER BY updated_at DESC LIMIT 20").all(key.userId)
    : getDb().prepare("SELECT id FROM game_sessions WHERE guest_id = ? AND status = 'finished' ORDER BY updated_at DESC LIMIT 20").all(key.guestKey || "");
  const ids = new Set();
  for (const run of runs) {
    const rows = getDb().prepare("SELECT question_id FROM question_history WHERE session_id = ?").all(run.id);
    if (rows.length) {
      for (const row of rows) ids.add(row.question_id);
      continue;
    }
    const sessionRow = getDb().prepare("SELECT used_ids FROM game_sessions WHERE id = ?").get(run.id);
    for (const id of JSON.parse(sessionRow?.used_ids || "[]")) ids.add(id);
  }
  return ids;
}

function lastServedAt(session, questionId) {
  const key = playerKey(session);
  const row = key.userId
    ? getDb().prepare("SELECT served_at FROM question_history WHERE user_id = ? AND question_id = ? ORDER BY served_at DESC LIMIT 1").get(key.userId, questionId)
    : getDb().prepare("SELECT served_at FROM question_history WHERE guest_key = ? AND question_id = ? ORDER BY served_at DESC LIMIT 1").get(key.guestKey || "", questionId);
  return row?.served_at || "";
}

function closestPool(rows, level) {
  const target = targetDifficulty(level);
  let best = 99;
  for (const row of rows) best = Math.min(best, Math.abs(row.difficulty - target));
  return rows.filter((row) => Math.abs(row.difficulty - target) === best);
}

function eligibleRows(topics, used, recent, level, session, pool = null) {
  const rows = getDb()
    .prepare(
      `SELECT * FROM question_bank
       WHERE active = 1 AND status = 'approved' AND hidden_at IS NULL AND topic IN (${topics.map(() => "?").join(",")})`
    )
    .all(...topics)
    .filter((row) => !used.has(row.id) && (!pool || row.question_pool === pool));
  if (!rows.length) return [];
  const fresh = rows.filter((row) => !recent.has(row.id));
  if (fresh.length) return closestPool(fresh, level);
  const ranked = [...rows].sort((a, b) => lastServedAt(session, a.id).localeCompare(lastServedAt(session, b.id)));
  const oldest = lastServedAt(session, ranked[0].id);
  const fallback = ranked.filter((row) => lastServedAt(session, row.id) === oldest);
  return closestPool(fallback.length ? fallback : ranked, level);
}

function pickFromGroup(group, used, recent, level, session, sourcePool = null) {
  const pool = eligibleRows(GROUPS[group] || [group], used, recent, level, session, sourcePool);
  if (!pool.length) return null;
  return pool[crypto.randomInt(pool.length)];
}

export function chooseQuestion(level, mix, usedIds, session = null) {
  if (session?.mode === "contest") {
    // Nine of every ten contest questions come from the server-only pool.
    const position = usedIds.length;
    if (position % 10 === 9) {
      const offline = chooseFromPool(level, mix, usedIds, session, "offline");
      if (offline) return offline;
    }
    return chooseFromPool(level, mix, usedIds, session, "server");
  }
  return chooseFromPool(level, mix, usedIds, session, null);
}

function chooseFromPool(level, mix, usedIds, session, sourcePool) {
  const used = new Set(usedIds);
  const recent = session ? recentQuestionIds(session) : new Set();
  const groupMix = readGroupMix(mix) || settingsMix();
  const wanted = pickWeighted(Object.entries(groupMix)) || "bible";
  const direct = pickFromGroup(wanted, used, recent, level, session, sourcePool);
  if (direct) return direct;
  const others = ["constitution", "hymns", "order_of_service"]
    .filter((group) => group !== wanted && groupMix[group] > 0 && eligibleRows(GROUPS[group], used, recent, level, session, sourcePool).length)
    .map((group) => [group, groupMix[group]]);
  const fallback = pickWeighted(others);
  if (fallback) return pickFromGroup(fallback, used, recent, level, session, sourcePool);
  if (wanted !== "bible") return pickFromGroup("bible", used, recent, level, session, sourcePool);
  return null;
}

function answerReveal(session, question, chosen, timedOut) {
  const order = JSON.parse(session.option_order || "[]");
  const map = { a: question.option_a, b: question.option_b, c: question.option_c, d: question.option_d };
  return {
    question: question.question,
    options: order.map((key, index) => ({ index, text: map[key] })),
    correct_index: order.indexOf(question.correct),
    chosen_index: chosen ? order.indexOf(chosen) : null,
    correct_text: map[question.correct],
    chosen_text: chosen ? map[chosen] : "",
    timed_out: Boolean(timedOut),
  };
}

function contestSeconds(level) {
  if (level <= 5) return 15;
  if (level <= 10) return 13;
  if (level <= 15) return 11;
  return 10;
}

export function contestAllowance() {
  return getDb().prepare("SELECT contest_allowance_seconds FROM game_settings WHERE id = 1").get()?.contest_allowance_seconds ?? 6;
}

function secondsFor(session) {
  const cupSeconds = cupSecondsFor(session);
  if (cupSeconds) return cupSeconds;
  return session.mode === "contest" ? contestSeconds(session.level) : 20;
}

function publicQuestion(session, question) {
  const order = JSON.parse(session.option_order || "[]");
  const map = { a: question.option_a, b: question.option_b, c: question.option_c, d: question.option_d };
  return {
    id: question.id,
    question: question.question,
    options: order.map((key, index) => ({ index, text: map[key] })),
    deadline_at: session.deadline_at,
    seconds: secondsFor(session),
    level: session.level,
    question_number: session.question_index + 1,
    score: session.score,
    lives_left: session.lives_left,
    lives_total: session.lives_total,
  };
}

function sessionState(session) {
  return {
    session_id: session.id,
    level: session.level,
    score: session.score,
    lives_left: session.lives_left,
    lives_total: session.lives_total,
    status: session.status,
    question_number: session.question_index + (session.answered_current ? 0 : 1),
    server_now: nowIso(),
  };
}

function loadSession(id) {
  return getDb().prepare("SELECT * FROM game_sessions WHERE id = ?").get(id);
}

function ownsSession(session, user, guestId) {
  if (!session) return false;
  if (session.user_id) return Boolean(user && user.id === session.user_id);
  return Boolean(guestId && session.guest_id === guestId);
}

function requestGuest(body) {
  return body.guest_key || body.guest_id;
}

function flagGame(userId, sessionId, reason, detail) {
  getDb()
    .prepare("INSERT INTO game_flags (id, user_id, session_id, reason, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(crypto.randomUUID(), userId || null, sessionId || null, reason, String(detail || "").slice(0, 300), nowIso());
}

function rateLimit(key, max = 40) {
  const now = Date.now();
  const recent = (attemptLog.get(key) || []).filter((at) => now - at < 60_000);
  recent.push(now);
  attemptLog.set(key, recent);
  if (recent.length > max) {
    const error = new Error("Too many attempts. Please wait.");
    error.status = 429;
    throw error;
  }
}

function serveQuestion(session, mix) {
  const used = JSON.parse(session.used_ids || "[]");
  const cup = session.contest_id ? organiserContest(session.contest_id) : null;
  const question = cup ? chooseCupTrivia(cup.id, used) : chooseQuestion(session.level, mix, used, session);
  if (!question) {
    const error = new Error("No approved questions are available");
    error.status = 409;
    throw error;
  }
  const order = shuffle(["a", "b", "c", "d"]);
  const seconds = secondsFor(session);
  const served = nowIso();
  const deadline = new Date(Date.now() + seconds * 1000).toISOString();
  used.push(question.id);
  getDb()
    .prepare(
      `UPDATE game_sessions
       SET used_ids = ?, current_question_id = ?, option_order = ?, served_at = ?, deadline_at = ?, answered_current = 0, awaiting_next = 0, updated_at = ?
       WHERE id = ?`
    )
    .run(JSON.stringify(used), question.id, JSON.stringify(order), served, deadline, served, session.id);
  getDb()
    .prepare("INSERT INTO question_history (id, user_id, guest_key, question_id, session_id, served_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(crypto.randomUUID(), session.user_id, session.user_id ? null : session.guest_id, question.id, session.id, served);
  return loadSession(session.id);
}

function mixFor(session) {
  if (session.mode === "contest") {
    const contest = getDb().prepare("SELECT mix_bible, mix_constitution, mix_hymns, mix_order FROM contests WHERE id = ?").get(session.contest_id);
    const override = readGroupMix(contest);
    if (override) return override;
  }
  return settingsMix();
}

export function finishPractice(session, { withSponsor = true } = {}) {
  const db = getDb();
  const finished = nowIso();
  db.prepare("UPDATE game_sessions SET status = 'finished', answered_current = 1, current_question_id = NULL, updated_at = ? WHERE id = ?").run(finished, session.id);
  db.prepare("INSERT INTO practice_runs (id, user_id, guest_id, score, level, completed_at) VALUES (?, ?, ?, ?, ?, ?)").run(
    crypto.randomUUID(),
    session.user_id,
    session.guest_id,
    session.score,
    session.level,
    finished
  );
  let completed = 0;
  let sponsor = null;
  if (session.user_id) {
    db.prepare("UPDATE users SET practice_runs = practice_runs + 1 WHERE id = ?").run(session.user_id);
    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(session.user_id);
    completed = user.practice_runs;
    const better =
      session.level > (user.practice_level || 0) ||
      (session.level === (user.practice_level || 0) && session.score > (user.practice_score || 0));
    if (better) {
      db.prepare("UPDATE users SET practice_level = ?, practice_score = ?, practice_reached_at = ?, practice_best = ? WHERE id = ?").run(
        session.level,
        session.score,
        finished,
        Math.max(user.practice_best || 0, session.score),
        user.id
      );
    }
    if (withSponsor && completed > 0 && completed % 20 === 0) sponsor = practiceSponsor(user);
  }
  return { completed_runs: completed, sponsor, show_sponsor: Boolean(sponsor) };
}

function videosSeenToday(userId) {
  const since = new Date(Date.now() - 24 * 36e5).toISOString();
  return getDb().prepare("SELECT COUNT(*) AS count FROM sponsor_views WHERE user_id = ? AND last_seen_at >= ?").get(userId, since).count;
}

function practiceSponsor(user) {
  if (user && (isPremium(user) || (Date.now() - new Date(user.first_login_at || user.created_at).getTime()) / 864e5 < 3)) return null;
  if (user && videosSeenToday(user.id) >= 2) return null;
  const now = nowIso();
  const sponsors = getDb()
    .prepare(
      `SELECT * FROM sponsors WHERE active = 1 AND kind = 'video'
       AND (start_at IS NULL OR start_at = '' OR start_at <= ?)
       AND (end_at IS NULL OR end_at = '' OR end_at >= ?)
       ORDER BY created_at ASC`
    )
    .all(now, now);
  if (!sponsors.length) return null;
  const sponsor = sponsors[crypto.randomInt(sponsors.length)];
  getDb().prepare("UPDATE sponsors SET impressions = impressions + 1 WHERE id = ?").run(sponsor.id);
  if (user) {
    getDb()
      .prepare(
        `INSERT INTO sponsor_views (user_id, placement, last_seen_at) VALUES (?, 'practice', ?)
         ON CONFLICT(user_id, placement) DO UPDATE SET last_seen_at = excluded.last_seen_at`
      )
      .run(user.id, now);
  }
  return {
    id: sponsor.id,
    title: sponsor.title,
    kind: sponsor.kind,
    media_url: sponsor.media_url || "",
    youtube_id: sponsor.youtube_id || "",
    link_url: sponsor.link_url || "",
  };
}

function finishContestRun(session, status = "finished") {
  const db = getDb();
  const finished = nowIso();
  db.prepare("UPDATE game_sessions SET status = 'finished', answered_current = 1, current_question_id = NULL, updated_at = ? WHERE id = ?").run(finished, session.id);
  db.prepare(
    `UPDATE contest_entries
     SET status = ?, finished_at = ?, level = ?, score = ?, lives_used = ?, reached_at = COALESCE(reached_at, ?)
     WHERE contest_id = ? AND user_id = ?`
  ).run(status, finished, session.level, session.score, session.lives_total - session.lives_left, finished, session.contest_id, session.user_id);
  recordCupBest(session.contest_id, session.user_id);
  maybeEndContest(session.contest_id);
}

function isLate(session) {
  return Date.now() > new Date(session.deadline_at).getTime() + contestAllowance() * 1000;
}

function closedError() {
  return Object.assign(new Error("This question is already closed"), { status: 409 });
}

function currentQuestion(session) {
  const question = loadTriviaQuestion(session);
  return publicQuestion(session, question);
}

/** Replaces a practice question whose answer was delayed by the connection. It is not judged. */
function skipQuestion(session) {
  const next = serveQuestion(session, mixFor(session));
  return { skipped: true, finished: false, ...sessionState(next), question: currentQuestion(next) };
}

/**
 * Judges one answer. The app sends the question id, so an answer that is sent again after a lost
 * reply gets the first result back and can never be applied to the next question.
 */
function answerQuestion(session, body, { left = false } = {}) {
  const asked = typeof body.question_id === "string" ? body.question_id : null;
  const open = session.status === "playing" && !session.answered_current;
  if (asked && (!open || session.current_question_id !== asked)) {
    if (session.last_question_id === asked && session.last_result) {
      return { ...JSON.parse(session.last_result), server_now: nowIso() };
    }
    if (left) return { ...sessionState(session), ignored: true };
    if (session.status !== "playing") return { ...sessionState(session), closed: true, finished: true, question: null };
    throw closedError();
  }
  if (!open) throw closedError();

  const option = Number(body.option_index);
  const chose = !left && Number.isInteger(option) && option >= 0 && option <= 3;
  const late = !left && isLate(session);
  const questionId = session.current_question_id;
  let result;
  if (late && chose && asked && session.mode === "practice") result = skipQuestion(session);
  else if (late) result = { error: "Time is up", timed_out: true, ...applyAnswer(session, null, { left: true, holdNext: body.hold_next === true }) };
  else result = applyAnswer(session, chose ? option : null, { left, holdNext: body.hold_next === true });
  getDb().prepare("UPDATE game_sessions SET last_question_id = ?, last_result = ? WHERE id = ?").run(questionId, JSON.stringify(result), session.id);
  return result;
}

function applyAnswer(session, optionIndex, { left = false, holdNext = false } = {}) {
  const question = loadTriviaQuestion(session);
  const order = JSON.parse(session.option_order || "[]");
  const elapsed = Date.now() - new Date(session.served_at).getTime();
  let chosen = null;
  if (!left && Number.isInteger(optionIndex) && optionIndex >= 0 && optionIndex < order.length) {
    chosen = order[optionIndex];
  }
  const correct = Boolean(chosen && question && chosen === question.correct);
  getDb()
    .prepare(
      `INSERT INTO contest_answers (id, contest_id, session_id, user_id, question_id, chosen, correct, answered_at, elapsed_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(crypto.randomUUID(), session.contest_id, session.id, session.user_id, session.current_question_id, chosen, correct ? 1 : 0, nowIso(), elapsed);
  if (elapsed < 1000) {
    const fast = (session.fast_answers || 0) + 1;
    getDb().prepare("UPDATE game_sessions SET fast_answers = ? WHERE id = ?").run(fast, session.id);
    if (fast >= 5) flagGame(session.user_id, session.id, "fast_answers", `${fast} answers under 1 second`);
  }
  if (session.mode === "contest") {
    getDb().prepare("UPDATE contests SET last_answer_at = ? WHERE id = ?").run(nowIso(), session.contest_id);
  }
  let score = session.score;
  let lives = session.lives_left;
  let level = session.level;
  let index = session.question_index;
  if (correct) {
    score += 10;
    index += 1;
    if (index >= 10) {
      level += 1;
      index = 0;
    }
  } else {
    lives -= 1;
  }
  const limit = cupAttemptLimit(session);
  const askedCount = JSON.parse(session.used_ids || "[]").length;
  const finished = lives <= 0 || (limit && askedCount >= limit);
  getDb()
    .prepare(
      `UPDATE game_sessions
       SET score = ?, lives_left = ?, level = ?, question_index = ?, answered_current = 1, updated_at = ?
       WHERE id = ?`
    )
    .run(score, Math.max(0, lives), level, index, nowIso(), session.id);
  if (session.mode === "contest" && session.user_id) {
    // Ties go to the member who reached the score first, so only a right answer moves this time.
    getDb()
      .prepare("UPDATE contest_entries SET level = ?, score = ?, lives_used = ?, reached_at = CASE WHEN ? THEN ? ELSE reached_at END WHERE contest_id = ? AND user_id = ?")
      .run(level, score, session.lives_total - Math.max(0, lives), correct ? 1 : 0, nowIso(), session.contest_id, session.user_id);
  }
  let next = loadSession(session.id);
  let extra = {};
  const reveal = !correct && question ? answerReveal(session, question, chosen, !chosen) : null;
  if (finished) {
    if (session.mode === "contest") finishContestRun(next);
    else extra = finishPractice(next);
    next = loadSession(session.id);
    return {
      correct,
      finished: true,
      ...(reveal ? { reveal } : {}),
      ...sessionState(next),
      question: null,
      ...extra,
    };
  }
  if (holdNext && !correct && session.mode === "contest") {
    // The next question and its timer start when the member taps Try again.
    getDb().prepare("UPDATE game_sessions SET awaiting_next = 1 WHERE id = ?").run(session.id);
    return { correct, finished: false, ...(reveal ? { reveal } : {}), ...sessionState(next), waiting: true, question: null };
  }
  next = serveQuestion(next, mixFor(next));
  const served = loadTriviaQuestion(next);
  return {
    correct,
    finished: false,
    ...(reveal ? { reveal } : {}),
    ...sessionState(next),
    question: publicQuestion(next, served),
  };
}

function lagosLabel(iso) {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-GB", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" });
}

function contestWindow(contest) {
  const start = contest.starts_at ? new Date(contest.starts_at).getTime() : 0;
  if (contest.organiser_id && contest.ends_at) return { start, entryEnds: new Date(contest.ends_at).getTime() };
  return { start, entryEnds: start + 60 * 60 * 1000 };
}

function publicContest(contest, user) {
  const db = getDb();
  const entered = db.prepare("SELECT COUNT(*) AS count FROM contest_entries WHERE contest_id = ?").get(contest.id).count;
  const mine = user ? db.prepare("SELECT * FROM contest_entries WHERE contest_id = ? AND user_id = ?").get(contest.id, user.id) : null;
  const now = Date.now();
  const { start, entryEnds } = contestWindow(contest);
  const held = contest.organiser_hold === "suspended";
  const draft = contest.status === "draft";
  const playAgain = Boolean(contest.organiser_id && mine && mine.status === "finished" && attemptsLeft(contest, mine) > 0);
  return {
    id: contest.id,
    title: contest.title,
    description: contest.description || "",
    starts_at: contest.starts_at,
    starts_at_lagos: lagosLabel(contest.starts_at),
    max_participants: contest.max_participants,
    prize_first: contest.prize_first || "",
    prize_second: contest.prize_second || "",
    prize_third: contest.prize_third || "",
    status: contest.status,
    entered_count: entered,
    entry_open: Boolean(start) && now < entryEnds && contest.status !== "ended" && !held && !draft,
    play_open: Boolean(start) && now >= start && now < entryEnds && contest.status !== "ended" && !held && !draft,
    ended: contest.status === "ended",
    my_status: mine?.status || null,
    play_again: playAgain,
    game_type: contest.game_type || DEFAULT_GAME_TYPE,
    game_name: gameType(contest.game_type || DEFAULT_GAME_TYPE)?.name || "Trivia",
    server_now: nowIso(),
    ...(contest.organiser_id ? {
      organised_by: organiserName(contest),
      prize_text: contest.prize_text || contest.prize_first || "",
      ends_at: contest.ends_at,
      ends_at_lagos: lagosLabel(contest.ends_at),
      status_label: cupStatusLabel(contest, now),
      attempts_allowed: contest.attempts_allowed,
    } : {}),
  };
}

function rankedEntries(contestId) {
  const contest = getDb().prepare("SELECT organiser_id FROM contests WHERE id = ?").get(contestId);
  if (contest?.organiser_id) {
    return organiserResults(contestId).map((row) => ({
      user_id: row.user_id,
      display_name: row.name,
      level: row.level,
      score: row.score,
      premium_until: null,
    }));
  }
  return getDb()
    .prepare(
      `SELECT contest_entries.*, users.display_name, users.premium_until
       FROM contest_entries
       JOIN users ON users.id = contest_entries.user_id
       WHERE contest_entries.contest_id = ? AND contest_entries.status IN ('playing', 'finished')
         AND users.deleted_at IS NULL
       ORDER BY contest_entries.level DESC, contest_entries.score DESC, contest_entries.reached_at ASC`
    )
    .all(contestId);
}

function writeHall(contestId) {
  const contest = getDb().prepare("SELECT * FROM contests WHERE id = ?").get(contestId);
  if (!contest) return;
  if (contest.organiser_id && !contest.hall_approved_at) return;
  const prizes = [contest.prize_first, contest.prize_second, contest.prize_third];
  const top = rankedEntries(contestId).slice(0, 3);
  getDb().prepare("DELETE FROM hall_of_fame WHERE contest_id = ?").run(contestId);
  top.forEach((row, index) => {
    getDb()
      .prepare(
        `INSERT INTO hall_of_fame (contest_id, place, user_id, name, level, score, prize_text, paid, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`
      )
      .run(contestId, index + 1, row.user_id, row.display_name || "Member", row.level, row.score, prizes[index] || "", nowIso());
  });
}

export function maybeEndContest(contestId) {
  const db = getDb();
  const contest = db.prepare("SELECT * FROM contests WHERE id = ?").get(contestId);
  if (!contest || contest.status === "ended" || contest.status === "draft" || !contest.starts_at) return;
  if (contest.organiser_id) {
    const { start, end } = cupWindow(contest);
    const now = Date.now();
    if (now < start || now < end) return;
    db.prepare(`UPDATE contest_entries SET status = 'forfeited', finished_at = ? WHERE contest_id = ? AND status = 'entered'`).run(nowIso(), contestId);
    db.prepare(`UPDATE contest_entries SET status = 'finished', finished_at = ? WHERE contest_id = ? AND status = 'playing'`).run(nowIso(), contestId);
    db.prepare("UPDATE game_sessions SET status = 'finished', current_question_id = NULL WHERE contest_id = ? AND status = 'playing'").run(contestId);
    db.prepare("UPDATE game_engine_sessions SET status = 'finished', current_item_id = NULL, item_token = NULL WHERE contest_id = ? AND status = 'playing'").run(contestId);
    db.prepare("UPDATE contests SET status = 'ended', ended_at = ? WHERE id = ?").run(nowIso(), contestId);
    writeHall(contestId);
    return;
  }
  const { start, entryEnds } = contestWindow(contest);
  const now = Date.now();
  if (now < start) return;
  if (now >= entryEnds) {
    db.prepare(
      `UPDATE contest_entries SET status = 'forfeited', finished_at = ?
       WHERE contest_id = ? AND status = 'entered'`
    ).run(nowIso(), contestId);
  }
  const playing = db.prepare("SELECT COUNT(*) AS count FROM contest_entries WHERE contest_id = ? AND status = 'playing'").get(contestId).count;
  const idleFrom = contest.last_answer_at || contest.starts_at;
  const idle = now - new Date(idleFrom).getTime() >= 30 * 60 * 1000;
  if (playing && idle) {
    db.prepare("UPDATE contest_entries SET status = 'finished', finished_at = ? WHERE contest_id = ? AND status = 'playing'").run(nowIso(), contestId);
    db.prepare("UPDATE game_sessions SET status = 'finished', current_question_id = NULL WHERE contest_id = ? AND status = 'playing'").run(contestId);
    db.prepare("UPDATE game_engine_sessions SET status = 'finished', current_item_id = NULL, item_token = NULL WHERE contest_id = ? AND status = 'playing'").run(contestId);
  }
  const stillPlaying = db.prepare("SELECT COUNT(*) AS count FROM contest_entries WHERE contest_id = ? AND status = 'playing'").get(contestId).count;
  if (stillPlaying) return;
  if (now < entryEnds && !idle) return;
  db.prepare("UPDATE contests SET status = 'ended', ended_at = ? WHERE id = ?").run(nowIso(), contestId);
  writeHall(contestId);
}

export function writeApprovedHall(contestId) {
  writeHall(contestId);
}

export function forceEndContest(contestId) {
  const db = getDb();
  db.prepare("UPDATE contest_entries SET status = 'forfeited', finished_at = ? WHERE contest_id = ? AND status = 'entered'").run(nowIso(), contestId);
  db.prepare("UPDATE contest_entries SET status = 'finished', finished_at = ? WHERE contest_id = ? AND status = 'playing'").run(nowIso(), contestId);
  db.prepare("UPDATE game_sessions SET status = 'finished', current_question_id = NULL WHERE contest_id = ? AND status = 'playing'").run(contestId);
  db.prepare("UPDATE game_engine_sessions SET status = 'finished', current_item_id = NULL, item_token = NULL WHERE contest_id = ? AND status = 'playing'").run(contestId);
  db.prepare("UPDATE contests SET status = 'ended', ended_at = ? WHERE id = ?").run(nowIso(), contestId);
  writeHall(contestId);
}

async function sendContestEmail(user, subject, text) {
  if (!flags().contest_email_enabled) return;
  if (!user?.email || !user.email_contests) return;
  const provider = flags().email_provider;
  if (provider !== "resend" || !process.env.EMAIL_API_KEY || !process.env.EMAIL_FROM) return;
  let token = user.contest_unsub_token;
  if (!token) {
    token = crypto.randomBytes(16).toString("hex");
    getDb().prepare("UPDATE users SET contest_unsub_token = ? WHERE id = ?").run(token, user.id);
  }
  const base = publicAppUrl(null) || requestBase;
  const unsub = `${base}/api/contests/unsubscribe?token=${token}`;
  const body = base ? `${text}\n\n${base}\n\nUnsubscribe: ${unsub}` : `${text}\n\nUnsubscribe: ${unsub}`;
  await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.EMAIL_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM,
      to: user.email,
      subject,
      text: body,
    }),
  }).catch(() => {});
}

function notifyContest(contest, kind) {
  const members = getDb().prepare("SELECT * FROM users WHERE deleted_at IS NULL").all().filter((member) => memberCanJoin(contest, member));
  const text =
    kind === "start"
      ? `${contest.title} has started. Join the Hallelujah Cup now`
      : `New Hallelujah Cup: ${contest.title} starts ${lagosLabel(contest.starts_at)}`;
  for (const member of members) {
    notify(member.id, "contest", text);
    sendContestEmail(member, kind === "start" ? "Hallelujah Cup starting" : "New Hallelujah Cup", text).catch(() => {});
  }
}

export function tickContests() {
  const db = getDb();
  const contests = db.prepare("SELECT * FROM contests WHERE starts_at IS NOT NULL AND status != 'ended' AND status != 'draft'").all();
  const now = Date.now();
  for (const contest of contests) {
    const start = new Date(contest.starts_at).getTime();
    if (now >= start && !contest.start_notified_at) {
      notifyContest(contest, "start");
      if (contest.organiser_id) db.prepare("UPDATE contests SET start_notified_at = ?, status = 'live', questions_locked = 1 WHERE id = ?").run(nowIso(), contest.id);
      else db.prepare("UPDATE contests SET start_notified_at = ?, status = 'live' WHERE id = ?").run(nowIso(), contest.id);
    }
    maybeEndContest(contest.id);
  }
}

export function startContestScheduler() {
  setInterval(() => {
    try {
      tickContests();
    } catch (error) {
      console.error("Contest check failed", error.message);
    }
  }, 30 * 1000).unref?.();
}

export function seedGame() {
  const db = getDb();
  const count = db.prepare("SELECT COUNT(*) AS count FROM question_bank").get().count;
  if (!count) {
    const now = nowIso();
    const insert = db.prepare(
      `INSERT INTO question_bank
       (id, question, option_a, option_b, option_c, option_d, correct, difficulty, topic, status, active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'bible', 'approved', 1, ?, ?)`
    );
    for (const row of BIBLE_QUESTIONS) {
      insert.run(crypto.randomUUID(), row[0], row[1], row[2], row[3], row[4], row[5], row[6], now, now);
    }
  }
  const templates = db.prepare("SELECT COUNT(*) AS count FROM birthday_templates").get().count;
  if (!templates) {
    const insert = db.prepare("INSERT INTO birthday_templates (id, text, verse_ref, verse_text, active, note) VALUES (?, ?, ?, ?, 1, ?)");
    for (const row of BIRTHDAY_TEMPLATES) {
      insert.run(crypto.randomUUID(), row[0], row[1], row[2], "starter, please review");
    }
  }
  db.prepare("UPDATE contest_entries SET entered_at = COALESCE(entered_at, created_at) WHERE entered_at IS NULL").run();
}

export function winnerBadge(userId) {
  if (!userId) return null;
  const row = getDb()
    .prepare(
      `SELECT place, created_at FROM hall_of_fame
       WHERE user_id = ? AND created_at >= ?
       ORDER BY place ASC, created_at DESC LIMIT 1`
    )
    .get(userId, new Date(Date.now() - 30 * 864e5).toISOString());
  if (!row) return null;
  return { place: row.place, label: row.place === 1 ? "1st" : row.place === 2 ? "2nd" : "3rd" };
}

export function contestWins(userId) {
  return getDb()
    .prepare("SELECT place, contest_id, created_at FROM hall_of_fame WHERE user_id = ? ORDER BY created_at DESC")
    .all(userId);
}

function parseImport(text) {
  const lines = String(text || "").replace(/\r\n/g, "\n").split("\n");
  const blocks = [];
  let current = { start: 1, lines: [] };
  lines.forEach((line, index) => {
    if (!line.trim()) {
      if (current.lines.length) blocks.push(current);
      current = { start: index + 2, lines: [] };
      return;
    }
    current.lines.push({ n: index + 1, line });
  });
  if (current.lines.length) blocks.push(current);
  const questions = [];
  const errors = [];
  for (const block of blocks) {
    const fields = {};
    for (const item of block.lines) {
      const match = item.line.match(/^(topic|difficulty|question|a|b|c|d|correct|lesson|clause)\s*:(.*)$/i);
      if (!match) {
        errors.push({ line: item.n, error: "Expected field: value" });
        continue;
      }
      const key = match[1].toLowerCase();
      const raw = match[2].startsWith(" ") ? match[2].slice(1) : match[2];
      fields[key] = ["question", "a", "b", "c", "d"].includes(key) ? raw : raw.trim();
    }
    const missing = ["topic", "difficulty", "question", "a", "b", "c", "d", "correct"].filter((key) => !fields[key]);
    if (missing.length) errors.push({ line: block.start, error: `Missing ${missing.join(", ")}` });
    const topic = String(fields.topic || "").toLowerCase();
    const difficulty = Number(fields.difficulty);
    const correct = String(fields.correct || "").toLowerCase();
    if (fields.topic && !TOPICS.has(topic)) errors.push({ line: block.start, error: "Unknown topic" });
    if (fields.difficulty && (!Number.isInteger(difficulty) || difficulty < 1 || difficulty > 10)) {
      errors.push({ line: block.start, error: "Difficulty must be 1 to 10" });
    }
    if (fields.correct && !["a", "b", "c", "d"].includes(correct)) errors.push({ line: block.start, error: "Correct must be a, b, c, or d" });
    const lessonLine = block.lines.find((item) => /^lesson\s*:/i.test(item.line));
    const lessonDay = fields.lesson === undefined || fields.lesson === "" ? null : Number(fields.lesson);
    if (fields.lesson !== undefined && fields.lesson !== "" && (!Number.isInteger(lessonDay) || lessonDay < 1 || lessonDay > 30)) {
      errors.push({ line: lessonLine?.n || block.start, error: "Lesson must be a whole number from 1 to 30" });
    }
    const clauseLine = block.lines.find((item) => /^clause\s*:/i.test(item.line));
    const clauseNumber = fields.clause === undefined || fields.clause === "" ? null : Number(fields.clause);
    if (fields.clause !== undefined && fields.clause !== "" && (!Number.isInteger(clauseNumber) || clauseNumber < 1 || clauseNumber > 200)) {
      errors.push({ line: clauseLine?.n || block.start, error: "Clause must be a whole number from 1 to 200" });
    }
    const english = [fields.question, fields.a, fields.b, fields.c, fields.d].filter(Boolean).join(" ");
    if (english && !isEnglish(english)) errors.push({ line: block.start, error: "Questions must be in English" });
    questions.push({
      line: block.start,
      topic,
      difficulty,
      question: fields.question || "",
      option_a: fields.a || "",
      option_b: fields.b || "",
      option_c: fields.c || "",
      option_d: fields.d || "",
      correct,
      lesson_day: Number.isInteger(lessonDay) && lessonDay >= 1 && lessonDay <= 30 ? lessonDay : null,
      clause_number: Number.isInteger(clauseNumber) && clauseNumber >= 1 && clauseNumber <= 200 ? clauseNumber : null,
    });
  }
  return { questions, errors };
}

function yieldLoop() {
  return new Promise((resolve) => setImmediate(resolve));
}

async function parseImportChunks(text, onProgress) {
  const source = String(text ?? "");
  const lines = source.split(/\r?\n/);
  const blocks = [];
  let current = { start: 1, lines: [] };
  lines.forEach((line, index) => {
    if (!line.trim()) {
      if (current.lines.length) blocks.push(current);
      current = { start: index + 2, lines: [] };
      return;
    }
    current.lines.push({ n: index + 1, line });
  });
  if (current.lines.length) blocks.push(current);
  const questions = [];
  const errors = [];
  const total = blocks.length;
  for (let index = 0; index < blocks.length; index += 1) {
    const parsed = parseImport(blocks[index].lines.map((item) => item.line).join("\n"));
    for (const question of parsed.questions) questions.push({ ...question, line: blocks[index].start });
    for (const error of parsed.errors) errors.push({ ...error, line: blocks[index].start + error.line - 1 });
    if ((index + 1) % 200 === 0 || index + 1 === total) {
      if (onProgress) onProgress(index + 1, total);
      await yieldLoop();
    }
  }
  return { questions, errors, total };
}

function questionAdmin(row) {
  return {
    id: row.id,
    question: row.question,
    option_a: row.option_a,
    option_b: row.option_b,
    option_c: row.option_c,
    option_d: row.option_d,
    correct: row.correct,
    difficulty: row.difficulty,
    topic: row.topic,
    status: row.status,
    active: Boolean(row.active),
    hidden_at: row.hidden_at || "",
    lesson_day: row.lesson_day || null,
    clause_number: row.clause_number || null,
    course_key: row.course_key || "constitution",
  };
}

function importCounts(questions) {
  let created = 0;
  let updated = 0;
  for (const item of questions) {
    const existing = getDb().prepare("SELECT id FROM question_bank WHERE question = ?").get(item.question);
    if (existing) updated += 1;
    else created += 1;
  }
  return { created, updated };
}

function isEnglish(value) {
  return /^[\t\n\r\x20-\x7E\u00A0-\u024F\u2010-\u2027\u2030-\u205E]*$/.test(String(value || ""));
}

function contestTypeError(type, before, id) {
  if (!type) return [400, "Choose a game type from the list"];
  if (!type.flags.contest_eligible) return [400, `${type.name} cannot be used for contests`];
  if (before === type.key) return null;
  if (before && getDb().prepare("SELECT 1 FROM contest_entries WHERE contest_id = ? AND started_at IS NOT NULL").get(id)) {
    return [409, "The game type cannot change after members have started this contest"];
  }
  if (type.engine && !isGameLive(type)) return [400, `Enable ${type.name} and import items for it first`];
  if (type.engine && !liveCount(type.key, "server")) return [400, `Import more ${type.name} items. Contests need items kept on the server.`];
  return null;
}

/** Shared with the engine that runs the other games. */
export const engineHooks = { json, readBody, importLimit, audit, optionalUser, requireUser, rateLimit, flagGame, practiceSponsor, publicContest, maybeEndContest, tickContests };

export async function handleGame(req, res) {
  const url = new URL(req.url, "http://127.0.0.1");
  const path = url.pathname;
  const method = req.method || "GET";
  const owned =
    path.startsWith("/api/practice") ||
    path.startsWith("/api/game") ||
    path.startsWith("/api/contests") ||
    path === "/api/leaderboard" ||
    path === "/api/hall-of-fame" ||
    path.startsWith("/api/admin/questions") ||
    path.startsWith("/api/admin/contests") ||
    path === "/api/admin/game-mix" ||
    path === "/api/admin/game-offline" ||
    path === "/api/admin/game-flags" ||
    path.startsWith("/api/admin/birthday-templates");
  if (!owned) return false;
  requestBase = publicAppUrl(req);

  if (method === "GET" && path === "/api/contests/unsubscribe") {
    const token = url.searchParams.get("token") || "";
    if (token) getDb().prepare("UPDATE users SET email_contests = 0 WHERE contest_unsub_token = ?").run(token);
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end("<!doctype html><html><body><h1>Hallelujah Cup emails are off</h1><p>You will not receive Hallelujah Cup emails.</p></body></html>");
    return true;
  }

  if (method === "GET" && path === "/api/game/offline-pack") {
    const user = await optionalUser(req);
    const { pack, raw, compressed } = buildGamePack(user, settingsMix());
    res.writeHead(200, {
      "content-type": "application/gzip",
      "content-length": compressed.length,
      "cache-control": "no-store",
      "x-pack-compressed-bytes": String(compressed.length),
      "x-pack-uncompressed-bytes": String(raw.length),
      "x-pack-questions": String(pack.questions.length),
    });
    res.end(compressed);
    return true;
  }

  if (method === "GET" && path === "/api/game/study") {
    await optionalUser(req);
    json(res, 200, studyContent());
    return true;
  }

  if (method === "POST" && path === "/api/game/offline-sync") {
    const user = await requireUser(req);
    const body = await readBody(req, 2_000_000);
    json(res, 200, syncOfflineGame(user, body, { closeRound: (session) => finishPractice(session, { withSponsor: false }) }));
    return true;
  }

  if (path === "/api/admin/game-offline") {
    const user = await requireUser(req);
    requirePermission(user, "contests");
    if (method === "GET") {
      json(res, 200, poolSummary(settingsMix()));
      return true;
    }
    if (method === "POST") {
      const body = await readBody(req);
      const share = body?.offline_share;
      if (!Number.isInteger(share) || share < 0 || share > 100) {
        json(res, 400, { error: "Offline share of questions must be a whole number from 0 to 100" });
        return true;
      }
      getDb().prepare("UPDATE game_settings SET offline_share = ? WHERE id = 1").run(share);
      audit(user.id, "set_offline_share", String(share));
      json(res, 200, poolSummary(settingsMix()));
      return true;
    }
  }

  if (method === "GET" && path === "/api/leaderboard") {
    const leaders = getDb()
      .prepare(
        `SELECT display_name, practice_level, practice_score, premium_until, photo_url, avatar_url
         FROM users
         WHERE deleted_at IS NULL AND practice_level > 0
         ORDER BY practice_level DESC, practice_score DESC, practice_reached_at ASC
         LIMIT 50`
      )
      .all()
      .map((row, index) => ({
        rank: index + 1,
        name: row.display_name || "Member",
        level: row.practice_level,
        score: row.practice_score,
        premium: isPremium(row),
        photo_url: row.avatar_url || row.photo_url || "",
      }));
    json(res, 200, { leaders });
    return true;
  }

  if (method === "GET" && path === "/api/hall-of-fame") {
    const contests = getDb().prepare("SELECT id, title, ended_at FROM contests WHERE status = 'ended' ORDER BY ended_at DESC").all();
    const cards = contests.map((contest) => ({
      ...contest,
      places: getDb().prepare(
        `SELECT hall_of_fame.place, hall_of_fame.name, hall_of_fame.prize_text, hall_of_fame.paid, hall_of_fame.level, hall_of_fame.score
         FROM hall_of_fame
         LEFT JOIN users ON users.id = hall_of_fame.user_id
         WHERE hall_of_fame.contest_id = ?
           AND (users.id IS NULL OR ((users.deleted_at IS NULL OR users.deleted_at = '') AND users.purged_at IS NULL))
         ORDER BY hall_of_fame.place`
      ).all(contest.id),
    }));
    const { teamHall } = await import("./teams.js");
    json(res, 200, { contests: [...cards, ...teamHall()] });
    return true;
  }

  if (method === "GET" && path === "/api/contests") {
    const user = await optionalUser(req);
    tickContests();
    const contests = getDb().prepare("SELECT * FROM contests ORDER BY created_at DESC").all()
      .filter((contest) => !contest.organiser_id || (contest.status !== "draft" && memberCanJoin(contest, user)))
      .map((contest) => publicContest(contest, user));
    json(res, 200, { contests });
    return true;
  }

  if (method === "GET" && path.startsWith("/api/contests/") && path.endsWith("/leaderboard")) {
    const id = path.slice("/api/contests/".length, -"/leaderboard".length);
    tickContests();
    const rows = rankedEntries(id).map((row, index) => ({
      rank: index + 1,
      name: row.display_name || "Member",
      level: row.level,
      score: row.score,
      premium: isPremium(row),
      two_lives: isPremium(row),
    }));
    json(res, 200, { leaders: rows });
    return true;
  }

  if (method === "POST" && path === "/api/contests/enter") {
    const user = await requireUser(req);
    const body = await readBody(req);
    tickContests();
    const contest = getDb().prepare("SELECT * FROM contests WHERE id = ?").get(body.contest_id);
    if (!contest) {
      json(res, 404, { error: "This Hallelujah Cup round is not available." });
      return true;
    }
    const view = publicContest(contest, user);
    if (contest.organiser_id && !memberCanJoin(contest, user)) {
      json(res, 403, { error: "You cannot join this cup" });
      return true;
    }
    if (!view.entry_open) {
      json(res, 409, { error: "Entry is closed" });
      return true;
    }
    const existing = getDb().prepare("SELECT * FROM contest_entries WHERE contest_id = ? AND user_id = ?").get(contest.id, user.id);
    if (existing) {
      json(res, 200, { ok: true, contest: publicContest(contest, user) });
      return true;
    }
    if (contest.max_participants && view.entered_count >= contest.max_participants) {
      json(res, 409, { error: "This Hallelujah Cup round is full" });
      return true;
    }
    const now = nowIso();
    getDb()
      .prepare(
        `INSERT INTO contest_entries (user_id, contest_id, score, created_at, entered_at, level, lives_used, status)
         VALUES (?, ?, 0, ?, ?, 1, 0, 'entered')`
      )
      .run(user.id, contest.id, now, now);
    json(res, 200, { ok: true, contest: publicContest(getDb().prepare("SELECT * FROM contests WHERE id = ?").get(contest.id), user) });
    return true;
  }

  if (method === "POST" && (path === "/api/practice/start" || path === "/api/contests/play")) {
    const user = await optionalUser(req);
    const body = await readBody(req);
    rateLimit(user?.id || body.guest_id || req.socket.remoteAddress || "guest");
    let mode = "practice";
    let contest = null;
    let lives = 1;
    if (path === "/api/contests/play") {
      if (!user) {
        json(res, 401, { error: "Please login" });
        return true;
      }
      tickContests();
      contest = getDb().prepare("SELECT * FROM contests WHERE id = ?").get(body.contest_id);
      if (!contest) {
        json(res, 404, { error: "This Hallelujah Cup round is not available." });
        return true;
      }
      const view = publicContest(contest, user);
      if (contest.organiser_id && !memberCanJoin(contest, user)) {
        json(res, 403, { error: "You cannot join this cup" });
        return true;
      }
      if (!view.play_open) {
        json(res, 409, { error: "This Hallelujah Cup round is not open for play" });
        return true;
      }
      if ((contest.game_type || DEFAULT_GAME_TYPE) !== DEFAULT_GAME_TYPE) {
        json(res, 409, { error: "Please refresh the app to play this Hallelujah Cup round" });
        return true;
      }
      let entry = getDb().prepare("SELECT * FROM contest_entries WHERE contest_id = ? AND user_id = ?").get(contest.id, user.id);
      if (!entry) {
        if (contest.max_participants && view.entered_count >= contest.max_participants) {
          json(res, 409, { error: "This Hallelujah Cup round is full" });
          return true;
        }
        const now = nowIso();
        getDb()
          .prepare(
            `INSERT INTO contest_entries (user_id, contest_id, score, created_at, entered_at, level, lives_used, status)
             VALUES (?, ?, 0, ?, ?, 1, 0, 'entered')`
          )
          .run(user.id, contest.id, now, now);
        entry = getDb().prepare("SELECT * FROM contest_entries WHERE contest_id = ? AND user_id = ?").get(contest.id, user.id);
      }
      const opened = entry.status === "playing"
        ? getDb().prepare("SELECT * FROM game_sessions WHERE contest_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1").get(contest.id, user.id)
        : null;
      if (opened && opened.status === "playing" && !opened.answered_current && !opened.last_question_id && Date.now() - new Date(opened.served_at).getTime() < 60_000) {
        // The first reply was lost on the way, so give the member the same first question.
        json(res, 200, { ...sessionState(opened), question: currentQuestion(opened) });
        return true;
      }
      const again = contest.organiser_id && entry.status === "finished" && attemptsLeft(contest, entry) > 0;
      if (!again && (entry.started_at || entry.status !== "entered")) {
        json(res, 409, { error: "You already played this Hallelujah Cup round" });
        return true;
      }
      mode = "contest";
      lives = isPremium(user) ? 2 : 1;
      getDb()
        .prepare("UPDATE contest_entries SET status = 'playing', started_at = ?, reached_at = ?, attempts_used = COALESCE(attempts_used, 0) + 1 WHERE contest_id = ? AND user_id = ?")
        .run(nowIso(), nowIso(), contest.id, user.id);
    } else if (!user && !body.guest_id && !body.guest_key) {
      json(res, 400, { error: "Guest id required" });
      return true;
    }
    const guestKey = user ? null : String(body.guest_key || body.guest_id).slice(0, 80);
    const id = crypto.randomUUID();
    const now = nowIso();
    getDb()
      .prepare(
        `INSERT INTO game_sessions
         (id, user_id, guest_id, mode, contest_id, level, question_index, score, lives_left, lives_total, status, used_ids, answered_current, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, 0, 0, ?, ?, 'playing', '[]', 1, ?, ?)`
      )
      .run(id, user?.id || null, guestKey, mode, contest?.id || null, lives, lives, now, now);
    const session = serveQuestion(loadSession(id), mixFor(loadSession(id)));
    const question = loadTriviaQuestion(session);
    json(res, 200, { ...sessionState(session), question: publicQuestion(session, question) });
    return true;
  }

  if (method === "POST" && (path === "/api/practice/answer" || path === "/api/game/answer" || path === "/api/practice/leave" || path === "/api/game/leave")) {
    const user = await optionalUser(req);
    const body = await readBody(req);
    const session = loadSession(body.session_id);
    // Sending an already judged answer again after a lost reply must not use up the member's attempts.
    if (!body.question_id || session?.last_question_id !== body.question_id) rateLimit(user?.id || body.guest_id || "guest");
    if (!ownsSession(session, user, requestGuest(body)) || session.source === "offline") {
      json(res, 404, { error: "Game not found" });
      return true;
    }
    if (path.endsWith("/leave")) {
      const switches = (session.tab_switches || 0) + 1;
      getDb().prepare("UPDATE game_sessions SET tab_switches = ? WHERE id = ?").run(switches, session.id);
      if (switches >= 3) flagGame(session.user_id, session.id, "tab_switching", `${switches} times`);
      if (session.answered_current || session.status !== "playing") {
        json(res, 200, { ...sessionState(loadSession(session.id)), ignored: true });
        return true;
      }
      json(res, 200, answerQuestion(loadSession(session.id), body, { left: true }));
      return true;
    }
    const result = answerQuestion(session, body);
    json(res, result.timed_out ? 409 : 200, result);
    return true;
  }

  if (method === "POST" && path === "/api/game/next") {
    const user = await requireUser(req);
    const body = await readBody(req);
    let session = loadSession(body.session_id);
    if (!ownsSession(session, user, null) || session.mode !== "contest") {
      json(res, 404, { error: "Game not found" });
      return true;
    }
    if (session.status !== "playing") {
      json(res, 200, { ...sessionState(session), closed: true, finished: true, question: null });
      return true;
    }
    if (session.awaiting_next) session = serveQuestion(session, mixFor(session));
    json(res, 200, { ...sessionState(session), question: currentQuestion(session) });
    return true;
  }

  if (method === "POST" && path === "/api/practice/merge") {
    const user = await requireUser(req);
    const body = await readBody(req);
    const guestRuns = Math.max(0, Math.min(10000, Number(body.guest_runs) || 0));
    if (guestRuns) getDb().prepare("UPDATE users SET practice_runs = practice_runs + ? WHERE id = ?").run(guestRuns, user.id);
    const updated = getDb().prepare("SELECT practice_runs FROM users WHERE id = ?").get(user.id);
    json(res, 200, { practice_runs: updated.practice_runs });
    return true;
  }

  if (method === "GET" && path === "/api/practice/sponsor") {
    const user = await optionalUser(req);
    const guestRuns = Number(url.searchParams.get("runs") || 0);
    const runs = user ? user.practice_runs : guestRuns;
    if (!runs || runs % 20 !== 0) {
      json(res, 200, { sponsor: null });
      return true;
    }
    json(res, 200, { sponsor: practiceSponsor(user) });
    return true;
  }

  if (method === "POST" && path === "/api/admin/contests") {
    const user = await requireUser(req);
    requirePermission(user, "contests");
    const body = await readBody(req);
    const title = String(body.title || "").trim();
    if (!title) {
      json(res, 400, { error: "Title is required" });
      return true;
    }
    const starts = body.starts_at ? new Date(body.starts_at) : null;
    if (!starts || Number.isNaN(starts.getTime())) {
      json(res, 400, { error: "Start date and time are required" });
      return true;
    }
    const id = body.id || crypto.randomUUID();
    const mix = JSON.stringify(parseMix(body.topic_mix || { bible: 100 }));
    const override = body.group_mix ? readGroupMix(body.group_mix) : null;
    if (body.group_mix && !override) {
      json(res, 400, { error: "The four percentages must add up to 100" });
      return true;
    }
    const max = body.max_participants === "" || body.max_participants == null ? null : Number(body.max_participants);
    const before = body.id ? getDb().prepare("SELECT game_type FROM contests WHERE id = ?").get(body.id)?.game_type : null;
    const chosenType = gameType(body.game_type === undefined || body.game_type === "" ? before || DEFAULT_GAME_TYPE : body.game_type);
    const typeError = contestTypeError(chosenType, before, id);
    if (typeError) {
      json(res, typeError[0], { error: typeError[1] });
      return true;
    }
    if (body.id) {
      getDb()
        .prepare(
          `UPDATE contests SET title = ?, description = ?, starts_at = ?, max_participants = ?, prize_first = ?, prize_second = ?, prize_third = ?, status = ?, topic_mix = ?, mix_custom = ?, mix_bible = ?, mix_constitution = ?, mix_hymns = ?, mix_order = ?
           WHERE id = ?`
        )
        .run(title, String(body.description || ""), starts.toISOString(), max, body.prize_first || "", body.prize_second || "", body.prize_third || "", body.status || "scheduled", mix, override ? 1 : 0, override?.bible ?? null, override?.constitution ?? null, override?.hymns ?? null, override?.order_of_service ?? null, id);
      if (before && before !== chosenType.key) getDb().prepare("UPDATE contests SET game_type = ? WHERE id = ?").run(chosenType.key, id);
      audit(user.id, "edit_contest", id);
    } else {
      getDb()
        .prepare(
          `INSERT INTO contests (id, title, created_at, description, starts_at, max_participants, prize_first, prize_second, prize_third, status, topic_mix, mix_custom, mix_bible, mix_constitution, mix_hymns, mix_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(id, title, nowIso(), String(body.description || ""), starts.toISOString(), max, body.prize_first || "", body.prize_second || "", body.prize_third || "", body.status || "scheduled", mix, override ? 1 : 0, override?.bible ?? null, override?.constitution ?? null, override?.hymns ?? null, override?.order_of_service ?? null);
      if (chosenType.engine) getDb().prepare("UPDATE contests SET game_type = ? WHERE id = ?").run(chosenType.key, id);
      audit(user.id, "create_contest", id);
      notifyContest(getDb().prepare("SELECT * FROM contests WHERE id = ?").get(id), "new");
    }
    json(res, body.id ? 200 : 201, { id });
    return true;
  }

  if (method === "GET" && path === "/api/admin/contests") {
    const user = await requireUser(req);
    requirePermission(user, "contests");
    json(res, 200, {
      contests: getDb().prepare("SELECT * FROM contests ORDER BY created_at DESC").all(),
      practice_mix: parseMix(getDb().prepare("SELECT practice_mix FROM game_settings WHERE id = 1").get()?.practice_mix),
      bible_percent: getDb().prepare("SELECT bible_percent FROM game_settings WHERE id = 1").get()?.bible_percent ?? 70,
      group_mix: settingsMix(),
      contest_allowance_seconds: contestAllowance(),
      flags: getDb().prepare("SELECT * FROM game_flags ORDER BY created_at DESC LIMIT 50").all(),
      hall: getDb().prepare("SELECT * FROM hall_of_fame ORDER BY created_at DESC LIMIT 50").all(),
    });
    return true;
  }

  if (method === "POST" && path === "/api/admin/contests/force-end") {
    const user = await requireUser(req);
    requirePermission(user, "contests");
    const body = await readBody(req);
    forceEndContest(body.id);
    audit(user.id, "force_end_contest", body.id);
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "POST" && path === "/api/admin/contests/paid") {
    const user = await requireUser(req);
    requirePermission(user, "contests");
    const body = await readBody(req);
    getDb().prepare("UPDATE hall_of_fame SET paid = 1 WHERE contest_id = ? AND place = ?").run(body.contest_id, Number(body.place));
    audit(user.id, "mark_prize_paid", `${body.contest_id}:${body.place}`);
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "POST" && path === "/api/admin/contests/disqualify") {
    const user = await requireUser(req);
    requirePermission(user, "contests");
    const body = await readBody(req);
    getDb().prepare("UPDATE contest_entries SET status = 'disqualified' WHERE contest_id = ? AND user_id = ?").run(body.contest_id, body.user_id);
    const contest = getDb().prepare("SELECT status FROM contests WHERE id = ?").get(body.contest_id);
    if (contest?.status === "ended") writeHall(body.contest_id);
    audit(user.id, "disqualify_contest", `${body.contest_id}:${body.user_id}`);
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "POST" && path === "/api/admin/game-mix") {
    const user = await requireUser(req);
    requirePermission(user, "contests");
    const body = await readBody(req);
    const allowance = body.contest_allowance_seconds;
    if (allowance !== undefined && (!Number.isInteger(allowance) || allowance < 0 || allowance > 30)) {
      json(res, 400, { error: "Extra seconds for slow networks must be a whole number from 0 to 30" });
      return true;
    }
    if (body.reset) {
      getDb()
        .prepare("UPDATE game_settings SET mix_bible = 70, mix_constitution = 13, mix_hymns = 12, mix_order = 5, contest_allowance_seconds = 6 WHERE id = 1")
        .run();
    } else if (body.group_mix) {
      const mix = readGroupMix(body.group_mix);
      if (!mix) {
        json(res, 400, { error: "The four percentages must add up to 100" });
        return true;
      }
      getDb()
        .prepare("UPDATE game_settings SET mix_bible = ?, mix_constitution = ?, mix_hymns = ?, mix_order = ? WHERE id = 1")
        .run(mix.bible, mix.constitution, mix.hymns, mix.order_of_service);
    } else if (body.practice_mix) {
      getDb().prepare("UPDATE game_settings SET practice_mix = ? WHERE id = 1").run(JSON.stringify(parseMix(body.practice_mix)));
    }
    if (body.contest_id) {
      getDb().prepare("UPDATE contests SET topic_mix = ? WHERE id = ?").run(JSON.stringify(parseMix(body.topic_mix)), body.contest_id);
    }
    audit(user.id, "set_topic_mix", body.contest_id || "practice");
    if (allowance !== undefined && !body.reset) {
      getDb().prepare("UPDATE game_settings SET contest_allowance_seconds = ? WHERE id = 1").run(allowance);
      audit(user.id, "set_contest_allowance", `${allowance} seconds`);
    }
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "GET" && path === "/api/admin/questions") {
    const user = await requireUser(req);
    requirePermission(user, "contests");
    const totals = getDb()
      .prepare("SELECT topic, COUNT(*) AS count FROM question_bank WHERE hidden_at IS NULL GROUP BY topic ORDER BY topic")
      .all();
    const phrase = String(url.searchParams.get("q") || "").trim();
    const lessonRaw = String(url.searchParams.get("lesson") || "").trim();
    const lessonDay = lessonRaw ? Number(lessonRaw) : null;
    const clauseRaw = String(url.searchParams.get("clause") || "").trim();
    const clauseNumber = clauseRaw ? Number(clauseRaw) : null;
    const topicFilter = String(url.searchParams.get("topic") || "").trim();
    if (topicFilter && !TOPICS.has(topicFilter)) {
      json(res, 400, { error: "Unknown topic" });
      return true;
    }
    if (lessonRaw && (!Number.isInteger(lessonDay) || lessonDay < 1 || lessonDay > 30)) {
      json(res, 400, { error: "Lesson must be a whole number from 1 to 30" });
      return true;
    }
    if (clauseRaw && (!Number.isInteger(clauseNumber) || clauseNumber < 1 || clauseNumber > 200)) {
      json(res, 400, { error: "Clause must be a whole number from 1 to 200" });
      return true;
    }
    if (!phrase && !lessonDay && !clauseNumber && !topicFilter) {
      json(res, 200, { totals, questions: [] });
      return true;
    }
    const like = `%${phrase.replace(/[%_]/g, "")}%`;
    const questions = getDb()
      .prepare(
        `SELECT * FROM question_bank
         WHERE (? = '' OR question LIKE ? OR option_a LIKE ? OR option_b LIKE ? OR option_c LIKE ? OR option_d LIKE ?)
           AND (? IS NULL OR lesson_day = ?)
           AND (? IS NULL OR clause_number = ?)
           AND (? = '' OR topic = ?)
         ORDER BY updated_at DESC LIMIT 50`
      )
      .all(phrase, like, like, like, like, like, lessonDay, lessonDay, clauseNumber, clauseNumber, topicFilter, topicFilter)
      .map(questionAdmin);
    json(res, 200, { totals, questions });
    return true;
  }

  if (method === "POST" && path === "/api/admin/questions") {
    const user = await requireUser(req);
    requirePermission(user, "contests");
    const body = await readBody(req);
    const topic = String(body.topic || "");
    const correct = String(body.correct || "").toLowerCase();
    const difficulty = Number(body.difficulty);
    if (!TOPICS.has(topic) || !["a", "b", "c", "d"].includes(correct) || !Number.isInteger(difficulty) || difficulty < 1 || difficulty > 10) {
      json(res, 400, { error: "Check topic, difficulty, and correct answer" });
      return true;
    }
    const lessonDay = body.lesson_day === "" || body.lesson_day === null || body.lesson_day === undefined ? null : Number(body.lesson_day);
    if (lessonDay !== null && (!Number.isInteger(lessonDay) || lessonDay < 1 || lessonDay > 30)) {
      json(res, 400, { error: "Lesson must be a whole number from 1 to 30" });
      return true;
    }
    const clauseNumber = body.clause_number === "" || body.clause_number === null || body.clause_number === undefined ? null : Number(body.clause_number);
    if (clauseNumber !== null && (!Number.isInteger(clauseNumber) || clauseNumber < 1 || clauseNumber > 200)) {
      json(res, 400, { error: "Clause must be a whole number from 1 to 200" });
      return true;
    }
    const courseKey = body.course_key === "order_of_service" ? "order_of_service" : "constitution";
    if (![body.question, body.option_a, body.option_b, body.option_c, body.option_d].every(isEnglish)) {
      json(res, 400, { error: "Questions must be in English" });
      return true;
    }
    const now = nowIso();
    if (body.id) {
      getDb()
        .prepare(
          `UPDATE question_bank SET question = ?, option_a = ?, option_b = ?, option_c = ?, option_d = ?, correct = ?, difficulty = ?, topic = ?, lesson_day = ?, clause_number = ?, course_key = ?, status = 'approved', active = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(body.question, body.option_a, body.option_b, body.option_c, body.option_d, correct, difficulty, topic, lessonDay, clauseNumber, courseKey, body.active === false ? 0 : 1, now, body.id);
      audit(user.id, "edit_question", body.id);
      json(res, 200, { id: body.id });
      return true;
    }
    const id = crypto.randomUUID();
    getDb()
      .prepare(
        `INSERT INTO question_bank
         (id, question, option_a, option_b, option_c, option_d, correct, difficulty, topic, lesson_day, clause_number, course_key, status, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved', 1, ?, ?)`
      )
      .run(id, body.question, body.option_a, body.option_b, body.option_c, body.option_d, correct, difficulty, topic, lessonDay, clauseNumber, courseKey, now, now);
    audit(user.id, "add_question", id);
    json(res, 201, { id });
    return true;
  }

  if (method === "POST" && path === "/api/admin/questions/approve") {
    const user = await requireUser(req);
    requirePermission(user, "contests");
    json(res, 410, { error: "Questions go live when they are saved or imported" });
    return true;
  }

  if (method === "POST" && path === "/api/admin/questions/hide") {
    const user = await requireUser(req);
    requirePermission(user, "contests");
    const body = await readBody(req);
    getDb().prepare("UPDATE question_bank SET active = 0, hidden_at = ?, updated_at = ? WHERE id = ?").run(nowIso(), nowIso(), body.id);
    audit(user.id, "hide_question", body.id);
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "POST" && path === "/api/admin/questions/restore") {
    const user = await requireUser(req);
    requirePermission(user, "contests");
    const body = await readBody(req);
    const row = getDb().prepare("SELECT * FROM question_bank WHERE id = ?").get(body.id);
    if (!row || !row.hidden_at) {
      json(res, 404, { error: "Question not found" });
      return true;
    }
    const age = Date.now() - new Date(row.hidden_at).getTime();
    if (age > 30 * 864e5 && !isMasterUser(user)) {
      json(res, 403, { error: "This question can no longer be restored" });
      return true;
    }
    getDb().prepare("UPDATE question_bank SET active = 1, hidden_at = NULL, status = 'approved', updated_at = ? WHERE id = ?").run(nowIso(), body.id);
    audit(user.id, "restore_question", body.id);
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "POST" && path === "/api/admin/questions/delete") {
    const user = await requireUser(req);
    requirePermission(user, "contests");
    if (!isMasterUser(user)) {
      json(res, 403, { error: "Lead admin only" });
      return true;
    }
    const body = await readBody(req);
    getDb().prepare("DELETE FROM question_bank WHERE id = ?").run(body.id);
    audit(user.id, "delete_question", body.id);
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "POST" && path === "/api/admin/questions/deactivate") {
    const user = await requireUser(req);
    requirePermission(user, "contests");
    const body = await readBody(req);
    getDb().prepare("UPDATE question_bank SET active = 0, updated_at = ? WHERE id = ?").run(nowIso(), body.id);
    audit(user.id, "deactivate_question", body.id);
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "POST" && (path === "/api/admin/questions/preview" || path === "/api/admin/questions/import")) {
    const user = await requireUser(req);
    requirePermission(user, "contests");
    const limit = importLimit();
    const contentType = String(req.headers["content-type"] || "");
    let text = "";
    let fileName = "paste";
    let parsed;
    const wantsProgress = req.headers["x-import-progress"] === "1";
    if (contentType.toLowerCase().startsWith("multipart/form-data")) {
      let raw;
      try {
        raw = await readRaw(req, limit + 1_048_576);
      } catch (error) {
        if (error.status === 413) {
          json(res, 413, { error: `Your file is ${((error.bytes || limit) / (1024 * 1024)).toFixed(2)} MB; the limit is ${(limit / (1024 * 1024)).toFixed(0)} MB, split it in two` });
          return true;
        }
        throw error;
      }
      const upload = parseMultipart(raw, contentType);
      if (!upload.file?.filename) {
        json(res, 400, { error: "Choose an .xlsx, .csv, or .txt file" });
        return true;
      }
      fileName = upload.file.filename.split(/[/\\]/).pop() || "questions";
      if (upload.file.body.length > limit) {
        json(res, 413, { error: `Your file is ${(upload.file.body.length / (1024 * 1024)).toFixed(2)} MB; the limit is ${(limit / (1024 * 1024)).toFixed(0)} MB, split it in two` });
        return true;
      }
      const fileParsed = await parseQuestionFile(fileName, upload.file.body);
      if (fileParsed.text != null) text = fileParsed.text;
      else parsed = fileParsed;
    } else {
      let body;
      try {
        body = await readBody(req, limit + 1_048_576, true);
      } catch (error) {
        if (error.status === 413) {
          json(res, 413, { error: pasteTooLarge(Math.max(error.bytes || limit + 1, limit + 1), limit).message });
          return true;
        }
        throw error;
      }
      text = body.text == null ? "" : String(body.text);
      fileName = String(body.filename || "paste").split(/[/\\]/).pop() || "paste";
      const bytes = Buffer.byteLength(text, "utf8");
      if (bytes > limit) {
        json(res, 413, { error: pasteTooLarge(bytes, limit).message });
        return true;
      }
    }
    if (wantsProgress) {
      res.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" });
      res.write(`${JSON.stringify({ checked: 0, total: 0 })}\n`);
    }
    if (!parsed) {
      parsed = await parseImportChunks(text, (checked, total) => {
        if (wantsProgress) res.write(`${JSON.stringify({ checked, total })}\n`);
      });
      parsed.rowsRead = parsed.questions.length;
    } else if (wantsProgress) {
      res.write(`${JSON.stringify({ checked: parsed.questions.length, total: parsed.questions.length })}\n`);
    }
    parsed.errors = (parsed.errors || []).map((error) => ({ ...error, row: error.row || error.line }));
    const counts = importCounts(parsed.questions);
    const breakdown = importBreakdown(parsed.questions);
    const summary = `${counts.created} new, ${counts.updated} updated, ${parsed.errors.length} errors`;
    const previewBody = {
      count: parsed.questions.length,
      rows_read: parsed.rowsRead ?? parsed.questions.length,
      created: counts.created,
      updated: counts.updated,
      errors: parsed.errors,
      summary,
      characters: text.length,
      file_name: fileName,
      by_topic: breakdown.by_topic,
      by_difficulty: breakdown.by_difficulty,
      preview: parsed.questions.slice(0, 20).map((item) => ({ line: item.line, question: item.question, topic: item.topic, difficulty: item.difficulty, lesson_day: item.lesson_day, clause_number: item.clause_number })),
    };
    if (path.endsWith("/preview") || parsed.errors.length) {
      const status = parsed.errors.length && path.endsWith("/import") ? 400 : 200;
      if (wantsProgress) {
        res.write(`${JSON.stringify({ done: true, status, ...previewBody })}\n`);
        res.end();
      } else json(res, status, previewBody);
      return true;
    }
    backupBeforeImport(parsed.questions.length);
    const now = nowIso();
    const insert = getDb().prepare(
      `INSERT INTO question_bank
       (id, question, option_a, option_b, option_c, option_d, correct, difficulty, topic, lesson_day, clause_number, course_key, status, active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'constitution', 'approved', 1, ?, ?)`
    );
    const update = getDb().prepare(
      `UPDATE question_bank
       SET option_a = ?, option_b = ?, option_c = ?, option_d = ?, correct = ?, difficulty = ?, topic = ?,
           lesson_day = COALESCE(?, lesson_day), clause_number = COALESCE(?, clause_number), status = 'approved', active = 1, updated_at = ?
       WHERE id = ?`
    );
    for (let index = 0; index < parsed.questions.length; index += 1) {
      const item = parsed.questions[index];
      const existing = getDb().prepare("SELECT id FROM question_bank WHERE question = ?").get(item.question);
      if (existing) {
        update.run(item.option_a, item.option_b, item.option_c, item.option_d, item.correct, item.difficulty, item.topic, item.lesson_day, item.clause_number, now, existing.id);
      } else {
        insert.run(crypto.randomUUID(), item.question, item.option_a, item.option_b, item.option_c, item.option_d, item.correct, item.difficulty, item.topic, item.lesson_day, item.clause_number, now, now);
      }
      if ((index + 1) % 200 === 0) {
        if (wantsProgress) res.write(`${JSON.stringify({ checked: index + 1, total: parsed.questions.length, importing: true })}\n`);
        await yieldLoop();
      }
    }
    audit(user.id, "import_questions", `${fileName} ${parsed.questions.length}`);
    const totals = getDb()
      .prepare("SELECT topic, COUNT(*) AS count FROM question_bank WHERE hidden_at IS NULL GROUP BY topic ORDER BY topic")
      .all();
    const result = { imported: parsed.questions.length, created: counts.created, updated: counts.updated, summary, errors: [], totals, file_name: fileName };
    if (wantsProgress) {
      res.write(`${JSON.stringify({ done: true, status: 200, ...result })}\n`);
      res.end();
    } else json(res, 200, result);
    return true;
  }

  if (method === "GET" && path === "/api/admin/birthday-templates") {
    const user = await requireUser(req);
    requirePermission(user, "birthdays");
    json(res, 200, { templates: getDb().prepare("SELECT * FROM birthday_templates ORDER BY verse_ref").all() });
    return true;
  }

  if (method === "POST" && path === "/api/admin/birthday-templates") {
    const user = await requireUser(req);
    requirePermission(user, "birthdays");
    const body = await readBody(req);
    if (body.id) {
      getDb()
        .prepare("UPDATE birthday_templates SET text = ?, verse_ref = ?, verse_text = ?, active = ? WHERE id = ?")
        .run(body.text || "", body.verse_ref || "", body.verse_text || "", body.active === false ? 0 : 1, body.id);
    } else {
      getDb()
        .prepare("INSERT INTO birthday_templates (id, text, verse_ref, verse_text, active, note) VALUES (?, ?, ?, ?, 1, '')")
        .run(crypto.randomUUID(), body.text || "", body.verse_ref || "", body.verse_text || "");
    }
    audit(user.id, "save_birthday_template", body.id || "new");
    json(res, 200, { ok: true });
    return true;
  }

  json(res, 404, { error: "Not found" });
  return true;
}
