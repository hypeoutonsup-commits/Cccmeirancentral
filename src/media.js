import { api, connectionError, runAction } from "./apiClient";
import { pingServer } from "./offline/state";

const PHOTO_TYPES = new Set(["image/jpeg", "image/jpg", "image/png", "image/gif", "image/webp", "image/heic", "image/heif"]);
const VIDEO_TYPES = new Set(["video/mp4", "video/webm", "video/quicktime", "video/mov", "video/x-quicktime", "video/3gpp", "video/3gp"]);
const AUDIO_TYPES = new Set(["audio/mpeg", "audio/mp4", "audio/aac", "audio/x-m4a", "audio/m4a", "audio/wav", "audio/wave", "audio/x-wav", "audio/ogg", "audio/opus"]);
const DOCUMENT_TYPES = new Set([
  "application/pdf",
  "text/plain",
  "text/csv",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);
const BLOCKED_EXT = new Set(["exe", "msi", "dll", "js", "html", "svg", "zip", "rar", "7z", "doc", "xls", "ppt", "docm", "xlsm", "apk", "bat", "sh"]);

export async function loadUploadConfig() {
  return api("/api/config");
}

function extensionOf(file) {
  const name = String(file?.name || "");
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function contentTypeFor(file, kind) {
  const raw = String(file?.type || "").split(";")[0].trim().toLowerCase();
  if (raw === "image/jpg") return "image/jpeg";
  if (raw === "image/heif") return "image/heic";
  if (raw === "video/mov" || raw === "video/x-quicktime") return "video/quicktime";
  if (raw === "audio/opus") return "audio/ogg";
  if (raw === "audio/wave" || raw === "audio/x-wav") return "audio/wav";
  if (raw) return raw;
  const ext = extensionOf(file);
  if (kind === "photo") {
    if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
    if (ext === "png") return "image/png";
    if (ext === "gif") return "image/gif";
    if (ext === "webp") return "image/webp";
    if (ext === "heic" || ext === "heif") return "image/heic";
  }
  if (kind === "video") {
    if (ext === "mp4" || ext === "m4v") return "video/mp4";
    if (ext === "mov") return "video/quicktime";
    if (ext === "webm") return "video/webm";
    if (ext === "3gp") return "video/3gpp";
  }
  if (kind === "audio") {
    if (ext === "mp3") return "audio/mpeg";
    if (ext === "m4a") return "audio/mp4";
    if (ext === "aac") return "audio/aac";
    if (ext === "wav") return "audio/wav";
    if (ext === "ogg" || ext === "opus") return "audio/ogg";
    return "audio/mpeg";
  }
  if (kind === "document") {
    if (ext === "pdf") return "application/pdf";
    if (ext === "txt") return "text/plain";
    if (ext === "csv") return "text/csv";
    if (ext === "docx") return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    if (ext === "xlsx") return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    if (ext === "pptx") return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  }
  return "";
}

export function kindFromFile(file) {
  const type = String(file?.type || "").toLowerCase();
  const ext = extensionOf(file);
  if (BLOCKED_EXT.has(ext)) return "";
  if (type.startsWith("image/") || ["jpg", "jpeg", "png", "gif", "webp", "heic", "heif"].includes(ext)) return "photo";
  if (type.startsWith("audio/") || ["mp3", "m4a", "aac", "wav", "ogg", "opus"].includes(ext)) return "audio";
  if (type.startsWith("video/") || ["mp4", "mov", "webm", "m4v", "3gp"].includes(ext)) return "video";
  if (["pdf", "txt", "csv", "docx", "xlsx", "pptx"].includes(ext) || DOCUMENT_TYPES.has(type)) return "document";
  return "";
}

export function formatBytes(size) {
  const value = Number(size) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

export function fileProblem(file, kind) {
  if (!file) return "Choose a file first";
  if (kind === "photo" && file.size > 5 * 1024 * 1024) return "Photos can be at most 5 MB";
  if (kind === "video" && file.size > 50 * 1024 * 1024) return "Videos can be at most 50 MB";
  if (kind === "audio" && file.size > 20 * 1024 * 1024) return "Audio can be at most 20 MB";
  if (kind === "document" && file.size > 20 * 1024 * 1024) return "Documents can be at most 20 MB";
  const type = contentTypeFor(file, kind);
  if (kind === "photo" && !PHOTO_TYPES.has(type)) return "This file type is not allowed for safety.";
  if (kind === "video" && !VIDEO_TYPES.has(type)) return "This file type is not allowed for safety.";
  if (kind === "audio" && !AUDIO_TYPES.has(type)) return "This file type is not allowed for safety.";
  if (kind === "document" && !DOCUMENT_TYPES.has(type) && type !== "") return "This file type is not allowed for safety.";
  if (!kind) return "This file type is not allowed for safety.";
  return "";
}

function readDurationOnce(file, attach) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;
    video.setAttribute("playsinline", "");
    if (attach) {
      video.style.position = "fixed";
      video.style.width = "1px";
      video.style.height = "1px";
      video.style.opacity = "0";
      video.style.pointerEvents = "none";
      document.body.appendChild(video);
    }
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(url);
      video.removeAttribute("src");
      video.load();
      video.remove();
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), 4000);
    video.onloadedmetadata = () => {
      clearTimeout(timer);
      const duration = video.duration;
      finish(Number.isFinite(duration) && duration > 0 ? duration : null);
    };
    video.onerror = () => {
      clearTimeout(timer);
      finish(null);
    };
    video.src = url;
  });
}

export async function readVideoDuration(file) {
  const detached = await readDurationOnce(file, false);
  if (detached != null) return detached;
  return readDurationOnce(file, true);
}

export async function readAudioDuration(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = document.createElement("audio");
    audio.preload = "metadata";
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(url);
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), 4000);
    audio.onloadedmetadata = () => {
      clearTimeout(timer);
      finish(Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : null);
    };
    audio.onerror = () => {
      clearTimeout(timer);
      finish(null);
    };
    audio.src = url;
  });
}

export async function capturePoster(file) {
  try {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.muted = true;
    video.src = url;
    await video.play().catch(() => {});
    await new Promise((resolve) => {
      video.onloadeddata = resolve;
      setTimeout(resolve, 800);
    });
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth || 480;
    canvas.height = video.videoHeight || 854;
    canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
    URL.revokeObjectURL(url);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.7));
    return blob;
  } catch {
    return null;
  }
}

function storageErrorMessage(status, body) {
  const text = String(body || "");
  const code = text.match(/<Code>([^<]+)<\/Code>/)?.[1] || "";
  if (code === "SignatureDoesNotMatch") return "Upload signature was rejected. Try again.";
  if (code === "AccessDenied") return "Storage refused this upload (AccessDenied).";
  if (code === "NoSuchBucket") return "Storage bucket was not found (NoSuchBucket).";
  if (code === "EntityTooLarge" || status === 413) return "This file is too big to upload.";
  if (code) return `Upload failed: ${code}`;
  if (status === 403) return "Storage refused this upload.";
  if (status) return `Upload failed with status ${status}.`;
  return "Upload failed because the network or browser blocked the storage request.";
}

function reportUploadFailure(status, detail) {
  api("/api/media/upload-failure", { method: "POST", body: { status, detail }, retry: false }).catch(() => {});
}

function putFile(url, headers, file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.timeout = 5 * 60 * 1000;
    Object.entries(headers || {}).forEach(([key, value]) => {
      if (key.toLowerCase() === "content-type") xhr.setRequestHeader("Content-Type", value);
    });
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
        return;
      }
      const message = xhr.status === 0
        ? "Upload failed because the network or browser blocked the storage request."
        : storageErrorMessage(xhr.status, xhr.responseText);
      reportUploadFailure(xhr.status, message);
      reject(new Error(message));
    };
    xhr.onerror = () => {
      const message = "Upload failed because the network or CORS blocked the storage request.";
      reportUploadFailure(0, message);
      reject(Object.assign(new Error(message), { interrupted: true }));
    };
    xhr.ontimeout = () => {
      const message = "Upload timed out. Please try again.";
      reportUploadFailure(0, message);
      reject(Object.assign(new Error(message), { interrupted: true }));
    };
    xhr.send(file);
  });
}

export async function uploadFile(file, kind, onProgress) {
  const problem = fileProblem(file, kind);
  if (problem) throw new Error(problem);
  const config = await loadUploadConfig();
  if (!config.uploads_enabled) {
    const error = new Error(config.upload_message || "Photo and video uploads will be available soon.");
    error.status = 503;
    throw error;
  }
  let duration;
  if (kind === "video") {
    duration = await readVideoDuration(file);
    if (duration != null && duration > 60) throw new Error("Videos can be at most 60 seconds");
  }
  if (kind === "audio") {
    duration = await readAudioDuration(file);
    if (duration != null && duration > 600) throw new Error("Audio can be at most 10 minutes");
  }
  const contentType = contentTypeFor(file, kind);
  const signed = await api("/api/media/presign", {
    method: "POST",
    body: { kind, content_type: contentType, size: file.size, duration: duration ?? undefined, filename: file.name },
  });
  const headers = { "Content-Type": signed.headers?.["Content-Type"] || contentType };
  await runAction(`upload:${signed.publicUrl}`, async () => {
    try {
      await putFile(signed.uploadUrl, headers, file, onProgress);
    } catch (error) {
      // A blocked or refused upload is a real error. A lost connection is tried again.
      if (error.interrupted && !(await pingServer())) throw connectionError();
      throw error;
    }
  });
  await api("/api/media/verify", { method: "POST", body: { url: signed.publicUrl, content_type: contentType, filename: file.name } });
  return signed.publicUrl;
}
