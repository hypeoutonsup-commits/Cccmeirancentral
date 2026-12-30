import React, { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { sendStep } from "../answers";
import { api } from "../apiClient";
import AnswerOptions, { resultMessage } from "../components/AnswerOptions";
import { useAuth } from "../context/AuthContext";
import { removeSavedLesson, saveLesson } from "../offline/lessons";

const COURSES = {
  constitution: { base: "/api/constitution", title: "Constitution lessons" },
  order_of_service: { base: "/api/courses/order_of_service", title: "Order of Service lessons" },
};

const clauseKey = (course, day) => `ccc-clause-${course}-${day}`;

/** One lesson quiz, from the first question to the score screen. */
function LessonQuiz({ base, quiz, onFinished, onNext, onReadAgain, onTryAgain, onBack }) {
  const [question, setQuestion] = useState(quiz.question);
  const [chosen, setChosen] = useState(null);
  const [result, setResult] = useState(null);
  const [score, setScore] = useState(null);
  const [message, setMessage] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const heading = useRef(null);
  const busy = useRef(false);
  const open = useRef(null);
  if (!open.current) open.current = new AbortController();

  useEffect(() => {
    if (!open.current || open.current.signal.aborted) open.current = new AbortController();
    const controller = open.current;
    return () => controller.abort();
  }, []);

  useEffect(() => {
    heading.current?.focus();
  }, [question.token, Boolean(score)]);

  const moveOn = (reply) => {
    busy.current = false;
    setChosen(null);
    setResult(null);
    setAnnouncement("");
    if (reply.finished) {
      setScore(reply);
      onFinished();
    } else setQuestion(reply.question);
  };

  const answer = async (option) => {
    if (busy.current) return;
    busy.current = true;
    const { signal } = open.current;
    setMessage("");
    setChosen(option);
    setAnnouncement(`You chose ${question.options.find((item) => item.index === option)?.text}.`);
    try {
      const [reply] = await Promise.all([
        sendStep(`${base}/quiz/answer`, { session_id: quiz.session_id, token: question.token, option }, { signal, note: true }),
        new Promise((resolve) => { setTimeout(resolve, 350); }),
      ]);
      if (signal.aborted) return;
      setResult(reply);
      setAnnouncement(resultMessage(reply));
      if (reply.correct) setTimeout(() => { if (!signal.aborted) moveOn(reply); }, 600);
    } catch (error) {
      if (signal.aborted) return;
      busy.current = false;
      setChosen(null);
      setAnnouncement("");
      setMessage(error.message);
    }
  };

  return (
    <section className="card space-y-3 p-4" aria-labelledby="lesson-quiz-title">
      <p className="sr-only" role="status" aria-live="assertive" aria-atomic="true">{announcement}</p>
      {score ? (
        <>
          <h2 id="lesson-quiz-title" ref={heading} tabIndex={-1} className="text-lg font-semibold">You got {score.score} of {score.total}</h2>
          <p>{score.advice}</p>
          <div className="flex flex-col gap-2">
            {score.next_day && <button type="button" className="btn-primary" onClick={() => onNext(score.next_day)}>Next lesson</button>}
            <button type="button" className="btn-secondary" onClick={onReadAgain}>Read this lesson again</button>
            <button type="button" className="btn-secondary" onClick={onTryAgain}>Try the quiz again</button>
            <button type="button" className="btn-secondary" onClick={onBack}>Back to lessons</button>
          </div>
        </>
      ) : (
        <>
          <p className="text-sm">Question {question.question_number} of {question.total}</p>
          <h2 id="lesson-quiz-title" ref={heading} tabIndex={-1} className="font-semibold">{question.question}</h2>
          <AnswerOptions options={question.options} chosen={chosen} locked={chosen !== null} result={result} onChoose={answer} className="btn-secondary block w-full text-left" />
          {result && <p className="text-sm font-medium">{result.correct ? "Correct" : "Not correct"}</p>}
          {result && !result.correct && (
            <button type="button" className="btn-primary" onClick={() => moveOn(result)}>{result.finished ? "See my score" : "Next question"}</button>
          )}
          {message && <p role="alert" className="text-sm text-[var(--danger)]">{message}</p>}
        </>
      )}
    </section>
  );
}

function Lessons({ course }) {
  const { user } = useAuth();
  const uid = user?.uid;
  const { base, title } = COURSES[course];
  const [data, setData] = useState(null);
  const [lesson, setLesson] = useState(null);
  const [font, setFont] = useState(20);
  const [clause, setClause] = useState(0);
  const [message, setMessage] = useState("");
  const [quiz, setQuiz] = useState(null);
  const [searchParams] = useSearchParams();
  const requestedDay = Number(searchParams.get("day")) || 0;
  const lessonRef = useRef(null);
  const listRef = useRef(null);
  const focusLesson = useRef(false);
  const wanted = useRef(0);

  const load = () => api(base).then((next) => {
    setData(next);
    return next;
  });

  const openDay = async (day, { focus = true, action = true } = {}) => {
    wanted.current = day;
    setMessage("");
    try {
      const result = await api(`${base}/${day}`, { action });
      if (wanted.current !== day) return;
      focusLesson.current = focus;
      setQuiz(null);
      setLesson(result.lesson);
      saveLesson(uid, course, result.lesson).catch(() => {});
      setClause(Number(localStorage.getItem(clauseKey(course, day)) || 0));
    } catch (error) {
      if (error.status === 403 || error.status === 404) removeSavedLesson(uid, course, day).catch(() => {});
      if (wanted.current === day) setMessage(error.message);
    }
  };

  useEffect(() => {
    load()
      .then((next) => openDay(requestedDay > 0 ? requestedDay : next.open_day || 1, { focus: requestedDay > 0, action: false }))
      .catch((error) => setMessage(error.message));
  }, [requestedDay]);

  useEffect(() => {
    if (!focusLesson.current || !lesson || !lessonRef.current) return;
    focusLesson.current = false;
    lessonRef.current.scrollIntoView({ block: "start" });
    lessonRef.current.focus({ preventScroll: true });
  }, [lesson]);

  const startQuiz = async () => {
    setMessage("");
    try {
      const result = await api(`${base}/quiz/start`, { method: "POST", body: { day: lesson.day } });
      if (result.empty) setMessage(result.message || "Quiz coming soon");
      else setQuiz(result);
    } catch (error) {
      setMessage(error.message);
    }
  };

  const mark = async () => {
    setMessage("");
    try {
      const result = await api(`${base}/read`, { method: "POST", body: { day: lesson.day } });
      load().catch(() => {});
      if (result.start_quiz) await startQuiz();
      else setMessage("Lesson finished. The next lesson is open.");
    } catch (error) {
      setMessage(error.message);
    }
  };

  if (!data) return <p className="p-6" role="status">{message || "Loading"}</p>;

  const blocks = String(lesson?.body || "").split(/\n(?=Clause \d+)/).map((part) => part.trim()).filter(Boolean);
  const current = blocks[Math.min(clause, Math.max(0, blocks.length - 1))] || lesson?.body || "";
  const goToClause = (next) => {
    setClause(next);
    localStorage.setItem(clauseKey(course, lesson.day), String(next));
  };

  return (
    <div className="reading-page space-y-3 px-4 pb-8">
      <Link to="/worldwide" className="btn-secondary">Back</Link>
      <h1 className="text-xl font-semibold text-[var(--blue-900)]">{title}</h1>
      <p>Streak {data.streak}. Longest streak {data.longest_streak}.</p>
      <p className="text-sm">Read a lesson and answer its questions to open the next one. You can finish as many lessons as you like in one day.</p>
      <div aria-live="polite" className="text-sm">{message}</div>
      <div className="flex gap-2">
        <button type="button" className="btn-secondary" onClick={() => setFont((value) => Math.max(16, value - 2))}>Smaller text</button>
        <button type="button" className="btn-secondary" onClick={() => setFont((value) => Math.min(32, value + 2))}>Larger text</button>
      </div>
      <div ref={listRef} tabIndex={-1} role="group" aria-label="Lessons" className="space-y-2" style={{ scrollMarginTop: 100 }}>
        {data.lessons.map((item) => (
          <div key={item.day} className="card p-3">
            {item.unlocked ? (
              <button type="button" className="min-h-11 w-full text-left" onClick={() => openDay(item.day)}>
                Day {item.day}: {item.title}{item.read ? " · read" : ""}{item.best_quiz_score != null ? ` · best quiz ${item.best_quiz_score}` : ""}
              </button>
            ) : (
              <p>Day {item.day}: {item.locked_reason || "Finish the previous lesson first"}</p>
            )}
          </div>
        ))}
      </div>
      {lesson && !quiz && (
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
            <button type="button" className="btn-secondary" disabled={clause <= 0} onClick={() => goToClause(clause - 1)}>Previous clause</button>
            <button type="button" className="btn-secondary" disabled={clause >= blocks.length - 1} onClick={() => goToClause(clause + 1)}>Next clause</button>
          </div>
          <button type="button" className="btn-primary" onClick={mark}>{lesson.quiz_count ? "I have read this lesson. Start the quiz" : "Mark this lesson as read"}</button>
          {!lesson.quiz_count && <p className="text-sm">Quiz coming soon</p>}
        </article>
      )}
      {quiz && (
        <LessonQuiz
          key={quiz.session_id}
          base={base}
          quiz={quiz}
          onFinished={() => { load().catch(() => {}); }}
          onNext={openDay}
          onReadAgain={() => { goToClause(0); openDay(lesson.day); }}
          onTryAgain={startQuiz}
          onBack={() => {
            setQuiz(null);
            listRef.current?.scrollIntoView({ block: "start" });
            listRef.current?.focus({ preventScroll: true });
          }}
        />
      )}
      {data.finished && course === "constitution" && (
        <button type="button" className="btn-primary" onClick={() => api("/api/constitution/again", { method: "POST", body: {} }).then(load).catch((error) => setMessage(error.message))}>Read again</button>
      )}
    </div>
  );
}

export default function ConstitutionPage({ course = "constitution" }) {
  return <Lessons key={course} course={course} />;
}
