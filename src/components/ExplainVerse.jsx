import React, { useEffect, useId, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../apiClient";
import { useAuth } from "../context/AuthContext";
import { isOffline } from "../offline/state";
import { readSavedExplanation, rememberExplanation } from "../offline/explanations";
import { useOnline } from "./OfflineStatus";

const OFFLINE_MESSAGE = "Explanation not available yet. Connect to the internet to get it.";
const REPORT_OFFLINE_MESSAGE = "Connect to the internet to report this explanation.";
const STATUS_KEY = "ccc-explanations-enabled";
const listeners = new Set();
let statusRequest = null;
let known = readKnown();

function readKnown() {
  try {
    const value = localStorage.getItem(STATUS_KEY);
    if (value === "1") return true;
    if (value === "0") return false;
  } catch {
    // Availability can still be checked online.
  }
  return null;
}

function setKnown(value) {
  known = value;
  try {
    localStorage.setItem(STATUS_KEY, value ? "1" : "0");
  } catch {
    // This preference only controls the offline display.
  }
  listeners.forEach((listener) => listener(value));
}

function checkStatus() {
  if (isOffline()) return Promise.resolve();
  if (!statusRequest) {
    statusRequest = api("/api/explanations/status")
      .then((data) => setKnown(Boolean(data.enabled)))
      .catch(() => {})
      .finally(() => { statusRequest = null; });
  }
  return statusRequest;
}

function useAvailability(uid, online) {
  const [enabled, setEnabled] = useState(known);
  useEffect(() => {
    listeners.add(setEnabled);
    setEnabled(known);
    if (uid && online) checkStatus();
    return () => { listeners.delete(setEnabled); };
  }, [uid, online]);
  return enabled;
}

// Without an AI provider, Explain is still useful for verses that already have a saved explanation.
function useHasSaved(reference, uid, online, needed) {
  const [found, setFound] = useState(false);
  useEffect(() => {
    if (!needed || !uid) return undefined;
    let cancelled = false;
    setFound(false);
    (online
      ? api(`/api/explanations/saved?reference=${encodeURIComponent(reference)}`).then((data) => data.explanation)
      : readSavedExplanation(reference)
    ).then((item) => { if (!cancelled) setFound(Boolean(item)); }).catch(() => {});
    return () => { cancelled = true; };
  }, [reference, uid, online, needed]);
  return needed && found;
}

export default function ExplainVerse({ reference }) {
  const auth = useAuth();
  const uid = auth?.user?.uid || "";
  if (!reference) return null;
  return <Explanation key={`${uid}:${reference}`} reference={reference} uid={uid} />;
}

function Explanation({ reference, uid }) {
  const online = useOnline();
  const enabled = useAvailability(uid, online);
  const id = useId();
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState("");
  const [reported, setReported] = useState(false);
  const [reportBusy, setReportBusy] = useState(false);
  const offline = !online || isOffline();
  const hasSaved = useHasSaved(reference, uid, !offline, enabled === false);

  if (enabled === false && !hasSaved && !result) return null;
  if (enabled === null && !offline) return null;

  const showSaved = async () => {
    const saved = await readSavedExplanation(reference).catch(() => null);
    if (saved) setResult(saved);
    setMessage(saved ? "" : OFFLINE_MESSAGE);
  };

  const explain = async () => {
    if (isOffline()) {
      await showSaved();
      return;
    }
    if (!uid) {
      setMessage("Please login to read explanations.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const data = await api("/api/explanations", { method: "POST", body: { reference } });
      setResult(data);
      rememberExplanation(data).catch(() => {});
    } catch (error) {
      if (error.offline || isOffline()) await showSaved();
      else if ([400, 401, 403].includes(error.status)) setMessage(error.message);
      else if (error.status === 429 && error.message?.includes("daily limit")) setMessage(error.message);
      else setMessage("Try again later");
      checkStatus();
    } finally {
      setBusy(false);
    }
  };

  const report = async (event) => {
    event.preventDefault();
    if (isOffline()) {
      setMessage(REPORT_OFFLINE_MESSAGE);
      return;
    }
    setReportBusy(true);
    setMessage("");
    try {
      await api("/api/explanations/report", {
        method: "POST",
        body: { reference: result.reference, reason: reason.trim() || "Reported explanation" },
      });
      setReported(true);
      setReporting(false);
      setMessage("Thank you. Your report was sent to the church administrators.");
    } catch (error) {
      setMessage(error.offline || isOffline() ? REPORT_OFFLINE_MESSAGE : "Try again later");
    } finally {
      setReportBusy(false);
    }
  };

  return (
    <div className="my-2 space-y-2 text-sm">
      <button
        type="button"
        className="btn-secondary min-h-11"
        onClick={explain}
        disabled={busy}
        aria-label={`Explain ${reference}`}
        aria-expanded={Boolean(result)}
        aria-controls={`${id}-content`}
      >
        {busy ? "Loading explanation…" : "Explain"}
      </button>
      <div id={`${id}-content`} aria-live="polite" aria-atomic="true">
        {result && (
          <div className="space-y-2 rounded-xl bg-[var(--blue-50)] p-3">
            <p className="text-xs font-semibold">{result.label}</p>
            <p className="whitespace-pre-wrap break-words">{result.explanation}</p>
          </div>
        )}
        {message && <p className="mt-2">{message}</p>}
        {!uid && message && <Link to="/login" className="underline">Login</Link>}
      </div>
      {!offline && result && !reported && (
        reporting ? (
          <form onSubmit={report} className="space-y-2">
            <label htmlFor={`${id}-reason`} className="block font-medium">Reason for reporting (optional)</label>
            <textarea
              id={`${id}-reason`}
              className="w-full rounded-xl border p-2"
              maxLength={500}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
            <div className="flex flex-wrap gap-2">
              <button type="submit" className="btn-primary min-h-11" disabled={reportBusy}>
                {reportBusy ? "Sending…" : "Send report"}
              </button>
              <button type="button" className="btn-secondary min-h-11" onClick={() => setReporting(false)}>Cancel</button>
            </div>
          </form>
        ) : (
          <button type="button" className="min-h-11 underline" onClick={() => setReporting(true)} aria-label={`Report explanation of ${result.reference}`}>
            Report
          </button>
        )
      )}
    </div>
  );
}
