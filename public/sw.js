/* The production build replaces these values with the current version and static files. */
const VERSION = "__CCC_VERSION__";
const PRECACHE = __CCC_PRECACHE__;
const ENABLED = !VERSION.startsWith("__CCC_");
const PREFIX = "ccc-shell-";
const CACHE = PREFIX + VERSION;
const ALLOWED = new Set(PRECACHE);
const BIBLE_CACHE = "ccc-bible";
const BIBLE_FILE = /^\/kjv-[a-f0-9]+\.json\.gz$/;

// Earlier versions kept the Bible with the app files. Keep that copy for the installed app.
async function keepSavedBible(names) {
  if ((await caches.keys()).includes(BIBLE_CACHE)) return;
  for (const name of names) {
    const cache = await caches.open(name);
    for (const request of await cache.keys()) {
      const path = new URL(typeof request === "string" ? request : request.url).pathname;
      if (!BIBLE_FILE.test(path)) continue;
      const target = await caches.open(BIBLE_CACHE);
      await target.put(path, await cache.match(request));
      return;
    }
  }
}

self.addEventListener("install", (event) => {
  if (!ENABLED) {
    event.waitUntil(self.skipWaiting());
    return;
  }
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    for (const file of PRECACHE) {
      let response = null;
      // Reuse unchanged hashed files from an earlier version to save data.
      if (file.startsWith("/assets/")) {
        response = await caches.match(file);
      }
      if (!response) {
        response = await fetch(new Request(file, { cache: "reload", credentials: "omit" }));
      }
      if (!response || !response.ok) throw new Error(`Could not cache ${file}`);
      await cache.put(file, response);
    }
    const keys = await caches.keys();
    // Activate the first offline-capable version immediately, including upgrades
    // from the earlier service worker that only handled notifications.
    if (!keys.some((name) => name.startsWith(PREFIX) && name !== CACHE)) {
      await self.skipWaiting();
    }
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    if (ENABLED) {
      const old = (await caches.keys())
        .filter((name) => (name.startsWith(PREFIX) && name !== CACHE) || name === "ccc-kjv-v1");
      if (old.length) await keepSavedBible(old).catch(() => {});
      await Promise.all(old.map((name) => caches.delete(name)));
    }
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") {
    event.waitUntil(self.skipWaiting());
  }
  if (ENABLED && event.data?.type === "RESTORE_STATIC") {
    event.waitUntil((async () => {
      let ok = true;
      try {
        const cache = await caches.open(CACHE);
        for (const file of PRECACHE) {
          if (await cache.match(file)) continue;
          const response = await fetch(new Request(file, { cache: "reload", credentials: "omit" }));
          if (!response.ok) throw new Error("Could not restore offline files");
          await cache.put(file, response);
        }
      } catch {
        ok = false;
      }
      event.ports?.[0]?.postMessage({ ok });
    })());
  }
});

function excluded(url) {
  return url.pathname.startsWith("/api/") ||
    url.pathname === "/daily-commit" ||
    url.pathname.startsWith("/daily-commit/") ||
    url.pathname.startsWith("/media/") ||
    url.pathname.startsWith("/__/") ||
    url.pathname.startsWith("/.well-known/") ||
    url.pathname === "/health" ||
    url.pathname === "/sw.js";
}

async function cachedShell() {
  const cache = await caches.open(CACHE);
  return cache.match("/index.html");
}

async function navigation() {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    let response;
    try {
      // Fetch the public app shell without sending credentials.
      response = await fetch("/index.html", { cache: "no-cache", credentials: "omit", signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) throw new Error("App shell unavailable");
    const cache = await caches.open(CACHE);
    const cached = await cache.match("/index.html");
    if (cached) {
      const [freshText, cachedText] = await Promise.all([response.clone().text(), cached.text()]);
      if (freshText !== cachedText) {
        self.registration.update().catch(() => {});
      }
    }
    // Online navigation always receives the latest deployed app.
    return response;
  } catch {
    const cached = await cachedShell();
    if (cached) return cached;
    return new Response(
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="5"><title>CCC Meiran Central Parish</title></head><body><main><h1>CCC Meiran Central Parish</h1><p role="status">Connecting...</p></main></body></html>',
      { status: 503, headers: { "content-type": "text/html; charset=utf-8" } }
    );
  }
}

async function staticFile(request, url) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(url.pathname);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok && response.type === "basic") await cache.put(url.pathname, response.clone());
  return response;
}

self.addEventListener("fetch", (event) => {
  if (!ENABLED) return;
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || excluded(url)) return;
  if (request.headers.has("authorization") || request.headers.has("range")) return;

  if (request.mode === "navigate") {
    event.respondWith(navigation());
    return;
  }
  if (url.search || !ALLOWED.has(url.pathname)) return;
  event.respondWith(staticFile(request, url));
});

self.addEventListener("push", (event) => {
  let payload = { title: "CCC Meiran Central Parish", body: "You have a new parish update." };
  try {
    payload = { ...payload, ...event.data.json() };
  } catch {
    // Keep the default text when the payload is not JSON.
  }
  event.waitUntil(self.registration.showNotification(payload.title, { body: payload.body, icon: "/icon-192.png" }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow("/"));
});
