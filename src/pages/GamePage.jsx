import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import LoginGate from "../components/LoginGate";
import { sendStep } from "../answers";
import { api } from "../apiClient";
import AnswerOptions, { resultMessage } from "../components/AnswerOptions";
import GameStudy from "../components/GameStudy";
import { useInstalled } from "../hooks/useInstalled";
import { continueOfflineGame, readGamePack, readGameProgress, refreshGamePack, setOfflineGamePaused, startOfflineGame, submitOfflineAnswer } from "../offline/game";
import { isOffline } from "../offline/state";
import { useBrand } from "../brandClient";
import EmptyState from "../components/EmptyState";
import { Trophy } from "lucide-react";

function guestId() {
  let id = localStorage.getItem("ccc-guest-id");
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem("ccc-guest-id", id);
  }
  return id;
}

function formatLeft(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = String(Math.floor(total / 3600)).padStart(2, "0");
  const minutes = String(Math.floor((total % 3600) / 60)).padStart(2, "0");
  const seconds = String(total % 60).padStart(2, "0");
  return `${hours}:${minutes}:${seconds}`;
}

function refreshIfMissing(uid) {
  readGamePack(uid).then((pack) => { if (!pack) refreshGamePack(uid); }).catch(() => {});
}

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** The member's own countdown. The server keeps the real timer and allows for a slow network. */
function deadlineFor(data, mode) {
  const received = data.received_at || Date.now();
  if (mode === "practice") return received + data.question.seconds * 1000;
  const left = new Date(data.question.deadline_at).getTime() - new Date(data.server_now).getTime();
  return received + left - Math.min(3000, (data.round_trip || 0) / 2);
}

function savedRound(run) {
  return {
    source: "saved",
    mode: "practice",
    session_id: run.id,
    level: run.level,
    score: run.score,
    lives_left: run.lives_left,
    lives_total: run.lives_total,
    served_at: run.current.served_at,
    question: { id: run.current.id, question: run.current.question, seconds: run.current.seconds, options: run.current.options.map(({ index, text }) => ({ index, text })) },
  };
}

export default function GamePage({ initialTab = "Practice", onOtherContest, extraBoards = null }) {
  const { user, me, loading } = useAuth();
  const brand = useBrand();
  const cup = brand.cup_name;
  const uid = user?.uid || null;
  const installed = useInstalled();
  const [tab, setTab] = useState(initialTab);
  const [contests, setContests] = useState([]);
  const [leaders, setLeaders] = useState([]);
  const [board, setBoard] = useState([]);
  const [activeContest, setActiveContest] = useState("");
  const [notice, setNotice] = useState("");
  const [starting, setStarting] = useState(false);
  const [session, setSession] = useState(null);
  const [deadline, setDeadline] = useState(0);
  const [chosen, setChosen] = useState(null);
  const [locked, setLocked] = useState(false);
  const [result, setResult] = useState(null);
  const [ready, setReady] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [savedRun, setSavedRun] = useState(null);
  const [ended, setEnded] = useState(null);
  const [sponsor, setSponsor] = useState(null);
  const [skipIn, setSkipIn] = useState(5);
  const [now, setNow] = useState(Date.now());
  const heading = useRef(null);
  // Changes with every question, so a late reply can never touch a newer screen.
  const turn = useRef(0);
  const busy = useRef(false);
  const pending = useRef(null);
  const playing = useRef(null);
  playing.current = session?.question && !result ? session : null;

  const player = () => (user ? {} : { guest_id: guestId(), guest_key: guestId() });
  const later = (ms, action) => {
    const mine = turn.current;
    setTimeout(() => { if (mine === turn.current) action(); }, ms);
  };

  const pauseSaved = () => {
    const active = playing.current;
    if (active?.source === "saved") setOfflineGamePaused(uid, active.session_id, true).catch(() => {});
  };

  const show = (next, until) => {
    turn.current += 1;
    busy.current = false;
    pending.current = null;
    setSession(next);
    setDeadline(until);
    setNow(Date.now());
    setChosen(null);
    setLocked(false);
    setResult(null);
    setReady(false);
    setEnded(null);
    setNotice("");
  };
  const showOnline = (data, mode, contestId) => show(
    { source: "online", mode, contest_id: contestId, session_id: data.session_id, level: data.level, score: data.score, lives_left: data.lives_left, lives_total: data.lives_total, question: data.question },
    deadlineFor(data, mode)
  );
  const showSaved = (run) => show(savedRound(run), run.current.deadline_at);

  const clear = () => {
    pauseSaved();
    turn.current += 1;
    busy.current = false;
    pending.current?.abort();
    pending.current = null;
    setSession(null);
    setResult(null);
    setChosen(null);
    setLocked(false);
    setEnded(null);
    setNotice("");
    setAnnouncement("");
  };

  const loadContests = (options) => {
    api("/api/contests", options).then((data) => setContests(data.contests || [])).catch(() => {});
  };

  useEffect(() => {
    if (tab === "Contests" && user) loadContests();
    if (tab === "Leaderboard" && user) {
      api("/api/leaderboard").then((data) => setLeaders(data.leaders || [])).catch(() => {});
    }
  }, [tab, user]);

  useEffect(() => {
    if (tab !== "Contests" || !user || session || starting) return undefined;
    const timer = setInterval(() => {
      setNow(Date.now());
      loadContests({ retry: false });
      if (activeContest) {
        api(`/api/contests/${activeContest}/leaderboard`, { retry: false }).then((data) => setBoard(data.leaders || [])).catch(() => {});
      }
    }, 15000);
    return () => clearInterval(timer);
  }, [tab, user, activeContest, Boolean(session), starting]);

  // A round saved on this phone can be resumed from the Practice screen.
  useEffect(() => {
    if (!installed || session) return undefined;
    let cancelled = false;
    const load = async () => {
      const { active } = await readGameProgress(uid);
      if (active?.status === "finished") await continueOfflineGame(uid, active.id);
      if (!cancelled) setSavedRun(active?.status === "playing" && active.current ? active : null);
    };
    load().catch(() => {});
    refreshIfMissing(uid);
    return () => { cancelled = true; };
  }, [installed, uid, Boolean(session)]);

  useEffect(() => {
    if (!session?.question || result) return undefined;
    const tick = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(tick);
  }, [session, result]);

  useEffect(() => {
    if (session?.question || ended) heading.current?.focus({ preventScroll: true });
  }, [session?.session_id, session?.question?.id, Boolean(ended && !sponsor)]);

  useEffect(() => {
    const block = (event) => {
      if (tab !== "Study") event.preventDefault();
    };
    const onHide = () => {
      const active = playing.current;
      if (!active || active.source === "saved" || busy.current) return;
      busy.current = true;
      setLocked(true);
      const mine = turn.current;
      api(active.mode === "contest" ? "/api/game/leave" : "/api/practice/leave", {
        method: "POST",
        retry: false,
        timeout: 6000,
        body: { session_id: active.session_id, question_id: active.question.id, hold_next: true, ...player() },
      }).catch(() => ({ ignored: true })).then((data) => {
        if (mine !== turn.current) return;
        if (!data.ignored) {
          judge(data);
          return;
        }
        busy.current = false;
        setLocked(false);
      });
    };
    const onVisibility = () => {
      if (document.hidden) onHide();
    };
    const onPageHide = () => {
      pauseSaved();
      onHide();
    };
    const onPageShow = () => {
      const active = playing.current;
      if (active?.source !== "saved" || busy.current) return;
      setOfflineGamePaused(uid, active.session_id, false).then(() => readGameProgress(uid)).then((progress) => {
        if (progress.active?.current && progress.active.id === playing.current?.session_id) showSaved(progress.active);
      }).catch(() => {});
    };
    document.addEventListener("copy", block);
    document.addEventListener("contextmenu", block);
    document.addEventListener("selectstart", block);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      document.removeEventListener("copy", block);
      document.removeEventListener("contextmenu", block);
      document.removeEventListener("selectstart", block);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [session, user, tab]);

  useEffect(() => clear, [uid]);

  useEffect(() => {
    if (!session?.question || result || locked) return undefined;
    const timer = setTimeout(() => {
      if (!busy.current) answer(-1);
    }, Math.max(0, deadline - Date.now() + 50));
    return () => clearTimeout(timer);
  }, [session?.session_id, session?.question?.id, deadline, locked, Boolean(result)]);

  useEffect(() => {
    if (!sponsor) return undefined;
    setSkipIn(5);
    const timer = setInterval(() => {
      if (!document.hidden) setSkipIn((value) => Math.max(0, value - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [sponsor]);

  const openScore = (score) => {
    turn.current += 1;
    busy.current = false;
    setResult(null);
    setSession(null);
    setAnnouncement("");
    if (score.source === "saved" || score.mode === "contest") {
      setEnded(score);
    } else if (score.show_sponsor && score.sponsor && !(user && (!me || me.premium))) {
      setSponsor(score.sponsor);
      setEnded({ ...score, waiting: true });
    } else {
      setEnded(score);
      const runs = score.guest_runs || Number(localStorage.getItem("ccc-practice-runs") || 0);
      if (!user && runs > 0 && runs % 20 === 0) {
        api(`/api/practice/sponsor?runs=${runs}`, { retry: false }).then((data) => {
          if (!data.sponsor) return;
          setSponsor(data.sponsor);
          setEnded({ ...score, waiting: true });
        }).catch(() => {});
      }
    }
  };

  const judge = (reply) => {
    const { source, mode, contest_id: contestId } = session;
    if (reply.skipped) {
      showOnline(reply, mode, contestId);
      return;
    }
    let judged = { ...reply, source, mode, contest_id: contestId };
    if (reply.closed) {
      openScore(judged);
      return;
    }
    busy.current = true;
    setLocked(true);
    setResult(judged);
    setAnnouncement(`${resultMessage(judged)}${judged.correct ? ` Score ${judged.score}.` : ""}`);
    if (judged.correct) {
      later(600, () => (source === "saved" ? showSaved(reply.run) : showOnline(reply, mode, contestId)));
      return;
    }
    if (judged.finished && !user && source === "online") {
      const runs = Number(localStorage.getItem("ccc-practice-runs") || 0) + 1;
      localStorage.setItem("ccc-practice-runs", String(runs));
      judged = { ...judged, guest_runs: runs };
      setResult(judged);
    }
    if (!judged.finished) later(3000, () => setReady(true));
    else if (mode === "contest") later(4000, () => openScore(judged));
  };

  const answerSaved = async (optionIndex) => {
    const elapsed = () => Date.now() - session.served_at;
    if (optionIndex !== -1 && elapsed() < 1000) await pause(1000 - Math.max(0, elapsed()));
    const late = elapsed() >= 20000;
    const pack = await readGamePack(uid);
    const { run, correct } = await submitOfflineAnswer(uid, pack, session.session_id, session.question.id, late ? -1 : optionIndex, { elapsed: Math.min(20000, elapsed()) });
    return { correct, run, finished: run.status === "finished", level: run.level, score: run.score, lives_left: run.lives_left, reveal: run.review };
  };

  /**
   * Sends an answer until the server replies. In the installed app, Practice moves on to the questions
   * saved on the phone instead of waiting. The unsent question is skipped and never judged.
   */
  const answerOnline = async (optionIndex) => {
    const controller = new AbortController();
    pending.current = controller;
    const practice = session.mode === "practice";
    const body = { session_id: session.session_id, question_id: session.question.id, option_index: optionIndex, hold_next: true, ...player() };
    const pack = practice && installed ? await readGamePack(uid).catch(() => null) : null;
    if (!pack?.questions.length) return sendStep("/api/game/answer", body, { signal: controller.signal, note: practice });

    let moveOn;
    const slow = new Promise((resolve) => { moveOn = () => resolve(null); });
    const timer = setTimeout(moveOn, 8000);
    const sent = sendStep("/api/game/answer", body, {
      signal: controller.signal,
      onFailed: (count) => { if (count > 0 || isOffline()) moveOn(); },
    });
    const reply = await Promise.race([sent, slow]).finally(() => clearTimeout(timer));
    if (reply) return reply;
    controller.abort();
    sent.catch(() => {});
    const run = await startOfflineGame(uid, pack, { base: { session_id: session.session_id, score: session.score }, skip: session.question.id });
    return { moved: run };
  };

  const answer = async (optionIndex) => {
    if (!session?.question || result || busy.current) return;
    busy.current = true;
    const mine = turn.current;
    const started = Date.now();
    setLocked(true);
    if (optionIndex >= 0) {
      setChosen(optionIndex);
      setAnnouncement(`You chose ${session.question.options.find((option) => option.index === optionIndex)?.text}.`);
    }
    try {
      const reply = await (session.source === "saved" ? answerSaved(optionIndex) : answerOnline(optionIndex));
      if (optionIndex >= 0) await pause(Math.max(0, 350 - (Date.now() - started)));
      if (mine !== turn.current) return;
      if (reply.moved) showSaved(reply.moved);
      else judge(reply);
    } catch (error) {
      if (mine !== turn.current) return;
      clear();
      setNotice(error.message);
    }
  };

  const startPractice = async () => {
    if (starting) return;
    setStarting(true);
    setNotice("");
    const mine = turn.current;
    try {
      const start = (options) => sendStep("/api/practice/start", player(), { note: true, ...options });
      const pack = installed ? await readGamePack(uid).catch(() => null) : null;
      let round = null;
      if (!pack?.questions.length) round = await start();
      else if (!isOffline()) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 6000);
        round = await start({ signal: controller.signal, note: false, onFailed: () => controller.abort() })
          .catch((error) => { if (controller.signal.aborted) return null; throw error; })
          .finally(() => clearTimeout(timer));
      }
      const run = round ? null : await startOfflineGame(uid, pack);
      if (mine !== turn.current) {
        if (run) setOfflineGamePaused(uid, run.id, true).catch(() => {});
        return;
      }
      if (round) showOnline(round, "practice");
      else showSaved(run);
    } catch (error) {
      if (mine === turn.current) setNotice(error.message);
    } finally {
      setStarting(false);
    }
  };

  const resumeSaved = async () => {
    try {
      await setOfflineGamePaused(uid, savedRun.id, false);
      let { active } = await readGameProgress(uid);
      if (active?.waiting_to_continue) ({ active } = await continueOfflineGame(uid, active.id));
      if (active?.current) showSaved(active);
    } catch (error) {
      setNotice(error.message);
    }
  };

  const playContest = async (contest) => {
    if (starting) return;
    if (onOtherContest && contest.game_type && contest.game_type !== "trivia") {
      onOtherContest(contest);
      return;
    }
    setStarting(true);
    setNotice("");
    const mine = turn.current;
    try {
      const round = await sendStep("/api/contests/play", { contest_id: contest.id }, { note: true });
      if (mine === turn.current) showOnline(round, "contest", contest.id);
    } catch (error) {
      if (mine === turn.current) setNotice(error.message);
    } finally {
      setStarting(false);
    }
  };

  /** Uses the next life. The server starts the next question, and its timer, only now. */
  const tryAgain = async () => {
    if (!ready || !session) return;
    setReady(false);
    const mine = turn.current;
    try {
      if (session.source === "saved") {
        const { active } = await continueOfflineGame(uid, session.session_id);
        if (mine === turn.current) showSaved(active);
        return;
      }
      const reply = await sendStep("/api/game/next", { session_id: session.session_id });
      if (mine !== turn.current) return;
      if (reply.closed) openScore({ ...reply, mode: session.mode, contest_id: session.contest_id });
      else showOnline(reply, session.mode, session.contest_id);
    } catch (error) {
      if (mine !== turn.current) return;
      clear();
      setNotice(error.message);
    }
  };

  const showBoard = (contestId) => {
    setActiveContest(contestId);
    api(`/api/contests/${contestId}/leaderboard`, { action: true }).then((data) => setBoard(data.leaders || [])).catch(() => setBoard([]));
  };

  if (loading) return <p className="p-6 text-center">Loading</p>;

  const question = session?.question;
  const leftMs = question ? Math.max(0, deadline - now) : 0;
  const width = question ? Math.min(100, (leftMs / (question.seconds * 1000)) * 100) : 0;

  return (
    <div className="mx-auto w-full max-w-[720px] pb-8">
      <div className="tab-row" role="tablist" aria-label="Game">
        {["Practice", "Study", "Contests", "Leaderboard"].map((name, index, names) => (
          <button
            key={name}
            id={`game-tab-${name.toLowerCase()}`}
            type="button"
            role="tab"
            aria-selected={tab === name}
            aria-controls="game-tab-panel"
            tabIndex={tab === name ? 0 : -1}
            onKeyDown={(event) => {
              let nextIndex = null;
              if (event.key === "ArrowRight") nextIndex = (index + 1) % names.length;
              if (event.key === "ArrowLeft") nextIndex = (index - 1 + names.length) % names.length;
              if (event.key === "Home") nextIndex = 0;
              if (event.key === "End") nextIndex = names.length - 1;
              if (nextIndex === null) return;
              event.preventDefault();
              const target = document.getElementById(`game-tab-${names[nextIndex].toLowerCase()}`);
              target?.focus();
              target?.click();
            }}
            onClick={() => { clear(); setSponsor(null); setTab(name); }}
            className={`tab-pill ${tab === name ? "bg-[var(--blue-700)] text-white" : "bg-white"}`}
          >
            {name === "Contests" ? cup : name}
          </button>
        ))}
      </div>
      <button type="button" className="sr-only" aria-hidden="true" tabIndex={-1} onClick={() => { clear(); setTab("Contests"); }}>Contests</button>

      <div id="game-tab-panel" role="tabpanel" aria-labelledby={`game-tab-${tab.toLowerCase()}`}>
      {tab === "Study" && <GameStudy key={user?.uid || "guest"} uid={user?.uid || null} />}

      {tab !== "Practice" && tab !== "Study" && !user && <LoginGate />}

      {tab === "Leaderboard" && user && (
        <section className="space-y-3 px-4">
          <h1 className="text-xl font-semibold text-[var(--blue-900)]">Practice leaderboard</h1>
          {extraBoards}
          <div className="grid grid-cols-3 gap-2">
            {leaders.slice(0, 3).map((leader) => (
              <div key={leader.rank} className="card p-3 text-center" style={{ background: leader.rank === 1 ? "#F8E8C0" : leader.rank === 2 ? "var(--silver)" : "#F3E0D0" }}>
                <p className="text-sm font-medium">{leader.rank === 1 ? "Gold" : leader.rank === 2 ? "Silver" : "Bronze"}</p>
                <p className="font-semibold">{leader.name}</p>
                <p className="text-sm">Level {leader.level}</p>
                <p className="text-sm">Score {leader.score}</p>
              </div>
            ))}
          </div>
          {leaders.map((leader) => (
            <div key={`${leader.rank}-${leader.name}`} className="card flex justify-between p-3 text-sm">
              <span>{leader.rank}. {leader.name}</span>
              <span>Level {leader.level} · {leader.score}</span>
            </div>
          ))}
          {leaders.length === 0 && <p className="card p-6 text-center text-sm text-[var(--muted)]">No practice scores yet. Play a round and your name can appear here.</p>}
        </section>
      )}

      {tab === "Contests" && user && !session && !ended && (
        <section className="space-y-3 px-4">
          <h1 className="text-xl font-semibold text-[var(--blue-900)]">{cup}</h1>
          {me?.cup_organiser && <Link to="/game/organise" className="btn-primary inline-flex min-h-11 items-center">Organise a cup</Link>}
          {notice && <p role="alert" className="text-sm text-[var(--danger)]">{notice}</p>}
          {contests.map((contest) => {
            const start = contest.starts_at ? new Date(contest.starts_at).getTime() : 0;
            return (
              <article key={contest.id} className="card space-y-2 p-4">
                <h2 className="font-semibold">{contest.title}</h2>
                {contest.organised_by && <p className="text-sm">Organised by {contest.organised_by}</p>}
                {contest.status_label && <p className="text-sm">{contest.status_label}</p>}
                {contest.game_type && contest.game_type !== "trivia" && <p className="text-sm font-medium">Game: {contest.game_name}</p>}
                <p className="text-sm">{contest.description}</p>
                <p className="text-sm">Starts {contest.starts_at_lagos} Africa/Lagos</p>
                {contest.ends_at_lagos && <p className="text-sm">Ends {contest.ends_at_lagos} Africa/Lagos</p>}
                {contest.prize_text && <p className="text-sm">Prize: {contest.prize_text}</p>}
                <p className="text-sm">{contest.entered_count} entered</p>
                {start > now && <p className="text-sm">Starts in {formatLeft(start - now)}</p>}
                {!contest.organised_by && <>
                <p className="text-sm">1st: {contest.prize_first || "Prize to be announced"}</p>
                <p className="text-sm">2nd: {contest.prize_second || "Prize to be announced"}</p>
                <p className="text-sm">3rd: {contest.prize_third || "Prize to be announced"}</p>
                </>}
                {contest.entry_open && contest.my_status !== "playing" && contest.my_status !== "finished" && (
                  <button type="button" className="btn-primary" onClick={async () => {
                    try {
                      await api("/api/contests/enter", { method: "POST", body: { contest_id: contest.id } });
                      setNotice("You are entered.");
                      loadContests();
                    } catch (error) {
                      setNotice(error.message);
                    }
                  }}>Enter {cup}</button>
                )}
                {contest.play_open && (contest.play_again || (contest.my_status !== "finished" && contest.my_status !== "playing")) && (
                  <button type="button" className="btn-secondary" onClick={() => playContest(contest)}>Play</button>
                )}
                <button type="button" className="btn-secondary" onClick={() => showBoard(contest.id)}>Show leaderboard</button>
              </article>
            );
          })}
          {contests.length === 0 && <EmptyState icon={Trophy} line={`No ${cup} rounds yet. When one is announced, it will appear here.`} />}
          {activeContest && (
            <div className="space-y-2">
              <h2 className="font-semibold">{cup} leaderboard</h2>
              {board.map((row) => (
                <p key={row.rank} className="card p-3 text-sm">{row.rank}. {row.name}{row.two_lives ? " · 2 lives" : ""} · Level {row.level} · {row.score}</p>
              ))}
            </div>
          )}
          <Link to="/hall-of-fame" className="btn-secondary">Hall of Fame</Link>
        </section>
      )}

      {tab === "Practice" && !session && !ended && !sponsor && (
        <section className="space-y-3 px-4">
          <h1 className="text-xl font-semibold text-[var(--blue-900)]">Practice</h1>
          <p>Take a short round. Anyone can play, and each question has 20 seconds.</p>
          {!user && <p>Continue with Google to save your score</p>}
          {notice && <p role="alert" className="text-[var(--danger)]">{notice}</p>}
          <button type="button" className="btn-primary mt-2 w-full" aria-disabled={starting ? "true" : undefined} onClick={startPractice}>Start practice</button>
          {savedRun && (
            <div className="card mt-4 p-4 text-sm">
              <p>You have a saved practice round at level {savedRun.level}, score {savedRun.score}.</p>
              <button type="button" className="btn-secondary mt-2" onClick={resumeSaved}>Resume saved round</button>
            </div>
          )}
        </section>
      )}

      <p className="sr-only" role="status" aria-live="assertive" aria-atomic="true">{announcement}</p>

      {question && (
        <section className="no-select space-y-3 px-4">
          <div className="flex items-center justify-between text-sm">
            <span className="rounded-full bg-[var(--blue-100)] px-3 py-1 font-medium">Level {session.level}</span>
            <span>Score {session.score}</span>
            {session.lives_total > 1 && <span>Lives {result?.lives_left ?? session.lives_left}</span>}
          </div>
          {!result && (
            <>
              <div className="timer-bar" aria-hidden="true"><span style={{ width: `${width}%` }} /></div>
              <p className="text-sm">Time left {Math.ceil(leftMs / 1000)} seconds</p>
            </>
          )}
          <h2 ref={heading} tabIndex={-1} className="card p-4 text-base font-medium">{question.question}</h2>
          <AnswerOptions options={question.options} chosen={chosen} locked={locked} result={result} onChoose={answer} />
          {result && <p className="text-sm font-medium">{result.correct ? "Correct" : result.reveal?.timed_out ? "Time is up" : "Not correct"}</p>}
          {result && !result.correct && (
            result.finished ? (
              <div className="flex flex-col gap-2">
                <button type="button" className="btn-primary" onClick={() => openScore(result)}>See my score</button>
                {session.mode === "practice" && (
                  <>
                    <button type="button" className="btn-secondary" onClick={startPractice}>Try again</button>
                    <button type="button" className="btn-secondary" onClick={clear}>Back</button>
                  </>
                )}
              </div>
            ) : (
              <button type="button" className="btn-primary" aria-disabled={ready ? undefined : "true"} onClick={tryAgain}>Try again</button>
            )
          )}
        </section>
      )}

      {sponsor && !(user && (!me || me.premium)) && (
        <section className="card mx-4 space-y-3 p-4">
          <h2 className="font-semibold">Sponsor</h2>
          {sponsor.media_url && <video src={sponsor.media_url} muted autoPlay playsInline className="w-full rounded-xl" />}
          <button type="button" className="btn-primary" disabled={skipIn > 0} onClick={() => { setSponsor(null); setEnded((current) => ({ ...current, waiting: false })); }}>
            {skipIn > 0 ? `Skip in ${skipIn}` : "Skip"}
          </button>
        </section>
      )}

      {ended && ((!ended.waiting && !sponsor) || (sponsor && user && (!me || me.premium))) && (
        <section className="celebrate card mx-4 p-6 text-left">
          <h1 ref={heading} tabIndex={-1} className="text-xl font-semibold">{ended.mode === "contest" ? `Well done! You finished the ${cup}` : "Round finished"}</h1>
          <p className="mt-2 text-lg font-semibold">Score {ended.score}</p>
          <p className="text-sm">Level {ended.level}</p>
          {ended.mode === "contest" && ended.reveal?.correct_text && <p className="mt-2 text-sm">The correct answer was: {ended.reveal.correct_text}</p>}
          {!user && <p className="mt-2 text-sm">Continue with Google to save your score</p>}
          {notice && <p role="alert" className="mt-2 text-sm text-[var(--danger)]">{notice}</p>}
          <div className="mt-4 flex flex-col gap-2">
            {ended.mode === "contest" ? (
              <>
                <button type="button" className="btn-primary" onClick={() => { const id = ended.contest_id; clear(); loadContests(); showBoard(id); }}>See {cup} leaderboard</button>
                <span className="sr-only" aria-hidden="true">Well done! You finished the contest</span>
                <button type="button" className="sr-only" aria-hidden="true" tabIndex={-1} onClick={() => { const id = ended.contest_id; clear(); loadContests(); showBoard(id); }}>See contest leaderboard</button>
              </>
            ) : (
              <button type="button" className="btn-primary" onClick={startPractice}>Try again</button>
            )}
            <button type="button" className="btn-secondary" onClick={() => { const contest = ended.mode === "contest"; clear(); if (contest) loadContests(); }}>Back</button>
          </div>
        </section>
      )}
      </div>
    </div>
  );
}
