import React, { useCallback, useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { clearOfflineContent, enableOfflineContent, refreshReading, requestPersistence, storageUsage, TOTAL_LIMIT_BYTES } from "../offline/content";
import { downloadDailyContent } from "../offline/daily";
import { cancelExplanationDownload, downloadExplanations, explanationUsage } from "../offline/explanations";
import { useInstalled } from "../hooks/useInstalled";
import { loadBible } from "../bible";
import { connectionError, runAction } from "../apiClient";
import { pingServer } from "../offline/state";

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function restoreStatic() {
  return new Promise((resolve) => {
    const worker = navigator.serviceWorker?.controller;
    if (!worker) {
      resolve(true);
      return;
    }
    const channel = new MessageChannel();
    const timer = setTimeout(() => resolve(false), 30000);
    channel.port1.onmessage = (event) => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(Boolean(event.data?.ok));
    };
    worker.postMessage({ type: "RESTORE_STATIC" }, [channel.port2]);
  });
}

export default function OfflineContent() {
  const { user } = useAuth();
  const installed = useInstalled();
  const [used, setUsed] = useState(null);
  const [explanations, setExplanations] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const uid = user?.uid;

  const measure = useCallback(() => {
    if (!installed) return;
    storageUsage().then(setUsed).catch(() => setUsed(null));
    explanationUsage().then(setExplanations).catch(() => setExplanations(null));
  }, [installed]);

  useEffect(() => {
    measure();
    window.addEventListener("ccc-offline-content", measure);
    return () => window.removeEventListener("ccc-offline-content", measure);
  }, [measure]);

  const refresh = async () => {
    if (busy) return;
    setBusy(true);
    try {
      // Wait here, with a note at the button, until the server can be reached.
      await runAction("refresh-content", async () => {
        if (!(await pingServer())) throw connectionError();
      });
      setMessage("Refreshing saved content…");
      enableOfflineContent(uid);
      await requestPersistence();
      const tasks = [
        restoreStatic().then((ok) => { if (!ok) throw new Error("restore"); }),
        loadBible(),
      ];
      if (uid) {
        tasks.push(downloadDailyContent(uid));
        tasks.push(downloadExplanations(uid, { force: true }).then((result) => {
          if (result.failed) throw new Error("partial");
        }));
        tasks.push(refreshReading(uid, { manual: true }).then((result) => {
          if (result?.failed) throw new Error("partial");
        }));
      }
      tasks.push(import("../offline/game.js").then((game) => game.refreshGamePack(uid || null)));
      const results = await Promise.allSettled(tasks);
      setMessage(results.some((result) => result.status === "rejected")
        ? "Some saved content could not be refreshed. Please try again."
        : "Saved content refreshed.");
    } catch {
      setMessage("Saved content could not be refreshed. Please try again.");
    } finally {
      setBusy(false);
      measure();
    }
  };

  const clear = async () => {
    if (busy) return;
    setBusy(true);
    try {
      cancelExplanationDownload();
      await clearOfflineContent(uid);
      setMessage("Saved content cleared. Daily Commits and Practice progress are kept. Tap Refresh saved content now to download content again.");
    } catch {
      setMessage("Saved content could not be cleared. Please try again.");
    } finally {
      setBusy(false);
      measure();
    }
  };

  if (!installed) return null;

  return (
    <section className="card space-y-3 p-4" aria-labelledby="offline-content-heading">
      <h2 id="offline-content-heading" className="font-semibold">Saved content</h2>
      <p className="text-sm">
        Storage used: {used === null ? "Calculating…" : formatBytes(used)} of {formatBytes(TOTAL_LIMIT_BYTES)}
      </p>
      {explanations && (
        <p className="text-sm">
          Bible explanations saved: {explanations.count.toLocaleString()} ({formatBytes(explanations.bytes)})
        </p>
      )}
      <div className="flex flex-col gap-2 sm:flex-row">
        <button type="button" className="btn-primary min-h-11" disabled={busy} onClick={refresh}>Refresh saved content now</button>
        <button type="button" className="btn-secondary min-h-11" disabled={busy} onClick={clear}>Clear saved content</button>
      </div>
      <p role="status" aria-live="polite" aria-atomic="true" className="text-sm">{message}</p>
    </section>
  );
}
