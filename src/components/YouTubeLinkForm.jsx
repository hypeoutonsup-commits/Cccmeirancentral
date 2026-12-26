import React, { useId, useState } from "react";
import { api } from "../apiClient";
import { youtubeVideoId } from "../../youtube-links.js";

export default function YouTubeLinkForm({ endpoint, title, description, hymnNumber, onPosted }) {
  const id = useId();
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event) => {
    event.preventDefault();
    if (busy) return;
    setError("");
    if (!title.trim()) return setError("Title is required");
    if (!youtubeVideoId(link)) return setError("Paste a valid YouTube or YouTube Music link");
    setBusy(true);
    try {
      await api(endpoint, {
        method: "POST",
        body: {
          title: title.trim(),
          body: description.trim(),
          youtube_url: link.trim(),
          ...(endpoint === "/api/hymns" ? { hymn_number: hymnNumber || "" } : {}),
        },
      });
      setLink("");
      await onPosted();
    } catch (err) {
      setError(err.message || "Could not post the YouTube link");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="space-y-2 border-t border-[var(--blue-100)] pt-3" onSubmit={submit} noValidate>
      <label htmlFor={id} className="block text-sm font-medium">YouTube or YouTube Music link</label>
      <input
        id={id}
        type="url"
        inputMode="url"
        value={link}
        onChange={(event) => setLink(event.target.value)}
        placeholder="https://www.youtube.com/watch?v=..."
        aria-describedby={`${id}-help`}
        aria-invalid={Boolean(error)}
        className="min-h-11 w-full rounded-xl border px-3 text-sm"
      />
      <p id={`${id}-help`} className="text-xs text-[var(--muted)]">Enter a title above, then paste a link to post a video without uploading a file.</p>
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      <button type="submit" className="btn-primary w-full" disabled={busy || !link.trim()}>
        {busy ? "Posting…" : "Post YouTube link"}
      </button>
    </form>
  );
}
