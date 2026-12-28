import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { after, beforeEach } from "node:test";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { build } from "esbuild";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  INTERRUPTED_MESSAGE,
  ListenController,
  adjacentChapter,
  nextVerse,
  splitSpeech,
} from "../src/listen.js";
import { setServerReachable } from "../src/offline/state.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bible = [
  ["Genesis", [["In the beginning.", "Second verse."], ["Last verse of Genesis."]]],
  ["Exodus", [["First verse of Exodus."]]],
];
const localEnglish = { lang: "en-US", name: "Local English", localService: true, default: true };
const remoteEnglish = { lang: "en-GB", name: "Remote English", localService: false, default: false };
const french = { lang: "fr-FR", name: "French", localService: true, default: true };

const originalGlobals = new Map();
function setGlobal(name, value) {
  if (!originalGlobals.has(name)) originalGlobals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });
}

let synth;
let storage;
let controllers = [];
let locks = [];
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function create(options = {}) {
  const controller = new ListenController({ mode: "bible", uid: "member", bible, ...options });
  controller.attach();
  controllers.push(controller);
  return controller;
}

function end() {
  const utterance = synth.current;
  assert.ok(utterance, "Expected an active utterance");
  synth.current = null;
  synth.speaking = false;
  utterance.onend?.();
}

function visibility(hidden) {
  document.hidden = hidden;
  document.visibilityState = hidden ? "hidden" : "visible";
  if (hidden) {
    for (const lock of locks) {
      if (!lock.released) {
        lock.released = true;
        lock.dispatchEvent(new Event("release"));
      }
    }
  }
  document.dispatchEvent(new Event("visibilitychange"));
}

function makeLock() {
  const lock = new EventTarget();
  lock.released = false;
  lock.release = async () => {
    lock.released = true;
    lock.dispatchEvent(new Event("release"));
  };
  locks.push(lock);
  return lock;
}

function enableWakeLock(request) {
  navigator.wakeLock = {
    requests: 0,
    async request(type) {
      assert.equal(type, "screen");
      this.requests += 1;
      return request ? request() : makeLock();
    },
  };
  return navigator.wakeLock;
}

beforeEach(() => {
  for (const controller of controllers) controller.detach();
  controllers = [];
  locks = [];
  storage = new Map();
  setServerReachable(true);

  synth = new EventTarget();
  Object.assign(synth, {
    voices: [french, localEnglish],
    spoken: [],
    current: null,
    speaking: false,
    pending: false,
    paused: false,
    getVoices() { return this.voices; },
    speak(utterance) {
      this.spoken.push(utterance);
      this.current = utterance;
      this.speaking = true;
    },
    cancel() {
      const previous = this.current;
      this.current = null;
      this.speaking = false;
      previous?.onerror?.({ error: "interrupted" });
    },
    resume() { this.paused = false; },
  });
  const win = new EventTarget();
  win.speechSynthesis = synth;
  win.SpeechSynthesisUtterance = class {
    constructor(text) { this.text = text; }
  };
  const doc = new EventTarget();
  doc.hidden = false;
  doc.visibilityState = "visible";
  setGlobal("window", win);
  setGlobal("document", doc);
  setGlobal("navigator", { onLine: true });
  setGlobal("localStorage", {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
  });
});

after(() => {
  for (const controller of controllers) controller.detach();
  setServerReachable(true);
  for (const [name, descriptor] of originalGlobals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  }
});

test("Listen starts at Genesis 1:1 and continues through chapters and books", () => {
  const c = create();
  c.play();
  assert.equal(c.getSnapshot().status, "playing");
  assert.equal(synth.current.voice, localEnglish);
  assert.equal(c.getSnapshot().announcement, "Reading Genesis 1:1");
  while (c.getSnapshot().status === "playing") end();
  assert.deepEqual(synth.spoken.map((u) => u.text), [
    "In the beginning.",
    "Second verse.",
    "Last verse of Genesis.",
    "First verse of Exodus.",
  ]);
  assert.equal(c.getSnapshot().status, "finished");
  assert.equal(nextVerse(bible, { book: 0, chapter: 2, verse: 1 }).book, 1);
  assert.deepEqual(adjacentChapter(bible, 0, 2, 1), { book: 1, chapter: 1 });
  assert.deepEqual(adjacentChapter(bible, 1, 1, -1), { book: 0, chapter: 2 });
});

test("Listen supports a chosen verse, pause, resume, stop, and bounded speed", () => {
  const c = create();
  c.play({ book: 0, chapter: 1, verse: 2 });
  assert.equal(synth.current.text, "Second verse.");
  const first = synth.current;

  c.pause();
  assert.equal(c.getSnapshot().status, "paused");
  assert.equal(c.getSnapshot().interrupted, false);
  first.onend();
  assert.equal(c.getSnapshot().position.verse, 2);

  c.resume();
  assert.equal(c.getSnapshot().status, "playing");
  assert.equal(synth.current.text, "Second verse.");

  c.setRate(3);
  assert.equal(c.getSnapshot().rate, 1.5);
  assert.equal(synth.current.rate, 1.5);
  c.setRate(0.1);
  assert.equal(c.getSnapshot().rate, 0.75);
  assert.equal(synth.current.rate, 0.75);

  const last = synth.current;
  c.stop();
  assert.equal(c.getSnapshot().status, "stopped");
  last.onend();
  assert.equal(c.getSnapshot().status, "stopped");
  assert.deepEqual(c.getSnapshot().position, { book: 0, chapter: 1, verse: 2, chunk: 0 });
});

test("Listen remembers each member's position across visits", () => {
  const c = create();
  c.play({ book: 0, chapter: 2, verse: 1 });
  c.setRate(1.25);
  c.detach();

  const restored = create();
  assert.equal(restored.getSnapshot().status, "idle");
  assert.equal(restored.getSnapshot().hasSaved, true);
  assert.deepEqual(restored.getSnapshot().position, { book: 0, chapter: 2, verse: 1, chunk: 0 });
  assert.equal(restored.getSnapshot().rate, 1.25);

  const other = create({ uid: "another-member" });
  assert.equal(other.getSnapshot().hasSaved, false);
  assert.deepEqual(other.getSnapshot().position, { book: 0, chapter: 1, verse: 1, chunk: 0 });

  restored.resume();
  assert.equal(synth.current.text, "Last verse of Genesis.");
});

test("Daily Commit reads the verse and then its explanation", () => {
  const reading = { reference: "John 3:16", text: "For God so loved the world.", explanation: "This verse describes God's love." };
  const c = create({ mode: "daily", bible: null, reading });
  c.play();
  end();
  assert.equal(c.getSnapshot().announcement, "Reading Explanation of John 3:16");
  end();
  assert.deepEqual(synth.spoken.map((u) => u.text), [reading.text, reading.explanation]);
  assert.equal(c.getSnapshot().status, "finished");

  c.play();
  end();
  c.stop();
  const restored = create({ mode: "daily", bible: null, reading });
  assert.equal(restored.getSnapshot().position.part, 1);
  const changed = create({ mode: "daily", bible: null, reading: { ...reading, text: "Another day." } });
  assert.equal(changed.getSnapshot().hasSaved, false);
});

test("Every KJV verse is split into short chunks without losing text", () => {
  const full = JSON.parse(gunzipSync(fs.readFileSync(path.join(root, "public/kjv-c607da40c0.json.gz"))).toString("utf8"));
  for (const [, chapters] of full) {
    for (const chapter of chapters) {
      for (const verse of chapter) {
        const chunks = splitSpeech(verse);
        assert.ok(chunks.every((chunk) => chunk.length > 0 && chunk.length <= 140));
        assert.equal(chunks.join(" "), verse.replace(/\s+/g, " ").trim());
      }
    }
  }
  assert.deepEqual(splitSpeech(""), []);
  assert.ok(splitSpeech("a".repeat(300)).every((chunk) => chunk.length <= 140));
});

test("Offline listening uses a local English voice or shows a clear message", () => {
  navigator.onLine = false;
  synth.voices = [remoteEnglish, french];
  const c = create();
  c.play();
  assert.equal(c.getSnapshot().status, "stopped");
  assert.match(c.getSnapshot().error, /offline.*no offline English voice/i);
  assert.equal(synth.spoken.length, 0);

  synth.voices = [remoteEnglish, localEnglish];
  c.play();
  assert.equal(c.getSnapshot().status, "playing");
  assert.equal(synth.current.voice, localEnglish);
  c.stop();

  navigator.onLine = true;
  setServerReachable(false);
  synth.voices = [remoteEnglish];
  c.play();
  assert.match(c.getSnapshot().error, /offline/i);

  setServerReachable(true);
  c.play();
  assert.equal(synth.current.voice, remoteEnglish);
  navigator.onLine = false;
  window.dispatchEvent(new Event("offline"));
  assert.equal(c.getSnapshot().status, "stopped");
  assert.match(c.getSnapshot().error, /offline/i);
});

test("Listen reports unsupported browsers and waits for asynchronously loaded voices", async () => {
  const c = create();
  synth.voices = [];
  c.play();
  assert.equal(synth.spoken.length, 0);
  synth.voices = [localEnglish];
  synth.dispatchEvent(new Event("voiceschanged"));
  assert.equal(synth.current.text, "In the beginning.");
  c.stop();

  delete window.speechSynthesis;
  c.play();
  assert.match(c.getSnapshot().error, /does not support reading aloud/);
  await tick();
});

test("Listening works without Wake Lock support", () => {
  const c = create();
  assert.equal(c.getSnapshot().wakeSupported, false);
  c.setKeepScreenOn(true);
  c.play();
  assert.equal(c.getSnapshot().status, "playing");
  c.pause();
  c.resume();
  c.stop();
  assert.equal(c.getSnapshot().status, "stopped");
  assert.equal(c.getSnapshot().wakeError, "");
});

test("Wake Lock is remembered, reacquired when visible, and released on stop", async () => {
  const wake = enableWakeLock();
  const c = create();
  assert.equal(c.getSnapshot().wakeSupported, true);
  c.setKeepScreenOn(true);
  assert.equal(wake.requests, 0);

  c.play();
  await tick();
  assert.equal(wake.requests, 1);
  assert.equal(locks[0].released, false);

  visibility(true);
  visibility(false);
  await tick();
  assert.equal(wake.requests, 2);
  assert.equal(locks[1].released, false);

  c.stop();
  await tick();
  assert.equal(locks[1].released, true);

  const restored = create();
  assert.equal(restored.getSnapshot().keepScreenOn, true);
  restored.resume();
  await tick();
  assert.equal(locks[2].released, false);
  restored.setKeepScreenOn(false);
  await tick();
  assert.equal(locks[2].released, true);
  assert.equal(restored.getSnapshot().status, "playing");
});

test("Wake Lock handles pending requests and rejected requests", async () => {
  let resolveLock;
  enableWakeLock(() => new Promise((resolve) => { resolveLock = resolve; }));
  const c = create();
  c.setKeepScreenOn(true);
  c.play();
  c.stop();
  const pending = makeLock();
  resolveLock(pending);
  await tick();
  assert.equal(pending.released, true);

  enableWakeLock(() => Promise.reject(new Error("Denied")));
  c.play();
  await tick();
  assert.equal(c.getSnapshot().status, "playing");
  assert.match(c.getSnapshot().wakeError, /could not be kept on/);
});

test("Interrupted reading after the screen locks can be resumed", async () => {
  enableWakeLock();
  const c = create();
  c.setKeepScreenOn(true);
  c.play({ book: 0, chapter: 1, verse: 2 });
  await tick();

  visibility(true);
  synth.current.onerror({ error: "interrupted" });
  visibility(false);
  assert.equal(c.getSnapshot().status, "paused");
  assert.equal(c.getSnapshot().interrupted, true);
  assert.equal(c.getSnapshot().announcement, INTERRUPTED_MESSAGE);
  assert.equal(INTERRUPTED_MESSAGE, "Reading paused. Tap to continue.");

  c.resume();
  await tick();
  assert.equal(c.getSnapshot().interrupted, false);
  assert.equal(synth.current.text, "Second verse.");
  assert.equal(locks.at(-1).released, false);

  visibility(true);
  synth.speaking = false;
  visibility(false);
  assert.equal(c.getSnapshot().status, "paused");
  assert.equal(c.getSnapshot().interrupted, true);
});

test("Play from a chapter reads every verse, then the next chapter and the next book", () => {
  const full = JSON.parse(gunzipSync(fs.readFileSync(path.join(root, "public/kjv-c607da40c0.json.gz"))).toString("utf8"));
  const c = create({ bible: full });
  const heard = [];
  c.subscribe((state) => {
    const { book, chapter, verse } = state.position;
    const label = `${book}:${chapter}:${verse}`;
    if (state.status === "playing" && heard.at(-1) !== label) heard.push(label);
  });
  c.play({ book: 0, chapter: 49, verse: 1 });
  while (c.getSnapshot().position.book === 0 || c.getSnapshot().position.verse < 3) end();
  const expected = [
    ...full[0][1][48].map((_, i) => `0:49:${i + 1}`),
    ...full[0][1][49].map((_, i) => `0:50:${i + 1}`),
    "1:1:1", "1:1:2", "1:1:3",
  ];
  assert.deepEqual(heard, expected);
});

test("A single verse is read alone and the saved listening place is kept", () => {
  const c = create();
  c.play({ book: 0, chapter: 2, verse: 1 });
  c.stop();

  c.play({ book: 0, chapter: 1, verse: 1 }, { single: true });
  assert.equal(c.getSnapshot().single, true);
  assert.equal(synth.current.text, "In the beginning.");
  c.pause();
  c.resume();
  assert.equal(c.getSnapshot().single, true, "resume keeps reading one verse");
  end();
  assert.equal(synth.current, null, "nothing else is read");
  assert.equal(c.getSnapshot().status, "stopped");
  assert.equal(c.getSnapshot().announcement, "Finished reading Genesis 1:1.");
  assert.deepEqual(c.getSnapshot().position, { book: 0, chapter: 2, verse: 1, chunk: 0 });
  assert.deepEqual(create().getSnapshot().position, { book: 0, chapter: 2, verse: 1, chunk: 0 });

  c.play({ book: 0, chapter: 1, verse: 2 }, { single: true });
  c.stop();
  assert.equal(c.getSnapshot().single, false);
  c.resume();
  assert.equal(synth.current.text, "Last verse of Genesis.");
});

test("Listening continues when the phone loses the end of a verse", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const c = create();
  c.play();
  synth.current.onstart?.();
  t.mock.timers.tick(3000);
  assert.equal(synth.spoken.length, 1, "a verse that is still being spoken is left alone");
  synth.speaking = false;
  t.mock.timers.tick(1000);
  assert.equal(synth.spoken.length, 2);
  assert.equal(c.getSnapshot().position.verse, 2);

  // A late end event from the first verse must not skip a verse.
  synth.spoken[0].onend();
  assert.equal(c.getSnapshot().position.verse, 2);
});

test("Listening retries speech that the phone drops or interrupts, then explains the problem", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const c = create();
  c.play();
  synth.current.onerror({ error: "interrupted" });
  assert.equal(c.getSnapshot().status, "playing");
  t.mock.timers.tick(250);
  assert.equal(synth.spoken.length, 2);
  assert.equal(synth.current.text, "In the beginning.");
  synth.current.onstart?.();
  end();
  assert.equal(c.getSnapshot().position.verse, 2);

  // The engine accepts requests but never speaks.
  synth.speak = function speak(utterance) { this.spoken.push(utterance); };
  c.play({ book: 0, chapter: 1, verse: 1 });
  for (let i = 0; i < 3000; i++) t.mock.timers.tick(11);
  assert.equal(c.getSnapshot().status, "stopped");
  assert.match(c.getSnapshot().error, /could not speak/);
  assert.equal(c.getSnapshot().position.verse, 1, "no verse is skipped silently");
});

test("Listening moves on from a stuck engine and clears speech left by another page", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  let cancelled = 0;
  const cancel = synth.cancel;
  synth.cancel = function count() { cancelled += 1; cancel.call(this); };
  synth.speaking = true;
  const c = create();
  c.play();
  assert.equal(cancelled, 1);
  synth.current.onstart?.();
  t.mock.timers.tick(60000);
  assert.ok(synth.spoken.length >= 2);
  assert.equal(synth.spoken[1].text, "Second verse.");
});

test("Listen controls render accessible labels and hide unsupported Wake Lock", async () => {
  const result = await build({
    stdin: {
      contents: `export { default } from "./src/components/ListenControls.jsx";`,
      resolveDir: root,
      loader: "jsx",
    },
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    jsx: "automatic",
    external: ["react", "react-dom", "react/jsx-runtime"],
    logLevel: "silent",
    plugins: [{
      name: "mock-context",
      setup(b) {
        b.onResolve({ filter: /context\/AuthContext$/ }, () => ({ path: "auth", namespace: "mock" }));
        b.onResolve({ filter: /components\/OfflineStatus$/ }, () => ({ path: "offline", namespace: "mock" }));
        b.onLoad({ filter: /.*/, namespace: "mock" }, (args) => ({
          contents: args.path === "auth"
            ? "export const useAuth = () => ({ user: null });"
            : "export const useOnline = () => true;",
          loader: "js",
        }));
      },
    }],
  });
  const module = { exports: {} };
  const { createRequire } = await import("node:module");
  new Function("require", "module", "exports", result.outputFiles[0].text)(
    createRequire(path.join(root, "package.json")), module, module.exports,
  );
  const Controls = module.exports.default;
  const c = create();
  const render = () => renderToStaticMarkup(React.createElement(Controls, { controller: c, state: c.getSnapshot() }));

  let html = render();
  for (const label of ["Play reading", "Pause reading", "Resume reading", "Stop reading", "Reading speed"]) {
    assert.ok(html.includes(label), label);
  }
  assert.match(html, /aria-live="polite"/);
  assert.doesNotMatch(html, /Keep screen on while listening/);

  enableWakeLock();
  c.update({ wakeSupported: true });
  c.play();
  c.interrupt();
  html = render();
  assert.match(html, /Keep screen on while listening/);
  assert.match(html, /Reading paused\. Tap to continue\./);
});
