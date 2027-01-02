const LAGOS = "Africa/Lagos";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function parseDate(value) {
  if (value == null || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

function lagosParts(date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: LAGOS,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const value = Object.fromEntries(parts.filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
  return { year: Number(value.year), month: Number(value.month), day: Number(value.day) };
}

function lagosDayNumber(date) {
  const parts = lagosParts(date);
  return Date.UTC(parts.year, parts.month - 1, parts.day) / 864e5;
}

function unit(count, word) {
  return `${count} ${word}${count === 1 ? "" : "s"} ago`;
}

/** Short member-facing time. Empty when the date is missing or invalid. */
export function friendlyTime(value, now = new Date()) {
  const date = parseDate(value);
  const clock = parseDate(now) || new Date();
  if (!date) return "";
  const age = clock.getTime() - date.getTime();
  if (age >= 0 && age < 60_000) return "Just now";
  if (age >= 0 && age < 60 * 60_000) return unit(Math.floor(age / 60_000), "minute");
  if (age >= 0 && age < 24 * 60 * 60_000) return unit(Math.floor(age / (60 * 60_000)), "hour");
  if (age >= 0 && lagosDayNumber(clock) - lagosDayNumber(date) === 1) return "Yesterday";
  return calendarDay(date, clock);
}

function calendarDay(date, clock) {
  const parts = lagosParts(date);
  const month = MONTHS[parts.month - 1];
  if (parts.year === lagosParts(clock).year) return `${parts.day} ${month}`;
  return `${parts.day} ${month} ${parts.year}`;
}

/** Calendar day in Lagos, for week starts and other dates that are not a moment. */
export function friendlyDay(value, now = new Date()) {
  const raw = String(value || "");
  const date = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T12:00:00+01:00`) : parseDate(value);
  const clock = parseDate(now) || new Date();
  if (!date) return "";
  return calendarDay(date, clock);
}

/** Exact Lagos date and time for the title and the TalkBack label. */
export function exactTimeLabel(value, prefix = "Posted") {
  const date = parseDate(value);
  if (!date) return "";
  const day = new Intl.DateTimeFormat("en-GB", {
    timeZone: LAGOS,
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
  const time = new Intl.DateTimeFormat("en-US", {
    timeZone: LAGOS,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(date);
  return `${prefix} ${day} at ${time}`;
}
