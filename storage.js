import crypto from "node:crypto";

import { LIMITS as SAFETY_LIMITS, contentTypeForExtension, inspectName, kindForExtension } from "./file-safety.js";

const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp", "image/heic", "image/heif"]);
const VIDEO_TYPES = new Set(["video/mp4", "video/webm", "video/quicktime", "video/3gpp"]);
const AUDIO_TYPES = new Set(["audio/mpeg", "audio/mp4", "audio/aac", "audio/x-m4a", "audio/m4a", "audio/wav", "audio/wave", "audio/x-wav", "audio/ogg", "audio/opus"]);
const DOCUMENT_TYPES = new Set([
  "application/pdf",
  "text/plain",
  "text/csv",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);
const HEIC_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"]);

export const LIMITS = SAFETY_LIMITS;

export function storageProvider() {
  const value = String(process.env.STORAGE_PROVIDER || "none").trim().toLowerCase();
  if (value === "r2" || value === "cloudinary") return value;
  return "none";
}

export function cleanEnvValue(value) {
  return String(value ?? "")
    .replace(/^\uFEFF/, "")
    .trim()
    .replace(/^['"]+|['"]+$/g, "")
    .trim();
}

export function normalizeContentType(value) {
  const type = String(value || "").split(";")[0].trim().toLowerCase();
  if (type === "image/jpg") return "image/jpeg";
  if (type === "image/heif") return "image/heic";
  if (type === "video/mov" || type === "video/x-quicktime") return "video/quicktime";
  if (type === "audio/wave" || type === "audio/x-wav") return "audio/wav";
  if (type === "audio/opus") return "audio/ogg";
  if (type === "video/3gp") return "video/3gpp";
  return type;
}

export function folderFor(kind) {
  if (kind === "photo") return "photos";
  if (kind === "video") return "videos";
  if (kind === "audio") return "audio";
  if (kind === "document") return "documents";
  return null;
}

export function allowedType(kind, contentType) {
  const type = normalizeContentType(contentType);
  if (kind === "photo") return PHOTO_TYPES.has(type);
  if (kind === "video") return VIDEO_TYPES.has(type);
  if (kind === "audio") return AUDIO_TYPES.has(type);
  if (kind === "document") return DOCUMENT_TYPES.has(type);
  return false;
}

export function kindFromFilename(filename) {
  try {
    return inspectName(filename).kind;
  } catch {
    return "";
  }
}

export function typeFromFilename(filename) {
  try {
    return contentTypeForExtension(inspectName(filename).ext);
  } catch {
    return "";
  }
}

export { kindForExtension };

export function sniffType(buffer) {
  if (!buffer || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return "image/png";
  if (buffer.toString("ascii", 0, 6) === "GIF87a" || buffer.toString("ascii", 0, 6) === "GIF89a") return "image/gif";
  if (buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WAVE") return "audio/wav";
  if (buffer.toString("ascii", 4, 8) === "ftyp") {
    const brand = buffer.toString("ascii", 8, 12);
    if (brand.startsWith("qt")) return "video/quicktime";
    if (HEIC_BRANDS.has(brand) || brand.startsWith("hei")) return "image/heic";
    if (brand.startsWith("M4A") || brand.startsWith("M4B")) return "audio/mp4";
    if (brand.startsWith("3gp") || brand.startsWith("3g2")) return "video/3gpp";
    return "video/mp4";
  }
  if (buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) return "video/webm";
  if (buffer.toString("ascii", 0, 3) === "ID3" || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0)) return "audio/mpeg";
  if (buffer[0] === 0xff && (buffer[1] & 0xf6) === 0xf0) return "audio/aac";
  if (buffer.toString("ascii", 0, 4) === "OggS") return "audio/ogg";
  if (buffer.toString("ascii", 0, 4) === "%PDF") return "application/pdf";
  return null;
}

function hmac(key, data) {
  return crypto.createHmac("sha256", key).update(data, "utf8").digest();
}

function sha256Hex(data) {
  return crypto.createHash("sha256").update(data, "utf8").digest("hex");
}

function awsEncode(value) {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

function cleanAccount(value) {
  let account = cleanEnvValue(value).replace(/^https?:\/\//i, "");
  account = account.replace(/\.r2\.cloudflarestorage\.com.*$/i, "");
  return account.replace(/\/+$/g, "").trim();
}

function cleanBucket(value) {
  return cleanEnvValue(value).replace(/^\/+|\/+$/g, "");
}

function cleanPublicBase(value) {
  return cleanEnvValue(value).replace(/\/+$/g, "");
}

export function r2Config() {
  const account = cleanAccount(process.env.R2_ACCOUNT_ID);
  const accessKey = cleanEnvValue(process.env.R2_ACCESS_KEY_ID);
  const secret = cleanEnvValue(process.env.R2_SECRET_ACCESS_KEY);
  const bucket = cleanBucket(process.env.R2_BUCKET);
  const publicBase = cleanPublicBase(process.env.R2_PUBLIC_BASE_URL);
  if (!account || !accessKey || !secret || !bucket || !publicBase) return null;
  return { account, accessKey, secret, bucket, publicBase };
}

function encodePath(value) {
  return String(value)
    .split("/")
    .map((part) => awsEncode(part))
    .join("/");
}

export function presignR2({ method, key, contentType, expires = 900 }) {
  const config = r2Config();
  if (!config) {
    const error = new Error("Storage is not configured");
    error.status = 503;
    throw error;
  }
  const host = `${config.account}.r2.cloudflarestorage.com`;
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const credential = `${config.accessKey}/${dateStamp}/auto/s3/aws4_request`;
  const canonicalUri = `/${encodePath(config.bucket)}/${encodePath(key)}`;
  const signedHeaders = contentType ? "content-type;host" : "host";
  const query = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Content-Sha256": "UNSIGNED-PAYLOAD",
    "X-Amz-Credential": credential,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(expires),
    "X-Amz-SignedHeaders": signedHeaders,
  };
  const canonicalQuery = Object.keys(query)
    .sort()
    .map((name) => `${awsEncode(name)}=${awsEncode(query[name])}`)
    .join("&");
  const canonicalHeaders = contentType ? `content-type:${contentType}\nhost:${host}\n` : `host:${host}\n`;
  const canonicalRequest = [method, canonicalUri, canonicalQuery, canonicalHeaders, signedHeaders, "UNSIGNED-PAYLOAD"].join("\n");
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, `${dateStamp}/auto/s3/aws4_request`, sha256Hex(canonicalRequest)].join("\n");
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${config.secret}`, dateStamp), "auto"), "s3"), "aws4_request");
  const signature = crypto.createHmac("sha256", signingKey).update(stringToSign, "utf8").digest("hex");
  const uploadUrl = `https://${host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
  return {
    uploadUrl,
    publicUrl: `${config.publicBase}/${key}`,
    key,
    headers: contentType ? { "Content-Type": contentType } : {},
  };
}

function extensionFor(contentType) {
  const type = normalizeContentType(contentType);
  if (type === "image/jpeg") return "jpg";
  if (type === "image/png") return "png";
  if (type === "image/gif") return "gif";
  if (type === "image/webp") return "webp";
  if (type === "image/heic") return "heic";
  if (type === "video/mp4") return "mp4";
  if (type === "video/webm") return "webm";
  if (type === "video/quicktime") return "mov";
  if (type === "video/3gpp") return "3gp";
  if (type === "audio/mpeg") return "mp3";
  if (type === "audio/aac") return "aac";
  if (type === "audio/wav") return "wav";
  if (type === "audio/ogg") return "ogg";
  if (type === "application/pdf") return "pdf";
  if (type === "text/plain") return "txt";
  if (type === "text/csv") return "csv";
  if (type.includes("wordprocessingml")) return "docx";
  if (type.includes("spreadsheetml")) return "xlsx";
  if (type.includes("presentationml")) return "pptx";
  return "m4a";
}

function sizeLimitMessage(kind) {
  if (kind === "photo") return "Photos can be at most 5 MB";
  if (kind === "video") return "Videos can be at most 50 MB";
  if (kind === "audio") return "Audio can be at most 20 MB";
  return "Documents can be at most 20 MB";
}

export async function uploadMedia({ kind, contentType, size }) {
  const provider = storageProvider();
  if (provider === "none") {
    const error = new Error("Photo and video uploads will be available soon.");
    error.status = 503;
    throw error;
  }
  if (provider === "cloudinary") {
    const error = new Error("Cloudinary uploads are not configured.");
    error.status = 501;
    throw error;
  }
  const type = normalizeContentType(contentType);
  const folder = folderFor(kind);
  if (!folder || !allowedType(kind, type)) {
    const error = new Error("This file type is not allowed for safety.");
    error.status = 400;
    error.blocked = true;
    throw error;
  }
  if (!Number.isFinite(size) || size <= 0) {
    const error = new Error("File size is missing");
    error.status = 400;
    throw error;
  }
  if (size > LIMITS[kind]) {
    const error = new Error(sizeLimitMessage(kind));
    error.status = 400;
    throw error;
  }
  const key = `${folder}/${crypto.randomUUID()}.${extensionFor(type)}`;
  return presignR2({ method: "PUT", key, contentType: type });
}

function safeStorageDetail(status, text) {
  const body = String(text || "");
  const code = body.match(/<Code>([^<]{1,80})<\/Code>/)?.[1];
  const message = body.match(/<Message>([^<]{1,180})<\/Message>/)?.[1];
  if (code && message) return `${code}: ${message}`;
  if (code) return code;
  if (status) return `HTTP ${status}`;
  return "Storage request failed";
}

async function readResponseText(response) {
  try {
    return await response.text();
  } catch {
    return "";
  }
}

export async function deleteMedia(url) {
  if (!url || storageProvider() !== "r2") return;
  const config = r2Config();
  if (!config || !String(url).startsWith(`${config.publicBase}/`)) return;
  const key = String(url).slice(config.publicBase.length + 1);
  if (!key || key.includes("..")) return;
  const signed = presignR2({ method: "DELETE", key, expires: 60 });
  await fetch(signed.uploadUrl, { method: "DELETE" });
}

export function getThumbnail(url) {
  return url || "/poster-blue.svg";
}

export function isPublicMediaUrl(url) {
  const config = r2Config();
  if (!config) return false;
  return String(url || "").startsWith(`${config.publicBase}/`);
}

export async function readObjectHead(publicUrl) {
  if (!isPublicMediaUrl(publicUrl)) return null;
  const response = await fetch(publicUrl, {
    headers: { Range: "bytes=0-31" },
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok && response.status !== 206) return null;
  return Buffer.from(await response.arrayBuffer());
}

export async function readObjectBytes(publicUrl, maxBytes = 50 * 1024 * 1024) {
  if (!isPublicMediaUrl(publicUrl)) return null;
  const response = await fetch(publicUrl, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) return null;
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > maxBytes) return null;
  return bytes;
}

function signedR2Url({ method, key = "", query = {}, contentType, expires = 120 }) {
  const config = r2Config();
  if (!config) {
    const error = new Error("Storage is not configured");
    error.status = 503;
    throw error;
  }
  const host = `${config.account}.r2.cloudflarestorage.com`;
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const credential = `${config.accessKey}/${dateStamp}/auto/s3/aws4_request`;
  const canonicalUri = key ? `/${encodePath(config.bucket)}/${encodePath(key)}` : `/${encodePath(config.bucket)}`;
  const signedHeaders = contentType ? "content-type;host" : "host";
  const signedQuery = {
    ...query,
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Content-Sha256": "UNSIGNED-PAYLOAD",
    "X-Amz-Credential": credential,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(expires),
    "X-Amz-SignedHeaders": signedHeaders,
  };
  const canonicalQuery = Object.keys(signedQuery)
    .sort()
    .map((name) => `${awsEncode(name)}=${awsEncode(signedQuery[name])}`)
    .join("&");
  const canonicalHeaders = contentType ? `content-type:${contentType}\nhost:${host}\n` : `host:${host}\n`;
  const canonicalRequest = [method, canonicalUri, canonicalQuery, canonicalHeaders, signedHeaders, "UNSIGNED-PAYLOAD"].join("\n");
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, `${dateStamp}/auto/s3/aws4_request`, sha256Hex(canonicalRequest)].join("\n");
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${config.secret}`, dateStamp), "auto"), "s3"), "aws4_request");
  const signature = crypto.createHmac("sha256", signingKey).update(stringToSign, "utf8").digest("hex");
  return `https://${host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

export async function putBackupObject(key, body) {
  if (!r2Config()) return false;
  const url = signedR2Url({ method: "PUT", key, contentType: "application/vnd.sqlite3", expires: 180 });
  const response = await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/vnd.sqlite3" },
    body,
    signal: AbortSignal.timeout(120000),
  });
  if (!response.ok) throw new Error("Off-site backup upload failed");
  return true;
}

export async function listBackupObjects() {
  if (!r2Config()) return [];
  const url = signedR2Url({ method: "GET", query: { "list-type": "2", prefix: "backups/", "max-keys": "100" } });
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error("Off-site backup list failed");
  const text = await response.text();
  return [...text.matchAll(/<Key>([^<]+)<\/Key>/g)].map((match) => match[1]).filter((key) => key.startsWith("backups/"));
}

export async function deleteBackupObject(key) {
  if (!key.startsWith("backups/") || key.includes("..")) return;
  const url = signedR2Url({ method: "DELETE", key, expires: 60 });
  await fetch(url, { method: "DELETE", signal: AbortSignal.timeout(30000) });
}

export async function putPublicObject(key, body, contentType) {
  if (storageProvider() !== "r2") return null;
  const signed = presignR2({ method: "PUT", key, contentType, expires: 120 });
  const response = await fetch(signed.uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body,
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) {
    const error = new Error("Storage upload failed");
    error.status = 502;
    throw error;
  }
  return signed.publicUrl;
}

export async function runStorageCheck() {
  const steps = [];
  if (storageProvider() !== "r2") {
    return { ok: false, steps: [{ step: "config", ok: false, detail: "Storage provider is not r2" }] };
  }
  const config = r2Config();
  if (!config) {
    return { ok: false, steps: [{ step: "config", ok: false, detail: "One or more R2 settings are missing" }] };
  }

  const key = `storage-check/${crypto.randomUUID()}.txt`;
  const body = "storage-check";
  const publicUrl = `${config.publicBase}/${key}`;
  let uploaded = false;

  try {
    const signed = presignR2({ method: "PUT", key, contentType: "text/plain", expires: 60 });
    const response = await fetch(signed.uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": "text/plain" },
      body,
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) {
      const detail = safeStorageDetail(response.status, await readResponseText(response));
      steps.push({ step: "upload", ok: false, detail });
      console.error("storage check upload failed", detail);
      return { ok: false, steps };
    }
    uploaded = true;
    steps.push({ step: "upload", ok: true, detail: "Uploaded test object" });
  } catch (error) {
    const detail = error?.name === "TimeoutError" ? "Upload timed out" : "Upload could not reach storage";
    steps.push({ step: "upload", ok: false, detail });
    console.error("storage check upload failed", detail);
    return { ok: false, steps };
  }

  try {
    const response = await fetch(publicUrl, { signal: AbortSignal.timeout(10000) });
    const text = await readResponseText(response);
    if (!response.ok) {
      const detail = safeStorageDetail(response.status, text);
      steps.push({ step: "public read", ok: false, detail: detail && detail !== `HTTP ${response.status}` ? `public URL not reachable (${detail})` : "public URL not reachable" });
      console.error("storage check public read failed", response.status);
    } else if (text.trim() !== body) {
      steps.push({ step: "public read", ok: false, detail: "public URL returned unexpected content" });
      console.error("storage check public read mismatch");
    } else {
      steps.push({ step: "public read", ok: true, detail: "Public URL returned the test object" });
    }
  } catch {
    steps.push({ step: "public read", ok: false, detail: "public URL not reachable" });
    console.error("storage check public read failed", "public URL not reachable");
  }

  if (uploaded) {
    try {
      const signed = presignR2({ method: "DELETE", key, expires: 60 });
      const response = await fetch(signed.uploadUrl, { method: "DELETE", signal: AbortSignal.timeout(10000) });
      if (!response.ok && response.status !== 404) {
        const detail = safeStorageDetail(response.status, await readResponseText(response));
        steps.push({ step: "delete", ok: false, detail });
        console.error("storage check delete failed", detail);
      } else {
        steps.push({ step: "delete", ok: true, detail: "Deleted test object" });
      }
    } catch {
      steps.push({ step: "delete", ok: false, detail: "Delete could not reach storage" });
      console.error("storage check delete failed", "Delete could not reach storage");
    }
  }

  return { ok: steps.every((step) => step.ok), steps };
}
