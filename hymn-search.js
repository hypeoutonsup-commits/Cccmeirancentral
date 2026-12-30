export function foldText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function queryReady(value) {
  return foldText(value).replace(/\s/g, "").length >= 3;
}

function withinOne(left, right) {
  if (left === right) return true;
  if (Math.abs(left.length - right.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < left.length && j < right.length) {
    if (left[i] === right[j]) {
      i += 1;
      j += 1;
      continue;
    }
    edits += 1;
    if (edits > 1) return false;
    if (left.length > right.length) i += 1;
    else if (right.length > left.length) j += 1;
    else {
      i += 1;
      j += 1;
    }
  }
  if (i < left.length || j < right.length) edits += 1;
  return edits <= 1;
}

function fuzzyHit(haystack, needle) {
  if (needle.length < 4) return false;
  if (withinOne(haystack, needle)) return true;
  return haystack.split(" ").some((word) => word && withinOne(word, needle));
}

export function rankHymn(row, rawQuery) {
  const query = foldText(rawQuery);
  const title = foldText(row.title || row.body || "");
  const description = foldText(row.body || "");
  const number = foldText(row.hymn_number || "");
  const titleNumbers = title.match(/\d+/g) || [];
  if (title.startsWith(query)) return 0;
  if (title.includes(query)) return 1;
  if (description.includes(query) || number.includes(query) || titleNumbers.includes(query) || number === query) return 2;
  if (query.replace(/\s/g, "").length >= 4 && (fuzzyHit(title, query) || fuzzyHit(description, query) || fuzzyHit(number, query))) return 3;
  return -1;
}

export function searchHymns(rows, rawQuery) {
  if (!queryReady(rawQuery)) return [];
  return rows
    .map((row) => ({ row, rank: rankHymn(row, rawQuery) }))
    .filter((item) => item.rank >= 0)
    .sort((a, b) => a.rank - b.rank || String(a.row.title || "").localeCompare(String(b.row.title || "")))
    .slice(0, 20)
    .map((item) => item.row);
}

export function highlightParts(text, rawQuery) {
  const source = String(text || "");
  const query = foldText(rawQuery);
  if (!query) return [{ text: source, match: false }];
  const foldChar = (ch) => ch.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();
  let folded = "";
  const map = [];
  for (let i = 0; i < source.length; i += 1) {
    const piece = foldChar(source[i]);
    for (let j = 0; j < piece.length; j += 1) map.push(i);
    folded += piece;
  }
  folded = folded.replace(/\s+/g, " ");
  const index = folded.indexOf(query);
  if (index < 0) return [{ text: source, match: false }];
  const start = map[index] ?? 0;
  const end = (map[index + query.length - 1] ?? start) + 1;
  return [
    { text: source.slice(0, start), match: false },
    { text: source.slice(start, end), match: true },
    { text: source.slice(end), match: false },
  ].filter((part) => part.text);
}
