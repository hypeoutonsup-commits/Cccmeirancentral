export const INSTALL_MESSAGE = "Install the app to use CCC offline";

const query = () => (typeof window !== "undefined" ? window.matchMedia?.("(display-mode: standalone)") : null) || null;

/**
 * True only in the installed app: an installed web app, an iPhone Home Screen app, an Android
 * Trusted Web Activity, or a Capacitor app. Offline packs and queues are used only there.
 */
export function isInstalled() {
  if (typeof window === "undefined") return false;
  try {
    if (query()?.matches) return true;
    if (typeof navigator !== "undefined" && navigator.standalone === true) return true;
    if (window.Capacitor?.isNativePlatform?.()) return true;
    // An immersive Trusted Web Activity reports full screen. The referrer alone is not enough,
    // because links opened from other Android apps set it too.
    return Boolean(window.matchMedia?.("(display-mode: fullscreen)")?.matches
      && typeof document !== "undefined" && String(document.referrer || "").startsWith("android-app://"));
  } catch {
    return false;
  }
}

export function onInstalledChange(listener) {
  const media = query();
  media?.addEventListener?.("change", listener);
  return () => media?.removeEventListener?.("change", listener);
}

export function requireInstalled() {
  if (!isInstalled()) throw Object.assign(new Error(`${INSTALL_MESSAGE}.`), { install: true });
}
