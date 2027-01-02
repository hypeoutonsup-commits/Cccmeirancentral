import React, { useEffect, useId, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../apiClient";
import { useAuth } from "../context/AuthContext";
import { isInstalled } from "../offline/installed";
import { isOffline } from "../offline/state";
import { readSavedExplanation, rememberExplanation } from "../offline/explanations";
import { LinkedText, RelatedVersesButton } from "./VerseSheet";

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
    // Availability can still be checked with the server.
  }
  return null;
}

function setKnown(value) {
  known = value;
  try {
    localStorage.setItem(STATUS_KEY, value ? "1" : "0");
  } catch {
    // This preference only controls what is shown before the server replies.
  }
  listeners.forEach((listener) => listener(value));
}

function checkStatus() {
  if (!statusRequest) {
    statusRequest = api("/api/explanations/status")
      .then((data) => setKnown(Boolean(data.enabled)))
      .catch(() => {})
      .finally(() => { statusRequest = null; });
  }
  return statusRequest;
}

function useAvailability(uid) {
  const [enabled, setEnabled] = useState(known);
  useEffect(() => {
    listeners.add(setEnabled);
    setEnabled(known);
    if (uid) checkStatus();
    return () => { listeners.delete(setEnabled); };
  }, [uid]);
  return enabled;
}

// Without an AI provider, Explain is still useful for verses that already have a saved explanation.
function useHasSaved(reference, uid, needed) {
  const [found, setFound] = useState(false);
  useEffect(() => {
    if (!needed || !uid) return undefined;
    let cancelled = false;
    setFound(false);
    readSavedExplanation(reference).catch(() => null)
      .then((saved) => saved || api(`/api/explanations/saved?reference=${encodeURIComponent(reference)}`).then((data) => data.explanation))
      .then((item) => { if (!cancelled) setFound(Boolean(item)); }).catch(() => {});
    return () => { cancelled = true; };
  }, [reference, uid, needed]);
  return needed && found;
}

/** With `alwaysShown`, the button stays visible without looking up whether this verse has a saved explanation. */
export default function ExplainVerse({ reference, alwaysShown = false }) {
  const auth = useAuth();
  const uid = auth?.user?.uid || "";
  if (!reference) return null;
  return <Explanation key={`${uid}:${reference}`} reference={reference} uid={uid} alwaysShown={alwaysShown} />;
}

function Explanation({ reference, uid, alwaysShown }) {
  const enabled = useAvailability(uid);
  const id = useId();
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState("");
  const [reported, setReported] = useState(false);
  const [reportBusy, setReportBusy] = useState(false);
  const hasSaved = useHasSaved(reference, uid, !alwaysShown && enabled === false);

  if (!alwaysShown) {
    if (enabled === false && !hasSaved && !result) return null;
    if (enabled === null && !(isInstalled() && isOffline())) return null;
  }

  // The installed app opens the saved explanation if the server cannot be reached.
  const load = async () => {
    const request = (options) => api("/api/explanations", { method: "POST", body: { reference }, ...options });
    if (!isInstalled()) return request();
    const saved = () => readSavedExplanation(reference).catch(() => null);
    if (isOffline()) return await saved() || request();
    return request({ retry: false }).catch(async (error) => {
      if (!error.connection) throw error;
      return await saved() || request();
    });
  };

  const explain = async () => {
    if (!uid) {
      setMessage("Continue with Google to read explanations.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const data = await load();
      setResult(data);
      rememberExplanation(data).catch(() => {});
    } catch (error) {
      if ([400, 401, 403].includes(error.status)) setMessage(error.message);
      else if (error.status === 429) setMessage(error.message || "You have reached your daily limit. Try again later");
      else if (alwaysShown && error.status === 503 && error.message?.includes("not configured")) setMessage("There is no explanation for this verse yet.");
      else setMessage("Try again later");
      checkStatus();
    } finally {
      setBusy(false);
    }
  };

  const report = async (event) => {
    event.preventDefault();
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
    } catch {
      setMessage("Try again later");
    } finally {
      setReportBusy(false);
    }
  };

  return (
    <div className={`text-sm ${alwaysShown ? "my-1" : "my-2 space-y-2"}`}>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={`btn-secondary min-h-11 ${alwaysShown ? "!px-4 text-sm" : ""}`}
          onClick={explain}
          disabled={busy}
          aria-label={`Explain ${reference}`}
          aria-expanded={Boolean(result)}
          aria-controls={`${id}-content`}
        >
          {busy ? "Loading explanation…" : "Explain"}
        </button>
        {alwaysShown && <RelatedVersesButton reference={reference} />}
      </div>
      <div id={`${id}-content`} aria-live="polite" aria-atomic="true" className={alwaysShown && (result || message) ? "mt-2" : undefined}>
        {result && (
          <div className="space-y-2 rounded-xl bg-[var(--blue-50)] p-3">
            <p className="text-xs font-semibold">{result.source === "admin" ? "admin-written" : "Verse Reflection"}</p>
            <p className="whitespace-pre-wrap break-words"><LinkedText text={String(result.explanation || "").replace(/\s*(?:please\s+)?(?:speak with|talk to|ask|consult|check with)\s+(?:your\s+)?pastor\b[^.!?]*\b(?:church|teaching|teachings|doctrine)\b[^.!?]*[.!?]?/gi, "").trim()} /></p>
          </div>
        )}
        {message && <p className="mt-2">{message}</p>}
        {!uid && message && <Link to="/login" className="underline">Continue with Google</Link>}
      </div>
      {result && !reported && (
        reporting ? (
          <form onSubmit={report} className={`space-y-2 ${alwaysShown ? "mt-2" : ""}`}>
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
