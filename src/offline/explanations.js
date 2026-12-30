import { api } from "../apiClient";
import { explanationChunkId } from "../../explanation-chunks.js";
import { listData, readData, removeData, updateData, writeData } from "./storage";
import { isInstalled } from "./installed";
import { offlineRequest } from "./request";
import { emit, isOffline } from "./state";

const PREFIX = "explanations:";
const OPENED = `${PREFIX}opened`;
const OPENED_LIMIT = 300;
const REFRESH_MS = 6 * 60 * 60 * 1000;
const LABELS = { ai: "Verse Reflection", admin: "admin-written" };
const chunkKey = (id) => `${PREFIX}chunk:${id}`;

async function decode(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return JSON.parse(await new Response(stream).text());
}

let downloading = null;
let lastRefresh = 0;
let generation = 0;

async function download(uid) {
  const token = generation;
  const manifest = await api("/api/explanations/offline", { retry: false });
  const saved = new Map((await listData((key) => key.startsWith(chunkKey("")))).map(({ key, value }) => [key, value]));
  const wanted = new Set(manifest.chunks.map((chunk) => chunkKey(chunk.id)));
  let failed = 0;
  for (const chunk of manifest.chunks) {
    if (token !== generation || isOffline()) {
      failed += 1;
      break;
    }
    if (saved.get(chunkKey(chunk.id))?.version === chunk.version) continue;
    try {
      const response = await offlineRequest(`/api/explanations/offline/${chunk.id}`, uid);
      const bytes = new Uint8Array(await response.arrayBuffer());
      await decode(bytes);
      if (token !== generation) break;
      await writeData(chunkKey(chunk.id), { compressed: bytes, count: chunk.count, version: chunk.version });
    } catch {
      failed += 1;
    }
  }
  if (token !== generation) return { failed: 1 };
  await removeData((key) => key.startsWith(chunkKey("")) && !wanted.has(key));
  if (!failed) {
    // Everything saved on the server is now in the chunks.
    await removeData((key) => key === OPENED);
    lastRefresh = Date.now();
  }
  emit("ccc-offline-content");
  return { failed };
}

/** Downloads saved explanations in small chunks. Only chunks that changed are downloaded again. */
export function downloadExplanations(uid, { force = false } = {}) {
  if (!uid || !isInstalled() || isOffline()) return Promise.resolve({ failed: 0 });
  if (downloading) return downloading;
  if (!force && Date.now() - lastRefresh < REFRESH_MS) return Promise.resolve({ failed: 0 });
  downloading = download(uid).finally(() => { downloading = null; });
  return downloading;
}

export function cancelExplanationDownload() {
  generation += 1;
  lastRefresh = 0;
}

/** Keeps an explanation the member opened online until the next download includes it. */
export async function rememberExplanation(item) {
  if (!isInstalled() || !item?.reference || !item.explanation) return;
  const { reference, explanation, source, updated_at } = item;
  await updateData(OPENED, [], (items) => [
    ...items.filter((other) => other.reference !== reference),
    { reference, explanation, source, updated_at },
  ].slice(-OPENED_LIMIT));
}

export async function readSavedExplanation(reference) {
  if (!isInstalled() || !reference) return null;
  const same = (item) => item.reference.toLowerCase() === reference.toLowerCase();
  const opened = (await readData(OPENED, [])).find(same) || null;
  const id = explanationChunkId(reference);
  const chunk = id ? await readData(chunkKey(id)) : null;
  let packed = null;
  if (chunk?.compressed) {
    try {
      packed = (await decode(chunk.compressed)).items.find(same) || null;
    } catch {
      packed = null;
    }
  }
  const found = opened && packed
    ? (String(opened.updated_at) > String(packed.updated_at) ? opened : packed)
    : opened || packed;
  if (!found) return null;
  const explanation = String(found.explanation || "").replace(/\s*(?:please\s+)?(?:speak with|talk to|ask|consult|check with)\s+(?:your\s+)?pastor\b[^.!?]*\b(?:church|teaching|teachings|doctrine)\b[^.!?]*[.!?]?/gi, "").replace(/\s+/g, " ").trim();
  return { ...found, explanation: explanation || found.explanation, label: LABELS[found.source] || "" };
}

export async function explanationUsage() {
  if (!isInstalled()) return { count: 0, bytes: 0 };
  const chunks = await listData((key) => key.startsWith(chunkKey("")));
  return chunks.reduce((sum, { value }) => ({
    count: sum.count + (value?.count || 0),
    bytes: sum.bytes + (value?.compressed?.byteLength || 0),
  }), { count: 0, bytes: 0 });
}
