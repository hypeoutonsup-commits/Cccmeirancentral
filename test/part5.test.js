import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-part5-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";
process.env.WORLDWIDE_SKIP_FETCH = "1";

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb } = await import("../db.js");
const { calendarDate } = await import("../calendar.js");

setTestVerifier(async (token) => {
  if (!["master", "member", "other"].includes(token)) throw Object.assign(new Error("Invalid token"), { status: 401 });
  return { uid: token, email: `${token}@example.com`, name: token, picture: "" };
});

const server = http.createServer((req, res) => handleApi(req, res));
let base;
const DEVICE = "device-member-1";

async function request(method, url, { token = "member", body, pending = false, device = DEVICE } = {}) {
  const response = await fetch(base + url, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      "x-ccc-device": device,
      ...(pending ? { "x-ccc-offline-pending": "1" } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return {
    status: response.status,
    data: await response.json(),
    anchor: {
      server_time: response.headers.get("x-server-time"),
      signature: response.headers.get("x-daily-anchor"),
      device_time: response.headers.get("x-server-time"),
    },
  };
}

function memoryCaches() {
  const stores = new Map();
  const key = (request) => {
    const value = typeof request === "string" ? request : request.url;
    const url = new URL(value, "https://parish.test");
    return url.origin + url.pathname + url.search;
  };
  const open = async (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name);
    return {
      async put(request, response) { store.set(key(request), response.clone()); },
      async match(request) { return store.get(key(request))?.clone(); },
      async keys() { return [...store.keys()]; },
    };
  };
  return {
    stores,
    open,
    async keys() { return [...stores.keys()]; },
    async delete(name) { return stores.delete(name); },
    async match(request) {
      for (const name of stores.keys()) {
        const found = await (await open(name)).match(request);
        if (found) return found;
      }
      return undefined;
    },
  };
}

const bibleUrl = fs.readdirSync(path.join(root, "public")).find((name) => /^kjv-.*\.json\.gz$/.test(name));
const publicFiles = ["/index.html", "/assets/app.js", "/manifest.webmanifest", "/icon-192.png"];

function worker(caches, version = "one") {
  const listeners = new Map();
  const state = { offline: false, skipped: 0, claimed: 0, html: `<html>${version}</html>`, fetched: [] };
  const self = {
    location: { origin: "https://parish.test" },
    addEventListener(name, fn) { listeners.set(name, fn); },
    async skipWaiting() { state.skipped += 1; },
    clients: { async claim() { state.claimed += 1; }, async matchAll() { return []; } },
    registration: { async update() {} },
  };
  const fetchFile = async (input) => {
    const value = typeof input === "string" ? input : input.url;
    const url = new URL(value, "https://parish.test");
    state.fetched.push(url.pathname);
    if (state.offline) throw new TypeError("Failed to fetch");
    if (url.pathname === `/${bibleUrl}`) return new Response(fs.readFileSync(path.join(root, "public", bibleUrl)));
    if (url.pathname === "/index.html") return new Response(state.html, { headers: { "content-type": "text/html" } });
    return new Response(`content ${url.pathname}`);
  };
  class LocalRequest extends Request {
    constructor(input, init) {
      super(typeof input === "string" ? new URL(input, "https://parish.test") : input, init);
    }
  }
  const source = fs.readFileSync(path.join(root, "public", "sw.js"), "utf8")
    .replaceAll("__CCC_VERSION__", version)
    .replace("__CCC_PRECACHE__", JSON.stringify(publicFiles));
  vm.runInNewContext(source, {
    self, caches, fetch: fetchFile, Request: LocalRequest, Response, URL, Headers,
    AbortController, setTimeout, clearTimeout, console,
  });
  async function dispatch(name, extra = {}) {
    const waits = [];
    let response;
    listeners.get(name)?.({
      ...extra,
      waitUntil(promise) { waits.push(promise); },
      respondWith(promise) { response = Promise.resolve(promise); },
    });
    await Promise.all(waits);
    return response ? await response : undefined;
  }
  return { state, dispatch, fetchFile };
}

function nav(pathname) {
  return { url: `https://parish.test${pathname}`, method: "GET", mode: "navigate", headers: new Headers() };
}
function get(pathname, headers = {}) {
  return { url: `https://parish.test${pathname}`, method: "GET", mode: "cors", headers: new Headers(headers) };
}

// Minimal IndexedDB implementation for testing the persistent queue.
function fakeIndexedDB() {
  const data = new Map();
  const db = {
    createObjectStore() {},
    transaction() {
      const tx = { oncomplete: null, onerror: null, onabort: null };
      let aborted = false;
      const operations = [];
      const schedule = (fn) => operations.push(fn);
      tx.objectStore = () => ({
        get(key) {
          const req = {};
          schedule(() => { req.result = structuredClone(data.get(key)); req.onsuccess?.(); });
          return req;
        },
        put(value, key) { data.set(key, structuredClone(value)); },
        openCursor() {
          const req = {};
          schedule(() => {
            const keys = [...data.keys()];
            let index = 0;
            const next = () => {
              if (index >= keys.length) { req.result = null; req.onsuccess?.(); return; }
              const key = keys[index++];
              req.result = { key, delete() { data.delete(key); }, continue() { schedule(next); } };
              req.onsuccess?.();
            };
            next();
          });
          return req;
        },
      });
      tx.abort = () => { aborted = true; };
      setTimeout(() => {
        while (operations.length && !aborted) operations.shift()();
        if (aborted) tx.onabort?.();
        else tx.oncomplete?.();
      }, 0);
      return tx;
    },
  };
  return {
    data,
    open() {
      const req = {};
      setTimeout(() => {
        req.result = db;
        req.onupgradeneeded?.();
        req.onsuccess?.();
      }, 0);
      return req;
    },
  };
}

let client;
const local = new Map();

before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const token of ["master", "member", "other"]) await request("GET", "/api/me", { token });

  globalThis.indexedDB = fakeIndexedDB();
  globalThis.localStorage = {
    getItem: (key) => local.has(key) ? local.get(key) : null,
    setItem: (key, value) => local.set(key, String(value)),
    removeItem: (key) => local.delete(key),
  };
  globalThis.window = new EventTarget();
  // Offline features work only in the installed app.
  window.matchMedia = (query) => ({ matches: query === "(display-mode: standalone)" });
  globalThis.__part5Api = async (url, options = {}) => {
    const result = await request(options.method || "GET", url, { body: options.body, pending: local.get("ccc-pending-member") === "1" });
    if (result.status >= 400) throw new Error(result.data.error);
    return result.data;
  };
  const outfile = path.join(dir, "client.mjs");
  await build({
    stdin: {
      contents: `
        export * from "./src/offline/daily.js";
        export * from "./src/offline/state.js";
        export * from "./src/offline/lessons.js";
      `,
      resolveDir: root,
    },
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    logLevel: "silent",
    plugins: [{
      name: "mock-api",
      setup(b) {
        b.onResolve({ filter: /apiClient$/ }, () => ({ path: "api", namespace: "mock" }));
        b.onLoad({ filter: /.*/, namespace: "mock" }, () => ({
          contents: "export const api = (...args) => globalThis.__part5Api(...args);",
        }));
      },
    }],
  });
  client = await import(pathToFileURL(outfile).href);
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(dir, { recursive: true, force: true });
});

test("manifest and service worker cache the app shell and activate updates on request", async () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "public", "manifest.webmanifest"), "utf8"));
  assert.equal(manifest.name, "CCC Meiran Central Parish");
  assert.ok(manifest.short_name);
  assert.equal(manifest.start_url, "/");
  assert.equal(manifest.display, "standalone");
  assert.ok(manifest.theme_color);
  for (const icon of manifest.icons) {
    const image = fs.readFileSync(path.join(root, "public", icon.src.slice(1)));
    assert.equal(`${image.readUInt32BE(16)}x${image.readUInt32BE(20)}`, icon.sizes);
    assert.ok(image.length > 10000, "icon is made from the church logo");
  }

  const caches = memoryCaches();
  const first = worker(caches, "one");
  await first.dispatch("install");
  await first.dispatch("activate");
  assert.deepEqual(await caches.keys(), ["ccc-shell-one"]);
  assert.equal(first.state.skipped, 1);

  const second = worker(caches, "two");
  await second.dispatch("install");
  assert.equal(second.state.skipped, 0, "an update waits for the member to refresh");
  assert.deepEqual((await caches.keys()).sort(), ["ccc-shell-one", "ccc-shell-two"]);

  // Online navigation receives the newest deployed shell even before activation.
  const fresh = await first.dispatch("fetch", { request: nav("/") });
  assert.equal(await fresh.text(), "<html>one</html>");
  first.state.html = "<html>two</html>";
  assert.equal(await (await first.dispatch("fetch", { request: nav("/daily") })).text(), "<html>two</html>");

  await second.dispatch("message", { data: { type: "SKIP_WAITING" } });
  assert.equal(second.state.skipped, 1);
  await second.dispatch("activate");
  assert.deepEqual(await caches.keys(), ["ccc-shell-two"]);

  second.state.offline = true;
  for (const page of ["/", "/daily", "/admin", "/donate", "/community"]) {
    const response = await second.dispatch("fetch", { request: nav(page) });
    assert.equal(await response.text(), "<html>two</html>");
  }
  const component = fs.readFileSync(path.join(root, "src", "components", "OfflineStatus.jsx"), "utf8");
  assert.match(component, /Update available\. Tap to refresh/);
  assert.doesNotMatch(component, /You are offline/);
});

test("service worker never caches private data, admin pages, payments, or tokens", async () => {
  const caches = memoryCaches();
  const sw = worker(caches, "private");
  await sw.dispatch("install");
  await sw.dispatch("activate");
  const privatePaths = [
    "/api/me", "/api/profile", "/api/admin/members", "/api/admin/daily-commits",
    "/api/manual-payments/mine?type=Premium", "/api/manual-payments/accounts",
    "/daily-commit/status", "/daily-commit/offline", "/daily-commit/sync",
    "/media/post/view", "/__/auth/handler", "/api/constitution/1",
  ];
  for (const pathname of privatePaths) {
    assert.equal(await sw.dispatch("fetch", { request: get(pathname) }), undefined, pathname);
    assert.equal(await sw.dispatch("fetch", { request: get(pathname, { authorization: "Bearer secret" }) }), undefined, pathname);
  }
  await sw.dispatch("fetch", { request: nav("/admin") });
  await sw.dispatch("fetch", { request: nav("/premium") });
  await sw.dispatch("fetch", { request: get("/index.html", { authorization: "Bearer secret" }) });
  const stored = [...caches.stores.values()].flatMap((store) => [...store.keys()]);
  assert.deepEqual(stored.map((url) => new URL(url).pathname).sort(), [...publicFiles].sort());
  for (const store of caches.stores.values()) {
    for (const response of store.values()) {
      assert.equal(response.headers.get("authorization"), null);
    }
  }
});

test("Bible search works offline from the cached KJV", async () => {
  const caches = memoryCaches();
  const sw = worker(caches, "bible");
  await sw.dispatch("install");
  await sw.dispatch("activate");
  await (await caches.open("ccc-bible")).put(`/${bibleUrl}`, await sw.fetchFile(`/${bibleUrl}`));
  sw.state.offline = true;
  const originalFetch = globalThis.fetch;
  globalThis.caches = caches;
  globalThis.fetch = async () => { throw new TypeError("Failed to fetch"); };
  try {
    const bible = await import(`../src/bible.js?offline=${Date.now()}`);
    const data = await bible.loadBible();
    assert.equal(bible.searchBible(data, "John 3:16")[0].title, "John 3:16");
    assert.equal(bible.searchBible(data, "Psalm 23:1-3")[0].title, "Psalm 23:1-3");
    assert.ok(bible.searchBible(data, "only begotten").length > 0);
    const cached = await caches.match(bible.BIBLE_URL);
    assert.ok(cached);
  } finally {
    globalThis.fetch = originalFetch;
    delete globalThis.caches;
  }
});

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const iso = (value) => new Date(value).toISOString();

function anchorAt(userId, time) {
  const db = getDb();
  let row = db.prepare("SELECT key FROM offline_anchor_keys WHERE id = 1").get();
  if (!row) throw new Error("No anchor key");
  const server_time = iso(time);
  return {
    server_time,
    device_time: server_time,
    signature: crypto.createHmac("sha256", row.key).update(`${userId}:${server_time}`).digest("base64url"),
  };
}

function commitAt(time, anchor, extra = {}) {
  return {
    id: crypto.randomUUID(),
    device_time: iso(time),
    claimed_time: iso(time),
    anchor,
    highest_device_time: iso(time),
    tampered: false,
    ...extra,
  };
}

async function sync(commits, token = "member") {
  return request("POST", "/daily-commit/sync", {
    token,
    pending: true,
    body: { commits, device_time: iso(Date.now()) },
  });
}

test("server provides 30 days of daily verses and explanations", async () => {
  const result = await request("GET", "/daily-commit/offline");
  assert.equal(result.status, 200);
  assert.equal(result.data.days.length, 30);
  assert.equal(result.data.days[0].date, calendarDate(new Date()));
  assert.equal(new Set(result.data.days.map((day) => day.date)).size, 30);
  for (const day of result.data.days) {
    assert.ok(day.reference && day.text && day.explanation);
  }
  assert.equal((await request("GET", "/daily-commit/offline", { token: null })).status, 401);
});

test("offline sync rejects future, previously online, duplicate, tampered, and inconsistent commits", async () => {
  const db = getDb();
  const now = Date.now();
  const start = now - 10 * DAY;
  const anchor = anchorAt("member", start);
  db.prepare("UPDATE users SET last_seen_at = ? WHERE id = 'member'").run(iso(start));

  const future = commitAt(now + 2 * HOUR, anchor);
  const tampered = commitAt(start + DAY, anchor, { tampered: true });
  const backwards = commitAt(start + 2 * DAY, anchor, { highest_device_time: iso(start + 3 * DAY) });
  const inconsistent = commitAt(start + 3 * DAY, anchor, { claimed_time: iso(start + 4 * DAY) });
  const forged = commitAt(start + 4 * DAY, { ...anchor, signature: "forged" });
  const valid = commitAt(start + 5 * DAY, anchor);
  const duplicate = commitAt(start + 5 * DAY + 1000, anchor);

  // Reconnecting requests must preserve the time the member was last online before going offline.
  await request("GET", "/api/me", { pending: true });
  const seen = db.prepare("SELECT last_seen_at FROM users WHERE id = 'member'").get().last_seen_at;
  assert.ok(Date.parse(seen) >= now);

  const result = await sync([future, tampered, backwards, inconsistent, forged, valid, duplicate]);
  assert.equal(result.status, 200, JSON.stringify(result.data));
  const byId = Object.fromEntries(result.data.results.map((item) => [item.id, item]));
  assert.match(byId[future.id].reason, /future/);
  assert.match(byId[tampered.id].reason, /set back/);
  assert.match(byId[backwards.id].reason, /set back/);
  assert.match(byId[inconsistent.id].reason, /does not match/);
  assert.match(byId[forged.id].reason, /could not be verified/);
  assert.equal(byId[valid.id].status, "accepted");
  assert.equal(byId[valid.id].date, calendarDate(new Date(start + 5 * DAY)));
  assert.match(byId[duplicate.id].reason, /already made/);
  assert.equal(result.data.synced, 1);

  const retry = await sync([valid]);
  assert.equal(retry.data.results[0].status, "accepted");
  assert.equal(db.prepare("SELECT total_commits FROM users WHERE id = 'member'").get().total_commits, 1);

  // The member was online after this claimed commit.
  await request("GET", "/api/me");
  const earlier = commitAt(start + 6 * DAY, anchor);
  const rejected = await sync([earlier]);
  assert.equal(rejected.data.results[0].status, "rejected");
  assert.match(rejected.data.results[0].reason, /earlier than the last time you were online/);

  const admin = await request("GET", "/api/admin/daily-commits", { token: "master" });
  assert.equal(admin.status, 200);
  assert.ok(admin.data.commits.some((item) => item.source === "offline" && item.status === "accepted"));
  assert.equal((await request("GET", "/api/admin/daily-commits", { token: "member" })).status, 403);
});

test("valid offline commits are accepted after a long time and update the server streak", async () => {
  const db = getDb();
  const now = Date.now();
  const start = now - 120 * DAY;
  db.prepare("UPDATE users SET last_seen_at = ? WHERE id = 'other'").run(iso(start));
  const anchor = anchorAt("other", start);
  // Use midday in Lagos so consecutive entries are on consecutive calendar days.
  const firstDay = calendarDate(new Date(start + DAY));
  const noon = Date.parse(`${firstDay}T12:00:00+01:00`);
  const commits = [0, 1, 2].map((offset) => commitAt(noon + offset * DAY, anchor));
  const result = await sync(commits, "other");
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.synced, 3, JSON.stringify(result.data));
  assert.equal(result.data.status.streak_current, 3);
  assert.equal(result.data.status.total_commits, 3);
  const rows = db.prepare("SELECT source, status FROM daily_commits WHERE user_id = 'other'").all();
  assert.equal(rows.length, 3);
  assert.ok(rows.every((row) => row.source === "offline" && row.status === "accepted"));
});

test("local queue stores commits and clock changes, then syncs and clears accepted entries", async () => {
  const db = getDb();
  const uid = "member";
  db.prepare("UPDATE users SET last_seen_at = ? WHERE id = ?").run(iso(Date.now() - 2 * DAY), uid);
  const start = Date.now() - 2 * DAY;
  const anchor = anchorAt(uid, start);
  client.resetClock(start);
  client.recordServerTime(uid, anchor.server_time, anchor.signature, start);

  const content = await client.downloadDailyContent(uid);
  assert.equal(content.days.length, 30);
  // Downloading records the current server time on the server; restore the earlier time for this offline scenario.
  db.prepare("UPDATE users SET last_seen_at = ? WHERE id = ?").run(iso(start), uid);

  const time = Date.now() - DAY;
  const entry = await client.queueDailyCommit(uid, time);
  assert.equal(entry.tampered, false);
  assert.equal((await client.getQueue(uid)).length, 1);
  assert.equal(client.hasPending(uid), true);
  await assert.rejects(() => client.queueDailyCommit(uid, time + 1000), /already made/);

  const message = await client.syncDailyCommits(uid);
  assert.equal(message, "", "an accepted commit syncs silently");
  assert.equal((await client.getQueue(uid)).length, 0);
  assert.equal(client.hasPending(uid), false);

  const now = Date.now();
  client.observeClock(now + HOUR);
  const reversed = await client.queueDailyCommit(uid, now);
  assert.equal(reversed.tampered, true);
  const rejected = await client.syncDailyCommits(uid);
  assert.match(rejected, /A Daily Commit could not be counted because the date or time on this phone looked wrong/);
});

test("only opened lesson reading content is saved for offline reading", async () => {
  await client.saveLesson("member", "constitution", {
    day: 1, title: "First lesson", body: "Lesson text", key_points: "Key point",
    quiz: [{ question: "Secret question" }], token: "private-token",
  });
  const saved = await client.savedLessons("member", "constitution");
  assert.equal(saved.length, 1);
  assert.equal(saved[0].body, "Lesson text");
  assert.equal(saved[0].quiz, undefined);
  assert.equal(saved[0].token, undefined);
  assert.deepEqual(await client.savedLessons("other", "constitution"), []);
  await client.clearPersonalOfflineData("member");
  assert.deepEqual(await client.savedLessons("member", "constitution"), []);
});
