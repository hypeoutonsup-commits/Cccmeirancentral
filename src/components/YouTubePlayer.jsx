import React, { useEffect, useRef, useState } from "react";
import { api } from "../apiClient";
import { isVideoId, watchUrl } from "../../youtube-links.js";
import { registerYoutube, startYoutube } from "../playback";

const ORIGIN = "https://www.youtube-nocookie.com";

export default function YouTubePlayer({ post, autoPlay = false }) {
  const id = post.youtube_id;
  const frame = useRef(null);
  const [details, setDetails] = useState(null);
  const [failed, setFailed] = useState(false);
  const title = post.title || post.body || "YouTube video";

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
    if (!isVideoId(id) || unavailable) return undefined;
    const send = (message) => {
      frame.current?.contentWindow?.postMessage(JSON.stringify({ ...message, id: 1, channel: "widget" }), ORIGIN);
    };
    let playing = false;
    const player = {
      pause() {
        send({ event: "command", func: "pauseVideo", args: [] });
        playing = false;
      },
    };
    const unregister = registerYoutube(player);

    const stateChanged = (state) => {
      if (state === 1 || state === 3) {
        if (!playing) startYoutube(player);
        playing = true;
      } else if (state === 0 || state === 2 || state === 5) {
        playing = false;
      }
    };

    const onMessage = (event) => {
      if (event.origin !== ORIGIN || event.source !== frame.current?.contentWindow) return;
      let data = event.data;
      if (typeof data === "string") {
        try {
          data = JSON.parse(data);
        } catch {
          return;
        }
      }
      if (!data || typeof data !== "object") return;
      if (data.event === "onError" || (data.event === "infoDelivery" && data.info?.error)) {
        setFailed(true);
        return;
      }
      if (data.event === "onStateChange") stateChanged(data.info);
      if ((data.event === "infoDelivery" || data.event === "initialDelivery") && data.info && data.info.playerState !== undefined) {
        stateChanged(data.info.playerState);
      }
    };
    window.addEventListener("message", onMessage);

    const listen = () => {
      send({ event: "listening" });
      for (const name of ["onStateChange", "onError"]) {
        send({ event: "command", func: "addEventListener", args: [name] });
      }
    };
    const element = frame.current;
    element?.addEventListener("load", listen);
    listen();
    let attempts = 0;
    const timer = window.setInterval(() => {
      attempts += 1;
      listen();
      if (attempts >= 10) window.clearInterval(timer);
    }, 1000);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener("message", onMessage);
      element?.removeEventListener("load", listen);
      unregister();
    };
  }, [id, unavailable]);

  if (!isVideoId(id)) return null;

  const params = new URLSearchParams({
    enablejsapi: "1",
    playsinline: "1",
    origin: window.location.origin,
  });
  if (autoPlay) params.set("autoplay", "1");

  return (
    <div className="mt-3">
      {unavailable ? (
        <div className="rounded-2xl bg-[var(--blue-50)] p-4">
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
      ) : (
        <iframe
          ref={frame}
          title={title}
          className="aspect-video w-full rounded-2xl"
          style={{ minHeight: 200, minWidth: 200 }}
          src={`${ORIGIN}/embed/${id}?${params.toString()}`}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          referrerPolicy="strict-origin-when-cross-origin"
          allowFullScreen
        />
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        <a
          className="btn-secondary inline-flex min-h-11 items-center"
          href={watchUrl(id)}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Like on YouTube: ${title} (opens in a new tab)`}
        >
          Like on YouTube
        </a>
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
    </div>
  );
}
