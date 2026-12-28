import React, { useEffect, useMemo, useState } from "react";
import { api } from "../apiClient";
import { readGamePack } from "../offline/game";
import { useInstalled } from "../hooks/useInstalled";
import InstallOffline from "./InstallOffline";
import { filterStudy, formatBytes, TOPIC_LABELS } from "../offline/gameRules";

const PAGE_SIZE = 20;

export default function GameStudy({ uid = null, online }) {
  const installed = useInstalled();
  const [content, setContent] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [topic, setTopic] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (online) {
        try {
          const data = await api("/api/game/study");
          if (cancelled) return;
          setContent(data);
          setError("");
          setLoading(false);
          return;
        } catch {
          // The saved pack is used below when the server cannot be reached.
        }
      }
      const saved = await readGamePack(uid).catch(() => null);
      if (cancelled) return;
      if (saved) {
        setContent(saved);
        setError("");
      } else if (online) {
        setError("Could not load Study questions. Connect to the internet and try again.");
      } else if (installed) {
        setError("No Study questions are saved yet. Connect to the internet once to download them.");
      }
      if (!cancelled) setLoading(false);
    }
    load();
    const changed = () => { if (!online) load(); };
    window.addEventListener("ccc-game-pack", changed);
    return () => {
      cancelled = true;
      window.removeEventListener("ccc-game-pack", changed);
    };
  }, [uid, online, installed]);

  const filtered = useMemo(() => filterStudy(content, topic, search), [content, topic, search]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages - 1);
  const visible = filtered.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);

  if (!online && !installed && !content) return <InstallOffline />;

  return (
    <section className="space-y-4 px-4" aria-labelledby="study-title">
      <div>
        <h1 id="study-title" className="text-xl font-semibold text-[var(--blue-900)]">Study</h1>
        <p className="mt-2 text-sm text-[var(--muted)]">Read questions, correct answers, and related clauses or lessons at your own pace. Study is not timed or scored.</p>
        {content?.compressed_bytes ? <p className="mt-1 text-sm text-[var(--muted)]">Offline pack: {formatBytes(content.compressed_bytes)} compressed</p> : null}
      </div>

      <div className="card space-y-3 p-4">
        <div>
          <label htmlFor="study-topic" className="mb-1 block text-sm font-medium">Topic</label>
          <select
            id="study-topic"
            className="min-h-11 w-full rounded-xl border px-3"
            value={topic}
            onChange={(event) => { setTopic(event.target.value); setPage(0); }}
          >
            <option value="">All topics ({content?.questions?.length || 0})</option>
            {Object.entries(TOPIC_LABELS).map(([key, label]) => {
              const count = (content?.questions || []).filter((question) => question.topic === key).length;
              return <option key={key} value={key}>{label} ({count})</option>;
            })}
          </select>
        </div>
        <div role="search">
          <label htmlFor="study-search" className="mb-1 block text-sm font-medium">Search Study</label>
          <input
            id="study-search"
            type="search"
            className="min-h-11 w-full rounded-xl border px-3"
            value={search}
            onChange={(event) => { setSearch(event.target.value); setPage(0); }}
          />
        </div>
      </div>

      {loading && <p role="status">Loading Study questions</p>}
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      {!loading && content && (
        <p role="status" aria-live="polite" aria-atomic="true" className="text-sm">
          {filtered.length} {filtered.length === 1 ? "question" : "questions"} found
        </p>
      )}
      {!loading && content && filtered.length === 0 && <p className="card p-4 text-sm">No questions match your topic or search.</p>}

      <ol className="space-y-3" start={currentPage * PAGE_SIZE + 1}>
        {visible.map((question) => {
          const refs = (question.refs || []).map((key) => content.references?.[key]).filter(Boolean);
          return (
            <li key={question.id}>
              <article className="card space-y-3 p-4" aria-labelledby={`study-${question.id}`}>
                <p className="text-sm text-[var(--muted)]">{TOPIC_LABELS[question.topic] || question.topic}</p>
                <h2 id={`study-${question.id}`} className="text-base font-medium">{question.question}</h2>
                <p><span className="font-semibold">Correct answer: </span>{question.options?.[question.correct]}</p>
                {refs.length ? refs.map((ref, index) => (
                  <div key={`${ref.title}-${index}`}>
                    <h3 className="text-sm font-semibold">{ref.title}</h3>
                    <p className="mt-1 whitespace-pre-line text-sm">{ref.body}</p>
                  </div>
                )) : <p className="text-sm text-[var(--muted)]">No clause or lesson is linked to this question.</p>}
              </article>
            </li>
          );
        })}
      </ol>

      {pages > 1 && (
        <nav aria-label="Study pages" className="flex items-center justify-between gap-2">
          <button type="button" className="btn-secondary" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous</button>
          <span className="text-sm">Page {currentPage + 1} of {pages}</span>
          <button type="button" className="btn-secondary" disabled={currentPage >= pages - 1} onClick={() => setPage(currentPage + 1)}>Next</button>
        </nav>
      )}
    </section>
  );
}
