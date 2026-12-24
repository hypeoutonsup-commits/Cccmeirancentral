import React from "react";
import { Link } from "react-router-dom";
import { timeLabel } from "../apiClient";
import AuthMedia from "./AuthMedia";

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

export default function NewsCard({ item }) {
  return (
    <Link to={hrefFor(item)} className="card block p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-[var(--blue-600)]">{kindLabel(item.kind)}</span>
        {item.pinned && <span className="text-xs font-semibold text-[var(--blue-600)]">Pinned</span>}
      </div>
      <p className="mt-1 font-medium">{item.title}</p>
      {item.excerpt && <p className="mt-1 line-clamp-2 text-sm text-[var(--muted)]">{item.excerpt}</p>}
      {item.media_type === "photo" && item.media_url && (
        <AuthMedia src={item.media_url} alt="" className="mt-3 max-h-40 w-full rounded-xl object-cover" />
      )}
      {item.media_type === "audio" && item.media_url && (
        <AuthMedia as="audio" src={item.media_url} controls className="mt-3 w-full" />
      )}
      {item.media_type === "video" && item.media_url && (
        <AuthMedia as="video" src={item.media_url} poster={item.thumb_url || "/poster-blue.svg"} controls className="mt-3 max-h-40 w-full rounded-xl" />
      )}
      {item.media_type === "youtube" && item.youtube_id && (
        <img src={`https://i.ytimg.com/vi/${item.youtube_id}/hqdefault.jpg`} alt="" className="mt-3 aspect-video w-full rounded-xl object-cover" />
      )}
      <p className="mt-2 text-xs text-[var(--muted)]">
        {item.kind === "event" && item.event_date ? item.event_date : timeLabel(item.date || item.created_at)}
      </p>
    </Link>
  );
}
