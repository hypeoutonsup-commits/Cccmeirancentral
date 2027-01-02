import React, { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../apiClient";
import TimeText from "../components/TimeText";
import { LinkedText } from "../components/VerseSheet";
import AuthMedia from "../components/AuthMedia";
import { MediaBlock } from "../components/SharedPlayer";

export default function AnnouncementPage() {
  const { id } = useParams();
  const [item, setItem] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api(`/api/announcements/${id}`)
      .then((data) => setItem(data.announcement))
      .catch((err) => setError(err.message));
  }, [id]);

  if (error) return <p className="p-6 text-center text-sm text-[var(--muted)]">{error}</p>;
  if (!item) return <div className="skeleton mx-4 mt-4 h-40" />;

  return (
    <article className="mx-auto w-full max-w-[720px] space-y-3 px-4 pb-8 pt-3">
      <Link to="/" className="inline-flex min-h-11 items-center text-sm">Back to Home</Link>
      <div className="card p-4">
        <h1 className="text-lg font-semibold text-[var(--blue-700)]">{item.title}</h1>
        <TimeText className="mt-1 text-xs text-[var(--muted)]" value={item.created_at} />
        {item.body && <p className="mt-3 whitespace-pre-wrap text-sm"><LinkedText text={item.body} /></p>}
        {item.media_type === "photo" && item.media_url && <AuthMedia src={item.media_url} alt="" className="mt-3 w-full rounded-xl" />}
        {(item.media_type === "video" || item.media_type === "audio") && item.media_url && (
          <MediaBlock id={item.id} src={item.media_url} type={item.media_type} poster={item.thumb_url} title={item.title} listId="announcement" />
        )}
        {item.media_type === "youtube" && item.youtube_id && (
          <iframe
            title={item.title}
            className="mt-3 aspect-video w-full rounded-xl"
            src={`https://www.youtube.com/embed/${item.youtube_id}`}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
          />
        )}
      </div>
    </article>
  );
}
