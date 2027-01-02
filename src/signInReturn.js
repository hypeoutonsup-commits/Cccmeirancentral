const KEY = "ccc-return-path";

function safePath(value) {
  const path = String(value || "");
  if (!path.startsWith("/") || path.startsWith("//")) return "";
  if (path === "/login" || path === "/signup" || path === "/signin" || path === "/welcome" || path === "/restore") return "";
  return path;
}

export function rememberReturnPath(path) {
  const fallback = typeof window === "undefined" ? "" : `${window.location.pathname}${window.location.search}`;
  const safe = safePath(path || fallback);
  if (!safe) return;
  try {
    sessionStorage.setItem(KEY, safe);
  } catch {
    // The person can still sign in. They will return home if the path cannot be saved.
  }
}

export function peekReturnPath() {
  try {
    return safePath(sessionStorage.getItem(KEY) || "") || "/";
  } catch {
    return "/";
  }
}

export function takeReturnPath() {
  const path = peekReturnPath();
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing else to clear.
  }
  return path;
}
