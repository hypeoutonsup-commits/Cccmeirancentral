/** Splitting a KJV verse into phrases for Verse Builder. */

// Words that usually open a phrase, and words that should not close one.
const OPENERS = new Set(["and", "but", "or", "nor", "for", "that", "which", "who", "whom", "whose", "when", "wherein", "where", "while", "because", "if", "lest", "until", "till", "then", "therefore", "neither", "yea"]);
const PREPOSITIONS = new Set(["unto", "upon", "with", "from", "into", "through", "before", "after", "against", "among", "in", "to", "by", "as"]);
const CLOSERS_AVOID = new Set(["a", "an", "the", "of", "to", "in", "on", "at", "by", "for", "with", "from", "unto", "upon", "into", "and", "or", "but", "my", "thy", "his", "her", "our", "your", "their", "this", "these", "those", "is", "are", "was", "were", "be", "shall", "will", "not", "no", "i", "thou", "he", "she", "we", "ye", "they", "all", "every", "only", "own", "hath", "had", "have", "do", "did", "shalt", "wilt", "art", "can", "may", "might", "must", "o"]);

export function verseWords(text) {
  const words = [];
  let lead = "";
  for (const token of String(text).split(/\s+/).filter(Boolean)) {
    if (/[\p{L}\p{N}]/u.test(token)) {
      words.push(lead + token);
      lead = "";
    } else if (token.startsWith("(") || !words.length) lead += token;
    else words[words.length - 1] += token;
  }
  return words;
}

export function automaticParts(count) {
  if (count <= 12) return 3;
  if (count <= 20) return 4;
  return count <= 30 ? 5 : 6;
}

const bare = (word) => word.toLowerCase().replace(/[^a-zæ]/g, "");

function breakCost(before, after) {
  if (/[.;:?!][)”’"']*$/.test(before)) return 0;
  if (/[,)—…][”’"']*$/.test(before) || after.startsWith("(")) return 0.03;
  const last = bare(before);
  if (CLOSERS_AVOID.has(last)) return 0.9;
  const next = bare(after);
  return OPENERS.has(next) ? 0.25 : PREPOSITIONS.has(next) ? 0.4 : 0.6;
}

/** Chooses the breaks that keep phrases close to equal length and prefer punctuation. Deterministic. */
export function splitVerse(text, parts) {
  const words = verseWords(text);
  const n = words.length;
  const count = parts || automaticParts(n);
  const ideal = n / count;
  const least = n >= count * 2 ? 2 : 1;
  // best[k][end]: lowest cost of putting the first `end` words into k phrases.
  const best = Array.from({ length: count + 1 }, () => Array(n + 1).fill(Infinity));
  const from = Array.from({ length: count + 1 }, () => Array(n + 1).fill(0));
  best[0][0] = 0;
  for (let k = 1; k <= count; k += 1) {
    for (let end = k * least; end <= n - (count - k) * least; end += 1) {
      if (k === count && end !== n) continue;
      const cut = end < n ? breakCost(words[end - 1], words[end]) : 0;
      for (let start = (k - 1) * least; start <= end - least; start += 1) {
        const spread = (end - start - ideal) / Math.max(ideal, 2.5);
        const cost = best[k - 1][start] + 1.2 * spread * spread + cut;
        if (cost < best[k][end]) {
          best[k][end] = cost;
          from[k][end] = start;
        }
      }
    }
  }
  const phrases = [];
  for (let k = count, end = n; k > 0; end = from[k][end], k -= 1) phrases.unshift(words.slice(from[k][end], end).join(" "));
  return phrases;
}
