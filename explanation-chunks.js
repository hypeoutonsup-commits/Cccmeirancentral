import { BIBLE_BOOKS } from "./src/bible.js";

export const CHAPTERS_PER_CHUNK = 10;

const BOOK_INDEX = new Map(BIBLE_BOOKS.map(([name], index) => [name.toLowerCase(), index]));
BOOK_INDEX.set("psalm", BOOK_INDEX.get("psalms"));

/** Returns the offline chunk that holds a saved reference, such as "42-0" for John 3:16. */
export function explanationChunkId(reference) {
  const match = String(reference || "").trim().toLowerCase().match(/^(.+?) (\d+)(?::\d+(?:-\d+)?)?$/);
  const book = match ? BOOK_INDEX.get(match[1]) : undefined;
  if (book === undefined) return null;
  return `${book}-${Math.floor((Number(match[2]) - 1) / CHAPTERS_PER_CHUNK)}`;
}
