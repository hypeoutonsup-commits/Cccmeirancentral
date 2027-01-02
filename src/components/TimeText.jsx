import React, { useEffect, useState } from "react";
import { exactTimeLabel, friendlyDay, friendlyTime } from "../relativeTime.js";

export default function TimeText({ value, prefix = "Posted", className = "text-xs text-[var(--muted)]" }) {
  const [, setTick] = useState(0);

  useEffect(() => {
    let timer = 0;
    const stop = () => {
      if (timer) window.clearInterval(timer);
      timer = 0;
    };
    const start = () => {
      stop();
      if (document.hidden) return;
      timer = window.setInterval(() => setTick((tick) => tick + 1), 60_000);
    };
    const onVisibility = () => {
      if (document.hidden) stop();
      else {
        setTick((tick) => tick + 1);
        start();
      }
    };
    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  const label = friendlyTime(value);
  if (!label) return null;
  const exact = exactTimeLabel(value, prefix);
  return (
    <time className={className} dateTime={String(value)} title={exact} aria-label={exact}>
      {label}
    </time>
  );
}

export function DayText({ value, className = "text-xs text-[var(--muted)]" }) {
  const label = friendlyDay(value);
  if (!label) return null;
  return <time className={className} dateTime={String(value)} title={label}>{label}</time>;
}
