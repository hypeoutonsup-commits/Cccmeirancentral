import { api } from "../apiClient";
import { readData, removeData, updateData, writeData } from "./storage";
import { isInstalled, requireInstalled } from "./installed";
import { offlineRequest } from "./request";
import { dayInZone, emit, estimatedTime, getAnchor, isOffline, observeClock, uniqueId } from "./state";
import { journalProblem, journeyStatus, matchesWords, newestFirst } from "../devotion";

const API = "/api/devotion";
const cacheKey = (uid, name) => `devotion:${uid}:${name}`;
const queueKey = (uid) => `devotion-queue:${uid}`;
const noticeKey = (uid) => `devotion-notice:${uid}`;
const unfinished = () => Object.assign(new Error("This did not go through. Please try again."), { connection: true });
const keeps = (uid) => Boolean(uid) && isInstalled();

export const getQueue = async (uid) => (uid ? readData(queueKey(uid), []).catch(() => []) : []);
const cached = (uid, name) => (keeps(uid) ? readData(cacheKey(uid, name)).catch(() => null) : Promise.resolve(null));
const keep = (uid, name, value) => (keeps(uid) ? writeData(cacheKey(uid, name), value).catch(() => {}) : null);
export const devotionToday = (uid, timezone) => dayInZone(estimatedTime(uid), timezone || "Africa/Lagos");

// A reply is dropped if another member signed in while it was under way.
let owner;
export function setDevotionOwner(uid) { owner = uid || null; }
const mine = (uid) => owner === undefined || owner === uid;

async function save(uid, name, value) {
  if (mine(uid)) await keep(uid, name, value);
  return value;
}

async function load(uid, name, path) {
  if (!keeps(uid)) return api(path);
  const fallback = async () => (await cached(uid, name)) || Promise.reject(unfinished());
  if (isOffline()) return fallback();
  try {
    await syncDevotion(uid);
    if ((await getQueue(uid)).length) return fallback();
    return await save(uid, name, await api(path, { retry: false, timeout: 15_000 }));
  } catch (error) {
    if (error.status >= 400 && error.status < 500) {
      if (error.status === 404) await removeData((key) => key === cacheKey(uid, name)).catch(() => {});
      throw error;
    }
    return fallback();
  }
}

function withSaved(uid, journey, timezone, queue) {
  if (!journey.completed || journey.status.state === "completed") return journey;
  const saved = queue.filter((op) => op.type === "complete" && op.key === journey.key).map((op) => ({ day: op.day, date: op.date }));
  if (!saved.length) return journey;
  const completed = [...journey.completed, ...saved.filter((item) => !journey.completed.some((done) => done.day === item.day))];
  const today = devotionToday(uid, timezone);
  return { ...journey, completed, status: journeyStatus({ total: journey.total_days, completed, startedOn: journey.started_on }, today) };
}

async function view(uid, data, name) {
  if (!keeps(uid)) return data;
  const queue = await getQueue(uid);
  // Saved copies from an earlier day are brought up to date here. The server still decides later.
  const stale = (journey) => (journey.completed && journey.active && data.today < devotionToday(uid, data.timezone)
    ? { ...journey, status: journeyStatus({ total: journey.total_days, completed: journey.completed, startedOn: journey.started_on }, devotionToday(uid, data.timezone)) }
    : journey);
  const next = (journey) => withSaved(uid, stale(journey), data.timezone, queue);
  return name === "list" ? { ...data, journeys: data.journeys.map(next) } : next(data);
}

export const loadJourneys = async (uid) => view(uid, await load(uid, "list", `${API}/journeys`), "list");
export const loadJourney = async (uid, key) => view(uid, await load(uid, `journey-${key}`, `${API}/journeys/${key}`));

export async function startJourney(uid, key) {
  if (keeps(uid)) await syncDevotion(uid);
  return save(uid, `journey-${key}`, await api(`${API}/start`, { method: "POST", body: { key } }));
}

function stamp(uid) {
  const now = Date.now();
  const anchor = getAnchor(uid);
  const clock = observeClock(now);
  return {
    id: uniqueId(), device_time: new Date(now).toISOString(), anchor,
    highest_device_time: new Date(clock.highest).toISOString(), tampered: clock.tampered,
    at: new Date(estimatedTime(uid, now)).toISOString(),
  };
}

async function sendOrQueue(uid, path, body, enqueue) {
  if (!keeps(uid)) return api(path, { method: "POST", body });
  if (!isOffline()) {
    try {
      await syncDevotion(uid);
      if (!(await getQueue(uid)).length) return await api(path, { method: "POST", body, retry: false, timeout: 15_000 });
    } catch (error) {
      if (!error.connection && !(error.status >= 500)) throw error;
    }
  }
  requireInstalled();
  try {
    return await enqueue();
  } catch (error) {
    throw error.shown ? error : unfinished();
  }
}
const problem = (message) => Object.assign(new Error(message), { shown: true });

export async function completeDay(uid, journey) {
  const name = `journey-${journey.key}`;
  const { key } = journey;
  const { day } = journey.status;
  const result = await sendOrQueue(uid, `${API}/complete`, { key, day }, async () => {
    requireInstalled();
    const base = await cached(uid, name);
    const op = stamp(uid);
    if (!base || !op.anchor) throw unfinished();
    const date = dayInZone(op.at, base.timezone);
    let after = null;
    await updateData(queueKey(uid), [], (queue) => {
      const current = withSaved(uid, { ...base, status: journeyStatus({ total: base.total_days, completed: base.completed, startedOn: base.started_on }, date) }, base.timezone, queue);
      if (current.status.state !== "open" || current.status.day !== day || !base.days.some((item) => item.day === day)) throw problem("This day is not open right now.");
      const next = [...queue, { ...op, type: "complete", key, day, date }];
      after = withSaved(uid, base, base.timezone, next);
      return next;
    });
    emit("ccc-devotion-changed");
    return { queued: after };
  });
  return result.queued || save(uid, name, result);
}

function savedEntries(data, queue) {
  let entries = [...data.entries];
  for (const { type, entry, at } of queue) {
    if (type === "delete") entries = entries.filter((item) => item.id !== entry.id);
    if (type !== "create" && type !== "edit") continue;
    const before = entries.find((item) => item.id === entry.id);
    if (type === "edit" && !before) continue;
    if (type === "create" && before) continue;
    const link = data.links.find((item) => item.key === entry.journey_key);
    const next = { ...before, ...entry, journey_name: link?.name || before?.journey_name || "", created_at: before?.created_at || at, updated_at: at };
    entries = [next, ...entries.filter((item) => item.id !== entry.id)];
  }
  return entries.sort(newestFirst);
}

export async function loadJournal(uid) {
  const data = await load(uid, "journal", `${API}/journal`);
  if (!keeps(uid)) return data;
  return { ...data, today: devotionToday(uid, data.timezone), entries: savedEntries(data, await getQueue(uid)) };
}

export async function searchJournal(uid, q, journal) {
  const local = { entries: journal.entries.filter((entry) => matchesWords(entry, q)) };
  if (!keeps(uid)) return api(`${API}/journal/search`, { method: "POST", body: { q } });
  if (isOffline() || (await getQueue(uid)).length) return local;
  return api(`${API}/journal/search`, { method: "POST", body: { q }, retry: false, timeout: 10_000 }).catch((error) => (error.status ? Promise.reject(error) : local));
}

/** type: create, edit or delete. */
export async function changeJournal(uid, type, fields, { today, links = [] } = {}) {
  const entry = type === "create" ? { ...fields, id: fields.id || uniqueId() } : fields;
  const result = await sendOrQueue(uid, `${API}/journal/${type}`, entry, async () => {
    requireInstalled();
    const wrong = type === "delete" ? "" : journalProblem(entry, today || devotionToday(uid));
    if (wrong) throw problem(wrong);
    const op = { ...stamp(uid), type, entry: type === "create" && !entry.date ? { ...entry, date: devotionToday(uid) } : entry };
    const base = (await cached(uid, "journal")) || await keepJournal({ entries: [], links, timezone: "Africa/Lagos" }, uid);
    const queue = await updateData(queueKey(uid), [], (current) => [...current, op]);
    emit("ccc-devotion-changed");
    return { queued: true, entry: savedEntries(base, queue).find((item) => item.id === entry.id) };
  });
  if (!result.queued && keeps(uid) && mine(uid)) {
    const base = await cached(uid, "journal");
    if (base) {
      const entries = base.entries.filter((item) => item.id !== entry.id);
      await keep(uid, "journal", { ...base, entries: result.entry ? [result.entry, ...entries].sort(newestFirst) : entries });
    }
  }
  return result.entry;
}
const keepJournal = (data, uid) => save(uid, "journal", data);

/** Called when a journey day is read, so notes written later on that day can link to it. */
export async function rememberJourney(uid, journey) {
  if (!keeps(uid) || isOffline()) return;
  if (!(await cached(uid, "list"))) await loadJourneys(uid).catch(() => {});
  const base = await cached(uid, "journal");
  const upTo = Math.max(0, ...journey.days.map((item) => item.day));
  const link = base?.links.find((item) => item.key === journey.key);
  if ((!base || (link?.up_to || 0) < upTo) && !(await getQueue(uid)).length) await load(uid, "journal", `${API}/journal`).catch(() => {});
}

const running = new Map();

async function runSync(uid) {
  let queue = await getQueue(uid);
  let changed = false;
  while (queue.length && !isOffline()) {
    const response = await offlineRequest(`${API}/sync`, uid, { method: "POST", body: { ops: queue.slice(0, 40), device_time: new Date().toISOString() } });
    const { results = [] } = await response.json();
    const done = new Set(results.map((item) => item.id));
    if (!done.size) break;
    changed = true;
    for (const { id, status, reason } of results) {
      const op = queue.find((item) => item.id === id);
      if (!op || status !== "rejected" || /already done/.test(reason)) continue;
      if (op.type === "delete" && /not found/.test(reason)) continue;
      await updateData(noticeKey(uid), [], (list) => [...list, op.type === "complete"
        ? { id, message: `Day ${op.day} of your journey could not be recorded: ${reason}` }
        : { id, message: `One journal change could not be saved: ${reason}`, entry: op.type === "delete" ? null : op.entry }]);
    }
    queue = await updateData(queueKey(uid), [], (current) => current.filter((item) => !done.has(item.id)));
  }
  if (changed) {
    emit("ccc-devotion-synced");
    emit("ccc-devotion-changed");
  }
}

export function syncDevotion(uid) {
  if (!uid || isOffline()) return Promise.resolve();
  if (running.has(uid)) return running.get(uid);
  const task = (async () => {
    if (!(await getQueue(uid)).length) return;
    if (typeof navigator !== "undefined" && navigator.locks?.request) await navigator.locks.request(`ccc-devotion-sync-${uid}`, () => runSync(uid));
    else await runSync(uid);
  })().finally(() => running.delete(uid));
  running.set(uid, task);
  return task;
}

export const readNotices = (uid) => (keeps(uid) ? readData(noticeKey(uid), []).catch(() => []) : Promise.resolve([]));
export const dismissNotice = (uid, id) => updateData(noticeKey(uid), [], (list) => list.filter((item) => item.id !== id));
