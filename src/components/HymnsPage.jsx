import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Download } from "lucide-react";
import { api } from "../apiClient";
import { useAuth } from "../context/AuthContext";
import { loadUploadConfig, uploadFile } from "../media";
import { downloadMedia } from "../download";
import MiniPlayer from "./MiniPlayer";
import AuthMedia from "./AuthMedia";

export default function HymnsPage() {
  const { can, user } = useAuth();
  const isAdmin = can("hymns");
  const [hymns, setHymns] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [uploadMessage, setUploadMessage] = useState("");
  const [track, setTrack] = useState(null);

  const load = () => api("/api/hymns").then((data) => setHymns(data.hymns)).catch(() => setHymns([]));

  useEffect(() => {
    load();
    loadUploadConfig().then((config) => setUploadMessage(config.uploads_enabled ? "" : config.upload_message)).catch(() => {});
  }, []);

  const uploadHymn = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !isAdmin || uploading) return;
    const audio = file.type.startsWith("audio/");
    if (audio && file.size > 20 * 1024 * 1024) return alert("Hymn audio can be at most 20 MB");
    if (!audio && file.size > 50 * 1024 * 1024) return alert("Videos can be at most 50 MB");
    setUploading(true);
    try {
      const url = await uploadFile(file, audio ? "audio" : "video");
      await api("/api/hymns", { method: "POST", body: { title: file.name.replace(/\.[^/.]+$/, ""), media_url: url, media_type: audio ? "audio" : "video" } });
      await load();
    } catch (error) {
      alert(error.message);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-3 px-4 pb-24">
      <h2 className="font-bold text-[var(--blue-700)]">Hymns</h2>
      {isAdmin && (
        uploadMessage ? (
          <p className="text-sm text-[var(--muted)]">{uploadMessage}</p>
        ) : (
          <label className="btn-primary block w-full cursor-pointer text-center">
            {uploading ? "Uploading..." : "Upload Hymn"}
            <input type="file" accept="audio/mpeg,audio/mp4,audio/aac,audio/x-m4a,.mp3,.m4a,.aac,video/mp4,video/webm,video/quicktime" onChange={uploadHymn} className="hidden" />
          </label>
        )
      )}
      {hymns.map((hymn) => (
        <div key={hymn.id} className="card flex items-center justify-between gap-3 p-3">
          <div className="min-w-0 flex-1">
            <Link to={hymn.shared_post ? `/post/${hymn.id}` : "/community"} className="text-sm font-medium">{hymn.title}</Link>
            {hymn.media_type === "video" && hymn.media_url && <AuthMedia as="video" controls src={hymn.media_url} className="mt-2 w-full rounded-xl" />}
          </div>
          {hymn.media_url && hymn.media_type !== "video" && (
            <button type="button" className="btn-secondary" onClick={() => setTrack(hymn)}>Play</button>
          )}
          {user && hymn.can_download && hymn.shared_post && (
            <button type="button" aria-label={`Download ${hymn.title}`} className="inline-flex min-h-11 min-w-11 items-center justify-center text-[var(--blue-700)]" onClick={() => downloadMedia(hymn.id).catch((error) => alert(error.message))}>
              <Download size={18} />
            </button>
          )}
        </div>
      ))}
      {hymns.length === 0 && <p className="card p-6 text-center text-sm text-[var(--muted)]">No hymns yet.</p>}
      <MiniPlayer track={track} onClose={() => setTrack(null)} />
    </div>
  );
}
