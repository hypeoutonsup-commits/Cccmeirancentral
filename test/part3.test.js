import { BIBLE_BOOKS, BIBLE_URL, parseBibleReference, referenceLabel, referenceLink, searchBible } from "../src/bible.js";
import { gunzipSync } from "node:zlib";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test, { after, before, beforeEach } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-part3-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";
process.env.WORLDWIDE_SKIP_FETCH = "1";

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb } = await import("../db.js");
const { seedWorldwide } = await import("../worldwide.js");
const { setDiscoveryFetcher } = await import("../discovery.js");
const { refreshMostLoved } = await import("../most-loved.js");
const { queueItems, nextPlayback, youtubePlayerVars } = await import("../play-queue.js");
const { CELESTIAL_ABOUT_URL, CELESTIAL_COURTESY, CELESTIAL_ABOUT_LINKS } = await import("../celestial-about.js");

const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const ALT = "Celestial Church of Christ logo: a rainbow arch with an eye, a crown and a cross";
const tokens = ["master", "member", "second", "third"];
setTestVerifier(async (token) => {
  if (!tokens.includes(token)) throw Object.assign(new Error("Invalid token"), { status: 401 });
  return { uid: token, email: `${token}@example.com`, name: token, picture: "" };
});
setDiscoveryFetcher(async () => Response.json({ author_name: "Channel", author_url: "https://www.youtube.com/@MeiranChurch" }));

const server = http.createServer((req, res) => handleApi(req, res));
let base;
async function request(method, url, { token, body } = {}) {
  const response = await fetch(base + url, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: await response.json() };
}

// A small renderer lets these tests exercise the React components and their effects
// without adding a browser dependency to the test suite.
const H = { current: null, contexts: new Map(), pending: [], dirty: false };
globalThis.__parishHooks = H;

function slot() {
  const instance = H.current;
  const index = instance.index++;
  if (!instance.hooks[index]) instance.hooks[index] = {};
  return instance.hooks[index];
}
const changed = (a, b) => !a || !b || a.length !== b.length || a.some((value, i) => !Object.is(value, b[i]));
H.useState = (initial) => {
  const s = slot();
  if (!s.initialized) {
    s.initialized = true;
    s.value = typeof initial === "function" ? initial() : initial;
    s.set = (value) => {
      const next = typeof value === "function" ? value(s.value) : value;
      if (!Object.is(next, s.value)) {
        s.value = next;
        H.dirty = true;
      }
    };
  }
  return [s.value, s.set];
};
H.useRef = (initial) => {
  const s = slot();
  if (!s.ref) s.ref = { current: initial };
  return s.ref;
};
H.useMemo = (fn, deps) => {
  const s = slot();
  if (!s.initialized || changed(s.deps, deps)) {
    s.initialized = true;
    s.deps = deps;
    s.value = fn();
  }
  return s.value;
};
H.useCallback = (fn, deps) => H.useMemo(() => fn, deps);
H.useEffect = (fn, deps) => {
  const s = slot();
  if (!s.initialized || changed(s.deps, deps)) {
    s.initialized = true;
    s.deps = deps;
    H.pending.push(s);
    s.next = fn;
  }
};
H.useContext = (context) => H.contexts.has(context) ? H.contexts.get(context) : context._currentValue;

const env = {
  pathname: "/",
  user: { uid: "member", displayName: "Member" },
  yt: [],
  blockYoutube: false,
  blockMedia: false,
};
globalThis.__parishEnv = env;
env.api = async (url, options = {}) => {
  const result = await request(options.method || "GET", url, { token: env.user?.uid, body: options.body });
  if (result.status >= 400) throw new Error(result.data.error || `Request failed: ${result.status}`);
  return result.data;
};

class Host {
  constructor(type) {
    this.type = type;
    this.props = {};
    this.children = [];
    this.attrs = {};
    this.style = {};
    this.isConnected = true;
  }
  replaceChildren(...children) { this.children = children; }
  remove() {
    this.isConnected = false;
    if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this);
  }
  getAttribute(name) { return this.attrs[name] ?? this.props[name] ?? null; }
  scrollIntoView() {}
  focus() {}
  querySelector() { return null; }
}
class Media extends Host {
  constructor(type) {
    super(type);
    this.paused = true;
    this.ended = false;
    this.currentTime = 0;
    this.duration = 30;
  }
  get src() { return this.attrs.src || ""; }
  set src(value) { this.attrs.src = value; }
  play() {
    if (env.blockMedia) return Promise.reject(Object.assign(new Error("Blocked"), { name: "NotAllowedError" }));
    this.paused = false;
    this.ended = false;
    this.props.onPlay?.({ currentTarget: this, target: this });
    return Promise.resolve();
  }
  pause() {
    if (!this.paused) {
      this.paused = true;
      this.props.onPause?.({ currentTarget: this, target: this });
    }
  }
}

let renderer = null;
function walk(nodes, visit) {
  for (const node of nodes) {
    if (node instanceof Host) {
      visit(node);
      walk(node.children, visit);
    }
  }
}
const textOf = (node) => {
  if (typeof node === "string") return node;
  if (node instanceof Host) return node.children.map(textOf).join("");
  return "";
};

const originalGlobals = new Map();
function setGlobal(name, value) {
  if (!originalGlobals.has(name)) originalGlobals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });
}
const timers = new Set();
const storage = new Map();
const windowObject = new EventTarget();
Object.assign(windowObject, {
  location: { origin: "http://localhost" },
  matchMedia: () => ({ matches: false }),
  setTimeout(fn, ms, ...args) {
    const timer = setTimeout(() => {
      timers.delete(timer);
      fn(...args);
    }, ms);
    timers.add(timer);
    return timer;
  },
  clearTimeout(timer) {
    clearTimeout(timer);
    timers.delete(timer);
  },
  setInterval() { return 0; },
  clearInterval() {},
});
setGlobal("window", windowObject);
setGlobal("sessionStorage", {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
});
setGlobal("HTMLMediaElement", Media);
setGlobal("document", {
  createElement(type) {
    const node = type === "audio" || type === "video" ? new Media(type) : new Host(type);
    return node;
  },
  querySelector() { return null; },
  querySelectorAll(selector) {
    const found = [];
    if (renderer) walk(renderer.tree, (node) => {
      if (selector.split(",").map((s) => s.trim()).includes(node.type)) found.push(node);
    });
    return found;
  },
  addEventListener() {},
  removeEventListener() {},
  head: { appendChild() {} },
});
windowObject.matchMedia = (query) => ({ matches: query.includes("min-width: 1024px") ? Boolean(env.desktop) : false, addEventListener() {}, removeEventListener() {} });
windowObject.YT = {
  Player: class {
    constructor(iframe, options) {
      this.iframe = iframe;
      this.options = options;
      this.src = iframe.src;
      this.title = iframe.title;
      this.playing = false;
      this.destroyed = false;
      env.yt.push(this);
      queueMicrotask(() => {
        if (!this.destroyed) options.events.onReady({ target: this });
      });
    }
    emit(data) { this.options.events.onStateChange({ target: this, data }); }
    playVideo() {
      if (env.blockYoutube) {
        queueMicrotask(() => this.options.events.onAutoplayBlocked({ target: this }));
        return;
      }
      this.playing = true;
      this.emit(1);
    }
    pauseVideo() {
      if (this.playing) {
        this.playing = false;
        this.emit(2);
      }
    }
    destroy() {
      this.destroyed = true;
      this.playing = false;
      this.iframe.remove();
    }
  },
};

let ui;
let React;

function mount(element) {
  renderer?.unmount();
  let instances = new Map();
  let hosts = new Map();
  const r = { tree: [] };

  function renderNode(node, id) {
    if (node === null || node === undefined || typeof node === "boolean") return [];
    if (Array.isArray(node)) return node.flatMap((child, index) => renderNode(child, `${id}.${child?.key ?? index}`));
    if (typeof node !== "object") return [String(node)];
    const { type, props } = node;
    const key = `${id}/${node.key ?? ""}`;

    if (type === React.Fragment) return renderNode(props.children, `${key}/fragment`);
    if (type && typeof type === "object" && type._context) {
      const context = type._context;
      const had = H.contexts.has(context);
      const previous = H.contexts.get(context);
      H.contexts.set(context, props.value);
      const result = renderNode(props.children, `${key}/context`);
      if (had) H.contexts.set(context, previous);
      else H.contexts.delete(context);
      return result;
    }
    const component = typeof type === "function" ? type
      : type && typeof type === "object" && type.render ? (p) => type.render(p, node.ref) : null;
    if (component) {
      const cid = `${key}/c:${type.name || type.displayName || "component"}`;
      let instance = instances.get(cid);
      if (!instance) {
        instance = { hooks: [] };
        instances.set(cid, instance);
      }
      seenInstances.add(cid);
      instance.index = 0;
      const previous = H.current;
      H.current = instance;
      let output;
      try {
        output = component(props);
      } finally {
        H.current = previous;
      }
      return renderNode(output, `${cid}/out`);
    }
    if (typeof type !== "string") throw new Error(`Unsupported element: ${String(type)}`);
    const hid = `${key}/h:${type}`;
    let host = hosts.get(hid);
    if (!host) {
      host = document.createElement(type);
      hosts.set(hid, host);
    }
    seenHosts.add(hid);
    host.props = props;
    if (props.children !== undefined) {
      host.children = renderNode(props.children, `${hid}/children`);
    } else if (!host.initialized) {
      host.children = [];
    }
    host.initialized = true;
    for (const child of host.children) if (child instanceof Host) child.parent = host;
    const ref = node.ref || props.ref;
    if (ref) refUpdates.push([host, ref]);
    return [host];
  }

  let seenInstances;
  let seenHosts;
  let refUpdates;
  function render() {
    H.dirty = false;
    seenInstances = new Set();
    seenHosts = new Set();
    refUpdates = [];
    r.tree = renderNode(element, "root");
    for (const [id, host] of hosts) {
      if (!seenHosts.has(id)) {
        host.isConnected = false;
        if (host.attachedRef) host.attachedRef.current = null;
        hosts.delete(id);
      }
    }
    for (const [id, instance] of instances) {
      if (!seenInstances.has(id)) {
        for (const hook of instance.hooks) {
          if (typeof hook.cleanup === "function") hook.cleanup();
          hook.cleanup = null;
        }
        instances.delete(id);
      }
    }
    for (const [host, ref] of refUpdates) {
      if (typeof ref === "function") ref(host);
      else {
        ref.current = host;
        host.attachedRef = ref;
      }
    }
    const pending = H.pending.splice(0).filter((s) => [...instances.values()].some((instance) => instance.hooks.includes(s)));
    for (const s of pending) {
      if (typeof s.cleanup === "function") s.cleanup();
      s.cleanup = null;
    }
    for (const s of pending) s.cleanup = s.next();
  }

  r.flush = async () => {
    for (let i = 0; i < 12; i += 1) {
      if (H.dirty) render();
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    if (H.dirty) render();
  };
  r.find = (predicate) => {
    const found = [];
    walk(r.tree, (node) => { if (predicate(node)) found.push(node); });
    return found;
  };
  r.text = () => r.tree.map(textOf).join(" ");
  r.button = (label) => {
    const found = r.find((node) => (node.type === "button" || node.type === "a") &&
      (node.props["aria-label"] === label || textOf(node).trim() === label));
    assert.ok(found.length, `Missing control: ${label}\n${r.text()}`);
    return found[0];
  };
  r.click = async (label) => {
    const button = r.button(label);
    await button.props.onClick({ currentTarget: button, target: button, preventDefault() {} });
    await r.flush();
  };
  r.unmount = () => {
    for (const instance of instances.values()) {
      for (const hook of instance.hooks) if (typeof hook.cleanup === "function") hook.cleanup();
    }
    instances = new Map();
    hosts = new Map();
    H.pending = [];
    if (renderer === r) renderer = null;
  };
  renderer = r;
  render();
  return r;
}

before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const token of tokens) {
    await request("GET", "/api/me", { token });
    getDb().prepare("UPDATE users SET terms_accepted_at = ? WHERE id = ?").run(new Date().toISOString(), token);
  }

  const mocks = {
    react: `
      import React from "react";
      export default React;
      export const { createElement, createContext, Fragment, Children, forwardRef, memo } = React;
      const h = globalThis.__parishHooks;
      export const useState = (...a) => h.useState(...a);
      export const useRef = (...a) => h.useRef(...a);
      export const useMemo = (...a) => h.useMemo(...a);
      export const useCallback = (...a) => h.useCallback(...a);
      export const useEffect = (...a) => h.useEffect(...a);
      export const useContext = (...a) => h.useContext(...a);
      export const useId = () => h.useMemo(() => "id" + Math.random().toString(36).slice(2), []);
      export const useLayoutEffect = (...a) => h.useEffect(...a);
    `,
    auth: `
      export const AuthProvider = ({ children }) => children;
      export const useAuth = () => ({ user: globalThis.__parishEnv.user, me: { id: "member", display_name: "Member", premium: Boolean(globalThis.__parishEnv.premium), premium_until: globalThis.__parishEnv.premium ? "2099-01-01T00:00:00.000Z" : null }, refreshMe: async () => {}, loading: false, isMaster: false, can: () => false });
    `,
    api: `
      export const api = (...args) => globalThis.__parishEnv.api(...args);
      export const connectionError = () => Object.assign(new Error("Connection"), { connection: true });
      export const runAction = (key, attempt) => attempt();
      export const timeLabel = () => "";
      export const initials = (name) => String(name || "").slice(0, 1);
    `,
    router: `
      import React from "react";
      const env = globalThis.__parishEnv;
      export const BrowserRouter = ({ children }) => children;
      export const useLocation = () => ({ pathname: env.pathname, search: "" });
      export const useSearchParams = () => [globalThis.__parishEnv.params || (globalThis.__parishEnv.params = new URLSearchParams()), (next) => { globalThis.__parishEnv.params = new URLSearchParams(next); }];
      export const useNavigate = () => (to) => { env.pathname = to; };
      export const Link = ({ to, children, ...props }) => React.createElement("a", { ...props, href: to }, children);
      export const NavLink = Link;
      export const Navigate = ({ to }) => React.createElement("div", { "data-redirect": to });
      export const Route = () => null;
      export function Routes({ children }) {
        const routes = React.Children.toArray(children);
        const match = routes.find(({ props }) => props.path === env.pathname ||
          (props.path.endsWith("/*") && env.pathname.startsWith(props.path.slice(0, -1))) ||
          (props.path.endsWith("/:slug") && env.pathname.startsWith(props.path.slice(0, -5)) &&
            !env.pathname.slice(props.path.length - 5).includes("/")));
        return match ? match.props.element : null;
      }
    `,
    empty: `export default function Empty() { return null; }`,
  };

  const outfile = path.join(dir, "ui.mjs");
  await build({
    stdin: {
      contents: `
        export { default as React } from "react";
        export { default as App } from "./src/App.jsx";
        export { default as HomePage } from "./src/pages/HomePage.jsx";
        export { default as HymnsPage } from "./src/components/HymnsPage.jsx";
        export { default as GlobalSearch } from "./src/components/GlobalSearch.jsx";
        export { default as ExplainVerse } from "./src/components/ExplainVerse.jsx";
        export { default as DailyCommitPage } from "./src/pages/DailyCommitPage.jsx";
        export { default as BiblePage } from "./src/pages/BiblePage.jsx";
        export { default as ManualPayment } from "./src/components/ManualPayment.jsx";
        export { default as PremiumPage } from "./src/pages/PremiumPage.jsx";
        export { default as ProfilePage } from "./src/pages/ProfilePage.jsx";
        export { default as SponsorOverlay } from "./src/components/SponsorOverlay.jsx";
        export { default as BecomeSponsorPage, AdminSponsorshipPage } from "./src/pages/BecomeSponsorPage.jsx";
        export { default as MorePage } from "./src/pages/MorePage.jsx";
        export { default as AdminSponsors } from "./src/components/AdminSponsors.jsx";
        export { default as HeaderLogo } from "./src/components/HeaderLogo.jsx";
        export { default as CelestialAboutContent } from "./src/components/CelestialAboutContent.jsx";
        export { default as PostCard } from "./src/components/PostCard.jsx";
        export { default as YouTubePlayer } from "./src/components/YouTubePlayer.jsx";
        export { PlayerProvider, MediaBlock, usePlaylist, usePlayer, RepeatButton } from "./src/components/SharedPlayer.jsx";
      `,
      resolveDir: root,
      loader: "jsx",
    },
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    jsx: "automatic",
    logLevel: "silent",
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env": "{}" },
    banner: { js: `import { createRequire as __createRequire } from "node:module"; const require = __createRequire(${JSON.stringify(path.join(root, "package.json"))});` },
    plugins: [{
      name: "test-mocks",
      setup(b) {
        b.onResolve({ filter: /.*/ }, (args) => {
          const fromSource = args.importer.startsWith(path.join(root, "src") + path.sep);
          if (!fromSource) return undefined;
          if (args.path === "react") return { path: "react", namespace: "mock" };
          if (args.path === "react-router-dom") return { path: "router", namespace: "mock" };
          if (!args.path.startsWith(".")) return undefined;
          const resolved = path.resolve(path.dirname(args.importer), args.path).replace(/\.(jsx?|js)$/, "");
          if (resolved === path.join(root, "src/context/AuthContext")) return { path: "auth", namespace: "mock" };
          if (resolved === path.join(root, "src/apiClient")) return { path: "api", namespace: "mock" };
          if (args.importer === path.join(root, "src/App.jsx")) {
            if (args.path.startsWith("./pages/")) return { path: args.path, namespace: "page" };
            if (["./components/GlobalSearch", "./components/LoginGate"].includes(args.path)) return { path: "empty", namespace: "mock" };
          }
          return undefined;
        });
        b.onLoad({ filter: /.*/, namespace: "mock" }, (args) => ({
          contents: mocks[args.path], loader: "js", resolveDir: root,
        }));
        b.onLoad({ filter: /.*/, namespace: "page" }, (args) => ({
          contents: `
            import React from "react";
            const make = (name) => function Page() { return React.createElement("div", { "data-page": name }, name); };
            export default make(${JSON.stringify(args.path)});
            export const WorldwideHome = make("WorldwideHome");
            export const DocumentsPage = make("DocumentsPage");
            export const DocumentReader = make("DocumentReader");
            export const FactsPage = make("FactsPage");
            export const CelestialAbout = make("CelestialAbout");
            export const CelestialAboutSection = make("CelestialAboutSection");
            export const TermsPage = make("TermsPage");
            export const GuidelinesPage = make("GuidelinesPage");
            export const PrivacyPage = make("PrivacyPage");
            export const DeleteAccountPage = make("DeleteAccountPage");
          `,
          loader: "js", resolveDir: root,
        }));
      },
    }],
  });
  ui = await import(pathToFileURL(outfile).href);
  React = ui.React;
});

beforeEach(() => {
  renderer?.unmount();
  storage.clear();
  env.pathname = "/";
  env.params = new URLSearchParams();
  env.premium = false;
  env.desktop = false;
  env.user = { uid: "member", displayName: "Member" };
  env.yt = [];
  env.blockYoutube = false;
  env.blockMedia = false;
});

after(async () => {
  renderer?.unmount();
  for (const timer of timers) clearTimeout(timer);
  await new Promise((resolve) => server.close(resolve));
  for (const [name, descriptor] of originalGlobals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  }
  delete globalThis.__parishHooks;
  delete globalThis.__parishEnv;
  fs.rmSync(dir, { recursive: true, force: true });
});

const h = (...args) => React.createElement(...args);

const bibleBytes = fs.readFileSync(path.join(root, "public", BIBLE_URL));
const bible = JSON.parse(gunzipSync(bibleBytes).toString("utf8"));
const originalFetch = globalThis.fetch;
setGlobal("fetch", async (url, options) => {
  if (url === BIBLE_URL) return new Response(bibleBytes, { status: 200 });
  return originalFetch(url, options);
});

setGlobal("requestAnimationFrame", (fn) => setTimeout(fn, 0));

const settle = async (r, ms = 450) => {
  await new Promise((resolve) => setTimeout(resolve, ms));
  await r.flush();
};

const field = (r, label) => {
  const labels = r.find((n) => n.type === "label" && textOf(n).trim().startsWith(label));
  assert.ok(labels.length, `Missing field ${label}\n${r.text()}`);
  const htmlFor = labels[0].props.htmlFor;
  const control = r.find((n) => n.props.id === htmlFor)[0];
  assert.ok(control, label);
  return control;
};

test("Home updates streak wording and empty news while keeping Daily Commit and quick buttons", async () => {
  const original = env.api;
  let streak = 0;
  env.api = async (url, options) => {
    if (url === "/daily-commit/status") return { streak_current: streak, can_commit: true };
    if (url.startsWith("/api/news")) return { items: [], total: 0 };
    return original(url, options);
  };
  try {
    let r = mount(h(ui.PlayerProvider, null, h(ui.HomePage)));
    await r.flush();
    assert.match(r.text(), /Start your streak today/);
    assert.doesNotMatch(r.text(), /Streak: 0/);
    assert.match(r.text(), /Nothing new yet\. See what's happening in Community\./);
    assert.equal(r.find((n) => n.type === "h2" && textOf(n) === "News feed").length, 0);
    const text = r.text();
    assert.ok(text.indexOf("Daily Commit") < text.indexOf("Give"));
    for (const [label, href] of [["Give", "/donate"], ["Hymns", "/community?tab=Hymns"], ["Game", "/game"], ["Prayer", "/community?tab=Prayer"]]) {
      assert.equal(r.button(label).props.href, href);
    }
    streak = 3;
    r = mount(h(ui.PlayerProvider, null, h(ui.HomePage)));
    await r.flush();
    assert.match(r.text(), /3-day streak/);
  } finally {
    env.api = original;
  }
});

test("Hymns page has no search box and global search still finds playable hymns", async () => {
  const db = getDb();
  db.prepare(`INSERT INTO posts (id, author_id, author_name, category, title, body, media_type, media_url, status, created_at)
    VALUES ('part3-hymn', 'master', 'Master', 'hymn', 'Amazing Grace', 'A beloved hymn', 'audio', 'local', 'visible', ?)`).run(new Date().toISOString());
  const r = mount(h(ui.PlayerProvider, null, h(ui.HymnsPage)));
  await r.flush();
  assert.match(r.text(), /Amazing Grace/);
  assert.equal(r.find((n) => n.type === "input" && (n.props.type === "search" || n.props.id === "hymn-search")).length, 0);
  assert.doesNotMatch(read("src/components/HymnsPage.jsx"), /hymn-search|Search songs/);

  const search = await request("GET", "/api/search?q=Amazing", { token: "member" });
  assert.equal(search.status, 200);
  assert.equal(search.data.groups.hymns[0].title, "Amazing Grace");
  assert.equal(search.data.groups.hymns[0].media_type, "audio");
  assert.ok(search.data.groups.hymns[0].media_url);

  const admin = await request("GET", "/api/search?q=Admin%20Panel", { token: "master" });
  assert.equal(admin.status, 200);
  for (const items of Object.values(admin.data.groups)) {
    for (const item of items) assert.doesNotMatch(item.link || "", /^\/admin/);
  }
});

test("Bible references parse common abbreviations and open the existing reader", async () => {
  const cases = [
    ["John 3:16", "John 3:16"],
    ["Jn 3", "John 3"],
    ["1 Cor 13", "1 Corinthians 13"],
    ["Psalm 23:1-3", "Psalm 23:1-3"],
    ["PSALM 23:1-3", "Psalm 23:1-3"],
    ["gen 1:1", "Genesis 1:1"],
    ["Mt 5", "Matthew 5"],
    ["Rom 8:28", "Romans 8:28"],
    ["1 Jn 4:8", "1 John 4:8"],
    ["Joh", "John 1"],
  ];
  for (const [query, expected] of cases) {
    const parsed = parseBibleReference(query);
    assert.equal(referenceLabel(parsed[0]), expected, query);
    assert.equal(searchBible(bible, query)[0].title, expected, query);
  }
  for (const query of ["", "Jn", "Jo", "John 99", "John 3:999", "Psalm 23:3-1"]) {
    const results = searchBible(bible, query);
    assert.equal(results.length, 0, query);
  }
  assert.equal(bible.length, 66);
  assert.deepEqual(bible.map((book) => book[0]), BIBLE_BOOKS.map((book) => book[0]));
  assert.match(searchBible(bible, "John 3:16")[0].excerpt, /his only begotten Son/);
  const words = searchBible(bible, "the Lord");
  assert.equal(words.length, 20);
  assert.equal(words[0].title, "Genesis 2:4");
  assert.ok(words.every((item) => /the lord/i.test(item.excerpt)));

  env.params = new URLSearchParams(referenceLink(parseBibleReference("1 Cor 13:4-6")[0]).split("?")[1]);
  const legacy = mount(h(ui.DailyCommitPage));
  await settle(legacy, 100);
  assert.equal(legacy.find((n) => n.props["data-redirect"])[0]?.props["data-redirect"], "/bible?book=1+Corinthians&chapter=13&verse=4&end=6");
  const r = mount(h(ui.BiblePage));
  await settle(r, 100);
  assert.match(r.text(), /1 Corinthians 13/);
  assert.match(r.text(), /King James Version/);
  const selected = r.find((n) => n.props["aria-current"] === "true").map((n) => n.props["data-verse"]);
  assert.deepEqual(selected, [4, 5, 6]);
});

test("every verse has Explain, and a verse chosen in the selector is isolated without autoplay", async () => {
  const synth = new EventTarget();
  Object.assign(synth, {
    spoken: [], speaking: false, pending: false, paused: false,
    getVoices: () => [{ lang: "en-US", localService: true, default: true }],
    speak(utterance) { this.spoken.push(utterance); this.speaking = true; },
    cancel() { this.speaking = false; },
    resume() {},
  });
  const finishVerse = () => { synth.speaking = false; synth.spoken.at(-1).onend(); };
  window.speechSynthesis = synth;
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  const originalApi = env.api;
  const asked = [];
  env.api = async (url, options = {}) => {
    if (url === "/api/explanations/status") return { enabled: true };
    if (url === "/api/explanations") {
      asked.push(options.body.reference);
      return { reference: options.body.reference, explanation: "Saved meaning", source: "ai", label: "Verse Reflection" };
    }
    return originalApi(url, options);
  };
  try {
    env.pathname = "/bible";
    env.params = new URLSearchParams("book=Psalms&chapter=117");
    const r = mount(h(ui.BiblePage));
    await settle(r, 100);
    const explain = () => r.find((n) => n.type === "button" && String(n.props["aria-label"]).startsWith("Explain "));
    const byId = (id) => r.find((n) => n.props.id === id)[0];
    const shown = () => r.find((n) => n.props["data-verse"]).map((n) => n.props["data-verse"]);
    const open = async (id) => { byId(id).props.onClick(); await r.flush(); };
    const type = async (id, value) => { byId(`${id}-search`).props.onChange({ target: { value } }); await r.flush(); };
    const enter = async (id) => {
      const form = byId(`${id}-search`).parent;
      form.props.onSubmit({ preventDefault() {} });
      await settle(r, 30);
    };
    const choices = (id) => r.find((n) => n.props.id === `${id}-list`).flatMap((list) => {
      const found = [];
      walk([list], (n) => { if (n.type === "button") found.push(Number(textOf(n))); });
      return found;
    });

    assert.deepEqual(shown(), [1, 2], "the whole chapter is shown");
    assert.deepEqual(explain().map((n) => n.props["aria-label"]), ["Explain Psalm 117:1", "Explain Psalm 117:2"]);
    for (const verse of r.find((n) => n.props["data-verse"])) {
      const buttons = [];
      walk([verse], (n) => { if (n.type === "button") buttons.push(textOf(n)); });
      assert.deepEqual(buttons, ["Explain"], "Explain is the only button on a verse");
    }
    await r.click("Explain Psalm 117:1");
    await settle(r, 50);
    assert.deepEqual(asked, ["Psalm 117:1"]);
    assert.match(textOf(r.find((n) => n.props["data-verse"] === 1)[0]), /Verse ReflectionSaved meaning/);
    assert.deepEqual(shown(), [1, 2], "Explain keeps the full chapter");

    // Choosing a verse while the chapter is being read stops the audio.
    await r.click("Play reading");
    await settle(r, 20);
    assert.match(synth.spoken[0].text, /^O praise the LORD/);
    await open("bible-verse");
    assert.equal(byId("bible-verse-search").props.placeholder, "Type verse...");
    assert.equal(byId("bible-verse-search").props.inputMode, "numeric");
    await type("bible-verse", "2");
    assert.deepEqual(choices("bible-verse"), [2]);
    assert.ok(r.button("All Verses"), "All Verses stays available while filtering");
    await enter("bible-verse");
    assert.deepEqual(shown(), [2], "only the chosen verse stays on screen");
    assert.equal(synth.speaking, false);
    assert.equal(synth.spoken.length, 1, "choosing a verse does not start audio");
    assert.equal(r.button("Resume reading").props["aria-disabled"], true, "Resume cannot return to the chapter");
    assert.deepEqual(explain().map((n) => n.props["aria-label"]), ["Explain Psalm 117:2"]);

    await r.click("Explain Psalm 117:2");
    await settle(r, 50);
    assert.deepEqual(asked, ["Psalm 117:1", "Psalm 117:2"]);
    assert.match(r.text(), /Saved meaning/);
    assert.match(r.text(), /Verse Reflection/);
    assert.doesNotMatch(r.text(), /AI-generated/);

    await r.click("Play reading");
    await settle(r, 20);
    assert.match(synth.spoken[1].text, /^For his merciful kindness/);
    finishVerse();
    await settle(r, 20);
    assert.equal(synth.spoken.length, 2, "Play reads only the isolated verse");

    await open("bible-verse");
    await r.click("Verse 1");
    await settle(r, 20);
    assert.deepEqual(shown(), [1]);
    await open("bible-verse");
    await r.click("All Verses");
    await settle(r, 20);
    assert.deepEqual(shown(), [1, 2]);
    assert.equal(explain().length, 2);
    assert.equal(synth.spoken.length, 2, "changing the selection does not start audio");

    // No verse is chosen: Play reads the whole chapter and goes on to Psalm 118.
    synth.spoken.length = 0;
    await r.click("Play reading");
    await settle(r, 20);
    assert.match(synth.spoken[0].text, /^O praise the LORD/);
    finishVerse();
    await settle(r, 20);
    assert.deepEqual(r.find((n) => n.props["aria-current"] === "true").map((n) => n.props["data-verse"]), [2]);
    finishVerse();
    await settle(r, 20);
    assert.match(r.text(), /Psalm 118/);
    assert.match(synth.spoken.at(-1).text, /^O give thanks unto the LORD/);
    await r.click("Stop reading");

    // Typing a chapter.
    await open("bible-chapter");
    assert.equal(byId("bible-chapter-search").props.placeholder, "Type chapter...");
    assert.equal(choices("bible-chapter").length, 150);
    await type("bible-chapter", "999");
    assert.match(r.text(), /No chapter 999/);
    await enter("bible-chapter");
    assert.match(textOf(byId("bible-chapter-title")), /Psalm 118/);
    await type("bible-chapter", "14");
    assert.deepEqual(choices("bible-chapter"), [14, 140, 141, 142, 143, 144, 145, 146, 147, 148, 149]);
    await type("bible-chapter", "131");
    await enter("bible-chapter");
    assert.equal(textOf(byId("bible-chapter-title")), "Psalm 131");
    assert.equal(explain().length, 3);
    await open("bible-chapter");
    await type("bible-chapter", "13");
    await r.click("Chapter 133");
    await settle(r, 20);
    assert.equal(textOf(byId("bible-chapter-title")), "Psalm 133");
    r.unmount();

    // A linked range reads only the verses shown.
    env.params = new URLSearchParams("book=Psalms&chapter=133&verse=1&end=2");
    synth.spoken.length = 0;
    const range = mount(h(ui.BiblePage));
    await settle(range, 100);
    await range.click("Play reading");
    await settle(range, 20);
    for (let i = 0; i < 6 && synth.speaking; i += 1) finishVerse();
    await settle(range, 20);
    assert.equal(synth.speaking, false);
    assert.ok(!synth.spoken.some((u) => u.text.startsWith(bible[18][1][132][2].slice(0, 20))));
    assert.ok(synth.spoken.some((u) => u.text.startsWith(bible[18][1][132][1].slice(0, 20))));
    range.unmount();
  } finally {
    env.api = originalApi;
    delete window.speechSynthesis;
    delete window.SpeechSynthesisUtterance;
  }
});

// The few IndexedDB features that saved explanations use.
function memoryIndexedDb(data) {
  const later = (request, value) => {
    queueMicrotask(() => { request.result = value; request.onsuccess?.(); });
    return request;
  };
  const db = {
    transaction() {
      const tx = {
        objectStore: () => ({
          get: (key) => later({}, structuredClone(data.get(key))),
          put: (value, key) => { data.set(key, structuredClone(value)); return later({}, key); },
        }),
        abort() {},
      };
      setTimeout(() => tx.oncomplete?.(), 0);
      return tx;
    },
  };
  return { open: () => later({}, db) };
}

test("Explain uses the saved explanation when the connection is lost, without any offline message", async () => {
  const originalApi = env.api;
  const originalMatchMedia = window.matchMedia;
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const saved = new Map([["John 3:16", { reference: "John 3:16", explanation: "Admin meaning", source: "admin", label: "admin-written", updated_at: "2026-12-01" }]]);
  let enabled = true;
  let installed = true;
  let generated = 0;
  const setOnline = (onLine) => {
    setGlobal("navigator", { onLine });
    window.dispatchEvent(new Event(onLine ? "online" : "offline"));
  };
  setGlobal("indexedDB", memoryIndexedDb(new Map()));
  window.matchMedia = (query) => ({ matches: installed && query === "(display-mode: standalone)", addEventListener() {}, removeEventListener() {} });
  env.api = async (url, options = {}) => {
    if (navigator.onLine === false) {
      if (options.retry === false) throw Object.assign(new Error("Connection"), { connection: true });
      return new Promise((resolve) => {
        window.addEventListener("online", () => resolve(env.api(url, options)), { once: true });
      });
    }
    if (url === "/api/explanations/status") return { enabled };
    if (url.startsWith("/api/explanations/saved?")) {
      return { explanation: saved.get(new URL(url, "http://localhost").searchParams.get("reference")) || null };
    }
    if (url === "/api/explanations") {
      const { reference } = options.body;
      if (!saved.has(reference)) {
        generated += 1;
        saved.set(reference, { reference, explanation: `New meaning of ${reference}`, source: "ai", label: "Verse Reflection", updated_at: "2026-12-02" });
      }
      return saved.get(reference);
    }
    return originalApi(url, options);
  };
  const open = async (reference) => {
    const r = mount(h(ui.ExplainVerse, { reference }));
    await settle(r, 30);
    return r;
  };
  try {
    setOnline(true);
    let r = await open("John 3:16");
    await r.click("Explain John 3:16");
    await settle(r, 30);
    assert.match(r.text(), /admin-written/);
    assert.match(r.text(), /Admin meaning/);
    assert.equal(generated, 0, "a saved explanation is shown without generating another");

    r = await open("John 3:17");
    await r.click("Explain John 3:17");
    await settle(r, 30);
    assert.match(r.text(), /New meaning of John 3:17/);
    assert.equal(generated, 1);

    setOnline(false);
    r = await open("John 3:17");
    await r.click("Explain John 3:17");
    await settle(r, 30);
    assert.match(r.text(), /New meaning of John 3:17/);
    r = await open("John 3:18");
    r.find((n) => n.type === "button" && n.props["aria-label"] === "Explain John 3:18")[0].props.onClick();
    await settle(r, 30);
    assert.doesNotMatch(r.text(), /offline|internet|not available/i);

    // A browser tab does not use saved copies. The request keeps trying instead.
    installed = false;
    r = await open("John 3:17");
    assert.doesNotMatch(r.text(), /offline|internet|New meaning/i);
    assert.equal(generated, 1);

    // Without a provider the button remains only for verses that have an explanation.
    enabled = false;
    setOnline(true);
    let lookups = 0;
    const withLookups = env.api;
    env.api = (url, options) => { if (url.startsWith("/api/explanations/saved?")) lookups += 1; return withLookups(url, options); };
    r = await open("John 3:19");
    await settle(r, 50);
    assert.equal(r.find((n) => n.type === "button").length, 0);
    r = await open("John 3:16");
    await settle(r, 50);
    await r.click("Explain John 3:16");
    await settle(r, 30);
    assert.match(r.text(), /Admin meaning/);
    r.unmount();

    // The Bible page keeps Explain under every verse without one lookup for each.
    lookups = 0;
    r = mount(h(ui.ExplainVerse, { reference: "John 3:20", alwaysShown: true }));
    await settle(r, 50);
    assert.ok(r.button("Explain John 3:20"));
    assert.equal(lookups, 0);
    r.unmount();
  } finally {
    env.api = originalApi;
    window.matchMedia = originalMatchMedia;
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
    delete globalThis.indexedDB;
  }
});

test("global search shows a Bible group and a Bible filter chip", async () => {
  const r = mount(h(ui.PlayerProvider, null, h(ui.GlobalSearch)));
  await r.flush();
  await r.click("Search");
  const input = r.find((n) => n.props.id === "global-search-input")[0];
  input.props.onChange({ target: { value: "John 3:16" } });
  await r.flush();
  await settle(r);
  const bibleSection = () => r.find((n) => n.type === "section" && n.props["aria-labelledby"] === "global-search-bible");
  assert.equal(bibleSection().length, 1, r.text());
  const link = r.find((n) => n.type === "a" && String(n.props.href).startsWith("/bible?book="))[0];
  assert.equal(link.props.href, "/bible?book=John&chapter=3&verse=16");
  assert.equal(r.button("Open Bible").props.href, "/bible?q=John+3%3A16");

  r.find((n) => n.props.id === "global-search-input")[0].props.onChange({ target: { value: "grace" } });
  await r.flush();
  await settle(r);
  assert.ok(r.find((n) => n.props["aria-labelledby"] === "global-search-hymns").length);
  const chip = r.button("Show bible");
  await r.click("Show bible");
  assert.equal(r.button("Show bible").props["aria-pressed"], true);
  assert.ok(chip);
  assert.equal(bibleSection().length, 1);
  assert.equal(r.find((n) => n.props["aria-labelledby"] === "global-search-hymns").length, 0);
  let count = 0;
  walk(bibleSection(), (n) => { if (n.type === "li") count += 1; });
  assert.ok(count > 0 && count <= 20);
});

test("payment forms require only amount and sender name, and Premium takes its amount from the plan", async () => {
  const db = getDb();
  db.prepare("INSERT OR IGNORE INTO needs(id,title,description,goal,raised,created_by,created_at,target_amount,raised_amount) VALUES('part3-need','Roof repair','','100000',0,'master',?,100000,0)").run(new Date().toISOString());
  db.prepare(`INSERT INTO payment_accounts (id, label, bank_name, account_number, account_name, currency, sort_order, active)
    VALUES ('inactive-first', 'Hidden', 'Hidden Bank', '1111111111', 'Parish', 'NGN', -1, 0)`).run();

  for (const type of ["Give", "Tithe", "Need", "Premium"]) {
    const extra = type === "Need" ? { need_id: "part3-need" } : {};
    const start = await request("POST", "/api/manual-payments/start", { token: "member", body: { type, ...extra } });
    assert.equal(start.status, 200);
    const url = `/api/manual-payments/${start.data.payment.id}/submit`;
    const minimal = {
      ...(type === "Premium" ? { plan_months: 3 } : { amount: "1200" }),
      payment_from: "Grace Member",
      ...extra,
    };
    const missingName = await request("POST", url, { token: "member", body: { ...minimal, payment_from: " " } });
    assert.equal(missingName.status, 400);
    if (type !== "Premium") {
      const { amount, ...withoutAmount } = minimal;
      assert.equal((await request("POST", url, { token: "member", body: withoutAmount })).status, 400);
    }
    assert.equal((await request("POST", url, { token: "member", body: { ...minimal, account_id: "inactive-first" } })).status, 400);

    const r = mount(h(ui.ManualPayment, { type, needs: [{ id: "part3-need", title: "Roof repair" }], selectedNeed: extra.need_id || "", plan: 3 }));
    await r.flush();
    const amount = field(r, type === "Give" ? "Amount given" : "Amount");
    const sender = field(r, "Payment from (sender's name)");
    assert.equal(Boolean(sender.props.required), true);
    if (type === "Premium") {
      assert.equal(amount.props.value, "8500");
      assert.equal(amount.props.readOnly, true);
    } else {
      assert.equal(amount.props.required, true);
      amount.props.onChange({ target: { value: "1200" } });
    }
    for (const label of ["Bank paid from", "Account paid into", "Receipt", "Purpose"]) {
      const control = field(r, label);
      assert.equal(Boolean(control.props.required), false, `${type}: ${label}`);
      assert.doesNotMatch(textOf(r.find((n) => n.type === "label" && n.props.htmlFor === control.props.id)[0]), /\*|required/i);
    }
    assert.equal(field(r, "Account paid into").props.value, "main-account");
    for (const checkbox of r.find((n) => n.type === "input" && n.props.type === "checkbox")) {
      assert.equal(Boolean(checkbox.props.required), false);
    }
    sender.props.onChange({ target: { value: "Grace Member" } });
    await r.flush();
    await r.find((n) => n.type === "form")[0].props.onSubmit({ preventDefault() {} });
    await r.flush();
    const saved = db.prepare("SELECT * FROM manual_payments WHERE id = ?").get(start.data.payment.id);
    assert.equal(saved.status, "pending", `${type}: ${r.text()}`);
    assert.equal(saved.account_id, "main-account");
    assert.equal(saved.bank_from, "");
    assert.equal(saved.reference, start.data.payment.reference);
    assert.equal(saved.amount_minor, type === "Premium" ? 850000 : 120000);

    const second = await request("POST", "/api/manual-payments/start", { token: "second", body: { type, ...extra } });
    const direct = await request("POST", `/api/manual-payments/${second.data.payment.id}/submit`, { token: "second", body: minimal });
    assert.equal(direct.status, 200, JSON.stringify(direct.data));
    assert.equal(direct.data.payment.account.id, "main-account");
  }
});

test("Premium members see their status and payment history and open plans with Extend", async () => {
  let r = mount(h(ui.PremiumPage));
  await r.flush();
  assert.match(r.text(), /Support our growth by going Premium/);
  assert.match(r.text(), /No advertisements/);
  assert.match(r.text(), /Bible Explain: 10 new explanations a day/);
  assert.match(r.text(), /Free members get 3 a day/);
  assert.match(r.text(), /Download the completed Bible explanations/);
  assert.doesNotMatch(r.text(), /Practice with no sponsor videos/);

  const db = getDb();
  const make = async (action) => {
    const start = await request("POST", "/api/manual-payments/start", { token: "member", body: { type: "Premium" } });
    const sent = await request("POST", `/api/manual-payments/${start.data.payment.id}/submit`, { token: "member", body: { plan_months: 1, payment_from: "Grace Member" } });
    assert.equal(sent.status, 200);
    if (action) {
      const reviewed = await request("POST", `/api/admin/manual-payments/${start.data.payment.id}/${action}`, {
        token: "master", body: action === "reject" ? { reason: "Not received" } : {},
      });
      assert.equal(reviewed.status, 200, JSON.stringify(reviewed.data));
    }
  };
  await make("confirm");
  await make("reject");
  await make(null);
  env.premium = true;

  r = mount(h(ui.PremiumPage));
  await r.flush();
  assert.match(r.text(), /You are a Premium member\. Your membership ends on 1 January 2099\./);
  assert.match(r.text(), /Bible Explain: 10 new explanations a day/);
  assert.doesNotMatch(r.text(), /Support our growth|What you get|Choose your plan|Confirm your transfer/);
  const history = r.find((n) => n.props["aria-labelledby"] === "premium-history")[0];
  const statuses = [];
  walk([history], (n) => {
    if (n.type === "dd" && ["pending", "confirmed", "rejected"].includes(textOf(n))) statuses.push(textOf(n));
  });
  for (const status of ["pending", "confirmed", "rejected"]) assert.ok(statuses.includes(status), status);
  assert.match(textOf(history), /1 month/);
  assert.match(textOf(history), /₦3,000/);
  const drafts = db.prepare("SELECT COUNT(*) AS n FROM manual_payments WHERE user_id = 'member' AND type = 'Premium' AND status = 'draft'").get().n;
  assert.equal(drafts, 0);

  await r.click("Extend");
  assert.match(r.text(), /Choose your plan/);
  assert.match(r.text(), /Confirm your transfer/);
  assert.doesNotMatch(r.text(), /Support our growth by going Premium/);

  r = mount(h(ui.ProfilePage));
  await r.flush();
  assert.match(r.text(), /Premium member until/);
  assert.equal(r.button("Extend").props.href, "/premium?extend=1");
  assert.equal(r.find((n) => (n.type === "a" || n.type === "button") && textOf(n).trim() === "Go Premium").length, 0);
});

test("Premium members never see the sponsor strip or sponsor videos on any page", async () => {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO sponsors (id, title, kind, media_url, active, impressions, clicks, created_at, category_confirmed)
    VALUES ('part3-video', 'Video sponsor', 'video', 'https://example.com/video.mp4', 1, 0, 0, ?, 1)`).run(now);
  db.prepare("UPDATE users SET premium_until = ?, first_login_at = ? WHERE id = 'member'").run("2099-01-01T00:00:00.000Z", "2020-01-01T00:00:00.000Z");
  db.prepare("UPDATE users SET practice_runs = 20 WHERE id = 'member'").run();
  env.premium = true;

  const routes = [...read("src/App.jsx").matchAll(/<Route path="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(routes.length > 20);
  for (const desktop of [false, true]) {
    env.desktop = desktop;
    for (const route of routes) {
      env.pathname = route.replace(":id", "1").replace(":slug", "one").replace("/*", "/one");
      const r = mount(h(ui.App));
      await r.flush();
      assert.equal(r.find((n) => ["sponsor-strip", "desktop-sponsor-column"].includes(n.props.className)).length, 0, `${route} desktop=${desktop}`);
    }
  }

  assert.deepEqual((await request("GET", "/api/sponsors/strip", { token: "member" })).data.sponsors, []);
  assert.equal((await request("GET", "/api/practice/sponsor?runs=20", { token: "member" })).data.sponsor, null);
  assert.equal((await request("GET", "/api/sponsors/banner", { token: "member" })).data.sponsor, null);
  for (const placement of ["community", "videos"]) {
    assert.equal((await request("POST", "/api/sponsors/placement", { token: "member", body: { placement } })).data.sponsor, null);
  }

  const original = env.api;
  env.api = async (url, options) => {
    if (url === "/api/sponsors/placement") return { sponsor: { id: "v", title: "Video sponsor", media_url: "https://example.com/video.mp4" } };
    if (url === "/api/sponsors/banner") return { sponsor: { id: "b", title: "Banner sponsor", link_url: "https://example.com" } };
    return original(url, options);
  };
  try {
    let r = mount(h(ui.SponsorOverlay, { placement: "community" }));
    await r.flush();
    assert.equal(r.find((n) => n.type === "video" || n.type === "iframe").length, 0);
    r = mount(h(ui.PlayerProvider, null, h(ui.HomePage)));
    await r.flush();
    assert.doesNotMatch(r.text(), /Banner sponsor/);

    env.premium = false;
    r = mount(h(ui.SponsorOverlay, { placement: "community" }));
    await r.flush();
    assert.equal(r.find((n) => n.type === "video").length, 1);
    env.pathname = "/";
    env.desktop = false;
    r = mount(h(ui.App));
    await r.flush();
    assert.equal(r.find((n) => n.props.className === "sponsor-strip").length, 1);
  } finally {
    env.api = original;
    db.prepare("UPDATE users SET premium_until = NULL WHERE id = 'member'").run();
  }
});
