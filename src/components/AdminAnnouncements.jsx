import React, { useEffect, useState } from "react";
import { api } from "../apiClient";
import { fileProblem, loadUploadConfig, readVideoDuration, uploadFile } from "../media";
import { askAppConfirm, showAppNotice } from "../appNotice.js";

const emptyForm = { id: "", title: "", body: "", youtube_url: "", media_type: "none", media_url: "", thumb_url: "", youtube_id: "" };

export default function AdminAnnouncements({ isMaster }) {
  const [items, setItems] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [uploadMessage, setUploadMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const load = () => api("/api/admin/announcements").then((data) => setItems(data.announcements)).catch(() => setItems([]));

  useEffect(() => {
    load();
    loadUploadConfig()
      .then((config) => setUploadMessage(config.uploads_enabled ? "" : config.upload_message))
      .catch(() => setUploadMessage("Photo and video uploads will be available soon."));
  }, []);

  const run = async (fn) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      await load();
    } catch (error) {
      showAppNotice(error.message);
    } finally {
      setBusy(false);
    }
  };

  const attach = (kind) => async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (uploadMessage) return;
    const problem = fileProblem(file, kind);
    if (problem) return showAppNotice(problem);
    try {
      if (kind === "video") {
        const duration = await readVideoDuration(file);
        if (duration != null && duration > 60) return showAppNotice("Videos can be at most 60 seconds");
      }
      const mediaUrl = await uploadFile(file, kind);
      setForm((current) => ({ ...current, media_type: kind, media_url: mediaUrl, youtube_url: "", youtube_id: "" }));
    } catch (error) {
      showAppNotice(error.message);
    }
  };

  const save = () => run(async () => {
    const payload = {
      title: form.title,
      body: form.body,
      media_type: form.youtube_url.trim() ? "youtube" : form.media_type,
      media_url: form.media_url,
      thumb_url: form.thumb_url,
      youtube_url: form.youtube_url.trim(),
    };
    if (form.id) await api(`/api/announcements/${form.id}`, { method: "PATCH", body: payload });
    else await api("/api/announcements", { method: "POST", body: payload });
    setForm(emptyForm);
  });

  return (
    <section className="card space-y-3 p-4">
      <h2 className="font-medium">Announcements</h2>
      <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Title" className="min-h-11 w-full rounded-xl border px-3 text-sm" />
      <textarea value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} placeholder="Message" className="w-full rounded-xl border p-3 text-sm" />
      {uploadMessage ? (
        <p className="text-sm text-[var(--muted)]">{uploadMessage}</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          <label className="inline-flex min-h-11 cursor-pointer items-center rounded-full bg-[var(--blue-50)] px-4 text-sm text-[var(--blue-700)]">
            Photo
            <input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif" className="hidden" onChange={attach("photo")} />
          </label>
          <label className="inline-flex min-h-11 cursor-pointer items-center rounded-full bg-[var(--blue-50)] px-4 text-sm text-[var(--blue-700)]">
            Video
            <input type="file" accept="video/mp4,video/webm,video/quicktime,.mp4,.mov,.webm" className="hidden" onChange={attach("video")} />
          </label>
        </div>
      )}
      <input value={form.youtube_url} onChange={(e) => setForm({ ...form, youtube_url: e.target.value, media_type: e.target.value ? "youtube" : form.media_type })} placeholder="YouTube link" className="min-h-11 w-full rounded-xl border px-3 text-sm" />
      {form.media_url && <p className="text-xs text-[var(--muted)]">File attached</p>}
      <button type="button" disabled={busy} className="btn-primary" onClick={save}>{form.id ? "Save announcement" : "Post announcement"}</button>
      {form.id && <button type="button" className="btn-secondary" onClick={() => setForm(emptyForm)}>Cancel edit</button>}
      {items.map((item) => (
        <article key={item.id} className="border-t border-[var(--blue-100)] pt-3">
          <p className="font-medium">{item.title}</p>
          <p className="text-xs text-[var(--muted)]">{item.status}{item.pinned ? " · pinned" : ""}</p>
          <p className="mt-1 text-sm text-[var(--muted)]">{item.excerpt}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="btn-secondary" onClick={() => setForm({ id: item.id, title: item.title, body: item.body, youtube_url: "", media_type: item.media_type, media_url: item.media_url, thumb_url: item.thumb_url, youtube_id: item.youtube_id })}>Edit</button>
            <button type="button" className="btn-secondary" onClick={() => run(() => api(`/api/announcements/${item.id}`, { method: "PATCH", body: { status: item.status === "hidden" ? "visible" : "hidden" } }))}>
              {item.status === "hidden" ? "Show" : "Hide"}
            </button>
            <button type="button" className="btn-secondary" onClick={() => run(() => api(`/api/announcements/${item.id}`, { method: "PATCH", body: { pinned: !item.pinned } }))}>
              {item.pinned ? "Unpin" : "Pin"}
            </button>
            {isMaster && (
              <button type="button" className="min-h-11 text-sm text-[var(--danger)]" onClick={() => {
                askAppConfirm("Delete this announcement?").then((ok) => { if (ok) run(() => api(`/api/announcements/${item.id}`, { method: "DELETE" })); });
              }}>Delete</button>
            )}
          </div>
        </article>
      ))}
    </section>
  );
}
