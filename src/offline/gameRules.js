export const TOPIC_LABELS = {
  bible: "Bible",
  ccc_constitution: "Constitution",
  ccc_history: "Church history",
  ccc_hymns: "Hymns",
  order_of_service: "Order of Service",
};

const GROUPS = {
  bible: ["bible"],
  constitution: ["ccc_constitution", "ccc_history"],
  hymns: ["ccc_hymns"],
  order_of_service: ["order_of_service"],
};

export const DEFAULT_GAME_SETTINGS = {
  practice_seconds: 20,
  questions_per_level: 10,
  points_per_correct: 10,
  recent_runs: 20,
  lives: { practice: { free: 1, premium: 1 }, contest: { free: 1, premium: 2 } },
  topic_mix: { bible: 70, constitution: 13, hymns: 12, order_of_service: 5 },
};

function shuffle(items, random) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function weighted(entries, random) {
  const usable = entries.filter(([, weight]) => weight > 0);
  if (!usable.length) return null;
  const total = usable.reduce((sum, [, weight]) => sum + weight, 0);
  let roll = random() * total;
  for (const [name, weight] of usable) {
    if (roll < weight) return name;
    roll -= weight;
  }
  return usable[usable.length - 1][0];
}

function closest(rows, level) {
  const target = Math.min(10, Math.ceil(Number(level) / 2));
  let best = Infinity;
  for (const row of rows) best = Math.min(best, Math.abs(row.difficulty - target));
  return rows.filter((row) => Math.abs(row.difficulty - target) === best);
}

export function chooseOfflineQuestion(pack, run, history = {}, random = Math.random) {
  const settings = { ...DEFAULT_GAME_SETTINGS, ...(pack.settings || {}) };
  const questions = pack.questions || [];
  if (!questions.length) return null;
  const served = history.served || {};
  const recent = new Set([...(history.recent || []), ...(pack.recent || [])].flat());
  const used = new Set(run.used || []);
  const levelUsed = new Set(run.level_used || []);
  const last = (run.used || []).at(-1);

  let candidates = questions.filter((q) => !used.has(q.id));
  // The offline pool is smaller than the full bank. Once it is exhausted, reuse
  // questions from earlier levels while avoiding repeats within the current level.
  if (!candidates.length) candidates = questions.filter((q) => !levelUsed.has(q.id) && q.id !== last);
  if (!candidates.length) candidates = questions.filter((q) => q.id !== last);
  if (!candidates.length) candidates = questions;

  const mix = settings.topic_mix || DEFAULT_GAME_SETTINGS.topic_mix;
  const inGroup = (group) => candidates.filter((q) => (GROUPS[group] || [group]).includes(q.topic));
  const wanted = weighted(Object.entries(mix), random) || "bible";
  let pool = inGroup(wanted);
  if (!pool.length) {
    const others = ["constitution", "hymns", "order_of_service"]
      .filter((group) => group !== wanted && mix[group] > 0 && inGroup(group).length)
      .map((group) => [group, mix[group]]);
    const fallback = weighted(others, random);
    if (fallback) pool = inGroup(fallback);
    else if (wanted !== "bible") pool = inGroup("bible");
  }
  // If the downloaded pool has no questions for the selected topics, use any
  // available offline question so the saved pack remains playable.
  if (!pool.length) pool = candidates;

  const fresh = pool.filter((q) => !recent.has(q.id));
  if (fresh.length) {
    const selected = closest(fresh, run.level);
    return selected[Math.floor(random() * selected.length)];
  }
  const oldest = Math.min(...pool.map((q) => Number(served[q.id] || 0)));
  const selected = closest(pool.filter((q) => Number(served[q.id] || 0) === oldest), run.level);
  return selected[Math.floor(random() * selected.length)];
}

function serve(pack, run, history, now, random) {
  const question = chooseOfflineQuestion(pack, run, history, random);
  if (!question) throw new Error("No questions are available right now. Please try again.");
  const seconds = 20;
  const order = shuffle(["a", "b", "c", "d"], random);
  run.used = [...run.used, question.id];
  run.level_used = [...run.level_used, question.id];
  run.current = {
    id: question.id,
    question: question.question,
    options: order.map((key, index) => ({ index, key, text: question.options[key] })),
    correct: question.correct,
    served_at: now,
    deadline_at: now + seconds * 1000,
    seconds,
  };
  return run;
}

export function createOfflineRun(pack, history = {}, { id, now = Date.now(), random = Math.random, base = null, skip = null } = {}) {
  const settings = { ...DEFAULT_GAME_SETTINGS, ...(pack.settings || {}) };
  const premium = Boolean(pack.membership?.premium);
  const lives = settings.lives?.practice?.[premium ? "premium" : "free"] || 1;
  const answered = Math.floor((base?.score || 0) / 10);
  const run = {
    id,
    mode: "practice",
    source: "offline",
    status: "playing",
    // A round that began on the server continues from the score the server had judged.
    level: Math.floor(answered / 10) + 1,
    question_index: answered % 10,
    score: answered * 10,
    ...(base ? { base } : {}),
    lives_left: lives,
    lives_total: lives,
    premium,
    started_at: now,
    clock_offset: Number(pack.clock_offset || 0),
    used: skip ? [skip] : [],
    level_used: skip ? [skip] : [],
    answers: [],
    queued_count: 0,
    review: null,
    current: null,
  };
  return serve(pack, run, history, now, random);
}

// optionIndex is -1 for a timeout. The caller locks input before applying this.
export function answerOfflineRun(pack, original, optionIndex, history = {}, { now = Date.now(), elapsed = null, left = false, random = Math.random } = {}) {
  if (!original || original.status !== "playing" || !original.current || original.review) {
    throw new Error("This question is already closed");
  }
  const run = structuredClone(original);
  const current = run.current;
  const limit = 20000;
  let ms = elapsed == null ? now - current.served_at : elapsed;
  const timedOut = optionIndex === -1 && !left || ms > limit;
  let chosen = null;
  if (!timedOut && !left && Number.isInteger(optionIndex) && current.options[optionIndex]) {
    chosen = current.options[optionIndex].key;
  }
  if (timedOut) ms = limit;
  ms = Math.min(limit, Math.max(1000, Math.round(ms)));
  const correct = Boolean(chosen && chosen === current.correct);
  run.answers.push({
    question_id: current.id,
    chosen,
    elapsed_ms: ms,
    level: run.level,
    ...(left ? { left: true } : {}),
  });

  let completedLevel = false;
  if (correct) {
    run.score += 10;
    run.question_index += 1;
    if (run.question_index >= 10) {
      run.level += 1;
      run.question_index = 0;
      run.level_used = [];
      completedLevel = true;
    }
  } else {
    run.lives_left -= 1;
    run.review = {
      question: current.question,
      options: current.options.map(({ index, text }) => ({ index, text })),
      correct_index: current.options.findIndex((option) => option.key === current.correct),
      chosen_index: chosen ? current.options.findIndex((option) => option.key === chosen) : null,
      correct_text: current.options.find((option) => option.key === current.correct)?.text || "",
      chosen_text: chosen ? current.options.find((option) => option.key === chosen)?.text || "" : "",
      timed_out: timedOut,
    };
  }

  if (run.lives_left <= 0) {
    run.lives_left = 0;
    run.status = "finished";
    run.completed_at = now;
    run.current = null;
  } else {
    // The next question starts when the player continues after a wrong answer.
    serve(pack, run, history, now + (correct ? 600 : 0), random);
    if (!correct) run.waiting_to_continue = true;
  }
  return { run, correct, completedLevel };
}

export function filterStudy(pack, topic = "", search = "") {
  if (!pack) return [];
  const terms = String(search || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  return (pack.questions || []).filter((question) => {
    if (topic && question.topic !== topic) return false;
    if (!terms.length) return true;
    const refs = (question.refs || []).map((key) => pack.references?.[key]).filter(Boolean);
    const text = [
      question.question,
      ...Object.values(question.options || {}),
      TOPIC_LABELS[question.topic] || question.topic,
      ...refs.flatMap((ref) => [ref.title, ref.body]),
    ].join("\n").toLowerCase();
    return terms.every((term) => text.includes(term));
  });
}

export function formatBytes(bytes) {
  const value = Number(bytes || 0);
  if (value < 1024) return `${value} bytes`;
  return `${(value / 1024).toFixed(1)} KB`;
}
