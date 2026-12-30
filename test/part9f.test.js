import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-part9f-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";
process.env.WORLDWIDE_SKIP_FETCH = "1";

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { databaseIntegrity, getDb } = await import("../db.js");
const backups = await import("../backups.js");

const people = ["master", "editor", "member"];
setTestVerifier(async (token) => {
  if (!people.includes(token)) throw Object.assign(new Error("Invalid token"), { status: 401 });
  return { uid: token, email: `${token}@example.com`, name: token, picture: "" };
});

const server = http.createServer((req, res) => handleApi(req, res));
let base;

before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const token of people) await fetch(`${base}/api/me`, { headers: { authorization: `Bearer ${token}` } });
  getDb().prepare("UPDATE users SET terms_accepted_at = ?").run(new Date().toISOString());
  getDb().prepare("UPDATE users SET role = 'admin' WHERE id = 'editor'").run();
  getDb().prepare("INSERT INTO admin_permissions (email, user_id, permission, granted_by, granted_at) VALUES ('editor@example.com', 'editor', 'home_content', 'master', ?)").run(new Date().toISOString());
});

after(async () => {
  await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
});

async function request(method, url, { token, body } = {}) {
  const response = await fetch(base + url, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const type = response.headers.get("content-type") || "";
  if (type.includes("sqlite")) return { status: response.status, cache: response.headers.get("cache-control"), bytes: Buffer.from(await response.arrayBuffer()) };
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

function child(script, env) {
  return spawnSync(process.execPath, ["--experimental-sqlite", "--input-type=module", "-e", script], {
    cwd: root,
    env: { ...process.env, ...env },
    encoding: "utf8",
  });
}

test("a missing database folder is created, WAL is on, and the integrity check passes", () => {
  const nested = path.join(dir, "missing", "nested", "app.sqlite");
  const result = child(`
    const { getDb, databaseIntegrity } = await import("./db.js");
    const db = getDb();
    console.log(JSON.stringify({
      folder: true,
      wal: db.prepare("PRAGMA journal_mode").get().journal_mode,
      sync: db.prepare("PRAGMA synchronous").get().synchronous,
      integrity: databaseIntegrity(),
      check: db.prepare("PRAGMA quick_check").get().quick_check,
    }));
  `, { SQLITE_PATH: "", DATABASE_PATH: nested, NODE_ENV: "test" });
  assert.equal(result.status, 0, result.stderr);
  const info = JSON.parse(result.stdout.trim().split("\n").at(-1));
  assert.equal(fs.existsSync(path.dirname(nested)), true);
  assert.equal(info.wal, "wal");
  assert.equal(info.sync, 1);
  assert.equal(info.integrity, "ok");
  assert.equal(info.check, "ok");
  assert.equal(databaseIntegrity(), "ok");
  assert.equal(getDb().prepare("PRAGMA journal_mode").get().journal_mode, "wal");
});

test("production warns when the database is in the app folder or /tmp", () => {
  const unsafe = child(`
    const { logDatabasePath } = await import("./db.js");
    logDatabasePath();
  `, { NODE_ENV: "production", SQLITE_PATH: path.join(root, "data", "parish.sqlite"), DATABASE_PATH: "" });
  assert.match(unsafe.stderr + unsafe.stdout, /Warning: the database path is inside the app folder or \/tmp/);
  const tmp = child(`
    const { logDatabasePath } = await import("./db.js");
    logDatabasePath();
  `, { NODE_ENV: "production", SQLITE_PATH: "/tmp/parish-unsafe.sqlite", DATABASE_PATH: "" });
  assert.match(tmp.stderr + tmp.stdout, /Warning: the database path/);
  const safe = child(`
    const { logDatabasePath } = await import("./db.js");
    logDatabasePath();
  `, { NODE_ENV: "production", SQLITE_PATH: "", DATABASE_PATH: "/data/app.db" });
  assert.match(safe.stdout, /Database path OK \(persistent\)/);
  assert.equal(safe.stdout.includes("/data/app.db"), false);
});

test("a reader can open the database while another connection holds a write", () => {
  getDb().exec("BEGIN IMMEDIATE");
  getDb().prepare("UPDATE users SET display_name = display_name WHERE id = 'member'").run();
  const reader = new DatabaseSync(process.env.SQLITE_PATH, { readOnly: true });
  assert.equal(reader.prepare("SELECT id FROM users WHERE id = 'member'").get().id, "member");
  reader.close();
  getDb().exec("COMMIT");
});

test("a backup is a valid database, and only the newest 14 backup files are kept", () => {
  const folder = backups.backupsFolder();
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "keep-me.txt"), "keep");
  for (let i = 0; i < 16; i += 1) {
    const made = backups.createBackup("manual");
    assert.equal(made.skipped, false);
  }
  const names = backups.listBackups();
  assert.equal(names.length, 14);
  assert.equal(fs.existsSync(path.join(folder, "keep-me.txt")), true);
  const copy = new DatabaseSync(path.join(folder, names[0].name), { readOnly: true });
  assert.equal(copy.prepare("PRAGMA quick_check").get().quick_check, "ok");
  assert.ok(copy.prepare("SELECT COUNT(*) AS n FROM users").get().n >= 1);
  copy.close();
});

test("low disk space skips the backup and records a warning", () => {
  backups.setBackupFreeBytes(() => 100);
  const before = backups.listBackups().length;
  const result = backups.createBackup("manual");
  assert.equal(result.skipped, true);
  assert.match(result.warning, /500 MB/);
  assert.equal(backups.listBackups().length, before);
  backups.setBackupFreeBytes(null);
});

test("an import of 100 or more rows creates a backup first", async () => {
  const before = new Set(backups.listBackups().map((item) => item.name));
  const blocks = [];
  for (let i = 0; i < 100; i += 1) blocks.push(`topic: bible\ndifficulty: 2\nquestion: Backup question ${i}\na: One\nb: Two\nc: Three\nd: Four\ncorrect: b`);
  const imported = await request("POST", "/api/admin/questions/import", { token: "master", body: { text: blocks.join("\n\n") } });
  assert.equal(imported.status, 200);
  assert.equal(imported.data.imported, 100);
  const added = backups.listBackups().filter((item) => !before.has(item.name));
  assert.equal(added.length, 1);
});

test("only the master admin can list, create, or download a backup", async () => {
  assert.equal((await request("GET", "/api/admin/backups")).status, 401);
  assert.equal((await request("GET", "/api/admin/backups", { token: "member" })).status, 403);
  assert.equal((await request("GET", "/api/admin/backups", { token: "editor" })).status, 403);
  assert.equal((await request("POST", "/api/admin/backups", { token: "editor", body: {} })).status, 403);
  const created = await request("POST", "/api/admin/backups", { token: "master", body: {} });
  assert.equal(created.status, 200);
  assert.equal(created.data.skipped, false);
  const listed = await request("GET", "/api/admin/backups", { token: "master" });
  assert.ok(listed.data.backups.length >= 1);
  const name = listed.data.backups[0].name;
  assert.equal((await request("GET", `/api/admin/backups/${name}/download`, { token: "member" })).status, 403);
  const file = await request("GET", `/api/admin/backups/${name}/download`, { token: "master" });
  assert.equal(file.status, 200);
  assert.match(file.cache, /no-store/);
  const copyPath = path.join(dir, "downloaded.sqlite");
  fs.writeFileSync(copyPath, file.bytes);
  const copy = new DatabaseSync(copyPath, { readOnly: true });
  assert.equal(copy.prepare("PRAGMA quick_check").get().quick_check, "ok");
  copy.close();
  const actions = getDb().prepare("SELECT action, target FROM audit_log WHERE action IN ('create_backup', 'download_backup') ORDER BY created_at").all();
  assert.ok(actions.some((row) => row.action === "create_backup" && row.target === created.data.name));
  assert.ok(actions.some((row) => row.action === "download_backup" && row.target === name));
  assert.equal(actions.some((row) => String(row.target).includes("member")), false);
});

test("a backup file is not reachable by a public URL", async () => {
  const port = 18000 + (process.pid % 1000);
  const childServer = spawn(process.execPath, ["--experimental-sqlite", "server.js"], {
    cwd: root,
    env: { ...process.env, PORT: String(port), SQLITE_PATH: process.env.SQLITE_PATH, NODE_ENV: "test" },
    stdio: "ignore",
  });
  try {
    let ready = false;
    for (let i = 0; i < 40; i += 1) {
      try {
        const health = await fetch(`http://127.0.0.1:${port}/health`);
        if (health.ok) { ready = true; break; }
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(ready, true);
    const name = backups.listBackups()[0].name;
    for (const url of [`/backups/${name}`, `/data/backups/${name}`, `/api/admin/backups/${name}/download`]) {
      const response = await fetch(`http://127.0.0.1:${port}${url}`);
      const text = await response.text();
      assert.equal(text.startsWith("SQLite format 3"), false);
    }
  } finally {
    childServer.kill();
  }
});

test("a migration on an existing database is backed up first", () => {
  const file = path.join(dir, "migrate.sqlite");
  const first = child(`
    await import("./backups.js");
    const { getDb } = await import("./db.js");
    getDb();
  `, { SQLITE_PATH: file, DATABASE_PATH: "" });
  assert.equal(first.status, 0, first.stderr);
  const db = new DatabaseSync(file);
  db.prepare("DELETE FROM schema_migrations WHERE id = '025_teams'").run();
  db.close();
  const second = child(`
    await import("./backups.js");
    const { getDb } = await import("./db.js");
    getDb();
  `, { SQLITE_PATH: file, DATABASE_PATH: "" });
  assert.equal(second.status, 0, second.stderr);
  const folder = path.join(path.dirname(file), "backups");
  assert.ok(fs.readdirSync(folder).some((name) => name.startsWith("parish-backup-")));
});

test("a failed integrity check warns and does not replace the database", () => {
  const file = path.join(dir, "broken.sqlite");
  fs.writeFileSync(file, "this is not a database");
  const before = fs.readFileSync(file);
  const result = child(`
    const { getDb, databaseIntegrity } = await import("./db.js");
    try { getDb(); console.log(databaseIntegrity()); }
    catch (error) { console.log("open-failed"); }
  `, { SQLITE_PATH: file, DATABASE_PATH: "" });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(fs.readFileSync(file), before);
  assert.match(result.stderr + result.stdout, /integrity check failed|open-failed/);
});
