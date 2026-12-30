import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test, { after, before, beforeEach } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-sponsor-layout-"));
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
    `,
    auth: `
      export const AuthProvider = ({ children }) => children;
      export const useAuth = () => ({ user: globalThis.__parishEnv.user, me: { id: "member", display_name: "Member", premium: Boolean(globalThis.__parishEnv.premium) }, loading: false, isMaster: false, can: () => false });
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
        export { default as HomePage } from "./src/pages/HomePage.jsx";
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

const strip = (r) => r.find((node) => node.props.className === "sponsor-strip");
const sponsorBody = (extra = {}) => ({
  title: "Parish Bakery",
  kind: "banner",
  image_url: "https://example.com/logo.png",
  link_url: "https://example.com/bakery",
  start_at: "",
  end_at: "",
  active: true,
  category_confirmed: true,
  ...extra,
});

test("sponsor strip is shown to free members and guests and hidden for Premium members", async () => {
  let r = mount(h(ui.App));
  await r.flush();
  assert.equal(strip(r).length, 1);
  assert.match(textOf(strip(r)[0]), /Your business here\. Become a sponsor/);
  assert.equal(r.find((n) => n.type === "a" && n.props.href === "/become-a-sponsor").length, 1);

  const first = await request("POST", "/api/admin/sponsors", { token: "master", body: sponsorBody() });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  const second = await request("POST", "/api/admin/sponsors", { token: "master", body: sponsorBody({ title: "Parish Books", link_url: "https://example.com/books" }) });
  assert.equal(second.status, 200);
  await request("POST", "/api/admin/sponsors", { token: "master", body: sponsorBody({ title: "Inactive sponsor", active: false }) });
  await request("POST", "/api/admin/sponsors", { token: "master", body: sponsorBody({ title: "Future sponsor", start_at: "2099-01-01" }) });
  await request("POST", "/api/admin/sponsors", { token: "master", body: sponsorBody({ title: "Past sponsor", end_at: "2020-01-01" }) });

  const guestData = await request("GET", "/api/sponsors/strip");
  assert.equal(guestData.status, 200);
  assert.deepEqual(guestData.data.sponsors.map((s) => s.name), ["Parish Bakery", "Parish Books"]);

  r = mount(h(ui.App));
  await r.flush();
  assert.match(textOf(strip(r)[0]), /Sponsored by Parish Bakery/);
  const link = r.find((n) => n.type === "a" && n.props["aria-label"] === "Sponsored, Parish Bakery")[0];
  assert.ok(link);
  assert.equal(link.props.href, "https://example.com/bakery");
  assert.equal(link.props.target, "_blank");
  assert.match(link.props.rel, /\bnoopener\b/);
  assert.equal(r.find((n) => n.type === "img" && n.props.src === "https://example.com/logo.png").length, 1);

  const order = r.find((n) => n.type === "main" || n.props.className === "sponsor-strip");
  assert.equal(order[0].type, "main");
  assert.equal(order[1].props.className, "sponsor-strip");

  await r.flush();
  assert.match(textOf(strip(r)[0]), /Sponsored by Parish Bakery/);
  env.pathname = "/game";
  H.dirty = true;
  await r.flush();
  assert.match(textOf(strip(r)[0]), /Sponsored by Parish Books/);
  env.pathname = "/worldwide/constitution";
  H.dirty = true;
  await r.flush();
  assert.match(textOf(strip(r)[0]), /Sponsored by Parish Bakery/);

  env.user = null;
  env.pathname = "/game";
  r = mount(h(ui.App));
  await r.flush();
  assert.equal(strip(r).length, 1);

  env.user = { uid: "member", displayName: "Member" };
  env.premium = true;
  env.pathname = "/";
  r = mount(h(ui.App));
  await r.flush();
  assert.equal(strip(r).length, 0);

  getDb().prepare("UPDATE users SET premium_until = ? WHERE id = 'member'").run("2099-01-01T00:00:00.000Z");
  assert.deepEqual((await request("GET", "/api/sponsors/strip", { token: "member" })).data.sponsors, []);
  getDb().prepare("UPDATE users SET premium_until = NULL WHERE id = 'member'").run();

  env.premium = false;
  env.desktop = true;
  r = mount(h(ui.App));
  await r.flush();
  assert.equal(strip(r).length, 0);
  assert.equal(r.find((n) => n.props.className === "desktop-sponsor-column").length, 1);
  assert.match(r.text(), /Go Premium/);

  env.premium = true;
  r = mount(h(ui.App));
  await r.flush();
  assert.equal(r.find((n) => n.props.className === "desktop-sponsor-column").length, 0);
});

test("sponsor strip is hidden on payment pages", async () => {
  for (const route of ["/premium", "/premium/", "/donate"]) {
    env.pathname = route;
    const r = mount(h(ui.App));
    await r.flush();
    assert.equal(strip(r).length, 0, route);
  }
  for (const route of ["/", "/community", "/game", "/worldwide/constitution", "/worldwide/order-of-service", "/more"]) {
    env.pathname = route;
    const r = mount(h(ui.App));
    await r.flush();
    assert.equal(strip(r).length, 1, route);
  }
});

test("sponsor strip is static and does not trap focus", async () => {
  const r = mount(h(ui.App));
  await r.flush();
  const nodes = [];
  walk(strip(r), (node) => nodes.push(node));
  assert.ok(nodes.length > 1);
  for (const node of nodes) {
    assert.doesNotMatch(String(node.props.className || ""), /animate|animation|transition|shimmer|shine|pulse|marquee/i);
    assert.equal(node.props.onKeyDown, undefined);
    assert.equal(node.props["aria-modal"], undefined);
    assert.notEqual(node.props.tabIndex, -1);
  }
  const css = read("src/index.css");
  const rules = [...css.matchAll(/\.sponsor-strip(?:-content|-logo)?\s*\{([^}]*)\}/g)];
  assert.ok(rules.length >= 3);
  for (const rule of rules) {
    for (const declaration of rule[1].matchAll(/(?:animation|transition)\s*:\s*([^;]+);/g)) {
      assert.equal(declaration[1].trim(), "none");
    }
  }
  assert.match(css, /\.sponsor-strip\s*\{[^}]*position:\s*fixed;/);
  assert.match(css, /@media \(min-width: 1024px\)/);
});

test("saving a sponsor requires the banned-category confirmation", async () => {
  const beforeCount = getDb().prepare("SELECT COUNT(*) AS n FROM sponsors").get().n;
  for (const value of [undefined, false, "true", 1]) {
    const result = await request("POST", "/api/admin/sponsors", { token: "master", body: sponsorBody({ category_confirmed: value }) });
    assert.equal(result.status, 400);
  }
  assert.equal(getDb().prepare("SELECT COUNT(*) AS n FROM sponsors").get().n, beforeCount);
  assert.equal((await request("POST", "/api/admin/sponsors", { token: "member", body: sponsorBody() })).status, 403);
  assert.equal((await request("POST", "/api/admin/sponsors", { token: "master", body: sponsorBody({ link_url: "javascript:alert(1)" }) })).status, 400);
  assert.equal((await request("POST", "/api/admin/sponsors", { token: "master", body: sponsorBody({ start_at: "2027-02-02", end_at: "2027-02-01" }) })).status, 400);

  const existing = getDb().prepare("SELECT * FROM sponsors WHERE title = 'Parish Bakery'").get();
  const edit = await request("POST", "/api/admin/sponsors", {
    token: "master",
    body: sponsorBody({ id: existing.id, title: "Changed", category_confirmed: false }),
  });
  assert.equal(edit.status, 400);
  assert.equal(getDb().prepare("SELECT title FROM sponsors WHERE id = ?").get(existing.id).title, "Parish Bakery");

  env.user = { uid: "master", displayName: "Master" };
  let saved = 0;
  const run = async (fn) => { await fn(); saved += 1; };
  const r = mount(h(ui.AdminSponsors, { sponsors: [], run, setConfirm() {} }));
  await r.flush();
  const save = r.button("Save sponsor");
  assert.equal(save.props.disabled, true);
  const name = r.find((n) => n.props.id === "sponsor-title")[0];
  name.props.onChange({ target: { value: "New sponsor" } });
  await r.flush();
  const form = r.find((n) => n.type === "form")[0];
  await form.props.onSubmit({ preventDefault() {} });
  await r.flush();
  assert.equal(saved, 0);
  const checkbox = r.find((n) => n.type === "input" && n.props.type === "checkbox" && n.props.required)[0];
  assert.match(r.text(), /This sponsor is not in a banned category \(alcohol, betting and gambling, adult content, or anything against church teaching\)/);
  checkbox.props.onChange({ target: { checked: true } });
  await r.flush();
  assert.equal(r.button("Save sponsor").props.disabled, false);
  await r.find((n) => n.type === "form")[0].props.onSubmit({ preventDefault() {} });
  await r.flush();
  assert.equal(saved, 1);

  const paused = await request("POST", `/api/admin/sponsors/${existing.id}/pause`, { token: "master", body: {} });
  assert.equal(paused.status, 200);
  assert.equal(getDb().prepare("SELECT active FROM sponsors WHERE id = ?").get(existing.id).active, 0);
});

test("Become a sponsor page shows editable text and contact details", async () => {
  let r = mount(h(ui.MorePage));
  await r.flush();
  assert.equal(r.button("Become a sponsor").props.href, "/become-a-sponsor");

  r = mount(h(ui.BecomeSponsorPage));
  await r.flush();
  assert.match(r.text(), /Become a sponsor/);
  for (const category of ["Alcohol", "Betting and gambling", "Adult content", "Anything against church teaching"]) {
    assert.ok(r.text().includes(category), category);
  }

  const body = { body: "Contact us to sponsor the parish app.", whatsapp: "+234 801 234 5678", email: "sponsors@example.com" };
  assert.equal((await request("POST", "/api/admin/sponsorship", { token: "member", body })).status, 403);
  assert.equal((await request("POST", "/api/admin/sponsorship", { token: "master", body: { ...body, email: "invalid" } })).status, 400);
  assert.equal((await request("POST", "/api/admin/sponsorship", { token: "master", body: { ...body, whatsapp: "abc" } })).status, 400);
  assert.equal((await request("POST", "/api/admin/sponsorship", { token: "master", body })).status, 200);

  env.user = null;
  r = mount(h(ui.BecomeSponsorPage));
  await r.flush();
  assert.match(r.text(), /Contact us to sponsor the parish app\./);
  assert.equal(r.button("+234 801 234 5678").props.href, "https://wa.me/2348012345678");
  assert.equal(r.button("sponsors@example.com").props.href, "mailto:sponsors@example.com");

  env.user = { uid: "master", displayName: "Master" };
  r = mount(h(ui.AdminSponsorshipPage));
  await r.flush();
  assert.equal(r.find((n) => n.props.id === "sponsorship-body")[0].props.value, body.body);
});

test("Home shows the watchword above Visit us and only the address inside it", async () => {
  getDb().prepare("INSERT OR IGNORE INTO home_content (id) VALUES (1)").run();
  getDb().prepare("UPDATE home_content SET watchword = ?, address = ?, service_times = ?, directions_url = ? WHERE id = 1")
    .run("The love and light of the glory of God is our watchword.", "12 Parish Road, Meiran", "Sunday 8 AM", "https://example.com/map");
  const r = mount(h(ui.HomePage));
  await r.flush();
  const text = r.text();
  const watchword = text.indexOf("The love and light of the glory of God is our watchword.");
  const heading = text.indexOf("Visit us");
  assert.ok(watchword >= 0 && heading > watchword, text);
  const section = r.find((n) => n.type === "section" && n.props["aria-labelledby"] === "visit-us-heading")[0];
  assert.ok(section);
  assert.equal(textOf(section), "Visit us12 Parish Road, Meiran");
  assert.equal(getDb().prepare("SELECT service_times FROM home_content WHERE id = 1").get().service_times, "Sunday 8 AM");
});
