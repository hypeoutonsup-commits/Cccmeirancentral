import { api } from "../apiClient";
import { readData, updateData, writeData } from "./storage";
import { isInstalled, requireInstalled } from "./installed";
import { dayInZone, emit, estimatedTime, getAnchor, isOffline, observeClock, resetClock, setPending, uniqueId } from "./state";

const ALREADY_MADE = "You already made a Daily Commit on that day.";
const queueKey = (uid) => `queue:${uid}`;
const statusKey = (uid) => `daily-status:${uid}`;

export async function getQueue(uid) {
  if (!uid) return [];
  return readData(queueKey(uid), []);
}

export async function saveDailyStatus(uid, status) {
  if (!uid || !status || !isInstalled()) return;
  const content = await readData("daily-content");
  const zone = content?.timezone || "Africa/Lagos";
  const server = Date.parse(status.server_now || "") || Date.now();
  await writeData(statusKey(uid), {
    streak_current: status.streak_current || 0,
    streak_longest: status.streak_longest || 0,
    total_commits: status.total_commits || 0,
    completed_day: status.can_commit === false ? dayInZone(server, zone) : null,
  });
}

export async function readDailyStatus(uid) {
  return uid && isInstalled() ? readData(statusKey(uid)) : null;
}

let explanationRefresh = null;
// The latest content from the server. Saved copies are used only when this could not be loaded.
let live = null;
const loading = new Map();

export function downloadDailyContent(uid, attempt = 0) {
  if (!uid || isOffline()) return Promise.resolve(null);
  if (!loading.has(uid)) {
    loading.set(uid, download(uid, attempt).finally(() => loading.delete(uid)));
  }
  return loading.get(uid);
}

async function download(uid, attempt) {
  // A browser tab loads only today's reading and does not save it.
  const installed = isInstalled();
  const data = await api(installed ? "/daily-commit/offline" : "/daily-commit/offline?days=1", { retry: false });
  live = { timezone: data.timezone, days: data.days };
  if (installed) {
    await writeData("daily-content", live);
    await saveDailyStatus(uid, data.status);
  }
  emit("ccc-daily-content");
  clearTimeout(explanationRefresh);
  explanationRefresh = null;
  if (data.explanations_pending && attempt < 4) {
    explanationRefresh = setTimeout(() => {
      explanationRefresh = null;
      downloadDailyContent(uid, attempt + 1).catch(() => {});
    }, 15000);
  }
  return data;
}

export async function readDailyContent(uid) {
  const dayOf = (content) => dayInZone(estimatedTime(uid), content?.timezone || "Africa/Lagos");
  const readingOf = (content) => content?.days?.find((day) => day.date === dayOf(content)) || null;
  const saved = readingOf(live) || !isInstalled() ? null : await readData("daily-content").catch(() => null);
  if (uid && !isOffline() && !readingOf(live)) {
    const download = downloadDailyContent(uid).catch(() => {});
    // A saved reading is used if the server is slow. The page updates itself when the new one arrives.
    await (readingOf(saved) ? Promise.race([download, new Promise((resolve) => setTimeout(resolve, 3000)?.unref?.())]) : download);
  }
  const content = readingOf(live) ? live : saved || live;
  return {
    today: dayOf(content),
    timezone: content?.timezone || "Africa/Lagos",
    reading: readingOf(content),
  };
}

export async function queueDailyCommit(uid, now = Date.now()) {
  if (!uid) throw new Error("Please login to complete Daily Commit.");
  requireInstalled();
  const anchor = getAnchor(uid);
  if (!anchor) throw Object.assign(new Error("This did not go through. Please try again."), { connection: true });
  const clock = observeClock(now);
  const content = await readDailyContent(uid);
  const status = await readDailyStatus(uid);
  const claimed = Date.parse(anchor.server_time) + (now - Date.parse(anchor.device_time));
  const day = dayInZone(claimed, content.timezone);
  if (status?.completed_day === day) throw new Error("You already made a Daily Commit today.");

  const entry = {
    id: uniqueId(),
    device_time: new Date(now).toISOString(),
    claimed_time: new Date(claimed).toISOString(),
    anchor,
    highest_device_time: new Date(clock.highest).toISOString(),
    tampered: clock.tampered,
    day,
  };
  // Set the flag first so reconnecting requests preserve the previous online time.
  setPending(uid, true);
  try {
    await updateData(queueKey(uid), [], (queue) => {
      if (queue.some((item) => item.day === day)) throw new Error("You already made a Daily Commit today.");
      return [...queue, entry];
    });
  } catch (error) {
    const queue = await getQueue(uid).catch(() => []);
    setPending(uid, queue.length > 0);
    throw error;
  }
  emit("ccc-daily-queued");
  return entry;
}

/** Saved commits are sent silently. Only a commit that could not be counted needs a message. */
export function syncMessage(results) {
  const rejected = results.filter((item) => item.status === "rejected" && item.reason !== ALREADY_MADE);
  if (!rejected.length) return "";
  return `${rejected.length === 1 ? "A Daily Commit" : `${rejected.length} Daily Commits`} could not be counted because the date or time on this phone looked wrong. Please check your phone's clock.`;
}

const running = new Map();

async function runSync(uid) {
  let queue = await getQueue(uid);
  if (!queue.length) {
    setPending(uid, false);
    return null;
  }
  setPending(uid, true);
  const all = [];
  while (queue.length && !isOffline()) {
    const batch = queue.slice(0, 1000);
    const data = await api("/daily-commit/sync", {
      method: "POST",
      body: { commits: batch, device_time: new Date().toISOString() },
      retry: false,
    });
    const results = data.results || [];
    const done = new Set(results.map((item) => item.id));
    if (!done.size) break;
    all.push(...results);
    await saveDailyStatus(uid, data.status);
    queue = await updateData(queueKey(uid), [], (current) => current.filter((item) => !done.has(item.id)));
  }
  setPending(uid, queue.length > 0);
  if (!queue.length) resetClock();
  if (all.length) {
    const message = syncMessage(all);
    emit("ccc-daily-synced", { message, results: all });
    return message;
  }
  return null;
}

export function syncDailyCommits(uid) {
  if (!uid || isOffline()) return Promise.resolve(null);
  if (running.has(uid)) return running.get(uid);
  const task = (async () => {
    if (typeof navigator !== "undefined" && navigator.locks?.request) {
      return navigator.locks.request(`ccc-daily-sync-${uid}`, () => runSync(uid));
    }
    return runSync(uid);
  })().finally(() => running.delete(uid));
  running.set(uid, task);
  return task;
}
