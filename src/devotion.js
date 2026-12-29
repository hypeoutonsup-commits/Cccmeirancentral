/** Rules shared by the server and the app for devotion journeys and the journal. */
export const FRUITS = ["love", "joy", "peace", "longsuffering", "gentleness", "goodness", "faith", "meekness", "temperance"];
export const JOURNEY_COLUMNS = ["journey", "day", "fruit", "title", "reference", "reflection", "prayer", "step", "journal_prompt"];
export const JOURNAL_MAX = 2000;
export const JOURNAL_TITLE_MAX = 120;

export const fruitFor = (day) => FRUITS[Math.floor((day - 1) / 7)] || null;
export const capital = (word) => (word ? word[0].toUpperCase() + word.slice(1) : "");

export function daysBetween(later, earlier) {
  return Math.round((Date.parse(`${later}T00:00:00Z`) - Date.parse(`${earlier}T00:00:00Z`)) / 864e5);
}

/**
 * Works out where a member stands. Days follow one another in order, at most one per calendar day.
 * completed: [{ day, date }] for this journey. startedOn: the calendar day the member began or came back to it.
 */
export function journeyStatus({ total, completed, startedOn, finished = false }, today) {
  const done = completed.length;
  const last = completed[done - 1];
  const base = { completed_count: done, next_day: null, welcome_back: "", previous_day: last?.day ?? null };
  if (finished || done >= total) return { ...base, state: "completed", day: total };
  if (last && last.date >= today) return { ...base, state: "done_today", day: last.day, next_day: done + 1 };
  const since = last && last.date > startedOn ? last.date : startedOn;
  const day = done + 1;
  return { ...base, state: "open", day, welcome_back: since && daysBetween(today, since) > 1 ? `Welcome back. Continue with day ${day}.` : "" };
}

export const lengthOf = (text) => Array.from(text).length;

/** Returns a message when a journal entry cannot be saved. */
export function journalProblem({ text, title = "", date } = {}, today) {
  if (typeof text !== "string" || !text.trim()) return "Write something in your journal entry first.";
  if (lengthOf(text.trim()) > JOURNAL_MAX) return "A journal entry can have up to 2,000 characters.";
  if (title != null && (typeof title !== "string" || lengthOf(title.trim()) > JOURNAL_TITLE_MAX)) return `A title can have up to ${JOURNAL_TITLE_MAX} characters.`;
  if (date !== undefined && date !== null && date !== "") {
    const parsed = typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null;
    if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date || date < "1900-01-01") return "Choose a valid date.";
    if (date > today) return "The date cannot be in the future.";
  }
  return "";
}

export function matchesWords(entry, query, extra = "") {
  const words = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
  const haystack = `${entry.title || ""}\n${entry.text}\n${extra}`.toLowerCase();
  return words.every((word) => haystack.includes(word));
}

export const newestFirst = (a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at);
