import { BIBLE_BOOKS } from "./bible.js";

const EXTRA = [
  ["Genesis", "genèse|genese"],
  ["Exodus", "exode"],
  ["Leviticus", "lévitique|levitique"],
  ["Numbers", "nombres"],
  ["Deuteronomy", "deutéronome|deuteronome"],
  ["Joshua", "josué|josue"],
  ["Judges", "juges"],
  ["1 Kings", "1 rois|1 roi"],
  ["2 Kings", "2 rois|2 roi"],
  ["Ezra", "esdras"],
  ["Nehemiah", "néh|néhemie|nehemie"],
  ["Psalms", "psaume|psaumes"],
  ["Isaiah", "esaïe|esaie|ésaïe|es"],
  ["Jeremiah", "jér|jérémie|jeremie"],
  ["Ezekiel", "ez|ézéchiel|ezechiel"],
  ["Hosea", "osée|osee"],
  ["Jonah", "jonas"],
  ["Micah", "mich|michée|michee"],
  ["Zechariah", "zac|zacharie"],
  ["Matthew", "math|matthieu"],
  ["Mark", "marc|mc"],
  ["Luke", "luc"],
  ["John", "jean"],
  ["Acts", "actes"],
  ["Romans", "romains"],
  ["Ephesians", "éph|ephésiens|ephesiens"],
  ["1 Thessalonians", "1 thss"],
  ["2 Thessalonians", "2 thss"],
  ["Titus", "tite"],
  ["Hebrews", "hébr|hébreux|hebreux"],
  ["James", "jacq|jacques"],
  ["1 Peter", "1 pi|1 pierre"],
  ["2 Peter", "2 pi|2 pierre"],
  ["1 John", "1 jean"],
  ["2 John", "2 jean"],
  ["3 John", "3 jean"],
  ["Revelation", "apoc|apocalypse"],
];

function fold(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
}

function aliasesFor(name, extra) {
  const book = BIBLE_BOOKS.find((entry) => entry[0] === name);
  const parts = [];
  if (book) {
    parts.push(book[0]);
    for (const piece of book[1].split("|")) {
      const trimmed = piece.trim();
      if (/^[123]\s/.test(trimmed) || trimmed.includes(" of ")) parts.push(trimmed);
      else parts.push(...trimmed.split(/\s+/));
    }
  }
  if (extra) {
    for (const piece of extra.split("|")) {
      const trimmed = piece.trim();
      if (!trimmed) continue;
      if (/^[123]\s/.test(trimmed) || trimmed.includes(" ")) parts.push(trimmed);
      else parts.push(trimmed);
    }
  }
  return parts;
}

const ALIASES = [];
for (const [name] of BIBLE_BOOKS) {
  const extra = EXTRA.find((entry) => entry[0] === name)?.[1] || "";
  for (const alias of aliasesFor(name, extra)) {
    const key = fold(alias).replace(/\s+/g, " ").trim();
    if (name === "Esther" && key === "es") continue;
    if (key) ALIASES.push({ key, name });
  }
}
ALIASES.sort((a, b) => b.key.length - a.key.length || a.key.localeCompare(b.key));

function bookLabel(name) {
  return name === "Psalms" ? "Psalm" : name;
}

function isWordChar(char) {
  return Boolean(char && /[\p{L}\p{N}]/u.test(char));
}

function readNumber(text, index) {
  const match = text.slice(index).match(/^\d{1,3}/);
  if (!match) return null;
  return { value: Number(match[0]), end: index + match[0].length };
}

function skipSpace(text, index) {
  let cursor = index;
  while (cursor < text.length && /\s/.test(text[cursor])) cursor += 1;
  return cursor;
}

function matchAlias(folded, index) {
  for (const alias of ALIASES) {
    if (!folded.startsWith(alias.key, index)) continue;
    const after = index + alias.key.length;
    if (isWordChar(folded[after])) continue;
    return { name: alias.name, end: after };
  }
  return null;
}

function labelFor(ref) {
  const book = bookLabel(ref.book);
  if (!ref.verse) return `${book} ${ref.chapter}`;
  if (ref.verses?.length > 1 && ref.list) return `${book} ${ref.chapter}:${ref.verses.join(", ")}`;
  if (ref.end && ref.end !== ref.verse) return `${book} ${ref.chapter}:${ref.verse}-${ref.end}`;
  return `${book} ${ref.chapter}:${ref.verse}`;
}

/** Find Bible references in text. Never throws. Unrecognised text is left alone. */
export function findBibleRefs(text) {
  try {
    const source = String(text ?? "");
    const folded = fold(source);
    const found = [];
    let index = 0;
    while (index < source.length) {
      if (index > 0 && isWordChar(source[index - 1])) {
        index += 1;
        continue;
      }
      const alias = matchAlias(folded, index);
      if (!alias) {
        index += 1;
        continue;
      }
      let cursor = alias.end;
      if (source[cursor] === ".") cursor += 1;
      cursor = skipSpace(source, cursor);
      const chapter = readNumber(source, cursor);
      if (!chapter || chapter.value < 1) {
        index += 1;
        continue;
      }
      cursor = chapter.end;
      let verse = null;
      let endVerse = null;
      let verses = null;
      let list = false;
      const afterChapter = skipSpace(source, cursor);
      if (source[afterChapter] === ":" || source[afterChapter] === ".") {
        const verseStart = skipSpace(source, afterChapter + 1);
        const first = readNumber(source, verseStart);
        if (!first || first.value < 1) {
          index += 1;
          continue;
        }
        verse = first.value;
        endVerse = first.value;
        cursor = first.end;
        const collected = [first.value];
        let look = cursor;
        while (true) {
          const comma = skipSpace(source, look);
          if (source[comma] !== ",") break;
          const next = readNumber(source, skipSpace(source, comma + 1));
          if (!next || next.value < 1) break;
          collected.push(next.value);
          look = next.end;
        }
        if (collected.length > 1) {
          list = true;
          verses = collected;
          endVerse = collected[collected.length - 1];
          cursor = look;
        } else {
          const dashAt = skipSpace(source, cursor);
          if (source[dashAt] === "-" || source[dashAt] === "–" || source[dashAt] === "—") {
            const last = readNumber(source, skipSpace(source, dashAt + 1));
            if (last && last.value >= verse) {
              endVerse = last.value;
              cursor = last.end;
            }
          }
        }
      }
      const tail = source.slice(cursor, cursor + 4);
      if (/^\s*[ap]\.?m\.?\b/i.test(tail)) {
        index += 1;
        continue;
      }
      if (isWordChar(source[cursor])) {
        index += 1;
        continue;
      }
      const ref = {
        start: index,
        stop: cursor,
        book: alias.name,
        chapter: chapter.value,
        verse,
        end: endVerse,
        verses: list ? verses : verse ? range(verse, endVerse) : null,
        list,
        raw: source.slice(index, cursor),
      };
      ref.label = labelFor(ref);
      found.push(ref);
      index = cursor;
    }
    return found;
  } catch {
    return [];
  }
}

function range(start, end) {
  const verses = [];
  for (let verse = start; verse <= end; verse += 1) verses.push(verse);
  return verses;
}

export function splitBibleText(text) {
  const source = String(text ?? "");
  const refs = findBibleRefs(source);
  if (!refs.length) return [{ text: source }];
  const parts = [];
  let cursor = 0;
  for (const ref of refs) {
    if (ref.start > cursor) parts.push({ text: source.slice(cursor, ref.start) });
    parts.push({ text: source.slice(ref.start, ref.stop), ref });
    cursor = ref.stop;
  }
  if (cursor < source.length) parts.push({ text: source.slice(cursor) });
  return parts;
}

export function referenceQuery(ref) {
  const params = new URLSearchParams({ book: ref.book, chapter: String(ref.chapter) });
  if (ref.verse) params.set("verse", String(ref.verse));
  if (ref.end && ref.end !== ref.verse) params.set("end", String(ref.end));
  if (ref.list && ref.verses) params.set("verses", ref.verses.join(","));
  return params.toString();
}
