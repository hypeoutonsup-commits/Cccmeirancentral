export async function publicShareUrl(path) {
  let base = window.location.origin;
  try {
    const response = await fetch("/api/config");
    const config = await response.json();
    if (config.public_app_url) base = String(config.public_app_url).replace(/\/$/, "");
  } catch {
    base = window.location.origin;
  }
  return `${base}${path}`;
}
