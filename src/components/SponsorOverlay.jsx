import React, { useEffect, useState } from "react";
import { api } from "../apiClient";
import { useOnline } from "../hooks/useOnline";
import { useAuth } from "../context/AuthContext";

export default function SponsorOverlay({ placement }) {
  const { user, me } = useAuth();
  const online = useOnline();
  const blocked = !online || Boolean(user && (!me || me.premium));
  const [sponsor, setSponsor] = useState(null);
  const [count, setCount] = useState(5);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    if (blocked) {
      setSponsor(null);
      return undefined;
    }
    let cancelled = false;
    api("/api/sponsors/placement", { method: "POST", body: { placement } })
      .then((data) => {
        if (!cancelled) setSponsor(data.sponsor);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [placement, blocked]);

  useEffect(() => {
    const onVisibility = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  useEffect(() => {
    if (!sponsor || hidden || count <= 0) return undefined;
    const timer = setTimeout(() => setCount((value) => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [sponsor, hidden, count]);

  if (!sponsor || blocked) return null;

  const learnMore = () => {
    api("/api/sponsors/click", { method: "POST", body: { id: sponsor.id } }).catch(() => {});
    if (sponsor.link_url) window.open(sponsor.link_url, "_blank", "noopener,noreferrer");
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--blue-900)]/80 p-4">
      <div className="card w-full max-w-md overflow-hidden">
        <p className="px-4 pt-4 text-xs font-semibold tracking-wide text-[var(--blue-700)]">Sponsored</p>
        {sponsor.youtube_id ? (
          <iframe title={sponsor.title} className="mt-2 aspect-video w-full" src={`https://www.youtube.com/embed/${sponsor.youtube_id}?mute=1&autoplay=1`} allow="autoplay; encrypted-media" />
        ) : sponsor.media_url ? (
          <video src={sponsor.media_url} className="mt-2 max-h-72 w-full bg-black" muted autoPlay playsInline />
        ) : sponsor.image_url ? (
          <img src={sponsor.image_url} alt="" className="mt-2 max-h-72 w-full object-cover" />
        ) : null}
        <div className="space-y-3 p-4">
          <p className="font-medium">{sponsor.title}</p>
          {count > 0 ? (
            <p className="text-center text-2xl font-semibold text-[var(--blue-700)]" aria-live="polite">{count}</p>
          ) : (
            <button type="button" className="btn-secondary w-full" onClick={() => setSponsor(null)}>Skip</button>
          )}
          {sponsor.link_url && (
            <button type="button" className="btn-primary w-full" onClick={learnMore}>Learn more</button>
          )}
        </div>
      </div>
    </div>
  );
}
