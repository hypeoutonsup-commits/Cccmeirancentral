import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../apiClient";
import AuthMedia from "./AuthMedia";
import { MediaBlock } from "./SharedPlayer";

export default function Featured() {
  const [featured, setFeatured] = useState({ video: null, photo: null });

  useEffect(() => {
    api("/api/featured").then(setFeatured).catch(() => setFeatured({ video: null, photo: null }));
  }, []);

  if (!featured.video && !featured.photo) return null;

  return (
    <div className="space-y-3">
      {featured.video && (
        <div className="card p-4">
          <p className="text-xs font-semibold text-[var(--blue-700)]">Featured Video</p>
          {featured.video.media_url && <MediaBlock id={featured.video.id} src={featured.video.media_url} type="video" poster={featured.video.thumb_url} title={featured.video.author_name} listId="featured" />}
          <Link to={`/post/${featured.video.id}`} className="mt-1 block font-medium">{featured.video.author_name}</Link>
          <p className="text-sm text-[var(--muted)]">{featured.video.loves} Love</p>
        </div>
      )}
      {featured.photo && (
        <Link to={`/post/${featured.photo.id}`} className="card block overflow-hidden">
          {featured.photo.media_url && <AuthMedia src={featured.photo.media_url} alt="" className="max-h-56 w-full object-cover" />}
          <div className="p-4">
            <p className="text-xs font-semibold text-[var(--blue-700)]">Featured Photo</p>
            <p className="mt-1 font-medium">{featured.photo.author_name}</p>
            <p className="text-sm text-[var(--muted)]">{featured.photo.loves} Love</p>
          </div>
        </Link>
      )}
    </div>
  );
}
