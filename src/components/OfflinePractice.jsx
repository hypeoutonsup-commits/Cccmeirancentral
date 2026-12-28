import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  continueOfflineGame,
  readGamePack,
  readGameProgress,
  readGameQueue,
  refreshGamePack,
  setOfflineGamePaused,
  startOfflineGame,
  submitOfflineAnswer,
} from "../offline/game";
import { isOffline } from "../offline/state";
import { formatBytes } from "../offline/gameRules";
import { useInstalled } from "../hooks/useInstalled";
import InstallOffline from "./InstallOffline";

export default function OfflinePractice({ uid = null, online }) {
  const installed = useInstalled();
  const [pack, setPack] = useState(null);
  const [progress, setProgress] = useState(null);
  const [pending, setPending] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [visible, setVisible] = useState(false);
  const [locked, setLocked] = useState(false);
  const [flash, setFlash] = useState("");
  const [held, setHeld] = useState(null);
  const [notice, setNotice] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [now, setNow] = useState(Date.now());
  const [continueReady, setContinueReady] = useState(false);
  const lock = useRef(false);
  const mounted = useRef(true);
  const heading = useRef(null);

  const load = useCallback(async () => {
    try {
      const [savedPack, savedProgress, queue] = await Promise.all([
        readGamePack(uid),
        readGameProgress(uid),
        readGameQueue(uid),
      ]);
      if (!mounted.current) return;
      setPack(savedPack);
      setProgress(savedProgress);
      setPending(queue.length);
      return savedPack;
    } catch (error) {
      if (mounted.current) setNotice(error.message || "Could not open saved game data");
    } finally {
      if (mounted.current) setLoaded(true);
    }
    return null;
  }, [uid]);

  useEffect(() => {
    mounted.current = true;
    let cancelled = false;
    load().then((saved) => {
      if (!cancelled && !saved && !isOffline()) refreshGamePack(uid).then(() => load());
    });
    const changed = () => { load(); };
    window.addEventListener("ccc-game-pack", changed);
    window.addEventListener("ccc-game-progress", changed);
    window.addEventListener("ccc-game-synced", changed);
    return () => {
      cancelled = true;
      mounted.current = false;
      window.removeEventListener("ccc-game-pack", changed);
      window.removeEventListener("ccc-game-progress", changed);
      window.removeEventListener("ccc-game-synced", changed);
    };
  }, [load, uid]);

  const run = progress?.active || null;
  const shown = held || run;
  const playing = Boolean(run && run.status === "playing");

  useEffect(() => {
    if (!visible || !playing || run?.review) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(timer);
  }, [visible, playing, run?.id, run?.current?.id, run?.review]);

  const answer = useCallback(async (optionIndex) => {
    if (!run || run.status !== "playing" || !run.current || run.review || lock.current) return;
    lock.current = true;
    setLocked(true);
    const before = run;
    try {
      let elapsed = Date.now() - before.current.served_at;
      if (optionIndex !== -1 && elapsed < 1000) {
        await new Promise((resolve) => setTimeout(resolve, 1000 - Math.max(0, elapsed)));
        elapsed = Date.now() - before.current.served_at;
      }
      if (elapsed >= 20000) {
        optionIndex = -1;
        elapsed = 20000;
      }
      const result = await submitOfflineAnswer(uid, pack, before.id, before.current.id, optionIndex, { elapsed });
      if (!mounted.current) return;
      setAnnouncement(result.correct
        ? `Correct. ${result.completedLevel ? `You reached level ${result.run.level}. ` : ""}Score ${result.run.score}.`
        : `${result.run.review?.timed_out ? "Time is up." : "Not correct."} Correct answer: ${result.run.review?.correct_text || ""}.${result.run.review?.chosen_text ? ` Your answer: ${result.run.review.chosen_text}.` : ""}`);
      if (result.correct) {
        setHeld(before);
        setFlash("correct");
        await new Promise((resolve) => setTimeout(resolve, 600));
        if (!mounted.current) return;
        setHeld(null);
        setFlash("");
      }
      await load();
      if (result.correct) {
        lock.current = false;
        setLocked(false);
      }
    } catch (error) {
      if (mounted.current) {
        setNotice(error.message || "Could not save your answer");
        setHeld(null);
        setFlash("");
        lock.current = false;
        setLocked(false);
        load();
      }
    }
  }, [run, uid, pack, load]);

  const answerRef = useRef(answer);
  answerRef.current = answer;

  useEffect(() => {
    if (!run || run.status !== "playing" || !run.current || run.review) return undefined;
    // If the saved game is not open, wait until the player resumes it.
    if (!visible) return undefined;
    const remaining = run.current.deadline_at - Date.now();
    const timer = setTimeout(() => {
      if (!lock.current) answerRef.current(-1);
    }, Math.max(0, remaining));
    return () => clearTimeout(timer);
  }, [visible, run?.id, run?.current?.id, run?.current?.deadline_at, run?.review, run?.status]);

  useEffect(() => {
    if (!run?.review || run.status === "finished") {
      setContinueReady(false);
      return undefined;
    }
    setContinueReady(false);
    const timer = setTimeout(() => setContinueReady(true), 3000);
    return () => clearTimeout(timer);
  }, [run?.id, run?.review]);

  useEffect(() => {
    if (visible && !held) heading.current?.focus({ preventScroll: true });
  }, [visible, run?.current?.id, run?.status, Boolean(run?.review), held]);

  const start = async () => {
    if (lock.current && !run?.review && run?.status !== "finished") return;
    setNotice("");
    lock.current = true;
    try {
      let currentPack = await readGamePack(uid);
      if (!currentPack && !isOffline()) currentPack = await refreshGamePack(uid);
      if (!currentPack) throw new Error("Connect to the internet once to download offline questions.");
      if (run?.status === "finished") await continueOfflineGame(uid, run.id);
      await startOfflineGame(uid, currentPack);
      setPack(currentPack);
      await load();
      setFlash("");
      setHeld(null);
      setAnnouncement("");
      setVisible(true);
      lock.current = false;
      setLocked(false);
    } catch (error) {
      setNotice(error.message);
      lock.current = false;
    }
  };

  const activeRef = useRef(null);
  activeRef.current = visible && run ? run : null;

  useEffect(() => {
    const pause = () => {
      const active = activeRef.current;
      if (active?.status === "playing" && active.current && !active.review) {
        setOfflineGamePaused(uid, active.id, true).catch(() => {});
      }
    };
    const hide = () => pause();
    const show = () => {
      const active = activeRef.current;
      if (active?.status === "playing") {
        setOfflineGamePaused(uid, active.id, false).then(() => load()).catch(() => {});
      }
    };
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
    return () => {
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
      pause();
    };
  }, [uid, load]);

  const close = async () => {
    setNotice("");
    try {
      if (run?.status === "finished") await continueOfflineGame(uid, run.id);
      else if (run?.status === "playing") await setOfflineGamePaused(uid, run.id, true);
      await load();
    } catch (error) {
      setNotice(error.message);
    }
    setVisible(false);
    setHeld(null);
    setFlash("");
    lock.current = false;
    setLocked(false);
  };

  const resume = async () => {
    try {
      if (run?.status === "playing") {
        await setOfflineGamePaused(uid, run.id, false);
        await load();
      }
    } catch (error) {
      setNotice(error.message);
      return;
    }
    setNow(Date.now());
    setVisible(true);
    lock.current = Boolean(run?.review);
    setLocked(Boolean(run?.review));
  };

  const next = async () => {
    if (!run || !continueReady) return;
    try {
      await continueOfflineGame(uid, run.id);
      await load();
      lock.current = false;
      setLocked(false);
    } catch (error) {
      setNotice(error.message);
    }
  };

  const [showScore, setShowScore] = useState(false);
  useEffect(() => {
    if (run?.status !== "finished") setShowScore(false);
  }, [run?.id, run?.status]);

  if (!installed && !online) return <InstallOffline />;
  if (!loaded) return online ? null : <p className="px-4 text-center" role="status">Loading offline practice</p>;

  if (!visible || !run) {
    if (online) {
      if (!run || !installed) {
        return pending || progress?.message ? (
          <div className="mt-4 text-sm" role="status">
            {pending > 0 ? `${pending} offline practice ${pending === 1 ? "entry is" : "entries are"} waiting to sync.` : progress.message}
          </div>
        ) : null;
      }
      return (
        <div className="card mt-4 p-4 text-sm">
          <p>{run.status === "finished" ? "Your offline practice round is finished." : `You have a saved offline practice round at level ${run.level}.`}</p>
          <button type="button" className="btn-secondary mt-2" onClick={resume}>
            {run.status === "finished" ? "See my score" : "Resume offline practice"}
          </button>
        </div>
      );
    }

    const server = progress?.server;
    let level = progress?.best_level || 0;
    let score = progress?.best_score || 0;
    if (server && (server.practice_level > level || (server.practice_level === level && server.practice_score > score))) {
      level = server.practice_level;
      score = server.practice_score;
    }
    if (pack?.progress && (pack.progress.practice_level > level || (pack.progress.practice_level === level && pack.progress.practice_score > score))) {
      level = pack.progress.practice_level;
      score = pack.progress.practice_score;
    }

    return (
      <section className="px-4 text-center" aria-labelledby="offline-practice-title">
        <h1 id="offline-practice-title" className="text-xl font-semibold text-[var(--blue-900)]">Offline Practice</h1>
        <p className="mt-2 text-sm text-[var(--muted)]">Each question has 20 seconds. Each level has 10 questions, and each correct answer gives 10 points.</p>
        {uid ? (
          <p className="mt-2 text-sm">Your progress is saved on this phone and syncs automatically when you are online. Offline Practice counts toward your personal progress.</p>
        ) : (
          <p className="mt-2 text-sm">Guest progress is saved on this phone only.</p>
        )}
        {pack && (
          <p className="mt-2 text-sm">
            {pack.questions.length} questions saved · {formatBytes(pack.compressed_bytes)} compressed
            {uid && <> · {pack.membership?.premium ? "Premium" : "Free"} (last known status)</>}
          </p>
        )}
        {level > 0 && <p className="mt-2 text-sm">Your best: level {level}, score {score}</p>}
        {pending > 0 && <p className="mt-2 text-sm">{pending} offline practice {pending === 1 ? "entry" : "entries"} waiting to sync.</p>}
        {notice && <p role="alert" className="mt-2 text-sm text-[var(--danger)]">{notice}</p>}
        {!pack && <p role="status" className="card mt-4 p-4 text-sm">No offline questions are saved yet. Connect to the internet once to download them.</p>}
        {run ? (
          <div className="mt-4 flex flex-col gap-2">
            <button type="button" className="btn-primary" onClick={resume}>
              {run.status === "finished" ? "See my score" : "Resume offline practice"}
            </button>
            <button type="button" className="btn-secondary" disabled={!pack?.questions.length} onClick={start}>Start a new round</button>
          </div>
        ) : (
          <button type="button" className="btn-primary mt-4" disabled={!pack?.questions.length} onClick={start}>Start practice</button>
        )}
      </section>
    );
  }

  const review = run.review;
  const question = shown?.current;
  const leftMs = question ? question.deadline_at - now : 0;
  const width = question ? Math.max(0, Math.min(100, (leftMs / 20000) * 100)) : 0;

  return (
    <div>
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</p>
      {notice && <p role="alert" className="px-4 text-sm text-[var(--danger)]">{notice}</p>}

      {review && !showScore && (
        <section className="no-select space-y-3 px-4">
          <h2 ref={heading} tabIndex={-1} className="card p-4 text-base font-medium">{review.question}</h2>
          <div className="space-y-2">
            {review.options.map((option) => {
              const correct = option.index === review.correct_index;
              const wrong = !review.timed_out && option.index === review.chosen_index && !correct;
              return (
                <button
                  key={option.index}
                  type="button"
                  className="card answer-btn"
                  style={correct ? { background: "#DCFCE7", borderColor: "#15803D" } : wrong ? { background: "#FEE2E2", borderColor: "#B42318" } : undefined}
                  disabled
                >
                  <span>{option.text}</span>
                  {correct && <span className="mt-1 block text-sm font-semibold">Correct answer</span>}
                  {wrong && <span className="mt-1 block text-sm font-semibold">Your answer</span>}
                </button>
              );
            })}
          </div>
          <p className="text-sm font-medium">{review.timed_out ? "Time is up" : "Not correct"}</p>
          {run.status === "finished" ? (
            <div className="flex flex-col gap-2">
              <button type="button" className="btn-primary" onClick={() => setShowScore(true)}>See my score</button>
              <button type="button" className="btn-secondary" onClick={start}>Try again</button>
              <button type="button" className="btn-secondary" onClick={close}>Back</button>
            </div>
          ) : (
            <button type="button" className="btn-primary" disabled={!continueReady} onClick={next}>Continue</button>
          )}
        </section>
      )}

      {question && !review && (
        <section className={`no-select space-y-3 px-4 ${flash === "correct" ? "rounded-2xl bg-green-100" : ""}`}>
          <div className="flex items-center justify-between text-sm">
            <span className="rounded-full bg-[var(--blue-100)] px-3 py-1 font-medium">Level {shown.level}</span>
            <span>Score {shown.score}</span>
            {shown.lives_total > 1 && <span>Lives {shown.lives_left}</span>}
          </div>
          <div className="timer-bar" aria-hidden="true"><span style={{ width: `${width}%` }} /></div>
          <p className="text-sm">Time left {Math.max(0, Math.ceil(leftMs / 1000))} seconds</p>
          <h2 ref={heading} tabIndex={-1} className="card p-4 text-base font-medium">{question.question}</h2>
          <div className="space-y-2" role="group" aria-label="Answer choices">
            {question.options.map((option) => (
              <button key={option.index} type="button" className="card answer-btn" disabled={locked} onClick={() => answer(option.index)}>
                {option.text}
              </button>
            ))}
          </div>
          {flash && <p className="text-sm font-medium">Correct</p>}
          <button type="button" className="btn-secondary" disabled={locked} onClick={close}>Back</button>
        </section>
      )}

      {run.status === "finished" && (showScore || !review) && (
        <section className="celebrate card mx-4 p-6 text-center">
          <h1 ref={heading} tabIndex={-1} className="text-xl font-semibold">Round finished</h1>
          <p className="mt-2">Score {run.score}</p>
          <p className="text-sm">Level {run.level}</p>
          <p className="mt-2 text-sm">{uid ? "Saved on this phone. Your progress syncs automatically when you are online." : "Guest progress is saved on this phone only."}</p>
          <div className="mt-4 flex flex-col gap-2">
            <button type="button" className="btn-primary" onClick={start}>Try again</button>
            <button type="button" className="btn-secondary" onClick={close}>Back</button>
          </div>
        </section>
      )}
    </div>
  );
}
