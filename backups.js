import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { APP_TIMEZONE, calendarDate } from "./calendar.js";
import { databaseFolder, databasePath, getDb, setBackupModule } from "./db.js";
import { deleteBackupObject, listBackupObjects, putBackupObject, r2Config } from "./storage.js";

const KEEP = 14;
const LOW_DISK = 500 * 1024 * 1024;
const NAME = /^parish-backup-\d{4}-\d{2}-\d{2}T\d{9}Z\.sqlite$/;

let freeBytes = defaultFreeBytes;
let warning = "";
let lastDaily = "";
let offsite = r2Config() ? "OK" : "not configured";

function defaultFreeBytes(folder) {
  const stats = fs.statfsSync(folder);
  return Number(stats.bavail) * Number(stats.bsize);
}

export function setBackupFreeBytes(next) {
  freeBytes = next || defaultFreeBytes;
}

export function backupsFolder() {
  return path.join(databaseFolder(), "backups");
}

export function backupWarning() {
  return warning;
}

export function offsiteStatus() {
  if (!r2Config()) return "not configured";
  return offsite;
}

export async function copyBackupOffsite(name) {
  if (!r2Config()) {
    offsite = "not configured";
    console.warn("Warning: off-site backup copy is not configured.");
    return { ok: false, status: offsite };
  }
  const file = backupFile(name);
  if (!file) {
    offsite = "failed";
    console.warn("Warning: the off-site backup copy failed.");
    return { ok: false, status: offsite };
  }
  try {
    await putBackupObject(`backups/${name}`, fs.readFileSync(file));
    const keys = (await listBackupObjects()).sort().reverse();
    for (const key of keys.slice(14)) await deleteBackupObject(key);
    offsite = "OK";
    return { ok: true, status: offsite };
  } catch {
    offsite = "failed";
    console.warn("Warning: the off-site backup copy failed.");
    return { ok: false, status: offsite };
  }
}

function stamp(at = new Date()) {
  return at.toISOString().replace(/:/g, "").replace(".", "");
}

function lagosClock(at = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: APP_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const value = Object.fromEntries(parts.filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
  return { date: calendarDate(at), hour: Number(value.hour), minute: Number(value.minute) };
}

export function listBackups() {
  const folder = backupsFolder();
  if (!fs.existsSync(folder)) return [];
  return fs.readdirSync(folder)
    .filter((name) => NAME.test(name))
    .map((name) => {
      const file = path.join(folder, name);
      const stat = fs.statSync(file);
      return { name, size: stat.size, created_at: stat.mtime.toISOString() };
    })
    .sort((a, b) => b.name.localeCompare(a.name));
}

function pruneBackups() {
  const extra = listBackups().slice(KEEP);
  for (const item of extra) fs.unlinkSync(path.join(backupsFolder(), item.name));
}

function sqlPath(file) {
  return file.replace(/'/g, "''");
}

/** Snapshot with VACUUM INTO. Never copies the live database file. */
export function createBackup(reason = "manual") {
  getDb();
  const folder = backupsFolder();
  fs.mkdirSync(folder, { recursive: true });
  let free = LOW_DISK;
  try {
    free = freeBytes(databaseFolder());
  } catch {
    free = LOW_DISK;
  }
  if (free < LOW_DISK) {
    warning = "Backup skipped because free disk space is under 500 MB.";
    console.warn(warning);
    return { skipped: true, warning, reason };
  }
  warning = "";
  const name = `parish-backup-${stamp()}.sqlite`;
  const target = path.join(folder, name);
  getDb().exec(`VACUUM INTO '${sqlPath(target)}'`);
  const check = new DatabaseSync(target, { readOnly: true });
  try {
    const row = check.prepare("PRAGMA quick_check").get();
    if (String(Object.values(row)[0]) !== "ok") throw new Error("Backup integrity check failed");
  } finally {
    check.close();
  }
  pruneBackups();
  return { skipped: false, name, size: fs.statSync(target).size, reason };
}

export function backupBeforeImport(rowCount) {
  if (Number(rowCount) < 100) return null;
  try {
    return createBackup("import");
  } catch (error) {
    console.warn("Warning: the backup before import was skipped.", error.message);
    return null;
  }
}

export function backupFile(name) {
  if (!NAME.test(name)) return null;
  const file = path.join(backupsFolder(), name);
  if (!file.startsWith(backupsFolder() + path.sep) || !fs.existsSync(file)) return null;
  return file;
}

export function maybeDailyBackup(at = new Date()) {
  const clock = lagosClock(at);
  if (clock.hour !== 3 || clock.minute > 10) return null;
  if (lastDaily === clock.date) return null;
  lastDaily = clock.date;
  try {
    const result = createBackup("daily");
    if (result && !result.skipped) copyBackupOffsite(result.name).catch(() => {});
    return result;
  } catch (error) {
    console.warn("Warning: the daily backup was skipped.", error.message);
    return null;
  }
}

export function startBackupScheduler() {
  maybeDailyBackup();
  const timer = setInterval(() => maybeDailyBackup(), 60_000);
  timer.unref?.();
  return timer;
}

setBackupModule({ createBackup });

export { databasePath };
