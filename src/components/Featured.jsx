import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../apiClient";

export default function Featured() {
  const [featured, setFeatured] = useState({ video: null, photo: null });

  useEffect(() => {
    api("/api/featured").then(setFeatured).catch(() => setFeatured({ video: null, photo: null }));
  }, []);

  if (!featured.video && !featured.photo) return null;

  return (
    <div className="space-y-3">
      {featured.video && (
        <Link to={`/post/${featured.video.id}`} className="card block p-4">
          <p className="text-xs font-semibold text-[var(--blue-700)]">Featured Video</p>
          <p className="mt-1 font-medium">{featured.video.author_name}</p>
          <p className="text-sm text-[var(--muted)]">{featured.video.loves} Love</p>
        </Link>
      )}
      {featured.photo && (
        <Link to={`/post/${featured.photo.id}`} className="card block overflow-hidden">
          {featured.photo.media_url && <img src={featured.photo.media_url} alt="" className="max-h-56 w-full object-cover" />}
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
