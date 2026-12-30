import { useEffect, useRef } from "react";

export default function useLivePoll(callback, enabled = true, interval = 15000) {
  const saved = useRef(callback);
  saved.current = callback;

  useEffect(() => {
    if (!enabled) return undefined;
    let timer = null;
    const tick = () => {
      if (document.hidden) return;
      Promise.resolve(saved.current()).catch(() => {});
    };
    const start = () => {
      if (timer) return;
      timer = window.setInterval(tick, interval);
    };
    const stop = () => {
      if (!timer) return;
      window.clearInterval(timer);
      timer = null;
    };
    const onVisibility = () => {
      if (document.hidden) stop();
      else {
        tick();
        start();
      }
    };
    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [enabled, interval]);
}
