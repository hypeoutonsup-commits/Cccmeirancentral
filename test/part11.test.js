import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { Window } from "happy-dom";
import { polishLongText, titleCase } from "../brand.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-part11-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";
process.env.WORLDWIDE_SKIP_FETCH = "1";
process.env.PUBLIC_APP_URL = "https://app.example.test";

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb } = await import("../db.js");

setTestVerifier(async (token) => {
  if (!/^[a-z][a-z0-9-]{0,40}$/.test(token)) throw Object.assign(new Error("Invalid token"), { status: 401 });
  return { uid: token, email: `${token}@example.com`, name: token === "master" ? "Master Admin" : "Ada Member", picture: "" };
});

const server = http.createServer((req, res) => handleApi(req, res));
let base;

async function request(method, url, { token = "member", body } = {}) {
  const response = await fetch(base + url, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const type = response.headers.get("content-type") || "";
  const data = type.includes("json") ? await response.json() : await response.text();
  return { status: response.status, data, type };
}

before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  await request("GET", "/api/me", { token: "master" });
  await request("GET", "/api/me", { token: "member" });
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(dir, { recursive: true, force: true });
});

test("tagline and Hallelujah Cup name are public, editable, and old contest links stay", async () => {
  const config = await request("GET", "/api/config", { token: null });
  assert.equal(config.data.tagline, "The No. 1 social, gamified app by CCC Meiran Central Parish.");
  assert.equal(config.data.cup_name, "Hallelujah Cup");
  assert.equal(config.data.tour.length, 3);

  assert.equal((await request("POST", "/api/admin/church-information", { token: "member", body: { tagline: "Nope" } })).status, 403);
  const saved = await request("POST", "/api/admin/church-information", {
    token: "master",
    body: { tagline: "A warm parish app.", cup_name: "Hallelujah Cup", tour: ["One", "Two", "Three"] },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.tagline, "A warm parish app.");
  const again = await request("GET", "/api/config", { token: null });
  assert.equal(again.data.tagline, "A warm parish app.");
  await request("POST", "/api/admin/church-information", {
    token: "master",
    body: {
      tagline: "The No. 1 social, gamified app by CCC Meiran Central Parish.",
      cup_name: "Hallelujah Cup",
      tour: [
        "Read and listen. Open the Bible, hear it read aloud, and tap Explain on any verse.",
        "Play and win. Practice with Bible games and join the Hallelujah Cup.",
        "Grow together. Join a team, follow a prayer journey, and invite a friend.",
      ],
    },
  });

  const app = fs.readFileSync(path.join(root, "src/App.jsx"), "utf8");
  assert.match(app, /path="\/game"/);
  const hub = fs.readFileSync(path.join(root, "src/pages/GameHubPage.jsx"), "utf8");
  assert.match(hub, /tab=contests/);
  assert.match(hub, /brand\.cup_name/);
});

test("copy export is admin-only and contains no secrets", async () => {
  assert.equal((await request("GET", "/api/admin/app-text", { token: null })).status, 401);
  assert.equal((await request("GET", "/api/admin/app-text", { token: "member" })).status, 403);
  const file = await request("GET", "/api/admin/app-text", { token: "master" });
  assert.equal(file.status, 200);
  assert.match(file.type, /text\/plain/);
  assert.match(file.data, /Hallelujah Cup/);
  assert.match(file.data, /The No. 1 social, gamified app/);
  assert.doesNotMatch(file.data, /testsecret|MASTER_ADMIN|Bearer /);
  assert.doesNotMatch(file.data, /Ada Member|member@example.com/);
});

test("welcome tour is stored once after onboarding", async () => {
  const db = getDb();
  db.prepare("UPDATE users SET onboarding_completed_at = ?, welcome_tour_seen_at = NULL WHERE id = 'member'").run(new Date().toISOString());
  const me = await request("GET", "/api/me", { token: "member" });
  assert.equal(me.data.welcome_tour_seen, false);
  assert.equal(me.data.onboarding_completed, true);
  const seen = await request("POST", "/api/welcome-tour", { token: "member", body: {} });
  assert.equal(seen.status, 200);
  const afterSeen = await request("GET", "/api/me", { token: "member" });
  assert.equal(afterSeen.data.welcome_tour_seen, true);
  const again = await request("POST", "/api/welcome-tour", { token: "member", body: {} });
  assert.equal(again.status, 200);
  assert.equal(db.prepare("SELECT welcome_tour_seen_at FROM users WHERE id = 'member'").get().welcome_tour_seen_at != null, true);
});

test("saving the Hallelujah Cup email preference succeeds and the route exists", async () => {
  const off = await request("POST", "/api/account/contest-email", { token: "member", body: { email_contests: false } });
  assert.equal(off.status, 200, JSON.stringify(off.data));
  assert.equal(getDb().prepare("SELECT email_contests FROM users WHERE id = 'member'").get().email_contests, 0);
  assert.equal((await request("GET", "/api/profile", { token: "member" })).data.email_contests, false);

  const on = await request("POST", "/api/account/contest-email", { token: "member", body: { email_contests: true } });
  assert.equal(on.status, 200, JSON.stringify(on.data));
  assert.equal((await request("GET", "/api/profile", { token: "member" })).data.email_contests, true);
});

test("member screens use Hallelujah Cup, grouped menus, and tidy Bible controls", async () => {
  const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
  for (const file of [
    "src/pages/GameHubPage.jsx",
    "src/pages/GamePage.jsx",
    "src/pages/HallOfFamePage.jsx",
    "src/pages/MorePage.jsx",
    "src/pages/TeamsPage.jsx",
    "src/pages/ProfilePage.jsx",
    "src/pages/HomePage.jsx",
  ]) {
    const visible = read(file).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "").replace(/<[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/[^>]+>/g, "");
    assert.doesNotMatch(visible, />\s*Contests\s*</, file);
    assert.doesNotMatch(visible, /title="Contests"/, file);
  }
  assert.match(read("src/pages/HallOfFamePage.jsx"), /champions/);
  assert.match(read("src/pages/MorePage.jsx"), /Devotion/);
  assert.match(read("src/pages/MorePage.jsx"), /Play/);
  assert.match(read("src/pages/MorePage.jsx"), /My account/);
  assert.match(read("src/pages/AdminPage.jsx"), /Content/);
  assert.match(read("src/pages/AdminPage.jsx"), /Hallelujah Cup \(contests\)/);
  for (const label of ["Events", "Announcements", "Message", "Hymns", "Needs", "Reports", "Members", "Payments and Premium", "Church information", "Audit log"]) {
    assert.match(read("src/pages/AdminPage.jsx"), new RegExp(label));
  }
  assert.match(read("src/App.jsx"), /!== "\/admin" && <SponsorStrip/);
  assert.match(read("src/pages/CommunityPage.jsx"), /tab-row/);
  assert.doesNotMatch(read("src/pages/CommunityPage.jsx"), /flex-wrap/);
  assert.match(read("src/pages/CommunityPage.jsx"), /aria-label="Community"/);

  const bible = read("src/pages/BiblePage.jsx");
  const searchAt = bible.indexOf("Search the Bible");
  const chooseAt = bible.indexOf("Choose a Bible passage");
  const listenAt = bible.indexOf("Listen to the Bible");
  assert.ok(searchAt > 0 && chooseAt > searchAt && listenAt > chooseAt);
  assert.match(bible, /bible-play-help/);
  assert.match(bible, /sr-only/);
  assert.match(bible, /Play reads the whole of/);
  const listen = read("src/components/ListenControls.jsx");
  for (const label of ["Play reading", "Pause reading", "Resume reading", "Stop reading", "Keep screen on while listening"]) {
    assert.match(listen, new RegExp(label));
  }
  assert.match(listen, /listen-actions/);
  assert.match(read("src/brandClient.js"), /Africa\/Lagos/);
  assert.match(read("src/components/NewsCard.jsx"), /sameLine/);
  assert.match(read("src/pages/InvitePage.jsx"), /brand\.tagline/);
  assert.match(read("src/pages/LoginPage.jsx"), /brand\.tagline/);
});

test("long pages use courtesy credits and quieter wording", async () => {
  assert.equal(titleCase("Order Of Service For Naming Ceremony"), "Order of Service for Naming Ceremony");
  assert.equal(polishLongText("Culled from http://www.celestialnewsonline.com"), "Courtesy: celestialnewsonline.com");
  assert.match(polishLongText("mandatory to Christen a child"), /mandatory to christen a child/);
  const naming = await request("GET", "/api/worldwide/documents/naming", { token: "member" });
  if (naming.status === 200) {
    assert.doesNotMatch(naming.data.document.body_text, /http:\/\/www\.celestialnewsonline\.com/);
    assert.match(naming.data.document.body_text, /Courtesy: celestialnewsonline\.com/);
    assert.doesNotMatch(naming.data.document.body_text, /Christen a child/);
  }
  const page = fs.readFileSync(path.join(root, "src/pages/WorldwidePage.jsx"), "utf8");
  assert.match(page, /CourtesyLine/);
  assert.doesNotMatch(page, />Original page</);
});

test("built screens show the new names and keep old routes", async () => {
  const win = new Window({ url: "https://app.example.test/", width: 390, height: 800 });
  const outfile = path.join(dir, "client.cjs");
  await build({
    stdin: {
      contents: `
        export { default as React } from "react";
        export { createRoot } from "react-dom/client";
        export { MemoryRouter } from "react-router-dom";
        export { AuthProvider } from "./src/context/AuthContext.jsx";
        export { default as GameHubPage } from "./src/pages/GameHubPage.jsx";
        export { default as CommunityPage } from "./src/pages/CommunityPage.jsx";
        export { default as MorePage } from "./src/pages/MorePage.jsx";
        export { default as HomePage } from "./src/pages/HomePage.jsx";
        export { default as BiblePage } from "./src/pages/BiblePage.jsx";
      `,
      resolveDir: root,
      loader: "jsx",
    },
    outfile,
    bundle: true,
    platform: "node",
    format: "cjs",
    jsx: "automatic",
    logLevel: "silent",
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env": "{}" },
    plugins: [{
      name: "mocks",
      setup(b) {
        b.onResolve({ filter: /(firebase\/|^\.\/)config$/ }, () => ({ path: "config", namespace: "mock" }));
        b.onResolve({ filter: /^firebase\/auth$/ }, () => ({ path: "auth", namespace: "mock" }));
        b.onLoad({ filter: /.*/, namespace: "mock" }, (args) => ({
          contents: args.path === "auth"
            ? `export const onAuthStateChanged = (_auth, fn) => { queueMicrotask(() => fn(null)); return () => {}; };
               export const getAuth = () => ({ currentUser: null });
               export const signOut = async () => {};
               export const getRedirectResult = async () => null;
               export class GoogleAuthProvider { setCustomParameters() {} addScope() {} }
               export const signInWithPopup = async () => {};
               export const signInWithRedirect = async () => {};`
            : `export const auth = { currentUser: null }; export const authPersistence = Promise.resolve();`,
          loader: "js",
        }));
      },
    }],
  });
  const module = { exports: {} };
  const { createRequire } = await import("node:module");
  new Function("require", "module", "exports", fs.readFileSync(outfile, "utf8"))(createRequire(path.join(root, "package.json")), module, module.exports);
  const client = module.exports;

  for (const name of ["window", "document", "localStorage", "sessionStorage", "HTMLElement", "Node", "Event", "CustomEvent", "MutationObserver"]) {
    Object.defineProperty(globalThis, name, { configurable: true, value: win[name] || win });
  }
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: win.navigator });
  Object.defineProperty(globalThis, "window", { configurable: true, value: win });
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (!url.startsWith("/")) throw new TypeError("Blocked");
    return fetch(base + url);
  };

  const show = (element, at) => {
    const holder = win.document.createElement("div");
    win.document.body.appendChild(holder);
    const view = client.createRoot(holder);
    view.render(client.React.createElement(client.MemoryRouter, { initialEntries: [at] }, client.React.createElement(client.AuthProvider, null, element)));
    return view;
  };
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const until = async (check, label) => {
    const end = Date.now() + 5000;
    while (Date.now() < end) {
      if (check()) return;
      await wait(20);
    }
    throw new Error(`${label}\n${win.document.body.textContent}`);
  };

  const hub = show(client.React.createElement(client.GameHubPage), "/game");
  await until(() => win.document.body.textContent.includes("Hallelujah Cup"), "cup tile");
  const visible = [...win.document.querySelectorAll("a, button, h1, h2, span")].filter((item) => !item.closest("[aria-hidden='true']")).map((item) => item.textContent).join(" ");
  assert.equal(visible.includes("Contests"), false);
  const cup = [...win.document.querySelectorAll("a")].find((item) => item.textContent.includes("Hallelujah Cup"));
  assert.equal(cup.getAttribute("href"), "/game?tab=contests");
  hub.unmount();

  const community = show(client.React.createElement(client.CommunityPage), "/community");
  await until(() => win.document.querySelector('[role="tablist"]'), "tabs");
  const row = win.document.querySelector('[aria-label="Community"]');
  assert.equal(row.className.includes("tab-row"), true);
  assert.deepEqual([...row.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent.trim()), ["Posts", "Events", "Prayer", "Hymns", "Message"]);
  community.unmount();
  await win.happyDOM.close();
});
