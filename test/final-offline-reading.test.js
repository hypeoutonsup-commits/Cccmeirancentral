import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-reading-"));
const data = new Map();
const local = new Map();
let client;
let requests = [];
let serverUp = true;

const posts = (prefix, count, category = "general") => Array.from({ length: count }, (_, i) => ({
  id: `${prefix}-${i}`,
  title: `${prefix} title ${i}`,
  body: `Saved ${prefix} text ${i}`,
  category,
  status: "visible",
  media_type: category === "hymn" ? "audio" : "none",
  media_url: category === "hymn" ? "/media/audio/view" : "",
  created_at: new Date(Date.UTC(2026, 11, 28) - i * 60000).toISOString(),
  token: "should-not-be-saved",
}));

before(async () => {
  globalThis.indexedDB = {};
  globalThis.window = new EventTarget();
  // Offline features work only in the installed app.
  window.matchMedia = (query) => ({ matches: query === "(display-mode: standalone)" });
  globalThis.localStorage = {
    getItem: (key) => local.has(key) ? local.get(key) : null,
    setItem: (key, value) => local.set(key, String(value)),
    removeItem: (key) => local.delete(key),
  };
  globalThis.__readingStore = data;
  globalThis.__readingApi = async (url) => {
    requests.push(url);
    const parsed = new URL(url, "http://localhost");
    if (parsed.pathname === "/api/posts") {
      const category = parsed.searchParams.get("category") || "general";
      const all = posts(category, 60, category);
      const before = parsed.searchParams.get("before");
      const remaining = before ? all.filter((item) => item.created_at < before) : all;
      const page = remaining.slice(0, 20);
      return { posts: page, next_before: page.length === 20 ? page.at(-1).created_at : null };
    }
    if (parsed.pathname === "/api/worldwide/documents") {
      const result = { documents: [{ id: "doc1", title: "Document one", summary: "Document summary", kind: "text", readable: true }] };
      await client.captureReading("member", url, "GET", result);
      return result;
    }
    if (parsed.pathname === "/api/worldwide/documents/doc1") {
      const result = { document: { id: "doc1", title: "Document one", body_text: "Full document text", kind: "text" } };
      await client.captureReading("member", url, "GET", result);
      return result;
    }
    if (parsed.pathname.startsWith("/api/worldwide/")) {
      const result = { body: "Celestial saved page" };
      await client.captureReading("member", url, "GET", result);
      return result;
    }
    const result = { events: [], announcements: [], items: [] };
    await client.captureReading("member", url, "GET", result);
    return result;
  };

  const outfile = path.join(dir, "client.cjs");
  await build({
    stdin: {
      contents: `
        export * from "./src/offline/content.js";
        export * from "./src/offline/state.js";
        export * from "./src/offline/routes.js";
        export * from "./src/offline/storage.js";
        export { saveLesson } from "./src/offline/lessons.js";
      `,
      resolveDir: root,
    },
    outfile,
    bundle: true,
    platform: "node",
    format: "cjs",
    logLevel: "silent",
    plugins: [{
      name: "mocks",
      setup(b) {
        b.onResolve({ filter: /(^|\/)apiClient$/ }, () => ({ path: "api", namespace: "mock" }));
        b.onResolve({ filter: /^\.\/storage$/ }, () => ({ path: "storage", namespace: "mock" }));
        b.onLoad({ filter: /.*/, namespace: "mock" }, (args) => {
          if (args.path === "api") return { contents: "export const api = (...args) => globalThis.__readingApi(...args);" };
          return {
            contents: `
              const d = globalThis.__readingStore;
              export async function readData(k, fallback = null) { return d.has(k) ? structuredClone(d.get(k)) : fallback; }
              export async function writeData(k, v) { d.set(k, structuredClone(v)); }
              export async function updateData(k, fallback, fn) { const v = fn(d.has(k) ? structuredClone(d.get(k)) : fallback); d.set(k, structuredClone(v)); return v; }
              export async function removeData(fn) { for (const k of [...d.keys()]) if (fn(k)) d.delete(k); }
              export async function listData(fn = () => true) { return [...d].filter(([k]) => fn(k)).map(([key, value]) => ({ key, value: structuredClone(value) })); }
            `,
          };
        });
      },
    }],
  });
  const { createRequire } = await import("node:module");
  client = createRequire(import.meta.url)(outfile);
});

after(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

test("offline reading saves the latest 50 items per feed and opened content without media", async () => {
  requests = [];
  const result = await client.refreshReading("member");
  assert.equal(result.failed, 0);
  for (const feed of ["community", "hymns", "messages"]) {
    const saved = await client.readReading("member", `feed:${feed}`);
    assert.equal(saved.items.length, 50, feed);
  }
  await client.captureReading("member", "/api/posts/older", "GET", {
    post: { id: "older", title: "Older opened post", body: "Opened earlier", status: "visible" },
    replies: [{ body: "Private reply" }],
  });
  assert.equal((await client.readReading("member", "opened:post:older")).item.title, "Older opened post");
  assert.equal((await client.readReading("member", "opened:document:doc1")).item.body_text, "Full document text");
  assert.equal((await client.readReading("member", "page:/worldwide/about")).item.body, "Celestial saved page");
  assert.equal(await client.readReading("other", "feed:community"), null);

  const stored = JSON.stringify([...data]);
  assert.doesNotMatch(stored, /should-not-be-saved|Private reply|\/media\/audio/);
  assert.equal(requests.some((url) => url.startsWith("/media/") || url.includes("/api/worldwide/file/")), false);

  const source = fs.readFileSync(path.join(root, "src/pages/SavedContentPage.jsx"), "utf8");
  assert.match(source, /Showing saved content, last updated/);
  assert.match(source, /Saved content is read-only/);
  assert.doesNotMatch(source, /method:\s*["'](POST|PUT|DELETE)|<audio|<video|<iframe/);
  assert.equal(client.offlineRoute("/community"), "saved");
  assert.equal(client.offlineRoute("/worldwide/about"), "saved");
});

test("offline search covers saved content and lessons and excludes people", async () => {
  await client.saveLesson("member", "constitution", { day: 1, title: "Lesson about grace", body: "Grace lesson" });
  const found = await client.searchSavedContent("member", "Saved hymn");
  assert.ok(found.hymns.length > 0);
  assert.deepEqual(found.people, []);
  const lessons = await client.searchSavedContent("member", "grace");
  assert.equal(lessons.lessons.length, 1);
  const other = await client.searchSavedContent("other", "Saved");
  assert.equal(Object.values(other).flat().length, 0);
});

test("online-only pages and admin routes are identified while offline", () => {
  for (const route of ["/donate", "/premium", "/contests", "/payments"]) {
    assert.equal(client.offlineRoute(route), "online-only", route);
  }
  assert.equal(client.offlineRoute("/admin"), "admin");
  assert.equal(client.offlineRoute("/admin/settings"), "admin");
  assert.equal(client.offlineRoute("/bible"), "available");
  const app = fs.readFileSync(path.join(root, "src/App.jsx"), "utf8");
  assert.match(app, /Admin tools need internet/);
  const saved = fs.readFileSync(path.join(root, "src/pages/SavedContentPage.jsx"), "utf8");
  assert.match(saved, /This needs internet to show correct information/);
  const more = fs.readFileSync(path.join(root, "src/pages/MorePage.jsx"), "utf8");
  assert.match(more, /online && isAdmin && <Link to="\/admin"/);
  const auth = fs.readFileSync(path.join(root, "src/context/AuthContext.jsx"), "utf8");
  assert.match(auth, /const isAdmin = online &&/);
});

test("a failed server ping marks the device offline and a successful ping restores it", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => {
    if (!serverUp) throw new TypeError("Failed to fetch");
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  try {
    serverUp = false;
    assert.equal(await client.pingServer(), false);
    assert.equal(client.isOffline(), true);
    serverUp = true;
    assert.equal(await client.pingServer(), true);
    assert.equal(client.isOffline(), false);
  } finally {
    globalThis.fetch = original;
  }
});

test("admin and payment responses are never stored as offline reading", async () => {
  const before = JSON.stringify([...data]);
  for (const url of ["/api/admin/members", "/api/admin", "/api/manual-payments/mine", "/api/me", "/api/prayers"]) {
    await client.captureReading("member", url, "GET", { body: "private", posts: [{ id: "x", body: "private" }] });
  }
  assert.equal(JSON.stringify([...data]), before);

  const listeners = new Map();
  const source = fs.readFileSync(path.join(root, "public/sw.js"), "utf8")
    .replaceAll("__CCC_VERSION__", "test")
    .replace("__CCC_PRECACHE__", JSON.stringify(["/index.html"]));
  vm.runInNewContext(source, {
    self: { location: { origin: "https://parish.test" }, addEventListener: (name, fn) => listeners.set(name, fn) },
    caches: { open() { throw new Error("Private request must not open a cache"); } },
    URL, Headers, Response,
  });
  for (const url of ["/api/admin", "/api/admin/members", "/api/admin/explanations", "/api/manual-payments/mine"]) {
    let handled = false;
    listeners.get("fetch")({
      request: { url: `https://parish.test${url}`, method: "GET", mode: "cors", headers: new Headers() },
      respondWith() { handled = true; },
    });
    assert.equal(handled, false, url);
  }
});

test("reading cache is capped and clearing keeps unsynced member progress", async () => {
  await client.captureReading("member", "/api/posts/large", "GET", {
    post: { id: "large", body: "x".repeat(client.READING_LIMIT_BYTES + 100), status: "visible" },
  });
  const reading = [...data].filter(([key]) => key.startsWith("reading:"));
  assert.ok(reading.reduce((sum, [, value]) => sum + client.byteSize(value), 0) <= client.READING_LIMIT_BYTES);

  data.set("queue:member", [{ id: "pending" }]);
  data.set("game-progress:member", { levels: [1] });
  data.set("game-pack:member", { questions: [] });
  await client.clearOfflineContent("member");
  assert.equal([...data.keys()].some((key) => key.startsWith("reading:") || key.startsWith("lessons:") || key.startsWith("game-pack:")), false);
  assert.equal(data.get("queue:member").length, 1);
  assert.equal(data.get("game-progress:member").levels.length, 1);

  await client.captureReading("member", "/api/worldwide/facts", "GET", { body: "Not saved until refresh" });
  assert.equal(await client.readReading("member", "page:/worldwide/facts"), null);
  await client.refreshReading("member", { manual: true });
  assert.equal((await client.readReading("member", "feed:community")).items.length, 50);
});
