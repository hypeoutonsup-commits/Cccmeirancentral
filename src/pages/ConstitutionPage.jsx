import React, { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../apiClient";
import { useAuth } from "../context/AuthContext";
import { useOnline } from "../components/OfflineStatus";
import { removeSavedLesson, saveLesson, savedLessons } from "../offline/lessons";
import { isInstalled } from "../offline/installed";
import InstallOffline from "../components/InstallOffline";
import { SavedLabel } from "./SavedContentPage";

function OfflineLessons({ course, title }) {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const [lessons, setLessons] = useState(null);
  const [selected, setSelected] = useState(null);
  const [message, setMessage] = useState("");
  const uid = user?.uid;

  useEffect(() => {
    let cancelled = false;
    savedLessons(uid, course).then((items) => {
      if (cancelled) return;
      setLessons(items);
      const day = Number(params.get("day")) || 0;
      const requested = items.find((item) => item.day === day);
      const latest = [...items].sort((a, b) => String(b.opened_at).localeCompare(String(a.opened_at)))[0];
      setSelected(requested || latest || null);
      if (day && !requested) setMessage("This lesson has not been saved on this device. Connect to the internet to open it.");
    }).catch(() => {
      if (!cancelled) setLessons([]);
    });
    return () => { cancelled = true; };
  }, [uid, course, params]);

  return (
    <div className="mx-auto w-full max-w-[720px] space-y-3 px-4 pb-8">
      <Link to="/daily" className="btn-secondary">Daily Commit</Link>
      <h1 className="text-xl font-semibold text-[var(--blue-900)]">{title}</h1>
      <p className="text-sm">You are offline. Saved lessons are read-only.</p>
      {selected && <SavedLabel time={selected.opened_at} />}
      <div role="status" aria-live="polite" className="text-sm">{message}</div>
      {lessons === null && <p>Loading</p>}
      {lessons?.length === 0 && (
        <section className="card p-4">
          <h2 className="font-semibold">You are offline</h2>
          <p className="mt-2 text-sm">No lessons from this course are saved on this device yet. Connect to the internet and open a lesson to save it.</p>
        </section>
      )}
      {lessons?.length > 0 && (
        <div className="space-y-2">
          {lessons.map((item) => (
            <button key={item.day} type="button" aria-pressed={selected?.day === item.day} className="card min-h-11 w-full p-3 text-left" onClick={() => { setSelected(item); setMessage(""); }}>
              Day {item.day}: {item.title}
            </button>
          ))}
        </div>
      )}
      {selected && (
        <article className="card space-y-3 p-4">
          <h2 className="text-lg font-semibold">Day {selected.day}: {selected.title}</h2>
          <p className="whitespace-pre-wrap" style={{ fontSize: 20, lineHeight: 1.6 }}>{selected.body}</p>
          {selected.key_points && (
            <div>
              <h3 className="font-semibold">Key points</h3>
              <p className="whitespace-pre-wrap">{selected.key_points}</p>
            </div>
          )}
          <button type="button" className="btn-secondary" onClick={() => setMessage("Quizzes need an internet connection. Connect to the internet to take this quiz.")}>
            Take quiz
          </button>
        </article>
      )}
    </div>
  );
}

export default function ConstitutionPage({ course = "constitution" }) {
  const online = useOnline();
  if (!online && !isInstalled()) return <InstallOffline />;
  if (!online) {
    return <OfflineLessons course={course} title={course === "constitution" ? "Constitution lessons" : "Order of Service lessons"} />;
  }
  return <OnlineConstitutionPage course={course} />;
}

function OnlineConstitutionPage({ course = "constitution" }) {
  const { user } = useAuth();
  const uid = user?.uid;
  const base = course === "constitution" ? "/api/constitution" : `/api/courses/${course}`;
  const title = course === "constitution" ? "Constitution lessons" : "Order of Service lessons";
  const quizLabel = course === "constitution" ? "Constitution quiz" : "Order of Service quiz";
  const [data, setData] = useState(null);
  const [lesson, setLesson] = useState(null);
  const [font, setFont] = useState(20);
  const [clause, setClause] = useState(0);
  const [message, setMessage] = useState("");
  const [quiz, setQuiz] = useState(null);
  const [quizDone, setQuizDone] = useState(null);
  const [quizReview, setQuizReview] = useState(null);
  const [quizFlash, setQuizFlash] = useState("");
  const answering = useRef(false);
  const [searchParams] = useSearchParams();
  const requestedDay = Number(searchParams.get("day")) || 0;
  const lessonRef = useRef(null);

  const load = () => api(base).then(setData).catch((error) => setMessage(error.message));

  const startQuiz = async (day) => {
    setMessage("");
    const result = await api(`${base}/quiz/start`, { method: "POST", body: { day } });
    if (result.empty) {
      setQuiz(null);
      setQuizDone(null);
      setMessage(result.message || "Quiz coming soon");
      return;
    }
    answering.current = false;
    setQuizDone(null);
    setQuizReview(null);
    setQuizFlash("");
    setQuiz(result);
  };

  useEffect(() => {
    load();
  }, [course]);

  useEffect(() => {
    if (!data) return;
    const day = requestedDay > 0 ? requestedDay : (data.open_day || 1);
    api(`${base}/${day}`).then((result) => {
      setLesson(result.lesson);
      saveLesson(uid, course, result.lesson).catch(() => {});
      const saved = Number(localStorage.getItem(`ccc-clause-${course}-${day}`) || 0);
      setClause(saved);
    }).catch((error) => {
      if (error.status === 403 || error.status === 404) removeSavedLesson(uid, course, day).catch(() => {});
      setMessage(error.message);
    });
  }, [data]);

  useEffect(() => {
    if (requestedDay && lesson?.day === requestedDay && lessonRef.current) {
      lessonRef.current.scrollIntoView({ block: "start" });
      lessonRef.current.focus({ preventScroll: true });
    }
  }, [requestedDay, lesson?.day, course]);

  const blocks = String(lesson?.body || "").split(/\n(?=Clause \d+)/).map((part) => part.trim()).filter(Boolean);
  const current = blocks[Math.min(clause, Math.max(0, blocks.length - 1))] || lesson?.body || "";

  const openDay = async (day) => {
    setMessage("");
    try {
      const result = await api(`${base}/${day}`);
      setLesson(result.lesson);
      saveLesson(uid, course, result.lesson).catch(() => {});
      setQuiz(null);
      setQuizDone(null);
      setClause(Number(localStorage.getItem(`ccc-clause-${course}-${day}`) || 0));
    } catch (error) {
      if (error.status === 403 || error.status === 404) removeSavedLesson(uid, course, day).catch(() => {});
      setMessage(error.message);
    }
  };

  const mark = async () => {
    try {
      const result = await api(`${base}/read`, { method: "POST", body: { day: lesson.day } });
      setMessage("Marked as read");
      setData((currentData) => ({ ...currentData, streak: result.streak }));
      await load();
      if (result.start_quiz) await startQuiz(lesson.day);
      else if (!lesson.quiz_count) setMessage("Quiz coming soon");
    } catch (error) {
      setMessage(error.message);
    }
  };

  if (!data) return <p className="p-6">{message || "Loading"}</p>;

  const needed = lesson?.quiz_count ? Math.ceil(Math.min(10, lesson.quiz_count) * 0.7) : 0;
  const shown = lesson?.quiz_count ? Math.min(10, lesson.quiz_count) : 0;

  return (
    <div className="mx-auto w-full max-w-[720px] space-y-3 px-4 pb-8">
      <Link to="/worldwide" className="btn-secondary">Back</Link>
      <h1 className="text-xl font-semibold text-[var(--blue-900)]">{title}</h1>
      <p>Streak {data.streak}. Longest streak {data.longest_streak}.</p>
      <p className="text-sm">Score at least 70 percent on the lesson quiz to unlock the next lesson. If a lesson has no questions, the quiz does not block you.</p>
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
                Day {item.day}: {item.title}{item.read ? " · read" : ""}{item.best_quiz_score != null ? ` · best quiz ${item.best_quiz_score}` : ""}
              </button>
            ) : (
              <p>Day {item.day}: {item.locked_reason || "Unlocks tomorrow"}</p>
            )}
          </div>
        ))}
      </div>
      {lesson && (
        <article ref={lessonRef} tabIndex={-1} className="card space-y-3 p-4" style={{ scrollMarginTop: 100 }}>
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
              localStorage.setItem(`ccc-clause-${course}-${lesson.day}`, String(next));
            }}>Previous clause</button>
            <button type="button" className="btn-secondary" disabled={clause >= blocks.length - 1} onClick={() => {
              const next = clause + 1;
              setClause(next);
              localStorage.setItem(`ccc-clause-${course}-${lesson.day}`, String(next));
            }}>Next clause</button>
          </div>
          <button type="button" className="btn-primary" onClick={mark}>Mark today's lesson as read</button>
          {lesson.quiz_count ? (
            <p className="text-sm">You need {needed} of {shown} to unlock the next lesson.</p>
          ) : (
            <p className="text-sm">Quiz coming soon</p>
          )}
          <button
            type="button"
            className="btn-secondary"
            onClick={() => startQuiz(lesson.day).catch((error) => setMessage(error.message))}
          >
            {lesson.quiz_count ? `Quiz, ${lesson.quiz_count} ${lesson.quiz_count === 1 ? "question" : "questions"}` : quizLabel}
          </button>
        </article>
      )}
      {quizReview?.reveal && !quizDone && (
        <section className="card space-y-3 p-4">
          <h2 className="font-semibold">{quizReview.reveal.question}</h2>
          {quizReview.reveal.options.map((option) => {
            const correct = option.index === quizReview.reveal.correct_index;
            const wrong = option.index === quizReview.reveal.chosen_index && !correct;
            return (
              <button
                key={option.index}
                type="button"
                className="btn-secondary block w-full text-left"
                style={correct ? { background: "#DCFCE7", borderColor: "#15803D" } : wrong ? { background: "#FEE2E2", borderColor: "#B42318" } : undefined}
                disabled
              >
                <span>{option.text}</span>
                {correct && <span className="mt-1 block text-sm font-semibold">Correct answer</span>}
                {wrong && <span className="mt-1 block text-sm font-semibold">Your answer</span>}
              </button>
            );
          })}
          <p className="sr-only" aria-live="assertive">Not correct. Correct answer: {quizReview.reveal.correct_text}. Your answer: {quizReview.reveal.chosen_text}</p>
          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              const pending = quizReview;
              setQuizReview(null);
              if (pending.finished) {
                setQuizDone(pending);
                setQuiz(null);
                setMessage(pending.message || "");
                load();
              } else {
                answering.current = false;
                setQuiz((current) => ({ ...current, question: pending.question }));
              }
            }}
          >
            Next question
          </button>
        </section>
      )}
      {quiz?.question && !quizDone && !quizReview && (
        <section className={`card space-y-3 p-4 ${quizFlash === "correct" ? "bg-green-100" : ""}`}>
          <p className="text-sm">{quiz.rule}</p>
          <h2 className="font-semibold">Question {quiz.question.question_number} of {quiz.question.total}</h2>
          <p>{quiz.question.question}</p>
          {quizFlash === "correct" && <p className="text-sm font-medium" aria-live="polite">Correct</p>}
          {quiz.question.options.map((option) => (
            <button
              key={option.index}
              type="button"
              className="btn-secondary block w-full text-left"
              onClick={async () => {
                if (answering.current) return;
                answering.current = true;
                try {
                  const result = await api(`${base}/quiz/answer`, {
                    method: "POST",
                    body: { session_id: quiz.session_id, token: quiz.question.token, option: option.index },
                  });
                  if (!result.correct) {
                    setQuizReview(result);
                    return;
                  }
                  setQuizFlash("correct");
                  window.setTimeout(() => {
                    setQuizFlash("");
                    if (result.finished) {
                      setQuizDone(result);
                      setQuiz(null);
                      setMessage(result.message || "");
                      load();
                    } else {
                      answering.current = false;
                      setQuiz({ ...quiz, question: result.question });
                    }
                  }, 600);
                } catch (error) {
                  answering.current = false;
                  setMessage(error.message);
                }
              }}
            >
              {option.text}
            </button>
          ))}
        </section>
      )}
      {quizDone && (
        <section className="card space-y-3 p-4" aria-live="polite">
          <p className="font-semibold">{quizDone.message || `${quizDone.score} of ${quizDone.total}`}</p>
          <button type="button" className="btn-primary" onClick={() => startQuiz(quizDone.day).catch((error) => setMessage(error.message))}>Try again</button>
          <button type="button" className="btn-secondary" onClick={() => setQuizDone(null)}>Back to lesson</button>
        </section>
      )}
      {data.finished && course === "constitution" && (
        <button type="button" className="btn-primary" onClick={() => api("/api/constitution/again", { method: "POST", body: {} }).then(load)}>Read again</button>
      )}
    </div>
  );
}
