import { auth } from "./firebase/config";
import { deviceId, hasPending, isOffline, offlineHeaders, pingServer, recordServerTime } from "./offline/state";

function offlineError() {
  const error = new Error("You are offline. Connect to the internet and try again.");
  error.offline = true;
  return error;
}

const READING_PATH = /^\/api\/(posts|announcements|events|news|worldwide\/(documents|about|facts))(\/|\?|$)/;

export async function api(path, { method = "GET", body, signal } = {}) {
  if (isOffline()) {
    const error = offlineError();
    if (path.startsWith("/api/admin")) error.message = "Admin tools need internet";
    throw error;
  }
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  const user = auth.currentUser;
  if (user) {
    try {
      headers.authorization = `Bearer ${await user.getIdToken()}`;
    } catch (error) {
      if (isOffline() || error?.code === "auth/network-request-failed") throw offlineError();
      throw error;
    }
    headers["x-ccc-device"] = deviceId();
    if (hasPending(user.uid)) headers["x-ccc-offline-pending"] = "1";
  }
  let response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    if (typeof window !== "undefined") pingServer().catch(() => {});
    throw offlineError();
  }
  if (user) {
    recordServerTime(user.uid, response.headers?.get?.("X-Server-Time"), response.headers?.get?.("X-Daily-Anchor"));
  }
  if ([502, 503, 504].includes(response.status) && typeof window !== "undefined") pingServer().catch(() => {});
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || "Request failed");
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
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const error = new Error(data.error || "Request failed");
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
    const error = new Error((donePayload.errors || [])[0]?.error || donePayload.summary || "Import failed");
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
  const response = await fetch(path, { method: "POST", headers, body });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const error = new Error(data.error || "Request failed");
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
    const error = new Error((donePayload.errors || [])[0]?.error || donePayload.summary || "Import failed");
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
