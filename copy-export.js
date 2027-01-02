import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_CUP_NAME, DEFAULT_TAGLINE, DEFAULT_TOUR, polishLongText } from "./brand.js";
import { learnMoreSections } from "./learn-more.js";

const root = path.dirname(fileURLToPath(import.meta.url));

const SCREENS = [
  ["Sign in", ["src/pages/LoginPage.jsx", "src/components/LoginButton.jsx", "src/components/LoginGate.jsx"]],
  ["Welcome", ["src/pages/WelcomePage.jsx"]],
  ["Home", ["src/pages/HomePage.jsx", "src/components/NewsCard.jsx", "src/components/Premium.jsx", "src/components/Featured.jsx"]],
  ["Community", ["src/pages/CommunityPage.jsx", "src/components/PrayerPanel.jsx", "src/components/HymnsPage.jsx", "src/components/VideosPage.jsx", "src/components/PostCard.jsx", "src/components/Composer.jsx"]],
  ["Game", ["src/pages/GameHubPage.jsx", "src/pages/GamePage.jsx", "src/components/BibleGame.jsx", "src/pages/TeamsPage.jsx", "src/pages/HallOfFamePage.jsx"]],
  ["Devotion", ["src/pages/DevotionPage.jsx", "src/pages/BiblePage.jsx", "src/pages/DailyCommitPage.jsx", "src/components/ListenControls.jsx", "src/pages/JourneyPage.jsx", "src/pages/JournalPage.jsx"]],
  ["More and account", ["src/pages/MorePage.jsx", "src/pages/ProfilePage.jsx", "src/pages/InvitePage.jsx", "src/pages/SettingsPage.jsx", "src/pages/PremiumPage.jsx"]],
  ["Celestial and lessons", ["src/pages/WorldwidePage.jsx", "src/pages/ConstitutionPage.jsx", "src/components/CelestialAboutContent.jsx"]],
  ["Donate and sponsors", ["src/pages/DonatePage.jsx", "src/pages/BecomeSponsorPage.jsx", "src/pages/SupportersPage.jsx"]],
  ["Legal and contact", ["src/pages/LegalPages.jsx", "src/pages/ContactPage.jsx"]],
  ["App shell", ["src/App.jsx", "src/components/WelcomeTour.jsx"]],
];

const SKIP = /Admin|secret|token|password|Bearer|SQLITE|process\.env|apiKey|authDomain/i;

function linesFromSource(file) {
  const full = path.join(root, file);
  if (!fs.existsSync(full)) return [];
  const source = fs.readFileSync(full, "utf8").replace(/<[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/[^>]+>/g, "");
  const found = [];
  const patterns = [
    />([^<>{][^<>]{1,180})</g,
    /(?:aria-label|placeholder|title|alt)=["']([^"']{2,180})["']/g,
    /["'`]([A-Z][^"'`]{2,180})["'`]/g,
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      const text = match[1].replace(/\s+/g, " ").trim();
      if (!text || SKIP.test(text) || /^[./]/.test(text) || text.includes("${") || text.includes("className")) continue;
      if (/^[a-z0-9_./:-]+$/.test(text)) continue;
      found.push(text);
    }
  }
  return [...new Set(found)];
}

function seedLines(file, heading) {
  const full = path.join(root, "seed", file);
  if (!fs.existsSync(full)) return [];
  const body = polishLongText(fs.readFileSync(full, "utf8"));
  return body.split(/\n+/).map((line) => line.trim()).filter((line) => line.length > 1 && !SKIP.test(line)).slice(0, 400).map((line) => `${heading}: ${line}`);
}

export function appTextExport(brand = {}) {
  const tagline = brand.tagline || "";
  const cup = brand.cup_name || DEFAULT_CUP_NAME;
  const tour = brand.tour || DEFAULT_TOUR;
  const blocks = [
    "CCC Meiran Central Parish app text",
    "Member-facing lines for proofreading. No secrets and no member data.",
    "",
    "Names",
    `Tagline: ${tagline}`,
    `Game name: ${cup}`,
    ...tour.map((card, index) => `Welcome tour ${index + 1}: ${card}`),
    "",
  ];
  for (const [screen, files] of SCREENS) {
    const lines = files.flatMap(linesFromSource);
    blocks.push(screen);
    blocks.push(...(lines.length ? lines : ["(No lines collected)"]));
    blocks.push("");
  }
  blocks.push("Learn More");
  for (const section of learnMoreSections()) {
    blocks.push(`${section.title}: ${section.body}`);
  }
  blocks.push("");
  blocks.push("Order of Service and Celestial pages");
  blocks.push(...seedLines("naming.txt", "Naming ceremony"));
  blocks.push(...seedLines("tenets.txt", "Tenets"));
  blocks.push(...seedLines("facts.txt", "Facts"));
  blocks.push(...seedLines("celestial-about.txt", "About"));
  return `${blocks.join("\n").trim()}\n`;
}
