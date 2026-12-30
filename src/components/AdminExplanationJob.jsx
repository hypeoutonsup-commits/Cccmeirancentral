import React, { useCallback, useEffect, useId, useState } from "react";
import { api } from "../apiClient";

const inputClass = "min-h-11 w-full rounded-xl border px-3";
const STATUS = { running: "Running", paused: "Paused", stopped: "Stopped", finished: "Finished" };
const URL_JOB = "/api/admin/explanations/job";
const POLL_MS = 5000;

const count = (value) => Number(value || 0).toLocaleString();

function time(value) {
  return new Date(value).toLocaleString("en-GB", {
    timeZone: "Africa/Lagos", weekday: "short", hour: "2-digit", minute: "2-digit",
  }) + " Lagos time";
}

function PassagePicker({ legend, books, value, onChange, disabled }) {
  const id = useId();
  return (
    <fieldset className="grid grid-cols-2 gap-3" disabled={disabled}>
      <legend className="mb-1 text-sm font-medium">{legend}</legend>
      <div>
        <label htmlFor={`${id}-book`} className="mb-1 block text-sm">Book</label>
        <select id={`${id}-book`} className={inputClass} value={value.book} onChange={(e) => onChange({ book: Number(e.target.value) })}>
          {books.map((book, index) => <option key={book.name} value={index}>{book.name}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor={`${id}-chapter`} className="mb-1 block text-sm">Chapter</label>
        <select id={`${id}-chapter`} className={inputClass} value={value.chapter} onChange={(e) => onChange({ chapter: Number(e.target.value) })}>
          {Array.from({ length: books[value.book].chapters }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
        </select>
      </div>
    </fieldset>
  );
}

export default function AdminExplanationJob() {
  const id = useId();
  const [data, setData] = useState(null);
  const [from, setFrom] = useState({ book: 0, chapter: 1 });
  const [to, setTo] = useState(null);
  const [cap, setCap] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(() => api(URL_JOB).then((next) => {
    setData(next);
    setTo((current) => current || { book: next.books.length - 1, chapter: next.books[next.books.length - 1].chapters });
    setCap((current) => (current === "" ? String(next.daily_cap) : current));
  }), []);

  useEffect(() => {
    load().catch((err) => setError(err.message));
  }, [load]);

  const job = data?.job;
  const running = job?.status === "running";
  const open = running || job?.status === "paused";

  useEffect(() => {
    if (!running) return undefined;
    const timer = setInterval(() => {
      if (!document.hidden) load().catch(() => {});
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [running, load]);

  const run = async (action, success) => {
    if (busy) return;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const next = await action();
      setData((current) => ({ ...current, ...next }));
      setMessage(success);
    } catch (err) {
      setError(err.message || "Try again later");
      load().catch(() => {});
    } finally {
      setBusy(false);
    }
  };

  const start = (event) => {
    event.preventDefault();
    run(() => api(URL_JOB, {
      method: "POST",
      body: { start_book: from.book, start_chapter: from.chapter, end_book: to.book, end_chapter: to.chapter },
    }), "Generation started. You can leave this page.");
  };

  const saveCap = (event) => {
    event.preventDefault();
    run(() => api(`${URL_JOB}/settings`, { method: "PUT", body: { daily_cap: cap === "" ? null : Number(cap) } }), "Daily cap saved");
  };

  const act = (action, success) => run(() => api(`${URL_JOB}/${action}`, { method: "POST" }), success);

  const chooseFrom = (change) => {
    const next = change.book === undefined ? { ...from, ...change } : { book: change.book, chapter: 1 };
    setFrom(next);
    // Choosing a first book selects that whole book.
    if (change.book !== undefined) setTo({ book: next.book, chapter: data.books[next.book].chapters });
    else if (to.book === next.book && to.chapter < next.chapter) setTo({ book: next.book, chapter: next.chapter });
  };
  const chooseTo = (change) => {
    setTo(change.book === undefined ? { ...to, ...change } : { book: change.book, chapter: data.books[change.book].chapters });
  };

  return (
    <section className="card space-y-3 p-4" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="text-lg font-semibold">Generate explanations</h2>
      <p className="text-sm">
        Generates missing explanations from Genesis onward, book by book, chapter by chapter, and verse by verse. Verses that already have an explanation are skipped, so Start continues from the next verse that still needs one. Saved explanations, including those written by administrators, are never changed.
      </p>
      {!data && !error && <p role="status" className="text-sm">Loading…</p>}
      {data && !data.enabled && (
        <p role="status" className="rounded-xl bg-[var(--blue-50)] p-3 text-sm">
          The AI provider is not configured, so new explanations cannot be generated.
        </p>
      )}

      {data && (
        <form onSubmit={saveCap} className="space-y-2">
          <label htmlFor={`${id}-cap`} className="block text-sm font-medium">Daily cap for background requests</label>
          <input id={`${id}-cap`} type="number" min="1" max="100000" step="1" required className={inputClass} value={cap}
            aria-describedby={`${id}-cap-help`} onChange={(e) => setCap(e.target.value)} />
          <p id={`${id}-cap-help`} className="text-sm text-[var(--muted)]">
            Generated today: {count(data.used_today)} / {count(data.daily_cap)}. The count also stays within {count(data.daily_cap)} in any 24 hours. Next reset: {time(data.resets_at)}.
            {data.current_verse ? ` Current verse: ${data.current_verse}.` : data.complete ? " Every verse has an explanation." : ""}
          </p>
          <button type="submit" className="btn-secondary min-h-11" disabled={busy}>Save daily cap</button>
        </form>
      )}

      {job && (
        <div className="space-y-2 rounded-xl border p-3">
          <h3 className="font-medium">{STATUS[job.status]}: {job.range}</h3>
          <progress className="h-3 w-full accent-[var(--blue-900)]" max={job.total || 1} value={job.processed} aria-label={`Progress for ${job.range}`}>{job.percent}%</progress>
          <p className="text-sm">{count(job.processed)} of {count(job.total)} verses ({job.percent}%)</p>
          {job.position && <p className="text-sm">Now at {job.position}</p>}
          {data && <p className="text-sm">Generated today: {count(data.used_today)} / {count(data.daily_cap)}</p>}
          <p className="text-sm text-[var(--muted)]">
            {count(job.created)} generated, {count(job.already_saved)} already saved, {count(job.failed)} could not be generated
          </p>
          {job.message && <p role="status" className="text-sm">{job.message}</p>}
          {job.wait_until && job.wait_reason && <p className="text-sm">{job.wait_reason === "cap" ? "Continues" : "Next try"}: {time(job.wait_until)}</p>}
          {open && (
            <div className="flex flex-wrap gap-2">
              {running
                ? <button type="button" className="btn-secondary min-h-11" disabled={busy} aria-label="Pause generation" onClick={() => act("pause", "Generation paused")}>Pause</button>
                : <button type="button" className="btn-primary min-h-11" disabled={busy || !data.enabled} aria-label="Resume generation" onClick={() => act("resume", "Generation resumed")}>Resume</button>}
              <button type="button" className="btn-secondary min-h-11" disabled={busy} aria-label="Stop generation" onClick={() => act("stop", "Generation stopped. Explanations already generated are kept.")}>Stop</button>
            </div>
          )}
        </div>
      )}

      {data && to && !open && (
        <form onSubmit={start} className="space-y-3">
          <PassagePicker legend="From" books={data.books} value={from} onChange={chooseFrom} disabled={busy} />
          <PassagePicker legend="To the end of" books={data.books} value={to} onChange={chooseTo} disabled={busy} />
          <button type="submit" className="btn-primary min-h-11" disabled={busy || !data.enabled}>Generate explanations</button>
        </form>
      )}
      {data?.complete && <button type="button" className="btn-secondary min-h-11" disabled={busy} onClick={() => run(async () => {
        const file = await api("/api/admin/explanations/download");
        const url = URL.createObjectURL(new Blob([JSON.stringify(file.explanations, null, 2)], { type: "application/json" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = file.filename || "verse-reflections.json";
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        return data;
      }, "Download started")}>Download completed explanations</button>}
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      <p role="status" aria-live="polite" className="text-sm">{message}</p>
    </section>
  );
}
