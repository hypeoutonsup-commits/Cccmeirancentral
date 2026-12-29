/** Rules shared by the server and the app for games that run on the shared engine. */
export const ITEMS_PER_LEVEL = 10;
export const PRACTICE_SECONDS = 20;
export const RECENT_RUNS = 20;
export const CLUE_COUNT = 4;
export const CLUE_INTERVAL_MS = 5000;
export const CLUE_POINTS = [10, 7, 5, 3];
export const CONTEST_TIMERS = [
  { through_level: 5, seconds: 15 },
  { through_level: 10, seconds: 13 },
  { through_level: 15, seconds: 11 },
  { through_level: null, seconds: 10 },
];
export const OPTION_KEYS = ["a", "b", "c", "d"];

export function contestSecondsFor(level, timers = CONTEST_TIMERS) {
  return (timers.find((step) => step.through_level === null || level <= step.through_level) || timers.at(-1)).seconds;
}

export function difficultyFor(level) {
  return Math.min(10, Math.ceil(Number(level) / 2));
}

/**
 * Works out which clues are showing. A new clue appears five seconds after the one before it.
 * Each tap, given as milliseconds since the item was served, brings the next clue forward.
 */
export function clueState(elapsed, taps = [], total = CLUE_COUNT) {
  let shown = 1;
  let last = 0;
  const advance = (until) => {
    while (shown < total && until - last >= CLUE_INTERVAL_MS) {
      shown += 1;
      last += CLUE_INTERVAL_MS;
    }
  };
  for (const tap of taps) {
    if (tap > elapsed) break;
    advance(tap);
    if (shown < total) {
      shown += 1;
      last = Math.max(last, tap);
    }
  }
  advance(elapsed);
  return { shown, nextAt: shown < total ? last + CLUE_INTERVAL_MS : null };
}

export function scoreFor(scoring, correct, clues = 1) {
  if (!correct) return 0;
  if (scoring?.kind === "clues") return scoring.points[Math.min(scoring.points.length, Math.max(1, clues)) - 1];
  return scoring?.points ?? 10;
}

/**
 * Chooses the next item: unused items first, then items not served in the last 20 rounds,
 * then the difficulty closest to the level. When all are recent, the one served longest ago.
 */
export function chooseItem(items, { level, used, recent, served = {} }, pick) {
  const taken = new Set(used);
  let rows = items.filter((item) => !taken.has(item.id));
  if (!rows.length) return null;
  const fresh = rows.filter((item) => !recent.has(item.id));
  if (fresh.length) rows = fresh;
  else {
    const when = (item) => served[item.id] ?? 0;
    const oldest = rows.reduce((min, item) => (when(item) < min ? when(item) : min), when(rows[0]));
    rows = rows.filter((item) => when(item) === oldest);
  }
  const target = difficultyFor(level);
  const distance = rows.reduce((min, item) => Math.min(min, Math.abs(item.difficulty - target)), 99);
  const pool = rows.filter((item) => Math.abs(item.difficulty - target) === distance);
  return pool[pick(pool.length)];
}

function shuffle(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function serveSaved(game, run, history, recent, now) {
  const options = { level: run.level, used: run.used, recent, served: history.served || {} };
  const pick = (n) => Math.floor(Math.random() * n);
  const last = run.used.at(-1);
  // Once the saved items are used up, earlier ones return, without repeats in the same level.
  const item = chooseItem(game.items, options, pick)
    || chooseItem(game.items, { ...options, used: [...run.level_used, last] }, pick)
    || chooseItem(game.items, { ...options, used: [last] }, pick)
    || chooseItem(game.items, { ...options, used: [] }, pick);
  if (!item) throw new Error("No questions are available right now. Please try again.");
  run.used = [...run.used, item.id];
  run.level_used = [...run.level_used, item.id];
  run.current = {
    id: item.id,
    payload: item.payload,
    difficulty: item.difficulty,
    options: shuffle(OPTION_KEYS).map((key, index) => ({ index, key, text: item.payload.options[OPTION_KEYS.indexOf(key)] })),
    taps: [],
    served_at: now,
    deadline_at: now + PRACTICE_SECONDS * 1000,
  };
  return run;
}

const recentIds = (game, history) => new Set([...(history.recent || []), ...(game.recent || [])].flat());

export function createSavedRun(game, history, { id, now = Date.now(), base = null, skip = null, clockOffset = 0 }) {
  const answered = base?.answered || 0;
  const run = {
    id,
    type: game.key,
    status: "playing",
    level: Math.floor(answered / ITEMS_PER_LEVEL) + 1,
    item_index: answered % ITEMS_PER_LEVEL,
    score: base?.score || 0,
    ...(base ? { base } : {}),
    lives_left: 1,
    lives_total: 1,
    started_at: now,
    clock_offset: clockOffset,
    used: skip ? [skip] : [],
    level_used: skip ? [skip] : [],
    answers: [],
    queued_count: 0,
    current: null,
  };
  return serveSaved(game, run, history, recentIds(game, history), now);
}

/** optionIndex -1 is a timeout. */
export function answerSavedRun(game, original, optionIndex, history, elapsed, now = Date.now()) {
  const current = original?.current;
  if (!current || original.status !== "playing") throw new Error("This question is already closed");
  const run = structuredClone(original);
  const limit = PRACTICE_SECONDS * 1000;
  const timedOut = optionIndex === -1 || elapsed >= limit || !current.options[optionIndex];
  const ms = timedOut ? limit : Math.min(limit, Math.max(1000, Math.round(elapsed)));
  const chosen = timedOut ? null : current.options[optionIndex].key;
  const correct = chosen === "a";
  const withClues = Boolean(current.payload.clues);
  const taps = withClues ? current.taps.map((tap) => Math.min(ms, Math.max(0, Math.round(tap)))) : [];
  const clues = withClues ? clueState(ms, taps).shown : 1;
  const points = scoreFor(game.scoring, correct, clues);
  run.answers.push({ question_id: current.id, chosen, elapsed_ms: ms, level: run.level, ...(withClues ? { taps } : {}) });
  let completedLevel = false;
  let reveal = null;
  if (correct) {
    run.score += points;
    run.item_index += 1;
    if (run.item_index >= ITEMS_PER_LEVEL) {
      run.level += 1;
      run.item_index = 0;
      run.level_used = [];
      completedLevel = true;
    }
    serveSaved(game, run, history, recentIds(game, history), now + 600);
  } else {
    const right = current.options.find((option) => option.key === "a");
    reveal = {
      correct_index: right.index,
      chosen_index: timedOut ? null : optionIndex,
      correct_text: right.text,
      chosen_text: timedOut ? "" : current.options[optionIndex].text,
      timed_out: timedOut,
    };
    run.lives_left = 0;
    run.status = "finished";
    run.current = null;
  }
  return { run, correct, points, clues_shown: clues, completedLevel, reveal };
}
