import React, { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../apiClient";
import { useAuth } from "../context/AuthContext";
import { JOURNAL_TITLE_MAX, matchesWords, newestFirst } from "../devotion";
import { changeJournal, loadJournal, searchJournal } from "../offline/devotion";
import { BackLink, INPUT, saveBlob, SyncNotices, TextBox, useHeading } from "../components/DevotionParts";
import { PremiumNote } from "../components/JourneyExtras";

const H1 = "text-xl font-semibold text-[var(--blue-900)]";
const H3 = "font-semibold text-[var(--blue-900)]";
const longDate = (date) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const linkLabel = (entry) => (entry.journey_key ? `${entry.journey_name || "Journey"}, day ${entry.journey_day}` : "");
const nameOf = (entry) => entry.title || longDate(entry.date);

function EntryBody({ entry, level: Heading = "h3" }) {
  return (
    <>
      <Heading className={`${H3} break-words`}>{nameOf(entry)}</Heading>
      {(entry.title || entry.journey_key) && <p className="text-sm text-[var(--muted)]">{[entry.title && longDate(entry.date), linkLabel(entry)].filter(Boolean).join(" · ")}</p>}
      <p className="mt-2 whitespace-pre-wrap break-words leading-relaxed">{entry.text}</p>
    </>
  );
}

function Editor({ journal, entry, onSave, onCancel }) {
  const [form, setForm] = useState({
    title: entry?.title || "", text: entry?.text || "", date: entry?.date || journal.today,
    journey_key: entry?.journey_key || "", journey_day: entry?.journey_day || "",
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const heading = useHeading("editor");
  const set = (change) => setForm((current) => ({ ...current, ...change }));
  const links = [...journal.links];
  if (entry?.journey_key && !links.some((item) => item.key === entry.journey_key)) links.push({ key: entry.journey_key, name: entry.journey_name, up_to: entry.journey_day });
  const link = links.find((item) => item.key === form.journey_key);

  const submit = async (event) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onSave({
        ...(entry ? { id: entry.id } : {}), title: form.title.trim(), text: form.text.trim(), date: form.date || journal.today,
        journey_key: form.journey_key || null, journey_day: form.journey_key ? Number(form.journey_day) : null,
      });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <form className="card space-y-3 p-4" onSubmit={submit} aria-labelledby="journal-editor">
      <h2 id="journal-editor" ref={heading} tabIndex={-1} className="text-lg font-semibold text-[var(--blue-900)]">{entry ? "Edit entry" : "New entry"}</h2>
      <div>
        <label htmlFor="journal-title" className="block text-sm font-medium">Title (optional)</label>
        <input id="journal-title" className={INPUT} maxLength={JOURNAL_TITLE_MAX} value={form.title} onChange={(event) => set({ title: event.target.value })} />
      </div>
      <TextBox id="journal-text" label="Entry" rows={8} value={form.text} onChange={(text) => set({ text })} />
      <div>
        <label htmlFor="journal-date" className="block text-sm font-medium">Date</label>
        <input id="journal-date" type="date" required max={journal.today} className={INPUT} value={form.date} onChange={(event) => set({ date: event.target.value })} />
      </div>
      {links.length > 0 && (
        <div>
          <label htmlFor="journal-journey" className="block text-sm font-medium">Journey (optional)</label>
          <select id="journal-journey" className={INPUT} value={form.journey_key} onChange={(event) => {
            const next = links.find((item) => item.key === event.target.value);
            set({ journey_key: next?.key || "", journey_day: next?.up_to || "" });
          }}>
            <option value="">No journey</option>
            {links.map((item) => <option key={item.key} value={item.key}>{item.name}</option>)}
          </select>
        </div>
      )}
      {link && (
        <div>
          <label htmlFor="journal-day" className="block text-sm font-medium">Journey day</label>
          <select id="journal-day" className={INPUT} value={form.journey_day} onChange={(event) => set({ journey_day: Number(event.target.value) })}>
            {Array.from({ length: link.up_to }, (_, i) => <option key={i + 1} value={i + 1}>Day {i + 1}</option>)}
          </select>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn-primary" aria-disabled={busy}>{busy ? "Saving..." : "Save entry"}</button>
        <button type="button" className="btn-secondary" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function ConfirmDelete({ entry, onConfirm, onCancel }) {
  const cancel = useRef(null);
  const confirm = useRef(null);
  useEffect(() => { cancel.current?.focus(); }, []);
  const keys = (event) => {
    if (event.key === "Escape") onCancel();
    if (event.key === "Tab") {
      event.preventDefault();
      (document.activeElement === cancel.current ? confirm : cancel).current?.focus();
    }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div role="alertdialog" aria-modal="true" aria-labelledby="delete-entry-title" aria-describedby="delete-entry-text" className="card w-full max-w-md space-y-3 p-4" onKeyDown={keys}>
        <h2 id="delete-entry-title" className="text-lg font-semibold">Delete this entry?</h2>
        <p id="delete-entry-text" className="break-words text-sm">"{nameOf(entry)}" will be removed from your journal. This cannot be undone.</p>
        <div className="flex flex-wrap gap-2">
          <button ref={cancel} type="button" className="btn-secondary" onClick={onCancel}>Keep it</button>
          <button ref={confirm} type="button" className="btn-primary" onClick={onConfirm}>Delete entry</button>
        </div>
      </div>
    </div>
  );
}

function Backup({ onPrint, onMessage }) {
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState("");
  const get = async (format) => {
    setError("");
    try {
      const data = await api(`/api/devotion/backup?format=${format}`, { action: true });
      if (format === "print") onPrint(data.entries);
      else {
        saveBlob(new Blob([data.text], { type: `${data.mime};charset=utf-8` }), data.filename);
        onMessage(`Your backup ${data.filename} is ready.`);
      }
    } catch (err) {
      if (err.status === 403) setLocked(true);
      else setError(err.message);
    }
  };
  return (
    <section className="card space-y-2 p-4" aria-labelledby="journal-backup">
      <h2 id="journal-backup" className={H3}>Back up my journal</h2>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-secondary" onClick={() => get("text")}>Download as text</button>
        <button type="button" className="btn-secondary" onClick={() => get("json")}>Download as JSON</button>
        <button type="button" className="btn-secondary" onClick={() => get("print")}>Printable page</button>
      </div>
      {locked && <PremiumNote what="Journal backup and printing are" />}
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
    </section>
  );
}

function PrintView({ entries, onClose }) {
  const heading = useHeading("print");
  useEffect(() => {
    document.body.classList.add("printing-journal");
    return () => document.body.classList.remove("printing-journal");
  }, []);
  return (
    <div className="journal-print space-y-4">
      <div className="journal-print-tools flex flex-wrap gap-2">
        <button type="button" className="btn-secondary" onClick={onClose}>Back to My Journal</button>
        <button type="button" className="btn-primary" onClick={() => window.print()}>Print</button>
      </div>
      <h1 ref={heading} tabIndex={-1} className={H1}>My Journal</h1>
      {!entries.length && <p>Your journal is empty.</p>}
      {entries.map((entry) => <article key={entry.id} className="border-t pt-3"><EntryBody entry={entry} level="h2" /></article>)}
    </div>
  );
}

export default function JournalPage() {
  const { user } = useAuth();
  const uid = user?.uid;
  const [journal, setJournal] = useState(null);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState(null);
  const [editing, setEditing] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [printing, setPrinting] = useState(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const heading = useHeading("journal");
  const returnTo = useRef(null);
  const opener = useRef(null);
  const [refocus, setRefocus] = useState(0);

  const load = useCallback(() => loadJournal(uid).then((data) => { setJournal(data); setError(""); }).catch((err) => setError(err.message)), [uid]);
  useEffect(() => {
    if (!uid) return undefined;
    load();
    window.addEventListener("ccc-devotion-synced", load);
    return () => window.removeEventListener("ccc-devotion-synced", load);
  }, [uid, load]);
  useEffect(() => {
    if (!refocus) return;
    const target = document.getElementById(returnTo.current || "") || document.getElementById("journal-new") || heading.current;
    target?.focus();
  }, [refocus, heading]);
  const focusLater = (id) => { returnTo.current = id; setRefocus((n) => n + 1); };

  const options = { today: journal?.today, links: journal?.links };

  const save = async (fields) => {
    const entry = await changeJournal(uid, fields.id ? "edit" : "create", fields, options);
    const replace = (list) => [entry, ...list.filter((item) => item.id !== entry.id)].sort(newestFirst);
    setJournal((current) => ({ ...current, entries: replace(current.entries) }));
    if (fields.id) setFound((current) => current && { ...current, entries: replace(current.entries).filter((item) => matchesWords(item, current.q)) });
    else { setFound(null); setQuery(""); }
    setEditing(null);
    setMessage("Entry saved.");
    focusLater(`edit-${entry.id}`);
  };

  const remove = async () => {
    const { id } = removing;
    setRemoving(null);
    setError("");
    try {
      await changeJournal(uid, "delete", { id }, options);
      const drop = (current) => current && { ...current, entries: current.entries.filter((item) => item.id !== id) };
      setJournal(drop);
      setFound(drop);
      setMessage("Entry deleted.");
      focusLater("journal-new");
    } catch (err) {
      setError(err.message);
      focusLater(`delete-${id}`);
    }
  };

  const search = async (event) => {
    event.preventDefault();
    setError("");
    setMessage("");
    const q = query.trim();
    if (!q) { setFound(null); return; }
    try {
      const { entries } = await searchJournal(uid, q, journal);
      setFound({ q, entries });
      setMessage(`${entries.length} ${entries.length === 1 ? "entry" : "entries"} found.`);
    } catch (err) {
      setError(err.message);
    }
  };

  if (printing) return <div className="mx-auto w-full max-w-[720px] px-4 pb-8"><PrintView entries={printing} onClose={() => { setPrinting(null); focusLater(null); }} /></div>;
  const shown = found ? found.entries : journal?.entries || [];

  return (
    <div className="mx-auto w-full max-w-[720px] space-y-4 px-4 pb-8">
      <BackLink />
      <div>
        <h1 ref={heading} tabIndex={-1} className={H1}>My Journal</h1>
        <p className="text-sm text-[var(--muted)]">Private to you. Only you can read your entries.</p>
      </div>
      <SyncNotices uid={uid} journal />
      <p role="status" className={message ? "text-sm" : "sr-only"}>{message}</p>
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      {!journal && !error && <p>Loading...</p>}
      {journal && editing && (
        <Editor journal={journal} entry={editing.entry} onSave={save} onCancel={() => { setEditing(null); focusLater(opener.current); }} />
      )}
      {journal && !editing && (
        <>
          <button id="journal-new" type="button" className="btn-primary" onClick={() => { opener.current = "journal-new"; setMessage(""); setEditing({ entry: null }); }}>New entry</button>
          {(journal.entries.length > 0 || found) && (
            <form role="search" aria-label="My Journal" className="space-y-2" onSubmit={search}>
              <label htmlFor="journal-search" className="block text-sm font-medium">Search my journal</label>
              <input id="journal-search" type="search" maxLength={200} className={INPUT} value={query} onChange={(event) => { setQuery(event.target.value); if (!event.target.value) { setFound(null); setMessage(""); } }} />
              <div className="flex flex-wrap gap-2">
                <button type="submit" className="btn-secondary">Search journal</button>
                {found && <button type="button" className="btn-secondary" onClick={() => { setFound(null); setQuery(""); setMessage(""); focusLater("journal-search"); }}>Show all entries</button>}
              </div>
            </form>
          )}
          <section aria-labelledby="journal-list" className="space-y-3">
            <h2 id="journal-list" className="text-lg font-semibold text-[var(--blue-900)]">{found ? "Search results" : "Entries"}</h2>
            {!shown.length && <p className="text-sm text-[var(--muted)]">{found ? "No entries match those words." : "Your journal is empty. Write your first entry whenever you are ready."}</p>}
            <ul role="list" className="space-y-3">
              {shown.map((entry) => (
                <li key={entry.id}>
                  <article className="card p-4">
                    <EntryBody entry={entry} />
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button id={`edit-${entry.id}`} type="button" className="btn-secondary" aria-label={`Edit ${nameOf(entry)}`} onClick={() => { opener.current = `edit-${entry.id}`; setMessage(""); setEditing({ entry }); }}>Edit</button>
                      <button id={`delete-${entry.id}`} type="button" className="btn-secondary" aria-label={`Delete ${nameOf(entry)}`} onClick={() => { setMessage(""); setRemoving(entry); }}>Delete</button>
                    </div>
                  </article>
                </li>
              ))}
            </ul>
          </section>
          <Backup onPrint={setPrinting} onMessage={setMessage} />
        </>
      )}
      {removing && <ConfirmDelete entry={removing} onConfirm={remove} onCancel={() => { focusLater(`delete-${removing.id}`); setRemoving(null); }} />}
    </div>
  );
}
