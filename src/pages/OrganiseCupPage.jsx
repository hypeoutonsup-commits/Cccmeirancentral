import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../apiClient";
import { auth } from "../firebase/config";
import { useAuth } from "../context/AuthContext";

function lagosToIso(value) {
  if (!value) return "";
  return new Date(`${value}:00+01:00`).toISOString();
}

function downloadFile(file) {
  const bytes = Uint8Array.from(atob(file.data), (char) => char.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: file.mime }));
  const link = document.createElement("a");
  link.href = url;
  link.download = file.filename;
  link.click();
  URL.revokeObjectURL(url);
}

async function uploadFile(path, file) {
  const token = await auth.currentUser.getIdToken();
  const body = new FormData();
  body.append("file", file, file.name);
  const response = await fetch(path, { method: "POST", headers: { authorization: `Bearer ${token}` }, body });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || data.errors?.[0] || "This file could not be read");
    error.data = data;
    throw error;
  }
  return data;
}

const STEPS = ["Game", "Details", "Who can join", "Questions", "Review and publish"];

export default function OrganiseCupPage() {
  const { me } = useAuth();
  const [cups, setCups] = useState([]);
  const [options, setOptions] = useState({ games: [], teams: [], can_create: false });
  const [step, setStep] = useState(0);
  const [cup, setCup] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [form, setForm] = useState({
    game_type: "trivia",
    title: "",
    description: "",
    prize_text: "",
    starts_at: "",
    ends_at: "",
    question_count: "10",
    seconds_per_question: "15",
    attempts_allowed: "1",
    join_rule: "all",
    join_team_id: "",
  });
  const [preview, setPreview] = useState(null);
  const [file, setFile] = useState(null);
  const [results, setResults] = useState(null);
  const [draftQuestion, setDraftQuestion] = useState({});
  const [editingId, setEditingId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const game = options.games.find((item) => item.key === form.game_type) || options.games[0];

  async function refresh() {
    const [list, opts] = await Promise.all([api("/api/organiser/cups"), api("/api/organiser/options")]);
    setCups(list.cups || []);
    setOptions(opts);
  }

  useEffect(() => {
    if (!me) return;
    refresh().catch((err) => setError(err.message));
  }, [me?.id]);

  if (!me) return <p className="p-6 text-center" role="status">Loading</p>;
  if (!me.cup_organiser && cups.length === 0 && !error) {
    return <p className="p-6 text-center" role="status">This page is for cup organisers.</p>;
  }

  async function saveDetails() {
    setError("");
    const body = {
      ...form,
      starts_at: lagosToIso(form.starts_at),
      ends_at: lagosToIso(form.ends_at),
      question_count: Number(form.question_count),
      seconds_per_question: Number(form.seconds_per_question),
      attempts_allowed: Number(form.attempts_allowed),
    };
    const saved = cup
      ? await api(`/api/organiser/cups/${cup.id}/details`, { method: "POST", body })
      : await api("/api/organiser/cups", { method: "POST", body });
    setCup(saved.cup);
    await refresh();
  }

  async function openCup(id) {
    const data = await api(`/api/organiser/cups/${id}`);
    setCup(data.cup);
    setQuestions(data.questions || []);
    setForm({
      game_type: data.cup.game_type,
      title: data.cup.title,
      description: data.cup.description || "",
      prize_text: data.cup.prize_text || "",
      starts_at: "",
      ends_at: "",
      question_count: String(data.cup.question_count || 10),
      seconds_per_question: String(data.cup.seconds_per_question || 15),
      attempts_allowed: String(data.cup.attempts_allowed || 1),
      join_rule: data.cup.join_rule || "all",
      join_team_id: data.cup.join_team_id || "",
    });
    setStep(3);
  }

  return (
    <div className="mx-auto w-full max-w-[720px] space-y-4 px-4 pb-8">
      <h1 className="text-xl font-semibold text-[var(--blue-900)]">Organise a cup</h1>
      <p className="text-sm">You can create and manage only your own cups. The app never handles prize money.</p>
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      {notice && <p role="status" className="text-sm">{notice}</p>}

      <section className="space-y-2" aria-labelledby="your-cups">
        <h2 id="your-cups" className="font-medium">Your cups</h2>
        {cups.length === 0 && <p className="text-sm text-[var(--muted)]">You have not created a cup yet.</p>}
        {cups.map((item) => (
          <article key={item.id} className="card space-y-2 p-4">
            <h3 className="font-medium">{item.title}</h3>
            <p className="text-sm">{item.game_name} · {item.status} · {item.questions} questions</p>
            <button type="button" className="btn-secondary" onClick={() => openCup(item.id).catch((err) => setError(err.message))}>Open</button>
            <button type="button" className="btn-secondary" onClick={() => api(`/api/organiser/cups/${item.id}/results`).then((data) => setResults({ id: item.id, rows: data.results || [] })).catch((err) => setError(err.message))}>See results</button>
          </article>
        ))}
      </section>

      {results && (
        <section className="card space-y-2 p-4" aria-labelledby="cup-results">
          <h2 id="cup-results" className="font-medium">Results</h2>
          {results.rows.length === 0 && <p className="text-sm">No results yet.</p>}
          {results.rows.map((row) => <p key={row.rank} className="text-sm">{row.rank}. {row.name} · {row.score} · {row.time_seconds} seconds</p>)}
          <button type="button" className="btn-secondary" onClick={() => auth.currentUser.getIdToken().then((token) => fetch(`/api/organiser/cups/${results.id}/results.csv`, { headers: { authorization: `Bearer ${token}` } })).then((response) => response.blob()).then((blob) => { const url = URL.createObjectURL(blob); const link = document.createElement("a"); link.href = url; link.download = "cup-results.csv"; link.click(); URL.revokeObjectURL(url); }).catch((err) => setError(err.message))}>Download CSV</button>
        </section>
      )}

      {options.can_create && (
        <section className="card space-y-3 p-4" aria-labelledby="cup-steps">
          <h2 id="cup-steps" className="font-medium">Create a cup</h2>
          <p className="text-sm">Step {step + 1} of 5: {STEPS[step]}</p>

          {step === 0 && (
            <label className="block text-sm font-medium" htmlFor="cup-game">
              Game
              <select id="cup-game" className="mt-1 min-h-11 w-full rounded-xl border px-3" value={form.game_type} onChange={(event) => setForm({ ...form, game_type: event.target.value })}>
                {options.games.map((item) => <option key={item.key} value={item.key}>{item.name}</option>)}
              </select>
            </label>
          )}

          {step === 1 && (
            <div className="space-y-3">
              <label className="block text-sm font-medium" htmlFor="cup-name">Cup name<input id="cup-name" className="mt-1 min-h-11 w-full rounded-xl border px-3" value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} /></label>
              <label className="block text-sm font-medium" htmlFor="cup-description">Short description<textarea id="cup-description" className="mt-1 w-full rounded-xl border p-3" value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></label>
              <label className="block text-sm font-medium" htmlFor="cup-prize">Prize text<input id="cup-prize" className="mt-1 min-h-11 w-full rounded-xl border px-3" value={form.prize_text} onChange={(event) => setForm({ ...form, prize_text: event.target.value })} /></label>
              <label className="block text-sm font-medium" htmlFor="cup-start">Start, Lagos time<input id="cup-start" type="datetime-local" className="mt-1 min-h-11 w-full rounded-xl border px-3" value={form.starts_at} onChange={(event) => setForm({ ...form, starts_at: event.target.value })} /></label>
              <label className="block text-sm font-medium" htmlFor="cup-end">End, Lagos time<input id="cup-end" type="datetime-local" className="mt-1 min-h-11 w-full rounded-xl border px-3" value={form.ends_at} onChange={(event) => setForm({ ...form, ends_at: event.target.value })} /></label>
              <label className="block text-sm font-medium" htmlFor="cup-count">Questions per attempt<input id="cup-count" inputMode="numeric" className="mt-1 min-h-11 w-full rounded-xl border px-3" value={form.question_count} onChange={(event) => setForm({ ...form, question_count: event.target.value })} /></label>
              <label className="block text-sm font-medium" htmlFor="cup-seconds">
                Seconds per question
                <select id="cup-seconds" className="mt-1 min-h-11 w-full rounded-xl border px-3" value={form.seconds_per_question} onChange={(event) => setForm({ ...form, seconds_per_question: event.target.value })}>
                  {(game?.seconds || [20, 15, 13, 11, 10]).map((value) => <option key={value} value={value}>{value}</option>)}
                </select>
              </label>
              <label className="block text-sm font-medium" htmlFor="cup-attempts">
                Attempts per member
                <select id="cup-attempts" className="mt-1 min-h-11 w-full rounded-xl border px-3" value={form.attempts_allowed} onChange={(event) => setForm({ ...form, attempts_allowed: event.target.value })}>
                  <option value="1">1</option>
                  <option value="2">2</option>
                  <option value="3">3</option>
                </select>
              </label>
            </div>
          )}

          {step === 2 && (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Who can join</legend>
              {[["all", "All members"], ["premium", "Premium members only"], ["team", "Members of a chosen team"]].map(([value, label]) => (
                <label key={value} className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="radio" name="join-rule" checked={form.join_rule === value} onChange={() => setForm({ ...form, join_rule: value })} />
                  {label}
                </label>
              ))}
              {form.join_rule === "team" && (
                <label className="block text-sm font-medium" htmlFor="cup-team">
                  Team
                  <select id="cup-team" className="mt-1 min-h-11 w-full rounded-xl border px-3" value={form.join_team_id} onChange={(event) => setForm({ ...form, join_team_id: event.target.value })}>
                    <option value="">Choose a team</option>
                    {options.teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
                  </select>
                </label>
              )}
            </fieldset>
          )}

          {step === 3 && cup && (
            <div className="space-y-3">
              <p className="text-sm">{cup.questions} questions saved for this cup only.</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn-secondary" onClick={() => api(`/api/organiser/templates/${cup.game_type}?format=csv`).then(downloadFile).catch((err) => setError(err.message))}>Download CSV template</button>
                <button type="button" className="btn-secondary" onClick={() => api(`/api/organiser/templates/${cup.game_type}?format=xlsx`).then(downloadFile).catch((err) => setError(err.message))}>Download Excel template</button>
              </div>
              <label className="block text-sm font-medium" htmlFor="cup-file">
                Upload questions
                <input id="cup-file" type="file" accept=".csv,.xlsx" className="mt-1 block" onChange={(event) => setFile(event.target.files?.[0] || null)} />
              </label>
              <button type="button" className="btn-secondary" disabled={!file || cup.questions_locked} onClick={() => uploadFile(`/api/organiser/cups/${cup.id}/questions/preview`, file).then(setPreview).catch((err) => { setPreview(err.data || null); setError(err.message); })}>Preview file</button>
              {preview && (
                <div className="space-y-1" aria-live="polite">
                  <p className="text-sm">{preview.count} questions ready. Showing the first {Math.min(5, preview.preview?.length || 0)}.</p>
                  {(preview.preview || []).map((row) => <p key={row.line} className="text-sm">Row {row.line}: {row.fields.question || row.fields.answer || row.fields.reference || row.fields.instruction}</p>)}
                  {(preview.errors || []).map((line) => <p key={line} className="text-sm text-[var(--danger)]">{line}</p>)}
                  {(preview.duplicates || []).map((line) => <p key={line} className="text-sm">{line}</p>)}
                </div>
              )}
              <button type="button" className="btn-primary" disabled={!file || cup.questions_locked || Boolean(preview?.errors?.length)} onClick={() => uploadFile(`/api/organiser/cups/${cup.id}/questions/confirm`, file).then(async (data) => { setNotice(`${data.saved} questions saved`); setCup({ ...cup, questions: data.questions }); const fresh = await api(`/api/organiser/cups/${cup.id}`); setQuestions(fresh.questions || []); }).catch((err) => setError(err.message))}>Save these questions</button>
              {!cup.questions_locked && (
                <form className="space-y-2" onSubmit={(event) => {
                  event.preventDefault();
                  const path = editingId ? `/api/organiser/cups/${cup.id}/questions/edit` : `/api/organiser/cups/${cup.id}/questions`;
                  api(path, { method: "POST", body: { id: editingId, fields: draftQuestion } }).then(() => { setDraftQuestion({}); setEditingId(""); return openCup(cup.id); }).catch((err) => setError(err.message));
                }}>
                  <h3 className="font-medium">{editingId ? "Edit question" : "Add one question"}</h3>
                  {(game?.columns || []).map((column) => (
                    <label key={column} className="block text-sm font-medium" htmlFor={`field-${column}`}>
                      {column}
                      <input id={`field-${column}`} className="mt-1 min-h-11 w-full rounded-xl border px-3" value={draftQuestion[column] || ""} onChange={(event) => setDraftQuestion({ ...draftQuestion, [column]: event.target.value })} />
                    </label>
                  ))}
                  <button type="submit" className="btn-secondary">{editingId ? "Save question" : "Add question"}</button>
                </form>
              )}
              {questions.map((question) => (
                <article key={question.id} className="rounded-xl border p-3">
                  <p className="text-sm">{question.fields.question || question.fields.answer || question.fields.reference || question.fields.instruction}</p>
                  {!cup.questions_locked && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button type="button" className="btn-secondary" onClick={() => { setEditingId(question.id); setDraftQuestion(question.fields); }}>Edit</button>
                      <button type="button" className="btn-secondary" onClick={() => api(`/api/organiser/cups/${cup.id}/questions/remove`, { method: "POST", body: { id: question.id } }).then(() => openCup(cup.id)).catch((err) => setError(err.message))}>Remove</button>
                    </div>
                  )}
                </article>
              ))}
              {cup.questions_locked && <p className="text-sm">Questions are locked because this cup has started.</p>}
            </div>
          )}

          {step === 4 && cup && (
            <div className="space-y-2">
              <p className="text-sm">{cup.title}</p>
              <p className="text-sm">{cup.game_name}</p>
              <p className="text-sm">{cup.questions} questions</p>
              <p className="text-sm">Prize: {cup.prize_text || "No prize text"}</p>
              <button type="button" className="btn-primary" onClick={() => api(`/api/organiser/cups/${cup.id}/publish`, { method: "POST", body: {} }).then(async (data) => { setCup(data.cup); setNotice("Cup published. It is scheduled until the start time."); await refresh(); }).catch((err) => setError(err.message))}>Publish</button>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {step > 0 && <button type="button" className="btn-secondary" onClick={() => setStep(step - 1)}>Back</button>}
            {step < 4 && (
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  setError("");
                  const go = async () => {
                    if (step === 2) await saveDetails();
                    if (step === 3 && !cup) setError("Save the cup details first");
                    else setStep(step + 1);
                  };
                  go().catch((err) => setError(err.message));
                }}
              >
                Continue
              </button>
            )}
          </div>
        </section>
      )}

      <Link to="/game?tab=contests" className="btn-secondary inline-flex min-h-11 items-center">Back to the cup list</Link>
    </div>
  );
}
