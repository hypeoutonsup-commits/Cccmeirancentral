import React, { useEffect, useState } from "react";
import { api } from "../apiClient";
import { useAuth } from "../context/AuthContext";
import { contentTypeFor, fileProblem, kindFromFile, loadUploadConfig, uploadFile } from "../media";
import PostCard from "./PostCard";
import MostLoved from "./MostLoved";
import YouTubeLinkForm from "./YouTubeLinkForm";
import { usePlaylist } from "./SharedPlayer";
import { queueItems } from "../../play-queue.js";
import EmptyState from "./EmptyState";
import { Music } from "lucide-react";
import { showAppNotice } from "../appNotice.js";

export default function HymnsPage() {
  const { can } = useAuth();
  const isAdmin = can("hymns");
  const [posts, setPosts] = useState([]);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [hymnNumber, setHymnNumber] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadMessage, setUploadMessage] = useState("");
  const load = () => api("/api/posts?category=hymn&limit=20").then((data) => setPosts(data.posts || [])).catch(() => setPosts([]));

  const playable = queueItems(posts, "hymns");

  usePlaylist("hymns", playable);

  useEffect(() => {
    load();
    loadUploadConfig().then((config) => setUploadMessage(config.uploads_enabled ? "" : config.upload_message)).catch(() => {});
  }, []);

  const uploadHymn = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !isAdmin || uploading) return;
    if (!title.trim()) return showAppNotice("Title is required");
    const kind = kindFromFile(file);
    if (!kind) return showAppNotice("This file type is not allowed for safety.");
    const problem = fileProblem(file, kind);
    if (problem) return showAppNotice(problem);
    setUploading(true);
    try {
      const url = await uploadFile(file, kind);
      await api("/api/hymns", {
        method: "POST",
        body: {
          title: title.trim(),
          body: description.trim(),
          hymn_number: hymnNumber.trim(),
          media_url: url,
          media_type: kind,
          content_type: contentTypeFor(file, kind),
        },
      });
      setTitle("");
      setDescription("");
      setHymnNumber("");
      await load();
    } catch (error) {
      showAppNotice(error.message);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="reading-page space-y-3 px-4 pb-24">
      <h2 className="font-bold text-[var(--blue-700)]">Hymns</h2>
      <MostLoved place="hymns" />
      {isAdmin && (
        <div className="card space-y-2 p-4">
          <label htmlFor="hymn-title" className="block text-sm font-medium">Title</label>
          <input id="hymn-title" value={title} onChange={(event) => setTitle(event.target.value)} className="min-h-11 w-full rounded-xl border px-3 text-sm" />
          <label htmlFor="hymn-number" className="block text-sm font-medium">Hymn number (optional)</label>
          <input id="hymn-number" value={hymnNumber} onChange={(event) => setHymnNumber(event.target.value)} className="min-h-11 w-full rounded-xl border px-3 text-sm" inputMode="numeric" />
          <label htmlFor="hymn-description" className="block text-sm font-medium">Description (optional)</label>
          <textarea id="hymn-description" value={description} onChange={(event) => setDescription(event.target.value)} className="min-h-20 w-full rounded-xl border p-3 text-sm" />
          {uploadMessage ? (
            <p className="text-sm text-[var(--muted)]">{uploadMessage}</p>
          ) : (
            <label className="btn-primary block w-full cursor-pointer text-center">
              {uploading ? "Uploading..." : "Attach file"}
              <input type="file" accept=".jpg,.jpeg,.png,.gif,.webp,.heic,.mp3,.m4a,.aac,.wav,.ogg,.opus,.mp4,.mov,.webm,.3gp,.pdf,.txt,.csv,.docx,.xlsx,.pptx" onChange={uploadHymn} className="hidden" />
            </label>
          )}
          <YouTubeLinkForm
            endpoint="/api/hymns"
            title={title}
            description={description}
            hymnNumber={hymnNumber}
            onPosted={async () => {
              setTitle("");
              setDescription("");
              setHymnNumber("");
              await load();
            }}
          />
        </div>
      )}
      {posts.map((post) => (
        <PostCard key={post.id} post={post} listId="hymns" onChange={() => load()} />
      ))}
      {posts.length === 0 && <EmptyState icon={Music} line="No hymns yet. When a hymn is shared, you can listen here." />}
    </div>
  );
}
