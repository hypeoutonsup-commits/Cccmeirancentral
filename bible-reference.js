import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { parseBibleReference, referenceLabel } from "./src/bible.js";

const root = path.dirname(fileURLToPath(import.meta.url));
let bible;

export function bundledBible() {
  if (!bible) {
    const file = fs.readdirSync(path.join(root, "public")).find((name) => /^kjv-.*\.json\.gz$/.test(name));
    bible = JSON.parse(gunzipSync(fs.readFileSync(path.join(root, "public", file))).toString("utf8"));
  }
  return bible;
}

function invalid(message = "Enter a valid Bible reference, such as John 3:16 or John 3:16-18.") {
  throw Object.assign(new Error(message), { status: 400 });
}

export function resolveBibleReference(input, { requireVerse = false, maxVerses = 60 } = {}) {
  if (typeof input !== "string" || !input.trim() || input.length > 120) invalid();
  const cleaned = input.normalize("NFKC").replace(/\s*\(KJV\)\s*$/i, "").trim();
  const parsed = parseBibleReference(cleaned);
  if (parsed.length !== 1) invalid(parsed.length > 1 ? `Ambiguous Bible reference: ${cleaned}` : `Invalid Bible reference: ${cleaned}`);
  const ref = parsed[0];
  if (!/\d\s*(?:[:.]|\s+v|$)/i.test(cleaned.replace(/^[123]\s*/, ""))) invalid(`Invalid Bible reference: ${cleaned}`);
  if (requireVerse && !ref.verse) invalid(`Include a verse number in the Bible reference: ${cleaned}`);
  const chapter = bundledBible().find(([name]) => name === ref.book)?.[1]?.[ref.chapter - 1];
  if (!chapter) invalid(`Bible reference not found: ${cleaned}`);
  const start = ref.verse || 1;
  const end = ref.verse ? ref.end || ref.verse : chapter.length;
  if (end < start || !chapter[start - 1] || !chapter[end - 1]) invalid(`Bible reference not found: ${cleaned}`);
  if (end - start + 1 > maxVerses) invalid(`Choose a shorter passage of at most ${maxVerses} verses.`);
  const reference = referenceLabel({ ...ref, end: ref.verse ? end : null });
  return {
    key: reference.toLowerCase(),
    reference,
    text: chapter.slice(start - 1, end).join(" "),
  };
}
