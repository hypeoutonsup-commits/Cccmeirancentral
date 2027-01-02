import { auth } from "./firebase/config";
import { friendlyError } from "./friendlyError.js";
import { noteSaveResult } from "./saveNotice.js";
import { showConnecting, tappedButton, waitToRetry } from "./connecting";
import { isInstalled } from "./offline/installed";
import { connectionFailed, connectionWorked, deviceId, hasPending, isOffline, offlineHeaders, recordServerTime, uniqueId } from "./offline/state";

const READING_PATH = /^\/api\/(posts|announcements|events|news|worldwide\/(documents|about|facts)|constitution|courses)(\/|\?|$)/;
const REQUEST_TIMEOUT = 60_000;
const SLOW = 8000;
// The server repeats its first reply for this long, so sending an action again cannot do it twice.
const ACTION_WINDOW = 10 * 60_000;

export function connectionError() {
  return Object.assign(new Error("This did not go through. Please try again."), { connection: true });
}

function shownError(message, fallback) {
  return friendlyError(message, fallback);
}

function later(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms)?.unref?.());
}

async function send(path, { method, body, signal, timeout, requestId }) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (requestId) headers["x-ccc-request-id"] = requestId;
  const controller = new AbortController();
  const stop = () => controller.abort();
  if (signal?.aborted) stop();
  signal?.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(stop, timeout);
  timer?.unref?.();
  const failed = (error) => {
    if (signal?.aborted) return Object.assign(new Error("Cancelled"), { name: "AbortError", cause: error });
    connectionFailed();
    return connectionError();
  };
  const user = auth.currentUser;
  let response;
  let data;
  try {
    if (user) {
      try {
        headers.authorization = `Bearer ${await user.getIdToken()}`;
      } catch (error) {
        if (isOffline() || error?.code === "auth/network-request-failed") throw failed(error);
        throw error;
      }
      headers["x-ccc-device"] = deviceId();
      if (hasPending(user.uid)) headers["x-ccc-offline-pending"] = "1";
    }
    try {
      response = await fetch(path, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      data = await response.json().catch((error) => {
        if (error instanceof SyntaxError) return null;
        throw error;
      });
    } catch (error) {
      throw failed(error);
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
  // The hosting service replies without our own error text while the app restarts.
  if ([502, 503, 504].includes(response.status) && !data?.error) throw failed();
  connectionWorked();
  data ||= {};
  if (user) {
    recordServerTime(user.uid, response.headers?.get?.("X-Server-Time"), response.headers?.get?.("X-Daily-Anchor"));
  }
  if (!response.ok) {
    const error = new Error(shownError(data.error, "This is not available right now. Please try again."));
    error.status = response.status;
    error.data = data;
    throw error;
  }
  if (user && method === "GET" && READING_PATH.test(path) && typeof indexedDB !== "undefined") {
    try {
      const { captureReading } = await import("./offline/content.js");
      if (auth.currentUser?.uid === user.uid) await captureReading(user.uid, path, method, data);
    } catch {
      // Online reading still works if the device cannot save content.
    }
  }
  return data;
}

const waiting = new Map();

function keepTrying(key, attempt, { button, signal, giveUpAfter }) {
  const uid = auth.currentUser?.uid || null;
  let markFailed;
  const entry = { failed: new Promise((resolve) => { markFailed = resolve; }) };
  entry.promise = (async () => {
    const started = Date.now();
    let hide = null;
    const connecting = () => { hide ||= showConnecting(button); };
    const slow = button ? setTimeout(connecting, SLOW) : null;
    slow?.unref?.();
    try {
      for (let count = 0; ; count += 1) {
        try {
          return await attempt();
        } catch (error) {
          if (!error.connection || signal?.aborted) throw error;
          if (giveUpAfter && Date.now() - started > giveUpAfter) throw error;
          if (uid && (auth.currentUser?.uid || null) !== uid) throw error;
          markFailed();
          if (!signal) waiting.set(key, entry);
          connecting();
          await waitToRetry(count, signal);
        }
      }
    } finally {
      clearTimeout(slow);
      if (waiting.get(key) === entry) waiting.delete(key);
      hide?.();
    }
  })();
  return entry;
}

/** Runs another request for an action, such as a file, and shows "Connecting..." until it works. */
export function runAction(key, attempt) {
  return (waiting.get(key) || keepTrying(key, attempt, { button: tappedButton(), giveUpAfter: ACTION_WINDOW })).promise;
}

/**
 * Sends a request to the server.
 * - A page load keeps trying quietly until it works, so a slow or lost connection never clears a page.
 *   In the installed app it uses the saved copy meanwhile.
 * - An action shows "Connecting..." at the button the member tapped and keeps trying.
 * - `retry: false` tries once. Use it for background work that has its own schedule.
 * - `action: true` marks a page load that a member started with a button.
 */
export function api(path, { method = "GET", body, signal, retry, action = false, timeout = REQUEST_TIMEOUT } = {}) {
  const read = method === "GET";
  const button = retry === false ? null : read ? (action ? tappedButton(3000) : null) : tappedButton();
  const keep = retry ?? (read || Boolean(button));
  const requestId = keep && !read ? uniqueId() : null;
  const attempt = () => send(path, { method, body, signal, timeout, requestId });
  const watched = (promise) => promise.then((data) => {
    noteSaveResult(true, method);
    return data;
  }, (error) => {
    noteSaveResult(false, method);
    throw error;
  });
  if (!keep) return watched(attempt());

  const key = `${auth.currentUser?.uid || ""}|${method}|${path}|${body === undefined ? "" : JSON.stringify(body)}`;
  const entry = (!signal && waiting.get(key)) || keepTrying(key, attempt, { button, signal, giveUpAfter: read ? 0 : ACTION_WINDOW });
  const uid = auth.currentUser?.uid;
  if (!read || !uid || !READING_PATH.test(path) || !isInstalled()) return watched(entry.promise);
  const saved = Promise.race([entry.failed, later(SLOW)])
    .then(() => import("./offline/content.js"))
    .then(({ savedResponse }) => savedResponse(uid, path))
    .catch(() => null)
    .then((value) => value ?? entry.promise);
  return watched(Promise.race([entry.promise, saved]));
}

export async function apiImport(path, text, onProgress) {
  const headers = { "content-type": "application/json", "x-import-progress": "1" };
  const user = auth.currentUser;
  if (user) {
    headers.authorization = `Bearer ${await user.getIdToken()}`;
    Object.assign(headers, offlineHeaders(user.uid));
  }
  const response = await fetch(path, {
    method: "POST",
    headers,
    body: JSON.stringify({ text }),
  }).catch(() => { throw connectionError(); });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const error = new Error(shownError(data.error, "This is not available right now. Please try again."));
    error.status = response.status;
    throw error;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let donePayload = null;
  while (true) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";
    for (const line of lines) {
      if (!line.trim()) continue;
      const event = JSON.parse(line);
      if (event.done) donePayload = event;
      else if (onProgress) onProgress(event);
    }
    if (done) break;
  }
  if (!donePayload) throw new Error("The import did not finish");
  if (donePayload.status >= 400) {
    const error = new Error(friendlyError((donePayload.errors || [])[0]?.error || donePayload.summary, "This is not available right now. Please try again."));
    error.status = donePayload.status;
    error.data = donePayload;
    throw error;
  }
  return donePayload;
}

export async function apiImportFile(path, file, onProgress) {
  const headers = { "x-import-progress": "1" };
  const user = auth.currentUser;
  if (user) {
    headers.authorization = `Bearer ${await user.getIdToken()}`;
    Object.assign(headers, offlineHeaders(user.uid));
  }
  const body = new FormData();
  body.append("file", file, file.name);
  const response = await fetch(path, { method: "POST", headers, body }).catch(() => { throw connectionError(); });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const error = new Error(shownError(data.error, "This is not available right now. Please try again."));
    error.status = response.status;
    throw error;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let donePayload = null;
  while (true) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";
    for (const line of lines) {
      if (!line.trim()) continue;
      const event = JSON.parse(line);
      if (event.done) donePayload = event;
      else if (onProgress) onProgress(event);
    }
    if (done) break;
  }
  if (!donePayload) throw new Error("The import did not finish");
  if (donePayload.status >= 400) {
    const error = new Error(friendlyError((donePayload.errors || [])[0]?.error || donePayload.summary, "This is not available right now. Please try again."));
    error.status = donePayload.status;
    error.data = donePayload;
    throw error;
  }
  return donePayload;
}

export function initials(name) {
  const parts = String(name || "M").trim().split(/\s+/).slice(0, 2);
  return parts.map((part) => part[0]?.toUpperCase() || "").join("") || "M";
}

export function timeLabel(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString();
}
