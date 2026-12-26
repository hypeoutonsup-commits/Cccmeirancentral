import React, { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../apiClient";
import CelestialLogo from "../components/CelestialLogo";

export default function ConstitutionPage({ course = "constitution" }) {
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
      const saved = Number(localStorage.getItem(`ccc-clause-${course}-${day}`) || 0);
      setClause(saved);
    }).catch((error) => setMessage(error.message));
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
      setQuiz(null);
      setQuizDone(null);
      setClause(Number(localStorage.getItem(`ccc-clause-${course}-${day}`) || 0));
    } catch (error) {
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
      <div className="flex items-center gap-3"><CelestialLogo small /><h1 className="text-xl font-semibold text-[var(--blue-900)]">{title}</h1></div>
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
