import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { queryReady, searchHymns } from "../hymn-search.js";
import { afterEnded, createRepeatPlayer, cycleRepeat } from "../player-repeat.js";
import { createSearchQueue } from "../search-queue.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-hymns-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb } = await import("../db.js");

setTestVerifier(async (token) => {
  if (token !== "member") {
    const error = new Error("Invalid token");
    error.status = 401;
    throw error;
  }
  return { uid: "member-1", email: "member@example.com", name: "Member One", picture: "" };
});

function request(method, urlPath, { token } = {}) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => handleApi(req, res));
    server.listen(0, "127.0.0.1", async () => {
      const { port } = server.address();
      try {
        const response = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
          method,
          headers: token ? { authorization: `Bearer ${token}` } : {},
        });
        resolve({ status: response.status, data: await response.json() });
      } catch (error) {
        reject(error);
      } finally {
        server.close();
      }
    });
  });
}

function seedHymns() {
  const now = new Date().toISOString();
  const insert = getDb().prepare(
    `INSERT INTO posts (id, author_id, author_name, category, title, body, media_type, media_url, status, created_at, hymn_number)
     VALUES (?, 'master-1', 'Master', 'hymn', ?, ?, 'audio', 'https://example.com/hymn.mp3', 'visible', ?, ?)`
  );
  insert.run("hymn-orin", "Orin Iyin", "A song of praise", now, "12");
  insert.run("hymn-accent", "Òrìn Ayé", "Accented title", now, "13");
  insert.run("hymn-762", "Great is Thy faithfulness", "Morning hymn", now, "762");
  insert.run("hymn-grace", "Amazing Grace", "Saved a wretch", now, "84");
}

test("hymn search ignores case, starts at 3 letters, and finds hymn numbers", async () => {
  await request("GET", "/api/me", { token: "member" });
  seedHymns();
  const short = await request("GET", "/api/hymns/search?q=or", { token: "member" });
  assert.equal(short.status, 200);
  assert.equal(short.data.ready, false);
  assert.equal(short.data.message, "Type at least 3 letters");
  for (const query of ["orin", "ORIN", "Orin", "  Orin  "]) {
    const found = await request("GET", `/api/hymns/search?q=${encodeURIComponent(query)}`, { token: "member" });
    assert.equal(found.status, 200);
    assert.ok(found.data.hymns.some((hymn) => hymn.id === "hymn-orin"));
  }
  const accent = await request("GET", `/api/hymns/search?q=${encodeURIComponent("ayé")}`, { token: "member" });
  assert.equal(accent.data.hymns[0].id, "hymn-accent");
  const number = await request("GET", "/api/hymns/search?q=762", { token: "member" });
  assert.equal(number.data.hymns[0].id, "hymn-762");
  const misspelled = await request("GET", "/api/hymns/search?q=Graco", { token: "member" });
  assert.equal(misspelled.data.hymns[0].id, "hymn-grace");
  const missing = await request("GET", "/api/hymns/search?q=nothing-here", { token: "member" });
  assert.equal(missing.data.count, 0);
  const loggedOut = await request("GET", "/api/hymns/search?q=orin");
  assert.equal(loggedOut.status, 401);
});

test("hymn search ranks prefixes first and tolerates one misspelling", () => {
  const rows = [
    { id: "contains", title: "Holy Orin", body: "", hymn_number: "" },
    { id: "prefix", title: "Orin Iyin", body: "", hymn_number: "" },
    { id: "grace", title: "Amazing Grace", body: "", hymn_number: "" },
  ];
  const ranked = searchHymns(rows, "orin");
  assert.equal(ranked[0].id, "prefix");
  assert.equal(ranked[1].id, "contains");
  assert.equal(queryReady("ab"), false);
  assert.equal(queryReady("abc"), true);
  assert.equal(queryReady("76"), false);
  assert.equal(queryReady("762"), true);
  const shortFuzzy = searchHymns(rows, "ori");
  assert.equal(shortFuzzy[0].id, "prefix");
  const oneOff = searchHymns(rows, "Graco");
  assert.equal(oneOff[0].id, "grace");
  const missingLetter = searchHymns(rows, "Grac");
  assert.equal(missingLetter[0].id, "grace");
  const extraLetter = searchHymns(rows, "Amazzing");
  assert.equal(extraLetter[0].id, "grace");
  const many = Array.from({ length: 25 }, (_, index) => ({ id: `song-${index}`, title: `Orin ${index}`, body: "", hymn_number: "" }));
  assert.equal(searchHymns(many, "orin").length, 20);
});

test("older hymn search responses are ignored", async () => {
  const queue = createSearchQueue();
  const first = queue.next();
  const second = queue.next();
  const shown = [];
  const slow = new Promise((resolve) => setTimeout(() => resolve("first"), 40));
  const fast = Promise.resolve("second");
  await Promise.all([
    fast.then((value) => { if (queue.accept(second)) shown.push(value); }),
    slow.then((value) => { if (queue.accept(first)) shown.push(value); }),
  ]);
  assert.deepEqual(shown, ["second"]);
});

test("repeat cycles through off, once, and all", () => {
  assert.equal(cycleRepeat("off"), "once");
  assert.equal(cycleRepeat("once"), "all");
  assert.equal(cycleRepeat("all"), "off");

  const off = afterEnded({ repeat: "off", repeatedOnce: false, index: 0, length: 3 });
  assert.equal(off.action, "next");
  assert.equal(off.index, 1);
  assert.equal(off.repeat, "off");

  const onceFirst = afterEnded({ repeat: "once", repeatedOnce: false, index: 1, length: 3 });
  assert.equal(onceFirst.action, "replay");
  assert.equal(onceFirst.repeat, "once");
  const onceSecond = afterEnded({ repeat: "once", repeatedOnce: true, index: 1, length: 3 });
  assert.equal(onceSecond.action, "next");
  assert.equal(onceSecond.index, 2);
  assert.equal(onceSecond.repeat, "off");

  const allLast = afterEnded({ repeat: "all", repeatedOnce: false, index: 2, length: 3 });
  assert.equal(allLast.action, "next");
  assert.equal(allLast.index, 0);
  assert.equal(allLast.repeat, "all");

  const offLast = afterEnded({ repeat: "off", repeatedOnce: false, index: 2, length: 3 });
  assert.equal(offLast.action, "stop");
  assert.equal(offLast.repeat, "off");
});

test("ended events replay once, then move on, and all loops to the first item", () => {
  const off = createRepeatPlayer(2);
  off.setRepeat("off");
  assert.equal(off.ended().action, "next");
  assert.equal(off.snapshot().index, 1);

  const once = createRepeatPlayer(2);
  once.setRepeat("once");
  const firstEnd = once.ended();
  assert.equal(firstEnd.action, "replay");
  assert.equal(firstEnd.repeat, "once");
  assert.equal(once.snapshot().events[0].currentTime, 0);
  const secondEnd = once.ended();
  assert.equal(secondEnd.action, "next");
  assert.equal(secondEnd.repeat, "off");
  assert.equal(once.snapshot().index, 1);

  const all = createRepeatPlayer(2);
  all.setRepeat("all");
  assert.equal(all.ended().index, 1);
  const loop = all.ended();
  assert.equal(loop.action, "next");
  assert.equal(loop.index, 0);
  assert.equal(loop.repeat, "all");
});
