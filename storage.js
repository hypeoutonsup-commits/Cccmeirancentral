import crypto from "node:crypto";

const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const VIDEO_TYPES = new Set(["video/mp4", "video/webm", "video/quicktime"]);
const AUDIO_TYPES = new Set(["audio/mpeg", "audio/mp4", "audio/wav", "audio/webm", "audio/ogg"]);

export const LIMITS = {
  photo: 5 * 1024 * 1024,
  video: 50 * 1024 * 1024,
  audio: 50 * 1024 * 1024,
};

export function storageProvider() {
  const value = String(process.env.STORAGE_PROVIDER || "none").trim().toLowerCase();
  if (value === "r2" || value === "cloudinary") return value;
  return "none";
}

export function folderFor(kind) {
  if (kind === "photo") return "photos";
  if (kind === "video") return "videos";
  if (kind === "audio") return "audio";
  return null;
}

export function allowedType(kind, contentType) {
  if (kind === "photo") return PHOTO_TYPES.has(contentType);
  if (kind === "video") return VIDEO_TYPES.has(contentType);
  if (kind === "audio") return AUDIO_TYPES.has(contentType);
  return false;
}

export function sniffType(buffer) {
  if (!buffer || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return "image/png";
  if (buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (buffer.toString("ascii", 4, 8) === "ftyp") {
    const brand = buffer.toString("ascii", 8, 12);
    if (brand.startsWith("qt")) return "video/quicktime";
    return "video/mp4";
  }
  if (buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) return "video/webm";
  if (buffer.toString("ascii", 0, 3) === "ID3" || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0)) return "audio/mpeg";
  if (buffer.toString("ascii", 0, 4) === "OggS") return "audio/ogg";
  if (buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WAVE") return "audio/wav";
  return null;
}

function hmac(key, data) {
  return crypto.createHmac("sha256", key).update(data, "utf8").digest();
}

function sha256Hex(data) {
  return crypto.createHash("sha256").update(data, "utf8").digest("hex");
}

function r2Config() {
  const account = process.env.R2_ACCOUNT_ID;
  const accessKey = process.env.R2_ACCESS_KEY_ID;
  const secret = process.env.R2_SECRET_ACCESS_KEY;
  const bucket = process.env.R2_BUCKET;
  const publicBase = process.env.R2_PUBLIC_BASE_URL;
  if (!account || !accessKey || !secret || !bucket || !publicBase) return null;
  return { account, accessKey, secret, bucket, publicBase: publicBase.replace(/\/$/, "") };
}

function presignR2({ method, key, contentType, expires = 120 }) {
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
  const canonicalUri = `/${config.bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;
  const signedHeaders = contentType ? "content-type;host" : "host";
  const params = new URLSearchParams({
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": credential,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(expires),
    "X-Amz-SignedHeaders": signedHeaders,
  });
  const canonicalQuery = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");
  const canonicalHeaders = contentType
    ? `content-type:${contentType}\nhost:${host}\n`
    : `host:${host}\n`;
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
  const folder = folderFor(kind);
  if (!folder || !allowedType(kind, contentType) || !Number.isFinite(size) || size <= 0 || size > LIMITS[kind]) {
    const error = new Error("File type or size is not allowed");
    error.status = 400;
    throw error;
  }
  const ext = contentType.split("/")[1].replace("quicktime", "mov").replace("jpeg", "jpg");
  const key = `${folder}/${crypto.randomUUID()}.${ext}`;
  return presignR2({ method: "PUT", key, contentType });
}

export async function deleteMedia(url) {
  if (!url || storageProvider() !== "r2") return;
  const config = r2Config();
  if (!config || !url.startsWith(`${config.publicBase}/`)) return;
  const key = url.slice(config.publicBase.length + 1);
  const signed = presignR2({ method: "DELETE", key, expires: 60 });
  await fetch(signed.uploadUrl, { method: "DELETE" });
}

export function getThumbnail(url) {
  return url || "/poster-blue.svg";
}

export async function readObjectHead(publicUrl) {
  const response = await fetch(publicUrl, { headers: { Range: "bytes=0-31" } });
  if (!response.ok && response.status !== 206) return null;
  return Buffer.from(await response.arrayBuffer());
}
