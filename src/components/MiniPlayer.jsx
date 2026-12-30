import React, { useEffect, useRef, useState } from "react";
import { useAuthUrl } from "./AuthMedia";

export default function MiniPlayer({ track, onClose }) {
  const audioRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const src = useAuthUrl(track?.media_url || "");

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !track || !src) return undefined;
    audio.src = src;
    audio.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
    if ("mediaSession" in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title || "Hymn",
        artist: "CCC Meiran Central Parish",
      });
      navigator.mediaSession.setActionHandler("play", () => audio.play());
      navigator.mediaSession.setActionHandler("pause", () => audio.pause());
      navigator.mediaSession.setActionHandler("stop", () => {
        audio.pause();
        onClose?.();
      });
    }
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onPause);
    return () => {
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onPause);
    };
  }, [track, src, onClose]);

  if (!track) return null;

  return (
    <div className="mini-player fixed inset-x-0 bottom-20 z-40 mx-auto max-w-[720px] px-4 lg:bottom-4">
      <div className="card flex items-center gap-3 p-3">
        <audio ref={audioRef} preload="auto" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{track.title}</p>
          <p className="text-xs text-[var(--muted)]">Hymn</p>
        </div>
        <button
          type="button"
          className="btn-primary"
          onClick={() => {
            const audio = audioRef.current;
            if (!audio) return;
            if (audio.paused) audio.play();
            else audio.pause();
          }}
        >
          {playing ? "Pause" : "Play"}
        </button>
        <button type="button" className="btn-secondary" onClick={onClose}>Close</button>
      </div>
    </div>
  );
}
