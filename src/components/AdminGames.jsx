import React, { useEffect, useRef, useState } from "react";
import { api, apiImportFile } from "../apiClient";

const INPUT = "min-h-11 w-full rounded-xl border px-3";
const LABELS = {
  difficulty: "Difficulty (1 to 10)", topic: "Topic", answer: "Answer", reference: "Reference", blank_word: "Blank word",
  clue1: "Clue 1 (hardest)", clue2: "Clue 2", clue3: "Clue 3", clue4: "Clue 4 (easiest)",
  wrong1: "Wrong option 1", wrong2: "Wrong option 2", wrong3: "Wrong option 3",
};

function download(file) {
  const bytes = Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: file.mime }));
  const link = document.createElement("a");
  link.href = url;
  link.download = file.filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Content({ item }) {
  const { payload } = item;
  if (payload.ordered) {
    return (
      <div className="space-y-1 break-words text-sm">
        <p className="text-[var(--muted)]">{[payload.reference || item.topic, `difficulty ${item.difficulty}`, `${payload.options.length} ${payload.reference ? "parts" : "items"}`, item.pool && (item.pool === "offline" ? "offline pool" : "server only"), item.active === false && "hidden"].filter(Boolean).join(" · ")}</p>
        {!payload.reference && <p className="font-semibold">{payload.prompt}</p>}
        <p className="font-medium">Correct order</p>
        <ol className="list-decimal pl-5">{payload.options.map((text, i) => <li key={i}>{text}</li>)}</ol>
      </div>
    );
  }
  const [answer, ...wrong] = payload.options;
  return (
    <div className="space-y-1 text-sm">
      <p className="text-[var(--muted)]">{[payload.reference || item.topic, `difficulty ${item.difficulty}`, item.pool && (item.pool === "offline" ? "offline pool" : "server only"), item.active === false && "hidden"].filter(Boolean).join(" · ")}</p>
      {payload.clues
        ? <ol className="list-decimal pl-5">{payload.clues.map((clue, i) => <li key={i}>{clue}</li>)}</ol>
        : <p>{payload.prompt}</p>}
      <p className="font-semibold">Answer: {answer}</p>
      <p>Wrong options: {wrong.join(", ")}</p>
    </div>
  );
}

function Errors({ errors }) {
  if (!errors?.length) return null;
  return (
    <div>
      <h5 className="font-medium text-[var(--danger)]">Rejected rows</h5>
      <ul className="list-disc pl-5 text-sm text-[var(--danger)]">{errors.map((error, i) => <li key={i}>Row {error.row}: {error.error}</li>)}</ul>
    </div>
  );
}

function ManageGame({ summary, onChange, onClose }) {
  const base = `/api/admin/engine/${summary.key}`;
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [rejected, setRejected] = useState([]);
  const [query, setQuery] = useState({ q: "", difficulty: "" });
  const [found, setFound] = useState(null);
  const [editing, setEditing] = useState(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const heading = useRef(null);
  const search = new URLSearchParams(Object.entries(query).filter(([, value]) => value.trim())).toString();

  useEffect(() => {
    heading.current?.focus();
    api(base).then((data) => onChange(data.game)).catch((err) => setError(err.message));
  }, []);

  const run = async (action) => {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      setMessage((await action()) || "");
    } catch (err) {
      setError(err.message);
      if (err.data?.errors) setRejected(err.data.errors);
    } finally {
      setBusy(false);
    }
  };
  const post = async (action, body) => {
    const data = await api(`${base}/${action}`, { method: "POST", body });
    onChange(data.game);
    if (data.item) setFound((list) => list?.map((item) => (item.id === data.item.id ? data.item : item)));
  };
  const find = async () => {
    const data = await api(`${base}?${search}`);
    setFound(data.items);
    return `${data.items.length} found${data.items.length === 50 ? " (first 50 shown)" : ""}`;
  };

  return (
    <section aria-labelledby="admin-game-title" className="card space-y-4 p-4">
      <button type="button" className="btn-secondary" onClick={onClose}>Back to games</button>
      <h3 id="admin-game-title" ref={heading} tabIndex={-1} className="text-lg font-semibold">{summary.name}</h3>
      <p role="status" className="text-sm">{message}</p>
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}

      <div className="space-y-1">
        <button type="button" role="switch" aria-checked={summary.enabled} aria-label="Enabled" className={summary.enabled ? "btn-primary" : "btn-secondary"}
          onClick={() => run(async () => { await post("enabled", { enabled: !summary.enabled }); return `${summary.name} is ${summary.enabled ? "off" : "on"}.`; })}>
          Enabled: {summary.enabled ? "On" : "Off"}
        </button>
        <p className="text-sm">{summary.live ? "Members can see this game." : "Hidden from members. Turn this on and have at least one live item to show it."}</p>
      </div>

      <div className="space-y-2">
        <h4 className="font-medium">Live items per difficulty ({summary.total} total)</h4>
        <dl className="grid grid-cols-5 gap-2 text-center text-sm">
          {summary.by_difficulty.map((row) => (
            <div key={row.difficulty} className="rounded-xl border p-2"><dt><span className="sr-only">Difficulty </span>{row.difficulty}</dt><dd className="font-semibold">{row.count}<span className="sr-only"> items</span></dd></div>
          ))}
        </dl>
        <p className="text-sm">Offline share: {summary.offline_share}%. {summary.offline_items} items are in the offline pool and {summary.server_items} are server only.</p>
      </div>

      <div className="space-y-2">
        <h4 className="font-medium">Import</h4>
        <p className="text-sm">Columns: {summary.import_columns.join(", ")}. Excel or CSV, up to {Math.round(summary.import_max_bytes / 1048576)} MB.</p>
        {summary.import_note && <p className="text-sm">{summary.import_note}</p>}
        {summary.key === "fill_blank" && <p className="text-sm">Give one verse per row, such as John 3:16. The verse text comes from the KJV in the app, and the book becomes the topic.</p>}
        <div className="flex flex-wrap gap-2">
          {[["xlsx", "Excel"], ["csv", "CSV"]].map(([format, label]) => (
            <button key={format} type="button" className="btn-secondary" onClick={() => run(async () => download(await api(`${base}/template?format=${format}`, { action: true })))}>Download {label} template</button>
          ))}
        </div>
        <label htmlFor="game-import-file" className="block text-sm font-medium">File to import</label>
        <input id="game-import-file" type="file" accept=".xlsx,.csv" className="block min-h-11 w-full text-sm"
          onChange={(event) => { setFile(event.target.files?.[0] || null); setPreview(null); setRejected([]); }} />
        <button type="button" className="btn-secondary" disabled={!file || busy} onClick={() => run(async () => {
          setPreview(null);
          setRejected([]);
          const data = await apiImportFile(`${base}/preview`, file);
          setPreview(data);
          setRejected(data.errors);
          return data.summary;
        })}>Preview import</button>
        <Errors errors={rejected} />
        {preview && (
          <div className="space-y-2">
            <p className="text-sm">Rows read: {preview.rows_read}. {preview.summary}.</p>
            {preview.preview.map((item) => <article key={item.line} className="rounded-xl border p-3"><p className="text-sm font-medium">Row {item.line}</p><Content item={item} /></article>)}
            {preview.count > preview.preview.length && <p className="text-sm">Showing the first {preview.preview.length} of {preview.count} rows.</p>}
            {preview.count > 0 && (
              <button type="button" className="btn-primary" disabled={busy} onClick={() => run(async () => {
                const data = await apiImportFile(`${base}/import`, file);
                onChange(data.game);
                setPreview(null);
                setRejected(data.errors);
                if (found && search) await find();
                return `Imported ${data.imported}: ${data.summary}.`;
              })}>Import {preview.count} valid {preview.count === 1 ? "row" : "rows"}</button>
            )}
          </div>
        )}
      </div>

      <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); setEditing(null); run(find); }}>
        <h4 className="font-medium">Find items</h4>
        <label htmlFor="game-search" className="block text-sm font-medium">Search {summary.name}</label>
        <input id="game-search" type="search" className={INPUT} value={query.q} onChange={(event) => setQuery({ ...query, q: event.target.value })} />
        <label htmlFor="game-filter" className="block text-sm font-medium">Difficulty</label>
        <select id="game-filter" className={INPUT} value={query.difficulty} onChange={(event) => setQuery({ ...query, difficulty: event.target.value })}>
          <option value="">Any difficulty</option>
          {summary.by_difficulty.map((row) => <option key={row.difficulty} value={row.difficulty}>{row.difficulty}</option>)}
        </select>
        <button type="submit" className="btn-secondary" disabled={!search || busy}>Search items</button>
      </form>

      {found?.map((item) => {
        const name = item.payload.ordered ? (item.payload.reference || `${item.payload.prompt} ${item.payload.options[0]}`) : [item.payload.reference, item.payload.options[0]].filter(Boolean).join(" ");
        return (
          <article key={item.id} className="space-y-2 rounded-xl border p-3">
            {editing?.id === item.id ? (
              <form className="space-y-2" onSubmit={(event) => {
                event.preventDefault();
                run(async () => { await post("edit", { id: item.id, fields: editing.fields }); setEditing(null); return "Saved"; });
              }}>
                {summary.import_columns.map((column, i) => {
                  const id = `game-edit-${column}`;
                  const Tag = column.startsWith("clue") || column === "instruction" ? "textarea" : "input";
                  return (
                    <div key={column}>
                      <label htmlFor={id} className="block text-sm font-medium">{LABELS[column] || summary.labels?.[column] || column}</label>
                      <Tag id={id} required={!summary.optional_columns?.includes(column)} autoFocus={i === 0} className={`${INPUT} ${Tag === "textarea" ? "p-3" : ""}`} inputMode={column === "difficulty" || column === "parts" ? "numeric" : undefined}
                        value={editing.fields[column] ?? ""} onChange={(event) => setEditing({ ...editing, fields: { ...editing.fields, [column]: event.target.value } })} />
                    </div>
                  );
                })}
                {error && <p className="text-sm text-[var(--danger)]" aria-hidden="true">{error}</p>}
                <div className="flex flex-wrap gap-2">
                  <button type="submit" className="btn-primary" disabled={busy}>Save item</button>
                  <button type="button" className="btn-secondary" onClick={() => { setEditing(null); setError(""); }}>Cancel</button>
                </div>
              </form>
            ) : (
              <>
                <Content item={item} />
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn-secondary" aria-label={`Edit ${name}`} onClick={() => { setError(""); setEditing({ id: item.id, fields: item.fields }); }}>Edit</button>
                  <button type="button" className="btn-secondary" aria-label={`${item.active ? "Hide" : "Restore"} ${name}`}
                    onClick={() => run(async () => { await post(item.active ? "hide" : "restore", { id: item.id }); return item.active ? "Hidden. You can restore it for 30 days." : "Restored"; })}>
                    {item.active ? "Hide" : "Restore"}
                  </button>
                </div>
              </>
            )}
          </article>
        );
      })}
    </section>
  );
}

export default function AdminGames({ games, setGames }) {
  const [open, setOpen] = useState("");
  const [error, setError] = useState("");
  const list = useRef(null);
  const last = useRef("");

  useEffect(() => {
    api("/api/admin/engine").then((data) => setGames(data.games || [])).catch((err) => setError(err.message));
  }, []);
  useEffect(() => {
    if (!open && last.current) list.current?.querySelector(`[data-game="${last.current}"]`)?.focus();
  }, [open]);

  const current = games.find((game) => game.key === open);
  return (
    <section aria-labelledby="admin-games-title" className="space-y-2">
      <h2 id="admin-games-title" className="font-medium">Games</h2>
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      {current
        ? <ManageGame key={open} summary={current} onClose={() => setOpen("")} onChange={(next) => setGames((all) => all.map((game) => (game.key === next.key ? next : game)))} />
        : (
          <ul ref={list} className="space-y-2">
            {games.map((game) => (
              <li key={game.key}>
                <button type="button" data-game={game.key} className="card block min-h-11 w-full p-4 text-left" onClick={() => { last.current = game.key; setOpen(game.key); }}>
                  <span className="block font-medium">{game.name}</span>
                  <span className="block text-sm text-[var(--muted)]">{game.enabled ? "Enabled" : "Off"} · {game.total} live {game.total === 1 ? "item" : "items"}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
    </section>
  );
}
