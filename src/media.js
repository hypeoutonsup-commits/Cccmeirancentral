import { api } from "./apiClient";

export async function loadUploadConfig() {
  return api("/api/config");
}

export function readVideoDuration(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "metadata";
    video.onloadedmetadata = () => {
      const duration = video.duration;
      URL.revokeObjectURL(url);
      resolve(duration);
    };
    video.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not read this video"));
    };
    video.src = url;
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

export async function uploadFile(file, kind, onProgress) {
  const config = await loadUploadConfig();
  if (!config.uploads_enabled) {
    const error = new Error(config.upload_message || "Photo and video uploads will be available soon.");
    error.status = 503;
    throw error;
  }
  let duration;
  if (kind === "video") {
    duration = await readVideoDuration(file);
    if (duration > 60) throw new Error("Videos can be at most 60 seconds");
  }
  if (kind === "audio" && file.size > 20 * 1024 * 1024) throw new Error("Hymn audio can be at most 20 MB");
  const contentType = file.type || (kind === "audio" ? "audio/mpeg" : file.type);
  const signed = await api("/api/media/presign", {
    method: "POST",
    body: { kind, content_type: contentType, size: file.size, duration },
  });
  await new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", signed.uploadUrl);
    Object.entries(signed.headers || {}).forEach(([key, value]) => xhr.setRequestHeader(key, value));
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error("Upload failed")));
    xhr.onerror = () => reject(new Error("Upload failed"));
    xhr.send(file);
  });
  await api("/api/media/verify", { method: "POST", body: { url: signed.publicUrl, content_type: contentType } });
  return signed.publicUrl;
}
