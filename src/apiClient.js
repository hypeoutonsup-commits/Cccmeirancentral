import { auth } from "./firebase/config";

export async function api(path, { method = "GET", body, signal } = {}) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  const user = auth.currentUser;
  if (user) headers.authorization = `Bearer ${await user.getIdToken()}`;
  const response = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || "Request failed");
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

export async function apiImport(path, text, onProgress) {
  const headers = { "content-type": "application/json", "x-import-progress": "1" };
  const user = auth.currentUser;
  if (user) headers.authorization = `Bearer ${await user.getIdToken()}`;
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
  if (user) headers.authorization = `Bearer ${await user.getIdToken()}`;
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
