import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Repeat, Repeat1 } from "lucide-react";
import { useAuthUrl } from "./AuthMedia";
import { afterEnded, cycleRepeat, repeatLabel } from "../../player-repeat.js";
import { installPlaybackCoordination, pauseYoutubePlayers } from "../playback";

const PlayerContext = createContext(null);
const REPEAT_KEY = "parish-repeat";

function formatTime(value) {
  const total = Math.max(0, Math.floor(Number(value) || 0));
  const minutes = Math.floor(total / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function savedRepeat() {
  try {
    const value = sessionStorage.getItem(REPEAT_KEY);
    return value === "once" || value === "all" ? value : "off";
  } catch {
    return "off";
  }
}

export function PlayerProvider({ children }) {
  const lists = useRef({});
  const [current, setCurrent] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [duration, setDuration] = useState(0);
  const [repeat, setRepeat] = useState(savedRepeat);
  const [repeatedOnce, setRepeatedOnce] = useState(false);
  const mediaRef = useRef(null);
  const repeatRef = useRef(repeat);
  const repeatedOnceRef = useRef(false);
  const currentRef = useRef(null);
  repeatRef.current = repeat;
  currentRef.current = current;

  useEffect(() => {
    installPlaybackCoordination();
    const stop = () => {
      mediaRef.current?.pause();
      setPlaying(false);
    };
    window.addEventListener("parish-youtube-start", stop);
    return () => window.removeEventListener("parish-youtube-start", stop);
  }, []);

  const api = useMemo(() => ({
    current,
    playing,
    elapsed,
    duration,
    repeat,
    mediaRef,
    register(listId, items) {
      lists.current[listId] = items;
    },
    play(item) {
      pauseYoutubePlayers();
      currentRef.current = item;
      setCurrent(item);
      setPlaying(true);
      setElapsed(0);
      setDuration(0);
      repeatedOnceRef.current = false;
      setRepeatedOnce(false);
    },
    cycleRepeat() {
      setRepeat((value) => {
        const next = cycleRepeat(value);
        repeatRef.current = next;
        try { sessionStorage.setItem(REPEAT_KEY, next); } catch { /* session storage may be blocked */ }
        return next;
      });
      repeatedOnceRef.current = false;
      setRepeatedOnce(false);
    },
    toggle() {
      const media = mediaRef.current;
      if (!media) {
        setPlaying((value) => !value);
        return;
      }
      if (media.paused) {
        pauseYoutubePlayers();
        media.play().catch(() => setPlaying(false));
      }
      else media.pause();
    },
    seek(value) {
      const media = mediaRef.current;
      if (!media) return;
      media.currentTime = value;
      setElapsed(value);
    },
    setPlaying,
    setElapsed,
    setDuration,
    ended(media) {
      const activeItem = currentRef.current;
      const registered = lists.current[activeItem?.listId] || [];
      const list = registered.length ? registered : (activeItem ? [activeItem] : []);
      const index = list.findIndex((item) => item.id === activeItem?.id);
      const decision = afterEnded({
        repeat: repeatRef.current,
        repeatedOnce: repeatedOnceRef.current,
        index: Math.max(0, index),
        length: list.length,
      });
      repeatRef.current = decision.repeat;
      repeatedOnceRef.current = decision.repeatedOnce;
      setRepeat(decision.repeat);
      try { sessionStorage.setItem(REPEAT_KEY, decision.repeat); } catch { /* session storage may be blocked */ }
      setRepeatedOnce(decision.repeatedOnce);
      const element = media || mediaRef.current;
      if (decision.action === "replay") {
        setElapsed(0);
        setPlaying(true);
        if (element) {
          element.currentTime = 0;
          element.play().catch(() => setPlaying(false));
        }
        return;
      }
      if (decision.action === "next" && list[decision.index]) {
        const next = list[decision.index];
        setElapsed(0);
        setDuration(0);
        setPlaying(true);
        if (next.id === activeItem?.id && element) {
          element.currentTime = 0;
          element.play().catch(() => setPlaying(false));
          return;
        }
        currentRef.current = next;
        setCurrent(next);
        return;
      }
      setPlaying(false);
    },
  }), [current, playing, elapsed, duration, repeat, repeatedOnce]);

  return <PlayerContext.Provider value={api}>{children}</PlayerContext.Provider>;
}

export function usePlayer() {
  return useContext(PlayerContext);
}

export function usePlaylist(listId, items) {
  const player = usePlayer();
  const signature = items.map((item) => item.id).join(",");
  useEffect(() => {
    player?.register(listId, items);
  }, [player, listId, signature]);
}

export function MediaBlock({ id, src, type, poster, title, listId, className = "" }) {
  const player = usePlayer();
  const active = Boolean(player?.current && player.current.id === id && player.current.listId === listId);
  const mediaSrc = useAuthUrl(active ? src : "");
  const posterSrc = useAuthUrl(poster || "");

  useEffect(() => {
    const media = player?.mediaRef.current;
    if (!active || !media || !mediaSrc) return undefined;
    if (media.getAttribute("src") !== mediaSrc) media.src = mediaSrc;
    media.preload = "auto";
    if (player.playing) media.play().catch(() => player.setPlaying(false));
    return undefined;
  }, [active, mediaSrc, player?.playing, id]);

  if (!src || (type !== "audio" && type !== "video")) return null;

  const start = () => player.play({ id, src, type, title, listId, poster });
  const label = repeatLabel(player.repeat);

  return (
    <div className={`mt-3 space-y-2 ${className}`}>
      {type === "video" && (
        active ? (
          <video
            ref={player.mediaRef}
            className="aspect-video w-full rounded-2xl bg-black"
            playsInline
            preload="auto"
            poster={posterSrc || "/poster-blue.svg"}
            onPlay={() => player.setPlaying(true)}
            onPause={() => player.setPlaying(false)}
            onTimeUpdate={(event) => player.setElapsed(event.currentTarget.currentTime)}
            onDurationChange={(event) => player.setDuration(event.currentTarget.duration || 0)}
            onEnded={(event) => player.ended(event.currentTarget)}
          />
        ) : (
          <button type="button" className="relative block w-full" onClick={start} aria-label={`Play ${title || "video"}`}>
            <img src={posterSrc || "/poster-blue.svg"} alt="" className="aspect-video w-full rounded-2xl object-cover" />
          </button>
        )
      )}
      {type === "audio" && active && (
        <audio
          ref={player.mediaRef}
          preload="auto"
          onPlay={() => player.setPlaying(true)}
          onPause={() => player.setPlaying(false)}
          onTimeUpdate={(event) => player.setElapsed(event.currentTarget.currentTime)}
          onDurationChange={(event) => player.setDuration(event.currentTarget.duration || 0)}
          onEnded={(event) => player.ended(event.currentTarget)}
        />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn-primary"
          onClick={() => {
            if (!active) start();
            else player.toggle();
          }}
        >
          {active && player.playing ? "Pause" : "Play"}
        </button>
        <button
          type="button"
          className="btn-secondary inline-flex min-h-11 items-center gap-2"
          aria-label={label}
          aria-pressed={player.repeat !== "off"}
          onClick={() => player.cycleRepeat()}
        >
          {player.repeat === "once" ? <Repeat1 size={18} /> : <Repeat size={18} />}
          <span>{label}</span>
        </button>
        <label className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-sm">
          <span className="sr-only">Progress</span>
          <input
            type="range"
            min="0"
            max={active ? player.duration || 0 : 0}
            step="0.1"
            value={active ? player.elapsed : 0}
            disabled={!active}
            onChange={(event) => player.seek(Number(event.target.value))}
            className="w-full"
            aria-label="Progress"
          />
        </label>
        <span className="text-xs text-[var(--muted)]" aria-live="polite">
          {formatTime(active ? player.elapsed : 0)} / {formatTime(active ? player.duration : 0)}
        </span>
      </div>
    </div>
  );
}
