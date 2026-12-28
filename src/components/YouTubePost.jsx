import React, { useCallback, useEffect, useState } from "react";
import { api } from "../apiClient";
import PostCard from "./PostCard";

export default function YouTubePost({ id, listId = "posts", autoPlay = false }) {
  const [post, setPost] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const data = await api(`/api/posts/${encodeURIComponent(id)}`, { action: true });
      setPost(data.post);
      setError("");
    } catch (err) {
      setError(err.message || "Could not load this post");
    }
  }, [id]);

  useEffect(() => {
    setPost(null);
    load();
  }, [load]);

  if (error) return <p role="alert" className="mt-2 text-sm text-[var(--danger)]">{error}</p>;
  if (!post) return <p className="mt-2 text-sm text-[var(--muted)]">Loading video</p>;
  return <PostCard post={post} listId={listId} onChange={load} autoPlay={autoPlay} />;
}
