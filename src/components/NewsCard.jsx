import React from "react";
import { Link } from "react-router-dom";
import TimeText, { DayText } from "./TimeText";
import { LinkedText } from "./VerseSheet";
import AuthMedia from "./AuthMedia";
import { MediaBlock } from "./SharedPlayer";

function sameLine(title, body) {
  const left = String(title || "").trim();
  const right = String(body || "").trim();
  return Boolean(left) && (left === right || right.startsWith(left));
}

function hrefFor(item) {
  if (item.kind === "event") return `/event/${item.id}`;
  if (item.kind === "post" || item.kind === "message" || item.kind === "hymn" || item.kind === "video") return `/post/${item.id}`;
  return `/announcement/${item.id}`;
}

function kindLabel(kind) {
  if (kind === "event") return "Event";
  if (kind === "message" || kind === "video") return "Message";
  if (kind === "hymn") return "Hymn";
  if (kind === "post") return "Community";
  return "Announcement";
}

export default function NewsCard({ item, listId = "news" }) {
  return (
    <article className="card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-[var(--blue-600)]">{kindLabel(item.kind)}</span>
        {item.pinned && <span className="text-xs font-semibold text-[var(--blue-600)]">Pinned</span>}
      </div>
      <Link to={hrefFor(item)} className="mt-1 block font-medium">{item.title}</Link>
      {item.excerpt && !sameLine(item.title, item.excerpt) && <p className="mt-1 line-clamp-2 text-[var(--muted)]"><LinkedText text={item.excerpt} /></p>}
      {item.media_type === "photo" && item.media_url && (
        <AuthMedia src={item.media_url} alt="" className="mt-3 max-h-40 w-full rounded-xl object-cover" />
      )}
      {(item.media_type === "audio" || item.media_type === "video") && item.media_url && (
        <MediaBlock id={`${item.kind}-${item.id}`} src={item.media_url} type={item.media_type} poster={item.thumb_url} title={item.title} listId={listId} />
      )}
      {item.media_type === "youtube" && item.youtube_id && (
        <img src={`https://i.ytimg.com/vi/${item.youtube_id}/hqdefault.jpg`} alt="" className="mt-3 aspect-video w-full rounded-xl object-cover" />
      )}
      <p className="mt-2 text-xs text-[var(--muted)]">
        {item.kind === "event" && item.event_date ? <DayText value={item.event_date} /> : <TimeText value={item.date || item.created_at} />}
      </p>
    </article>
  );
}
