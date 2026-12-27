import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-discovery-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";
process.env.WORLDWIDE_SKIP_FETCH = "1";

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb } = await import("../db.js");
const { setDiscoveryFetcher } = await import("../discovery.js");
const { refreshMostLoved } = await import("../most-loved.js");
const { youtubeVideoId, youtubeChannelUrl } = await import("../youtube-links.js");

const tokens = ["master", "member", "other", "third", "fourth", "fifth", "searcher", "limited"];
setTestVerifier(async (token) => {
  if (!tokens.includes(token)) throw Object.assign(new Error("Invalid token"), { status: 401 });
  return { uid: token, email: `${token}@example.com`, name: token === "master" ? "Master" : `Person ${token}`, picture: "" };
});

const CHURCH_VIDEO = "churchVid01";
const OTHER_VIDEO = "otherVid001";
const BLOCKED_VIDEO = "blockedV001";
const UNKNOWN_VIDEO = "unknownV001";
const CHANNEL_ID = "https://www.youtube.com/channel/UCuAXFkgsw1L7xaCfnd5JJOw";
let failMetadata = false;
const fetched = [];

setDiscoveryFetcher(async (input) => {
  const url = String(input);
  fetched.push(url);
  if (failMetadata) throw new Error("Network unavailable");
  if (url.startsWith("https://www.youtube.com/oembed?")) {
    const video = new URL(new URL(url).searchParams.get("url")).searchParams.get("v");
    if (video === BLOCKED_VIDEO) return new Response("", { status: 401 });
    const author = video === CHURCH_VIDEO ? "https://www.youtube.com/@MeiranChurch"
      : video === OTHER_VIDEO ? "https://www.youtube.com/@OtherChannel" : "";
    return Response.json({ author_name: "Channel", author_url: author });
  }
  if (url === CHANNEL_ID) {
    return new Response(`<script>{"channelMetadataRenderer":{"title":"Church } name","externalId":"UCuAXFkgsw1L7xaCfnd5JJOw","vanityChannelUrl":"http://www.youtube.com/@MeiranChurch"}}</script>`);
  }
  throw new Error(`Unexpected request: ${url}`);
});

const server = http.createServer((req, res) => handleApi(req, res));
let base;

before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const token of tokens) {
    await request("GET", "/api/me", { token });
    getDb().prepare("UPDATE users SET terms_accepted_at = ? WHERE id = ?").run(new Date().toISOString(), token);
  }
});

after(() => new Promise((resolve) => server.close(resolve)));

async function request(method, urlPath, { token, body } = {}) {
  const response = await fetch(base + urlPath, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: await response.json() };
}

const search = (q, token = "searcher") => request("GET", `/api/search?q=${encodeURIComponent(q)}`, { token });

test("YouTube video links are accepted only from YouTube", () => {
  const id = "dQw4w9WgXcQ";
  for (const link of [
    `https://www.youtube.com/watch?v=${id}`,
    `https://youtube.com/watch?v=${id}&t=20`,
    `https://m.youtube.com/watch?v=${id}`,
    `https://youtu.be/${id}?si=abc`,
    `https://music.youtube.com/watch?v=${id}&list=abc`,
    `https://www.youtube.com/shorts/${id}`,
    `https://www.youtube.com/embed/${id}`,
    `https://www.youtube.com/live/${id}`,
    `http://youtu.be/${id}`,
  ]) assert.equal(youtubeVideoId(link), id, link);

  for (const link of [
    "",
    null,
    id,
    `https://vimeo.com/${id}`,
    `https://youtube.com.evil.example/watch?v=${id}`,
    `https://evil.example/youtube.com/watch?v=${id}`,
    `https://evilyoutube.com/watch?v=${id}`,
    `https://youtube.com@evil.example/watch?v=${id}`,
    `https://user:pass@youtube.com/watch?v=${id}`,
    `https://youtube.com:8443/watch?v=${id}`,
    `javascript:alert(1)//youtube.com/watch?v=${id}`,
    `https://www.youtube.com/watch?v=short`,
    `https://www.youtube.com/watch?v=${id}extra`,
    `https://www.youtube.com/watch?v=${id}&v=${id}`,
    `https://youtu.be/${id}/extra`,
    "https://www.youtube.com/@MeiranChurch",
    "https://www.youtube.com/playlist?list=abc",
    `https://www.youtube-nocookie.com/embed/${id}`,
    `<iframe src="https://www.youtube.com/embed/${id}"></iframe>`,
  ]) assert.equal(youtubeVideoId(link), null, String(link));
});

test("church channel links must be YouTube channels or handles", async () => {
  for (const [link, expected] of [
    ["https://www.youtube.com/@MeiranChurch", "https://www.youtube.com/@MeiranChurch"],
    ["https://youtube.com/@MeiranChurch/", "https://www.youtube.com/@MeiranChurch"],
    [CHANNEL_ID, CHANNEL_ID],
    ["https://www.youtube.com/c/MeiranChurch", "https://www.youtube.com/c/MeiranChurch"],
    ["https://www.youtube.com/user/MeiranChurch", "https://www.youtube.com/user/MeiranChurch"],
  ]) assert.equal(youtubeChannelUrl(link), expected, link);

  for (const link of [
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://youtu.be/dQw4w9WgXcQ",
    "https://evil.example/@MeiranChurch",
    "https://youtube.com.evil.example/@MeiranChurch",
    "https://www.youtube.com/",
    "https://www.youtube.com/@",
    "https://www.youtube.com/channel/invalid",
    "javascript:alert(1)",
    "@MeiranChurch",
  ]) assert.equal(youtubeChannelUrl(link), null, link);

  assert.equal((await request("POST", "/api/admin/church-information", { body: { youtube_channel_url: CHANNEL_ID } })).status, 401);
  assert.equal((await request("POST", "/api/admin/church-information", { token: "member", body: { youtube_channel_url: CHANNEL_ID } })).status, 403);
  assert.equal((await request("POST", "/api/admin/church-information", { token: "master", body: { youtube_channel_url: "https://evil.example/@MeiranChurch" } })).status, 400);
  const saved = await request("POST", "/api/admin/church-information", { token: "master", body: { youtube_channel_url: "https://youtube.com/@MeiranChurch" } });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.youtube_channel_url, "https://www.youtube.com/@MeiranChurch");
});

test("admins post YouTube hymns and messages; Subscribe appears only for the church channel", async () => {
  const db = getDb();
  const denied = await request("POST", "/api/hymns", { token: "member", body: { title: "No", youtube_url: `https://youtu.be/${CHURCH_VIDEO}` } });
  assert.equal(denied.status, 403);
  const deniedMessage = await request("POST", "/api/videos", { token: "member", body: { title: "No", youtube_url: `https://youtu.be/${CHURCH_VIDEO}` } });
  assert.equal(deniedMessage.status, 403);

  for (const endpoint of ["/api/hymns", "/api/videos"]) {
    const bad = await request("POST", endpoint, { token: "master", body: { title: "Bad", youtube_url: "https://vimeo.com/123456" } });
    assert.equal(bad.status, 400);
  }

  const hymn = await request("POST", "/api/hymns", {
    token: "master",
    body: { title: "Church video hymn", youtube_url: `https://music.youtube.com/watch?v=${CHURCH_VIDEO}` },
  });
  assert.equal(hymn.status, 201);
  const hymnId = hymn.data.post_id;

  const createMessage = async (video) => {
    const result = await request("POST", "/api/videos", {
      token: "master",
      body: { title: `Message ${video}`, youtube_url: `https://www.youtube.com/watch?v=${video}` },
    });
    assert.equal(result.status, 201);
    assert.equal(result.data.post.media_type, "youtube");
    assert.equal(result.data.post.youtube_id, video);
    return result.data.post.id;
  };
  const other = await createMessage(OTHER_VIDEO);
  const blocked = await createMessage(BLOCKED_VIDEO);
  const unknown = await createMessage(UNKNOWN_VIDEO);
  const details = async (id) => (await request("GET", `/api/youtube/${id}`, { token: "member" })).data;

  const own = await details(hymnId);
  assert.equal(own.subscribe_url, "https://www.youtube.com/@MeiranChurch?sub_confirmation=1");
  assert.equal(own.watch_url, `https://www.youtube.com/watch?v=${CHURCH_VIDEO}`);
  assert.equal((await details(other)).subscribe_url, "");
  assert.equal((await details(unknown)).subscribe_url, "");
  assert.equal((await details(blocked)).embeddable, false);

  await request("POST", "/api/admin/church-information", { token: "master", body: { youtube_channel_url: CHANNEL_ID } });
  assert.equal((await details(hymnId)).subscribe_url, `${CHANNEL_ID}?sub_confirmation=1`);
  assert.equal((await details(other)).subscribe_url, "");

  await request("POST", "/api/admin/church-information", { token: "master", body: { youtube_channel_url: "" } });
  assert.equal((await details(hymnId)).subscribe_url, "");

  failMetadata = true;
  const previous = globalThis.fetch;
  setDiscoveryFetcher(async () => { throw new Error("offline"); });
  await request("POST", "/api/admin/church-information", { token: "master", body: { youtube_channel_url: "https://www.youtube.com/@MeiranChurch" } });
  assert.equal((await details(hymnId)).subscribe_url, "");
  failMetadata = false;
  assert.equal(globalThis.fetch, previous);

  const love = await request("POST", "/api/reactions", { token: "member", body: { target_type: "post", target_id: hymnId, kind: "love" } });
  assert.equal(love.data.loves, 1);
  const amen = await request("POST", "/api/reactions", { token: "member", body: { target_type: "post", target_id: hymnId, kind: "like" } });
  assert.equal(amen.data.likes, 1);
  const reply = await request("POST", "/api/replies", { token: "member", body: { post_id: hymnId, body: "Wonderful" } });
  assert.equal(reply.status, 201);
  assert.equal((await request("GET", `/api/posts/${hymnId}`, { token: "member" })).data.replies.length, 1);

  db.prepare("UPDATE posts SET status = 'hidden' WHERE id IN (?, ?, ?, ?)").run(hymnId, other, blocked, unknown);
  assert.ok(fetched.every((url) => !url.includes("googleapis.com")));
});

function addPost(id, { category = "general", title = "", body = "", status = "visible", author = "master", media = "none", created = new Date().toISOString(), youtube = "" } = {}) {
  getDb().prepare(
    `INSERT INTO posts (id, author_id, author_name, category, title, body, media_type, media_url, youtube_id, status, created_at)
     VALUES (?, ?, 'Author', ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, author, category, title, body, media, media === "audio" ? "https://example.com/audio.mp3" : "", youtube, status, created);
}

test("global search requires login and enforces query length", async () => {
  assert.equal((await request("GET", "/api/search?q=grace")).status, 401);
  assert.equal((await search("grace", "invalid")).status, 401);
  for (const q of ["", "a", "ab", "  ab  ", "a b", "!!!"]) {
    const result = await search(q);
    assert.equal(result.status, 400, q);
    assert.equal(result.data.groups, undefined);
  }
  assert.equal((await search("abc")).status, 200);
  assert.equal((await search("a".repeat(32))).status, 200);
  assert.equal((await search("a".repeat(33))).status, 400);
});

test("global search groups visible content and excludes private or hidden content", async () => {
  const db = getDb();
  const now = new Date().toISOString();
  const word = "Zionpraise";
  db.prepare("UPDATE users SET display_name = ?, photo_url = ?, phone = ? WHERE id = 'other'").run("Zionpraise Member", "https://example.com/avatar.png", "08000000000");
  db.prepare("UPDATE users SET display_name = ?, suspended_at = ? WHERE id = 'third'").run("Zionpraise Suspended", now);
  db.prepare("UPDATE users SET display_name = ?, deleted_at = ? WHERE id = 'fourth'").run("Zionpraise Deleted", now);

  addPost("s-post", { body: `${word} community` });
  addPost("s-hymn", { category: "hymn", title: `${word} hymn`, media: "audio" });
  addPost("s-message", { category: "video", title: `${word} message`, media: "youtube", youtube: CHURCH_VIDEO });
  addPost("s-hidden", { body: `${word} hidden`, status: "hidden" });
  addPost("s-deleted", { body: `${word} deleted`, status: "deleted" });
  addPost("s-private", { body: `${word} private`, status: "private" });
  addPost("s-admin", { category: "admin", body: `${word} admin` });
  addPost("s-prayer", { category: "prayer", body: `${word} prayer` });
  addPost("s-suspended", { body: `${word} suspended author`, author: "third" });

  db.prepare("INSERT INTO prayers (id, author_id, author_name, body, created_at) VALUES ('pr1', 'member', 'Member', ?, ?)").run(`${word} secret prayer`, now);
  db.prepare("INSERT INTO prayer_requests (id, user_id, visibility, title, body, status, created_at) VALUES ('pr2', 'member', 'private', ?, ?, 'visible', ?)").run(`${word} private`, `${word} private prayer`, now);
  db.prepare("INSERT INTO contact_messages (id, user_id, subject, message, created_at) VALUES ('c1', 'member', ?, ?, ?)").run(word, `${word} contact`, now);
  db.prepare("INSERT INTO course_lessons (course_key, day, title, body, key_points, sort_order) VALUES ('order_of_service', 1, ?, 'Opening', '', 1)").run(`${word} service`);
  db.prepare("INSERT INTO course_lessons (course_key, day, title, body, key_points, sort_order) VALUES ('order_of_service', 2, ?, 'Locked secret', '', 2)").run(`${word} locked`);
  db.prepare("INSERT INTO constitution_lessons (day, title, body, key_points) VALUES (1, ?, 'Constitution text', '')").run(`${word} constitution`);

  for (const token of ["searcher", "master"]) {
    const result = await search(word.toUpperCase(), token);
    assert.equal(result.status, 200);
    const g = result.data.groups;
    assert.deepEqual(g.people.map((p) => p.id), ["other"]);
    assert.deepEqual(Object.keys(g.people[0]).sort(), ["display_name", "id", "link", "photo_url"]);
    assert.deepEqual(g.posts.map((p) => p.id), ["s-post"]);
    assert.deepEqual(g.hymns.map((p) => p.id), ["s-hymn"]);
    assert.deepEqual(g.messages.map((p) => p.id), ["s-message"]);
    assert.deepEqual(g.lessons.map((p) => p.id).sort(), ["constitution-1", "order_of_service-1"]);
    const serialized = JSON.stringify(result.data);
    for (const secret of ["08000000000", "other@example.com", "secret prayer", "Locked secret"]) {
      assert.equal(serialized.includes(secret), false, secret);
    }
  }

  const typo = await search("Zionprase");
  assert.equal(typo.status, 200);
  assert.ok(typo.data.groups.hymns.some((item) => item.id === "s-hymn"));

  const profile = await request("GET", "/api/members/other", { token: "member" });
  assert.deepEqual(profile.data.member, { display_name: "Zionpraise Member", photo_url: "https://example.com/avatar.png", premium: false, premium_since: null });
  assert.equal((await request("GET", "/api/members/third", { token: "member" })).status, 404);
  assert.equal((await request("GET", "/api/members/other")).status, 401);
});

test("global search is rate limited per member", async () => {
  let last;
  for (let i = 0; i < 60; i += 1) {
    last = await search("grace", "limited");
    assert.equal(last.status, 200);
  }
  assert.equal((await search("grace", "limited")).status, 429);
  assert.equal((await search("grace", "member")).status, 200);
});

function clearCompetition() {
  const db = getDb();
  db.prepare("UPDATE posts SET status = 'hidden'").run();
  db.prepare("UPDATE most_loved SET holder_id = NULL, taken_at = NULL").run();
}

function love(id, count, kind = "love") {
  const db = getDb();
  db.prepare("DELETE FROM reactions WHERE target_type = 'post' AND target_id = ? AND kind = ?").run(id, kind);
  for (let i = 0; i < count; i += 1) {
    db.prepare("INSERT INTO reactions (id, user_id, target_type, target_id, kind, created_at) VALUES (?, ?, 'post', ?, ?, ?)")
      .run(`${id}-${kind}-${i}`, `lover-${i}`, id, kind, new Date().toISOString());
  }
}

test("Most loved requires three Loves and ignores Amen", () => {
  clearCompetition();
  const now = Date.now();
  addPost("m-min", { body: "Minimum" });
  love("m-min", 2);
  love("m-min", 10, "like");
  assert.equal(refreshMostLoved("community", now), null);
  love("m-min", 3);
  const holder = refreshMostLoved("community", now);
  assert.equal(holder.holder_id, "m-min");
  assert.equal(holder.taken_at, new Date(now).toISOString());
  love("m-min", 2);
  assert.equal(refreshMostLoved("community", now + 1000), null);
});

test("Most loved changes only for strictly more Loves and keeps ties", () => {
  clearCompetition();
  const now = Date.now();
  addPost("m-a", { body: "A" });
  addPost("m-b", { body: "B", media: "youtube", youtube: CHURCH_VIDEO });
  love("m-a", 3);
  const first = refreshMostLoved("community", now);
  love("m-b", 3);
  const tie = refreshMostLoved("community", now + 1000);
  assert.equal(tie.holder_id, "m-a");
  assert.equal(tie.taken_at, first.taken_at);
  love("m-b", 4);
  const takeover = refreshMostLoved("community", now + 2000);
  assert.equal(takeover.holder_id, "m-b");
  assert.equal(takeover.taken_at, new Date(now + 2000).toISOString());
  love("m-b", 3);
  const afterRemoval = refreshMostLoved("community", now + 3000);
  assert.equal(afterRemoval.holder_id, "m-b");
  love("m-b", 2);
  assert.equal(refreshMostLoved("community", now + 4000).holder_id, "m-a");
});

test("Most loved expires after 24 hours and selects from the last seven days", () => {
  clearCompetition();
  const now = Date.now();
  const hour = 3600000;
  addPost("e-old", { body: "Old", created: new Date(now - 8 * 24 * hour).toISOString() });
  addPost("e-a", { body: "A", created: new Date(now - 6.5 * 24 * hour).toISOString() });
  addPost("e-b", { body: "B", created: new Date(now - hour).toISOString() });
  love("e-old", 20);
  love("e-a", 5);
  love("e-b", 3);
  assert.equal(refreshMostLoved("community", now).holder_id, "e-a");
  const before = refreshMostLoved("community", now + 24 * hour - 1);
  assert.equal(before.holder_id, "e-a");
  assert.equal(before.taken_at, new Date(now).toISOString());
  const expired = refreshMostLoved("community", now + 24 * hour);
  assert.equal(expired.holder_id, "e-b");
  assert.equal(expired.taken_at, new Date(now + 24 * hour).toISOString());
  const renewed = refreshMostLoved("community", now + 48 * hour);
  assert.equal(renewed.holder_id, "e-b");
  assert.equal(renewed.taken_at, new Date(now + 48 * hour).toISOString());
  assert.equal(refreshMostLoved("community", now + 10 * 24 * hour), null);
});

test("Most loved replaces hidden holders and keeps separate places", async () => {
  clearCompetition();
  addPost("h-a", { body: "A" });
  addPost("h-b", { body: "B" });
  addPost("h-hymn", { category: "hymn", title: "Hymn" });
  addPost("h-message", { category: "video", title: "Message" });
  love("h-a", 5);
  love("h-b", 3);
  love("h-hymn", 3);
  love("h-message", 4);

  const get = async (place) => (await request("GET", `/api/most-loved?place=${place}`, { token: "member" })).data;
  assert.equal((await get("community")).post.id, "h-a");
  assert.equal((await get("hymns")).post.id, "h-hymn");
  assert.equal((await get("messages")).post.id, "h-message");

  getDb().prepare("UPDATE posts SET status = 'hidden' WHERE id = 'h-a'").run();
  assert.equal((await get("community")).post.id, "h-b");

  const deleted = await request("DELETE", "/api/posts/h-b", { token: "master" });
  assert.equal(deleted.status, 200);
  assert.equal(getDb().prepare("SELECT holder_id FROM most_loved WHERE place = 'community'").get().holder_id, null);
  assert.equal((await get("community")).post, null);

  addPost("h-live", { body: "Live" });
  for (const token of ["member", "other", "fifth"]) {
    await request("POST", "/api/reactions", { token, body: { target_type: "post", target_id: "h-live", kind: "love" } });
  }
  assert.equal(getDb().prepare("SELECT holder_id FROM most_loved WHERE place = 'community'").get().holder_id, "h-live");
  await request("POST", "/api/reactions", { token: "fifth", body: { target_type: "post", target_id: "h-live", kind: "love" } });
  assert.equal(getDb().prepare("SELECT holder_id FROM most_loved WHERE place = 'community'").get().holder_id, null);
});

test("only the master admin changes Most loved settings", async () => {
  clearCompetition();
  assert.deepEqual((await request("GET", "/api/admin/most-loved", { token: "master" })).data, { min_loves: 3, days: 7 });
  assert.equal((await request("POST", "/api/admin/most-loved", { token: "member", body: { min_loves: 1, days: 1 } })).status, 403);
  assert.equal((await request("POST", "/api/admin/most-loved", { token: "master", body: { min_loves: 0, days: 7 } })).status, 400);
  assert.equal((await request("POST", "/api/admin/most-loved", { token: "master", body: { min_loves: 3, days: 1.5 } })).status, 400);
  addPost("settings-post", { body: "Settings", created: new Date(Date.now() - 10 * 86400000).toISOString() });
  love("settings-post", 2);
  assert.equal(refreshMostLoved("community"), null);
  const saved = await request("POST", "/api/admin/most-loved", { token: "master", body: { min_loves: 2, days: 14 } });
  assert.equal(saved.status, 200);
  assert.equal(refreshMostLoved("community").holder_id, "settings-post");
});
