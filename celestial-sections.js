import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getDb } from "./db.js";
import { CELESTIAL_ABOUT_LINKS } from "./celestial-about.js";

const root = path.dirname(fileURLToPath(import.meta.url));

export function seedCelestialSections() {
  const db = getDb();
  for (const section of CELESTIAL_ABOUT_LINKS) {
    if (!db.prepare("SELECT slug FROM worldwide_about_sections WHERE slug = ?").get(section.slug)) {
      const body = fs.readFileSync(path.join(root, "seed", `celestial-${section.slug}.txt`), "utf8").trim();
      db.prepare("INSERT OR IGNORE INTO worldwide_about_sections (slug, body, source_url, updated_at) VALUES (?, ?, ?, ?)")
        .run(section.slug, body, section.url, new Date().toISOString());
    }
  }
}

export function celestialSections() {
  seedCelestialSections();
  const db = getDb();
  return CELESTIAL_ABOUT_LINKS.map((section) => {
    const row = db.prepare("SELECT body, updated_at FROM worldwide_about_sections WHERE slug = ?").get(section.slug);
    return {
      slug: section.slug,
      title: section.title,
      path: section.path,
      body: row?.body || "",
      source_url: section.url,
      updated_at: row?.updated_at || "",
    };
  });
}
