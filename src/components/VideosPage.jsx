import React, { useEffect, useState } from "react";
import { api } from "../apiClient";
import { useAuth } from "../context/AuthContext";
import { fileProblem, kindFromFile, loadUploadConfig, uploadFile, capturePoster } from "../media";
import PostCard from "./PostCard";
import MostLoved from "./MostLoved";
import YouTubeLinkForm from "./YouTubeLinkForm";
import { usePlaylist } from "./SharedPlayer";
import { queueItems } from "../../play-queue.js";
import EmptyState from "./EmptyState";
import { MessageCircle } from "lucide-react";
import { showAppNotice } from "../appNotice.js";

export default function MessagePage() {
  const { can } = useAuth();
  const isAdmin = can("videos");
  const [posts, setPosts] = useState([]);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [uploadMessage, setUploadMessage] = useState("");

  const load = () => api("/api/posts?category=video&limit=20").then((data) => setPosts(data.posts || []));

  usePlaylist("message", queueItems(posts, "message"));

  useEffect(() => {
    load().catch(() => setPosts([]));
    loadUploadConfig().then((config) => setUploadMessage(config.uploads_enabled ? "" : config.upload_message)).catch(() => {});
  }, []);

  const addFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || busy) return;
    if (!title.trim()) return showAppNotice("Title is required");
    const kind = kindFromFile(file);
    if (kind !== "audio" && kind !== "video") return showAppNotice("A Message can be audio or video only");
    const problem = fileProblem(file, kind);
    if (problem) return showAppNotice(problem);
    setBusy(true);
    try {
      const mediaUrl = await uploadFile(file, kind);
      let thumbUrl = "";
      if (kind === "video") {
        const poster = await capturePoster(file);
        if (poster) {
          const posterFile = new File([poster], "poster.jpg", { type: "image/jpeg" });
          thumbUrl = await uploadFile(posterFile, "photo");
        }
      }
      await api("/api/videos", {
        method: "POST",
        body: { media_url: mediaUrl, thumb_url: thumbUrl, title: title.trim(), body: description.trim(), media_type: kind },
      });
      setTitle("");
      setDescription("");
      await load();
    } catch (error) {
      showAppNotice(error.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 px-4 pb-8">
      <h2 className="font-bold text-[var(--blue-700)]">Message</h2>
      <MostLoved place="messages" />
      {isAdmin && (
        <div className="card space-y-2 p-4">
          <label htmlFor="message-title" className="block text-sm font-medium">Title</label>
          <input id="message-title" value={title} onChange={(event) => setTitle(event.target.value)} className="min-h-11 w-full rounded-xl border px-3 text-sm" />
          <label htmlFor="message-description" className="block text-sm font-medium">Description (optional)</label>
          <textarea id="message-description" value={description} onChange={(event) => setDescription(event.target.value)} className="min-h-20 w-full rounded-xl border p-3 text-sm" />
          {uploadMessage ? <p className="text-sm text-[var(--muted)]">{uploadMessage}</p> : (
            <label className="btn-secondary block w-full cursor-pointer text-center">
              {busy ? "Uploading..." : "Attach audio or video"}
              <input type="file" accept="audio/mpeg,audio/mp4,audio/aac,audio/wav,audio/ogg,audio/opus,.mp3,.m4a,.aac,.wav,.ogg,.opus,video/mp4,video/webm,video/quicktime,video/3gpp,.mp4,.mov,.webm,.3gp" className="hidden" onChange={addFile} />
            </label>
          )}
          <YouTubeLinkForm
            endpoint="/api/videos"
            title={title}
            description={description}
            onPosted={async () => {
              setTitle("");
              setDescription("");
              await load();
            }}
          />
        </div>
      )}
      {posts.map((post) => (
        <PostCard key={post.id} post={post} listId="message" onChange={() => load()} />
      ))}
      {posts.length === 0 && <EmptyState icon={MessageCircle} line="No messages yet. New messages from the parish will appear here." />}
    </div>
  );
}
