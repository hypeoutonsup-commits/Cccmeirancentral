import { emit } from "./state";

let installPrompt = null;
let waitingWorker = null;
let refreshing = false;
let started = false;

export function canInstall() {
  return Boolean(installPrompt);
}

export function updateAvailable() {
  return Boolean(waitingWorker);
}

export async function promptInstall() {
  if (!installPrompt) return;
  const prompt = installPrompt;
  installPrompt = null;
  emit("ccc-pwa");
  await prompt.prompt();
  try {
    await prompt.userChoice;
  } catch {
    // The browser may close the prompt.
  }
}

export function applyUpdate() {
  if (waitingWorker) {
    refreshing = true;
    waitingWorker.postMessage({ type: "SKIP_WAITING" });
  } else {
    window.location.reload();
  }
}

export function startPwa() {
  if (started || typeof window === "undefined") return;
  started = true;

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    installPrompt = event;
    emit("ccc-pwa");
  });
  window.addEventListener("appinstalled", () => {
    installPrompt = null;
    emit("ccc-pwa");
  });

  if (!("serviceWorker" in navigator)) return;

  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (refreshing) {
      refreshing = false;
      window.location.reload();
    }
  });

  const register = async () => {
    try {
      const registration = await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
      const show = (worker) => {
        if (worker && navigator.serviceWorker.controller) {
          waitingWorker = worker;
          emit("ccc-pwa");
        }
      };
      if (registration.waiting) show(registration.waiting);
      registration.addEventListener("updatefound", () => {
        const worker = registration.installing;
        if (!worker) return;
        worker.addEventListener("statechange", () => {
          if (worker.state === "installed") show(registration.waiting || worker);
        });
      });
      const check = () => {
        if (navigator.onLine !== false) registration.update().catch(() => {});
      };
      window.addEventListener("online", check);
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) check();
      });
      window.setInterval(check, 30 * 60 * 1000);
      check();
    } catch {
      // The app continues to work online if service workers are unavailable.
    }
  };

  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}
