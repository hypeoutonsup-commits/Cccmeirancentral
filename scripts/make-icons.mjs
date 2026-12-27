import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const logo = path.join(root, "public", "celestial-church-logo.png");

for (const [name, size, inner] of [
  ["icon-192.png", 192, 176],
  ["icon-512.png", 512, 472],
  ["icon-512-maskable.png", 512, 380],
]) {
  execFileSync("ffmpeg", [
    "-y", "-v", "error",
    "-f", "lavfi", "-i", `color=white:s=${size}x${size}`,
    "-i", logo,
    "-filter_complex", `[1:v]scale=${inner}:${inner}:force_original_aspect_ratio=decrease[l];[0:v][l]overlay=(W-w)/2:(H-h)/2`,
    "-frames:v", "1",
    path.join(root, "public", name),
  ]);
}
