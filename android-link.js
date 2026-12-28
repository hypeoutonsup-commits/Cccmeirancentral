/** Returns a clean https link to an APK or a store page, or an empty string if the link is not safe. */
export function androidAppUrl(value) {
  const text = String(value || "").trim();
  if (!text || text.length > 500) return "";
  try {
    const url = new URL(text);
    if (url.protocol !== "https:" || url.username || url.password || !url.hostname.includes(".")) return "";
    return url.toString();
  } catch {
    return "";
  }
}
