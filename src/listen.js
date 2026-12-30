import { isOffline } from "./offline/state.js";

export const MIN_RATE = 0.75;
export const MAX_RATE = 1.5;
export const INTERRUPTED_MESSAGE = "Reading paused. Tap to continue.";
const WAKE_KEY = "ccc-listen-wake-lock";
const SPEAK_FAILED = "Reading stopped because the browser could not speak. Press Play to try again.";
const WATCH_MS = 500;
const START_GRACE_MS = 2000;
const RETRY_MS = 250;
const MAX_RETRIES = 3;
const CHARS_PER_SECOND = 13;

// Browsers can garbage-collect an utterance that is still being spoken, and then its end event never
// arrives. Holding a reference here keeps each one alive until it reports back.
const retained = new Set();

function retain(utterance) {
  retained.add(utterance);
  if (retained.size > 20) retained.delete(retained.values().next().value);
}

let activeController = null;

function readStorage(key) {
  try {
    const value = globalThis.localStorage?.getItem(key);
    return value ? JSON.parse(value) : null;
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(value));
  } catch {
    // Listening still works if browser storage is unavailable.
  }
}

export function clampRate(value) {
  const rate = Number(value);
  if (!Number.isFinite(rate)) return 1;
  return Math.min(MAX_RATE, Math.max(MIN_RATE, rate));
}

// Chrome stops some voices after about 15 seconds, so a chunk must stay under that at the slowest speed.
export function splitSpeech(text, maxLength = 120) {
  let rest = String(text || "").replace(/\s+/g, " ").trim();
  const chunks = [];
  while (rest.length > maxLength) {
    const window = rest.slice(0, maxLength + 1);
    let cut = -1;
    for (const pattern of [/[.!?]["')\]]?\s/g, /[;:,]\s/g, /\s/g]) {
      let match;
      let candidate = -1;
      while ((match = pattern.exec(window))) {
        const end = match.index + match[0].length;
        if (end <= maxLength + 1) candidate = end;
      }
      if (candidate >= Math.min(40, maxLength / 2)) {
        cut = candidate;
        break;
      }
    }
    if (cut <= 0) cut = maxLength;
    const chunk = rest.slice(0, cut).trim();
    if (chunk) chunks.push(chunk);
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

export function findBibleBook(bible, book) {
  if (!bible || book == null) return -1;
  const name = String(book).trim().toLowerCase();
  if (name === "psalm") return bible.findIndex(([entry]) => entry === "Psalms");
  return bible.findIndex(([entry]) => entry.toLowerCase() === name);
}

export function verseText(bible, position) {
  if (!bible || !position) return "";
  return bible[position.book]?.[1]?.[position.chapter - 1]?.[position.verse - 1] || "";
}

export function bibleReference(bible, position) {
  if (!bible || !position || !bible[position.book]) return "";
  const [name] = bible[position.book];
  return `${name === "Psalms" ? "Psalm" : name} ${position.chapter}:${position.verse}`;
}

export function nextVerse(bible, position) {
  if (!bible || !position) return null;
  for (let book = position.book; book < bible.length; book++) {
    const chapters = bible[book]?.[1] || [];
    const firstChapter = book === position.book ? position.chapter : 1;
    for (let chapter = firstChapter; chapter <= chapters.length; chapter++) {
      const verses = chapters[chapter - 1] || [];
      const verse = book === position.book && chapter === position.chapter ? position.verse + 1 : 1;
      for (let v = verse; v <= verses.length; v++) {
        if (verses[v - 1]) return { book, chapter, verse: v, chunk: 0 };
      }
    }
  }
  return null;
}

export function adjacentChapter(bible, book, chapter, direction) {
  if (!bible) return null;
  let b = book;
  let c = chapter + direction;
  if (c > (bible[b]?.[1]?.length || 0)) {
    b += 1;
    c = 1;
  } else if (c < 1) {
    b -= 1;
    c = bible[b]?.[1]?.length || 0;
  }
  if (b < 0 || b >= bible.length || !bible[b]?.[1]?.[c - 1]) return null;
  return { book: b, chapter: c };
}

export function selectEnglishVoice(voices, offline = isOffline()) {
  const english = Array.from(voices || []).filter((voice) => /^en(?:[-_]|$)/i.test(String(voice?.lang || "")));
  const available = offline ? english.filter((voice) => voice.localService === true) : english;
  return available.find((voice) => voice.localService && voice.default)
    || available.find((voice) => voice.localService)
    || available.find((voice) => voice.default)
    || available[0]
    || null;
}

/** Prefers a voice stored on the device while there is no connection, and otherwise tries any voice. */
export function currentVoice(voices) {
  return selectEnglishVoice(voices, isOffline()) || selectEnglishVoice(voices, false);
}

export function wakeLockSupported() {
  try {
    return typeof navigator !== "undefined" && typeof navigator.wakeLock?.request === "function";
  } catch {
    return false;
  }
}

function speechApi() {
  const win = typeof window !== "undefined" ? window : globalThis;
  const synth = win.speechSynthesis;
  const Utterance = win.SpeechSynthesisUtterance || globalThis.SpeechSynthesisUtterance;
  return synth && Utterance ? { synth, Utterance } : null;
}

function getVoices() {
  try {
    return speechApi()?.synth.getVoices() || [];
  } catch {
    return [];
  }
}

function hidden() {
  return typeof document !== "undefined" && Boolean(document.hidden || document.visibilityState === "hidden");
}

export function voiceMessage() {
  if (!speechApi()) return "This browser does not support reading aloud. Try a browser that supports speech synthesis.";
  return "No English voice is available on this device. Enable or install an English voice in your device settings to listen.";
}

function dailySignature(reading) {
  return JSON.stringify([reading?.date || "", reading?.reference || "", reading?.text || "", reading?.explanation || ""]);
}

export class ListenController {
  constructor({ mode = "bible", uid = "", bible = null, reading = null } = {}) {
    this.mode = mode;
    this.bible = bible;
    this.reading = reading;
    this.storageKey = `ccc-listen-${mode}:${uid || "guest"}`;
    this.listeners = new Set();
    this.token = 0;
    this.utterance = null;
    this.lock = null;
    this.lockPending = null;
    this.voiceTimer = null;
    this.voiceCleanup = null;
    this.watchTimer = null;
    this.retryTimer = null;
    this.retries = 0;
    this.beforeSingle = null;
    this.currentVoice = null;
    this.hiddenDuringUtterance = false;
    this.attached = false;

    const saved = readStorage(this.storageKey);
    const validSaved = saved && this.validPosition(saved.position)
      && (mode !== "daily" || saved.signature === dailySignature(reading));
    this.state = {
      status: "idle",
      single: false,
      position: validSaved ? { ...saved.position } : this.initialPosition(),
      hasSaved: Boolean(validSaved && !saved.finished),
      finished: Boolean(validSaved && saved.finished),
      rate: clampRate(saved?.rate ?? 1),
      keepScreenOn: readStorage(WAKE_KEY) === true,
      wakeSupported: wakeLockSupported(),
      interrupted: false,
      error: "",
      wakeError: "",
      announcement: "",
    };

    this.onVisibility = this.onVisibility.bind(this);
    this.onConnectivity = this.onConnectivity.bind(this);
    this.onPageHide = this.onPageHide.bind(this);
    this.onVoicesChanged = this.onVoicesChanged.bind(this);
  }

  initialPosition() {
    return this.mode === "daily" ? { part: 0, chunk: 0 } : { book: 0, chapter: 1, verse: 1, chunk: 0 };
  }

  segments() {
    return [this.reading?.text || "", this.reading?.explanation || ""];
  }

  textAt(position) {
    if (!position) return "";
    if (this.mode === "daily") return this.segments()[position.part] || "";
    return verseText(this.bible, position);
  }

  validPosition(position) {
    if (!position || typeof position !== "object") return false;
    if (this.mode === "daily") {
      if (!Number.isInteger(position.part) || position.part < 0 || position.part > 1) return false;
    } else if (![position.book, position.chapter, position.verse].every(Number.isInteger)) {
      return false;
    }
    const chunks = splitSpeech(this.textAt(position));
    return chunks.length > 0 && Number.isInteger(position.chunk) && position.chunk >= 0 && position.chunk < chunks.length;
  }

  getSnapshot() {
    return this.state;
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  update(changes) {
    this.state = { ...this.state, ...changes };
    for (const listener of this.listeners) listener(this.state);
  }

  save() {
    if (this.state.single) {
      writeStorage(this.storageKey, { ...(readStorage(this.storageKey) || {}), rate: this.state.rate });
      return;
    }
    if (!this.state.hasSaved && !this.state.finished) {
      const previous = readStorage(this.storageKey);
      if (previous || this.state.rate !== 1) {
        writeStorage(this.storageKey, {
          ...(previous || {}),
          rate: this.state.rate,
        });
      }
      return;
    }
    writeStorage(this.storageKey, {
      position: this.state.position,
      finished: this.state.finished,
      rate: this.state.rate,
      ...(this.mode === "daily" ? { signature: dailySignature(this.reading) } : {}),
    });
  }

  attach() {
    if (this.attached) return;
    this.attached = true;
    if (typeof document !== "undefined") {
      document.addEventListener?.("visibilitychange", this.onVisibility);
      document.addEventListener?.("freeze", this.onPageHide);
    }
    if (typeof window !== "undefined") {
      window.addEventListener?.("pagehide", this.onPageHide);
      window.addEventListener?.("online", this.onConnectivity);
      window.addEventListener?.("offline", this.onConnectivity);
    }
    const api = speechApi();
    if (api) {
      if (api.synth.addEventListener) api.synth.addEventListener("voiceschanged", this.onVoicesChanged);
    }
    this.update({ keepScreenOn: readStorage(WAKE_KEY) === true, wakeSupported: wakeLockSupported() });
  }

  detach() {
    if (this.state.status === "playing" || this.state.status === "paused") {
      this.stop();
    } else {
      this.cancel();
      this.releaseWakeLock();
    }
    if (typeof document !== "undefined") {
      document.removeEventListener?.("visibilitychange", this.onVisibility);
      document.removeEventListener?.("freeze", this.onPageHide);
    }
    if (typeof window !== "undefined") {
      window.removeEventListener?.("pagehide", this.onPageHide);
      window.removeEventListener?.("online", this.onConnectivity);
      window.removeEventListener?.("offline", this.onConnectivity);
    }
    const api = speechApi();
    if (api?.synth.removeEventListener) api.synth.removeEventListener("voiceschanged", this.onVoicesChanged);
    this.attached = false;
  }

  label(position = this.state.position) {
    if (this.mode === "daily") {
      const reference = this.reading?.reference || "Daily Commit";
      return position?.part === 1 ? `Explanation of ${reference}` : reference;
    }
    return bibleReference(this.bible, position);
  }

  /**
   * Reads from a position to the end of the Bible (or daily reading).
   * With `single`, reads only that verse (or up to `until`) and keeps the saved listening place unchanged.
   */
  play(position, { single = false, until = 0 } = {}) {
    let start;
    if (position) {
      start = { ...position, chunk: position.chunk || 0 };
    } else if (this.state.finished) {
      start = this.firstAvailable();
    } else {
      start = { ...this.state.position };
      if (!this.validPosition(start)) start = this.firstAvailable();
    }
    if (!start || !this.validPosition(start)) {
      this.update({ error: "There is no text available to read." });
      return false;
    }

    if (activeController && activeController !== this) activeController.stop();
    activeController = this;
    this.cancel();
    this.clearEngine();
    this.retries = 0;
    this.hiddenDuringUtterance = false;
    this.until = single ? until : 0;
    if (!single) {
      this.beforeSingle = null;
    } else if (!this.state.single) {
      const { position: place, hasSaved, finished } = this.state;
      this.beforeSingle = { position: place, hasSaved, finished };
    }
    this.update({
      status: "playing",
      single,
      position: start,
      hasSaved: true,
      finished: false,
      interrupted: false,
      error: "",
      announcement: `Reading ${this.label(start)}`,
    });
    this.save();
    this.syncWakeLock();

    const api = speechApi();
    if (!api) {
      this.fail(voiceMessage());
      return false;
    }
    const voices = getVoices();
    if (!voices.length) {
      this.waitForVoices();
      return true;
    }
    return this.speak();
  }

  firstAvailable() {
    if (this.mode === "daily") {
      const part = this.segments().findIndex((text) => String(text).trim());
      return part < 0 ? null : { part, chunk: 0 };
    }
    return this.bible ? nextVerse(this.bible, { book: 0, chapter: 1, verse: 0 }) : null;
  }

  waitForVoices() {
    const api = speechApi();
    const token = this.token;
    const check = () => {
      if (token !== this.token || this.state.status !== "playing") return;
      if (getVoices().length) {
        this.clearVoiceWait();
        this.speak();
      }
    };
    api.synth.addEventListener?.("voiceschanged", check);
    this.voiceCleanup = () => api.synth.removeEventListener?.("voiceschanged", check);
    this.voiceTimer = setTimeout(() => {
      if (token !== this.token || this.state.status !== "playing") return;
      this.clearVoiceWait();
      this.speak();
    }, 1500);
  }

  clearVoiceWait() {
    if (this.voiceTimer) clearTimeout(this.voiceTimer);
    this.voiceTimer = null;
    this.voiceCleanup?.();
    this.voiceCleanup = null;
  }

  cancel() {
    this.token += 1;
    this.clearVoiceWait();
    this.clearWatch();
    const hadUtterance = Boolean(this.utterance);
    this.utterance = null;
    if (hadUtterance) {
      try {
        speechApi()?.synth.cancel();
      } catch {
        // The browser may already have stopped speaking.
      }
    }
  }

  clearWatch() {
    if (this.watchTimer) clearInterval(this.watchTimer);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.watchTimer = null;
    this.retryTimer = null;
  }

  // Speech left over from an earlier page can block everything queued after it.
  clearEngine() {
    try {
      const synth = speechApi()?.synth;
      if (synth && (synth.speaking || synth.pending)) synth.cancel();
    } catch {
      // Speaking is still attempted.
    }
  }

  retry() {
    if (this.state.status !== "playing") return;
    if (this.retries >= MAX_RETRIES) {
      this.fail(SPEAK_FAILED);
      return;
    }
    this.retries += 1;
    this.cancel();
    const token = this.token;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (token === this.token && this.state.status === "playing") this.speak();
    }, RETRY_MS);
  }

  /** Recovers when the speech engine loses an end event, drops a request, or gets stuck. */
  watch(progress) {
    const token = this.token;
    const expected = (progress.length / CHARS_PER_SECOND / this.state.rate) * 1000;
    let quiet = 0;
    this.watchTimer = setInterval(() => {
      if (token !== this.token || this.state.status !== "playing") return;
      const synth = speechApi()?.synth;
      if (!synth) return;
      if (hidden()) {
        quiet = 0;
        progress.active = Date.now();
        return;
      }
      const elapsed = Date.now() - progress.active;
      if (synth.speaking || synth.pending) {
        quiet = 0;
        if (synth.speaking) progress.heard = true;
        if (elapsed < expected * 3 + 10000) return;
        if (!progress.started) {
          this.retry();
          return;
        }
        this.cancel();
        this.advance();
        return;
      }
      quiet += 1;
      if (quiet < 2) return;
      if (progress.started || (progress.heard && elapsed > expected / 2)) {
        this.token += 1;
        this.utterance = null;
        this.clearWatch();
        this.advance();
      } else if (elapsed >= START_GRACE_MS) {
        this.retry();
      }
    }, WATCH_MS);
  }

  speak() {
    if (this.state.status !== "playing") return false;
    const api = speechApi();
    const voice = currentVoice(getVoices());
    if (!api || !voice) {
      if (hidden() || this.hiddenDuringUtterance) {
        this.interrupt();
      } else {
        this.fail(voiceMessage());
      }
      return false;
    }
    const position = this.state.position;
    const chunks = splitSpeech(this.textAt(position));
    const text = chunks[position.chunk];
    if (!text) {
      this.finish();
      return false;
    }

    const token = ++this.token;
    this.clearWatch();
    const progress = { length: text.length, started: false, heard: false, active: Date.now() };
    this.currentVoice = voice;
    this.hiddenDuringUtterance = hidden();
    try {
      const utterance = new api.Utterance(text);
      utterance.voice = voice;
      utterance.lang = voice.lang || "en-US";
      utterance.rate = this.state.rate;
      utterance.onstart = () => {
        progress.started = true;
        progress.active = Date.now();
      };
      utterance.onboundary = () => { progress.active = Date.now(); };
      utterance.onend = () => {
        retained.delete(utterance);
        if (token !== this.token || this.state.status !== "playing") return;
        this.utterance = null;
        this.advance();
      };
      utterance.onerror = (event) => {
        retained.delete(utterance);
        if (token !== this.token || this.state.status !== "playing") return;
        this.utterance = null;
        if (hidden() || this.hiddenDuringUtterance) {
          this.interrupt();
          return;
        }
        const noVoice = event?.error === "language-unavailable" || event?.error === "voice-unavailable";
        if (noVoice) this.fail(voiceMessage());
        else if (event?.error === "not-allowed") this.fail(SPEAK_FAILED);
        else this.retry();
      };
      utterance.onpause = () => {
        if (token !== this.token || this.state.status !== "playing") return;
        if (hidden() || this.hiddenDuringUtterance) this.interrupt();
      };
      this.utterance = utterance;
      retain(utterance);
      if (api.synth.paused) api.synth.resume();
      api.synth.speak(utterance);
      if (token === this.token) this.watch(progress);
      return true;
    } catch {
      this.utterance = null;
      if (hidden()) this.interrupt();
      else this.fail(SPEAK_FAILED);
      return false;
    }
  }

  advance() {
    this.clearWatch();
    this.retries = 0;
    const current = this.state.position;
    const chunks = splitSpeech(this.textAt(current));
    let next = null;
    let newSegment = false;
    if (current.chunk + 1 < chunks.length) {
      next = { ...current, chunk: current.chunk + 1 };
    } else if (this.state.single) {
      next = this.until ? nextVerse(this.bible, current) : null;
      if (!next || next.book !== current.book || next.chapter !== current.chapter || next.verse > this.until) {
        this.finishSingle();
        return;
      }
      newSegment = true;
    } else {
      newSegment = true;
      if (this.mode === "daily") {
        for (let part = current.part + 1; part < this.segments().length; part++) {
          if (String(this.segments()[part]).trim()) {
            next = { part, chunk: 0 };
            break;
          }
        }
      } else {
        next = nextVerse(this.bible, current);
      }
    }
    if (!next) {
      this.finish();
      return;
    }
    this.update({
      position: next,
      ...(newSegment ? { announcement: `Reading ${this.label(next)}` } : {}),
    });
    this.save();
    this.speak();
  }

  /** Puts back the listening place that was kept while one verse was read. */
  endSingle() {
    const place = this.beforeSingle || {};
    this.beforeSingle = null;
    return { single: false, ...place };
  }

  finishSingle() {
    const label = this.label();
    this.cancel();
    this.releaseWakeLock();
    if (activeController === this) activeController = null;
    this.update({
      status: "stopped",
      interrupted: false,
      announcement: `Finished reading ${label}.`,
      ...this.endSingle(),
    });
  }

  pause() {
    if (this.state.status !== "playing") return;
    this.cancel();
    this.update({ status: "paused", interrupted: false });
    this.save();
    this.releaseWakeLock();
  }

  interrupt() {
    if (this.state.status !== "playing") return;
    this.cancel();
    this.update({ status: "paused", interrupted: true, announcement: INTERRUPTED_MESSAGE });
    this.save();
    this.releaseWakeLock();
  }

  resume() {
    if (this.state.status === "playing") return false;
    if (!this.state.hasSaved || this.state.finished) return false;
    return this.play({ ...this.state.position }, { single: this.state.single, until: this.until });
  }

  stop() {
    const active = this.state.status === "playing" || this.state.status === "paused";
    this.cancel();
    this.releaseWakeLock();
    if (activeController === this) activeController = null;
    if (active) {
      this.update({ status: "stopped", interrupted: false, announcement: "", ...(this.state.single ? this.endSingle() : {}) });
      this.save();
    } else {
      this.update({ interrupted: false });
    }
  }

  finish() {
    this.cancel();
    this.releaseWakeLock();
    if (activeController === this) activeController = null;
    this.update({
      status: "finished",
      finished: true,
      hasSaved: false,
      interrupted: false,
      announcement: this.mode === "daily" ? "Finished reading today's Daily Commit." : "Finished reading the Bible.",
    });
    this.save();
  }

  fail(error) {
    this.cancel();
    this.releaseWakeLock();
    if (activeController === this) activeController = null;
    this.update({ status: "stopped", interrupted: false, error, announcement: "", ...(this.state.single ? this.endSingle() : {}) });
    this.save();
  }

  setRate(value) {
    const rate = clampRate(value);
    if (rate === this.state.rate) return;
    this.update({ rate });
    this.save();
    if (this.state.status === "playing") {
      this.cancel();
      this.speak();
    }
  }

  setKeepScreenOn(enabled) {
    writeStorage(WAKE_KEY, Boolean(enabled));
    this.update({ keepScreenOn: Boolean(enabled), wakeError: "" });
    this.syncWakeLock();
  }

  wantsWakeLock() {
    return this.state.keepScreenOn && this.state.status === "playing" && wakeLockSupported() && !hidden();
  }

  syncWakeLock() {
    if (!this.wantsWakeLock()) {
      this.releaseWakeLock();
      return Promise.resolve();
    }
    if (this.lock && !this.lock.released) return Promise.resolve();
    if (this.lockPending) return this.lockPending;

    let request;
    try {
      request = Promise.resolve(navigator.wakeLock.request("screen"));
    } catch (error) {
      request = Promise.reject(error);
    }
    let releasedUnused = false;
    this.lockPending = request.then(async (lock) => {
      if (!lock) return;
      if (!this.wantsWakeLock()) {
        releasedUnused = true;
        try {
          await lock.release();
        } catch {
          // The browser may already have released the lock.
        }
        return;
      }
      this.lock = lock;
      lock.addEventListener?.("release", () => {
        if (this.lock === lock) this.lock = null;
      });
      if (this.state.wakeError) this.update({ wakeError: "" });
    }).catch(() => {
      if (this.wantsWakeLock()) {
        this.update({ wakeError: "The screen could not be kept on. Listening will continue." });
      }
    }).finally(() => {
      this.lockPending = null;
      if (releasedUnused && this.wantsWakeLock()) this.syncWakeLock();
    });
    return this.lockPending;
  }

  releaseWakeLock() {
    const lock = this.lock;
    this.lock = null;
    if (lock) {
      try {
        Promise.resolve(lock.release()).catch(() => {});
      } catch {
        // The browser may already have released the lock.
      }
    }
  }

  onVisibility() {
    if (hidden()) {
      if (this.state.status === "playing") this.hiddenDuringUtterance = true;
      this.save();
      this.releaseWakeLock();
      return;
    }
    if (this.state.status === "playing") {
      const api = speechApi();
      if (api && this.utterance) {
        const { synth } = api;
        if (synth.paused || (!synth.speaking && !synth.pending)) {
          this.interrupt();
        }
      }
    }
    this.syncWakeLock();
  }

  onPageHide() {
    if (this.state.status === "playing") {
      this.hiddenDuringUtterance = true;
      const api = speechApi();
      if (api && this.utterance && (api.synth.paused || (!api.synth.speaking && !api.synth.pending))) {
        this.interrupt();
      }
    }
    this.save();
  }

  onVoicesChanged() {
    this.onConnectivity();
  }

  onConnectivity() {
    if (this.state.status !== "playing") {
      if (this.state.error && currentVoice(getVoices())) {
        this.update({ error: "" });
      }
      return;
    }
    if (!this.utterance) return;
    // Continue with a voice stored on the device. Without one, let the current voice carry on.
    if (isOffline() && this.currentVoice?.localService !== true && selectEnglishVoice(getVoices(), true)) {
      this.cancel();
      this.speak();
    }
  }
}
