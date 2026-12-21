import React, { useEffect, useState } from "react";
import { api } from "../apiClient";
import NewsCard from "../components/NewsCard";

export default function NewsPage() {
  const [items, setItems] = useState([]);

  useEffect(() => {
    api("/api/news?limit=50").then((data) => setItems(data.items)).catch(() => setItems([]));
  }, []);

  return (
    <div className="mx-auto w-full max-w-[720px] space-y-3 px-4 pb-8 pt-3">
      <h1 className="font-semibold text-[var(--blue-700)]">News feed</h1>
      {items.map((item) => <NewsCard key={`${item.kind}-${item.id}`} item={item} />)}
      {items.length === 0 && <p className="card p-6 text-center text-sm text-[var(--muted)]">No announcements or events yet.</p>}
    </div>
  );
}
