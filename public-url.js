let lastHostUrl = "";

export function publicAppUrl(req) {
  const configured = String(process.env.PUBLIC_APP_URL || "").trim().replace(/\/$/, "");
  if (configured) return configured;
  const host = String(req?.headers?.host || "").trim();
  if (host) {
    const forwarded = String(req?.headers?.["x-forwarded-proto"] || "").split(",")[0].trim();
    const proto = forwarded || (req?.socket?.encrypted ? "https" : "http");
    lastHostUrl = `${proto}://${host}`;
    return lastHostUrl;
  }
  return lastHostUrl;
}
