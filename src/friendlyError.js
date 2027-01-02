export const FRIENDLY_ERROR = "This is not available right now. Please try again.";

export function friendlyError(message, fallback = FRIENDLY_ERROR) {
  const text = String(message || "").trim();
  if (!text) return fallback;
  if (/not found/i.test(text)) return fallback;
  if (/^(request failed|server error|please login|invalid token|method not allowed|use get|use post)$/i.test(text)) return fallback;
  if (/^SQLITE_/i.test(text) || /unexpected token/i.test(text) || text.startsWith("<")) return fallback;
  return text;
}
