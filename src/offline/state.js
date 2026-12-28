function localGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function localSet(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Storage may be unavailable in private browsing.
  }
}

function readJson(key, fallback = null) {
  try {
    const value = localGet(key);
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
}

export function emit(name, detail) {
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function" && typeof CustomEvent !== "undefined") {
    window.dispatchEvent(new CustomEvent(name, { detail }));
  }
}

/** Waiting time before each quiet retry. The last value repeats. */
export const RETRY_DELAYS = [1000, 2000, 4000, 8000, 15000, 30000];

let failing = false;
let attempts = 0;
let retryTimer = null;
let pinging = null;
let monitoring = false;

/** Only the device itself reports that there is no connection. A failed or slow reply never does. */
export function isOffline() {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

export function connectionWorked() {
  if (!failing) return;
  failing = false;
  attempts = 0;
  clearTimeout(retryTimer);
  retryTimer = null;
  emit("ccc-reconnected");
}

/** Checks quietly in the background until the server replies again. Nothing on screen changes. */
export function connectionFailed() {
  if (typeof window === "undefined") return;
  failing = true;
  if (retryTimer) return;
  retryTimer = setTimeout(async () => {
    retryTimer = null;
    attempts += 1;
    if (!(await pingServer())) connectionFailed();
  }, RETRY_DELAYS[Math.min(attempts, RETRY_DELAYS.length - 1)]);
  retryTimer.unref?.();
}

export function pingServer() {
  if (pinging) return pinging;
  pinging = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    timer.unref?.();
    try {
      const response = await fetch("/api/ping", { cache: "no-store", credentials: "omit", signal: controller.signal });
      if (!response.ok || !(await response.json())?.ok) return false;
      connectionWorked();
      return true;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
      pinging = null;
    }
  })();
  return pinging;
}

export function startConnectivity() {
  if (monitoring || typeof window === "undefined") return;
  monitoring = true;
  const check = async () => {
    if (failing && !(await pingServer())) connectionFailed();
  };
  window.addEventListener("online", check);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) check();
  });
}

export function uniqueId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

export function deviceId() {
  let id = localGet("ccc-device-id");
  if (!id) {
    id = uniqueId();
    localSet("ccc-device-id", id);
  }
  return id;
}

export function setPending(uid, pending) {
  if (uid) localSet(`ccc-pending-${uid}`, pending ? "1" : null);
}

export function hasPending(uid) {
  return Boolean(uid && localGet(`ccc-pending-${uid}`) === "1");
}

export function offlineHeaders(uid) {
  const headers = { "x-ccc-device": deviceId() };
  if (hasPending(uid)) headers["x-ccc-offline-pending"] = "1";
  return headers;
}

export function observeClock(now = Date.now()) {
  const previous = readJson("ccc-clock", { highest: null, tampered: false });
  const tampered = Boolean(previous.tampered || (previous.highest !== null && now < previous.highest));
  const highest = previous.highest === null ? now : Math.max(previous.highest, now);
  const next = { highest, tampered };
  localSet("ccc-clock", JSON.stringify(next));
  return next;
}

export function resetClock(now = Date.now()) {
  localSet("ccc-clock", JSON.stringify({ highest: now, tampered: false }));
}

export function getAnchor(uid) {
  return uid ? readJson(`ccc-anchor-${uid}`) : null;
}

export function recordServerTime(uid, serverTime, signature, deviceNow = Date.now()) {
  const server = Date.parse(serverTime || "");
  if (!uid || !Number.isFinite(server) || !signature) return;
  observeClock(deviceNow);
  const previous = getAnchor(uid);
  if (!previous || server >= Date.parse(previous.server_time)) {
    localSet(`ccc-anchor-${uid}`, JSON.stringify({
      server_time: serverTime,
      device_time: new Date(deviceNow).toISOString(),
      signature,
    }));
  }
  emit("ccc-server-time", { wrong: Math.abs(deviceNow - server) > 5 * 60 * 1000 });
}

export function estimatedTime(uid, deviceNow = Date.now()) {
  const anchor = getAnchor(uid);
  if (!anchor) return deviceNow;
  return Date.parse(anchor.server_time) + (deviceNow - Date.parse(anchor.device_time));
}

export function dayInZone(value, timeZone = "Africa/Lagos") {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(value));
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function clearUserState(uid) {
  if (!uid) return;
  localSet(`ccc-anchor-${uid}`, null);
}
