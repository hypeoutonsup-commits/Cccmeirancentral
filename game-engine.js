import crypto from "node:crypto";
import { getDb, withTransaction } from "./db.js";
import { isPremium } from "./part2.js";
import { isMasterUser, requirePermission } from "./permissions.js";
import { parseMultipart, readRaw } from "./question-import.js";
import { MAX_SYNC_LEVELS } from "./offline-game.js";
import { engineHooks as hooks, contestAllowance } from "./game.js";
import { describeGameType, engineGameType, engineGameTypes } from "./game-registry.js";
import { importItems, isGameEnabled, isGameLive, itemShare, itemTemplate, liveCount, parseItemFile, personalProgress, previewItems, recentHistory, recordResult, setGameEnabled, updateItem } from "./game-items.js";
import { backupBeforeImport } from "./backups.js";
import { isTapList, orderIsRight, orderResult, orderText, shuffleOrder, tapsToOrder, validOrder, chooseItem, clueState, contestSecondsFor, OPTION_KEYS } from "./src/offline/engineRules.js";
import { attemptsLeft, chooseCupItem, cupAttemptLimit, cupPayload, cupQuestionCount, cupSecondsFor, memberCanJoin, organiserContest, recordCupBest } from "./cup-runtime.js";

export const ENGINE_PUBLIC_GET = ["/api/engine/games"];
export const ENGINE_PUBLIC_POST = ["/api/engine/start", "/api/engine/clue", "/api/engine/answer", "/api/engine/leave"];

const nowIso = () => new Date().toISOString();
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const invalid = (message) => fail(400, message);
const str = (value) => (typeof value === "string" ? value : "");

function shuffle(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
const optionText = (payload, key) => payload.ordered ? orderText(payload, key) : payload.options[OPTION_KEYS.indexOf(key)];
const orderFor = (payload) => (payload.ordered ? shuffleOrder(payload, shuffle) : shuffle(OPTION_KEYS));
const load = (id) => getDb().prepare("SELECT * FROM game_engine_sessions WHERE id = ?").get(str(id));
const secondsFor = (s) => {
  const { timer } = engineGameType(s.type);
  const cupSeconds = cupSecondsFor(s);
  if (cupSeconds) return cupSeconds;
  return s.mode === "contest" ? contestSecondsFor(s.level, timer.contest_timers) : timer.practice_seconds;
};

function nextItem(s, used, pool) {
  const rows = getDb().prepare("SELECT id, difficulty FROM game_items WHERE type = ? AND active = 1 AND (? IS NULL OR item_pool = ?)").all(s.type, pool, pool);
  const history = s.user_id ? recentHistory("user_id", s.user_id, s.type, s.id) : recentHistory("guest_id", s.guest_id, s.type, s.id);
  return chooseItem(rows, { level: s.level, used, ...history }, (n) => crypto.randomInt(n));
}

function serve(s) {
  const used = JSON.parse(s.used_ids);
  const cup = s.contest_id ? organiserContest(s.contest_id) : null;
  let item = null;
  if (cup) item = chooseCupItem(cup.id, used);
  else if (s.mode === "contest") {
    // At most one item in every ten may come from the offline share.
    if (used.length % 10 === 9) item = nextItem(s, used, "offline");
    item ||= nextItem(s, used, "server");
  } else item = nextItem(s, used, null);
  if (!item) return null;
  const payload = cup ? cupPayload(cup.id, item.id) : getDb().prepare("SELECT payload FROM game_items WHERE id = ?").get(item.id)?.payload;
  if (!payload) return null;
  const now = Date.now();
  getDb().prepare(
    `UPDATE game_engine_sessions SET used_ids = ?, current_item_id = ?, current_payload = ?, option_order = ?, item_token = ?,
     served_at = ?, deadline_at = ?, clue_taps = '[]', awaiting_next = 0, updated_at = ? WHERE id = ?`
  ).run(JSON.stringify([...used, item.id]), item.id, payload, JSON.stringify(orderFor(JSON.parse(payload))), crypto.randomBytes(16).toString("hex"),
    new Date(now).toISOString(), new Date(now + secondsFor(s) * 1000).toISOString(), new Date(now).toISOString(), s.id);
  return load(s.id);
}

const elapsedOf = (s) => Math.max(0, Date.now() - Date.parse(s.served_at));
const cluesOf = (s, elapsed = elapsedOf(s)) => clueState(elapsed, JSON.parse(s.clue_taps));

function clueView(s) {
  const type = engineGameType(s.type);
  const payload = JSON.parse(s.current_payload);
  if (!type.clues) return { points: type.points_per_item };
  const elapsed = elapsedOf(s);
  const { shown, nextAt } = cluesOf(s, elapsed);
  return { clues: payload.clues.slice(0, shown), clues_shown: shown, clues_total: type.clues, next_clue_in_ms: nextAt === null ? null : nextAt - elapsed, points: type.score(true, shown) };
}

function publicItem(s) {
  const payload = JSON.parse(s.current_payload);
  return {
    id: s.current_item_id,
    token: s.item_token,
    question: payload.prompt,
    reference: payload.hide_reference ? "" : payload.reference || "",
    ...(payload.ordered ? { ordered: true } : {}),
    options: JSON.parse(s.option_order).map((key, index) => ({ index, text: optionText(payload, key) })),
    deadline_at: s.deadline_at,
    seconds: secondsFor(s),
    question_number: s.item_index + 1,
    ...clueView(s),
  };
}

function state(s) {
  return {
    session_id: s.id, type: s.type, mode: s.mode, level: s.level, score: s.score, answered: s.correct_count,
    lives_left: s.lives_left, lives_total: s.lives_total, status: s.status, server_now: nowIso(),
  };
}
const withItem = (s) => ({ ...state(s), question: publicItem(s) });

function closeSession(s) {
  getDb().prepare("UPDATE game_engine_sessions SET status = 'finished', current_item_id = NULL, item_token = NULL, awaiting_next = 0, updated_at = ? WHERE id = ?").run(nowIso(), s.id);
}

function finish(s, { withSponsor = true } = {}) {
  const db = getDb();
  const now = nowIso();
  closeSession(s);
  if (s.mode === "contest") {
    db.prepare(
      `UPDATE contest_entries SET status = 'finished', finished_at = ?, level = ?, score = ?, lives_used = ?, reached_at = COALESCE(reached_at, ?)
       WHERE contest_id = ? AND user_id = ? AND status = 'playing'`
    ).run(now, s.level, s.score, s.lives_total - s.lives_left, now, s.contest_id, s.user_id);
    recordCupBest(s.contest_id, s.user_id);
    hooks.maybeEndContest(s.contest_id);
    return {};
  }
  if (!s.user_id) return { completed_runs: 0, sponsor: null, show_sponsor: false };
  recordResult(s);
  db.prepare("UPDATE users SET practice_runs = practice_runs + 1 WHERE id = ?").run(s.user_id);
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(s.user_id);
  const sponsor = withSponsor && user.practice_runs % 20 === 0 ? hooks.practiceSponsor(user) : null;
  return { completed_runs: user.practice_runs, sponsor, show_sponsor: Boolean(sponsor) };
}

function createSession(type, user, guest, contest = null) {
  const lives = contest && isPremium(user) ? 2 : 1;
  const id = crypto.randomUUID();
  const now = nowIso();
  if (contest) {
    getDb().prepare("UPDATE contest_entries SET status = 'playing', started_at = ?, reached_at = ? WHERE contest_id = ? AND user_id = ?").run(now, now, contest.id, user.id);
  }
  getDb().prepare(
    `INSERT INTO game_engine_sessions (id, type, user_id, guest_id, mode, contest_id, lives_left, lives_total, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, type.key, user?.id || null, guest, contest ? "contest" : "practice", contest?.id || null, lives, lives, now, now);
  const s = serve(load(id));
  if (!s) fail(409, "No questions are available right now. Please try again.");
  return withItem(s);
}

function startPractice(user, body) {
  const type = engineGameType(body.type);
  if (!type || !type.flags.practice || !isGameLive(type)) fail(404, "This game is not available right now.");
  const guest = user ? null : str(body.guest_key || body.guest_id).slice(0, 80);
  if (!user && !guest) invalid("Guest id required");
  return withTransaction(() => createSession(type, user, guest));
}

function startContest(user, body) {
  const db = getDb();
  hooks.tickContests();
  const contest = db.prepare("SELECT * FROM contests WHERE id = ?").get(str(body.contest_id));
  if (!contest) fail(404, "This Hallelujah Cup round is not available.");
  const type = engineGameType(contest.game_type);
  if (!type?.flags.contest_eligible) fail(409, "This Hallelujah Cup round cannot be played here");
  const view = hooks.publicContest(contest, user);
  if (contest.organiser_id && !memberCanJoin(contest, user)) fail(403, "You cannot join this cup");
  if (!view.play_open) fail(409, "This Hallelujah Cup round is not open for play");
  return withTransaction(() => {
    let entry = db.prepare("SELECT * FROM contest_entries WHERE contest_id = ? AND user_id = ?").get(contest.id, user.id);
    if (entry?.status === "playing") {
      const opened = db.prepare("SELECT * FROM game_engine_sessions WHERE contest_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1").get(contest.id, user.id);
      if (opened?.status === "playing" && opened.item_token && !opened.last_token && elapsedOf(opened) < 60_000) return withItem(opened);
    }
    const again = contest.organiser_id && entry?.status === "finished" && attemptsLeft(contest, entry) > 0;
    if (!again && entry && (entry.started_at || entry.status !== "entered")) fail(409, "You already played this Hallelujah Cup round");
    if (contest.organiser_id ? !cupQuestionCount(contest.id) : !liveCount(type.key, "server")) fail(409, "No questions are available right now. Please try again.");
    if (!entry) {
      if (contest.max_participants && view.entered_count >= contest.max_participants) fail(409, "This Hallelujah Cup round is full");
      const now = nowIso();
      db.prepare("INSERT INTO contest_entries (user_id, contest_id, score, created_at, entered_at, level, lives_used, status) VALUES (?, ?, 0, ?, ?, 1, 0, 'entered')").run(user.id, contest.id, now, now);
    }
    if (contest.organiser_id) db.prepare("UPDATE contest_entries SET attempts_used = COALESCE(attempts_used, 0) + 1 WHERE contest_id = ? AND user_id = ?").run(contest.id, user.id);
    return createSession(type, user, null, contest);
  });
}

function ownSession(user, body) {
  const s = load(body.session_id);
  const guest = str(body.guest_key || body.guest_id).slice(0, 80);
  if (!s || s.source === "offline" || !(s.user_id ? user?.id === s.user_id : guest && guest === s.guest_id)) fail(404, "Game not found");
  return s;
}

const isOpen = (s, token) => s.status === "playing" && Boolean(s.item_token) && s.item_token === token;

/**
 * Returns the clues the member may see now. `tap` is the number of the clue the member asked for,
 * so sending the same tap twice reveals only one clue.
 */
function nextClue(s, body) {
  const type = engineGameType(s.type);
  if (!isOpen(s, body.token)) fail(409, "This question is already closed");
  if (!type.clues) invalid("This game has no clues");
  if (body.tap !== undefined) {
    if (!Number.isInteger(body.tap) || body.tap < 2 || body.tap > type.clues) invalid("Invalid clue number");
    const elapsed = elapsedOf(s);
    if (cluesOf(s, elapsed).shown === body.tap - 1) {
      s = { ...s, clue_taps: JSON.stringify([...JSON.parse(s.clue_taps), elapsed]) };
      getDb().prepare("UPDATE game_engine_sessions SET clue_taps = ? WHERE id = ?").run(s.clue_taps, s.id);
    }
  }
  return { token: s.item_token, ...clueView(s) };
}

function advance(s, result) {
  const next = serve(s);
  if (next) return { ...result, finished: false, ...withItem(next) };
  // Every item has been used, so the round ends and keeps its score.
  const extra = finish(s);
  return { ...result, finished: true, out_of_items: true, ...state(load(s.id)), question: null, ...extra };
}

function judge(s, option, holdNext) {
  const db = getDb();
  const type = engineGameType(s.type);
  const payload = JSON.parse(s.current_payload);
  const order = JSON.parse(s.option_order);
  const elapsed = elapsedOf(s);
  let chosen = null;
  if (payload.ordered) chosen = option && tapsToOrder(option, order);
  else if (option !== null) chosen = order[option];
  const correct = payload.ordered ? orderIsRight(payload, chosen) : chosen === "a";
  const clues = type.clues ? cluesOf(s, elapsed).shown : 1;
  const points = type.score(correct, clues);
  const now = nowIso();
  db.prepare("INSERT INTO game_engine_answers (session_id, item_id, level, chosen, correct, clues_shown, points, elapsed_ms, answered_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(s.id, s.current_item_id, s.level, chosen, correct ? 1 : 0, clues, points, elapsed, now);
  if (elapsed < 1000) {
    db.prepare("UPDATE game_engine_sessions SET fast_answers = fast_answers + 1 WHERE id = ?").run(s.id);
    if (s.fast_answers + 1 === 5) hooks.flagGame(s.user_id, s.id, "fast_answers", "5 answers under 1 second");
  }

  const { level, index, score, lives } = step(type, { level: s.level, index: s.item_index, score: s.score, lives: s.lives_left }, correct, points);
  const log = JSON.parse(s.score_log);
  if (correct) log.push(score);
  db.prepare("UPDATE game_engine_sessions SET score = ?, lives_left = ?, level = ?, item_index = ?, correct_count = ?, score_log = ?, item_token = NULL, updated_at = ? WHERE id = ?")
    .run(score, lives, level, index, log.length, JSON.stringify(log), now, s.id);
  if (s.mode === "contest") {
    db.prepare("UPDATE contests SET last_answer_at = ? WHERE id = ?").run(now, s.contest_id);
    db.prepare("UPDATE contest_entries SET level = ?, score = ?, lives_used = ?, reached_at = CASE WHEN ? THEN ? ELSE reached_at END WHERE contest_id = ? AND user_id = ? AND status = 'playing'")
      .run(level, score, s.lives_total - lives, correct ? 1 : 0, now, s.contest_id, s.user_id);
  }
  const next = load(s.id);
  const result = { correct, points, clues_shown: clues };
  if (payload.ordered) result.reveal = orderResult(payload, chosen);
  else if (!correct) {
    result.reveal = {
      question: payload.prompt,
      options: order.map((key, i) => ({ index: i, text: optionText(payload, key) })),
      correct_index: order.indexOf("a"),
      chosen_index: option,
      correct_text: payload.options[0],
      chosen_text: chosen ? optionText(payload, chosen) : "",
      timed_out: !chosen,
    };
  }
  const limit = cupAttemptLimit(next);
  const asked = JSON.parse(next.used_ids || "[]").length;
  if (lives <= 0 || (limit && asked >= limit)) {
    const extra = finish(next);
    return { ...result, finished: true, ...state(load(s.id)), question: null, ...extra };
  }
  if (!correct && holdNext && s.mode === "contest") {
    db.prepare("UPDATE game_engine_sessions SET awaiting_next = 1 WHERE id = ?").run(s.id);
    return { ...result, finished: false, ...state(next), waiting: true, question: null };
  }
  return advance(next, result);
}

function step(type, { level, index, score, lives }, correct, points) {
  if (!correct) return { level, index, score, lives: lives - 1 };
  const done = index + 1 >= type.items_per_level;
  return { level: done ? level + 1 : level, index: done ? 0 : index + 1, score: score + points, lives };
}

function answer(user, body, left) {
  return withTransaction((db) => {
    let s = ownSession(user, body);
    const token = str(body.token);
    if (!token) invalid("This answer is missing its token");
    if (left) {
      db.prepare("UPDATE game_engine_sessions SET tab_switches = tab_switches + 1 WHERE id = ?").run(s.id);
      if (s.tab_switches + 1 === 3) hooks.flagGame(s.user_id, s.id, "tab_switching", "3 times");
    }
    if (!isOpen(s, token)) {
      // Each token is judged once. Sending it again only repeats the first result.
      if (!left && s.last_token === token && s.last_result) return { ...JSON.parse(s.last_result), server_now: nowIso() };
      if (left) return { ...state(s), ignored: true };
      if (s.status !== "playing") return { ...state(s), closed: true, finished: true, question: null };
      fail(409, "This question is already closed");
    }
    let option = !left && Number.isInteger(body.option_index) && body.option_index >= 0 && body.option_index <= 3 ? body.option_index : null;
    let answered = option !== null;
    if (!left && engineGameType(s.type)?.answer_kind === "order") {
      if (body.order === undefined && answered) fail(409, "Please refresh the app to play this game");
      const size = JSON.parse(s.option_order).length;
      const taps = body.order ?? [];
      if (!isTapList(taps, size)) invalid("Choose each item once");
      option = taps.length ? taps : null;
      answered = taps.length === size;
    }
    const late = !left && Date.now() > Date.parse(s.deadline_at) + contestAllowance() * 1000;
    let result;
    if (late && answered && s.mode === "practice") result = advance(s, { skipped: true });
    else if (late) result = { error: "Time is up", timed_out: true, ...judge(s, null, body.hold_next === true) };
    else result = judge(s, option, body.hold_next === true);
    db.prepare("UPDATE game_engine_sessions SET last_token = ?, last_result = ? WHERE id = ?").run(token, JSON.stringify(result), s.id);
    return result;
  });
}

// ---- Rounds played on the phone ----

const time = (value, label) => {
  const parsed = typeof value === "string" ? Date.parse(value) : NaN;
  if (!Number.isFinite(parsed)) invalid(`Invalid ${label}`);
  return parsed;
};

function syncRun(db, user, run, now) {
  if (!run || typeof run !== "object" || Array.isArray(run)) invalid("Invalid offline run");
  if (typeof run.id !== "string" || !/^[a-zA-Z0-9-]{8,80}$/.test(run.id)) invalid("Invalid offline run id");
  if ((run.mode !== undefined && run.mode !== "practice") || run.contest_id) invalid("The Hallelujah Cup can only be played online");
  const type = engineGameType(run.type);
  if (!type || !type.flags.practice || !type.flags.offline_eligible) invalid("This game is not available for offline practice");
  if (!Array.isArray(run.answers) || !run.answers.length) invalid("Offline run has no answers");
  if (run.answers.length > MAX_SYNC_LEVELS * 20) invalid("Too many answers in one offline run");
  const offset = run.offset ?? 0;
  if (!Number.isInteger(offset) || offset < 0) invalid("Invalid offline run position");
  if (typeof run.finished !== "boolean") invalid("Invalid offline run status");

  const hash = crypto.createHash("sha256").update(JSON.stringify([type.key, offset, run.finished,
    run.answers.map((a) => (a && typeof a === "object" ? [a.question_id ?? null, a.chosen ?? null, a.elapsed_ms ?? null, a.level ?? null, a.taps ?? null] : null))])).digest("hex");
  const chunk = db.prepare("SELECT payload_hash FROM game_offline_chunks WHERE user_id = ? AND client_id = ? AND start_offset = ?").get(user.id, run.id, offset);
  const existing = db.prepare("SELECT * FROM game_offline_runs WHERE user_id = ? AND client_id = ?").get(user.id, run.id);
  const reply = (status) => {
    const s = load(existing?.session_id || sessionId);
    return { id: run.id, offset, type: type.key, status, score: s.score, level: s.level, source: "offline" };
  };
  if (chunk) {
    if (chunk.payload_hash !== hash) fail(409, "This offline run was already synced with different answers");
    return reply("duplicate");
  }
  if (!existing && offset !== 0) invalid("Offline levels are out of sequence");
  if (existing && existing.answer_count !== offset) fail(409, "Offline run position does not match saved progress");
  if (existing && existing.status !== "playing") invalid("This offline run is already finished");
  if (existing && existing.type !== type.key) invalid("This offline run belongs to another game");

  const started = time(run.started_at, "start time");
  const completed = time(run.completed_at, "completion time");
  if (completed < started) invalid("Completion time is before the start time");
  if (started > now + 300_000 || completed > now + 300_000) invalid("Offline run time is in the future");
  const playedAt = new Date(Math.min(completed, now)).toISOString();
  const startedAt = existing?.started_at || new Date(Math.min(started, now)).toISOString();
  const sessionId = existing?.session_id || crypto.randomUUID();

  let base = null;
  if (!existing && run.base) {
    base = load(run.base.session_id);
    if (!base || base.user_id !== user.id || base.mode !== "practice" || base.source !== "online" || base.type !== type.key) invalid("The earlier practice round was not found");
    const answered = run.base.answered;
    const score = answered === 0 ? 0 : Number.isInteger(answered) && answered > 0 ? JSON.parse(base.score_log)[answered - 1] : undefined;
    if (score === undefined || score !== run.base.score) invalid("The earlier practice score does not match");
    if (db.prepare("SELECT 1 FROM game_offline_runs WHERE base_session_id = ?").get(base.id)) invalid("The earlier practice round was already continued");
  }
  if (!existing) {
    const answered = base ? run.base.answered : 0;
    db.prepare(
      `INSERT INTO game_engine_sessions (id, type, user_id, source, level, item_index, correct_count, score, created_at, updated_at) VALUES (?, ?, ?, 'offline', ?, ?, ?, ?, ?, ?)`
    ).run(sessionId, type.key, user.id, Math.floor(answered / type.items_per_level) + 1, answered % type.items_per_level, answered, base ? run.base.score : 0, startedAt, playedAt);
  }
  const session = load(sessionId);
  let current = { level: session.level, index: session.item_index, score: session.score, lives: session.lives_left };
  const used = JSON.parse(session.used_ids);
  const previous = db.prepare("SELECT item_id, level, elapsed_ms FROM game_engine_answers WHERE session_id = ? ORDER BY id").all(sessionId);
  const seen = new Set(previous.filter((row) => row.level === current.level).map((row) => row.item_id));
  let total = previous.reduce((sum, row) => sum + row.elapsed_ms, 0);
  const available = liveCount(type.key, "offline");
  const limit = type.timer.practice_seconds * 1000;
  let correctCount = session.correct_count;

  for (const a of run.answers) {
    if (!a || typeof a !== "object" || Array.isArray(a)) invalid("Invalid offline answer");
    if (current.lives <= 0) invalid("Answers were sent after the offline run ended");
    const item = db.prepare("SELECT * FROM game_items WHERE id = ? AND type = ?").get(str(a.question_id), type.key);
    if (!item) invalid("Unknown question id");
    if (item.item_pool !== "offline") invalid("Question is not available for offline practice");
    if (a.level !== current.level) invalid("Offline levels are out of sequence");
    const elapsed = a.elapsed_ms;
    if (typeof elapsed !== "number" || !Number.isFinite(elapsed) || elapsed < 1000 || elapsed > limit) invalid("Each answer must take between 1 and 20 seconds");
    const chosen = a.chosen ?? null;
    const ordered = type.answer_kind === "order" ? JSON.parse(item.payload) : null;
    if (chosen !== null && !(ordered ? validOrder(ordered, chosen) : OPTION_KEYS.includes(chosen))) invalid("Invalid chosen answer");
    if ((chosen === null || (ordered && chosen.length < ordered.options.length)) && elapsed !== limit) invalid("A timeout must use the full 20 seconds");
    if (seen.has(item.id) && available >= 10) invalid("A question was repeated within the same level");
    if (used.at(-1) === item.id && available > 1) invalid("The same question was repeated consecutively");
    const taps = a.taps ?? [];
    if (!Array.isArray(taps) || taps.length > Math.max(0, type.clues - 1)
      || taps.some((tap, i) => !Number.isFinite(tap) || tap < (taps[i - 1] ?? 0) || tap > elapsed)) invalid("Invalid clue taps");

    const clues = type.clues ? clueState(elapsed, taps).shown : 1;
    const correct = ordered ? orderIsRight(ordered, chosen) : chosen === "a";
    const points = type.score(correct, clues);
    db.prepare("INSERT INTO game_engine_answers (session_id, item_id, level, chosen, correct, clues_shown, points, elapsed_ms, answered_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(sessionId, item.id, current.level, chosen, correct ? 1 : 0, clues, points, Math.round(elapsed), playedAt);
    used.push(item.id);
    seen.add(item.id);
    total += elapsed;
    const next = step(type, current, correct, points);
    if (next.level !== current.level) seen.clear();
    if (correct) correctCount += 1;
    current = next;
  }
  if (total > completed - started + 5000) invalid("Answer times exceed the duration of the offline run");
  const lost = current.lives <= 0;
  if (run.finished !== lost) invalid("Offline run status does not match its answers");
  const status = lost ? "finished" : "playing";
  db.prepare("UPDATE game_engine_sessions SET level = ?, item_index = ?, correct_count = ?, score = ?, lives_left = ?, status = ?, used_ids = ?, updated_at = ? WHERE id = ?")
    .run(current.level, current.index, correctCount, current.score, current.lives, status, JSON.stringify(used), playedAt, sessionId);
  db.prepare(
    `INSERT INTO game_offline_runs (user_id, client_id, type, session_id, status, answer_count, started_at, base_session_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, client_id) DO UPDATE SET status = excluded.status, answer_count = excluded.answer_count`
  ).run(user.id, run.id, type.key, sessionId, status, offset + run.answers.length, startedAt, base?.id || null);
  db.prepare("INSERT INTO game_offline_chunks (user_id, client_id, start_offset, payload_hash) VALUES (?, ?, ?, ?)").run(user.id, run.id, offset, hash);
  if (base?.status === "playing") {
    if (base.score > 0) finish(base, { withSponsor: false });
    else closeSession(base);
  }
  recordResult(load(sessionId));
  return reply("accepted");
}

/** Recomputes each practice round played on the phone. Scores sent by the phone are ignored. */
export function syncEngineRuns(user, body) {
  if (!Array.isArray(body?.runs)) invalid("Send a list of offline practice runs");
  const levels = body.runs.reduce((sum, run) => sum + (Array.isArray(run?.answers) ? new Set(run.answers.map((a) => a?.level)).size : 0), 0);
  if (levels > MAX_SYNC_LEVELS) invalid(`Send at most ${MAX_SYNC_LEVELS} offline levels per sync`);
  if (body.runs.length > 1000) invalid("Too many offline runs in one sync");
  if (body.user_id !== undefined && body.user_id !== user.id) fail(403, "This offline progress belongs to another account");
  const now = Date.now();
  return withTransaction((db) => ({
    source: "offline",
    results: body.runs.map((run) => {
      db.exec("SAVEPOINT engine_run");
      try {
        const result = syncRun(db, user, run, now);
        db.exec("RELEASE engine_run");
        return result;
      } catch (error) {
        db.exec("ROLLBACK TO engine_run");
        db.exec("RELEASE engine_run");
        if (!error.status || error.status >= 500) throw error;
        return { id: typeof run?.id === "string" ? run.id : null, offset: run?.offset ?? 0, status: "rejected", reason: error.message };
      }
    }),
  }));
}

// ---- Admin ----

function adminSummary(type) {
  const rows = getDb().prepare("SELECT difficulty, COUNT(*) AS count FROM game_items WHERE type = ? AND active = 1 GROUP BY difficulty").all(type.key);
  const total = liveCount(type.key);
  const offline = liveCount(type.key, "offline");
  return {
    ...describeGameType(type),
    import_columns: type.import_columns,
    ...(type.answer_kind ? { optional_columns: type.optional_columns, import_note: type.import_note, labels: type.labels } : {}),
    schema: type.schema,
    enabled: isGameEnabled(type.key),
    live: isGameLive(type),
    total,
    by_difficulty: Array.from({ length: 10 }, (_, i) => ({ difficulty: i + 1, count: rows.find((row) => row.difficulty === i + 1)?.count || 0 })),
    offline_share: itemShare(),
    offline_items: offline,
    server_items: total - offline,
    import_max_bytes: hooks.importLimit(),
  };
}

function adminItem(type, row) {
  const payload = JSON.parse(row.payload);
  return {
    id: row.id, difficulty: row.difficulty, topic: row.topic, payload, pool: row.item_pool,
    active: Boolean(row.active), hidden_at: row.hidden_at || "",
    fields: { difficulty: row.difficulty, ...(type.import_columns.includes("topic") ? { topic: row.topic } : {}), ...type.toFields(payload) },
  };
}

async function readUpload(req) {
  const limit = hooks.importLimit();
  const tooLarge = (bytes) => fail(413, `Your file is ${(bytes / 1048576).toFixed(2)} MB; the limit is ${(limit / 1048576).toFixed(0)} MB, split it in two`);
  const contentType = String(req.headers["content-type"] || "");
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
    const body = await hooks.readBody(req, limit + 1_048_576, true);
    const buffer = Buffer.from(str(body?.text), "utf8");
    if (buffer.length > limit) tooLarge(buffer.length);
    return { name: "paste.csv", buffer };
  }
  const raw = await readRaw(req, limit + 1_048_576).catch((error) => (error.status === 413 ? tooLarge(error.bytes || limit) : Promise.reject(error)));
  const { file } = parseMultipart(raw, contentType);
  if (!file?.filename) invalid("Choose an .xlsx or .csv file");
  if (file.body.length > limit) tooLarge(file.body.length);
  return { name: file.filename.split(/[/\\]/).pop(), buffer: file.body };
}

async function handleAdmin(req, res, url, send, readJson) {
  const user = await hooks.requireUser(req);
  requirePermission(user, "contests");
  const db = getDb();
  const parts = url.pathname.slice("/api/admin/engine".length).split("/").filter(Boolean);
  const method = req.method;
  if (!parts.length && method === "GET") return send(200, { games: engineGameTypes().map(adminSummary) });
  const type = engineGameType(parts[0]);
  if (!type) fail(404, "Game not found");
  const action = parts[1] || "";

  if (method === "GET" && !action) {
    const phrase = str(url.searchParams.get("q")).trim().slice(0, 100).toLowerCase();
    const raw = str(url.searchParams.get("difficulty"));
    const difficulty = raw ? Number(raw) : null;
    if (raw && (!Number.isInteger(difficulty) || difficulty < 1 || difficulty > 10)) invalid("Difficulty must be 1 to 10");
    const items = [];
    if (phrase || difficulty) {
      for (const row of db.prepare("SELECT * FROM game_items WHERE type = ? AND (? IS NULL OR difficulty = ?) ORDER BY updated_at DESC, rowid DESC").all(type.key, difficulty, difficulty)) {
        const item = adminItem(type, row);
        const text = [item.topic, item.payload.prompt, item.payload.reference || "", ...(item.payload.clues || []), ...item.payload.options, ...(item.payload.ordered ? [item.payload.options.join(" ")] : [])].join("\n").toLowerCase();
        if (phrase && !text.includes(phrase)) continue;
        items.push(item);
        if (items.length === 50) break;
      }
    }
    return send(200, { game: adminSummary(type), items });
  }
  if (method === "GET" && action === "template") return send(200, await itemTemplate(type, url.searchParams.get("format")));
  if (method !== "POST") fail(404, "Not found");

  if (action === "preview" || action === "import") {
    const { name, buffer } = await readUpload(req);
    const parsed = await parseItemFile(type, name, buffer);
    let body = previewItems(type, parsed, name);
    let status = 200;
    if (action === "import") {
      if (parsed.items.length) {
        backupBeforeImport(parsed.items.length);
        const imported = importItems(type, parsed.items);
        hooks.audit(user.id, "import_game_items", `${type.key} ${name} ${imported}`);
        body = { ...body, imported, game: adminSummary(type) };
      } else {
        status = 400;
        body = { ...body, imported: 0, error: parsed.errors[0]?.error || "The file has no rows to import" };
      }
    }
    if (req.headers["x-import-progress"] !== "1") return send(status, body);
    res.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" });
    res.end(`${JSON.stringify({ checked: parsed.rowsRead, total: parsed.rowsRead })}\n${JSON.stringify({ done: true, status, ...body })}\n`);
    return true;
  }

  const body = await readJson();
  if (action === "enabled") {
    if (typeof body.enabled !== "boolean") invalid("Choose whether the game is enabled");
    setGameEnabled(type.key, body.enabled);
    hooks.audit(user.id, body.enabled ? "enable_game" : "disable_game", type.key);
    return send(200, { game: adminSummary(type) });
  }
  const row = db.prepare("SELECT * FROM game_items WHERE id = ? AND type = ?").get(str(body.id), type.key);
  if (!row) fail(404, "Item not found");
  if (action === "edit") {
    const item = type.validate(body.fields || {});
    const other = db.prepare("SELECT id FROM game_items WHERE type = ? AND dedupe_key = ?").get(type.key, item.dedupe_key);
    if (other && other.id !== row.id) fail(409, "Another item already has this content");
    updateItem(row.id, item);
  } else if (action === "hide") {
    if (row.active) db.prepare("UPDATE game_items SET active = 0, hidden_at = ?, updated_at = ? WHERE id = ?").run(nowIso(), nowIso(), row.id);
  } else if (action === "restore") {
    if (Date.now() - Date.parse(row.hidden_at) > 30 * 864e5 && !isMasterUser(user)) fail(403, "This item can no longer be restored");
    db.prepare("UPDATE game_items SET active = 1, hidden_at = NULL, updated_at = ? WHERE id = ?").run(nowIso(), row.id);
  } else fail(404, "Not found");
  hooks.audit(user.id, `${action}_game_item`, row.id);
  return send(200, { item: adminItem(type, db.prepare("SELECT * FROM game_items WHERE id = ?").get(row.id)), game: adminSummary(type) });
}

export async function handleEngine(req, res) {
  const url = new URL(req.url, "http://127.0.0.1");
  const path = url.pathname;
  const admin = path === "/api/admin/engine" || path.startsWith("/api/admin/engine/");
  if (!admin && !path.startsWith("/api/engine/")) return false;
  const send = (status, body) => { hooks.json(res, status, body); return true; };
  const readJson = async (limit) => {
    const body = await hooks.readBody(req, limit);
    return body && typeof body === "object" && !Array.isArray(body) ? body : {};
  };
  if (admin) return handleAdmin(req, res, url, send, readJson);

  if (req.method === "GET" && path === "/api/engine/games") {
    const user = await hooks.optionalUser(req);
    const games = engineGameTypes().filter((type) => type.flags.practice && isGameLive(type))
      .map((type) => ({ ...describeGameType(type), in_pack: type.flags.offline_eligible && liveCount(type.key, "offline") > 0, progress: user ? personalProgress(user.id, type.key) : null }));
    return send(200, { games });
  }

  const board = path.match(/^\/api\/engine\/leaderboard\/([a-z0-9_]+)$/);
  if (req.method === "GET" && board) {
    await hooks.requireUser(req);
    const type = engineGameType(board[1]);
    if (!type) fail(404, "Game not found");
    const leaders = getDb().prepare(
      `SELECT users.display_name, users.premium_until, users.photo_url, users.avatar_url, p.level, p.score FROM game_engine_progress p JOIN users ON users.id = p.user_id
       WHERE p.type = ? AND users.deleted_at IS NULL AND p.level > 0 ORDER BY p.level DESC, p.score DESC, p.reached_at ASC LIMIT 50`
    ).all(type.key).map((row, i) => ({ rank: i + 1, name: row.display_name || "Member", level: row.level, score: row.score, premium: isPremium(row), photo_url: row.avatar_url || row.photo_url || "" }));
    return send(200, { leaders });
  }
  if (req.method !== "POST") fail(404, "Not found");

  if (path === "/api/engine/offline-sync") return send(200, syncEngineRuns(await hooks.requireUser(req), await readJson(2_000_000)));
  if (path === "/api/engine/contest") {
    const user = await hooks.requireUser(req);
    hooks.rateLimit(`engine:${user.id}`);
    return send(200, startContest(user, await readJson()));
  }
  if (path === "/api/engine/next") {
    const user = await hooks.requireUser(req);
    const body = await readJson();
    return send(200, withTransaction(() => {
      const s = ownSession(user, body);
      if (s.mode !== "contest") fail(404, "Game not found");
      if (s.status !== "playing") return { ...state(s), closed: true, finished: true, question: null };
      return s.awaiting_next ? advance(s, {}) : withItem(s);
    }));
  }
  if (!ENGINE_PUBLIC_POST.includes(path)) fail(404, "Not found");
  const user = await hooks.optionalUser(req);
  const body = await readJson();
  const who = user?.id || str(body.guest_key || body.guest_id).slice(0, 80) || req.socket.remoteAddress || "guest";
  if (path === "/api/engine/start") {
    hooks.rateLimit(`engine:${who}`);
    return send(200, startPractice(user, body));
  }
  if (path === "/api/engine/clue") {
    hooks.rateLimit(`clue:${who}`, 240);
    return send(200, nextClue(ownSession(user, body), body));
  }
  if (load(body.session_id)?.last_token !== body.token) hooks.rateLimit(`engine:${who}`);
  const result = answer(user, body, path === "/api/engine/leave");
  return send(result.timed_out ? 409 : 200, result);
}
