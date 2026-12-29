import { api } from "../apiClient";
import { listData, readData, removeData, updateData, writeData } from "./storage";
import { emit, isOffline } from "./state";
import { isInstalled } from "./installed";
import { savedLessons } from "./lessons";
import { CELESTIAL_ABOUT_LINKS } from "../../celestial-about.js";

export const FEED_LIMIT = 50;
export const READING_LIMIT_BYTES = 10 * 1024 * 1024;
export const TOTAL_LIMIT_BYTES = 30 * 1024 * 1024;

let generation = 0;
const prefix = (uid) => `reading:${uid}:`;

export function byteSize(value) {
  try {
    return new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value) || "").length;
  } catch {
    return 0;
  }
}

function pick(item, fields) {
  const out = {};
  for (const field of fields) {
    const value = item?.[field];
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") out[field] = value;
  }
  return out;
}

export function cleanItem(item) {
  if (!item || typeof item !== "object") return null;
  if (item.status && item.status !== "visible") return null;
  return pick(item, ["id", "kind", "author_name", "category", "title", "body", "excerpt", "hymn_number", "media_type", "created_at", "starts_at", "event_date"]);
}

function cleanItems(items) {
  return (Array.isArray(items) ? items : []).map(cleanItem).filter(Boolean);
}

function cleanDocument(doc) {
  if (!doc || doc.hidden) return null;
  return pick(doc, ["id", "title", "summary", "body_text", "kind", "source_credit", "source_url", "readable", "download_path"]);
}

function cleanPage(data) {
  return pick(data, ["title", "body", "body_text", "source_credit", "source_url", "courtesy"]);
}

function paused(uid) {
  try {
    return localStorage.getItem(`ccc-offline-cleared-${uid}`) === "1";
  } catch {
    return false;
  }
}

function setPaused(uid, value) {
  try {
    if (value) localStorage.setItem(`ccc-offline-cleared-${uid}`, "1");
    else localStorage.removeItem(`ccc-offline-cleared-${uid}`);
  } catch {
    // Storage may be unavailable.
  }
}

export async function enforceReadingLimit(uid = null) {
  const entries = await listData((key) =>
    key.startsWith("reading:") || key.startsWith("lessons:")
  );
  let total = entries.reduce((sum, entry) => sum + byteSize(entry.value), 0);
  if (total <= READING_LIMIT_BYTES) return;
  const candidates = entries
    .filter((entry) => !uid || entry.key.startsWith(prefix(uid)) || entry.key.startsWith(`lessons:${uid}:`))
    .sort((a, b) => {
      // Remove opened items first, then older pages and feeds.
      const priority = (entry) => entry.key.includes(":opened:") ? 0 : entry.key.includes(":feed:") ? 2 : 1;
      return priority(a) - priority(b) || String(a.value?.updated_at || "").localeCompare(String(b.value?.updated_at || ""));
    });
  const remove = new Set();
  for (const entry of candidates) {
    if (total <= READING_LIMIT_BYTES) break;
    remove.add(entry.key);
    total -= byteSize(entry.value);
  }
  if (remove.size) await removeData((key) => remove.has(key));
}

async function save(uid, name, value, token = generation) {
  if (!uid || token !== generation || paused(uid)) return;
  await writeData(prefix(uid) + name, { ...value, updated_at: new Date().toISOString() });
  if (token !== generation) await removeData((key) => key === prefix(uid) + name);
}

export function feedFor(category) {
  if (category === "hymn") return "hymns";
  if (category === "video") return "messages";
  return "community";
}

export async function captureReading(uid, path, method, data) {
  if (!uid || method !== "GET" || !data || typeof indexedDB === "undefined" || !isInstalled()) return;
  if (paused(uid)) return;
  const url = new URL(path, "http://localhost");
  const p = url.pathname;
  const token = generation;
  let match;
  if (p === "/api/posts") {
    if (url.searchParams.has("before") || url.searchParams.has("since")) return;
    const feed = feedFor(url.searchParams.get("category"));
    const items = cleanItems(data.posts);
    if (token !== generation) return;
    await updateData(prefix(uid) + `feed:${feed}`, null, (old) => {
      // A smaller page should not discard the rest of a previously downloaded feed.
      const merged = new Map();
      for (const item of items) merged.set(String(item.id), item);
      if (items.length < FEED_LIMIT) {
        for (const item of old?.items || []) {
          if (!merged.has(String(item.id))) merged.set(String(item.id), item);
        }
      }
      const list = [...merged.values()].sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || ""))).slice(0, FEED_LIMIT);
      return { items: list, updated_at: new Date().toISOString() };
    });
  } else if ((match = p.match(/^\/api\/(posts|announcements|events)\/([^/]+)$/))) {
    const type = { posts: "post", announcements: "announcement", events: "event" }[match[1]];
    const item = cleanItem(data[type]);
    if (item) await save(uid, `opened:${type}:${decodeURIComponent(match[2])}`, { item }, token);
  } else if (p === "/api/events" || p === "/api/announcements" || p === "/api/news") {
    if (url.searchParams.has("since")) return;
    const feed = p.slice(5);
    await save(uid, `feed:${feed}`, { items: cleanItems(data[feed] || data.items).slice(0, FEED_LIMIT) }, token);
  } else if (p === "/api/worldwide/documents") {
    await save(uid, "page:/worldwide/documents", { items: (data.documents || []).map(cleanDocument).filter(Boolean) }, token);
  } else if ((match = p.match(/^\/api\/worldwide\/documents\/([^/]+)$/))) {
    const doc = cleanDocument(data.document);
    if (doc) await save(uid, `opened:document:${decodeURIComponent(match[1])}`, { item: doc }, token);
  } else if (p === "/api/worldwide/about" || p === "/api/worldwide/facts") {
    await save(uid, `page:${p.replace("/api/worldwide", "/worldwide")}`, { item: cleanPage(data) }, token);
  } else if ((match = p.match(/^\/api\/worldwide\/about\/([^/]+)$/))) {
    await save(uid, `page:/worldwide/about/${decodeURIComponent(match[1])}`, { item: cleanPage(data) }, token);
  } else if (p === "/api/courses" || p === "/api/constitution" || /^\/api\/courses\/[a-z_]+$/.test(p)) {
    // The lesson list and streak only. Lesson text is saved when a lesson is opened.
    await save(uid, `page:${p}`, { item: data }, token);
  } else {
    return;
  }
  if (token !== generation) {
    await removeData((key) => key.startsWith(prefix(uid)));
    return;
  }
  await enforceReadingLimit(uid);
}

export async function readReading(uid, name) {
  if (!uid || !isInstalled()) return null;
  return readData(prefix(uid) + name, null);
}

const NEWS_TYPES = ["announcement", "event"];
const feedType = (feed, item) =>
  feed === "announcements" ? "announcement"
    : feed === "events" ? "event"
      : feed === "news" && NEWS_TYPES.includes(item.kind) ? item.kind : "post";

async function savedItem(uid, type, id) {
  const opened = await readReading(uid, `opened:${type}:${id}`);
  if (opened) return opened.item;
  for (const { key, value } of await listData((name) => name.startsWith(`${prefix(uid)}feed:`))) {
    const feed = key.slice(`${prefix(uid)}feed:`.length);
    const found = (value?.items || []).find((item) => String(item.id) === id && feedType(feed, item) === type);
    if (found) return found;
  }
  return null;
}

async function savedLessonResponse(uid, path) {
  const [, course = "constitution", day] = path.match(/^\/api\/(?:constitution|courses\/([a-z_]+))(?:\/(\d+))?$/) || [];
  const lessons = await savedLessons(uid, course);
  const overview = (await readReading(uid, `page:${path.replace(/\/\d+$/, "")}`))?.item;
  if (!lessons.length && !overview) return null;
  const listed = (lesson) => ({
    day: lesson.day, title: lesson.title, key_points: lesson.key_points, read: false, unlocked: true, quiz_count: 0, best_quiz_score: null,
    ...overview?.lessons?.find((item) => item.day === lesson.day),
  });
  if (day) {
    const lesson = lessons.find((item) => item.day === Number(day));
    return lesson ? { lesson: { ...listed(lesson), ...lesson } } : null;
  }
  if (overview) return overview;
  const latest = [...lessons].sort((a, b) => String(b.opened_at).localeCompare(String(a.opened_at)))[0];
  return { course, lessons: lessons.map(listed), open_day: latest.day, streak: 0, longest_streak: 0, last_day: 0, finished: false };
}

/** The saved copy of a page in the same form as the server's reply, so pages show it without changes. */
export async function savedResponse(uid, path) {
  if (!uid || !isInstalled()) return null;
  const url = new URL(path, "http://localhost");
  const p = url.pathname;
  if (url.searchParams.has("before") || url.searchParams.has("since")) return null;
  let match;
  if (p === "/api/posts") {
    const saved = await readReading(uid, `feed:${feedFor(url.searchParams.get("category"))}`);
    return saved && { posts: saved.items, next_before: null, server_now: saved.updated_at };
  }
  if ((match = p.match(/^\/api\/(posts|announcements|events)\/([^/]+)$/))) {
    const type = { posts: "post", announcements: "announcement", events: "event" }[match[1]];
    const item = await savedItem(uid, type, decodeURIComponent(match[2]));
    return item && { [type]: item, ...(type === "post" ? { replies: [] } : {}) };
  }
  if (p === "/api/events" || p === "/api/announcements" || p === "/api/news") {
    const feed = p.slice(5);
    const saved = await readReading(uid, `feed:${feed}`);
    const limit = Number(url.searchParams.get("limit")) || FEED_LIMIT;
    return saved && { [feed === "news" ? "items" : feed]: saved.items.slice(0, limit), total: saved.items.length, server_now: saved.updated_at };
  }
  if (p === "/api/worldwide/documents") {
    const saved = await readReading(uid, "page:/worldwide/documents");
    return saved && { documents: saved.items };
  }
  if ((match = p.match(/^\/api\/worldwide\/documents\/([^/]+)$/))) {
    const id = decodeURIComponent(match[1]);
    const saved = await readReading(uid, `opened:document:${id}`);
    const item = saved?.item || (await readReading(uid, "page:/worldwide/documents"))?.items?.find((doc) => String(doc.id) === id);
    return item ? { document: item } : null;
  }
  if (p.startsWith("/api/worldwide/")) return (await readReading(uid, `page:${p.slice(4)}`))?.item || null;
  if (p === "/api/courses") return (await readReading(uid, `page:${p}`))?.item || null;
  return savedLessonResponse(uid, p);
}

async function downloadFeed(uid, feed, category, token) {
  const items = [];
  let before = null;
  do {
    const query = new URLSearchParams({ limit: "20" });
    if (category) query.set("category", category);
    if (before) query.set("before", before);
    const data = await api(`/api/posts?${query}`, { retry: false });
    for (const item of cleanItems(data.posts)) {
      if (!items.some((existing) => String(existing.id) === String(item.id))) items.push(item);
    }
    if (!data.next_before || data.next_before === before) break;
    before = data.next_before;
  } while (items.length < FEED_LIMIT);
  return { feed, items: items.slice(0, FEED_LIMIT), token };
}

export async function requestPersistence() {
  try {
    if (typeof navigator !== "undefined" && navigator.storage?.persist) {
      if (navigator.storage.persisted && await navigator.storage.persisted()) return true;
      return await navigator.storage.persist();
    }
  } catch {
    // The browser may decline persistent storage.
  }
  return false;
}

const refreshing = new Map();

export function refreshReading(uid, { manual = false } = {}) {
  if (!uid || isOffline() || !isInstalled()) return Promise.resolve({ failed: 0 });
  if (refreshing.has(uid)) return refreshing.get(uid);
  if (manual) setPaused(uid, false);
  if (paused(uid)) return Promise.resolve({ failed: 0 });
  const task = (async () => {
    const token = generation;
    let failed = 0;
    await requestPersistence();

    const run = async (fn) => {
      try {
        await fn();
      } catch {
        failed += 1;
      }
    };

    await Promise.all([
      ["community", ""],
      ["hymns", "hymn"],
      ["messages", "video"],
    ].map(([feed, category]) => run(async () => {
      const result = await downloadFeed(uid, feed, category, token);
      await save(uid, `feed:${feed}`, { items: result.items }, token);
    })));

    // The individual requests below save their own responses through api().
    await Promise.all([
      "/api/events",
      "/api/announcements",
      "/api/news?limit=50",
      "/api/worldwide/about",
      "/api/worldwide/facts",
      ...CELESTIAL_ABOUT_LINKS.map((item) => `/api/worldwide/about/${encodeURIComponent(item.slug)}`),
    ].map((path) => run(() => api(path, { retry: false }))));

    await run(async () => {
      const data = await api("/api/worldwide/documents", { retry: false });
      const docs = data.documents || [];
      const ids = new Set(docs.map((doc) => String(doc.id)));
      if (token === generation) {
        await removeData((key) => key.startsWith(prefix(uid) + "opened:document:") && !ids.has(key.slice((prefix(uid) + "opened:document:").length)));
      }
      for (const doc of docs) {
        if (token !== generation || isOffline()) break;
        if (doc.kind !== "pdf" && doc.readable) {
          await run(() => api(`/api/worldwide/documents/${encodeURIComponent(doc.id)}`, { retry: false }));
        }
      }
    });

    // Refresh opened posts and remove those that are no longer available.
    const opened = await listData((key) => key.startsWith(prefix(uid) + "opened:"));
    const feeds = await listData((key) => key.startsWith(prefix(uid) + "feed:"));
    const current = new Set();
    for (const entry of feeds) {
      const feed = entry.key.slice((prefix(uid) + "feed:").length);
      for (const item of entry.value?.items || []) {
        const type = feed === "announcements" ? "announcement" : feed === "events" ? "event" : feed === "news" ? item.kind : "post";
        current.add(`${type}:${item.id}`);
      }
    }
    for (const entry of opened) {
      if (token !== generation || isOffline()) break;
      const rest = entry.key.slice((prefix(uid) + "opened:").length);
      const split = rest.indexOf(":");
      const type = rest.slice(0, split);
      const id = rest.slice(split + 1);
      const route = { post: "posts", announcement: "announcements", event: "events" }[type];
      if (!route || current.has(rest)) continue;
      try {
        await api(`/api/${route}/${encodeURIComponent(id)}`, { retry: false });
      } catch (error) {
        if (error.status === 403 || error.status === 404) await removeData((key) => key === entry.key);
        else failed += 1;
      }
    }

    await enforceReadingLimit(uid);
    await enforceTotalLimit();
    emit("ccc-offline-content");
    return { failed };
  })().finally(() => refreshing.delete(uid));
  refreshing.set(uid, task);
  return task;
}

export async function clearReading(uid) {
  generation += 1;
  if (!uid) return;
  await removeData((key) => key.startsWith(prefix(uid)));
}

export async function clearOfflineContent(uid) {
  generation += 1;
  if (uid) setPaused(uid, true);
  await removeData((key) =>
    key.startsWith("reading:") ||
    key.startsWith("lessons:") ||
    key.startsWith("game-pack:") ||
    key.startsWith("devotion:") ||
    key.startsWith("explanations:") ||
    key === "daily-content"
  );
  if (typeof caches !== "undefined") {
    for (const name of await caches.keys()) {
      if (name.startsWith("ccc-shell-")) {
        const cache = await caches.open(name);
        for (const request of await cache.keys()) {
          const path = new URL(request.url).pathname;
          // Keep the app shell so the installed app can still open offline.
          if (path === "/index.html" || path.startsWith("/assets/")) continue;
          await cache.delete(request);
        }
      } else if (name === "ccc-bible" || name === "ccc-kjv-v1") {
        await caches.delete(name);
      }
    }
  }
  emit("ccc-offline-content");
}

export function offlineContentPaused(uid) {
  return Boolean(uid && paused(uid));
}

export function enableOfflineContent(uid) {
  if (uid) setPaused(uid, false);
}

export async function storageUsage() {
  let bytes = 0;
  try {
    const entries = await listData();
    for (const entry of entries) {
      if (entry.value instanceof Uint8Array || entry.value instanceof ArrayBuffer) bytes += entry.value.byteLength;
      else if (entry.value?.compressed instanceof Uint8Array) bytes += entry.value.compressed.byteLength + 100;
      else if (typeof Blob !== "undefined" && entry.value instanceof Blob) bytes += entry.value.size;
      else bytes += byteSize(entry.value);
    }
  } catch {
    // IndexedDB may be unavailable.
  }
  try {
    if (typeof caches !== "undefined") {
      for (const name of await caches.keys()) {
        const cache = await caches.open(name);
        for (const request of await cache.keys()) {
          const response = await cache.match(request);
          if (response) bytes += (await response.arrayBuffer()).byteLength;
        }
      }
    }
  } catch {
    // Cache storage may be unavailable.
  }
  return bytes;
}

export async function enforceTotalLimit() {
  if (typeof caches === "undefined") return;
  let total = await storageUsage();
  if (total <= TOTAL_LIMIT_BYTES) return;
  const entries = await listData((key) => key.startsWith("reading:"));
  entries.sort((a, b) => String(a.value?.updated_at || "").localeCompare(String(b.value?.updated_at || "")));
  const remove = new Set();
  for (const entry of entries) {
    if (total <= TOTAL_LIMIT_BYTES) break;
    remove.add(entry.key);
    total -= byteSize(entry.value);
  }
  if (remove.size) await removeData((key) => remove.has(key));
}

function excerpt(text, query) {
  const value = String(text || "").replace(/\s+/g, " ").trim();
  const index = value.toLowerCase().indexOf(query.toLowerCase());
  const start = Math.max(0, index - 50);
  return (start ? "…" : "") + value.slice(start, start + 160) + (value.length > start + 160 ? "…" : "");
}

export async function searchSavedContent(uid, raw) {
  const groups = { posts: [], hymns: [], messages: [], lessons: [], people: [] };
  const query = String(raw || "").trim();
  if (!uid || !query || !isInstalled()) return groups;
  const q = query.toLowerCase();
  const seen = new Set();
  const add = (group, id, title, body, link) => {
    if (seen.has(link)) return;
    const text = `${title || ""} ${body || ""}`;
    if (!text.toLowerCase().includes(q)) return;
    seen.add(link);
    groups[group].push({ id: `${group}-${id}`, title: title || excerpt(body, query), excerpt: excerpt(body, query), link, offline: true });
  };
  const entries = await listData((key) => key.startsWith(prefix(uid)));
  const addItem = (type, item) => {
    if (!item) return;
    if (type === "document") {
      add("posts", item.id, item.title, `${item.summary || ""} ${item.body_text || ""}`, `/worldwide/documents/${encodeURIComponent(item.id)}`);
      return;
    }
    const group = type !== "post" ? "posts" : item.category === "hymn" ? "hymns" : item.category === "video" ? "messages" : "posts";
    const route = type === "announcement" || type === "event" ? type : "post";
    add(group, item.id, item.title, item.body, `/${route}/${encodeURIComponent(item.id)}`);
  };
  for (const { key, value } of entries) {
    const name = key.slice(prefix(uid).length);
    if (name.startsWith("feed:")) {
      const feed = name.slice(5);
      for (const item of value?.items || []) {
        const type = feed === "announcements" ? "announcement" : feed === "events" ? "event"
          : feed === "news" ? (["announcement", "event"].includes(item.kind) ? item.kind : "post") : "post";
        addItem(type, item);
      }
    } else if (name.startsWith("opened:")) {
      addItem(name.split(":")[1], value?.item);
    } else if (name === "page:/worldwide/documents") {
      for (const doc of value?.items || []) addItem("document", doc);
    } else if (name.startsWith("page:/worldwide/")) {
      const link = name.slice(5);
      const section = CELESTIAL_ABOUT_LINKS.find((item) => item.path === link);
      const title = value?.item?.title || section?.title || (link === "/worldwide/facts" ? "Facts You Should Know" : "About Us");
      add("posts", link, title, value?.item?.body, link);
    }
  }
  for (const course of ["constitution", "order_of_service"]) {
    for (const lesson of await savedLessons(uid, course)) {
      const route = course === "constitution" ? "/worldwide/constitution" : "/worldwide/order-of-service";
      add("lessons", `${course}-${lesson.day}`, `Day ${lesson.day}: ${lesson.title}`, `${lesson.body || ""} ${lesson.key_points || ""}`, `${route}?day=${lesson.day}`);
    }
  }
  for (const key of Object.keys(groups)) groups[key] = groups[key].slice(0, 20);
  return groups;
}
