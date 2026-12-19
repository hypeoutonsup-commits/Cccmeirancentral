import React, { useEffect, useState } from "react";
import { api } from "../apiClient";
import { useAuth } from "../context/AuthContext";
import { loadUploadConfig, uploadFile } from "../media";

export default function HymnsPage() {
  const { isAdmin } = useAuth();
  const [hymns, setHymns] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [uploadMessage, setUploadMessage] = useState("");

  const load = () => api("/api/hymns").then((data) => setHymns(data.hymns)).catch(() => setHymns([]));

  useEffect(() => {
    load();
    loadUploadConfig().then((config) => setUploadMessage(config.uploads_enabled ? "" : config.upload_message)).catch(() => {});
  }, []);

  const uploadHymn = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !isAdmin || uploading) return;
    if (file.size > 50 * 1024 * 1024) return alert("Max 50MB");
    setUploading(true);
    try {
      const url = await uploadFile(file, "audio");
      await api("/api/hymns", { method: "POST", body: { title: file.name.replace(/\.[^/.]+$/, ""), media_url: url } });
      await load();
    } catch (error) {
      alert(error.message);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-3 px-4 pb-8">
      <h2 className="font-bold text-[var(--blue-700)]">Hymns</h2>
      {isAdmin && (
        uploadMessage ? (
          <p className="text-sm text-[var(--muted)]">{uploadMessage}</p>
        ) : (
          <label className="btn-primary block w-full cursor-pointer text-center">
            {uploading ? "Uploading..." : "Upload Hymn"}
            <input type="file" accept="audio/*" onChange={uploadHymn} className="hidden" />
          </label>
        )
      )}
      {hymns.map((hymn) => (
        <div key={hymn.id} className="card flex items-center justify-between gap-3 p-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">{hymn.title}</p>
            {hymn.media_url && <audio controls src={hymn.media_url} className="mt-1 w-full" />}
          </div>
          {hymn.media_url && <a href={hymn.media_url} download className="text-sm text-[var(--blue-700)]">Download</a>}
        </div>
      ))}
      {hymns.length === 0 && <p className="card p-6 text-center text-sm text-[var(--muted)]">No hymns yet.</p>}
    </div>
  );
}
