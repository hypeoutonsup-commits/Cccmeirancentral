import { getDb } from "./db.js";
import { isPremium } from "./part2.js";
import { gameType } from "./game-registry.js";
import { CONTEST_TIMERS, PRACTICE_SECONDS } from "./src/offline/engineRules.js";

export function organiserContest(contestOrId) {
  const contest = typeof contestOrId === "string"
    ? getDb().prepare("SELECT * FROM contests WHERE id = ?").get(contestOrId)
    : contestOrId;
  return contest?.organiser_id ? contest : null;
}

export function allowedSeconds() {
  return [...new Set([PRACTICE_SECONDS, ...CONTEST_TIMERS.map((step) => step.seconds)])].sort((a, b) => b - a);
}

export function cupQuestionRows(contestId) {
  return getDb().prepare("SELECT * FROM cup_questions WHERE contest_id = ? ORDER BY created_at, rowid").all(contestId);
}

export function cupQuestionCount(contestId) {
  return getDb().prepare("SELECT COUNT(*) AS n FROM cup_questions WHERE contest_id = ?").get(contestId).n;
}

export function triviaFromCup(row) {
  if (!row) return null;
  const fields = JSON.parse(row.fields);
  return {
    id: row.id,
    question: fields.question,
    option_a: fields.a,
    option_b: fields.b,
    option_c: fields.c,
    option_d: fields.d,
    correct: String(fields.correct || "").toLowerCase(),
    difficulty: row.difficulty,
    topic: row.topic,
  };
}

export function loadTriviaQuestion(session, questionId = session?.current_question_id) {
  if (session?.contest_id && organiserContest(session.contest_id)) {
    return triviaFromCup(getDb().prepare("SELECT * FROM cup_questions WHERE id = ? AND contest_id = ?").get(questionId, session.contest_id));
  }
  return getDb().prepare("SELECT * FROM question_bank WHERE id = ?").get(questionId);
}

export function chooseCupTrivia(contestId, usedIds) {
  const used = new Set(usedIds);
  const rows = cupQuestionRows(contestId).filter((row) => !used.has(row.id));
  if (!rows.length) return null;
  return triviaFromCup(rows[Math.floor(Math.random() * rows.length)]);
}

export function chooseCupItem(contestId, usedIds) {
  const used = new Set(usedIds);
  const rows = cupQuestionRows(contestId).filter((row) => !used.has(row.id));
  if (!rows.length) return null;
  return rows[Math.floor(Math.random() * rows.length)];
}

export function cupPayload(contestId, itemId) {
  const row = getDb().prepare("SELECT payload FROM cup_questions WHERE id = ? AND contest_id = ?").get(itemId, contestId);
  return row?.payload || null;
}

export function cupSecondsFor(session) {
  const contest = session?.contest_id ? organiserContest(session.contest_id) : null;
  const seconds = Number(contest?.seconds_per_question);
  return Number.isInteger(seconds) && seconds > 0 ? seconds : null;
}

export function cupAttemptLimit(session) {
  const contest = session?.contest_id ? organiserContest(session.contest_id) : null;
  const count = Number(contest?.question_count);
  return Number.isInteger(count) && count > 0 ? count : null;
}

export function memberCanJoin(contest, user) {
  if (!contest?.organiser_id) return true;
  if (contest.status === "draft") return false;
  const rule = contest.join_rule || "all";
  if (rule === "all") return Boolean(user);
  if (!user) return false;
  if (rule === "premium") return isPremium(user);
  if (rule === "team") {
    return Boolean(getDb().prepare("SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ? AND status = 'active'").get(contest.join_team_id, user.id));
  }
  return false;
}

export function organiserName(contest) {
  if (!contest?.organiser_id) return "";
  const row = getDb().prepare("SELECT display_name FROM users WHERE id = ?").get(contest.organiser_id);
  return row?.display_name || "Member";
}

export function cupWindow(contest) {
  const start = contest.starts_at ? new Date(contest.starts_at).getTime() : 0;
  const end = contest.ends_at ? new Date(contest.ends_at).getTime() : start + 60 * 60 * 1000;
  return { start, end };
}

export function cupStatusLabel(contest, now = Date.now()) {
  if (contest.organiser_hold === "suspended") return "Suspended";
  if (contest.status === "ended" || contest.status === "draft") return contest.status === "draft" ? "Draft" : "Closed";
  const { start, end } = cupWindow(contest);
  if (now < start) return "Scheduled";
  if (now < end) return "Active";
  return "Closed";
}

export function attemptsLeft(contest, entry) {
  const allowed = Math.max(1, Number(contest.attempts_allowed) || 1);
  const used = Number(entry?.attempts_used) || 0;
  if (!entry) return allowed;
  if (entry.status === "playing") return Math.max(0, allowed - used);
  if (entry.status === "entered") return allowed;
  return Math.max(0, allowed - used);
}

export function recordCupBest(contestId, userId) {
  const contest = organiserContest(contestId);
  if (!contest || !userId) return;
  const entry = getDb().prepare("SELECT * FROM contest_entries WHERE contest_id = ? AND user_id = ?").get(contestId, userId);
  if (!entry) return;
  const better = entry.best_score == null
    || entry.level > (entry.best_level || 0)
    || (entry.level === (entry.best_level || 0) && entry.score > entry.best_score);
  if (better) {
    getDb().prepare(
      "UPDATE contest_entries SET best_score = ?, best_level = ?, best_reached_at = ? WHERE contest_id = ? AND user_id = ?"
    ).run(entry.score, entry.level, entry.reached_at, contestId, userId);
  } else {
    getDb().prepare(
      "UPDATE contest_entries SET score = ?, level = ?, reached_at = ? WHERE contest_id = ? AND user_id = ?"
    ).run(entry.best_score, entry.best_level, entry.best_reached_at, contestId, userId);
  }
}

export function organiserResults(contestId) {
  return getDb().prepare(
    `SELECT contest_entries.*, users.display_name
     FROM contest_entries
     JOIN users ON users.id = contest_entries.user_id
     WHERE contest_entries.contest_id = ?
       AND contest_entries.status IN ('playing', 'finished')
       AND users.deleted_at IS NULL
       AND users.suspended_at IS NULL
     ORDER BY COALESCE(contest_entries.best_level, contest_entries.level) DESC,
              COALESCE(contest_entries.best_score, contest_entries.score) DESC,
              COALESCE(contest_entries.best_reached_at, contest_entries.reached_at) ASC`
  ).all(contestId).map((row, index) => {
    const started = row.started_at ? Date.parse(row.started_at) : 0;
    const finished = row.finished_at ? Date.parse(row.finished_at) : 0;
    const seconds = started && finished ? Math.max(0, Math.round((finished - started) / 1000)) : 0;
    return {
      rank: index + 1,
      name: row.display_name || "Member",
      score: row.best_score ?? row.score,
      level: row.best_level ?? row.level,
      time_seconds: seconds,
      user_id: row.user_id,
    };
  });
}

export function gameChoices() {
  return ["trivia", "who_am_i", "fill_blank", "bible_order", "verse_builder"].map((key) => {
    const type = gameType(key);
    return { key, name: type?.name || key, seconds: allowedSeconds(), columns: type?.import_columns || [] };
  });
}
