import React, { useEffect, useState } from "react";
import { api } from "../apiClient";
import { fileProblem, loadUploadConfig, uploadFile } from "../media";
import { useAuth } from "../context/AuthContext";
import { Link } from "react-router-dom";

export default function Composer({ onPosted, docked = false }) {
  const [body, setBody] = useState("");
  const [file, setFile] = useState(null);
  const [kind, setKind] = useState(null);
  const [preview, setPreview] = useState("");
  const [progress, setProgress] = useState(0);
  const [sending, setSending] = useState(false);
  const [postError, setPostError] = useState("");
  const [uploadMessage, setUploadMessage] = useState("");
  const [expanded, setExpanded] = useState(!docked);
  const { me, refreshMe } = useAuth();
  const [terms, setTerms] = useState(false);

  useEffect(() => {
    loadUploadConfig()
      .then((config) => setUploadMessage(config.uploads_enabled ? "" : config.upload_message))
      .catch(() => setUploadMessage("Photo and video uploads will be available soon."));
  }, []);

  const attach = (nextKind) => (event) => {
    const next = event.target.files?.[0];
    event.target.value = "";
    if (!next) return;
    if (uploadMessage) return;
    const problem = fileProblem(next, nextKind);
    if (problem) return alert(problem);
    setPostError("");
    setFile(next);
    setKind(nextKind);
    setPreview(URL.createObjectURL(next));
    setExpanded(true);
  };

  const clearFile = () => {
    if (preview) URL.revokeObjectURL(preview);
    setFile(null);
    setKind(null);
    setPreview("");
    setProgress(0);
  };

  const submit = async () => {
    if (sending) return;
    if (!body.trim() && !file) return;
    if (body.length > 1000) return alert("Posts can be at most 1000 characters");
    if (!me?.terms_accepted && !terms) return alert("Please accept the Terms of Use before posting");
    setSending(true);
    setPostError("");
    try {
      if (!me?.terms_accepted) {
        await api("/api/terms", { method: "POST", body: {} });
        await refreshMe();
      }
      let mediaUrl = "";
      let thumbUrl = "";
      if (file) {
        mediaUrl = await uploadFile(file, kind, setProgress);
      }
      const created = await api("/api/posts", {
        method: "POST",
        body: {
          body: body.trim(),
          media_type: file ? kind : "none",
          media_url: mediaUrl,
          thumb_url: thumbUrl,
        },
      });
      setBody("");
      clearFile();
      setExpanded(!docked);
      onPosted?.(created.post);
    } catch (error) {
      const message = error.message || "Could not post. Try again.";
      setPostError(message);
      alert(message);
    } finally {
      setSending(false);
    }
  };

  if (docked && !expanded) {
    return (
      <button type="button" className="composer-collapsed" onClick={() => setExpanded(true)}>
        Write a post...
      </button>
    );
  }

  return (
    <div className="card p-3">
      <textarea
        value={body}
        maxLength={1000}
        onChange={(event) => setBody(event.target.value)}
        onFocus={() => setExpanded(true)}
        placeholder="Write a post..."
        className="min-h-20 w-full resize-none rounded-2xl border border-[var(--blue-100)] p-3 text-sm"
        autoFocus={docked}
      />
      <p className="mt-1 text-right text-xs text-[var(--muted)]">{body.length}/1000</p>
      {uploadMessage ? (
        <p className="mt-2 text-sm text-[var(--muted)]">{uploadMessage}</p>
      ) : (
        <div className="mt-2 flex flex-wrap gap-2">
          <label className="inline-flex min-h-11 cursor-pointer items-center rounded-full bg-[var(--blue-50)] px-4 text-sm text-[var(--blue-700)]">
            Attach photo
            <input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif" className="hidden" onChange={attach("photo")} />
          </label>
          <label className="inline-flex min-h-11 cursor-pointer items-center rounded-full bg-[var(--blue-50)] px-4 text-sm text-[var(--blue-700)]">
            Attach video
            <input type="file" accept="video/mp4,video/webm,video/quicktime,.mp4,.mov,.webm" className="hidden" onChange={attach("video")} />
          </label>
        </div>
      )}
      {preview && (
        <div className="mt-3">
          {kind === "photo" ? <img src={preview} alt="" className="max-h-48 rounded-2xl" /> : <video src={preview} className="max-h-48 rounded-2xl" controls />}
          <button type="button" onClick={clearFile} className="mt-2 text-sm text-[var(--danger)]">Remove</button>
          {progress > 0 && <p className="text-xs text-[var(--muted)]">Uploading {progress}%</p>}
        </div>
      )}
      {!me?.terms_accepted && (
        <label className="mt-2 flex items-start gap-2 text-sm">
          <input type="checkbox" checked={terms} onChange={(event) => setTerms(event.target.checked)} />
          I accept the <Link to="/terms">Terms of Use</Link> and <Link to="/guidelines">Community Guidelines</Link>
        </label>
      )}
      {postError && <p className="mt-2 text-sm text-[var(--danger)]">{postError}</p>}
      <div className="mt-3 flex gap-2">
        {docked && (
          <button type="button" className="btn-secondary" onClick={() => setExpanded(false)}>Close</button>
        )}
        <button type="button" disabled={sending} onClick={submit} className="btn-primary flex-1">
          {sending ? "Posting…" : "Post"}
        </button>
      </div>
    </div>
  );
}
