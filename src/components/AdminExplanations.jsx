import React, { useCallback, useEffect, useId, useState } from "react";
import { api } from "../apiClient";

const inputClass = "min-h-11 w-full rounded-xl border px-3";
const PAGE_SIZE = 20;

export function ExplanationLimitSettings() {
  const id = useId();
  const [limit, setLimit] = useState("15");
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    api("/api/admin/explanations")
      .then((data) => {
        setLimit(String(data.daily_limit));
        setLoaded(true);
      })
      .catch((err) => setError(err.message));
  }, []);

  const save = async (event) => {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const data = await api("/api/admin/explanations/settings", {
        method: "PUT",
        body: { daily_limit: limit === "" ? null : Number(limit) },
      });
      setLimit(String(data.daily_limit));
      setMessage("Daily limit saved");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} className="space-y-2">
      <label htmlFor={id} className="block text-sm font-medium">Daily limit for new explanations per member</label>
      <input
        id={id}
        type="number"
        min="0"
        max="10000"
        step="1"
        required
        className={inputClass}
        value={limit}
        disabled={!loaded || busy}
        aria-describedby={`${id}-help`}
        onChange={(event) => setLimit(event.target.value)}
      />
      <p id={`${id}-help`} className="text-sm text-[var(--muted)]">
        The limit resets each day in the church's time zone. Reading an already saved explanation does not use this limit. Set it to 0 to stop members from generating new explanations.
      </p>
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      <p role="status" aria-live="polite" className="text-sm">{message}</p>
      <button type="submit" className="btn-secondary min-h-11" disabled={!loaded || busy}>Save daily limit</button>
    </form>
  );
}

export default function AdminExplanations() {
  const [data, setData] = useState(null);
  const [query, setQuery] = useState("");
  const [reported, setReported] = useState(false);
  const [page, setPage] = useState(0);
  const [draft, setDraft] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (query.trim()) params.set("q", query.trim());
    if (reported) params.set("reported", "1");
    setData(await api(`/api/admin/explanations?${params}`));
  }, [query, reported]);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      const params = new URLSearchParams();
      if (query.trim()) params.set("q", query.trim());
      if (reported) params.set("reported", "1");
      api(`/api/admin/explanations?${params}`)
        .then((next) => { if (!cancelled) setData(next); })
        .catch((err) => { if (!cancelled) setError(err.message); });
    }, 150);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [query, reported]);

  const run = async (action, success) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
      await load();
      setMessage(success);
    } catch (err) {
      setError(err.message || "Try again later");
    } finally {
      setBusy(false);
    }
  };

  const save = (event) => {
    event.preventDefault();
    run(async () => {
      await api("/api/admin/explanations", {
        method: "PUT",
        body: { reference: draft.reference, explanation: draft.explanation },
      });
      setDraft(null);
    }, "Explanation saved as admin-written");
  };

  const items = data?.explanations || [];
  const pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);

  return (
    <section className="card space-y-3 p-4" aria-labelledby="admin-explanations-title">
      <h2 id="admin-explanations-title" className="text-lg font-semibold">Explanations</h2>
      {data && (
        data.enabled ? (
          <p className="text-sm">AI provider: {data.provider === "gemini" ? "Gemini" : "Cloudflare Workers AI"} ({data.model})</p>
        ) : (
          <p role="status" className="rounded-xl bg-[var(--blue-50)] p-3 text-sm">
            The AI provider is not configured, so the Explain button is hidden. Configure AI_PROVIDER and its server credentials to enable explanations.
          </p>
        )
      )}
      <ExplanationLimitSettings />

      <div className="grid gap-3 border-t pt-3 sm:grid-cols-2">
        <div>
          <label htmlFor="admin-explanation-search" className="mb-1 block text-sm font-medium">Search explanations</label>
          <input id="admin-explanation-search" type="search" className={inputClass} value={query} onChange={(e) => { setQuery(e.target.value); setPage(0); }} />
        </div>
        <label className="flex min-h-11 items-center gap-2 text-sm sm:mt-6">
          <input type="checkbox" checked={reported} onChange={(e) => { setReported(e.target.checked); setPage(0); }} />
          Reported explanations only
        </label>
      </div>

      <button type="button" className="btn-secondary min-h-11" disabled={busy} onClick={() => setDraft({ reference: "", explanation: "", mode: "new" })}>
        Write an explanation
      </button>

      {draft && (
        <form onSubmit={save} className="space-y-2 rounded-xl border p-3">
          <h3 className="font-medium">
            {draft.mode === "new" ? "Write an explanation" : `${draft.mode === "replace" ? "Replace" : "Edit"} explanation for ${draft.reference}`}
          </h3>
          <label htmlFor="admin-explanation-reference" className="block text-sm font-medium">Bible reference</label>
          <input
            id="admin-explanation-reference"
            className={inputClass}
            required
            readOnly={draft.mode !== "new"}
            value={draft.reference}
            onChange={(e) => setDraft({ ...draft, reference: e.target.value })}
          />
          <label htmlFor="admin-explanation-text" className="block text-sm font-medium">Explanation</label>
          <textarea
            id="admin-explanation-text"
            className="min-h-36 w-full rounded-xl border p-3"
            required
            maxLength={5000}
            autoFocus
            value={draft.explanation}
            onChange={(e) => setDraft({ ...draft, explanation: e.target.value })}
          />
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn-primary min-h-11" disabled={busy}>Save explanation</button>
            <button type="button" className="btn-secondary min-h-11" disabled={busy} onClick={() => setDraft(null)}>Cancel</button>
          </div>
        </form>
      )}

      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      <p role="status" aria-live="polite" className="text-sm">{message}</p>
      {!data && !error && <p role="status" className="text-sm">Loading explanations…</p>}
      {data && !items.length && <p className="text-sm">No explanations found.</p>}

      {items.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map((item) => (
        <article key={item.reference} className="space-y-2 rounded-xl border p-3">
          <h3 className="font-medium">{item.reference}</h3>
          <p className="text-xs font-semibold">{item.label}</p>
          <p className="whitespace-pre-wrap break-words text-sm">{item.explanation}</p>
          {item.reports.length > 0 && (
            <div className="rounded-lg bg-[var(--blue-50)] p-2 text-sm">
              <p className="font-medium">{item.reports.length} {item.reports.length === 1 ? "report" : "reports"}</p>
              <ul className="list-disc pl-5">
                {item.reports.map((report, index) => <li key={index} className="break-words">{report.reason}</li>)}
              </ul>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-secondary min-h-11" disabled={busy} aria-label={`Edit explanation for ${item.reference}`}
              onClick={() => setDraft({ reference: item.reference, explanation: item.explanation, mode: "edit" })}>Edit</button>
            <button type="button" className="btn-secondary min-h-11" disabled={busy} aria-label={`Replace explanation for ${item.reference}`}
              onClick={() => setDraft({ reference: item.reference, explanation: "", mode: "replace" })}>Replace</button>
            {data.enabled && (
              <button type="button" className="btn-secondary min-h-11" disabled={busy} aria-label={`Regenerate explanation for ${item.reference} with AI`}
                onClick={() => setConfirm({ item, action: "regenerate" })}>Regenerate with AI</button>
            )}
            <button type="button" className="btn-secondary min-h-11" disabled={busy} aria-label={`Delete explanation for ${item.reference}`}
              onClick={() => setConfirm({ item, action: "delete" })}>Delete</button>
          </div>
          {confirm?.item.reference === item.reference && (
            <div role="group" aria-label="Confirm explanation change" className="space-y-2 rounded-lg border p-2">
              <p className="text-sm">
                {confirm.action === "delete"
                  ? `Delete the saved explanation for ${item.reference}?`
                  : `Replace the explanation for ${item.reference} with a newly generated AI explanation?`}
              </p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn-secondary min-h-11" autoFocus disabled={busy} onClick={() => setConfirm(null)}>Cancel</button>
                <button type="button" className="btn-primary min-h-11" disabled={busy} onClick={() => {
                  const selected = confirm;
                  setConfirm(null);
                  if (selected.action === "delete") {
                    run(() => api("/api/admin/explanations", { method: "DELETE", body: { reference: item.reference } }), "Explanation deleted");
                  } else {
                    run(() => api("/api/admin/explanations/replace", { method: "POST", body: { reference: item.reference } }), "Explanation regenerated");
                  }
                }}>Confirm</button>
              </div>
            </div>
          )}
        </article>
      ))}

      {pages > 1 && (
        <nav aria-label="Explanation pages" className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn-secondary min-h-11" disabled={current === 0} onClick={() => setPage(current - 1)}>Previous</button>
          <span className="text-sm">Page {current + 1} of {pages}</span>
          <button type="button" className="btn-secondary min-h-11" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>Next</button>
        </nav>
      )}
    </section>
  );
}
