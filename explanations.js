import { getDb, withTransaction } from "./db.js";
import { bundledBible, resolveBibleReference } from "./bible-reference.js";
import { parseBibleReference, referenceLabel } from "./src/bible.js";
import { isPremium } from "./part2.js";
import { stripPastorNote } from "./explanation-text.js";

export const FREE_GENERATE_LIMIT = 3;
export const PREMIUM_GENERATE_LIMIT = 10;
export const FREE_VIEW_LIMIT = 50;

export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
export const DEFAULT_CLOUDFLARE_MODEL = "@cf/google/gemma-4-26b-a4b-it";
export { stripPastorNote };

const SYSTEM_PROMPT = [
  "Explain the supplied Bible passage in plain, accurate English, based only on the supplied King James Version text.",
  "Write one paragraph of 100 to 130 words, and always between 80 and 150 words.",
  "Do not make claims about the specific doctrine of any church or denomination.",
  "Do not add a closing instruction about asking a religious leader.",
  "Do not use Markdown, headings, or labels.",
].join(" ");

export function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

const env = (name) => String(process.env[name] || "").trim();

export function providerConfig() {
  const provider = env("AI_PROVIDER").toLowerCase();
  if (provider === "gemini") {
    const key = env("GEMINI_API_KEY");
    const model = (env("GEMINI_MODEL") || DEFAULT_GEMINI_MODEL).replace(/^models\//, "");
    if (key && /^[a-zA-Z0-9._-]+$/.test(model)) return { provider, key, model };
  }
  if (provider === "cloudflare") {
    const key = env("CLOUDFLARE_AI_TOKEN");
    const account = env("CLOUDFLARE_ACCOUNT_ID");
    const model = env("CLOUDFLARE_AI_MODEL") || DEFAULT_CLOUDFLARE_MODEL;
    if (key && /^[a-zA-Z0-9_-]+$/.test(account) && /^@?[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)*$/.test(model) && !model.split("/").includes("..")) {
      return { provider, key, account, model };
    }
  }
  return null;
}

export function explanationLabel(source) {
  if (source === "ai") return "Verse Reflection";
  if (source === "admin") return "admin-written";
  return "";
}

export function serializeExplanation(row) {
  if (!row) return null;
  return {
    reference: row.reference,
    explanation: stripPastorNote(row.explanation) || row.explanation,
    source: row.source,
    label: explanationLabel(row.source),
    updated_at: row.updated_at,
  };
}

export function passagePlace(reference) {
  const passage = resolveBibleReference(reference);
  const parsed = parseBibleReference(passage.reference)[0];
  if (!parsed?.verse) fail(400, "Enter a valid Bible reference, such as John 3:16");
  return {
    book: parsed.index,
    chapter: parsed.chapter,
    verse: parsed.verse,
    verse_end: parsed.end || parsed.verse,
    reference: passage.reference,
    key: passage.key,
  };
}

export function savedExplanation(reference) {
  const key = String(reference || "").toLowerCase();
  const byKey = getDb().prepare("SELECT * FROM verse_explanations WHERE reference_key = ?").get(key);
  if (byKey) return byKey;
  try {
    const place = passagePlace(reference);
    return getDb().prepare(
      "SELECT * FROM verse_explanations WHERE book = ? AND chapter = ? AND verse = ? AND verse_end = ?"
    ).get(place.book, place.chapter, place.verse, place.verse_end) || null;
  } catch {
    return null;
  }
}

export function dailyLimit() {
  return getDb().prepare("SELECT daily_limit FROM verse_explanation_settings WHERE id = 1").get()?.daily_limit ?? 15;
}

function wordCount(text) {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

export function normalizeGenerated(raw, config = null) {
  if (typeof raw !== "string") return null;
  let text = stripPastorNote(raw.replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/\*\*/g, ""));
  if (!text) return null;
  if (config?.key && text.includes(config.key)) return null;
  if (!/[.!?]$/.test(text)) text += ".";
  const count = wordCount(text);
  return count >= 80 && count <= 150 ? text : null;
}

/** Details for background work. They are never sent to members. */
function providerError(details, status = 503) {
  return Object.assign(new Error("Try again later"), { status, provider: details });
}

function retryAfterMs(response, body) {
  const header = String(response.headers.get("retry-after") || "").trim();
  let wait = 0;
  if (/^\d+(\.\d+)?$/.test(header)) wait = Number(header) * 1000;
  else if (header) wait = Math.max(0, Date.parse(header) - Date.now()) || 0;
  for (const item of Array.isArray(body?.error?.details) ? body.error.details : []) {
    const delay = String(item?.retryDelay || "").match(/^(\d+(?:\.\d+)?)s$/);
    if (delay) wait = Math.max(wait, Number(delay[1]) * 1000);
  }
  return Math.ceil(wait);
}

function dailyQuotaReached(body) {
  return (Array.isArray(body?.error?.details) ? body.error.details : [])
    .some((item) => (Array.isArray(item?.violations) ? item.violations : []).some((v) => /PerDay/i.test(String(v?.quotaId || ""))));
}

async function callProvider(config, passage, retry = false) {
  const input = `Bible reference: ${passage.reference}\nKJV text: ${passage.text}`;
  const system = retry
    ? `${SYSTEM_PROMPT} The previous response did not meet the length or format requirements. Write approximately 110 words.`
    : SYSTEM_PROMPT;
  let url;
  let headers;
  let body;
  if (config.provider === "gemini") {
    url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.model)}:generateContent`;
    headers = { "content-type": "application/json", "x-goog-api-key": config.key };
    body = {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: input }] }],
      generationConfig: { maxOutputTokens: 2048 },
    };
  } else {
    url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(config.account)}/ai/run/${config.model}`;
    headers = { "content-type": "application/json", authorization: `Bearer ${config.key}` };
    body = {
      messages: [
        { role: "system", content: system },
        { role: "user", content: input },
      ],
      ...(config.model === DEFAULT_CLOUDFLARE_MODEL ? { max_completion_tokens: 1024 } : { max_tokens: 1024 }),
    };
  }

  let response;
  let data;
  try {
    response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) {
      let details = null;
      if (response.status === 429) details = await response.json().catch(() => null);
      else await response.body?.cancel().catch(() => {});
      throw providerError({
        http: response.status,
        retry_after_ms: retryAfterMs(response, details),
        daily: dailyQuotaReached(details),
      }, response.status === 429 ? 429 : 503);
    }
    data = await response.json();
  } catch (error) {
    if (error?.provider) throw error;
    throw providerError({ http: 0 });
  }

  if (config.provider === "gemini") {
    const parts = data?.candidates?.[0]?.content?.parts;
    return Array.isArray(parts)
      ? parts.filter((part) => !part?.thought && typeof part?.text === "string").map((part) => part.text).join("")
      : "";
  }
  if (data?.success === false) throw providerError({ http: 0 });
  const result = data?.result ?? data;
  if (typeof result?.response === "string") return result.response;
  const content = result?.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((part) => typeof part?.text === "string" ? part.text : "").join("");
  return "";
}

async function generate(config, passage, attempts, stricter) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const raw = await callProvider(config, passage, stricter || attempt > 0);
    const text = normalizeGenerated(raw, config);
    if (text) return text;
  }
  throw providerError({ format: true });
}

const inflight = new Map();
const revisions = new Map();

export function markExplanationChanged(key) {
  revisions.set(key, (revisions.get(key) || 0) + 1);
}

function dayIn(now, timeZone) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now));
}

function dayStart(now, timeZone) {
  const today = dayIn(now, timeZone);
  let low = now - 26 * 60 * 60_000;
  let high = now;
  while (high - low > 1000) {
    const middle = Math.floor((low + high) / 2);
    if (dayIn(middle, timeZone) === today) high = middle;
    else low = middle;
  }
  return high;
}

export function bibleVerseCount() {
  return bundledBible().reduce((sum, [, chapters]) => sum + chapters.reduce((count, verses) => count + verses.length, 0), 0);
}

export function explanationsComplete() {
  const saved = getDb().prepare(
    "SELECT COUNT(*) AS n FROM verse_explanations WHERE verse IS NOT NULL AND verse_end = verse"
  ).get().n;
  return saved >= bibleVerseCount();
}

function memberPremium(userId) {
  return isPremium(getDb().prepare("SELECT premium_until FROM users WHERE id = ?").get(userId) || {});
}

function clicksSince(userId, kind, since) {
  return getDb().prepare(
    "SELECT COUNT(*) AS n FROM verse_explanation_clicks WHERE user_id = ? AND kind = ? AND created_at >= ?"
  ).get(userId, kind, new Date(since).toISOString()).n;
}

/** A click stays open while either the UTC day or the Pacific day still has room. */
function allowanceOpen(userId, kind, limit, now) {
  const utc = clicksSince(userId, kind, dayStart(now, "UTC"));
  const pacific = clicksSince(userId, kind, dayStart(now, "America/Los_Angeles"));
  return utc < limit || pacific < limit;
}

function recordClick(userId, kind, now) {
  const db = getDb();
  db.prepare("INSERT INTO verse_explanation_clicks (user_id, kind, created_at) VALUES (?, ?, ?)").run(userId, kind, new Date(now).toISOString());
  db.prepare("DELETE FROM verse_explanation_clicks WHERE created_at < ?").run(new Date(now - 3 * 24 * 60 * 60_000).toISOString());
}

function reserveGeneration(userId, now = Date.now()) {
  return withTransaction(() => {
    const limit = memberPremium(userId) ? PREMIUM_GENERATE_LIMIT : FREE_GENERATE_LIMIT;
    if (!allowanceOpen(userId, "generate", limit, now)) {
      fail(429, "You have reached your daily limit for new explanations. Try again later");
    }
    recordClick(userId, "generate", now);
    return getDb().prepare("SELECT last_insert_rowid() AS id").get().id;
  });
}

function refundClick(id) {
  if (id) getDb().prepare("DELETE FROM verse_explanation_clicks WHERE id = ?").run(id);
}

function reserveView(userId, now = Date.now()) {
  if (!explanationsComplete() || memberPremium(userId)) return;
  if (!allowanceOpen(userId, "view", FREE_VIEW_LIMIT, now)) {
    fail(429, "You have reached your daily limit for reading explanations. Try again later");
  }
  recordClick(userId, "view", now);
}

export function explanationDownload(user, { admin = false } = {}) {
  if (!explanationsComplete()) fail(409, "The full Bible explanation set is not finished yet");
  if (!admin && !isPremium(user)) fail(403, "Premium members can download the completed explanations");
  const rows = getDb().prepare(
    "SELECT reference, explanation, book, chapter, verse FROM verse_explanations WHERE verse_end = verse ORDER BY book, chapter, verse"
  ).all();
  return {
    filename: "verse-reflections.json",
    complete: true,
    count: rows.length,
    explanations: rows.map((row) => ({
      book: bundledBible()[row.book]?.[0] || "",
      chapter: row.chapter,
      verse: row.verse,
      reference: row.reference || referenceLabel({ book: bundledBible()[row.book][0], chapter: row.chapter, verse: row.verse }),
      explanation: stripPastorNote(row.explanation) || row.explanation,
    })),
  };
}

export async function explainReference(reference, { userId = null, regenerate = false, attempts = 2, stricter = false } = {}) {
  const passage = resolveBibleReference(reference);
  const existing = savedExplanation(passage.reference);
  if (existing && !regenerate) {
    if (userId) reserveView(userId);
    return { ...serializeExplanation(existing), cached: true };
  }

  const pending = inflight.get(passage.key);
  if (pending) {
    const result = await pending;
    if (userId) reserveView(userId);
    return { ...result, cached: true };
  }

  const config = providerConfig();
  if (!config) fail(503, "Explanations are not configured. Try again later");
  const clickId = userId ? reserveGeneration(userId) : null;

  const revision = revisions.get(passage.key) || 0;
  const task = (async () => {
    try {
      const text = await generate(config, passage, attempts, stricter);
      const db = getDb();
      if ((revisions.get(passage.key) || 0) !== revision) {
        const current = savedExplanation(passage.reference);
        if (current) return serializeExplanation(current);
        fail(503, "Try again later");
      }
      const now = new Date().toISOString();
      const place = passagePlace(passage.reference);
      const clean = stripPastorNote(text);
      if (regenerate) {
        db.prepare(
          `INSERT INTO verse_explanations (reference_key, reference, explanation, source, provider, model, book, chapter, verse, verse_end, created_at, updated_at)
           VALUES (?, ?, ?, 'ai', ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(reference_key) DO UPDATE SET explanation = excluded.explanation, source = 'ai',
             provider = excluded.provider, model = excluded.model, book = excluded.book, chapter = excluded.chapter,
             verse = excluded.verse, verse_end = excluded.verse_end, updated_at = excluded.updated_at`
        ).run(passage.key, passage.reference, clean, config.provider, config.model, place.book, place.chapter, place.verse, place.verse_end, now, now);
      } else {
        db.prepare(
          `INSERT OR IGNORE INTO verse_explanations (reference_key, reference, explanation, source, provider, model, book, chapter, verse, verse_end, created_at, updated_at)
           VALUES (?, ?, ?, 'ai', ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(passage.key, passage.reference, clean, config.provider, config.model, place.book, place.chapter, place.verse, place.verse_end, now, now);
      }
      return serializeExplanation(savedExplanation(passage.reference));
    } catch (error) {
      if (error?.provider) throw error;
      fail(503, "Try again later");
    }
  })();
  inflight.set(passage.key, task);
  try {
    return { ...(await task), cached: false };
  } catch (error) {
    refundClick(clickId);
    throw error;
  } finally {
    if (inflight.get(passage.key) === task) inflight.delete(passage.key);
  }
}
