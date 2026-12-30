import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync, gunzipSync } from "node:zlib";
import { getDb, withTransaction } from "./db.js";
import { isPremium } from "./part2.js";
import { calendarDate, nextStreak } from "./calendar.js";
import { questionPool } from "./question-pool.js";
import { enginePackGames } from "./game-items.js";
import { STUDY_BIBLE_REFS } from "./study-bible-refs.js";

const root = path.dirname(fileURLToPath(import.meta.url));
export const MAX_SYNC_LEVELS = 100;

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function invalid(message) {
  fail(400, message);
}

let bible;
let constitution;

function loadBible() {
  if (!bible) {
    try {
      const file = fs.readdirSync(path.join(root, "public")).find((name) => /^kjv-.*\.json\.gz$/.test(name));
      bible = file ? JSON.parse(gunzipSync(fs.readFileSync(path.join(root, "public", file))).toString("utf8")) : [];
    } catch {
      bible = [];
    }
  }
  return bible;
}

function loadConstitution() {
  if (!constitution) {
    try {
      const data = JSON.parse(fs.readFileSync(path.join(root, "seed", "constitution.json"), "utf8"));
      constitution = new Map(data.clauses.map((clause) => [Number(clause.number), clause]));
    } catch {
      constitution = new Map();
    }
  }
  return constitution;
}

export function offlineShare() {
  return getDb().prepare("SELECT offline_share FROM game_settings WHERE id = 1").get()?.offline_share ?? 25;
}

export function ensureQuestionPools() {
  const db = getDb();
  const missing = db.prepare("SELECT id FROM question_bank WHERE question_pool IS NULL").all();
  if (!missing.length) return;
  const share = offlineShare();
  const update = db.prepare("UPDATE question_bank SET question_pool = ? WHERE id = ? AND question_pool IS NULL");
  for (const row of missing) update.run(questionPool(row.id, share), row.id);
}

export function gameSettings(mix) {
  return {
    practice_seconds: 20,
    questions_per_level: 10,
    points_per_correct: 10,
    recent_runs: 20,
    contest_timers: [
      { through_level: 5, seconds: 15 },
      { through_level: 10, seconds: 13 },
      { through_level: 15, seconds: 11 },
      { through_level: null, seconds: 10 },
    ],
    lives: { practice: { free: 1, premium: 1 }, contest: { free: 1, premium: 2 } },
    topic_mix: mix,
    offline_share: offlineShare(),
  };
}

const STOP_WORDS = new Set("what which where when who whom whose whose did does the and was were with from into that this how many is are of in on to a an for by his her".split(" "));

function words(text) {
  return String(text || "").toLowerCase().match(/[a-z]{3,}/g)?.filter((word) => !STOP_WORDS.has(word)) || [];
}

let bibleIndex;
function searchBible(question, answer) {
  if (!bibleIndex) {
    bibleIndex = new Map();
    for (const [book, chapters] of loadBible()) {
      chapters.forEach((verses, c) => {
        verses.forEach((verse, v) => {
          for (const word of new Set(words(verse))) {
            if (!bibleIndex.has(word)) bibleIndex.set(word, []);
            bibleIndex.get(word).push([book, c + 1, v + 1]);
          }
        });
      });
    }
  }
  const scores = new Map();
  const query = new Set([...words(question), ...words(answer)]);
  for (const word of query) {
    const hits = bibleIndex.get(word) || [];
    if (!hits.length || hits.length > 1500) continue;
    const weight = 1 / Math.log2(2 + hits.length);
    for (const hit of hits) {
      const key = hit.join("|");
      const current = scores.get(key) || { hit, score: 0 };
      current.score += weight;
      scores.set(key, current);
    }
  }
  let best = null;
  for (const item of scores.values()) if (!best || item.score > best.score) best = item;
  return best?.hit || null;
}

const searchCache = new Map();

export function studyContent() {
  ensureQuestionPools();
  const db = getDb();
  const rows = db.prepare(
    `SELECT id, question, option_a, option_b, option_c, option_d, correct, difficulty, topic,
            lesson_day, clause_number, course_key
     FROM question_bank
     WHERE question_pool = 'offline' AND active = 1 AND status = 'approved' AND hidden_at IS NULL
     ORDER BY topic, created_at, id`
  ).all();
  const lessons = db.prepare("SELECT course_key, day, title, clause_from, clause_to, body, key_points FROM course_lessons ORDER BY day").all();
  const references = {};
  const add = (key, value) => {
    references[key] ||= value;
    return key;
  };

  const questions = rows.map((row) => {
    const refs = [];
    const course = row.course_key || "constitution";
    if (row.clause_number && course === "constitution") {
      const clause = loadConstitution().get(Number(row.clause_number));
      if (clause) refs.push(add(`clause:${row.clause_number}`, { type: "clause", title: `Clause ${row.clause_number}`, body: clause.text }));
    }
    let lesson = null;
    if (row.lesson_day) lesson = lessons.find((item) => item.course_key === course && item.day === row.lesson_day);
    if (!lesson && row.clause_number) {
      lesson = lessons.find((item) => item.course_key === course && item.clause_from && item.clause_to && row.clause_number >= item.clause_from && row.clause_number <= item.clause_to);
    }
    if (lesson) {
      refs.push(add(`lesson:${course}:${lesson.day}`, {
        type: "lesson",
        title: `Lesson ${lesson.day}: ${lesson.title}`,
        body: [lesson.body, lesson.key_points].filter(Boolean).join("\n\n"),
      }));
    }
    if (!refs.length && row.topic === "bible") {
      let ref = Object.hasOwn(STUDY_BIBLE_REFS, row.question) ? STUDY_BIBLE_REFS[row.question] : null;
      if (!ref) {
        const cacheKey = `${row.question}\n${row[`option_${row.correct}`]}`;
        if (!searchCache.has(cacheKey)) {
          if (searchCache.size > 5000) searchCache.clear();
          searchCache.set(cacheKey, searchBible(row.question, row[`option_${row.correct}`]));
        }
        ref = searchCache.get(cacheKey);
      }
      if (ref) {
        const [book, chapter, verse] = ref;
        const text = loadBible().find((item) => item[0] === book)?.[1]?.[chapter - 1]?.[verse - 1];
        if (text) refs.push(add(`bible:${book}:${chapter}:${verse}`, { type: "lesson", title: `Bible: ${book} ${chapter}:${verse}`, body: text }));
      }
    }
    return {
      id: row.id,
      question: row.question,
      options: { a: row.option_a, b: row.option_b, c: row.option_c, d: row.option_d },
      correct: row.correct,
      difficulty: row.difficulty,
      topic: row.topic,
      refs,
    };
  });
  return { questions, references };
}

function better(a, b) {
  return a.level > b.level || (a.level === b.level && a.score > b.score);
}

export function personalGameProgress(userOrId) {
  const db = getDb();
  const user = typeof userOrId === "string" ? db.prepare("SELECT * FROM users WHERE id = ?").get(userOrId) : userOrId;
  if (!user) return null;
  const offline = db.prepare("SELECT * FROM offline_game_progress WHERE user_id = ?").get(user.id);
  let best = { level: user.practice_level || 0, score: user.practice_score || 0 };
  if (offline && better({ level: offline.level, score: offline.score }, best)) best = { level: offline.level, score: offline.score };

  let streakCurrent = user.streak_current || 0;
  let streakLongest = user.streak_longest || 0;
  let practiceStreak = 0;
  let practiceLongest = 0;
  const offlineDays = db.prepare(
    `SELECT completed_at FROM practice_runs WHERE user_id = ? AND source = 'offline'
     UNION ALL
     SELECT updated_at AS completed_at FROM offline_game_runs WHERE user_id = ? AND status = 'playing' AND answer_count > 0`
  ).all(user.id, user.id).map((row) => row.completed_at);

  if (offlineDays.length) {
    const compute = (times, initial = null) => {
      const byDay = new Map();
      for (const time of times) {
        const day = calendarDate(time);
        if (!byDay.has(day) || time < byDay.get(day)) byDay.set(day, time);
      }
      let current = initial?.current || 0;
      let longest = initial?.longest || 0;
      let last = initial?.last || null;
      for (const day of [...byDay.keys()].sort()) {
        const time = byDay.get(day);
        if (last && day <= calendarDate(last)) continue;
        current = nextStreak(current, last, new Date(time));
        longest = Math.max(longest, current);
        last = time;
      }
      return { current, longest, last };
    };
    const practice = compute(offlineDays);
    practiceStreak = practice.current;
    practiceLongest = practice.longest;

    const base = db.prepare("SELECT * FROM daily_commit_baselines WHERE user_id = ?").get(user.id);
    const daily = db.prepare("SELECT committed_at FROM daily_commits WHERE user_id = ? AND status = 'accepted'").all(user.id).map((row) => row.committed_at);
    if (user.last_commit_at) daily.push(user.last_commit_at);
    let initial = null;
    if (base?.last_commit_at) initial = { current: base.streak_current, longest: base.streak_longest, last: base.last_commit_at };
    const combined = compute([...daily, ...offlineDays], initial);
    streakCurrent = Math.max(streakCurrent, combined.current);
    streakLongest = Math.max(streakLongest, combined.longest, streakCurrent);
  }

  const achievements = best.level > 0 ? [`Practice level ${best.level}, score ${best.score}`] : [];
  return {
    practice_level: best.level,
    practice_score: best.score,
    practice_best: Math.max(user.practice_best || 0, offline?.best_score || 0),
    rank: best.level > 0 ? `Level ${best.level}` : "Unranked",
    achievements,
    streak_current: streakCurrent,
    streak_longest: streakLongest,
    practice_streak: practiceStreak,
    practice_longest_streak: practiceLongest,
    offline_runs: offline?.runs || 0,
  };
}

export function buildGamePack(user, mix) {
  const content = studyContent();
  const db = getDb();
  const pack = {
    version: 1,
    generated_at: new Date().toISOString(),
    ...content,
    games: enginePackGames(user),
    settings: gameSettings(mix),
    membership: user
      ? { premium: isPremium(user), premium_until: user.premium_until || null }
      : { premium: false, premium_until: null },
  };
  if (user) {
    pack.progress = personalGameProgress(user);
    const runs = db.prepare("SELECT id, used_ids FROM game_sessions WHERE user_id = ? AND status = 'finished' ORDER BY updated_at DESC LIMIT 20").all(user.id);
    const offlineIds = new Set(content.questions.map((q) => q.id));
    // Only offline-pool identifiers are included in the downloadable pack.
    pack.recent = runs.map((run) => {
      const history = db.prepare("SELECT question_id FROM question_history WHERE session_id = ?").all(run.id).map((row) => row.question_id);
      return (history.length ? history : JSON.parse(run.used_ids || "[]")).filter((id) => offlineIds.has(id));
    });
  }
  const raw = Buffer.from(JSON.stringify(pack));
  const compressed = gzipSync(raw, { level: 9 });
  return { pack, raw, compressed };
}

export function poolSummary(mix) {
  const { pack, raw, compressed } = buildGamePack(null, mix);
  const counts = getDb().prepare(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(CASE WHEN question_pool = 'offline' THEN 1 ELSE 0 END), 0) AS offline,
            COALESCE(SUM(CASE WHEN question_pool = 'server' THEN 1 ELSE 0 END), 0) AS server
     FROM question_bank WHERE active = 1 AND status = 'approved' AND hidden_at IS NULL`
  ).get();
  return {
    offline_share: offlineShare(),
    total_questions: counts.total,
    offline_questions: counts.offline,
    server_questions: counts.server,
    pack_questions: pack.questions.length,
    compressed_bytes: compressed.length,
    uncompressed_bytes: raw.length,
  };
}

function parseDate(value, label) {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) invalid(`Invalid ${label}`);
  return Date.parse(value);
}

function countLevels(run) {
  if (!run || !Array.isArray(run.answers)) return 0;
  return new Set(run.answers.map((answer) => (answer && typeof answer === "object" ? answer.level : null))).size;
}

export function syncOfflineGame(user, body, { closeRound = null } = {}) {
  if (!body || typeof body !== "object" || !Array.isArray(body.runs)) invalid("Send a list of offline practice runs");
  const totalLevels = body.runs.reduce((sum, run) => sum + countLevels(run), 0);
  if (totalLevels > MAX_SYNC_LEVELS) invalid(`Send at most ${MAX_SYNC_LEVELS} offline levels per sync`);
  if (body.runs.length > 1000) invalid("Too many offline runs in one sync");
  if (body.user_id !== undefined && body.user_id !== user.id) fail(403, "This offline progress belongs to another account");

  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  return withTransaction((db) => {
    const results = [];
    for (const run of body.runs) {
      const id = run && typeof run.id === "string" ? run.id : null;
      db.exec("SAVEPOINT offline_run");
      try {
        const result = syncRun(db, user, run, now, nowIso, closeRound);
        db.exec("RELEASE offline_run");
        results.push(result);
      } catch (error) {
        db.exec("ROLLBACK TO offline_run");
        db.exec("RELEASE offline_run");
        if (!error.status || error.status >= 500) throw error;
        results.push({ id, offset: run?.offset ?? 0, status: "rejected", reason: error.message });
      }
    }
    const fresh = db.prepare("SELECT * FROM users WHERE id = ?").get(user.id);
    return { results, progress: personalGameProgress(fresh), source: "offline" };
  });
}

/** A round that began online and lost its connection continues from the score the server had judged. */
function baseRound(db, user, base) {
  if (!base) return null;
  const session = typeof base.session_id === "string" ? db.prepare("SELECT * FROM game_sessions WHERE id = ?").get(base.session_id) : null;
  if (!session || session.user_id !== user.id || session.mode !== "practice" || session.source === "offline") invalid("The earlier practice round was not found");
  if (!Number.isInteger(base.score) || base.score < 0 || base.score % 10 || base.score > session.score) invalid("The earlier practice score does not match");
  if (db.prepare("SELECT 1 FROM offline_game_runs WHERE base_session_id = ?").get(session.id)) invalid("The earlier practice round was already continued");
  const answered = base.score / 10;
  return { session, level: Math.floor(answered / 10) + 1, index: answered % 10, score: base.score };
}

function syncRun(db, user, run, now, nowIso, closeRound) {
  if (!run || typeof run !== "object" || Array.isArray(run)) invalid("Invalid offline run");
  if (typeof run.id !== "string" || !/^[a-zA-Z0-9-]{8,80}$/.test(run.id)) invalid("Invalid offline run id");
  if ((run.mode !== undefined && run.mode !== "practice") || run.contest_id) invalid("The Hallelujah Cup needs internet");
  if (!Array.isArray(run.answers) || !run.answers.length) invalid("Offline run has no answers");
  if (run.answers.length > MAX_SYNC_LEVELS * 20) invalid("Too many answers in one offline run");
  const offset = run.offset ?? 0;
  if (!Number.isInteger(offset) || offset < 0) invalid("Invalid offline run position");
  if (typeof run.finished !== "boolean") invalid("Invalid offline run status");

  const canonical = {
    offset,
    finished: run.finished,
    answers: run.answers.map((a) => (a && typeof a === "object" ? [a.question_id ?? null, a.chosen ?? null, a.elapsed_ms ?? null, a.level ?? null] : null)),
  };
  const hash = crypto.createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
  const previousChunk = db.prepare("SELECT * FROM offline_game_chunks WHERE user_id = ? AND client_id = ? AND start_offset = ?").get(user.id, run.id, offset);
  const existing = db.prepare("SELECT * FROM offline_game_runs WHERE user_id = ? AND client_id = ?").get(user.id, run.id);
  if (previousChunk) {
    if (previousChunk.payload_hash !== hash) fail(409, "This offline run was already synced with different answers");
    return { id: run.id, offset, status: "duplicate", score: existing.score, level: existing.level, source: "offline" };
  }
  if (!existing && offset !== 0) invalid("Offline levels are out of sequence");
  if (existing && existing.answer_count !== offset) fail(409, "Offline run position does not match saved progress");
  if (existing && existing.status !== "playing") invalid("This offline run is already finished");

  const started = parseDate(run.started_at, "start time");
  const completed = parseDate(run.completed_at, "completion time");
  if (completed < started) invalid("Completion time is before the start time");
  if (started > now + 5 * 60_000 || completed > now + 5 * 60_000) invalid("Offline run time is in the future");

  const state = existing
    ? { level: existing.level, index: existing.question_index, score: existing.score, lives: existing.lives_left, total: existing.lives_total }
    : { level: 1, index: 0, score: 0, lives: 1, total: 1 };
  const base = existing ? null : baseRound(db, user, run.base);
  if (base) Object.assign(state, { level: base.level, index: base.index, score: base.score });

  const sessionId = existing?.session_id || crypto.randomUUID();
  const session = existing ? db.prepare("SELECT used_ids FROM game_sessions WHERE id = ?").get(sessionId) : null;
  const used = session ? JSON.parse(session.used_ids || "[]") : [];
  const previous = existing
    ? db.prepare("SELECT question_id, level, elapsed_ms FROM offline_game_answers WHERE user_id = ? AND client_id = ? ORDER BY position").all(user.id, run.id)
    : [];
  const levelSeen = new Set(previous.filter((row) => row.level === state.level).map((row) => row.question_id));
  let lastQuestion = previous.at(-1)?.question_id || null;
  let elapsedTotal = previous.reduce((sum, row) => sum + row.elapsed_ms, 0);
  const availableCount = db.prepare("SELECT COUNT(*) AS count FROM question_bank WHERE question_pool = 'offline' AND active = 1 AND status = 'approved' AND hidden_at IS NULL").get().count;

  const playedAt = new Date(Math.min(completed, now)).toISOString();
  const startedAt = existing?.started_at || new Date(Math.min(started, now)).toISOString();

  if (!existing) {
    db.prepare(
      `INSERT INTO game_sessions
       (id, user_id, guest_id, mode, contest_id, level, question_index, score, lives_left, lives_total, status, used_ids, answered_current, created_at, updated_at, source)
       VALUES (?, ?, NULL, 'practice', NULL, 1, 0, 0, 1, 1, 'playing', '[]', 1, ?, ?, 'offline')`
    ).run(sessionId, user.id, startedAt, playedAt);
  }

  const insertAnswer = db.prepare(
    `INSERT INTO offline_game_answers (user_id, client_id, position, question_id, level, chosen, elapsed_ms, correct, source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'offline')`
  );
  const insertHistory = db.prepare("INSERT INTO question_history (id, user_id, guest_key, question_id, session_id, served_at) VALUES (?, ?, NULL, ?, ?, ?)");

  run.answers.forEach((answer, i) => {
    if (!answer || typeof answer !== "object" || Array.isArray(answer)) invalid("Invalid offline answer");
    if (state.lives <= 0) invalid("Answers were sent after the offline run ended");
    if (typeof answer.question_id !== "string") invalid("Unknown question id");
    const question = db.prepare("SELECT * FROM question_bank WHERE id = ?").get(answer.question_id);
    if (!question) invalid("Unknown question id");
    if (question.question_pool !== "offline") invalid("Question is not available for offline practice");
    if (!Number.isInteger(answer.level) || answer.level !== state.level) invalid("Offline levels are out of sequence");
    const elapsed = answer.elapsed_ms;
    if (typeof elapsed !== "number" || !Number.isFinite(elapsed) || elapsed < 1000 || elapsed > 20000) {
      invalid("Each answer must take between 1 and 20 seconds");
    }
    const chosen = answer.chosen ?? null;
    if (chosen !== null && !["a", "b", "c", "d"].includes(chosen)) invalid("Invalid chosen answer");
    if (chosen === null && elapsed !== 20000 && answer.left !== true) invalid("A timeout must use the full 20 seconds");
    if (levelSeen.has(question.id) && availableCount >= 10) invalid("A question was repeated within the same level");
    if (lastQuestion === question.id && availableCount > 1) invalid("The same question was repeated consecutively");

    const correct = chosen !== null && chosen === question.correct;
    insertAnswer.run(user.id, run.id, offset + i, question.id, state.level, chosen, Math.round(elapsed), correct ? 1 : 0);
    insertHistory.run(crypto.randomUUID(), user.id, question.id, sessionId, playedAt);
    used.push(question.id);
    levelSeen.add(question.id);
    lastQuestion = question.id;
    elapsedTotal += elapsed;
    if (correct) {
      state.score += 10;
      state.index += 1;
      if (state.index >= 10) {
        state.level += 1;
        state.index = 0;
        levelSeen.clear();
      }
    } else {
      state.lives -= 1;
    }
  });

  if (elapsedTotal > completed - started + 5000) invalid("Answer times exceed the duration of the offline run");
  const lost = state.lives <= 0;
  if (run.finished !== lost && !(run.finished && run.abandoned === true)) {
    invalid("Offline run status does not match its answers");
  }
  const finished = lost || run.finished;
  const status = finished ? "finished" : "playing";

  db.prepare(
    `UPDATE game_sessions SET level = ?, question_index = ?, score = ?, lives_left = ?, status = ?, used_ids = ?, updated_at = ?
     WHERE id = ?`
  ).run(state.level, state.index, state.score, Math.max(0, state.lives), status, JSON.stringify(used), playedAt, sessionId);

  db.prepare(
    `INSERT INTO offline_game_runs (user_id, client_id, session_id, source, level, question_index, score, lives_left, lives_total, status, answer_count, started_at, updated_at, base_session_id)
     VALUES (?, ?, ?, 'offline', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, client_id) DO UPDATE SET
       level = excluded.level, question_index = excluded.question_index, score = excluded.score,
       lives_left = excluded.lives_left, status = excluded.status, answer_count = excluded.answer_count, updated_at = excluded.updated_at`
  ).run(user.id, run.id, sessionId, state.level, state.index, state.score, Math.max(0, state.lives), state.total, status, offset + run.answers.length, startedAt, playedAt, base?.session.id || null);
  if (base?.session.status === "playing") {
    if (base.session.score > 0 && closeRound) closeRound(base.session);
    else db.prepare("UPDATE game_sessions SET status = 'finished', current_question_id = NULL WHERE id = ?").run(base.session.id);
  }

  db.prepare(
    "INSERT INTO offline_game_chunks (user_id, client_id, start_offset, end_offset, finished, payload_hash) VALUES (?, ?, ?, ?, ?, ?)"
  ).run(user.id, run.id, offset, offset + run.answers.length, finished ? 1 : 0, hash);

  if (finished) {
    db.prepare("INSERT INTO practice_runs (id, user_id, guest_id, score, level, completed_at, source) VALUES (?, ?, NULL, ?, ?, ?, 'offline')")
      .run(crypto.randomUUID(), user.id, state.score, state.level, playedAt);
  }

  const progress = db.prepare("SELECT * FROM offline_game_progress WHERE user_id = ?").get(user.id);
  const current = progress || { level: 0, score: 0, best_score: 0, runs: 0 };
  const next = better({ level: state.level, score: state.score }, { level: current.level, score: current.score })
    ? { level: state.level, score: state.score }
    : { level: current.level, score: current.score };
  db.prepare(
    `INSERT INTO offline_game_progress (user_id, level, score, best_score, runs, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET level = excluded.level, score = excluded.score,
       best_score = excluded.best_score, runs = excluded.runs, updated_at = excluded.updated_at`
  ).run(user.id, next.level, next.score, Math.max(current.best_score, state.score), current.runs + (finished ? 1 : 0), nowIso);

  return { id: run.id, offset, status: "accepted", score: state.score, level: state.level, source: "offline" };
}
