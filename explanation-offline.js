import crypto from "node:crypto";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { getDb } from "./db.js";
import { serializeExplanation } from "./explanations.js";
import { explanationChunkId } from "./explanation-chunks.js";

const compress = promisify(gzip);

let cached = { signature: "", chunks: new Map() };
const packs = new Map();

function groups() {
  const { n, latest } = getDb().prepare("SELECT COUNT(*) AS n, MAX(updated_at) AS latest FROM verse_explanations").get();
  const signature = `${n}:${latest}`;
  if (cached.signature !== signature) cached = { signature, chunks: readGroups() };
  return cached.chunks;
}

function readGroups() {
  const rows = getDb().prepare("SELECT reference_key, source, updated_at FROM verse_explanations ORDER BY reference_key").all();
  const chunks = new Map();
  for (const row of rows) {
    const id = explanationChunkId(row.reference_key);
    if (!id) continue;
    if (!chunks.has(id)) chunks.set(id, { keys: [], hash: crypto.createHash("sha256") });
    const chunk = chunks.get(id);
    chunk.keys.push(row.reference_key);
    chunk.hash.update(`${row.reference_key}\n${row.source}\n${row.updated_at}\n`);
  }
  for (const chunk of chunks.values()) chunk.version = chunk.hash.digest("hex").slice(0, 16);
  return chunks;
}

/** Lists the saved explanation chunks so a device can download only those that changed. */
export function explanationManifest() {
  let count = 0;
  const chunks = [...groups()].map(([id, chunk]) => {
    count += chunk.keys.length;
    return { id, count: chunk.keys.length, version: chunk.version };
  });
  return { version: 1, count, chunks };
}

export async function explanationPack(id) {
  const chunk = groups().get(id);
  if (!chunk) return null;
  const ready = packs.get(id);
  if (ready?.version === chunk.version) return ready.bytes;
  const find = getDb().prepare("SELECT * FROM verse_explanations WHERE reference_key = ?");
  const items = chunk.keys.map((key) => find.get(key)).filter(Boolean).map((row) => {
    const { reference, explanation, source, updated_at } = serializeExplanation(row);
    return { reference, explanation, source, updated_at };
  });
  const bytes = await compress(JSON.stringify({ version: 1, items }));
  packs.set(id, { version: chunk.version, bytes });
  return bytes;
}
