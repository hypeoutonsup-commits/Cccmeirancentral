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
export const ORDER_KEYS = ["a", "b", "c", "d", "e", "f"];

// Games answered by tapping items in order. Key "a" is the first item, "b" the second, and so on.
// An answer is written as these keys, such as "bacd", or fewer keys when time runs out.
export const orderKeys = (payload) => ORDER_KEYS.slice(0, payload.options.length);
export const orderText = (payload, key) => payload.options[ORDER_KEYS.indexOf(key)];

export function validOrder(payload, order) {
  if (typeof order !== "string" || !order) return false;
  const keys = orderKeys(payload);
  return new Set(order).size === order.length && [...order].every((key) => keys.includes(key));
}

/** Phrases with identical wording are interchangeable. */
export function orderIsRight(payload, order) {
  return validOrder(payload, order) && order.length === payload.options.length && [...order].every((key, i) => orderText(payload, key) === payload.options[i]);
}

export function orderResult(payload, order) {
  const chosen = order ? [...order].map((key) => orderText(payload, key)) : [];
  const join = (list) => list.join(payload.reference ? " " : ", ");
  return {
    correct_order: payload.options,
    chosen_order: chosen,
    reference: payload.reference || "",
    correct_text: join(payload.options),
    chosen_text: join(chosen),
    timed_out: chosen.length < payload.options.length,
  };
}

/** Shuffles so the items never start in the correct order. */
export function shuffleOrder(payload, mix) {
  const keys = orderKeys(payload);
  for (let tries = 0; tries < 20; tries += 1) {
    const mixed = mix(keys);
    if (!orderIsRight(payload, mixed.join(""))) return mixed;
  }
  for (let turn = 1; turn < keys.length; turn += 1) {
    const turned = [...keys.slice(turn), ...keys.slice(0, turn)];
    if (!orderIsRight(payload, turned.join(""))) return turned;
  }
  return [...keys].reverse();
}

export const isTapList = (taps, size) => Array.isArray(taps) && taps.length <= size && new Set(taps).size === taps.length
  && taps.every((i) => Number.isInteger(i) && i >= 0 && i < size);
export const tapsToOrder = (taps, shown) => (taps.length ? taps.map((i) => shown[i]).join("") : null);
/** How long a correct answer stays on screen. Verse Builder holds a little longer so the reference can be read. */
export const correctPause = (key) => (key === "verse_builder" ? 1800 : 900);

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
    options: item.payload.ordered ? shuffleOrder(item.payload, shuffle).map((key, index) => ({ index, key, text: orderText(item.payload, key) }))
      : shuffle(OPTION_KEYS).map((key, index) => ({ index, key, text: item.payload.options[OPTION_KEYS.indexOf(key)] })),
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
  const ordered = Boolean(current.payload.ordered);
  const size = current.options.length;
  const given = ordered && isTapList(optionIndex, size) ? optionIndex : [];
  const timedOut = optionIndex === -1 || elapsed >= limit || (ordered ? given.length < size : !current.options[optionIndex]);
  const ms = timedOut ? limit : Math.min(limit, Math.max(1000, Math.round(elapsed)));
  let chosen = null;
  if (ordered) chosen = tapsToOrder(timedOut ? given.slice(0, size - 1) : given, current.options.map((option) => option.key));
  else if (!timedOut) chosen = current.options[optionIndex].key;
  const correct = ordered ? orderIsRight(current.payload, chosen) : chosen === "a";
  const withClues = Boolean(current.payload.clues);
  const taps = withClues ? current.taps.map((tap) => Math.min(ms, Math.max(0, Math.round(tap)))) : [];
  const clues = withClues ? clueState(ms, taps).shown : 1;
  const points = scoreFor(game.scoring, correct, clues);
  run.answers.push({ question_id: current.id, chosen, elapsed_ms: ms, level: run.level, ...(withClues ? { taps } : {}) });
  let completedLevel = false;
  let reveal = ordered ? orderResult(current.payload, chosen) : null;
  if (correct) {
    run.score += points;
    run.item_index += 1;
    if (run.item_index >= ITEMS_PER_LEVEL) {
      run.level += 1;
      run.item_index = 0;
      run.level_used = [];
      completedLevel = true;
    }
    serveSaved(game, run, history, recentIds(game, history), now + correctPause(game.key) - 300);
  } else {
    const right = current.options.find((option) => option.key === "a");
    reveal ||= {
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
