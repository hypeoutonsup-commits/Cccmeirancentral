import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Heart } from "lucide-react";
import { api } from "../apiClient";
import { MediaBlock } from "./SharedPlayer";
import PostCard from "./PostCard";
import useLivePoll from "../hooks/useLivePoll";

export default function MostLoved({ place, className = "" }) {
  const [data, setData] = useState(null);

  useEffect(() => {
    let cancelled = false;
    let sequence = 0;
    let timer;
    const load = async () => {
      const current = ++sequence;
      try {
        const result = await api(`/api/most-loved?place=${encodeURIComponent(place)}`);
        if (cancelled || current !== sequence) return;
        setData(result);
        window.clearTimeout(timer);
        if (result.expires_at) {
          const delay = Math.max(1000, Date.parse(result.expires_at) - Date.now() + 500);
          timer = window.setTimeout(load, Math.min(delay, 2147483647));
        }
      } catch {
        if (!cancelled && current === sequence) setData(null);
      }
    };
    setData(null);
    load();
    window.addEventListener("parish-most-loved", load);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener("parish-most-loved", load);
    };
  }, [place]);

  useLivePoll(() => {
    window.dispatchEvent(new Event("parish-most-loved"));
  }, true);

  const post = data?.post;
  const title = post ? (post.title || post.body || post.author_name || "Post") : "";
  const shortTitle = title.length > 120 ? `${title.slice(0, 117)}...` : title;

  return (
    <div className={post ? className : ""}>
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {post ? `Most loved, ${shortTitle}` : ""}
      </p>
      {post && (
        <section className="card p-4" aria-label={`Most loved, ${shortTitle}`}>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--blue-700)]">
            <Heart size={18} aria-hidden="true" className="fill-current" /> Most loved
          </h2>
          <Link to={`/post/${encodeURIComponent(post.id)}`} className="mt-2 flex min-h-11 items-center break-words font-medium text-[var(--blue-900)]">
            {shortTitle}
          </Link>
          {post.title && post.body && <p className="line-clamp-3 whitespace-pre-wrap break-words text-sm">{post.body}</p>}
          <p className="mt-1 text-sm text-[var(--muted)]">{post.author_name} · {post.loves} Love</p>
          {(post.media_type === "audio" || post.media_type === "video") && post.media_url && (
            <MediaBlock id={post.id} src={post.media_url} type={post.media_type} poster={post.thumb_url} title={shortTitle} listId={`most-loved-${place}`} />
          )}
          {post.media_type === "youtube" && post.youtube_id && <div className="mt-3"><PostCard key={post.id} post={post} listId={`most-loved-${place}`} /></div>}
        </section>
      )}
    </div>
  );
}
