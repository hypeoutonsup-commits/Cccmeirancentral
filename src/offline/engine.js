import { onAuthStateChanged } from "firebase/auth";
import { auth } from "../firebase/config";
import { readData, updateData, updateMany } from "./storage";
import { offlineRequest } from "./request";
import { isOffline, uniqueId } from "./state";
import { isInstalled, requireInstalled } from "./installed";
import { answerSavedRun, createSavedRun, PRACTICE_SECONDS, RECENT_RUNS } from "./engineRules";

const owner = (uid) => (uid ? `member:${encodeURIComponent(uid)}` : "guest");
const progressKey = (uid, type) => `game-progress:${owner(uid)}:engine-${type}`;
// A queue waiting to be sent stays with its account after sign-out, like the Trivia queue.
export const engineQueueKey = (uid) => `engine-queue:${owner(uid)}`;
const empty = () => ({ active: null, recent: [], served: {}, best: { level: 0, score: 0 } });

const signedIn = (uid) => {
  if ((auth.currentUser?.uid || null) !== (uid || null)) throw new Error("The signed-in account changed");
};

export const readEngineProgress = (uid, type) => readData(progressKey(uid, type), empty());
export const savedGame = (pack, type) => pack?.games?.find((game) => game.key === type && game.items?.length) || null;

function enqueue(uid, run, queue, now) {
  if (!uid || run.answers.length <= run.queued_count) return queue;
  const total = run.answers.reduce((sum, answer) => sum + answer.elapsed_ms, 0);
  const iso = (at) => new Date(at + (run.clock_offset || 0)).toISOString();
  const chunk = {
    id: run.id, type: run.type, offset: run.queued_count, answers: run.answers.slice(run.queued_count), finished: run.status === "finished",
    ...(run.base && run.queued_count === 0 ? { base: run.base } : {}),
    started_at: iso(run.started_at), completed_at: iso(Math.max(now, run.started_at + total)),
  };
  run.queued_count = run.answers.length;
  return [...queue, chunk];
}

async function change(uid, type, fn) {
  requireInstalled();
  const pk = progressKey(uid, type);
  const qk = engineQueueKey(uid);
  let output;
  await updateMany({ [pk]: empty(), [qk]: [] }, (values) => {
    signedIn(uid);
    const progress = structuredClone(values[pk]);
    const now = Date.now();
    output = fn(progress, now);
    let queue = values[qk];
    const run = progress.active;
    if (run) {
      if (run.current) progress.served[run.current.id] = now;
      else progress.served[run.used.at(-1)] = now;
      if (run.level > progress.best.level || (run.level === progress.best.level && run.score > progress.best.score)) progress.best = { level: run.level, score: run.score };
      queue = enqueue(uid, run, queue, now);
      if (run.status === "finished") {
        progress.recent = [run.used, ...progress.recent].slice(0, RECENT_RUNS);
        progress.active = null;
      }
    }
    return { [pk]: progress, ...(uid ? { [qk]: queue } : {}) };
  });
  syncEngineGames(uid).catch(() => {});
  return output;
}

function resume(run, now) {
  const { current } = run;
  if (current.paused_elapsed != null) {
    current.served_at = now - current.paused_elapsed;
    current.deadline_at = current.served_at + PRACTICE_SECONDS * 1000;
    delete current.paused_elapsed;
  }
  return run;
}

/** Resumes the saved round of this game, or starts a new one. */
export function startSavedGame(uid, pack, type, { base = null, skip = null } = {}) {
  const game = savedGame(pack, type);
  if (!game) return Promise.reject(new Error("No questions are available right now. Please try again."));
  return change(uid, type, (progress, now) => {
    if (progress.active) return resume(progress.active, now);
    const kept = base && !uid ? { score: base.score, answered: base.answered } : base;
    progress.active = createSavedRun(game, progress, { id: uniqueId(), now, base: kept, skip, clockOffset: pack.clock_offset || 0 });
    return progress.active;
  });
}

function activeRun(progress, runId, index) {
  const run = progress.active;
  if (!run?.current || run.id !== runId || run.answers.length !== index) throw new Error("This question is already closed");
  return run;
}

export function answerSavedGame(uid, pack, type, run, optionIndex, elapsed, taps) {
  return change(uid, type, (progress, now) => {
    const active = activeRun(progress, run.id, run.answers.length);
    active.current.taps = [...taps];
    const game = savedGame(pack, type) || { ...run.rules, items: [{ id: active.current.id, difficulty: active.current.difficulty, payload: active.current.payload }] };
    const output = answerSavedRun(game, active, optionIndex, progress, elapsed, now);
    progress.active = output.run;
    return output;
  });
}

export function keepSavedGame(uid, type, run, taps, paused) {
  if (!isInstalled()) return Promise.resolve();
  return updateData(progressKey(uid, type), empty(), (saved) => {
    if (saved.active?.id !== run.id || saved.active.answers.length !== run.answers.length) return saved;
    const progress = structuredClone(saved);
    const { current } = progress.active;
    current.taps = [...taps];
    if (paused && current.paused_elapsed == null) current.paused_elapsed = Math.max(0, Math.min(PRACTICE_SECONDS * 1000, Date.now() - current.served_at));
    return progress;
  });
}

export const canFallBack = async (uid, pack, type) => Boolean(savedGame(pack, type)) && !(await readEngineProgress(uid, type)).active;

const syncing = new Map();
const chunkId = (chunk) => `${chunk.id}:${chunk.offset ?? 0}`;

async function runSync(uid) {
  const key = engineQueueKey(uid);
  while (!isOffline() && auth.currentUser?.uid === uid) {
    const queue = await readData(key, []);
    if (!queue.length) return;
    const batch = [];
    let levels = 0;
    for (const chunk of queue) {
      levels += new Set(chunk.answers.map((answer) => answer.level)).size;
      if (levels > 100) break;
      batch.push(chunk);
    }
    const response = await offlineRequest("/api/engine/offline-sync", uid, { method: "POST", body: { user_id: uid, runs: batch } });
    const { results } = await response.json();
    if (!Array.isArray(results) || !results.length) return;
    const done = new Set(results.map(chunkId));
    const rejected = new Set(results.filter((result) => result.status === "rejected").map((result) => result.id));
    if (!batch.some((chunk) => done.has(chunkId(chunk)))) return;
    await updateData(key, [], (current) => current.filter((chunk) => !done.has(chunkId(chunk)) && !rejected.has(chunk.id)));
  }
}

export function syncEngineGames(uid) {
  if (!uid || !isInstalled() || isOffline()) return Promise.resolve();
  const running = syncing.get(uid);
  if (running) {
    running.again = true;
    return running.promise;
  }
  const execute = async () => {
    do {
      entry.again = false;
      await runSync(uid);
    } while (entry.again);
  };
  const entry = { again: false, promise: null };
  entry.promise = Promise.resolve()
    .then(() => (navigator.locks?.request ? navigator.locks.request(`ccc-engine-sync-${uid}`, execute) : execute()))
    .finally(() => syncing.delete(uid));
  syncing.set(uid, entry);
  return entry.promise;
}

export function startEngineSync() {
  const sync = () => syncEngineGames(auth.currentUser?.uid).catch(() => {});
  onAuthStateChanged(auth, (user) => { if (user) syncEngineGames(user.uid).catch(() => {}); });
  window.addEventListener("online", sync);
  window.addEventListener("ccc-reconnected", sync);
  window.setInterval(sync, 60_000);
}
