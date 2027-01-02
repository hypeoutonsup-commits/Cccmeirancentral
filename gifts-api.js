import crypto from "node:crypto";
import { getDb } from "./db.js";
import { isStaff, isMasterUser } from "./permissions.js";
import { hasPermission } from "./permissions.js";
import { deleteMedia, putPublicObject, storageProvider } from "./storage.js";
import { sniffAllowed } from "./file-safety.js";
import { readRaw } from "./question-import.js";
import { publicAppUrl } from "./public-url.js";
import {
  adminInviteRows,
  adminInvites,
  applyInvite,
  displayPhoto,
  ensureInviteCode,
  finishInviteGift,
  grantWelcomeGift,
  inviteSettings,
  inviteSummary,
  recordSignIn,
  saveInviteSettings,
  saveWelcomeSettings,
  voidInvite,
  welcomeSettings,
} from "./gifts.js";

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

function canManageGift(user) {
  return Boolean(user && (isMasterUser(user) || hasPermission(user, "payments")));
}

function addressOf(req) {
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return forwarded || req.socket?.remoteAddress || "unknown";
}

export function noteMemberRequest(user) {
  recordSignIn(user?.id);
}

export function photoOf(user) {
  return displayPhoto(user);
}

export async function handleGifts(req, res, { requireUser, readBody }) {
  const url = new URL(req.url, "http://127.0.0.1");
  const path = url.pathname;
  const method = req.method || "GET";
  const owned = path === "/api/account/avatar" || path === "/api/account/avatar-thumb" || path === "/api/invites" || path === "/api/invites/code" || path === "/api/invites/apply"
    || path === "/api/admin/welcome-gift" || path === "/api/admin/invites" || path === "/api/admin/invites/void";
  if (!owned) return false;
  const user = await requireUser(req);

  if (method === "POST" && path === "/api/account/avatar") {
    let bytes;
    try {
      bytes = await readRaw(req, 2 * 1024 * 1024);
    } catch (error) {
      if (error.status === 413) fail(400, "The profile picture must be 2 MB or smaller");
      throw error;
    }
    if (bytes.length > 2 * 1024 * 1024) fail(400, "The profile picture must be 2 MB or smaller");
    const type = sniffAllowed(bytes);
    if (type !== "image/jpeg" && type !== "image/webp") fail(400, "Choose a JPEG or WebP photo");
    if (storageProvider() !== "r2") fail(503, "Photo storage is not available yet. Your Google photo will be used.");
    const ext = type === "image/webp" ? "webp" : "jpg";
    const key = `avatars/${user.id}/${crypto.randomUUID()}.${ext}`;
    const saved = await putPublicObject(key, bytes, type);
    if (!saved) fail(503, "Photo storage is not available yet. Your Google photo will be used.");
    const previous = getDb().prepare("SELECT avatar_url FROM users WHERE id = ?").get(user.id)?.avatar_url || "";
    getDb().prepare("UPDATE users SET avatar_url = ? WHERE id = ?").run(saved, user.id);
    if (previous && previous !== saved && previous.includes(`/avatars/${user.id}/`)) await deleteMedia(previous);
    json(res, 200, { avatar_url: saved, photo_url: saved });
    return true;
  }

  if (method === "POST" && path === "/api/account/avatar-thumb") {
    let bytes;
    try {
      bytes = await readRaw(req, 512 * 1024);
    } catch (error) {
      if (error.status === 413) fail(400, "The profile picture must be 2 MB or smaller");
      throw error;
    }
    const type = sniffAllowed(bytes);
    if (type !== "image/jpeg" && type !== "image/webp") fail(400, "Choose a JPEG or WebP photo");
    if (storageProvider() !== "r2") fail(503, "Photo storage is not available yet. Your Google photo will be used.");
    const ext = type === "image/webp" ? "webp" : "jpg";
    const key = `avatars/${user.id}/thumb-${crypto.randomUUID()}.${ext}`;
    const saved = await putPublicObject(key, bytes, type);
    if (!saved) fail(503, "Photo storage is not available yet. Your Google photo will be used.");
    const previous = getDb().prepare("SELECT avatar_thumb_url FROM users WHERE id = ?").get(user.id)?.avatar_thumb_url || "";
    getDb().prepare("UPDATE users SET avatar_thumb_url = ? WHERE id = ?").run(saved, user.id);
    if (previous && previous !== saved && previous.includes(`/avatars/${user.id}/`)) await deleteMedia(previous);
    json(res, 200, { avatar_thumb_url: saved });
    return true;
  }

  if (method === "GET" && path === "/api/invites") {
    json(res, 200, inviteSummary(user.id, publicAppUrl(req)));
    return true;
  }
  if (method === "POST" && path === "/api/invites/code") {
    const code = ensureInviteCode(user.id);
    json(res, 200, { ...inviteSummary(user.id, publicAppUrl(req)), code });
    return true;
  }
  if (method === "POST" && path === "/api/invites/apply") {
    const body = await readBody(req);
    json(res, 200, applyInvite(user, body.code, addressOf(req)));
    return true;
  }

  if (path === "/api/admin/welcome-gift") {
    if (!canManageGift(user)) fail(403, "Admin permission required");
    if (method === "GET") {
      json(res, 200, welcomeSettings());
      return true;
    }
    if (method === "POST") {
      json(res, 200, saveWelcomeSettings(await readBody(req)));
      return true;
    }
  }

  if (path === "/api/admin/invites" || path === "/api/admin/invites/void") {
    if (!isStaff(user)) fail(403, "Admin only");
    if (method === "GET" && path === "/api/admin/invites") {
      json(res, 200, { settings: inviteSettings(), referrers: adminInvites(), invites: adminInviteRows() });
      return true;
    }
    if (method === "POST" && path === "/api/admin/invites") {
      json(res, 200, { settings: saveInviteSettings(await readBody(req)), referrers: adminInvites(), invites: adminInviteRows() });
      return true;
    }
    if (method === "POST" && path === "/api/admin/invites/void") {
      const body = await readBody(req);
      voidInvite(String(body.id || ""));
      json(res, 200, { ok: true, settings: inviteSettings(), referrers: adminInvites(), invites: adminInviteRows() });
      return true;
    }
  }

  fail(404, "Not found");
}

export { grantWelcomeGift, finishInviteGift };
