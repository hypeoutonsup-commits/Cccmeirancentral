/** Default member-facing names. Admins can edit these in Church information. */
export const DEFAULT_TAGLINE = "The No. 1 social, gamified app by CCC Meiran Central Parish.";
export const DEFAULT_CUP_NAME = "Hallelujah Cup";
export const DEFAULT_TOUR = [
  "Read and listen. Open the Bible, hear it read aloud, and tap Explain on any verse.",
  "Play and win. Practice with Bible games and join the Hallelujah Cup.",
  "Grow together. Join a team, follow a prayer journey, and invite a friend.",
];

export function cleanBrandText(value, fallback, max = 180) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!text) return fallback;
  return text.slice(0, max);
}

export function publicBrand(row = {}) {
  return {
    tagline: cleanBrandText(row.app_tagline, DEFAULT_TAGLINE),
    cup_name: cleanBrandText(row.cup_name, DEFAULT_CUP_NAME, 40),
    tour: [
      cleanBrandText(row.tour_card_1, DEFAULT_TOUR[0], 220),
      cleanBrandText(row.tour_card_2, DEFAULT_TOUR[1], 220),
      cleanBrandText(row.tour_card_3, DEFAULT_TOUR[2], 220),
    ],
  };
}

const SMALL = new Set(["a", "an", "and", "as", "at", "but", "by", "for", "in", "of", "on", "or", "the", "to", "with"]);

/** Title case that keeps short joining words lowercase, except at the start. */
export function titleCase(value) {
  const words = String(value || "").trim().split(/\s+/).filter(Boolean);
  return words.map((word, index) => {
    const bare = word.replace(/[^A-Za-z']/g, "");
    const lower = word.toLowerCase();
    if (index > 0 && SMALL.has(bare.toLowerCase())) return lower;
    if (bare.length > 1 && bare.length <= 4 && bare === bare.toUpperCase() && /[A-Z]/.test(bare)) return word;
    return lower.replace(/^[a-z]/, (letter) => letter.toUpperCase());
  }).join(" ");
}

/** Display polish for long static pages. Doctrine and meaning stay the same. */
export function polishLongText(value) {
  return String(value || "")
    .replace(/Culled from\s+https?:\/\/(?:www\.)?celestialnewsonline\.com\/?/gi, "Courtesy: celestialnewsonline.com")
    .replace(/\bChristen\b/g, "christen")
    .replace(/^Order Of Service For Naming Ceremony In Celestial Church$/m, "Order of Service for Naming Ceremony in Celestial Church");
}

export function courtesyFromCredit(credit, sourceUrl) {
  const raw = String(credit || "");
  const host = (() => {
    try { return new URL(sourceUrl).hostname.replace(/^www\./, ""); } catch { return ""; }
  })();
  if (/celestialnewsonline\.com/i.test(raw) || /celestialnewsonline\.com/i.test(sourceUrl || "")) {
    return { label: "Courtesy: celestialnewsonline.com", href: "https://celestialnewsonline.com" };
  }
  if (host) return { label: `Courtesy: ${host}`, href: sourceUrl };
  return { label: raw.replace(/^Source:\s*/i, "Courtesy: ").replace(/https?:\/\/\S+/g, "").trim() || "Courtesy", href: sourceUrl || "" };
}
