import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");

function list(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? list(full) : [full];
  });
}

const files = list(dist)
  .map((file) => "/" + path.relative(dist, file).split(path.sep).join("/"))
  .filter((file) => {
    if (file === "/sw.js" || file === "/_redirects" || file === "/404.html") return false;
    if (file === "/index.html") return true;
    return file.startsWith("/assets/") || fs.existsSync(path.join(root, "public", file.slice(1)));
  })
  // The Bible is left out so a browser tab never downloads it for offline use. The installed app saves it itself.
  .filter((file) => /\.(html|js|css|png|jpg|jpeg|svg|webp|ico|woff2?|webmanifest)$/.test(file))
  .sort();

const template = fs.readFileSync(path.join(root, "public", "sw.js"), "utf8");
const hash = crypto.createHash("sha256").update(template);
for (const file of files) {
  hash.update(file);
  hash.update(fs.readFileSync(path.join(dist, file.slice(1))));
}
const version = hash.digest("hex").slice(0, 12);
const output = template
  .replaceAll("__CCC_VERSION__", version)
  .replace("__CCC_PRECACHE__", JSON.stringify(files, null, 2));
fs.writeFileSync(path.join(dist, "sw.js"), output);
fs.copyFileSync(path.join(dist, "index.html"), path.join(dist, "404.html"));
console.log(`Service worker ${version}: ${files.length} static files`);
