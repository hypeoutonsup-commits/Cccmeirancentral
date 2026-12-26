import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { inspectName, inspectUpload, SAFETY_MESSAGE } from "../file-safety.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-files-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb } = await import("../db.js");

const users = {
  member: { uid: "member-1", email: "member@example.com", name: "Member One", picture: "" },
  master: { uid: "master-1", email: "master@example.com", name: "Master", picture: "" },
};

setTestVerifier(async (token) => {
  const user = users[token];
  if (!user) {
    const error = new Error("Invalid token");
    error.status = 401;
    throw error;
  }
  return user;
});

function request(method, urlPath, { token, body, headers } = {}) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => handleApi(req, res));
    server.listen(0, "127.0.0.1", async () => {
      const { port } = server.address();
      try {
        const response = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
          method,
          headers: {
            ...(token ? { authorization: `Bearer ${token}` } : {}),
            ...(body ? { "content-type": "application/json" } : {}),
            ...(headers || {}),
          },
          body: body ? JSON.stringify(body) : undefined,
        });
        const type = response.headers.get("content-type") || "";
        const data = type.includes("application/json") ? await response.json() : Buffer.from(await response.arrayBuffer());
        resolve({ status: response.status, data, headers: response.headers });
      } catch (error) {
        reject(error);
      } finally {
        server.close();
      }
    });
  });
}

function jpeg() {
  return Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
}

test("blocked extensions and renamed executables are rejected", () => {
  for (const name of ["tool.exe", "setup.msi", "lib.dll", "app.apk", "run.js", "script.sh", "macro.docm", "old.doc", "pack.zip", "page.html", "icon.svg", "data.xml"]) {
    assert.throws(() => inspectName(name), (error) => error.message === SAFETY_MESSAGE);
  }
  const renamed = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.throws(() => inspectUpload({ filename: "photo.jpg", bytes: renamed, declaredType: "image/jpeg" }), (error) => error.message === SAFETY_MESSAGE);
  const elf = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.throws(() => inspectUpload({ filename: "notes.txt", bytes: elf }), (error) => error.message === SAFETY_MESSAGE);
  const macho = Buffer.alloc(12);
  macho.writeUInt32BE(0xfeedfacf, 0);
  assert.throws(() => inspectUpload({ filename: "clip.mp4", bytes: macho }), (error) => error.message === SAFETY_MESSAGE);
  assert.throws(() => inspectUpload({ filename: "readme.txt", bytes: Buffer.from("#!/bin/sh\necho hi\n") }), (error) => error.message === SAFETY_MESSAGE);
});

test("allowed images audio video and documents pass content checks", () => {
  assert.equal(inspectUpload({ filename: "photo.jpg", bytes: jpeg(), declaredType: "image/jpeg" }).kind, "photo");
  const gif = Buffer.from("GIF89a......");
  assert.equal(inspectUpload({ filename: "pic.gif", bytes: gif, declaredType: "image/gif" }).contentType, "image/gif");
  const mp3 = Buffer.from("ID3............");
  assert.equal(inspectUpload({ filename: "song.mp3", bytes: mp3, declaredType: "audio/mpeg" }).kind, "audio");
  const wav = Buffer.alloc(12);
  wav.write("RIFF", 0);
  wav.write("WAVE", 8);
  assert.equal(inspectUpload({ filename: "song.wav", bytes: wav, declaredType: "audio/wav" }).kind, "audio");
  const mp4 = Buffer.alloc(12);
  mp4.write("ftyp", 4);
  mp4.write("isom", 8);
  assert.equal(inspectUpload({ filename: "clip.mp4", bytes: mp4, declaredType: "video/mp4" }).kind, "video");
  const gp = Buffer.alloc(12);
  gp.write("ftyp", 4);
  gp.write("3gp4", 8);
  assert.equal(inspectUpload({ filename: "clip.3gp", bytes: gp, declaredType: "video/3gpp" }).kind, "video");
  assert.equal(inspectUpload({ filename: "note.txt", bytes: Buffer.from("Parish notes"), declaredType: "text/plain" }).kind, "document");
  assert.equal(inspectUpload({ filename: "sheet.csv", bytes: Buffer.from("a,b\n1,2\n"), declaredType: "text/csv" }).kind, "document");
  const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n");
  assert.equal(inspectUpload({ filename: "order.pdf", bytes: pdf, declaredType: "application/pdf" }).kind, "document");
  const docx = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("....[Content_Types].xml....word/document.xml")]);
  assert.equal(inspectUpload({ filename: "letter.docx", bytes: docx, declaredType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }).kind, "document");
});

test("unsafe pdf and office packages are rejected", () => {
  const scripted = Buffer.from("%PDF-1.4\n/JavaScript /JS /Launch /OpenAction /EmbeddedFile\n");
  assert.throws(() => inspectUpload({ filename: "bad.pdf", bytes: scripted, declaredType: "application/pdf" }), (error) => error.message === SAFETY_MESSAGE);
  const macro = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("[Content_Types].xml word/ vbaProject.bin")]);
  assert.throws(() => inspectUpload({ filename: "macro.docx", bytes: macro }), (error) => error.message === SAFETY_MESSAGE);
  const ole = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("[Content_Types].xml xl/ embeddings/oleObject1.bin")]);
  assert.throws(() => inspectUpload({ filename: "book.xlsx", bytes: ole }), (error) => error.message === SAFETY_MESSAGE);
  assert.throws(() => inspectUpload({ filename: "photo.jpg", bytes: Buffer.from("%PDF-1.4"), declaredType: "image/jpeg" }), (error) => error.message === SAFETY_MESSAGE);
});

test("presign blocks unsafe names and logs only the member id", async () => {
  await request("GET", "/api/me", { token: "member" });
  for (const filename of ["virus.exe", "run.bat", "bundle.zip", "page.html", "legacy.doc"]) {
    const blocked = await request("POST", "/api/media/presign", {
      token: "member",
      body: { kind: "photo", filename, content_type: "image/jpeg", size: 1200 },
    });
    assert.equal(blocked.status, 400, filename);
    assert.equal(blocked.data.error, SAFETY_MESSAGE);
  }
  const audit = getDb().prepare("SELECT actor_id, target FROM audit_log WHERE action = 'blocked_upload' ORDER BY created_at DESC").get();
  assert.equal(audit.actor_id, "member-1");
  assert.equal(audit.target, "member-1");
});

test("message posts require a title and stay audio or video", async () => {
  await request("GET", "/api/me", { token: "master" });
  const missing = await request("POST", "/api/videos", { token: "master", body: { media_type: "audio", media_url: "https://example.com/a.mp3" } });
  assert.equal(missing.status, 400);
  const photo = await request("POST", "/api/videos", { token: "master", body: { title: "Sunday", media_type: "photo", media_url: "https://example.com/a.jpg" } });
  assert.equal(photo.status, 400);
});

test("hymn posts accept a document and members can reply", async () => {
  await request("GET", "/api/me", { token: "master" });
  await request("GET", "/api/me", { token: "member" });
  const created = await request("POST", "/api/hymns", {
    token: "master",
    body: { title: "Hymn sheet", body: "Words", media_type: "document", media_url: "https://example.com/hymn.pdf", content_type: "application/pdf" },
  });
  assert.equal(created.status, 201);
  await request("POST", "/api/terms", { token: "member" });
  getDb().prepare("UPDATE users SET terms_accepted_at = ? WHERE id = ?").run(new Date().toISOString(), "member-1");
  const reply = await request("POST", "/api/replies", { token: "member", body: { post_id: created.data.id, body: "Amen" } });
  assert.equal(reply.status, 201);
  const news = await request("GET", "/api/news?limit=20", { token: "member" });
  assert.ok(news.data.items.some((item) => item.id === created.data.id && item.kind === "hymn"));
  const feed = await request("GET", "/api/posts", { token: "member" });
  assert.ok(feed.data.posts.some((post) => post.id === created.data.id));
  const featured = await request("GET", "/api/featured", { token: "member" });
  assert.notEqual(featured.data.video?.id, created.data.id);
});

test("media stream supports range requests and correct headers", async () => {
  const payload = Buffer.alloc(2048, 7);
  payload[0] = 0xff;
  payload[1] = 0xd8;
  payload[2] = 0xff;
  const source = http.createServer((req, res) => {
    const range = req.headers.range;
    if (range) {
      const match = /bytes=(\d+)-(\d*)/.exec(range);
      const start = Number(match[1]);
      const end = match[2] ? Number(match[2]) : payload.length - 1;
      res.writeHead(206, {
        "content-type": "application/octet-stream",
        "content-range": `bytes ${start}-${end}/${payload.length}`,
        "accept-ranges": "bytes",
      });
      res.end(payload.subarray(start, end + 1));
      return;
    }
    res.writeHead(200, { "content-type": "application/octet-stream", "content-length": payload.length });
    res.end(payload);
  });
  await new Promise((resolve) => source.listen(0, "127.0.0.1", resolve));
  const { port } = source.address();
  try {
    await request("GET", "/api/me", { token: "member" });
    getDb().prepare(
      `INSERT INTO posts (id, author_id, author_name, category, body, media_type, media_url, status, created_at, content_type)
       VALUES ('range-photo', 'member-1', 'Member', 'general', 'Photo', 'photo', ?, 'visible', ?, 'image/jpeg')`
    ).run(`http://127.0.0.1:${port}/photo.jpg`, new Date().toISOString());
    const ticket = await request("GET", "/media/range-photo/play", { token: "member" });
    assert.equal(ticket.status, 200);
    const partial = await request("GET", `${ticket.data.url}`, { headers: { Range: "bytes=0-15" } });
    assert.equal(partial.status, 206);
    assert.equal(partial.headers.get("accept-ranges"), "bytes");
    assert.equal(partial.headers.get("content-type"), "image/jpeg");
    assert.equal(partial.headers.get("x-content-type-options"), "nosniff");
    assert.equal(partial.data.length, 16);
    const anon = await request("GET", "/media/range-photo/view");
    assert.equal(anon.status, 401);
  } finally {
    source.close();
  }
});

test("document media is downloaded and not rendered inline", async () => {
  const pdf = Buffer.from("%PDF-1.4\nparish\n");
  const source = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/pdf" });
    res.end(pdf);
  });
  await new Promise((resolve) => source.listen(0, "127.0.0.1", resolve));
  const { port } = source.address();
  try {
    await request("GET", "/api/me", { token: "member" });
    getDb().prepare(
      `INSERT INTO posts (id, author_id, author_name, category, title, body, media_type, media_url, status, created_at, content_type)
       VALUES ('hymn-doc', 'master-1', 'Master', 'hymn', 'Sheet', '', 'document', ?, 'visible', ?, 'application/pdf')`
    ).run(`http://127.0.0.1:${port}/sheet.pdf`, new Date().toISOString());
    const view = await request("GET", "/media/hymn-doc/view", { token: "member" });
    assert.equal(view.status, 200);
    assert.match(view.headers.get("content-disposition") || "", /attachment/);
    assert.equal(view.headers.get("x-content-type-options"), "nosniff");
    assert.equal(view.headers.get("content-type"), "application/octet-stream");
  } finally {
    source.close();
  }
});

test("existing draft questions are approved by the additive migration text", () => {
  const sql = fs.readFileSync(new URL("../migrations/006_continuation_b.sql", import.meta.url), "utf8");
  assert.match(sql, /UPDATE question_bank SET status = 'approved', active = 1/);
  const drafts = getDb().prepare("SELECT COUNT(*) AS count FROM question_bank WHERE status = 'draft'").get().count;
  assert.equal(drafts, 0);
});

test("celestial about is available to members", async () => {
  const about = await request("GET", "/api/worldwide/about", { token: "member" });
  assert.equal(about.status, 200);
  assert.match(about.data.source_credit, /celestialchurch.com/);
});
