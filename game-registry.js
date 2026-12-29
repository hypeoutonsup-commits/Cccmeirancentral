import { automaticParts, splitVerse, verseWords } from "./verse-split.js";
import { bundledBible, resolveBibleReference } from "./bible-reference.js";
import { parseBibleReference } from "./src/bible.js";
import { CLUE_COUNT, CLUE_INTERVAL_MS, CLUE_POINTS, CONTEST_TIMERS, ITEMS_PER_LEVEL, PRACTICE_SECONDS, scoreFor } from "./src/offline/engineRules.js";

export const DEFAULT_GAME_TYPE = "trivia";
export const BLANK = "_____";
const WRONG = ["wrong1", "wrong2", "wrong3"];
const CLUES = ["clue1", "clue2", "clue3", "clue4"];

export class RejectedRow extends Error {
  constructor(messages) {
    super([].concat(messages).join("; "));
    this.messages = [].concat(messages);
    this.status = 400;
  }
}

const isEnglish = (value) => /^[\t\n\r\x20-\x7E\u00A0-\u024F\u2010-\u2027\u2030-\u205E]*$/.test(value);
const clean = (value) => (typeof value === "string" || typeof value === "number" ? String(value).replace(/\s+/g, " ").trim() : "");
const maxLength = (column) => (CLUES.includes(column) || column === "question" ? 400 : column === "instruction" ? 200 : 120);

/** Checks the fields every game has in common. */
function readFields(fields, columns) {
  const values = {};
  for (const column of columns) values[column] = clean(fields?.[column]);
  return checkFields(values, columns);
}

function checkFields(values, columns) {
  const errors = [];
  const missing = columns.filter((column) => !values[column]);
  if (missing.length) errors.push(`Missing ${missing.join(", ")}`);
  const difficulty = Number(values.difficulty);
  if (values.difficulty && (!Number.isInteger(difficulty) || difficulty < 1 || difficulty > 10)) errors.push("Difficulty must be 1 to 10");
  for (const column of columns) {
    if (values[column].length > maxLength(column)) errors.push(`${column} must be at most ${maxLength(column)} characters`);
  }
  if (!isEnglish(Object.values(values).join(" "))) errors.push("Items must be in English");
  if (errors.length) throw new RejectedRow(errors);
  return { values, difficulty };
}

function checkOptions(options) {
  if (new Set(options.map((option) => option.toLowerCase())).size !== 4) throw new RejectedRow("The answer and the three wrong options must all be different");
  return options;
}

function registryEntry(entry) {
  return Object.freeze({
    group: "Bible Games",
    engine: true,
    items_per_level: ITEMS_PER_LEVEL,
    points_per_item: 10,
    timer: { practice_seconds: PRACTICE_SECONDS, contest_timers: CONTEST_TIMERS },
    scoring: { kind: "fixed", points: 10, label: "10 points for each correct answer" },
    flags: { practice: true, contest_eligible: true, offline_eligible: true },
    clues: 0,
    ...entry,
    score: (correct, clues) => scoreFor(entry.scoring || { kind: "fixed", points: 10 }, correct, clues),
  });
}

const WHO_COLUMNS = ["difficulty", "topic", ...CLUES, "answer", ...WRONG];

function validateWhoAmI(fields) {
  const { values, difficulty } = readFields(fields, WHO_COLUMNS);
  const clues = CLUES.map((key) => values[key]);
  const options = checkOptions([values.answer, ...WRONG.map((key) => values[key])]);
  return {
    difficulty,
    topic: values.topic,
    dedupe_key: `${values.answer}|${clues[0]}`.toLowerCase(),
    payload: { prompt: "Who am I?", clues, options },
  };
}

const BLANK_COLUMNS = ["difficulty", "reference", "blank_word", ...WRONG];
const WORD = /^[A-Za-z]+(?:['-][A-Za-z]+)*$/;

export function hideWord(text, word) {
  const pattern = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?<![A-Za-z])${pattern}(?![A-Za-z])`, "i").exec(text);
  if (!match) return null;
  return { found: match[0], prompt: `${text.slice(0, match.index)}${BLANK}${text.slice(match.index + match[0].length)}` };
}

// Give every option the same capitals as the hidden word, so capitals never give it away.
function matchCase(sample, word) {
  if (sample === sample.toLowerCase()) return word.toLowerCase();
  if (sample.length > 1 && sample === sample.toUpperCase()) return word.toUpperCase();
  return word[0].toUpperCase() + word.slice(1);
}

function validateFillBlank(fields) {
  const { values, difficulty } = readFields(fields, BLANK_COLUMNS);
  let passage;
  try {
    passage = resolveBibleReference(values.reference, { requireVerse: true, maxVerses: 1 });
  } catch (error) {
    if (error.status !== 400) throw error;
    throw new RejectedRow(/shorter passage/.test(error.message) ? `Use a single verse: ${values.reference}` : error.message);
  }
  for (const column of ["blank_word", ...WRONG]) values[column] = values[column].replace(/’/g, "'");
  const notWords = ["blank_word", ...WRONG].filter((column) => !WORD.test(values[column]));
  if (notWords.length) throw new RejectedRow(`${notWords.join(", ")} must be one word`);
  const hidden = hideWord(passage.text, values.blank_word);
  if (!hidden) throw new RejectedRow(`The word "${values.blank_word}" is not in ${passage.reference}`);
  const options = checkOptions([hidden.found, ...WRONG.map((key) => matchCase(hidden.found, values[key]))]);
  const { book, index } = parseBibleReference(passage.reference)[0];
  return {
    difficulty,
    topic: bundledBible()[index]?.[0] || book,
    dedupe_key: `${passage.key}|${hidden.found.toLowerCase()}`,
    payload: { prompt: hidden.prompt, reference: passage.reference, options },
  };
}

const wrongFields = (payload) => Object.fromEntries(WRONG.map((key, i) => [key, payload.options[i + 1]]));
const optionSchema = { type: "array", minItems: 4, maxItems: 4, items: "string", description: "The correct answer first, then three wrong options" };

const TRIVIA_COLUMNS = ["topic", "difficulty", "clause", "lesson", "question", "a", "b", "c", "d", "correct"];

const registry = new Map();

export function registerGameType(entry) {
  const type = registryEntry(entry);
  if (!/^[a-z][a-z0-9_]{1,40}$/.test(type.key) || registry.has(type.key)) throw new Error(`Cannot register game type ${type.key}`);
  registry.set(type.key, type);
  return type;
}

// Trivia is described here so contests can name it. It still runs on its own code in game.js.
registerGameType({
  key: DEFAULT_GAME_TYPE,
  name: "Trivia",
  group: "Trivia",
  engine: false,
  description: "Bible and church questions",
  import_columns: TRIVIA_COLUMNS,
  schema: { question: "string", a: "string", b: "string", c: "string", d: "string", correct: ["a", "b", "c", "d"] },
  validate(fields) {
    const { values, difficulty } = readFields(fields, TRIVIA_COLUMNS.filter((key) => key !== "clause" && key !== "lesson"));
    const correct = values.correct.toLowerCase();
    if (!["a", "b", "c", "d"].includes(correct)) throw new RejectedRow("Correct must be a, b, c, or d");
    return { difficulty, topic: values.topic.toLowerCase(), payload: { ...values, correct } };
  },
});

registerGameType({
  key: "who_am_i",
  name: "Who Am I?",
  description: "Guess who is speaking. The fewer clues you use, the more points you earn.",
  how_to_play: "A new clue appears every 5 seconds, or tap Next clue. You earn 10, 7, 5, or 3 points depending on how many clues are showing.",
  scoring: { kind: "clues", points: CLUE_POINTS, label: "10, 7, 5, or 3 points with 1, 2, 3, or 4 clues showing" },
  clues: CLUE_COUNT,
  clue_interval_ms: CLUE_INTERVAL_MS,
  import_columns: WHO_COLUMNS,
  schema: { prompt: "string", clues: { type: "array", minItems: 4, maxItems: 4, items: "string", description: "Hardest clue first" }, options: optionSchema },
  validate: validateWhoAmI,
  toFields: (payload) => ({
    ...Object.fromEntries(CLUES.map((key, i) => [key, payload.clues[i]])),
    answer: payload.options[0],
    ...wrongFields(payload),
  }),
  example: ["1", "Prophets", "I anointed a king.", "My sons did not walk in my ways.", "As a boy I slept near Eli.", "I answered, Speak; for thy servant heareth.", "Samuel", "Eli", "Nathan", "Elijah"],
});

registerGameType({
  key: "fill_blank",
  name: "Fill in the Blank",
  description: "Choose the missing word in a KJV verse.",
  how_to_play: "Each verse has one missing word. You earn 10 points for each correct answer.",
  import_columns: BLANK_COLUMNS,
  schema: { prompt: "string", reference: "string", options: optionSchema },
  validate: validateFillBlank,
  toFields: (payload) => ({ reference: payload.reference, blank_word: payload.options[0], ...wrongFields(payload) }),
  example: ["1", "Psalm 23:1", "shepherd", "king", "father", "rock"],
});

const ORDER_ITEMS = ["item1", "item2", "item3", "item4", "item5", "item6"];
const ORDER_REQUIRED = ["difficulty", "topic", "instruction"];

function validateBibleOrder(fields) {
  const errors = [];
  let checked;
  try {
    checked = readFields(fields, ORDER_REQUIRED);
  } catch (error) {
    if (!error.messages) throw error;
    errors.push(...error.messages);
  }
  const cells = ORDER_ITEMS.map((column) => clean(fields?.[column]));
  const last = cells.findLastIndex(Boolean);
  const options = cells.slice(0, last + 1).filter(Boolean);
  cells.slice(0, last + 1).forEach((cell, i) => { if (!cell) errors.push(`${ORDER_ITEMS[i]} is blank. Fill the items in order without gaps`); });
  if (options.length < 3) errors.push("At least 3 items are required");
  cells.forEach((cell, i) => { if (cell.length > 120) errors.push(`${ORDER_ITEMS[i]} must be at most 120 characters`); });
  if (!isEnglish(options.join(" "))) errors.push("Items must be in English");
  const seen = new Set();
  for (const option of options) {
    const key = option.toLowerCase();
    if (seen.has(key)) errors.push(`"${option}" appears more than once in this row`);
    seen.add(key);
  }
  if (errors.length) throw new RejectedRow([...new Set(errors)]);
  const { values, difficulty } = checked;
  return { difficulty, topic: values.topic, dedupe_key: [values.instruction, ...options].join("|").toLowerCase(), payload: { prompt: values.instruction, ordered: true, options } };
}

function validateVerseBuilder(fields) {
  const { values, difficulty } = readFields(fields, ["difficulty", "reference"]);
  const raw = clean(fields?.parts);
  if (raw && !/^[3-6]$/.test(raw)) throw new RejectedRow("parts must be a whole number from 3 to 6, or empty");
  let passage;
  try {
    passage = resolveBibleReference(values.reference, { requireVerse: true, maxVerses: 1 });
  } catch (error) {
    if (error.status !== 400) throw error;
    throw new RejectedRow(/shorter passage/.test(error.message) ? `Use a single verse: ${values.reference}` : error.message);
  }
  const words = verseWords(passage.text).length;
  if (words < 6 || words > 40) throw new RejectedRow(`${passage.reference} has ${words} words. Choose a verse with 6 to 40 words`);
  const { book, index } = parseBibleReference(passage.reference)[0];
  return {
    difficulty,
    topic: bundledBible()[index]?.[0] || book,
    dedupe_key: passage.key,
    payload: {
      prompt: "Tap the phrases in order to rebuild the verse.", reference: passage.reference, hide_reference: true, ordered: true,
      parts: raw ? Number(raw) : null, options: splitVerse(passage.text, raw ? Number(raw) : automaticParts(words)),
    },
  };
}

const orderSchema = (description) => ({ type: "array", minItems: 3, maxItems: 6, items: "string", description });
const orderScoring = { kind: "fixed", points: 10, label: "10 points for each fully correct order" };

registerGameType({
  key: "bible_order",
  name: "Bible Order",
  answer_kind: "order",
  scoring: orderScoring,
  description: "Put Bible books, people, and events in the right order.",
  how_to_play: "Tap the items in the order you believe is correct. Your answer is checked after the last tap. You earn 10 points when the whole order is right.",
  import_columns: [...ORDER_REQUIRED, ...ORDER_ITEMS],
  optional_columns: ["item4", "item5", "item6"],
  import_note: "Write 3 to 6 items in the correct order, starting at item1 with no blank gaps. The app shuffles them for players.",
  labels: { instruction: "Instruction", ...Object.fromEntries(ORDER_ITEMS.map((key, i) => [key, `Item ${i + 1}${i > 2 ? " (optional)" : ""}`])) },
  schema: { prompt: "string", options: orderSchema("Items in the correct order") },
  validate: validateBibleOrder,
  toFields: (payload) => ({ instruction: payload.prompt, ...Object.fromEntries(ORDER_ITEMS.map((key, i) => [key, payload.options[i] || ""])) }),
  example: ["1", "Events", "Put these events in the order they happened.", "Creation", "The Flood", "The Exodus", "David becomes king", "", ""],
});

registerGameType({
  key: "verse_builder",
  name: "Verse Builder",
  answer_kind: "order",
  scoring: orderScoring,
  description: "Rebuild a KJV verse one phrase at a time.",
  how_to_play: "Tap the phrases in order to rebuild the verse. Your answer is checked after the last tap, and then you see the reference. You earn 10 points when the whole verse is right.",
  import_columns: ["difficulty", "reference", "parts"],
  optional_columns: ["parts"],
  import_note: "Give one verse of 6 to 40 words per row. The text comes from the KJV in the app. Leave parts empty for an automatic split, or choose 3 to 6.",
  labels: { parts: "Number of parts, 3 to 6 (optional)" },
  schema: { prompt: "string", reference: "string", parts: "number or null", options: orderSchema("Phrases in the correct order") },
  validate: validateVerseBuilder,
  toFields: (payload) => ({ reference: payload.reference, parts: payload.parts ?? "" }),
  example: ["1", "John 3:16", ""],
});

export function gameType(key) {
  return typeof key === "string" ? registry.get(key) || null : null;
}

export function gameTypes() {
  return [...registry.values()];
}

export function engineGameType(key) {
  const type = gameType(key);
  return type?.engine ? type : null;
}

export function engineGameTypes() {
  return gameTypes().filter((type) => type.engine);
}

export function describeGameType(type) {
  const { key, name, group, description, how_to_play: howToPlay = "", items_per_level, points_per_item, timer, scoring, flags, clues, clue_interval_ms = null } = type;
  return { ...(type.answer_kind ? { answer_kind: type.answer_kind } : {}), key, name, group, description, how_to_play: howToPlay, items_per_level, points_per_item, max_points_per_level: items_per_level * points_per_item, timer, scoring, flags, clues, clue_interval_ms };
}
