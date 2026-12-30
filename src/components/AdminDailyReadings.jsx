import React, { useCallback, useEffect, useState } from "react";
import { api } from "../apiClient";

const inputClass = "min-h-11 w-full rounded-xl border px-3";
const empty = { day: "", reference: "", explanation: "" };
const PAGE_SIZE = 20;

function encodeFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read the file"));
    reader.onload = () => {
      const value = String(reader.result || "");
      resolve(value.slice(value.indexOf(",") + 1));
    };
    reader.readAsDataURL(file);
  });
}

function download(file) {
  const binary = atob(file.data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: file.mime }));
  const link = document.createElement("a");
  link.href = url;
  link.download = file.filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ReadingFields({ prefix, value, onChange }) {
  return (
    <>
      <div>
        <label htmlFor={`${prefix}-day`} className="mb-1 block text-sm font-medium">Day label</label>
        <input id={`${prefix}-day`} className={inputClass} maxLength={100} value={value.day} onChange={(e) => onChange({ ...value, day: e.target.value })} />
      </div>
      <div>
        <label htmlFor={`${prefix}-reference`} className="mb-1 block text-sm font-medium">Bible reference</label>
        <input id={`${prefix}-reference`} className={inputClass} required maxLength={120} placeholder="John 3:16" value={value.reference} onChange={(e) => onChange({ ...value, reference: e.target.value })} />
      </div>
      <div>
        <label htmlFor={`${prefix}-explanation`} className="mb-1 block text-sm font-medium">Explanation (optional)</label>
        <textarea id={`${prefix}-explanation`} className="min-h-24 w-full rounded-xl border p-3" maxLength={5000} value={value.explanation} onChange={(e) => onChange({ ...value, explanation: e.target.value })} />
      </div>
    </>
  );
}

export default function AdminDailyReadings() {
  const [data, setData] = useState(null);
  const [query, setQuery] = useState("");
  const [usage, setUsage] = useState("");
  const [page, setPage] = useState(0);
  const [form, setForm] = useState(empty);
  const [editing, setEditing] = useState(null);
  const [file, setFile] = useState(null);
  const [upload, setUpload] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [fileInput, setFileInput] = useState(0);

  const queryString = useCallback(() => {
    const params = new URLSearchParams();
    if (query.trim()) params.set("q", query.trim());
    if (usage) params.set("usage", usage);
    return params.toString();
  }, [query, usage]);

  const load = useCallback(async () => {
    setData(await api(`/api/admin/daily-readings?${queryString()}`));
  }, [queryString]);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      api(`/api/admin/daily-readings?${queryString()}`)
        .then((next) => { if (!cancelled) setData(next); })
        .catch((err) => { if (!cancelled) setError(err.message); });
    }, 150);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [queryString]);

  const run = async (action) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
    } catch (err) {
      setError(err.message || "Try again later");
    } finally {
      setBusy(false);
    }
  };

  const showPreview = () => run(async () => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) throw new Error("The file must be at most 5 MB");
    const payload = { filename: file.name, data: await encodeFile(file) };
    const result = await api("/api/admin/daily-readings/preview", { method: "POST", body: payload });
    setUpload(payload);
    setPreview(result);
  });

  const doImport = () => run(async () => {
    const result = await api("/api/admin/daily-readings/import", {
      method: "POST",
      body: { ...upload, preview_token: preview.preview_token },
    });
    setPreview(null);
    setUpload(null);
    setFile(null);
    setFileInput((value) => value + 1);
    setMessage(`Imported ${result.total} readings: ${result.created} new, ${result.updated} updated.`);
    await load();
  });

  const add = (event) => {
    event.preventDefault();
    run(async () => {
      await api("/api/admin/daily-readings", { method: "POST", body: form });
      setForm(empty);
      setMessage("Reading added");
      await load();
    });
  };

  const update = (id, body, success) => run(async () => {
    await api(`/api/admin/daily-readings/${id}`, { method: "PATCH", body });
    if (editing?.id === id && body.hidden === undefined) setEditing(null);
    setMessage(success);
    await load();
  });

  const exportFile = (format) => run(async () => {
    const params = new URLSearchParams(queryString());
    params.set("format", format);
    download(await api(`/api/admin/daily-readings/export?${params}`));
    setMessage("Readings exported");
  });

  const readings = data?.readings || [];
  const pages = Math.max(1, Math.ceil(readings.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);

  return (
    <section className="card space-y-4 p-4" aria-labelledby="admin-daily-readings-title">
      <h2 id="admin-daily-readings-title" className="text-lg font-semibold">Daily Commit readings</h2>
      <p className="text-sm">
        Every member receives the same reading each day. Readings are chosen at random without repeating until all visible readings have been used. The day column is only a label. Verse text comes from the King James Version.
      </p>
      {data?.source === "builtin" && (
        <p className="rounded-xl bg-[var(--blue-50)] p-3 text-sm">
          There are no visible church readings. Daily Commit is using the built-in list of 366 references.
        </p>
      )}

      <div className="space-y-2">
        <h3 className="font-medium">Import readings</h3>
        <label htmlFor="daily-readings-file" className="block text-sm">Excel (.xlsx) or CSV file with columns day, reference, explanation</label>
        <input
          key={fileInput}
          id="daily-readings-file"
          type="file"
          accept=".xlsx,.csv"
          disabled={busy}
          className="block w-full text-sm"
          onChange={(event) => {
            setFile(event.target.files?.[0] || null);
            setPreview(null);
            setUpload(null);
          }}
        />
        <button type="button" className="btn-secondary min-h-11" disabled={!file || busy} onClick={showPreview}>Preview</button>
        {preview && (
          <div className="space-y-2 rounded-xl border p-3">
            <div role="status" aria-live="polite" className="text-sm">
              <p>{preview.total} rows read: {preview.valid} valid, {preview.errors.length} errors.</p>
              <p>{preview.created} new readings, {preview.updated} existing readings to update.</p>
              {preview.duplicates > 0 && <p>{preview.duplicates} repeated references in this file. The last row for each reference will be used.</p>}
            </div>
            {preview.errors.length > 0 && (
              <ul className="list-disc pl-5 text-sm text-[var(--danger)]">
                {preview.errors.map((item, index) => <li key={index}>Row {item.row}: {item.error}</li>)}
              </ul>
            )}
            {preview.rows.length > 0 && (
              <ul className="max-h-80 space-y-2 overflow-y-auto" aria-label="Import preview" tabIndex={0}>
                {preview.rows.map((row) => (
                  <li key={row.row} className="border-t pt-2 text-sm">
                    <p className="font-medium">{row.reference} · {row.action === "create" ? "New" : "Update"}{row.day ? ` · Day ${row.day}` : ""}</p>
                    <p className="scripture">{row.text}</p>
                    {row.explanation && <p className="whitespace-pre-wrap">{row.explanation}</p>}
                  </li>
                ))}
              </ul>
            )}
            {preview.errors.length > 0 && <p className="text-sm">Fix the errors and preview the file again before importing.</p>}
            <button type="button" className="btn-primary min-h-11" disabled={busy || preview.errors.length > 0 || !preview.valid} onClick={doImport}>Import</button>
          </div>
        )}
      </div>

      <details className="border-t pt-3">
        <summary className="min-h-11 cursor-pointer py-2 font-medium">Add a reading by hand</summary>
        <form onSubmit={add} className="mt-2 space-y-2">
          <ReadingFields prefix="new-daily-reading" value={form} onChange={setForm} />
          <button type="submit" className="btn-primary min-h-11" disabled={busy}>Add reading</button>
        </form>
      </details>

      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      <p role="status" aria-live="polite" className="text-sm">{message}</p>

      <div className="grid gap-3 border-t pt-3 sm:grid-cols-2">
        <div>
          <label htmlFor="daily-readings-search" className="mb-1 block text-sm font-medium">Search readings</label>
          <input id="daily-readings-search" type="search" className={inputClass} value={query} onChange={(e) => { setQuery(e.target.value); setPage(0); }} />
        </div>
        <div>
          <label htmlFor="daily-readings-usage" className="mb-1 block text-sm font-medium">Show</label>
          <select id="daily-readings-usage" className={inputClass} value={usage} onChange={(e) => { setUsage(e.target.value); setPage(0); }}>
            <option value="">All readings</option>
            <option value="used">Used in current cycle</option>
            <option value="unused">Unused in current cycle</option>
            <option value="hidden">Hidden</option>
          </select>
        </div>
      </div>

      {data && <p className="text-sm">{data.total} readings · {data.used} used or scheduled in the current cycle · {data.unused} unused</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-secondary min-h-11" disabled={busy || !data} onClick={() => exportFile("csv")}>Export CSV</button>
        <button type="button" className="btn-secondary min-h-11" disabled={busy || !data} onClick={() => exportFile("xlsx")}>Export Excel</button>
      </div>

      {!query.trim() && <p className="text-sm text-[var(--muted)]">Search to show matching readings.</p>}
      {query.trim() && !data && !error && <p role="status" className="text-sm">Loading readings…</p>}
      {query.trim() && data && !readings.length && <p className="text-sm">No readings found.</p>}

      {query.trim() && readings.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map((row) => (
        <article key={row.reading_key} className="space-y-2 rounded-xl border p-3">
          {editing && editing.id === row.id ? (
            <form className="space-y-2" onSubmit={(event) => {
              event.preventDefault();
              update(row.id, { day: editing.day, reference: editing.reference, explanation: editing.explanation }, "Reading saved");
            }}>
              <ReadingFields prefix={`edit-daily-reading-${row.id}`} value={editing} onChange={(value) => setEditing({ ...value, id: row.id })} />
              <div className="flex flex-wrap gap-2">
                <button type="submit" className="btn-primary min-h-11" disabled={busy}>Save reading</button>
                <button type="button" className="btn-secondary min-h-11" disabled={busy} onClick={() => setEditing(null)}>Cancel</button>
              </div>
            </form>
          ) : (
            <>
              <h3 className="font-medium">{row.reference}{row.day ? ` · Day ${row.day}` : ""}</h3>
              <p className="text-xs font-semibold">
                {row.used ? `Used in current cycle (${row.assigned_date})` : "Unused in current cycle"}
                {row.hidden ? " · Hidden" : ""}
                {row.builtin ? " · Built-in" : ""}
              </p>
              <p className="scripture text-sm">{row.text}</p>
              <p className="whitespace-pre-wrap break-words text-sm text-[var(--muted)]">
                {row.explanation_label && <strong className="mr-1">{row.explanation_label}:</strong>}
                {row.effective_explanation}
              </p>
              {!row.builtin && (
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn-secondary min-h-11" disabled={busy} aria-label={`Edit reading ${row.reference}`}
                    onClick={() => setEditing({ id: row.id, day: row.day, reference: row.reference, explanation: row.explanation })}>Edit</button>
                  <button type="button" className="btn-secondary min-h-11" disabled={busy} aria-label={`${row.hidden ? "Show" : "Hide"} reading ${row.reference}`}
                    onClick={() => update(row.id, { hidden: !row.hidden }, row.hidden ? "Reading restored" : "Reading hidden")}>
                    {row.hidden ? "Show" : "Hide"}
                  </button>
                </div>
              )}
            </>
          )}
        </article>
      ))}

      {query.trim() && pages > 1 && (
        <nav aria-label="Daily reading pages" className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn-secondary min-h-11" disabled={current === 0} onClick={() => setPage(current - 1)}>Previous</button>
          <span className="text-sm">Page {current + 1} of {pages}</span>
          <button type="button" className="btn-secondary min-h-11" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>Next</button>
        </nav>
      )}
    </section>
  );
}
