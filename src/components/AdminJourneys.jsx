import React, { useEffect, useRef, useState } from "react";
import { api, apiImportFile } from "../apiClient";
import { capital } from "../devotion";
import { saveBlob } from "./DevotionParts";

const FIELDS = [
  ["title", "Title"], ["reference", "KJV reference"], ["reflection", "Reflection", 4], ["prayer", "Prayer", 4],
  ["step", "Today's step", 2], ["journal_prompt", "Journal prompt (optional)", 2],
];

function ranges(days) {
  const out = [];
  for (const day of days) {
    const last = out[out.length - 1];
    if (last && last[1] === day - 1) last[1] = day;
    else out.push([day, day]);
  }
  return out.map(([a, b]) => (a === b ? a : `${a}-${b}`)).join(", ");
}

const counts = (j) => `${j.imported} of ${j.total_days} days imported${j.hidden ? `, ${j.hidden} hidden` : ""} · ${j.members_started} started, ${j.members_completed} completed`;

function Content({ item }) {
  return (
    <div className="space-y-1 break-words text-sm">
      <p className="text-[var(--muted)]">{[item.reference, capital(item.fruit), item.hidden && "Hidden"].filter(Boolean).join(" · ")}</p>
      {item.verse && <p className="italic">{item.verse}</p>}
      {FIELDS.slice(2).map(([name, label]) => item[name] && <p key={name} className="whitespace-pre-wrap"><span className="font-medium">{label.replace(" (optional)", "")}:</span> {item[name]}</p>)}
    </div>
  );
}

function Download({ base, run }) {
  const get = (format) => run(async () => {
    const file = await api(`${base}/template?format=${format}`, { action: true });
    saveBlob(new Blob([Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0))], { type: file.mime }), file.filename);
  });
  return (
    <div className="flex flex-wrap gap-2">
      <button type="button" className="btn-secondary" onClick={() => get("xlsx")}>Download Excel template</button>
      <button type="button" className="btn-secondary" onClick={() => get("csv")}>Download CSV template</button>
    </div>
  );
}

function useRun(setRejected) {
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (action) => {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      setMessage((await action()) || "");
    } catch (err) {
      setError(err.message);
      if (err.data?.errors && setRejected) setRejected(err.data.errors);
    } finally {
      setBusy(false);
    }
  };
  const notes = (
    <>
      <p role="status" className={message ? "text-sm" : "sr-only"}>{message}</p>
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
    </>
  );
  return { run, error, setError, busy, notes };
}

function ManageJourney({ summary, onChange, onClose }) {
  const base = `/api/admin/journeys/${summary.key}`;
  const [days, setDays] = useState(null);
  const [query, setQuery] = useState("");
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [rejected, setRejected] = useState([]);
  const [editing, setEditing] = useState(null);
  const [missingDay, setMissingDay] = useState("");
  const { run, error, setError, busy, notes } = useRun(setRejected);
  const heading = useRef(null);
  const editor = useRef(null);
  const returning = useRef(null);

  const load = async (q = query) => {
    const data = await api(`${base}?q=${encodeURIComponent(q.trim())}`);
    setDays(data.days);
    onChange(data.journey);
    return data.days;
  };
  useEffect(() => {
    heading.current?.focus();
    load("").catch((err) => setError(err.message));
  }, []);
  const editingDay = editing?.day;
  useEffect(() => {
    if (editingDay) editor.current?.focus();
    else if (returning.current) {
      (document.getElementById(`journey-edit-${returning.current}`) || heading.current)?.focus();
      returning.current = null;
    }
  }, [editingDay]);

  const post = async (action, body) => {
    onChange((await api(`${base}/${action}`, { method: "POST", body })).journey);
    await load();
  };
  const edit = (item) => { returning.current = item.day; setError(""); setEditing({ ...item }); };

  if (editing) {
    return (
      <section className="card space-y-3 p-4" aria-labelledby="admin-day-title">
        <h3 id="admin-day-title" ref={editor} tabIndex={-1} className="text-lg font-semibold">{summary.name}, day {editing.day}</h3>
        <form className="space-y-3" onSubmit={(event) => {
          event.preventDefault();
          run(async () => {
            await post("edit", { day: editing.day, ...Object.fromEntries(FIELDS.map(([name]) => [name, editing[name] || ""])) });
            setEditing(null);
            return `Day ${editing.day} saved.`;
          });
        }}>
          {FIELDS.map(([name, label, rows]) => {
            const Tag = rows ? "textarea" : "input";
            return (
              <div key={name}>
                <label htmlFor={`day-field-${name}`} className="block text-sm font-medium">{label}</label>
                <Tag id={`day-field-${name}`} rows={rows} required={name !== "journal_prompt"} className={rows ? "w-full rounded-xl border p-3" : "min-h-11 w-full rounded-xl border px-3"}
                  value={editing[name] || ""} onChange={(event) => setEditing({ ...editing, [name]: event.target.value })} />
              </div>
            );
          })}
          {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn-primary" disabled={busy}>Save day</button>
            <button type="button" className="btn-secondary" onClick={() => { setEditing(null); setError(""); }}>Cancel</button>
          </div>
        </form>
      </section>
    );
  }

  const toAdd = summary.missing.includes(Number(missingDay)) ? Number(missingDay) : summary.missing[0];
  return (
    <section aria-labelledby="admin-journey-title" className="card space-y-4 p-4">
      <button type="button" className="btn-secondary" onClick={onClose}>Back to journeys</button>
      <h3 id="admin-journey-title" ref={heading} tabIndex={-1} className="text-lg font-semibold">{summary.name}</h3>
      {notes}

      <div className="space-y-1">
        <button type="button" role="switch" aria-checked={summary.enabled} aria-label="Enabled" className={summary.enabled ? "btn-primary" : "btn-secondary"}
          onClick={() => run(async () => { await post("enabled", { enabled: !summary.enabled }); return `${summary.name} is ${summary.enabled ? "off" : "on"}.`; })}>
          Enabled: {summary.enabled ? "On" : "Off"}
        </button>
        <p className="text-sm">{summary.live ? "Members can see this journey. Switch it off to hide it." : summary.enabled ? "Hidden from members until at least one day is available." : "Hidden from members. Their progress is kept."}</p>
      </div>

      <div className="space-y-1 text-sm">
        <h4 className="text-base font-medium">Days</h4>
        <p>{summary.imported} of {summary.total_days} days imported. {summary.hidden} hidden.</p>
        <p>{summary.missing.length ? `Missing days (${summary.missing.length}): ${ranges(summary.missing)}. Members wait at a missing or hidden day until it is available.` : "No missing days."}</p>
        <p>Members who started: {summary.members_started}. Members who completed: {summary.members_completed}.</p>
      </div>

      <div className="space-y-2">
        <h4 className="font-medium">Import</h4>
        <p className="break-words text-sm">Columns: {summary.import_columns.join(", ")}. Use <strong>{summary.key}</strong> in the journey column. Give a KJV reference such as John 3:16; the verse text comes from the app. {summary.kind === "fruit" ? "Each fruit has seven days, as listed in the template." : "Leave fruit empty."} journal_prompt is optional. Template rows you leave blank are skipped. Excel or CSV, up to {Math.round(summary.import_max_bytes / 1048576)} MB.</p>
        <Download base={base} run={run} />
        <label htmlFor="journey-import-file" className="block text-sm font-medium">File to import</label>
        <input id="journey-import-file" type="file" accept=".xlsx,.csv" className="block min-h-11 w-full text-sm"
          onChange={(event) => { setFile(event.target.files?.[0] || null); setPreview(null); setRejected([]); }} />
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-secondary" disabled={!file || busy} onClick={() => run(async () => {
            setPreview(null);
            setRejected([]);
            const data = await apiImportFile(`${base}/preview`, file);
            setPreview(data);
            setRejected(data.errors);
            return data.summary;
          })}>Preview</button>
          <button type="button" className="btn-primary" disabled={!preview?.count || busy} onClick={() => run(async () => {
            const data = await apiImportFile(`${base}/import`, file);
            onChange(data.journey);
            setPreview(null);
            setRejected(data.errors);
            await load();
            return `Imported ${data.imported}: ${data.summary}.`;
          })}>{preview?.count ? `Import ${preview.count} valid ${preview.count === 1 ? "row" : "rows"}` : "Import"}</button>
        </div>
        {rejected.length > 0 && (
          <div>
            <h5 className="font-medium text-[var(--danger)]">Rejected rows</h5>
            <ul className="list-disc pl-5 text-sm text-[var(--danger)]">{rejected.map((item, i) => <li key={i}>Row {item.row}: {item.error}</li>)}</ul>
          </div>
        )}
        {preview && (
          <div className="space-y-2">
            <p className="text-sm">{preview.rows_read ? `Rows read: ${preview.rows_read}. ${preview.summary}.` : "No filled rows were found in this file."}</p>
            {preview.preview.map((item) => <article key={item.line} className="rounded-xl border p-3"><p className="font-medium">Day {item.day}: {item.title}</p><Content item={item} /></article>)}
          </div>
        )}
      </div>

      {toAdd && (
        <div className="space-y-2">
          <label htmlFor="journey-add" className="block font-medium">Add a missing day</label>
          <select id="journey-add" className="min-h-11 w-full rounded-xl border px-3" value={toAdd} onChange={(event) => setMissingDay(event.target.value)}>
            {summary.missing.map((day) => <option key={day} value={day}>Day {day}</option>)}
          </select>
          <button type="button" className="btn-secondary" onClick={() => edit({ day: toAdd })}>Add day {toAdd}</button>
        </div>
      )}

      {summary.imported > 0 && (
        <div className="space-y-2">
          <h4 className="font-medium">Imported days</h4>
          <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); run(async () => `${(await load()).length} found`); }}>
            <label htmlFor="journey-search" className="block text-sm font-medium">Search days</label>
            <input id="journey-search" type="search" className="min-h-11 w-full rounded-xl border px-3" value={query} onChange={(event) => setQuery(event.target.value)} />
            <button type="submit" className="btn-secondary" disabled={busy}>Find days</button>
          </form>
          {days?.length === 0 && <p className="text-sm">No days found.</p>}
          {days?.map((item) => (
            <article key={item.day} className="space-y-2 rounded-xl border p-3">
              <h5 className="font-medium">Day {item.day}: {item.title}</h5>
              <Content item={item} />
              <div className="flex flex-wrap gap-2">
                <button id={`journey-edit-${item.day}`} type="button" className="btn-secondary" aria-label={`Edit day ${item.day}`} onClick={() => edit(item)}>Edit</button>
                <button type="button" className="btn-secondary" aria-label={`${item.hidden ? "Show" : "Hide"} day ${item.day}`}
                  onClick={() => run(async () => { await post("hide", { day: item.day, hidden: !item.hidden }); return `Day ${item.day} is ${item.hidden ? "shown" : "hidden"}.`; })}>
                  {item.hidden ? "Show" : "Hide"}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

export default function AdminJourneys() {
  const [journeys, setJourneys] = useState([]);
  const [open, setOpen] = useState("");
  const { run, error, setError, notes } = useRun();
  const list = useRef(null);
  const last = useRef("");

  useEffect(() => {
    api("/api/admin/journeys").then((data) => setJourneys(data.journeys || [])).catch((err) => setError(err.message));
  }, []);
  useEffect(() => {
    if (!open && last.current) list.current?.querySelector(`[data-journey="${last.current}"]`)?.focus();
  }, [open]);

  const current = journeys.find((item) => item.key === open);
  return (
    <section aria-labelledby="admin-journeys-title" className="space-y-2">
      <h2 id="admin-journeys-title" className="text-lg font-medium">Journeys</h2>
      {current
        ? <ManageJourney key={open} summary={current} onClose={() => setOpen("")} onChange={(next) => setJourneys((all) => all.map((item) => (item.key === next.key ? next : item)))} />
        : (
          <>
            {notes}
            {!journeys.length && !error && <p className="text-sm">Loading...</p>}
            <ul ref={list} role="list" className="space-y-2">
              {journeys.map((item) => (
                <li key={item.key} className="card space-y-2 p-4">
                  <div>
                    <h3 className="font-medium">{item.name}</h3>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <span className="rounded-full bg-[var(--blue-50)] px-3 py-1 text-sm">{item.live ? "Visible to members" : "Hidden from members"}</span>
                      <span className="rounded-full bg-[var(--blue-50)] px-3 py-1 text-sm">{item.imported} of {item.total_days} days imported</span>
                      {item.hidden > 0 && <span className="rounded-full bg-[var(--blue-50)] px-3 py-1 text-sm">{item.hidden} hidden</span>}
                      <span className="rounded-full bg-[var(--blue-50)] px-3 py-1 text-sm">{item.members_started} started</span>
                      <span className="rounded-full bg-[var(--blue-50)] px-3 py-1 text-sm">{item.members_completed} completed</span>
                    </div>
                  </div>
                  <button type="button" data-journey={item.key} className="btn-primary" aria-label={`Manage ${item.name}`} onClick={() => { last.current = item.key; setOpen(item.key); }}>Manage and import</button>
                  <button type="button" className="btn-secondary ml-2" aria-label={`Download Excel template for ${item.name}`} onClick={() => run(async () => {
                    const file = await api(`/api/admin/journeys/${item.key}/template?format=xlsx`, { action: true });
                    saveBlob(new Blob([Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0))], { type: file.mime }), file.filename);
                  })}>Excel template</button>
                </li>
              ))}
            </ul>
          </>
        )}
    </section>
  );
}
