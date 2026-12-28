import { useOnline as useConnection } from "../hooks/useOnline";
import React, { useEffect, useRef, useState } from "react";
import { api } from "../apiClient";
import { isVideoId, watchUrl } from "../../youtube-links.js";
import { samePlayback, YOUTUBE_ORIGIN, youtubePlayerVars } from "../../play-queue.js";
import { loadYoutubeApi, registerYoutube, startYoutube } from "../playback";
import { RepeatButton, usePlayer } from "./SharedPlayer";

function OnlineYouTubePlayer({ post, autoPlay = false, listId = "posts" }) {
  const id = post.youtube_id;
  const shared = usePlayer();
  const sharedRef = useRef(shared);
  sharedRef.current = shared;
  const container = useRef(null);
  const control = useRef(null);
  const [details, setDetails] = useState(null);
  const [failed, setFailed] = useState(false);
  const [ended, setEnded] = useState(false);
  const [generation, setGeneration] = useState(0);
  const autoplayRef = useRef(Boolean(autoPlay));
  const handledToken = useRef(null);
  const title = post.title || post.body || "YouTube video";
  const item = { id: post.id, type: "youtube", youtube_id: id, src: "", title, listId, poster: post.thumb_url };
  const itemRef = useRef(item);
  itemRef.current = item;
  const active = samePlayback(shared?.current, item);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      api(`/api/youtube/${encodeURIComponent(post.id)}`)
        .then((data) => {
          if (!cancelled) setDetails(data);
        })
        .catch(() => {
          if (!cancelled) setDetails((current) => current ? { ...current, subscribe_url: "" } : null);
        });
    };
    setDetails(null);
    setFailed(false);
    load();
    window.addEventListener("parish-church-information", load);
    return () => {
      cancelled = true;
      window.removeEventListener("parish-church-information", load);
    };
  }, [post.id, id]);

  const unavailable = failed || details?.embeddable === false;

  useEffect(() => {
    if (!isVideoId(id) || unavailable || ended || !container.current) return undefined;
    const host = container.current;
    let cancelled = false;
    let finished = false;
    let yt = null;
    let ready = false;
    let playing = false;
    let wantPlay = autoplayRef.current;
    let automatic = Boolean(autoplayRef.current && sharedRef.current?.current?.automatic);
    let timer = null;
    autoplayRef.current = false;

    const clearTimer = () => {
      window.clearTimeout(timer);
      timer = null;
    };
    const blocked = () => {
      clearTimer();
      const queue = sharedRef.current;
      if (queue && samePlayback(queue.current, itemRef.current)) queue.reportBlocked(itemRef.current);
    };
    const requestPlay = (isAutomatic = false) => {
      wantPlay = true;
      automatic = isAutomatic;
      if (!ready || !yt || finished) return;
      try {
        yt.playVideo();
      } catch {
        blocked();
        return;
      }
      clearTimer();
      if (automatic) timer = window.setTimeout(blocked, 8000);
    };

    const player = {
      matches(candidate) {
        return samePlayback(candidate, itemRef.current);
      },
      pause() {
        wantPlay = false;
        clearTimer();
        if (ready && yt && !finished) {
          try { yt.pauseVideo(); } catch { /* player may already be unloaded */ }
        }
        playing = false;
      },
      resume(isAutomatic = false) {
        requestPlay(isAutomatic);
      },
    };
    control.current = player;
    const unregister = registerYoutube(player);

    const destroy = () => {
      clearTimer();
      if (yt) {
        try { yt.destroy(); } catch { /* already destroyed */ }
        yt = null;
      }
      ready = false;
      if (host.isConnected) iframe?.remove();
    };

    const finish = () => {
      if (finished || cancelled) return;
      finished = true;
      playing = false;
      wantPlay = false;
      destroy();
      const queue = sharedRef.current;
      const current = queue?.current;
      const decision = queue && samePlayback(current, itemRef.current) ? queue.ended(current) : null;
      if (decision?.item && samePlayback(decision.item, itemRef.current)) {
        autoplayRef.current = true;
        setGeneration((value) => value + 1);
      } else {
        setEnded(true);
      }
    };

    const params = new URLSearchParams(
      Object.entries(youtubePlayerVars(window.location.origin, wantPlay)).map(([key, value]) => [key, String(value)])
    );
    const iframe = document.createElement("iframe");
    iframe.src = `${YOUTUBE_ORIGIN}/embed/${id}?${params.toString()}`;
    iframe.title = title;
    iframe.className = "aspect-video w-full rounded-2xl";
    iframe.style.minHeight = "200px";
    iframe.style.minWidth = "200px";
    iframe.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    host.replaceChildren(iframe);

    loadYoutubeApi().then((YT) => {
      if (cancelled || finished) return;
      yt = new YT.Player(iframe, {
        events: {
          onReady(event) {
            if (cancelled || finished) return;
            ready = true;
            yt = event.target || yt;
            if (wantPlay) requestPlay(automatic);
          },
          onStateChange(event) {
            if (cancelled || finished) return;
            const state = event.data;
            if (state === 0) {
              finish();
            } else if (state === 1 || state === 3) {
              if (!playing) {
                startYoutube(player);
                const queue = sharedRef.current;
                if (queue) {
                  const claimed = queue.claimYoutube(itemRef.current);
                  handledToken.current = claimed?.token ?? null;
                }
              }
              playing = true;
              if (state === 1) {
                clearTimer();
                sharedRef.current?.started(itemRef.current);
              }
            } else if (state === 2) {
              playing = false;
              clearTimer();
              sharedRef.current?.paused(itemRef.current);
            } else if (state === 5) {
              playing = false;
            }
          },
          onError() {
            if (cancelled || finished) return;
            finished = true;
            destroy();
            setFailed(true);
          },
          onAutoplayBlocked() {
            if (!cancelled && !finished) blocked();
          },
        },
      });
    }).catch(() => {
      if (!cancelled && !finished) setFailed(true);
    });

    return () => {
      cancelled = true;
      unregister();
      if (control.current === player) control.current = null;
      destroy();
    };
  }, [id, unavailable, ended, generation]);

  const token = active ? shared.current.token : null;
  useEffect(() => {
    if (!active || token === null || handledToken.current === token) return;
    handledToken.current = token;
    const automatic = Boolean(shared.current.automatic);
    if (ended) {
      autoplayRef.current = true;
      setEnded(false);
    } else if (!unavailable) {
      control.current?.resume(automatic);
    }
    if (automatic) {
      const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      container.current?.scrollIntoView?.({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
    }
  }, [active, token]);

  // If the queue reaches a video that cannot be embedded, continue to the next item.
  useEffect(() => {
    if (!active || !unavailable) return;
    if (shared.current.automatic) {
      const queue = sharedRef.current;
      const current = queue.current;
      queue.ended(current);
    } else {
      sharedRef.current.paused(itemRef.current);
    }
  }, [active, unavailable, token]);

  if (!isVideoId(id)) return null;

  const play = () => {
    if (shared) {
      shared.play(item);
    } else {
      autoplayRef.current = true;
      setEnded(false);
      setGeneration((value) => value + 1);
    }
  };

  const like = (
    <a
      className="btn-secondary inline-flex min-h-11 items-center"
      href={watchUrl(id)}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Like on YouTube: ${title} (opens in a new tab)`}
    >
      Like on YouTube
    </a>
  );

  return (
    <div className="mt-3">
      {unavailable ? (
        <div key="youtube-unavailable" className="rounded-2xl bg-[var(--blue-50)] p-4">
          <p className="mb-3 text-sm">This video cannot be played here.</p>
          <a
            className="btn-primary inline-flex min-h-11 items-center"
            href={watchUrl(id)}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Open on YouTube: ${title} (opens in a new tab)`}
          >
            Open on YouTube
          </a>
        </div>
      ) : ended ? (
        <div key="youtube-ended" role="group" className="overflow-hidden rounded-2xl border border-[var(--blue-100)] bg-[var(--blue-50)]" aria-label={`Finished: ${title}`}>
          <img
            src={`https://i.ytimg.com/vi/${id}/hqdefault.jpg`}
            alt={`Thumbnail of ${title}`}
            className="aspect-video w-full object-contain"
          />
          <div className="space-y-2 p-3">
            <p className="break-words text-sm font-medium">{title}</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-primary min-h-11" aria-label={`Watch again: ${title}`} onClick={play}>
                Watch again
              </button>
              {like}
            </div>
          </div>
        </div>
      ) : (
        <div key="youtube-player" ref={container} className="youtube-player" />
      )}

      {shared && !unavailable && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {!ended && (
            <button
              type="button"
              className="btn-primary min-h-11"
              aria-label={`${active && shared.playing ? "Pause" : "Play"} ${title}`}
              onClick={() => {
                if (active && (shared.playing || control.current)) {
                  if (shared.blocked) shared.retry();
                  else shared.toggle();
                } else play();
              }}
            >
              {active && shared.playing ? "Pause" : "Play"}
            </button>
          )}
          <RepeatButton player={shared} />
          {active && !ended && (
            <p className="w-full break-words text-sm font-medium">{shared.playing ? "Now playing" : "Selected"}: {title}</p>
          )}
        </div>
      )}

      {(!ended || details?.subscribe_url) && (
        <div className="mt-2 flex flex-wrap gap-2">
          {!ended && like}
          {details?.subscribe_url && (
            <a
              className="btn-secondary inline-flex min-h-11 items-center"
              href={details.subscribe_url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Subscribe on YouTube to the church channel (opens in a new tab)"
            >
              Subscribe on YouTube
            </a>
          )}
        </div>
      )}
    </div>
  );
}

export default function YouTubePlayer(props) {
  const online = useConnection();
  if (!online) return <p className="mt-3 text-sm text-[var(--muted)]">This needs internet to show correct information</p>;
  return <OnlineYouTubePlayer {...props} />;
}
