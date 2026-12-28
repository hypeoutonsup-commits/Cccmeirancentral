import { getDb, withTransaction } from "./db.js";
import { bundledBible } from "./bible-reference.js";
import { referenceLabel } from "./src/bible.js";
import { explainReference, explanationsComplete, fail, providerConfig, savedExplanation } from "./explanations.js";

// One verse every 10 seconds, about 6 requests a minute, under the provider's 15 a minute.
export const PACE_MS = 10_000;
export const DEFAULT_DAILY_CAP = 450;
const DAY_MS = 24 * 60 * 60_000;
const PACIFIC = "America/Los_Angeles";
const IDLE_MS = 30_000;
const FIRST_BACKOFF_MS = 60_000;
const MAX_BACKOFF_MS = 60 * 60_000;
const MAX_FORMAT_TRIES = 3;
const MAX_SERVICE_ERRORS = 10;
const LOOKUPS_PER_STEP = 500;
const NOT_CONFIGURED = "The AI provider is not configured. Configure it on the server, then resume.";

let lastRequest = 0;

const iso = (time) => new Date(time).toISOString();

function pacificDate(now) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: PACIFIC, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date(now));
}

/** Midnight Pacific, when the provider's daily quota resets. */
function nextPacificMidnight(now) {
  const today = pacificDate(now);
  let low = now;
  let high = now + 26 * 60 * 60_000;
  while (high - low > 1000) {
    const middle = Math.floor((low + high) / 2);
    if (pacificDate(middle) === today) low = middle;
    else high = middle;
  }
  return high;
}

function pacificDayStart(now) {
  const today = pacificDate(now);
  let low = now - 26 * 60 * 60_000;
  let high = now;
  while (high - low > 1000) {
    const middle = Math.floor((low + high) / 2);
    if (pacificDate(middle) === today) high = middle;
    else low = middle;
  }
  return high;
}

export function bibleOutline() {
  return bundledBible().map(([name, chapters]) => ({ name, chapters: chapters.length }));
}

function dailyCap() {
  return getDb().prepare("SELECT bulk_daily_cap FROM verse_explanation_settings WHERE id = 1").get()?.bulk_daily_cap ?? DEFAULT_DAILY_CAP;
}

function requestsSince(since) {
  return getDb().prepare("SELECT requested_at FROM explanation_job_requests WHERE requested_at > ? ORDER BY requested_at")
    .all(new Date(since).toISOString())
    .map((row) => Date.parse(row.requested_at));
}

function usedToday(now) {
  return requestsSince(pacificDayStart(now) - 1).filter((time) => pacificDate(time) === pacificDate(now)).length;
}

function usedRolling(now) {
  return requestsSince(now - DAY_MS).length;
}

/** When the next background request is allowed by the daily cap, or 0 when one is allowed now. */
function capOpensAt(now) {
  const cap = dailyCap();
  const today = requestsSince(pacificDayStart(now) - 1).filter((time) => pacificDate(time) === pacificDate(now));
  const rolling = requestsSince(now - DAY_MS);
  let opens = 0;
  if (today.length >= cap) opens = Math.max(opens, nextPacificMidnight(now));
  if (rolling.length >= cap) opens = Math.max(opens, rolling[rolling.length - cap] + DAY_MS);
  return opens;
}

function lastRequestAt() {
  const row = getDb().prepare("SELECT requested_at FROM explanation_job_requests ORDER BY id DESC LIMIT 1").get();
  return row ? Date.parse(row.requested_at) : 0;
}

function recordRequest(now) {
  const db = getDb();
  db.prepare("INSERT INTO explanation_job_requests (requested_at) VALUES (?)").run(iso(now));
  db.prepare("DELETE FROM explanation_job_requests WHERE requested_at <= ?").run(iso(now - 2 * DAY_MS));
}

function activeJob() {
  return getDb().prepare("SELECT * FROM explanation_jobs WHERE status IN ('running', 'paused')").get() || null;
}

function chapterLabel(book, chapter) {
  return referenceLabel({ book: bundledBible()[book][0], chapter });
}

function verseLabel(book, chapter, verse) {
  const bible = bundledBible();
  if (!bible[book]?.[1]?.[chapter - 1]?.[verse - 1]) return "";
  return referenceLabel({ book: bible[book][0], chapter, verse });
}

function nextMissingVerse() {
  const saved = new Set(
    getDb().prepare("SELECT book, chapter, verse FROM verse_explanations WHERE verse IS NOT NULL AND verse_end = verse")
      .all()
      .map((row) => `${row.book}:${row.chapter}:${row.verse}`)
  );
  const bible = bundledBible();
  for (let book = 0; book < bible.length; book += 1) {
    for (let chapter = 1; chapter <= bible[book][1].length; chapter += 1) {
      const verses = bible[book][1][chapter - 1].length;
      for (let verse = 1; verse <= verses; verse += 1) {
        if (!saved.has(`${book}:${chapter}:${verse}`)) return verseLabel(book, chapter, verse);
      }
    }
  }
  return "";
}

function serialize(job) {
  if (!job) return null;
  const processed = job.created + job.already_saved + job.failed;
  const first = chapterLabel(job.start_book, job.start_chapter);
  const last = chapterLabel(job.end_book, job.end_chapter);
  return {
    id: job.id,
    status: job.status,
    range: first === last ? first : `${first} to ${last}`,
    total: job.total,
    processed,
    percent: job.total ? Math.floor((processed / job.total) * 100) : 100,
    created: job.created,
    already_saved: job.already_saved,
    failed: job.failed,
    wait_until: job.status === "running" ? job.wait_until : null,
    wait_reason: job.status === "running" ? job.wait_reason : "",
    position: job.status === "finished" ? "" : verseLabel(job.next_book, job.next_chapter, job.next_verse),
    message: job.message,
    created_at: job.created_at,
    updated_at: job.updated_at,
  };
}

export function jobStatus(now = Date.now()) {
  const job = activeJob() || getDb().prepare("SELECT * FROM explanation_jobs ORDER BY id DESC LIMIT 1").get();
  return {
    enabled: Boolean(providerConfig()),
    daily_cap: dailyCap(),
    used_today: usedToday(now),
    used_rolling: usedRolling(now),
    resets_at: new Date(nextPacificMidnight(now)).toISOString(),
    saved: getDb().prepare("SELECT COUNT(*) AS n FROM verse_explanations").get().n,
    complete: explanationsComplete(),
    current_verse: serialize(job)?.position || nextMissingVerse(),
    job: serialize(job),
  };
}

function chapterNumber(book, value, name) {
  if (!Number.isInteger(book) || !bundledBible()[book]) fail(400, `Choose the ${name} book`);
  if (!Number.isInteger(value) || value < 1 || value > bundledBible()[book][1].length) fail(400, `Choose a valid ${name} chapter`);
}

export function startExplanationJob(body, userId, now = Date.now()) {
  const { start_book: startBook, start_chapter: startChapter, end_book: endBook, end_chapter: endChapter } = body || {};
  chapterNumber(startBook, startChapter, "first");
  chapterNumber(endBook, endChapter, "last");
  if (endBook < startBook || (endBook === startBook && endChapter < startChapter)) {
    fail(400, "The last chapter must come after the first chapter");
  }
  if (!providerConfig()) fail(503, "The AI provider is not configured");

  let total = 0;
  bundledBible().slice(startBook, endBook + 1).forEach(([, chapters], offset) => {
    const book = startBook + offset;
    chapters.forEach((verses, index) => {
      if (book === startBook && index + 1 < startChapter) return;
      if (book === endBook && index + 1 > endChapter) return;
      total += verses.length;
    });
  });
  withTransaction((db) => {
    if (activeJob()) fail(409, "A job is already open. Stop it before you start another.");
    db.prepare(
      `INSERT INTO explanation_jobs (status, start_book, start_chapter, end_book, end_chapter,
         next_book, next_chapter, next_verse, total, created_by, created_at, updated_at)
       VALUES ('running', ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`
    ).run(startBook, startChapter, endBook, endChapter, startBook, startChapter, total, userId, iso(now), iso(now));
  });
  wake();
  return jobStatus(now);
}

function changeStatus(from, to, now) {
  // A provider limit still applies after a pause and resume.
  const result = getDb().prepare(
    `UPDATE explanation_jobs SET status = ?, message = '',
       wait_until = CASE WHEN wait_reason = 'rate' THEN wait_until END,
       errors = CASE WHEN wait_reason = 'rate' THEN errors ELSE 0 END,
       wait_reason = CASE WHEN wait_reason = 'rate' THEN 'rate' ELSE '' END, updated_at = ?
     WHERE status IN (${from.map(() => "?").join(", ")})`
  ).run(to, iso(now), ...from);
  if (!result.changes) fail(409, "There is no job to change");
  return jobStatus(now);
}

export function pauseExplanationJob(now = Date.now()) {
  return changeStatus(["running"], "paused", now);
}

export function resumeExplanationJob(now = Date.now()) {
  if (!providerConfig()) fail(503, "The AI provider is not configured");
  const result = changeStatus(["paused"], "running", now);
  wake();
  return result;
}

export function stopExplanationJob(now = Date.now()) {
  return changeStatus(["running", "paused"], "stopped", now);
}

export function setBulkDailyCap(value, now = Date.now()) {
  if (!Number.isInteger(value) || value < 1 || value > 100000) fail(400, "Daily cap must be a whole number from 1 to 100000");
  const db = getDb();
  db.prepare("UPDATE verse_explanation_settings SET bulk_daily_cap = ? WHERE id = 1").run(value);
  // A job waiting for tomorrow checks the new cap straight away.
  db.prepare("UPDATE explanation_jobs SET wait_until = NULL, wait_reason = '', message = '' WHERE status = 'running' AND wait_reason = 'cap'").run();
  wake();
  return jobStatus(now);
}

function wait(job, delay, reason, message, now, extra = {}) {
  getDb().prepare(
    `UPDATE explanation_jobs SET wait_until = ?, wait_reason = ?, message = ?, errors = ?, tries = ?, updated_at = ?
     WHERE id = ? AND status = 'running'`
  ).run(iso(now + delay), reason, message, extra.errors ?? job.errors, extra.tries ?? job.tries, iso(now), job.id);
  return delay;
}

function pauseWith(job, message, now) {
  getDb().prepare(
    "UPDATE explanation_jobs SET status = 'paused', message = ?, wait_until = NULL, wait_reason = '', updated_at = ? WHERE id = ? AND status = 'running'"
  ).run(message, iso(now), job.id);
  return null;
}

function following(job, position) {
  const bible = bundledBible();
  let { book, chapter } = position;
  let verse = position.verse + 1;
  if (verse > bible[book][1][chapter - 1].length) {
    verse = 1;
    chapter += 1;
  }
  if (chapter > bible[book][1].length) {
    chapter = 1;
    book += 1;
  }
  const past = book > job.end_book || (book === job.end_book && chapter > job.end_chapter);
  return past ? null : { book, chapter, verse };
}

/** Moves past a verse. Counts are kept even if an administrator paused the job during the request. */
function passed(job, next, counts, now) {
  getDb().prepare(
    `UPDATE explanation_jobs SET next_book = ?, next_chapter = ?, next_verse = ?,
       created = created + ?, already_saved = already_saved + ?, failed = failed + ?,
       tries = 0, errors = 0, wait_until = NULL, wait_reason = '',
       message = CASE WHEN status = 'running' THEN '' ELSE message END,
       status = CASE WHEN ? AND status = 'running' THEN 'finished' ELSE status END, updated_at = ?
     WHERE id = ?`
  ).run(
    next ? next.book : job.end_book, next ? next.chapter : job.end_chapter,
    next ? next.verse : bundledBible()[job.end_book][1][job.end_chapter - 1].length + 1,
    counts.created || 0, counts.already_saved || 0, counts.failed || 0, next ? 0 : 1, iso(now), job.id
  );
}

/**
 * Does one unit of work, with at most one provider request.
 * Returns how long to wait before the next unit, or null when there is nothing to do.
 */
export async function runExplanationStep(now = Date.now()) {
  const job = activeJob();
  if (!job || job.status !== "running") return null;
  if (job.wait_until && Date.parse(job.wait_until) > now) return Date.parse(job.wait_until) - now;
  if (!providerConfig()) return pauseWith(job, NOT_CONFIGURED, now);

  const bible = bundledBible();
  let position = { book: job.next_book, chapter: job.next_chapter, verse: job.next_verse };
  if (position.verse > bible[position.book][1][position.chapter - 1].length) {
    position = following(job, position);
  }
  let saved = 0;
  let reference = "";
  while (position) {
    reference = referenceLabel({ book: bible[position.book][0], chapter: position.chapter, verse: position.verse });
    if (!savedExplanation(reference)) break;
    saved += 1;
    position = following(job, position);
    if (saved >= LOOKUPS_PER_STEP) break;
  }
  if (saved || !position) passed(job, position, { already_saved: saved }, now);
  if (!position) return null;
  if (saved >= LOOKUPS_PER_STEP) return 0;
  if (saved) job.tries = 0;

  const cap = dailyCap();
  const opens = capOpensAt(now);
  if (opens > now) {
    return wait(
      job,
      opens - now,
      "cap",
      `Generated today: ${usedToday(now)} / ${cap}. The daily limit was reached. Generation continues when the next window opens.`,
      now
    );
  }
  const last = Math.max(lastRequest, lastRequestAt());
  const sinceLast = now - last;
  if (last && sinceLast >= 0 && sinceLast < PACE_MS) return PACE_MS - sinceLast;
  lastRequest = now;
  recordRequest(now);

  try {
    // This never replaces an explanation that is already saved.
    const result = await explainReference(reference, { attempts: 1, stricter: job.tries > 0 });
    passed(job, following(job, position), result.cached ? { already_saved: 1 } : { created: 1 }, now);
    return PACE_MS;
  } catch (error) {
    const provider = error?.provider || {};
    if (provider.format) {
      if (job.tries + 1 >= MAX_FORMAT_TRIES) {
        passed(job, following(job, position), { failed: 1 }, now);
        return PACE_MS;
      }
      return wait(job, PACE_MS, "", "", now, { tries: job.tries + 1, errors: 0 });
    }
    if ([400, 401, 403, 404].includes(provider.http)) {
      return pauseWith(job, "The AI provider refused the request. Check the key and model on the server, then resume.", now);
    }
    const errors = job.errors + 1;
    const backoff = Math.min(MAX_BACKOFF_MS, FIRST_BACKOFF_MS * 2 ** Math.min(errors - 1, 10));
    if (provider.http === 429) {
      const delay = Math.max(backoff, provider.retry_after_ms || 0, provider.daily ? MAX_BACKOFF_MS : 0);
      return wait(job, delay, "rate", "The AI provider's limit was reached. The job continues automatically.", now, { errors });
    }
    if (errors >= MAX_SERVICE_ERRORS) {
      return pauseWith(job, "The AI provider is not responding. Try resuming later.", now);
    }
    return wait(job, backoff, "error", "The AI provider did not respond. The job tries again automatically.", now, { errors });
  }
}

let timer = null;
let started = false;
let stepping = false;
let again = false;

function schedule(delay) {
  if (!started) return;
  clearTimeout(timer);
  timer = setTimeout(tick, Math.min(delay, IDLE_MS));
  timer.unref?.();
}

async function tick() {
  if (stepping) {
    again = true;
    return;
  }
  stepping = true;
  let delay = IDLE_MS;
  try {
    delay = (await runExplanationStep()) ?? IDLE_MS;
  } catch (error) {
    console.error("Explanation job step failed", error.message);
  } finally {
    stepping = false;
  }
  if (again) {
    again = false;
    delay = 0;
  }
  schedule(delay);
}

function wake() {
  if (stepping) again = true;
  else schedule(0);
}

/** Continues a job that was running before the server restarted. */
export function startExplanationJobs() {
  if (started) return;
  started = true;
  schedule(5000);
}
