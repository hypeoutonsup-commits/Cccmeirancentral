import { auth } from "../firebase/config";
import { isOffline, offlineHeaders } from "./state";

/** Sends a request for one account and stops if a different account signs in meanwhile. */
export async function offlineRequest(path, uid, { method = "GET", body } = {}) {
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
