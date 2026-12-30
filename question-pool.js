import crypto from "node:crypto";

export function questionHash(id) {
  return crypto.createHash("sha256").update(String(id)).digest().readUInt32BE(0) / 2 ** 32 * 100;
}

export function questionPool(id, share = 25) {
  return questionHash(id) < Number(share) ? "offline" : "server";
}
