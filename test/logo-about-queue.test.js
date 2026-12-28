import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test, { after, before, beforeEach } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-logo-queue-"));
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
    `,
    auth: `
      export const AuthProvider = ({ children }) => children;
      export const useAuth = () => ({ user: globalThis.__parishEnv.user, me: { display_name: "Member" }, loading: false, isMaster: false, can: () => false });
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

test("Home header shows the full logo and other pages show only the small header logo", async () => {
  for (const route of ["/", "/community", "/community?tab=Hymns", "/worldwide", "/worldwide/about", "/worldwide/documents", "/worldwide/constitution", "/worldwide/order-of-service", "/more", "/admin"]) {
    env.pathname = route.split("?")[0];
    const r = mount(h(ui.App));
    await r.flush();
    const headers = r.find((node) => node.type === "header");
    assert.equal(headers.length, 1, route);
    const images = r.find((node) => node.type === "img" && node.props.alt === ALT);
    assert.equal(images.length, 1, route);
    const image = images[0];
    let inHeader = false;
    walk([headers[0]], (node) => { if (node === image) inHeader = true; });
    assert.ok(inHeader, route);
    assert.equal(image.props.width / image.props.height, 800 / 640);
    if (route === "/") {
      assert.equal(image.props.src, "/celestial-church-logo.png");
      assert.match(image.props.className, /celestial-logo-full/);
      assert.doesNotMatch(textOf(headers[0]), /Meiran Central Parish/);
      const labels = [];
      walk([headers[0]], (node) => { if (node.props["aria-label"]) labels.push(node.props["aria-label"]); });
      assert.ok(labels.includes("Notifications"));
      assert.ok(labels.includes("Profile"));
    } else {
      assert.equal(image.props.src, "/celestial-church-logo-200.png");
      assert.match(image.props.className, /celestial-logo-small/);
    }
  }
  const users = sourceFiles().filter((file) => /<CelestialLogo\b/.test(read(file)));
  assert.deepEqual(users, ["src/components/HeaderLogo.jsx"]);
  const css = read("src/index.css");
  assert.match(css, /\.celestial-logo-full\s*\{[^}]*width:\s*100%;[^}]*height:\s*auto;[^}]*object-fit:\s*contain;/);
  assert.match(css, /\.topbar-home\s*\{[^}]*justify-content:\s*flex-end;/);
});

function sourceFiles(folder = "src") {
  return fs.readdirSync(path.join(root, folder), { withFileTypes: true }).flatMap((entry) => {
    const file = path.posix.join(folder, entry.name);
    if (entry.isDirectory()) return sourceFiles(file);
    return /\.(jsx?|js)$/.test(file) ? [file] : [];
  });
}

test("removed parish About Us routes redirect Home and stored data remains", async () => {
  for (const user of [{ uid: "member" }, null]) {
    env.user = user;
    for (const route of ["/about", "/about/", "/about/leaders", "/about-us", "/about-us/history"]) {
      env.pathname = route;
      const r = mount(h(ui.App));
      await r.flush();
      const redirects = r.find((node) => node.props["data-redirect"]);
      assert.equal(redirects.length, 1, route);
      assert.equal(redirects[0].props["data-redirect"], "/");
      env.pathname = redirects[0].props["data-redirect"];
      const home = mount(h(ui.App));
      await home.flush();
      assert.equal(home.find((node) => node.props["data-redirect"]).length, 0);
      if (user) assert.equal(home.find((node) => node.props["data-page"] === "./pages/HomePage").length, 1);
    }
  }
  for (const file of sourceFiles()) {
    assert.doesNotMatch(read(file), /(?:to|href)=["']\/about(?:-us)?(?:\/[^"']*)?["']/, file);
    assert.doesNotMatch(read(file), /["']\/api\/(?:admin\/)?about["']/, file);
    assert.doesNotMatch(read(file), /About Us \(Meiran Central Parish\)/, file);
  }
  assert.equal(fs.existsSync(path.join(root, "src/pages/AboutPage.jsx")), false);

  const db = getDb();
  db.prepare("INSERT INTO about_sections (id, title, body, sort_order) VALUES ('kept', 'Parish', 'Saved parish text', 99)").run();
  db.prepare("INSERT INTO about_leaders (id, name) VALUES ('kept-leader', 'Saved leader')").run();
  assert.equal((await request("GET", "/api/about", { token: "member" })).status, 404);
  assert.equal((await request("POST", "/api/admin/about", { token: "master", body: { section_id: "kept", body: "Changed" } })).status, 404);
  assert.equal(db.prepare("SELECT body FROM about_sections WHERE id = 'kept'").get().body, "Saved parish text");
  assert.equal(db.prepare("SELECT name FROM about_leaders WHERE id = 'kept-leader'").get().name, "Saved leader");
});

test("Celestial About Us loads the full content with a permanent courtesy notice", async () => {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare("INSERT OR REPLACE INTO worldwide_about (id, body, source_url, updated_at) VALUES (1, 'Previous text', ?, ?)").run(CELESTIAL_ABOUT_URL, now);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, options) => {
    if (String(input).startsWith(base)) return originalFetch(input, options);
    throw new Error("External requests are disabled in tests");
  };
  try {
    await seedWorldwide();
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(db.prepare("SELECT body FROM worldwide_about WHERE id = 1").get().body, "Previous text");

  const result = await request("GET", "/api/worldwide/about", { token: "member" });
  assert.equal(result.status, 200);
  assert.equal(result.data.body, read("seed/celestial-about.txt").trim());
  assert.equal(result.data.courtesy, CELESTIAL_COURTESY);

  const r = mount(h(ui.CelestialAboutContent, { about: result.data }));
  await r.flush();
  await new Promise((resolve) => setTimeout(resolve, 120));
  await r.flush();
  assert.equal(r.tree[0].props["aria-label"], "Courtesy notice");
  assert.equal(textOf(r.tree[0]), "Courtesy: celestialchurch.com");
  assert.doesNotMatch(r.text(), /It is their content and not from/);
  assert.ok(r.find((node) => node.props["aria-live"] === "polite" && textOf(node) === CELESTIAL_COURTESY).length);
  assert.deepEqual(r.find((node) => node.type === "h1").map(textOf), ["About Us"]);
  assert.ok(r.find((node) => node.type === "h2").map(textOf).includes("Articles of Our Faith:"));
  const article = r.find((node) => node.type === "article")[0];
  for (const line of result.data.body.split("\n").filter(Boolean)) {
    assert.ok(textOf(article).includes(line.replace(/^##\s+/, "")), line);
  }
  const original = r.find((node) => node.type === "a" && textOf(node) === "Read the original on celestialchurch.com")[0];
  assert.equal(original.props.href, CELESTIAL_ABOUT_URL);
  assert.equal(original.props.target, "_blank");
  const more = r.find((node) => node.type === "nav")[0];
  const links = [];
  walk([more], (node) => { if (node.type === "a") links.push(node); });
  assert.ok(textOf(more).startsWith("Learn more"));
  assert.deepEqual(links.map((link) => link.props.href), [
    "/worldwide/about/brief-history",
    "/worldwide/about/biblical-justification",
    "/worldwide/about/mode-of-worship",
    "/worldwide/about/code-of-conduct",
    "/worldwide/about/days-of-worship",
  ]);
  assert.ok(links.every((link) => !link.props.target));

  assert.equal((await request("POST", "/api/admin/worldwide/about", { token: "member", body: { body: "No" } })).status, 403);
  const edited = await request("POST", "/api/admin/worldwide/about", {
    token: "master",
    body: { body: "## Edited heading\n\nEdited text", courtesy: "", source_credit: "" },
  });
  assert.equal(edited.status, 200);
  await seedWorldwide();
  const saved = await request("GET", "/api/worldwide/about", { token: "member" });
  assert.equal(saved.data.body, "## Edited heading\n\nEdited text");
  const editedView = mount(h(ui.CelestialAboutContent, { about: saved.data }));
  await editedView.flush();
  assert.ok(editedView.text().includes(CELESTIAL_COURTESY));
  assert.ok(editedView.find((node) => node.type === "h2" && textOf(node) === "Edited heading").length);
});

test("five Celestial sections are available inside the app and searchable under Lessons", async () => {
  const expected = [
    ["brief-history", "Brief History", "brief-history-of-celestial-church-of-christ", "The Divine Order"],
    ["biblical-justification", "Biblical Justification", "biblical-justification-for-celestial-church-of-christ", "Biblical Justification for Celestial Church of Christ"],
    ["mode-of-worship", "Mode of Worship", "full-width-page", "Scriptural Foundations of the Celestial Church Mode of Worship."],
    ["code-of-conduct", "Our Code of Conduct", "our-code-of-conduct", "Members are forbidden to:"],
    ["days-of-worship", "Days of Worship", "days-of-our-worship-at-celestial-church-of-christ", "Our mission:"],
  ];
  assert.equal((await request("GET", "/api/search?q=Brief%20History")).status, 401);
  assert.equal((await request("GET", "/api/worldwide/about/unknown", { token: "member" })).status, 404);

  for (const [slug, title, originalPath, heading] of expected) {
    const result = await request("GET", `/api/worldwide/about/${slug}`, { token: "member" });
    assert.equal(result.status, 200, slug);
    const source = `https://celestialchurch.com/about-us-2/${originalPath}/`;
    assert.equal(result.data.title, title);
    assert.equal(result.data.source_url, source);
    assert.equal(result.data.body, read(`seed/celestial-${slug}.txt`).trim());
    assert.equal(result.data.courtesy, "Courtesy: celestialchurch.com");

    env.pathname = `/worldwide/about/${slug}`;
    const app = mount(h(ui.App));
    await app.flush();
    assert.equal(app.find((node) => node.props["data-page"] === "CelestialAboutSection").length, 1, slug);

    let wentBack = false;
    const r = mount(h(ui.CelestialAboutContent, {
      about: result.data, section: true, title, sourceUrl: source, onBack: () => { wentBack = true; },
    }));
    await r.flush();
    await new Promise((resolve) => setTimeout(resolve, 110));
    await r.flush();
    assert.equal(textOf(r.tree[0]), "Courtesy: celestialchurch.com");
    assert.deepEqual(r.find((node) => node.type === "h1").map(textOf), [title]);
    assert.ok(r.find((node) => /^h[2-6]$/.test(node.type) && textOf(node) === heading).length, heading);
    assert.ok(r.find((node) => node.props["aria-live"] === "polite" &&
      textOf(node) === `${title}. Courtesy: celestialchurch.com`).length);
    assert.equal(document.title, `${title} – Celestial Church of Christ`);
    await r.click("Back");
    assert.equal(wentBack, true);

    const article = textOf(r.find((node) => node.type === "article")[0]);
    for (const line of result.data.body.split("\n").filter(Boolean)) {
      const parts = line.startsWith("|")
        ? line.slice(1, -1).split("|").map((part) => part.trim()).filter(Boolean)
        : [line.replace(/^#{1,6}\s+/, "").replace(/^(?:-|\d+\.)\s+/, "")];
      for (const part of parts) assert.ok(article.includes(part), `${slug}: ${part}`);
    }
    const original = r.find((node) => node.type === "a" && textOf(node) === "Read the original on celestialchurch.com")[0];
    assert.equal(original.props.href, source);
    assert.equal(original.props.target, "_blank");
    assert.equal(r.find((node) => node.type === "nav").length, 0);
    if (slug === "days-of-worship" || slug === "biblical-justification") {
      assert.equal(r.find((node) => node.type === "table").length, 1);
      assert.equal(r.find((node) => node.type === "th" && node.props.scope === "col").length, 2);
    }

    const found = await request("GET", `/api/search?q=${encodeURIComponent(title)}`, { token: "member" });
    assert.equal(found.status, 200);
    assert.ok(found.data.groups.lessons.some((item) => item.id === `celestial-${slug}` && item.link === `/worldwide/about/${slug}`), title);
  }

  const content = await request("GET", "/api/search?q=BETHEL%202000", { token: "member" });
  assert.ok(content.data.groups.lessons.some((item) => item.id === "celestial-mode-of-worship"));
});

test("only admins can edit Celestial sections and the courtesy line remains", async () => {
  const admin = await request("GET", "/api/admin/worldwide", { token: "master" });
  assert.equal(admin.status, 200);
  assert.deepEqual(admin.data.about_sections.map((item) => item.slug), CELESTIAL_ABOUT_LINKS.map((item) => item.slug));

  for (const section of CELESTIAL_ABOUT_LINKS) {
    const endpoint = `/api/admin/worldwide/about/${section.slug}`;
    assert.equal((await request("POST", endpoint, { body: { body: "No" } })).status, 401);
    assert.equal((await request("POST", endpoint, { token: "member", body: { body: "No" } })).status, 403);
    assert.equal((await request("POST", endpoint, { token: "master", body: { body: 42 } })).status, 400);
    const body = `## Edited ${section.title}\n\nEdited section ${section.slug}`;
    const saved = await request("POST", endpoint, {
      token: "master",
      body: { body, courtesy: "", source_credit: "", source_url: "https://example.com" },
    });
    assert.equal(saved.status, 200);
    await seedWorldwide();
    const loaded = await request("GET", `/api/worldwide/about/${section.slug}`, { token: "member" });
    assert.equal(loaded.data.body, body);
    assert.equal(loaded.data.source_url, section.url);
    assert.equal(loaded.data.courtesy, "Courtesy: celestialchurch.com");
    const r = mount(h(ui.CelestialAboutContent, {
      about: loaded.data, section: true, title: section.title, sourceUrl: section.url, onBack() {},
    }));
    await r.flush();
    assert.equal(textOf(r.tree[0]), "Courtesy: celestialchurch.com");
    assert.ok(r.find((node) => node.type === "h2" && textOf(node) === `Edited ${section.title}`).length);
  }
  assert.equal((await request("POST", "/api/admin/worldwide/about/unknown", { token: "master", body: { body: "No" } })).status, 404);
  const found = await request("GET", "/api/search?q=Edited%20section%20brief", { token: "member" });
  assert.ok(found.data.groups.lessons.some((item) => item.id === "celestial-brief-history"));
});

const posts = [
  { id: "a1", title: "Audio one", media_type: "audio", media_url: "/a1.mp3" },
  { id: "text", title: "Text post", media_type: "none" },
  { id: "y1", title: "YouTube one", media_type: "youtube", youtube_id: "jNQXAC9IVRw" },
  { id: "v1", title: "Video one", media_type: "video", media_url: "/v1.mp4" },
  { id: "y2", title: "YouTube two", media_type: "youtube", youtube_id: "churchVid01" },
];

test("mixed queues preserve the order shown on each page", () => {
  for (const listId of ["hymns", "message", "posts"]) {
    const list = queueItems(posts, listId);
    assert.deepEqual(list.map((item) => item.id), ["a1", "y1", "v1", "y2"]);
    assert.deepEqual(list.map((item) => item.type), ["audio", "youtube", "video", "youtube"]);
    const seen = [list[0].id];
    let current = list[0];
    for (;;) {
      const next = nextPlayback({ current, lists: { [listId]: list }, repeat: "off" });
      if (!next.item) break;
      current = next.item;
      seen.push(current.id);
    }
    assert.deepEqual(seen, ["a1", "y1", "v1", "y2"]);
  }
  for (const [file, list] of [
    ["src/components/HymnsPage.jsx", "hymns"],
    ["src/components/VideosPage.jsx", "message"],
    ["src/pages/CommunityPage.jsx", "posts"],
  ]) {
    assert.match(read(file), new RegExp(`queueItems\\(`), file);
    assert.ok(read(file).includes(`"${list}"`), file);
  }
});

test("repeat off, once and all apply to both YouTube and uploaded media", () => {
  const list = queueItems(posts, "message");
  const lists = { message: list };
  for (const index of [0, 1]) {
    const current = list[index];
    assert.equal(nextPlayback({ current, lists, repeat: "off" }).item.id, list[index + 1].id);
    const once = nextPlayback({ current, lists, repeat: "once" });
    assert.equal(once.action, "replay");
    assert.equal(once.item.id, current.id);
    const afterOnce = nextPlayback({ current, lists, repeat: once.repeat, repeatedOnce: once.repeatedOnce });
    assert.equal(afterOnce.item.id, list[index + 1].id);
    assert.equal(afterOnce.repeat, "off");
    assert.equal(nextPlayback({ current, lists, repeat: "all" }).item.id, list[index + 1].id);
  }
  for (const last of [list[0], list[1]]) {
    const single = { message: [last] };
    assert.equal(nextPlayback({ current: last, lists: single, repeat: "off" }).action, "stop");
    assert.equal(nextPlayback({ current: last, lists: single, repeat: "all" }).item.id, last.id);
  }
  assert.equal(nextPlayback({ current: list.at(-1), lists, repeat: "all" }).item.id, list[0].id);
});

async function mountQueue(listId = "message", items = posts) {
  let player;
  function Queue() {
    player = ui.usePlayer();
    ui.usePlaylist(listId, queueItems(items, listId));
    return h("div", null, items.map((post) => {
      if (post.media_type === "youtube") return h(ui.YouTubePlayer, { key: post.id, post, listId });
      if (post.media_type === "audio" || post.media_type === "video") {
        return h(ui.MediaBlock, { key: post.id, id: post.id, src: post.media_url, type: post.media_type, title: post.title, listId });
      }
      return null;
    }));
  }
  const r = mount(h(ui.PlayerProvider, null, h(Queue)));
  await r.flush();
  r.player = () => player;
  return r;
}

function playing(r) {
  return [
    ...r.find((node) => node instanceof Media && !node.paused).map((node) => node.props["aria-label"]),
    ...env.yt.filter((player) => !player.destroyed && player.playing).map((player) => player.title),
  ];
}

async function finishCurrent(r) {
  const media = r.find((node) => node instanceof Media && !node.paused)[0];
  if (media) {
    media.paused = true;
    media.ended = true;
    media.props.onEnded({ currentTarget: media, target: media });
  } else {
    const player = env.yt.find((item) => !item.destroyed && item.playing);
    assert.ok(player, "An item should be playing");
    player.playing = false;
    player.emit(0);
  }
  await r.flush();
}

test("YouTube uses the privacy-enhanced player and unloads to an end card", async () => {
  const r = await mountQueue("post-detail", [posts[2]]);
  assert.deepEqual(playing(r), []);
  const initial = env.yt.at(-1);
  const url = new URL(initial.src);
  assert.equal(url.origin, "https://www.youtube-nocookie.com");
  assert.equal(url.pathname, "/embed/jNQXAC9IVRw");
  for (const [key, value] of Object.entries({ rel: "0", iv_load_policy: "3", playsinline: "1", modestbranding: "1", enablejsapi: "1", autoplay: "0" })) {
    assert.equal(url.searchParams.get(key), value, key);
  }
  assert.equal(url.searchParams.has("list"), false);
  assert.deepEqual(youtubePlayerVars("http://localhost"), {
    rel: 0, iv_load_policy: 3, playsinline: 1, modestbranding: 1, enablejsapi: 1, autoplay: 0, origin: "http://localhost",
  });

  await r.click("Play YouTube one");
  assert.deepEqual(playing(r), ["YouTube one"]);
  assert.ok(r.text().includes("Now playing: YouTube one"));
  await finishCurrent(r);
  assert.equal(initial.destroyed, true);
  assert.equal(r.find((node) => node.type === "iframe").length, 0);
  assert.ok(r.find((node) => node.type === "img" && node.props.src === "https://i.ytimg.com/vi/jNQXAC9IVRw/hqdefault.jpg").length);
  assert.ok(r.button("Watch again: YouTube one"));
  assert.equal(r.button("Like on YouTube: YouTube one (opens in a new tab)").props.href, "https://www.youtube.com/watch?v=jNQXAC9IVRw");

  await r.click("Watch again: YouTube one");
  assert.deepEqual(playing(r), ["YouTube one"]);
});

test("shared player advances across mixed media and stops the previous player", async () => {
  for (const listId of ["hymns", "message", "posts"]) {
    env.yt = [];
    const r = await mountQueue(listId);
    assert.deepEqual(playing(r), []);
    await r.click("Play Audio one");
    assert.deepEqual(playing(r), ["Audio one"]);
    await finishCurrent(r);
    assert.deepEqual(playing(r), ["YouTube one"]);
    await finishCurrent(r);
    assert.deepEqual(playing(r), ["Video one"]);
    await finishCurrent(r);
    assert.deepEqual(playing(r), ["YouTube two"]);

    await r.click("Play Audio one");
    assert.deepEqual(playing(r), ["Audio one"]);
    const youtube = env.yt.filter((player) => !player.destroyed && player.title === "YouTube two").at(-1);
    youtube.playVideo();
    await r.flush();
    assert.deepEqual(playing(r), ["YouTube two"]);
    await finishCurrent(r);
    assert.deepEqual(playing(r), []);
    assert.ok(r.button("Watch again: YouTube two"));
    r.unmount();
  }
});

test("the Repeat button controls repeated playback for both media types", async () => {
  const r = await mountQueue();
  const repeat = async () => {
    const button = r.find((node) => node.type === "button" && String(node.props["aria-label"] || "").startsWith("Repeat"))[0];
    await button.props.onClick();
    await r.flush();
  };
  await r.click("Play Audio one");
  await repeat();
  assert.equal(r.player().repeat, "once");
  await finishCurrent(r);
  assert.deepEqual(playing(r), ["Audio one"]);
  await finishCurrent(r);
  assert.deepEqual(playing(r), ["YouTube one"]);
  assert.equal(r.player().repeat, "off");

  await repeat();
  await finishCurrent(r);
  assert.deepEqual(playing(r), ["YouTube one"]);
  await finishCurrent(r);
  assert.deepEqual(playing(r), ["Video one"]);

  await repeat();
  await repeat();
  assert.equal(r.player().repeat, "all");
  await finishCurrent(r);
  assert.deepEqual(playing(r), ["YouTube two"]);
  await finishCurrent(r);
  assert.deepEqual(playing(r), ["Audio one"]);
  await finishCurrent(r);
  assert.deepEqual(playing(r), ["YouTube one"]);
  await repeat();
  assert.equal(r.player().repeat, "off");
});

test("blocked automatic playback shows and announces Tap to play next", async () => {
  const r = await mountQueue();
  await r.click("Play Audio one");
  env.blockYoutube = true;
  await finishCurrent(r);
  assert.deepEqual(playing(r), []);
  assert.ok(r.button("Tap to play next: YouTube one"));
  assert.ok(r.find((node) => node.props["aria-live"] === "polite" && textOf(node) === "Tap to play next: YouTube one").length);
  env.blockYoutube = false;
  await r.click("Tap to play next: YouTube one");
  assert.deepEqual(playing(r), ["YouTube one"]);

  env.blockMedia = true;
  await finishCurrent(r);
  assert.ok(r.button("Tap to play next: Video one"));
  env.blockMedia = false;
  await r.click("Tap to play next: Video one");
  assert.deepEqual(playing(r), ["Video one"]);
});

test("YouTube posts support Amen, Love and replies and compete for Most loved", async () => {
  const db = getDb();
  const now = new Date().toISOString();
  for (const [id, category] of [["yt-hymn", "hymn"], ["yt-message", "video"], ["yt-community", "general"]]) {
    db.prepare(`INSERT INTO posts (id, author_id, author_name, category, title, body, media_type, media_url, youtube_id, status, created_at)
      VALUES (?, 'master', 'Master', ?, ?, '', 'youtube', '', 'jNQXAC9IVRw', 'visible', ?)`).run(id, category, id, now);
    const post = (await request("GET", `/api/posts/${id}`, { token: "member" })).data.post;
    const r = mount(h(ui.PlayerProvider, null, h(ui.PostCard, { post })));
    await r.flush();
    await r.click("Amen");
    await r.click("Love");
    assert.equal(r.button("Amen").props["aria-pressed"], true);
    assert.equal(r.button("Love").props["aria-pressed"], true);

    const replyButton = r.find((node) => node.type === "button" && textOf(node).trim().startsWith("Reply"))[0];
    await replyButton.props.onClick();
    await r.flush();
    const textarea = r.find((node) => node.type === "textarea")[0];
    textarea.props.onChange({ target: { value: "Thank you for sharing" } });
    await r.flush();
    const send = r.find((node) => node.type === "button" && textOf(node).trim() === "Reply").at(-1);
    await send.props.onClick();
    await r.flush();
    assert.ok(r.text().includes("Thank you for sharing"));

    for (const token of ["second", "third"]) {
      const love = await request("POST", "/api/reactions", { token, body: { target_type: "post", target_id: id, kind: "love" } });
      assert.equal(love.status, 200);
    }
    const saved = (await request("GET", `/api/posts/${id}`, { token: "member" })).data;
    assert.equal(saved.post.loves, 3);
    assert.equal(saved.post.likes, 1);
    assert.equal(saved.replies.length, 1);
  }
  assert.equal(refreshMostLoved("hymns").holder_id, "yt-hymn");
  assert.equal(refreshMostLoved("messages").holder_id, "yt-message");
  assert.ok(["yt-hymn", "yt-message", "yt-community"].includes(refreshMostLoved("community").holder_id));
});
