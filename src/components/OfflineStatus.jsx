import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { applyUpdate, canInstall, promptInstall, updateAvailable } from "../offline/pwa";
import { downloadDailyContent, syncDailyCommits } from "../offline/daily";
import { getQueue } from "../offline/daily";
import { isOffline, observeClock, resetClock } from "../offline/state";
import { loadBible } from "../bible";
import { useOnline } from "../hooks/useOnline";
import { offlineContentPaused, refreshReading } from "../offline/content";

export { useOnline };

export function OfflinePage({ feature = "" }) {
  return (
    <section className="mx-auto w-full max-w-[720px] px-4 py-6">
      <div className="card space-y-3 p-5">
        <h1 className="text-xl font-semibold text-[var(--blue-900)]">You are offline</h1>
        <p className="text-sm">
          {feature ? `${feature} needs an internet connection.` : "This page needs an internet connection."} Connect to the internet and try again.
        </p>
        <p className="text-sm">While you are offline, you can still use the Bible, Daily Commit, and lessons you have already opened.</p>
        <div className="flex flex-wrap gap-2">
          <Link className="btn-primary inline-flex min-h-11 items-center" to="/daily">Daily Commit</Link>
          <Link className="btn-secondary inline-flex min-h-11 items-center" to="/daily?book=Genesis&chapter=1">Read the Bible</Link>
          <Link className="btn-secondary inline-flex min-h-11 items-center" to="/worldwide/constitution">Constitution lessons</Link>
          <Link className="btn-secondary inline-flex min-h-11 items-center" to="/worldwide/order-of-service">Order of Service lessons</Link>
        </div>
      </div>
    </section>
  );
}

export function InstallButton() {
  const [available, setAvailable] = useState(() => canInstall());
  useEffect(() => {
    const update = () => setAvailable(canInstall());
    window.addEventListener("ccc-pwa", update);
    update();
    return () => window.removeEventListener("ccc-pwa", update);
  }, []);
  if (!available) return null;
  return <button type="button" className="btn-primary w-full min-h-11" onClick={() => promptInstall().catch(() => {})}>Install app</button>;
}

export default function OfflineStatus() {
  const { user } = useAuth();
  const online = useOnline();
  const [update, setUpdate] = useState(() => updateAvailable());
  const [result, setResult] = useState("");
  const [clockWrong, setClockWrong] = useState(false);
  const uid = user?.uid;

  useEffect(() => {
    const changed = () => setUpdate(updateAvailable());
    const synced = (event) => setResult(event.detail?.message || "");
    const time = (event) => setClockWrong(Boolean(event.detail?.wrong));
    window.addEventListener("ccc-pwa", changed);
    window.addEventListener("ccc-daily-synced", synced);
    window.addEventListener("ccc-server-time", time);
    changed();
    return () => {
      window.removeEventListener("ccc-pwa", changed);
      window.removeEventListener("ccc-daily-synced", synced);
      window.removeEventListener("ccc-server-time", time);
    };
  }, []);

  useEffect(() => {
    setResult("");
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
        try {
          const queue = await getQueue(uid);
          if (!queue.length) {
            // A clock change noticed while online should not affect a later offline period.
            resetClock();
          }
        } catch {
          // Offline storage may be unavailable.
        }
        if (!offlineContentPaused(uid)) {
          await Promise.allSettled([downloadDailyContent(uid), loadBible()]);
          if (!cancelled && !isOffline() && Date.now() - lastReadingRefresh >= 15 * 60 * 1000) {
            lastReadingRefresh = Date.now();
            refreshReading(uid).catch(() => {});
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
  }, [uid]);

  return (
    <div className="px-4">
      <div role="status" aria-live="polite" aria-atomic="true">
        {!online && <p className="mt-3 rounded-xl bg-[var(--blue-50)] p-3 text-sm text-[var(--blue-900)]">You are offline. The Bible, Daily Commit, and saved lessons are still available.</p>}
      </div>
      <div role="status" aria-live="polite" aria-atomic="true">
        {result && (
          <div className="mt-3 flex items-start justify-between gap-2 rounded-xl bg-[var(--blue-50)] p-3 text-sm text-[var(--blue-900)]">
            <p>{result}</p>
            <button type="button" className="min-h-11 shrink-0 px-2 underline" onClick={() => setResult("")} aria-label="Dismiss sync message">Dismiss</button>
          </div>
        )}
      </div>
      <div role="status" aria-live="polite" aria-atomic="true">
        {online && clockWrong && (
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
