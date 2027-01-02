import fs from "node:fs";
import crypto from "node:crypto";
import { databaseInsideData, databasePath, getDb } from "./db.js";
import { isMasterUser } from "./permissions.js";
import { backupFile, backupWarning, createBackup, listBackups, offsiteStatus } from "./backups.js";

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

function audit(user, action, target) {
  getDb().prepare("INSERT INTO audit_log (id, actor_id, action, target, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(crypto.randomUUID(), user.id, action, target, new Date().toISOString());
}

export async function handleBackups(req, res, { requireUser }) {
  const url = new URL(req.url, "http://127.0.0.1");
  const pathName = url.pathname;
  if (pathName !== "/api/admin/backups" && !pathName.startsWith("/api/admin/backups/")) return false;
  const user = await requireUser(req);
  if (!isMasterUser(user)) fail(403, "Master admin only");

  if (req.method === "GET" && pathName === "/api/admin/backups") {
    const backups = listBackups();
    let fileSize = 0;
    try { fileSize = fs.statSync(databasePath()).size; } catch { fileSize = 0; }
    json(res, 200, {
      backups,
      warning: backupWarning(),
      storage_persistent: databaseInsideData(),
      storage_label: databaseInsideData() ? "Storage: persistent" : "Storage: NOT persistent",
      file_size: fileSize,
      last_backup_at: backups[0]?.created_at || null,
      offsite: offsiteStatus(),
      offsite_label: `Off-site copy: ${offsiteStatus()}`,
    });
    return true;
  }
  if (req.method === "POST" && pathName === "/api/admin/backups") {
    const result = createBackup("manual");
    if (!result.skipped) audit(user, "create_backup", result.name);
    const backups = listBackups();
    let fileSize = 0;
    try { fileSize = fs.statSync(databasePath()).size; } catch { fileSize = 0; }
    json(res, 200, {
      ...result,
      backups,
      warning: backupWarning(),
      storage_persistent: databaseInsideData(),
      storage_label: databaseInsideData() ? "Storage: persistent" : "Storage: NOT persistent",
      file_size: fileSize,
      last_backup_at: backups[0]?.created_at || null,
      offsite: offsiteStatus(),
      offsite_label: `Off-site copy: ${offsiteStatus()}`,
    });
    return true;
  }
  const match = pathName.match(/^\/api\/admin\/backups\/([^/]+)\/download$/);
  if (req.method === "GET" && match) {
    const name = decodeURIComponent(match[1]);
    const file = backupFile(name);
    if (!file) fail(404, "Backup not found");
    audit(user, "download_backup", name);
    const stat = fs.statSync(file);
    res.writeHead(200, {
      "content-type": "application/vnd.sqlite3",
      "content-disposition": `attachment; filename="${name}"`,
      "content-length": stat.size,
      "cache-control": "no-store",
    });
    fs.createReadStream(file).pipe(res);
    return true;
  }
  fail(404, "Not found");
}
