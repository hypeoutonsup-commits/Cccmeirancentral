import { waitToRetry } from "./connecting.js";
import { isInstalled } from "./offline/installed.js";

export const BIBLE_BOOKS = [
  ["Genesis", "gen ge gn"],
  ["Exodus", "ex exod exo"],
  ["Leviticus", "lev le lv"],
  ["Numbers", "num nu nm nb"],
  ["Deuteronomy", "deut deu de dt"],
  ["Joshua", "josh jos jsh"],
  ["Judges", "judg jdg jg"],
  ["Ruth", "rth ru"],
  ["1 Samuel", "1 sam|1 sa|1 sm"],
  ["2 Samuel", "2 sam|2 sa|2 sm"],
  ["1 Kings", "1 kgs|1 ki|1 kin|1 kg"],
  ["2 Kings", "2 kgs|2 ki|2 kin|2 kg"],
  ["1 Chronicles", "1 chr|1 chron|1 ch|1 chronicles"],
  ["2 Chronicles", "2 chr|2 chron|2 ch"],
  ["Ezra", "ezr"],
  ["Nehemiah", "neh ne"],
  ["Esther", "esth est es"],
  ["Job", "jb"],
  ["Psalms", "ps psalm pslm psa pss"],
  ["Proverbs", "prov pro prv pr"],
  ["Ecclesiastes", "eccl ecc eccles qoh"],
  ["Song of Solomon", "song|song of songs|songs|sos|so|canticles"],
  ["Isaiah", "isa is"],
  ["Jeremiah", "jer je"],
  ["Lamentations", "lam la"],
  ["Ezekiel", "ezek eze ezk"],
  ["Daniel", "dan da dn"],
  ["Hosea", "hos ho"],
  ["Joel", "jl"],
  ["Amos", "am"],
  ["Obadiah", "obad ob"],
  ["Jonah", "jon jnh"],
  ["Micah", "mic"],
  ["Nahum", "nah na"],
  ["Habakkuk", "hab hb"],
  ["Zephaniah", "zeph zep"],
  ["Haggai", "hag hg"],
  ["Zechariah", "zech zec"],
  ["Malachi", "mal ml"],
  ["Matthew", "matt mat mt"],
  ["Mark", "mrk mar mk mr"],
  ["Luke", "luk lk"],
  ["John", "jn joh jhn"],
  ["Acts", "act ac|acts of the apostles"],
  ["Romans", "rom ro rm"],
  ["1 Corinthians", "1 cor|1 co"],
  ["2 Corinthians", "2 cor|2 co"],
  ["Galatians", "gal ga"],
  ["Ephesians", "eph ephes"],
  ["Philippians", "phil php"],
  ["Colossians", "col"],
  ["1 Thessalonians", "1 thess|1 thes|1 th"],
  ["2 Thessalonians", "2 thess|2 thes|2 th"],
  ["1 Timothy", "1 tim|1 ti"],
  ["2 Timothy", "2 tim|2 ti"],
  ["Titus", "tit"],
  ["Philemon", "philem phlm phm"],
  ["Hebrews", "heb"],
  ["James", "jas jam jm"],
  ["1 Peter", "1 pet|1 pe|1 pt"],
  ["2 Peter", "2 pet|2 pe|2 pt"],
  ["1 John", "1 jn|1 joh|1 jhn"],
  ["2 John", "2 jn|2 joh|2 jhn"],
  ["3 John", "3 jn|3 joh|3 jhn"],
  ["Jude", "jud jde"],
  ["Revelation", "rev re revelations|revelation of john"],
];

export const BIBLE_URL = "/kjv-c607da40c0.json.gz";
export const BIBLE_CACHE = "ccc-bible";

function keyOf(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9]/g, "");
}

function aliases(entry) {
  const [name, list] = entry;
  const parts = list.split("|").flatMap((part) => {
    if (/^(?:[123]\s+)?[a-z]+$/.test(part.trim()) && part.trim().match(/^[123]/)) return [part];
    if (part.includes(" of ")) return [part];
    return part.trim().split(/\s+/);
  });
  return [name, ...parts].map(keyOf).filter(Boolean);
}

const INDEX = BIBLE_BOOKS.map((entry, index) => ({ index, name: entry[0], aliases: aliases(entry) }));

function normalizeQuery(value) {
  let q = String(value || "").trim().toLowerCase();
  q = q.replace(/^(?:iii|third|3rd)\s+/, "3 ").replace(/^(?:ii|second|2nd)\s+/, "2 ").replace(/^(?:i|first|1st)\s+/, "1 ");
  return q.replace(/[–—]/g, "-").replace(/\s+/g, " ");
}

export function bibleQueryReady(query) {
  return (String(query || "").trim().match(/[\p{L}\p{N}]/gu) || []).length >= 3;
}

function findBooks(bookText) {
  const key = keyOf(bookText);
  if (!key) return [];
  const exact = INDEX.filter((book) => book.aliases.includes(key));
  if (exact.length) return exact.map((book) => book.index);
  if (key.replace(/^[123]/, "").length < 2) return [];
  return INDEX.filter((book) => keyOf(book.name).startsWith(key)).map((book) => book.index);
}

export function parseBibleReference(query) {
  if (!bibleQueryReady(query)) return [];
  const q = normalizeQuery(query);
  const match = q.match(/^((?:[123]\s*)?[a-z][a-z.\s]*?)\s*(?:(\d{1,3})\s*(?:(?:[:.]|\s+v(?:erse)?\.?\s*)\s*(\d{1,3})?\s*(?:-\s*(\d{1,3})?)?)?)?$/);
  if (!match) return [];
  const [, bookText, chapterText, verseText, endText] = match;
  const books = findBooks(bookText);
  if (!books.length) return [];
  const chapter = chapterText === undefined ? 1 : Number(chapterText);
  const verse = verseText === undefined ? null : Number(verseText);
  const end = endText === undefined ? verse : Number(endText);
  if (chapter < 1 || (verse !== null && verse < 1) || (end !== null && end < verse)) return [];
  if (endText !== undefined && verse === null) return [];
  return books.slice(0, 4).map((index) => ({
    index,
    book: BIBLE_BOOKS[index][0],
    chapter,
    verse,
    end,
  }));
}

export function referenceLabel({ book, chapter, verse, end }) {
  const name = book === "Psalms" ? "Psalm" : book;
  let label = `${name} ${chapter}`;
  if (verse) {
    label += `:${verse}`;
    if (end && end !== verse) label += `-${end}`;
  }
  return label;
}

export function referenceLink(ref) {
  const params = new URLSearchParams({ book: ref.book, chapter: String(ref.chapter) });
  if (ref.verse) {
    params.set("verse", String(ref.verse));
    if (ref.end && ref.end !== ref.verse) params.set("end", String(ref.end));
  }
  return `/bible?${params.toString()}`;
}

function normalizeText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const normalizedCache = new WeakMap();

function normalizedBible(bible) {
  let cached = normalizedCache.get(bible);
  if (!cached) {
    cached = [];
    bible.forEach(([book, chapters], index) => {
      chapters.forEach((verses, c) => {
        verses.forEach((text, v) => {
          cached.push({ index, book, chapter: c + 1, verse: v + 1, text, normalized: normalizeText(text) });
        });
      });
    });
    normalizedCache.set(bible, cached);
  }
  return cached;
}

function result(ref, text) {
  const title = referenceLabel(ref);
  return { id: `bible-${title}`, title, excerpt: text, link: referenceLink(ref) };
}

export function searchBible(bible, query) {
  if (!bible || !bibleQueryReady(query)) return [];
  const refs = parseBibleReference(query);
  if (refs.length) {
    const results = [];
    for (const ref of refs) {
      const chapter = bible[ref.index]?.[1]?.[ref.chapter - 1];
      if (!chapter) continue;
      if (ref.verse && (!chapter[ref.verse - 1] || (ref.end && !chapter[ref.end - 1]))) continue;
      const start = (ref.verse || 1) - 1;
      const end = ref.verse ? Math.min(ref.end || ref.verse, start + 3) : 1;
      results.push(result(ref, chapter.slice(start, end).join(" ")));
    }
    // A book name on its own can also be a word in a verse, such as "Mark" or "Job".
    if (/\d\s*$/.test(query) || /[a-z]\s*\.?\s*\d/i.test(query)) return results;
    if (results.length) {
      const words = searchWords(bible, query);
      return [...results, ...words].slice(0, 20);
    }
  }
  return searchWords(bible, query);
}

function searchWords(bible, query) {
  const q = normalizeText(query);
  if (!q) return [];
  const entries = normalizedBible(bible);
  const found = [];
  for (const entry of entries) {
    if (entry.normalized.includes(q)) {
      found.push(entry);
      if (found.length === 20) break;
    }
  }
  if (!found.length) {
    const tokens = q.split(" ");
    if (tokens.length > 1) {
      for (const entry of entries) {
        if (tokens.every((token) => entry.normalized.includes(token))) {
          found.push(entry);
          if (found.length === 20) break;
        }
      }
    }
  }
  return found.map((entry) => result({ ...entry, end: entry.verse }, entry.text));
}

let loading = null;

/**
 * Loads the KJV. The installed app keeps a copy for offline use. The file name contains a hash of
 * its text, so the saved copy is always identical to the live one.
 */
export function loadBible() {
  if (!loading) {
    loading = (async () => {
      let cache = null;
      let response = null;
      try {
        if (isInstalled() && typeof caches !== "undefined") {
          cache = await caches.open(BIBLE_CACHE);
          response = await cache.match(BIBLE_URL);
          if (response) {
            cache = null;
          } else {
            // A copy saved by an earlier version of the app.
            response = await caches.match(BIBLE_URL);
          }
        }
      } catch {
        cache = null;
      }
      if (!response) {
        // A lost connection is retried quietly while the page shows that the Bible is loading.
        for (let count = 0; !response; count += 1) {
          response = await fetch(BIBLE_URL).catch(() => null);
          if (!response) await waitToRetry(count);
        }
        if (!response.ok) throw new Error("Could not load the Bible. Try again.");
      }
      if (cache) {
        try {
          await cache.put(BIBLE_URL, response.clone());
        } catch {
          // The Bible still works for this session if browser storage is full.
        }
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      let text;
      if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
        if (typeof DecompressionStream === "undefined") throw new Error("This browser cannot open the Bible text.");
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
        text = await new Response(stream).text();
      } else {
        text = new TextDecoder().decode(bytes);
      }
      return JSON.parse(text);
    })().catch((error) => {
      loading = null;
      throw error;
    });
  }
  return loading;
}
