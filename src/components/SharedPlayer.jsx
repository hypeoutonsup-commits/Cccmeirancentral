import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Repeat, Repeat1 } from "lucide-react";
import { useAuthUrl } from "./AuthMedia";
import { useOnline } from "../hooks/useOnline";
import { isOffline } from "../offline/state";
import { cycleRepeat, repeatLabel } from "../../player-repeat.js";
import { nextPlayback, samePlayback } from "../../play-queue.js";
import { findYoutube, installPlaybackCoordination, pauseYoutubePlayers } from "../playback";

const PlayerContext = createContext(null);
const REPEAT_KEY = "parish-repeat";
let playbackSequence = 0;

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

function saveRepeat(value) {
  try { sessionStorage.setItem(REPEAT_KEY, value); } catch { /* session storage may be blocked */ }
}

export function RepeatButton({ player }) {
  const label = repeatLabel(player.repeat);
  return (
    <button
      type="button"
      className="btn-secondary inline-flex min-h-11 items-center gap-2"
      aria-label={`${label}${player.current?.title ? `. Now playing: ${player.current.title}` : ""}`}
      aria-pressed={player.repeat !== "off"}
      onClick={() => player.cycleRepeat()}
    >
      {player.repeat === "once" ? <Repeat1 size={18} aria-hidden="true" /> : <Repeat size={18} aria-hidden="true" />}
      <span>{label}</span>
    </button>
  );
}

export function PlayerProvider({ children }) {
  const lists = useRef({});
  const [current, setCurrent] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [duration, setDuration] = useState(0);
  const [repeat, setRepeat] = useState(savedRepeat);
  const [repeatedOnce, setRepeatedOnce] = useState(false);
  const mediaRef = useRef(null);
  const repeatRef = useRef(repeat);
  const repeatedOnceRef = useRef(false);
  const currentRef = useRef(null);
  const endedToken = useRef(null);
  repeatRef.current = repeat;

  useEffect(() => {
    installPlaybackCoordination();
    const stop = () => {
      mediaRef.current?.pause();
    };
    const connection = () => {
      if (!isOffline()) return;
      mediaRef.current?.pause();
      pauseYoutubePlayers();
      currentRef.current = null;
      setCurrent(null);
      setPlaying(false);
      setBlocked(false);
      setAnnouncement("This needs internet to show correct information");
    };
    window.addEventListener("parish-youtube-start", stop);
    window.addEventListener("offline", connection);
    window.addEventListener("ccc-connectivity", connection);
    return () => {
      window.removeEventListener("parish-youtube-start", stop);
      window.removeEventListener("offline", connection);
      window.removeEventListener("ccc-connectivity", connection);
    };
  }, []);

  const api = useMemo(() => {
    const activate = (item, automatic = false) => {
      const next = { ...item, token: ++playbackSequence, automatic };
      currentRef.current = next;
      endedToken.current = null;
      setCurrent(next);
      setPlaying(true);
      setBlocked(false);
      setElapsed(0);
      setDuration(0);
      setAnnouncement(`Now playing: ${next.title || "Post"}`);
      return next;
    };
    const stopMedia = () => {
      mediaRef.current?.pause();
      pauseYoutubePlayers();
    };
    const reportBlocked = (item) => {
      if (item && !samePlayback(item, currentRef.current)) return;
      setPlaying(false);
      setBlocked(true);
      setAnnouncement(`Tap to play next: ${currentRef.current?.title || "Post"}`);
    };

    return {
      current,
      playing,
      blocked,
      elapsed,
      duration,
      repeat,
      mediaRef,
      register(listId, items) {
        lists.current[listId] = items;
      },
      play(item) {
        if (isOffline()) {
          setAnnouncement("This needs internet to show correct information");
          return;
        }
        stopMedia();
        repeatedOnceRef.current = false;
        setRepeatedOnce(false);
        activate(item, false);
      },
      claimYoutube(item) {
        const active = currentRef.current;
        if (samePlayback(active, item)) {
          if (endedToken.current === active.token) {
            repeatedOnceRef.current = false;
            setRepeatedOnce(false);
            activate(item, false);
          } else {
            setPlaying(true);
            setBlocked(false);
          }
          return currentRef.current;
        }
        mediaRef.current?.pause();
        repeatedOnceRef.current = false;
        setRepeatedOnce(false);
        return activate(item, false);
      },
      cycleRepeat() {
        const next = cycleRepeat(repeatRef.current);
        repeatRef.current = next;
        saveRepeat(next);
        setRepeat(next);
        repeatedOnceRef.current = false;
        setRepeatedOnce(false);
      },
      toggle() {
        const active = currentRef.current;
        if (active?.type === "youtube") {
          const youtube = findYoutube(active);
          if (playing) youtube?.pause();
          else {
            pauseYoutubePlayers(youtube);
            mediaRef.current?.pause();
            youtube?.resume();
          }
          return;
        }
        const media = mediaRef.current;
        if (!media) {
          setPlaying((value) => !value);
          return;
        }
        if (media.paused) {
          pauseYoutubePlayers();
          if (active && endedToken.current === active.token) {
            activate(active, false);
            return;
          }
          setPlaying(true);
          setBlocked(false);
          media.play().catch((error) => {
            if (error?.name !== "AbortError") reportBlocked(active);
          });
        } else media.pause();
      },
      retry() {
        const active = currentRef.current;
        if (!active) return;
        stopMedia();
        activate(active, false);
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
      reportBlocked,
      started(item) {
        if (!samePlayback(item, currentRef.current)) return;
        setPlaying(true);
        setBlocked(false);
      },
      paused(item) {
        if (!samePlayback(item, currentRef.current)) return;
        setPlaying(false);
      },
      ended(source) {
        const activeItem = currentRef.current;
        if (!activeItem) return null;
        const isMedia = typeof HTMLMediaElement !== "undefined" && source instanceof HTMLMediaElement;
        if (source && !isMedia) {
          if (!samePlayback(source, activeItem)) return null;
          if (source.token !== undefined && source.token !== activeItem.token) return null;
        }
        if (isMedia && mediaRef.current && source !== mediaRef.current) return null;
        if (endedToken.current === activeItem.token) return null;
        endedToken.current = activeItem.token;

        const decision = nextPlayback({
          current: activeItem,
          lists: lists.current,
          repeat: repeatRef.current,
          repeatedOnce: repeatedOnceRef.current,
        });
        repeatRef.current = decision.repeat;
        repeatedOnceRef.current = decision.repeatedOnce;
        setRepeat(decision.repeat);
        saveRepeat(decision.repeat);
        setRepeatedOnce(decision.repeatedOnce);

        if ((decision.action === "replay" || decision.action === "next") && decision.item) {
          if (isMedia && decision.item.type === activeItem.type && decision.item.id === activeItem.id && decision.item.listId === activeItem.listId) {
            const next = activate(decision.item, true);
            source.currentTime = 0;
            source.play().catch((error) => {
              if (error?.name !== "AbortError" && currentRef.current?.token === next.token) reportBlocked(next);
            });
            return decision;
          }
          if (isMedia) source.pause();
          activate(decision.item, true);
          return decision;
        }
        setPlaying(false);
        setBlocked(false);
        setAnnouncement(`Finished playing: ${activeItem.title || "Post"}`);
        return decision;
      },
    };
  }, [current, playing, blocked, elapsed, duration, repeat, repeatedOnce]);

  return (
    <PlayerContext.Provider value={api}>
      {children}
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</p>
      {blocked && current && (
        <div className="playback-blocked card" role="region" aria-label="Playback needs your action">
          <p className="text-sm font-medium">Next: {current.title || "Post"}</p>
          <p className="text-sm text-[var(--muted)]">Your browser stopped automatic playback.</p>
          <button type="button" className="btn-primary mt-2 min-h-11 w-full" aria-label={`Tap to play next: ${current.title || "Post"}`} onClick={() => api.retry()}>
            Tap to play next
          </button>
        </div>
      )}
    </PlayerContext.Provider>
  );
}

export function usePlayer() {
  return useContext(PlayerContext);
}

export function usePlaylist(listId, items) {
  const player = usePlayer();
  const signature = JSON.stringify(items);
  useEffect(() => {
    player?.register(listId, items);
  }, [player, listId, signature]);
}

function OnlineMediaBlock({ id, src, type, poster, title, listId, className = "" }) {
  const player = usePlayer();
  const active = Boolean(player?.current && player.current.id === id && player.current.listId === listId);
  const mediaSrc = useAuthUrl(active ? src : "");
  const posterSrc = useAuthUrl(poster || "");
  const container = useRef(null);
  const item = { id, src, type, title, listId, poster };
  const token = active ? player.current.token : null;

  useEffect(() => {
    const media = player?.mediaRef.current;
    if (!active || !media || !mediaSrc) return undefined;
    if (media.getAttribute("src") !== mediaSrc) media.src = mediaSrc;
    media.preload = "auto";
    if (player.playing) {
      const promise = media.play();
      promise?.catch((error) => {
        if (error?.name === "AbortError") return;
        if (samePlayback(player.current, item)) player.reportBlocked(item);
      });
    }
    return undefined;
  }, [active, mediaSrc, player?.playing, id]);

  useEffect(() => {
    if (!active || !player.current.automatic) return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    container.current?.scrollIntoView?.({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
  }, [active, token]);

  if (!src || (type !== "audio" && type !== "video")) return null;

  const start = () => player.play(item);

  return (
    <div ref={container} className={`mt-3 space-y-2 ${className}`}>
      {type === "video" && (
        active ? (
          <video
            ref={player.mediaRef}
            className="aspect-video w-full rounded-2xl bg-black"
            playsInline
            preload="auto"
            poster={posterSrc || "/poster-blue.svg"}
            aria-label={title || "Video"}
            onPlay={() => player.started(item)}
            onPause={(event) => { if (player.mediaRef.current === event.currentTarget) player.paused(item); }}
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
          aria-label={title || "Audio"}
          onPlay={() => player.started(item)}
          onPause={(event) => { if (player.mediaRef.current === event.currentTarget) player.paused(item); }}
          onTimeUpdate={(event) => player.setElapsed(event.currentTarget.currentTime)}
          onDurationChange={(event) => player.setDuration(event.currentTarget.duration || 0)}
          onEnded={(event) => player.ended(event.currentTarget)}
        />
      )}
      {active && <p className="break-words text-sm font-medium">{player.playing ? "Now playing" : "Selected"}: {title || "Post"}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn-primary"
          aria-label={`${active && player.playing ? "Pause" : "Play"} ${title || (type === "audio" ? "audio" : "video")}`}
          onClick={() => {
            if (!active) start();
            else player.toggle();
          }}
        >
          {active && player.playing ? "Pause" : "Play"}
        </button>
        <RepeatButton player={player} />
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
            aria-label={`Progress of ${title || "media"}`}
          />
        </label>
        <span className="text-xs text-[var(--muted)]">
          {formatTime(active ? player.elapsed : 0)} / {formatTime(active ? player.duration : 0)}
        </span>
      </div>
    </div>
  );
}

export function MediaBlock(props) {
  const online = useOnline();
  if (!online) {
    if (!props.src || (props.type !== "audio" && props.type !== "video")) return null;
    return <p className={`mt-3 text-sm text-[var(--muted)] ${props.className || ""}`}>This needs internet to show correct information</p>;
  }
  return <OnlineMediaBlock {...props} />;
}
