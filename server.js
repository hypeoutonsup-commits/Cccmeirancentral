import http from "node:http";
import https from "node:https";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FIREBASE_AUTH_DOMAIN } from "./src/firebase/domain.js";
import { handleApi } from "./api.js";
import { reviewInflatedStreaks } from "./db.js";
import { seedPart2, startBirthdayScheduler } from "./part2.js";
import { seedGame, startContestScheduler } from "./game.js";
import { startJourneyScheduler } from "./journeys.js";
import { seedWorldwide } from "./worldwide.js";
import { startExplanationJobs } from "./explanation-jobs.js";
import { startTeamScheduler } from "./teams.js";
import { logDatabasePath } from "./db.js";
import { startBackupScheduler } from "./backups.js";
import { startDeletedAccountScheduler } from "./account-state.js";

const root = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(root, "dist");
const port = Number(process.env.PORT) || 8080;

const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

function send(res, status, body, type) {
  res.writeHead(status, { "content-type": type });
  res.end(body);
}

function proxyAuth(req, res) {
  const incoming = new URL(req.url, "http://127.0.0.1");
  const target = new URL(
    incoming.pathname + incoming.search,
    `https://${FIREBASE_AUTH_DOMAIN}`
  );
  const headers = { ...req.headers, host: target.host };
  delete headers.connection;
  delete headers["content-length"];

  const upstream = https.request(
    target,
    { method: req.method, headers },
    (up) => {
      res.writeHead(up.statusCode || 502, up.headers);
      up.pipe(res);
    }
  );
  upstream.on("error", () => {
    send(res, 502, "Auth handler unavailable", "text/plain; charset=utf-8");
  });
  req.pipe(upstream);
}

function fileFor(pathname) {
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const relative = path.normalize(decoded).replace(/^[/\\]+/, "");
  const full = path.resolve(dist, relative);
  if (full !== dist && !full.startsWith(dist + path.sep)) return null;
  return full;
}

function serveFile(res, filePath) {
  fs.readFile(filePath, (error, data) => {
    if (error) {
      send(res, 404, "Not found", "text/plain; charset=utf-8");
      return;
    }
    const ext = path.extname(filePath);
    const cache = ext === ".html" || ext === ".webmanifest" || filePath.endsWith(`${path.sep}sw.js`) ? "no-cache" : "public, max-age=31536000, immutable";
    res.writeHead(200, {
      "content-type": types[ext] || "application/octet-stream",
      "cache-control": cache,
    });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  if (!req.url) {
    send(res, 400, "Bad request", "text/plain; charset=utf-8");
    return;
  }

  const pathname = new URL(req.url, "http://127.0.0.1").pathname;
  if (pathname === "/health") {
    send(res, 200, "ok", "text/plain; charset=utf-8");
    return;
  }
  if (pathname.startsWith("/__/auth/") || pathname.startsWith("/__/firebase/")) {
    proxyAuth(req, res);
    return;
  }
  if (
    pathname.startsWith("/api/") ||
    pathname === "/daily-commit" ||
    pathname === "/daily-commit/status" ||
    pathname === "/daily-commit/offline" ||
    pathname === "/daily-commit/sync" ||
    pathname.startsWith("/media/") ||
    pathname === "/.well-known/assetlinks.json"
  ) {
    handleApi(req, res);
    return;
  }

  const full = fileFor(pathname);
  if (!full) {
    send(res, 403, "Forbidden", "text/plain; charset=utf-8");
    return;
  }

  fs.stat(full, (error, stat) => {
    if (!error && stat.isFile()) {
      serveFile(res, full);
      return;
    }
    if (!error && stat.isDirectory()) {
      const index = path.join(full, "index.html");
      if (fs.existsSync(index)) {
        serveFile(res, index);
        return;
      }
    }
    serveFile(res, path.join(dist, "index.html"));
  });
});

server.listen(port, "0.0.0.0", () => {
  console.log(`CCC Meiran Central listening on ${port}`);
  logDatabasePath();
  startBackupScheduler();
  startDeletedAccountScheduler();
  seedPart2();
  seedGame();
  seedWorldwide().catch((error) => console.error("Worldwide seed failed", error.message));
  startBirthdayScheduler();
  startContestScheduler();
  startJourneyScheduler();
  startTeamScheduler();
  startExplanationJobs();
  const flagged = reviewInflatedStreaks();
  if (!flagged.length) {
    console.log("Streak review: no users with streak_current > 1");
  } else {
    for (const row of flagged) {
      console.log(
        `Streak review: ${row.id} ${row.display_name || "Member"} streak_current=${row.streak_current} streak_longest=${row.streak_longest} total_commits=${row.total_commits}`
      );
    }
  }
});
