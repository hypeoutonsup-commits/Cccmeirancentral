import React, { useEffect, useState } from "react";
import { api } from "../apiClient";
import NewsCard from "../components/NewsCard";
import { usePlaylist } from "../components/SharedPlayer";

export default function NewsPage() {
  const [items, setItems] = useState([]);

  useEffect(() => {
    api("/api/news?limit=50").then((data) => setItems(data.items)).catch(() => setItems([]));
  }, []);

  usePlaylist(
    "news-all",
    items.filter((item) => item.media_type === "audio" || item.media_type === "video").map((item) => ({
      id: `${item.kind}-${item.id}`,
      src: item.media_url,
      type: item.media_type,
      title: item.title,
      listId: "news-all",
      poster: item.thumb_url,
    }))
  );

  return (
    <div className="mx-auto w-full max-w-[720px] space-y-3 px-4 pb-8 pt-3">
      <h1 className="font-semibold text-[var(--blue-700)]">News feed</h1>
      {items.map((item) => <NewsCard key={`${item.kind}-${item.id}`} item={item} listId="news-all" />)}
      {items.length === 0 && <p className="card p-6 text-center text-sm text-[var(--muted)]">No news yet.</p>}
    </div>
  );
}
