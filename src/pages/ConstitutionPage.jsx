import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../apiClient";

export default function ConstitutionPage() {
  const [data, setData] = useState(null);
  const [lesson, setLesson] = useState(null);
  const [font, setFont] = useState(20);
  const [clause, setClause] = useState(0);
  const [message, setMessage] = useState("");

  const load = () => api("/api/constitution").then(setData).catch((error) => setMessage(error.message));

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    if (!data) return;
    const day = data.open_day || 1;
    api(`/api/constitution/${day}`).then((result) => {
      setLesson(result.lesson);
      const saved = Number(localStorage.getItem(`ccc-clause-${day}`) || 0);
      setClause(saved);
    }).catch((error) => setMessage(error.message));
  }, [data]);

  const blocks = String(lesson?.body || "").split(/\n(?=Clause \d+)/).map((part) => part.trim()).filter(Boolean);
  const current = blocks[Math.min(clause, Math.max(0, blocks.length - 1))] || lesson?.body || "";

  const openDay = async (day) => {
    setMessage("");
    try {
      const result = await api(`/api/constitution/${day}`);
      setLesson(result.lesson);
      setClause(Number(localStorage.getItem(`ccc-clause-${day}`) || 0));
    } catch (error) {
      setMessage(error.message);
    }
  };

  const mark = async () => {
    try {
      const result = await api("/api/constitution/read", { method: "POST", body: { day: lesson.day } });
      setMessage("Marked as read");
      setData((currentData) => ({ ...currentData, streak: result.streak }));
      load();
    } catch (error) {
      setMessage(error.message);
    }
  };

  if (!data) return <p className="p-6">{message || "Loading"}</p>;

  return (
    <div className="mx-auto w-full max-w-[720px] space-y-3 px-4 pb-8">
      <Link to="/worldwide" className="btn-secondary">Back</Link>
      <h1 className="text-xl font-semibold text-[var(--blue-900)]">Constitution lessons</h1>
      <p>Streak {data.streak}. Longest streak {data.longest_streak}.</p>
      <div aria-live="polite" className="text-sm">{message}</div>
      <div className="flex gap-2">
        <button type="button" className="btn-secondary" onClick={() => setFont((value) => Math.max(16, value - 2))}>Smaller text</button>
        <button type="button" className="btn-secondary" onClick={() => setFont((value) => Math.min(32, value + 2))}>Larger text</button>
      </div>
      <div className="space-y-2">
        {data.lessons.map((item) => (
          <div key={item.day} className="card p-3">
            {item.unlocked ? (
              <button type="button" className="min-h-11 w-full text-left" onClick={() => openDay(item.day)}>
                Day {item.day}: {item.title}{item.read ? " · read" : ""}
              </button>
            ) : (
              <p>Day {item.day}: Unlocks tomorrow</p>
            )}
          </div>
        ))}
      </div>
      {lesson && (
        <article className="card space-y-3 p-4">
          <h2 className="text-lg font-semibold">Day {lesson.day}: {lesson.title}</h2>
          <p className="text-sm">Where you stopped: part {clause + 1} of {blocks.length || 1}</p>
          <div style={{ fontSize: `${font}px`, lineHeight: 1.6 }}>
            <h3 className="font-semibold">{current.split("\n")[0]}</h3>
            <p className="whitespace-pre-wrap">{current}</p>
          </div>
          {lesson.key_points && (
            <div>
              <h3 className="font-semibold">Key points</h3>
              <p className="whitespace-pre-wrap">{lesson.key_points}</p>
            </div>
          )}
          <div className="flex gap-2">
            <button type="button" className="btn-secondary" disabled={clause <= 0} onClick={() => {
              const next = clause - 1;
              setClause(next);
              localStorage.setItem(`ccc-clause-${lesson.day}`, String(next));
            }}>Previous clause</button>
            <button type="button" className="btn-secondary" disabled={clause >= blocks.length - 1} onClick={() => {
              const next = clause + 1;
              setClause(next);
              localStorage.setItem(`ccc-clause-${lesson.day}`, String(next));
            }}>Next clause</button>
          </div>
          <button type="button" className="btn-primary" onClick={mark}>Mark today's lesson as read</button>
        </article>
      )}
      {data.finished && (
        <button type="button" className="btn-primary" onClick={() => api("/api/constitution/again", { method: "POST", body: {} }).then(load)}>Read again</button>
      )}
      <Link to="/game" className="btn-secondary">Constitution quiz</Link>
    </div>
  );
}
