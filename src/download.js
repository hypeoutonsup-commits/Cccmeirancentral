import { api } from "./apiClient";

export async function downloadMedia(postId) {
  const data = await api(`/media/${postId}/download`, { action: true });
  const link = document.createElement("a");
  link.href = data.url;
  link.download = data.file_name || "parish-media";
  document.body.appendChild(link);
  link.click();
  link.remove();
}
