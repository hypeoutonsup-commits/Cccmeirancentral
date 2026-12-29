import React, { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { applyUpdate, updateAvailable } from "../offline/pwa";
import { downloadDailyContent, syncDailyCommits } from "../offline/daily";
import { getQueue } from "../offline/daily";
import { isOffline, observeClock, resetClock } from "../offline/state";
import { loadBible } from "../bible";
import { useInstalled } from "../hooks/useInstalled";
import { offlineContentPaused, refreshReading } from "../offline/content";
import { downloadExplanations } from "../offline/explanations";
import { setDevotionOwner, syncDevotion } from "../offline/devotion";

/** Keeps saved content and Daily Commits up to date in the background. It never reports the connection. */
export default function OfflineStatus() {
  const { user } = useAuth();
  const installed = useInstalled();
  const [update, setUpdate] = useState(() => updateAvailable());
  const [clockWrong, setClockWrong] = useState(false);
  const uid = user?.uid;

  useEffect(() => {
    const changed = () => setUpdate(updateAvailable());
    const time = (event) => setClockWrong(Boolean(event.detail?.wrong));
    window.addEventListener("ccc-pwa", changed);
    window.addEventListener("ccc-server-time", time);
    changed();
    return () => {
      window.removeEventListener("ccc-pwa", changed);
      window.removeEventListener("ccc-server-time", time);
    };
  }, []);

  useEffect(() => {
    setDevotionOwner(uid);
    if (!uid) return undefined;
    let cancelled = false;
    let busy = false;
    let again = false;
    let lastReadingRefresh = 0;

    const prepare = async () => {
      observeClock();
      if (cancelled || isOffline()) return;
      if (busy) {
        again = true;
        return;
      }
      busy = true;
      try {
        try {
          await syncDailyCommits(uid);
        } catch {
          // Keep queued commits and try again later.
        }
        if (cancelled || isOffline()) return;
        syncDevotion(uid).catch(() => {});
        try {
          const queue = await getQueue(uid);
          if (!queue.length) {
            // A clock change noticed while online should not affect a later offline period.
            resetClock();
          }
        } catch {
          // Offline storage may be unavailable.
        }
        if (!installed) {
          await downloadDailyContent(uid).catch(() => {});
        } else if (!offlineContentPaused(uid)) {
          loadBible().catch(() => {});
          await downloadDailyContent(uid).catch(() => {});
          if (!cancelled && !isOffline() && Date.now() - lastReadingRefresh >= 15 * 60 * 1000) {
            lastReadingRefresh = Date.now();
            refreshReading(uid).then(() => downloadExplanations(uid)).catch(() => {});
          }
        }
      } finally {
        busy = false;
        if (again && !cancelled) {
          again = false;
          prepare();
        }
      }
    };

    prepare();
    const onOnline = () => { lastReadingRefresh = 0; prepare(); };
    const onVisible = () => { if (!document.hidden) prepare(); };
    window.addEventListener("online", onOnline);
    window.addEventListener("ccc-reconnected", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    const clockTimer = window.setInterval(() => observeClock(), 15000);
    const refreshTimer = window.setInterval(prepare, 5 * 60 * 1000);
    return () => {
      cancelled = true;
      window.removeEventListener("online", onOnline);
      window.removeEventListener("ccc-reconnected", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(clockTimer);
      window.clearInterval(refreshTimer);
    };
  }, [uid, installed]);

  return (
    <div className="px-4">
      <div role="status" aria-live="polite" aria-atomic="true">
        {clockWrong && (
          <p className="mt-3 rounded-xl bg-[var(--blue-50)] p-3 text-sm text-[var(--blue-900)]">
            Your phone clock looks wrong. Please check your phone's date and time settings.
          </p>
        )}
      </div>
      <div role="status" aria-live="polite" aria-atomic="true">
        {update && (
          <button type="button" className="btn-primary mt-3 w-full min-h-11" onClick={applyUpdate}>
            Update available. Tap to refresh
          </button>
        )}
      </div>
    </div>
  );
}
