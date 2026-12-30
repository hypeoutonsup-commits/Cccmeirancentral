export const APP_TIMEZONE = process.env.APP_TIMEZONE || "Africa/Lagos";
export const STREAK_GRACE_DAYS = 1;

function partsInZone(date, timeZone = APP_TIMEZONE) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const values = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== "literal") values[part.type] = part.value;
  }
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
    second: Number(values.second),
  };
}

export function calendarDate(value, timeZone = APP_TIMEZONE) {
  const parts = partsInZone(new Date(value), timeZone);
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

export function zoneOffsetMinutes(value = new Date(), timeZone = APP_TIMEZONE) {
  const date = new Date(value);
  const parts = partsInZone(date, timeZone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return Math.round((asUtc - date.getTime()) / 60000);
}

function addCalendarDays(dateText, days) {
  const [year, month, day] = dateText.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + days));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}-${String(next.getUTCDate()).padStart(2, "0")}`;
}

export function calendarDaysBetween(later, earlier, timeZone = APP_TIMEZONE) {
  const end = calendarDate(later, timeZone);
  const start = calendarDate(earlier, timeZone);
  const endUtc = Date.parse(`${end}T00:00:00Z`);
  const startUtc = Date.parse(`${start}T00:00:00Z`);
  return Math.round((endUtc - startUtc) / 864e5);
}

function midnightUtc(dateText, timeZone = APP_TIMEZONE) {
  const [year, month, day] = dateText.split("-").map(Number);
  let utc = Date.UTC(year, month - 1, day, 0, 0, 0);
  for (let i = 0; i < 3; i += 1) {
    const offset = zoneOffsetMinutes(new Date(utc), timeZone);
    utc = Date.UTC(year, month - 1, day, 0, 0, 0) - offset * 60000;
  }
  return utc;
}

export function nextMidnightIso(now = new Date(), timeZone = APP_TIMEZONE) {
  const today = calendarDate(now, timeZone);
  return new Date(midnightUtc(addCalendarDays(today, 1), timeZone)).toISOString();
}

export function canStartNewDay(lastIso, now = new Date(), timeZone = APP_TIMEZONE) {
  if (!lastIso) return true;
  return calendarDate(now, timeZone) > calendarDate(lastIso, timeZone);
}

export function nextStreak(current, lastIso, now = new Date(), timeZone = APP_TIMEZONE) {
  if (!lastIso) return 1;
  const gap = calendarDaysBetween(now, lastIso, timeZone);
  if (gap <= 0) return Math.max(1, current || 1);
  if (gap <= 1 + STREAK_GRACE_DAYS) return (current || 0) + 1;
  return 1;
}
