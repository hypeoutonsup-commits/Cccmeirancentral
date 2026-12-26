import { Readable } from "node:stream";
import { sniffAllowed } from "./file-safety.js";
import { normalizeContentType, sniffType } from "./storage.js";

const MEDIA_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "image/heic",
  "audio/mpeg",
  "audio/mp4",
  "audio/aac",
  "audio/wav",
  "audio/ogg",
  "video/mp4",
  "video/quicktime",
  "video/webm",
  "video/3gpp",
]);

function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

function parseRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(header || "").trim());
  if (!match || !Number.isFinite(size) || size <= 0) return null;
  let start = match[1] === "" ? null : Number(match[1]);
  let end = match[2] === "" ? null : Number(match[2]);
  if (start == null && end == null) return null;
  if (start == null) {
    start = Math.max(0, size - end);
    end = size - 1;
  } else if (end == null || end >= size) {
    end = size - 1;
  }
  if (!Number.isInteger(start) || !Number.isInteger(end) || start > end || start >= size) return { unsatisfiable: true };
  return { start, end };
}

function mediaTypeFrom(bytes, stored) {
  const sniffed = normalizeContentType(sniffAllowed(bytes) || sniffType(bytes) || "");
  if (MEDIA_TYPES.has(sniffed)) return sniffed;
  const saved = normalizeContentType(stored || "");
  if (MEDIA_TYPES.has(saved)) return saved;
  return "";
}

export function isInlineMedia(contentType) {
  return MEDIA_TYPES.has(normalizeContentType(contentType));
}

export async function serveStored(req, res, source, { storedType = "", fileName = "parish-file", forceDownload = false } = {}) {
  if (!source || !/^https?:\/\//i.test(source)) {
    json(res, 404, { error: "File not available" });
    return;
  }
  const rangeHeader = req.headers.range || "";
  let upstream;
  try {
    upstream = await fetch(source, {
      headers: rangeHeader ? { Range: rangeHeader } : {},
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    json(res, 502, { error: "File unavailable" });
    return;
  }
  if (!upstream.ok && upstream.status !== 206) {
    json(res, 502, { error: "File unavailable" });
    return;
  }

  const bytes = Buffer.from(await upstream.arrayBuffer());
  const totalHeader = upstream.headers.get("content-range");
  const totalMatch = totalHeader && /\/(\d+)$/.exec(totalHeader);
  const total = totalMatch ? Number(totalMatch[1]) : upstream.status === 206 ? null : bytes.length;
  const head = bytes.subarray(0, Math.min(bytes.length, 64));
  const mediaType = mediaTypeFrom(head, storedType || upstream.headers.get("content-type"));
  const inline = Boolean(mediaType) && !forceDownload;
  const contentType = inline ? mediaType : "application/octet-stream";

  let status = 200;
  let body = bytes;
  let contentRange = "";
  if (rangeHeader && upstream.status !== 206) {
    const size = bytes.length;
    const range = parseRange(rangeHeader, size);
    if (!range || range.unsatisfiable) {
      res.writeHead(416, {
        "content-range": `bytes */${size}`,
        "accept-ranges": "bytes",
        "cache-control": "private, no-store",
      });
      res.end();
      return;
    }
    status = 206;
    body = bytes.subarray(range.start, range.end + 1);
    contentRange = `bytes ${range.start}-${range.end}/${size}`;
  } else if (upstream.status === 206) {
    status = 206;
    contentRange = totalHeader || "";
  }

  const headers = {
    "content-type": contentType,
    "accept-ranges": "bytes",
    "content-length": String(body.length),
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
  };
  if (contentRange) headers["content-range"] = contentRange;
  if (!inline) {
    const safeName = String(fileName || "parish-file").replace(/[^\w.-]+/g, "-").slice(0, 80) || "parish-file";
    headers["content-disposition"] = `attachment; filename="${safeName}"`;
  }
  if (total && !contentRange && status === 200) headers["content-length"] = String(body.length);
  res.writeHead(status, headers);
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  res.end(body);
}

export async function pipeOrServe(req, res, source, options) {
  return serveStored(req, res, source, options);
}

export { Readable };
