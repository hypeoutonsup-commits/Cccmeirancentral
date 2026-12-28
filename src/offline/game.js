import { onAuthStateChanged } from "firebase/auth";
import { auth } from "../firebase/config";
import { readData, removeData, updateData, updateMany, writeData } from "./storage";
import { emit, isOffline, offlineHeaders, uniqueId } from "./state";
import { answerOfflineRun, createOfflineRun } from "./gameRules";

const owner = (uid) => (uid ? `member:${encodeURIComponent(uid)}` : "guest");
export const packKey = (uid) => `game-pack:${owner(uid)}`;
export const progressKey = (uid) => `game-progress:${owner(uid)}:state`;
export const queueKey = (uid) => `game-progress:${owner(uid)}:queue`;

function normalizeUid(uid) {
  if (uid === undefined) return auth.currentUser?.uid || null;
  if (uid && typeof uid === "object") return uid.uid || null;
  return uid || null;
}

function emptyProgress() {
  return { active: null, recent: [], served: {}, runs: 0, best_level: 0, best_score: 0, server: null, message: "" };
}

const generations = new Map();
const generation = (uid) => generations.get(owner(uid)) || 0;

async function request(path, uid, { method = "GET", body } = {}) {
  if (isOffline()) throw Object.assign(new Error("You are offline"), { offline: true });
  const user = auth.currentUser;
  if ((user?.uid || null) !== (uid || null)) throw new Error("The signed-in account changed");
  const headers = {};
  if (user) {
    headers.authorization = `Bearer ${await user.getIdToken()}`;
    Object.assign(headers, offlineHeaders(user.uid));
  }
  if (body !== undefined) headers["content-type"] = "application/json";
  if ((auth.currentUser?.uid || null) !== (uid || null)) throw new Error("The signed-in account changed");
  const response = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw Object.assign(new Error(data.error || "Request failed"), { status: response.status, data });
  }
  return response;
}

export async function decodeGamePack(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return JSON.parse(await new Response(stream).text());
}

function validPack(pack) {
  return Boolean(pack && pack.version === 1 && Array.isArray(pack.questions) && pack.settings);
}

const refreshing = new Map();

export function refreshGamePack(uid) {
  const id = normalizeUid(uid);
  const key = owner(id);
  if (isOffline()) return readGamePack(id).catch(() => null);
  if (refreshing.has(key)) return refreshing.get(key);
  const started = generation(id);
  const task = (async () => {
    try {
      const response = await request("/api/game/offline-pack", id);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const pack = await decodeGamePack(bytes);
      if (!validPack(pack)) throw new Error("The downloaded game pack is invalid");
      if (started !== generation(id) || (auth.currentUser?.uid || null) !== id) return null;
      const clockOffset = Date.parse(pack.generated_at) - Date.now();
      await writeData(packKey(id), {
        compressed: bytes,
        compressed_bytes: bytes.byteLength,
        question_count: pack.questions.length,
        saved_at: Date.now(),
        clock_offset: Number.isFinite(clockOffset) ? clockOffset : 0,
      });
      if (started !== generation(id)) {
        await removeData((stored) => stored === packKey(id));
        return null;
      }
      emit("ccc-game-pack", { uid: id });
      return { ...pack, clock_offset: clockOffset, compressed_bytes: bytes.byteLength, saved_at: Date.now() };
    } catch {
      // Keep the last successfully downloaded pack.
      return readGamePack(id).catch(() => null);
    }
  })().finally(() => refreshing.delete(key));
  refreshing.set(key, task);
  return task;
}

export async function readGamePack(uid) {
  const id = uid || null;
  const saved = await readData(packKey(id));
  if (!saved?.compressed) return null;
  try {
    const pack = await decodeGamePack(saved.compressed);
    if (!validPack(pack)) return null;
    return { ...pack, clock_offset: saved.clock_offset || 0, compressed_bytes: saved.compressed_bytes, saved_at: saved.saved_at };
  } catch {
    return null;
  }
}

export async function readGameProgress(uid) {
  return readData(progressKey(uid || null), emptyProgress());
}

export async function readGameQueue(uid) {
  return uid ? readData(queueKey(uid), []) : [];
}

function iso(run, time) {
  return new Date(time + (run.clock_offset || 0)).toISOString();
}

function enqueue(uid, run, queue, now) {
  if (!uid || run.answers.length <= run.queued_count) return queue;
  const finished = run.status === "finished";
  const elapsed = run.answers.reduce((sum, answer) => sum + answer.elapsed_ms, 0);
  const completed = Math.max(now, run.started_at + elapsed);
  const chunk = {
    id: run.id,
    offset: run.queued_count,
    answers: run.answers.slice(run.queued_count),
    finished,
    ...(run.abandoned ? { abandoned: true } : {}),
    started_at: iso(run, run.started_at),
    completed_at: iso(run, completed),
  };
  run.queued_count = run.answers.length;
  return [...queue, chunk];
}

function recordServed(progress, run, now) {
  if (run?.current) progress.served = { ...progress.served, [run.current.id]: now };
}

export async function startOfflineGame(uid, pack) {
  const id = uid || null;
  if (!pack) throw new Error("Connect to the internet once to download offline questions.");
  const pk = progressKey(id);
  const qk = queueKey(id);
  const started = generation(id);
  const now = Date.now();
  let created;
  await updateMany({ [pk]: emptyProgress(), [qk]: [] }, (values) => {
    if (started !== generation(id)) throw new Error("The signed-in account changed");
    const progress = structuredClone(values[pk]);
    let queue = [...values[qk]];
    if (progress.active) {
      const previous = structuredClone(progress.active);
      if (previous.status === "playing" && previous.answers.length) {
        previous.status = "finished";
        previous.abandoned = true;
        queue = enqueue(id, previous, queue, now);
      }
      progress.recent = [previous.used, ...progress.recent].slice(0, 20);
    }
    created = createOfflineRun(pack, progress, { id: uniqueId(), now });
    progress.active = created;
    recordServed(progress, created, now);
    return { [pk]: progress, ...(id ? { [qk]: queue } : {}) };
  });
  emit("ccc-game-progress");
  return created;
}

export async function submitOfflineAnswer(uid, pack, runId, questionId, optionIndex, { elapsed = null } = {}) {
  const id = uid || null;
  const pk = progressKey(id);
  const qk = queueKey(id);
  const started = generation(id);
  const now = Date.now();
  let output;
  await updateMany({ [pk]: emptyProgress(), [qk]: [] }, (values) => {
    if (started !== generation(id)) throw new Error("The signed-in account changed");
    const progress = structuredClone(values[pk]);
    const active = progress.active;
    if (!active || active.id !== runId || active.current?.id !== questionId) throw new Error("This question is already closed");
    // Use the active run's saved question even if a newer pack was downloaded.
    const source = pack || { questions: [activeQuestion(active)], settings: {} };
    const playable = source.questions?.length ? source : { ...source, questions: [activeQuestion(active)] };
    output = answerOfflineRun(playable, active, optionIndex, progress, { now, elapsed });
    let queue = [...values[qk]];
    const run = output.run;
    if (output.completedLevel || run.status === "finished") queue = enqueue(id, run, queue, now);
    if (run.status === "finished") {
      progress.runs += 1;
      if (run.level > progress.best_level || (run.level === progress.best_level && run.score > progress.best_score)) {
        progress.best_level = run.level;
        progress.best_score = run.score;
      }
    }
    recordServed(progress, run, now);
    progress.active = run;
    return { [pk]: progress, ...(id ? { [qk]: queue } : {}) };
  });
  emit("ccc-game-progress");
  if (id && !isOffline() && (output.completedLevel || output.run.status === "finished")) syncOfflineGames(id).catch(() => {});
  return output;
}

function activeQuestion(run) {
  const current = run.current;
  const options = {};
  for (const option of current.options) options[option.key] = option.text;
  return { id: current.id, question: current.question, options, correct: current.correct, difficulty: 1, topic: "bible" };
}

export async function continueOfflineGame(uid, runId) {
  const id = uid || null;
  const started = generation(id);
  return updateData(progressKey(id), emptyProgress(), (saved) => {
    if (started !== generation(id)) throw new Error("The signed-in account changed");
    const progress = structuredClone(saved);
    const run = progress.active;
    if (!run || run.id !== runId) return saved;
    if (run.status === "finished") {
      progress.recent = [run.used, ...progress.recent].slice(0, 20);
      progress.active = null;
    } else if (run.waiting_to_continue) {
      const now = Date.now();
      run.review = null;
      run.waiting_to_continue = false;
      run.current.served_at = now;
      run.current.deadline_at = now + 20000;
      recordServed(progress, run, now);
    }
    return progress;
  }).then((progress) => {
    emit("ccc-game-progress");
    return progress;
  });
}

export async function setOfflineGamePaused(uid, runId, paused) {
  const id = uid || null;
  const started = generation(id);
  return updateData(progressKey(id), emptyProgress(), (saved) => {
    if (started !== generation(id)) return saved;
    const run = saved.active;
    if (!run || run.id !== runId || run.status !== "playing" || !run.current || run.review) return saved;
    const progress = structuredClone(saved);
    const current = progress.active.current;
    const now = Date.now();
    if (paused) {
      if (current.paused_elapsed == null) {
        current.paused_elapsed = Math.max(0, Math.min(20000, now - current.served_at));
      }
    } else if (current.paused_elapsed != null) {
      current.served_at = now - current.paused_elapsed;
      current.deadline_at = current.served_at + 20000;
      delete current.paused_elapsed;
    }
    return progress;
  });
}

function levelsIn(chunk) {
  return new Set(chunk.answers.map((answer) => answer.level)).size;
}

const chunkId = (chunk) => `${chunk.id}:${chunk.offset}`;
const syncing = new Map();

async function runSync(uid) {
  const started = generation(uid);
  const all = [];
  const saved = await readGameProgress(uid);
  if (saved?.active && saved.active.answers.length > saved.active.queued_count) {
    const pk = progressKey(uid);
    const qk = queueKey(uid);
    await updateMany({ [pk]: emptyProgress(), [qk]: [] }, (values) => {
      if (started !== generation(uid) || (auth.currentUser?.uid || null) !== uid) return values;
      const progress = structuredClone(values[pk]);
      if (!progress.active) return values;
      const queue = enqueue(uid, progress.active, [...values[qk]], Date.now());
      return { [pk]: progress, [qk]: queue };
    });
  }
  while (!isOffline() && (auth.currentUser?.uid || null) === uid) {
    const queue = await readGameQueue(uid);
    if (!queue.length) break;
    const batch = [];
    let levels = 0;
    for (const chunk of queue) {
      const count = levelsIn(chunk);
      if (batch.length && levels + count > 100) break;
      batch.push(chunk);
      levels += count;
      if (levels >= 100) break;
    }
    const response = await request("/api/game/offline-sync", uid, {
      method: "POST",
      body: { user_id: uid, runs: batch },
    });
    const data = await response.json();
    const results = Array.isArray(data.results) ? data.results : [];
    if (!results.length) break;

    const done = new Set();
    const rejectedRuns = new Set();
    for (const result of results) {
      done.add(`${result.id}:${result.offset ?? 0}`);
      if (result.status === "rejected") rejectedRuns.add(result.id);
    }
    const remaining = await updateData(queueKey(uid), [], (current) => current.filter((chunk) => !done.has(chunkId(chunk)) && !rejectedRuns.has(chunk.id)));
    if (remaining.some((chunk) => batch.some((sent) => chunkId(sent) === chunkId(chunk)))) {
      all.push(...results);
      break;
    }
    all.push(...results);

    if (started === generation(uid) && (auth.currentUser?.uid || null) === uid) {
      const accepted = all.filter((item) => item.status === "accepted").length;
      const rejected = all.filter((item) => item.status === "rejected");
      let message = `${accepted} offline practice ${accepted === 1 ? "entry" : "entries"} synced`;
      if (rejected.length) message += `. ${rejected.length} rejected: ${[...new Set(rejected.map((item) => item.reason))].join(". ")}`;
      await updateData(progressKey(uid), emptyProgress(), (saved) => ({
        ...saved,
        server: data.progress || saved.server,
        message,
      }));
    }
  }
  if (all.length) emit("ccc-game-synced", { uid, results: all });
  return all;
}

export function syncOfflineGames(uid) {
  const id = normalizeUid(uid);
  if (!id || isOffline()) return Promise.resolve([]);
  if (syncing.has(id)) {
    // A new answer may have been queued while the current sync was running.
    syncing.get(id).again = true;
    return syncing.get(id).promise;
  }
  const entry = { again: false, promise: null };
  entry.promise = (async () => {
    try {
      const execute = async () => {
        let results = [];
        do {
          entry.again = false;
          results = results.concat(await runSync(id));
        } while (entry.again && !isOffline());
        return results;
      };
      if (typeof navigator !== "undefined" && navigator.locks?.request) {
        return await navigator.locks.request(`ccc-game-sync-${id}`, execute);
      }
      return await execute();
    } finally {
      syncing.delete(id);
    }
  })();
  syncing.set(id, entry);
  return entry.promise;
}

export async function clearGameOfflineData(uid) {
  const id = uid && typeof uid === "object" ? uid.uid : uid;
  if (!id) return;
  generations.set(owner(id), generation(id) + 1);
  const prefix = `game-progress:${owner(id)}:`;
  const queue = await readGameQueue(id);
  await removeData((key) => {
    if (key === packKey(id)) return true;
    if (!key.startsWith(prefix)) return false;
    if (key === queueKey(id) && queue.length > 0) return false;
    return true;
  });
  emit("ccc-game-progress");
}

let stopSync = null;

export function startGameSync() {
  if (stopSync) return stopSync;
  if (typeof window === "undefined") return () => {};
  let initialized = false;
  let current = null;

  const prepare = async () => {
    if (!initialized || isOffline()) return;
    const uid = auth.currentUser?.uid || null;
    if (uid) await syncOfflineGames(uid).catch(() => {});
    let cleared = false;
    try {
      cleared = Boolean(uid && localStorage.getItem(`ccc-offline-cleared-${uid}`) === "1");
    } catch {
      // Continue if local storage is unavailable.
    }
    if (!cleared && !isOffline() && (auth.currentUser?.uid || null) === uid) {
      await refreshGamePack(uid).catch(() => {});
    }
  };

  let lastPrepare = 0;
  let preparing = null;
  const onReconnect = () => {
    if (isOffline()) return;
    const now = Date.now();
    // The browser can emit both online and ccc-reconnected for one reconnection.
    if (preparing || now - lastPrepare < 1000) return;
    lastPrepare = now;
    preparing = prepare().finally(() => { preparing = null; });
  };

  const unsubscribe = onAuthStateChanged(auth, (user) => {
    const uid = user?.uid || null;
    if (initialized && uid === current) return;
    initialized = true;
    current = uid;
    prepare().catch(() => {});
  });

  window.addEventListener("online", onReconnect);
  window.addEventListener("ccc-reconnected", onReconnect);
  const timer = window.setInterval(() => {
    const uid = auth.currentUser?.uid || null;
    if (uid && !isOffline()) syncOfflineGames(uid).catch(() => {});
  }, 60_000);

  stopSync = () => {
    unsubscribe();
    window.removeEventListener("online", onReconnect);
    window.removeEventListener("ccc-reconnected", onReconnect);
    window.clearInterval(timer);
    stopSync = null;
  };
  return stopSync;
}
