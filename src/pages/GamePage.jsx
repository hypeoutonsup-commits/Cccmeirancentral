import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import LoginGate from "../components/LoginGate";
import { api } from "../apiClient";
import { useOnline } from "../components/OfflineStatus";
import OfflinePractice from "../components/OfflinePractice";
import GameStudy from "../components/GameStudy";
import { isOffline } from "../offline/state";
import { INSTALL_MESSAGE, isInstalled } from "../offline/installed";

function offlinePracticeMessage() {
  return isInstalled() ? "You are offline. Start offline practice to continue." : `You are offline. ${INSTALL_MESSAGE}.`;
}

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

export default function GamePage() {
  const { user, me, loading } = useAuth();
  const online = useOnline();
  const [tab, setTab] = useState("Practice");
  const [locked, setLocked] = useState(false);
  const [contests, setContests] = useState([]);
  const [leaders, setLeaders] = useState([]);
  const [board, setBoard] = useState([]);
  const [activeContest, setActiveContest] = useState("");
  const [notice, setNotice] = useState("");
  const [session, setSession] = useState(null);
  const [flash, setFlash] = useState("");
  const [review, setReview] = useState(null);
  const [continueReady, setContinueReady] = useState(false);
  const [ended, setEnded] = useState(null);
  const [sponsor, setSponsor] = useState(null);
  const [skipIn, setSkipIn] = useState(5);
  const [now, setNow] = useState(Date.now());
  const answering = useRef(false);

  const loadContests = () => {
    api("/api/contests").then((data) => setContests(data.contests || [])).catch(() => setContests([]));
  };

  useEffect(() => {
    if (!online) return;
    if (tab === "Contests" && user) loadContests();
    if (tab === "Leaderboard" && user) {
      api("/api/leaderboard").then((data) => setLeaders(data.leaders || [])).catch(() => setLeaders([]));
    }
  }, [tab, user, online]);

  useEffect(() => {
    if (tab !== "Contests" || !user || !online) return undefined;
    const timer = setInterval(() => {
      setNow(Date.now());
      loadContests();
      if (activeContest) {
        api(`/api/contests/${activeContest}/leaderboard`).then((data) => setBoard(data.leaders || [])).catch(() => {});
      }
    }, 15000);
    return () => clearInterval(timer);
  }, [tab, user, activeContest, online]);

  useEffect(() => {
    if (!session?.question) return undefined;
    const tick = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(tick);
  }, [session]);

  useEffect(() => {
    const block = (event) => {
      if (tab !== "Study") event.preventDefault();
    };
    const onHide = () => {
      if (!session?.question || answering.current || isOffline()) return;
      answering.current = true;
      api(session.mode === "contest" ? "/api/game/leave" : "/api/practice/leave", {
        method: "POST",
        body: { session_id: session.session_id, guest_id: user ? undefined : guestId(), guest_key: user ? undefined : guestId() },
      }).then(applyResult).catch(() => {}).finally(() => {
        answering.current = false;
      });
    };
    const onVisibility = () => {
      if (document.hidden) onHide();
    };
    document.addEventListener("copy", block);
    document.addEventListener("contextmenu", block);
    document.addEventListener("selectstart", block);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onHide);
    return () => {
      document.removeEventListener("copy", block);
      document.removeEventListener("contextmenu", block);
      document.removeEventListener("selectstart", block);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onHide);
    };
  }, [session, user, tab]);

  useEffect(() => {
    if (!session?.question || review) return undefined;
    const left = new Date(session.question.deadline_at).getTime() - Date.now();
    const timer = setTimeout(() => {
      if (!answering.current) answer(-1);
    }, Math.max(0, left + 50));
    return () => clearTimeout(timer);
  }, [session?.question?.id, review]);

  useEffect(() => {
    if (!sponsor) return undefined;
    setSkipIn(5);
    const timer = setInterval(() => {
      if (!document.hidden) setSkipIn((value) => Math.max(0, value - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [sponsor]);

  const openScore = (result) => {
    setReview(null);
    setSession(null);
    const finish = () => setEnded(result);
    if (isOffline()) {
      setSponsor(null);
      finish();
    } else if (result.show_sponsor && result.sponsor && !(user && (!me || me.premium))) {
      setSponsor(result.sponsor);
      setEnded({ ...result, waiting: true });
    } else if (!user) {
      const runs = result.guest_runs || Number(localStorage.getItem("ccc-practice-runs") || 0);
      if (runs % 20 === 0 && runs > 0) {
        api(`/api/practice/sponsor?runs=${runs}`).then((data) => {
          if (data.sponsor) {
            setSponsor(data.sponsor);
            setEnded({ ...result, waiting: true });
          } else finish();
        }).catch(finish);
      } else finish();
    } else finish();
  };

  const applyResult = (result) => {
    if (result.correct) {
      setFlash("correct");
      window.setTimeout(() => {
        setFlash("");
        if (result.finished) openScore(result);
        else setSession((current) => ({ ...current, ...result, question: result.question }));
      }, 600);
      return;
    }
    setFlash("wrong");
    setContinueReady(false);
    if (result.finished && !user) {
      const runs = Number(localStorage.getItem("ccc-practice-runs") || 0) + 1;
      localStorage.setItem("ccc-practice-runs", String(runs));
      result = { ...result, guest_runs: runs };
    }
    setReview(result);
    answering.current = true;
    if (!result.finished) {
      window.setTimeout(() => setContinueReady(true), 3000);
    }
  };

  const continuePlay = () => {
    if (!review || review.finished || !continueReady) return;
    const next = review;
    setReview(null);
    setFlash("");
    setSession((current) => ({ ...current, ...next, question: next.question }));
    answering.current = false;
    setLocked(false);
  };

  const answer = async (optionIndex) => {
    if (!session || answering.current) return;
    if (isOffline()) {
      setNotice(session.mode === "contest" ? "Contests need internet" : offlinePracticeMessage());
      return;
    }
    answering.current = true;
    setLocked(true);
    let hold = false;
    try {
      const result = await api("/api/game/answer", {
        method: "POST",
        body: { session_id: session.session_id, option_index: optionIndex, guest_id: user ? undefined : guestId(), guest_key: user ? undefined : guestId() },
      });
      hold = true;
      applyResult(result);
      if (result.correct) {
        window.setTimeout(() => {
          answering.current = false;
          setLocked(false);
        }, 600);
      }
    } catch (error) {
      if (error.data?.timed_out) {
        hold = true;
        applyResult(error.data);
      } else setNotice(error.message);
    } finally {
      if (!hold) {
        answering.current = false;
        setLocked(false);
      }
    }
  };

  const startPractice = async () => {
    setNotice("");
    setEnded(null);
    setReview(null);
    answering.current = false;
    setLocked(false);
    if (isOffline()) {
      setSession(null);
      return;
    }
    try {
      const started = await api("/api/practice/start", { method: "POST", body: { guest_id: guestId(), guest_key: guestId() } });
      setSession({ ...started, mode: "practice" });
    } catch (error) {
      if (error.offline) {
        setSession(null);
        setNotice(offlinePracticeMessage());
        return;
      }
      throw error;
    }
  };

  if (loading) return <p className="p-6 text-center">Loading</p>;

  const question = session?.question;
  const leftMs = question ? new Date(question.deadline_at).getTime() - now : 0;
  const width = question ? Math.max(0, Math.min(100, (leftMs / (question.seconds * 1000)) * 100)) : 0;

  return (
    <div className="mx-auto w-full max-w-[720px] pb-8">
      <div className="flex flex-wrap gap-2 px-4 py-3" role="tablist" aria-label="Game">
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
            onClick={() => { setTab(name); setSession(null); setEnded(null); setReview(null); setNotice(""); answering.current = false; setLocked(false); }}
            className={`min-h-11 rounded-full px-4 text-sm ${tab === name ? "bg-[var(--blue-700)] text-white" : "bg-white"}`}
          >
            {name}
            {name === "Contests" && !online && <span className="block text-xs">Contests need internet</span>}
          </button>
        ))}
      </div>

      <div id="game-tab-panel" role="tabpanel" aria-labelledby={`game-tab-${tab.toLowerCase()}`}>
      {tab === "Study" && <GameStudy key={user?.uid || "guest"} uid={user?.uid || null} online={online} />}

      {tab === "Contests" && !online && (
        <section className="px-4">
          <h1 className="text-xl font-semibold text-[var(--blue-900)]">Contests</h1>
          <p role="status" className="card mt-3 p-4 text-sm">Contests need internet</p>
        </section>
      )}

      {tab !== "Practice" && tab !== "Study" && !user && (tab !== "Contests" || online) && <LoginGate />}

      {tab === "Leaderboard" && user && (
        <section className="space-y-3 px-4">
          <h1 className="text-xl font-semibold text-[var(--blue-900)]">Practice leaderboard</h1>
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

      {tab === "Contests" && user && !session && online && (
        <section className="space-y-3 px-4">
          <h1 className="text-xl font-semibold text-[var(--blue-900)]">Contests</h1>
          {notice && <p role="alert" className="text-sm text-[var(--danger)]">{notice}</p>}
          {contests.map((contest) => {
            const start = contest.starts_at ? new Date(contest.starts_at).getTime() : 0;
            return (
              <article key={contest.id} className="card space-y-2 p-4">
                <h2 className="font-semibold">{contest.title}</h2>
                <p className="text-sm">{contest.description}</p>
                <p className="text-sm">Starts {contest.starts_at_lagos} Africa/Lagos</p>
                <p className="text-sm">{contest.entered_count} entered</p>
                {start > now && <p className="text-sm">Starts in {formatLeft(start - now)}</p>}
                <p className="text-sm">1st: {contest.prize_first || "Prize to be announced"}</p>
                <p className="text-sm">2nd: {contest.prize_second || "Prize to be announced"}</p>
                <p className="text-sm">3rd: {contest.prize_third || "Prize to be announced"}</p>
                {contest.entry_open && contest.my_status !== "playing" && contest.my_status !== "finished" && (
                  <button type="button" className="btn-primary" onClick={async () => {
                    try {
                      await api("/api/contests/enter", { method: "POST", body: { contest_id: contest.id } });
                      setNotice("You are entered.");
                      loadContests();
                    } catch (error) {
                      setNotice(error.message);
                    }
                  }}>Enter contest</button>
                )}
                {contest.play_open && contest.my_status !== "finished" && contest.my_status !== "playing" && (
                  <button type="button" className="btn-secondary" onClick={async () => {
                    try {
                      const started = await api("/api/contests/play", { method: "POST", body: { contest_id: contest.id } });
                      setSession({ ...started, mode: "contest" });
                    } catch (error) {
                      setNotice(error.message);
                    }
                  }}>Play</button>
                )}
                <button type="button" className="btn-secondary" onClick={() => {
                  setActiveContest(contest.id);
                  api(`/api/contests/${contest.id}/leaderboard`).then((data) => setBoard(data.leaders || [])).catch(() => setBoard([]));
                }}>Show leaderboard</button>
              </article>
            );
          })}
          {contests.length === 0 && <p className="card p-6 text-center text-sm text-[var(--muted)]">No contests yet. When a contest is announced, it will appear here.</p>}
          {activeContest && (
            <div className="space-y-2">
              <h2 className="font-semibold">Contest leaderboard</h2>
              {board.map((row) => (
                <p key={row.rank} className="card p-3 text-sm">{row.rank}. {row.name}{row.two_lives ? " · 2 lives" : ""} · Level {row.level} · {row.score}</p>
              ))}
            </div>
          )}
          <Link to="/hall-of-fame" className="btn-secondary">Hall of Fame</Link>
        </section>
      )}

      {tab === "Practice" && online && !session && !ended && !sponsor && (
        <section className="px-4 text-center">
          <h1 className="text-xl font-semibold text-[var(--blue-900)]">Practice</h1>
          <p className="mt-2 text-sm text-[var(--muted)]">Anyone can play practice. Each question has 20 seconds.</p>
          {!user && <p className="mt-2 text-sm">Login with Google to save your score</p>}
          {notice && <p role="alert" className="mt-2 text-sm text-[var(--danger)]">{notice}</p>}
          <button type="button" className="btn-primary mt-4" onClick={() => startPractice().catch((error) => setNotice(error.message))}>Start practice</button>
        </section>
      )}

      {tab === "Practice" && (!online || (!session && !ended && !sponsor)) && (
        <div className={online ? "px-4 text-center" : undefined}>
          <OfflinePractice key={user?.uid || "guest"} uid={user?.uid || null} online={online} />
        </div>
      )}

      {online && review?.reveal && (
        <section className="no-select space-y-3 px-4">
          <h2 className="card p-4 text-base font-medium">{review.reveal.question}</h2>
          <div className="space-y-2">
            {review.reveal.options.map((option) => {
              const correct = option.index === review.reveal.correct_index;
              const wrong = !review.reveal.timed_out && option.index === review.reveal.chosen_index && !correct;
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
          <p className="sr-only" aria-live="assertive">
            {review.reveal.timed_out || review.reveal.chosen_index == null
              ? `Time is up. Correct answer: ${review.reveal.correct_text}`
              : `Not correct. Correct answer: ${review.reveal.correct_text}. Your answer: ${review.reveal.chosen_text}`}
          </p>
          <p className="text-sm font-medium">{review.reveal.timed_out ? "Time is up" : "Not correct"}</p>
          {review.finished ? (
            <div className="flex flex-col gap-2">
              <button type="button" className="btn-primary" onClick={() => openScore(review)}>See my score</button>
              <button type="button" className="btn-secondary" onClick={() => { setReview(null); setSession(null); setEnded(null); if (tab === "Practice") startPractice().catch((error) => setNotice(error.message)); }}>Try again</button>
              <button type="button" className="btn-secondary" onClick={() => { setReview(null); setSession(null); setEnded(null); }}>Back</button>
            </div>
          ) : (
            <button type="button" className="btn-primary" disabled={!continueReady} onClick={continuePlay}>Continue</button>
          )}
        </section>
      )}

      {online && question && !review && (
        <section className={`no-select space-y-3 px-4 ${flash === "correct" ? "rounded-2xl bg-green-100" : ""} ${flash === "wrong" ? "rounded-2xl bg-red-100" : ""}`}>
          <div className="flex items-center justify-between text-sm">
            <span className="rounded-full bg-[var(--blue-100)] px-3 py-1 font-medium">Level {session.level}</span>
            <span>Score {session.score}</span>
            {session.lives_total > 1 && <span>Lives {session.lives_left}</span>}
          </div>
          <div className="timer-bar" aria-hidden="true"><span style={{ width: `${width}%` }} /></div>
          <p className="text-sm">Time left {Math.max(0, Math.ceil(leftMs / 1000))} seconds</p>
          <h2 className="card p-4 text-base font-medium">{question.question}</h2>
          <div className="space-y-2">
            {question.options.map((option) => (
              <button key={option.index} type="button" className="card answer-btn" disabled={locked} onClick={() => answer(option.index)}>{option.text}</button>
            ))}
          </div>
          {flash && <p className="text-sm font-medium">{flash === "correct" ? "Correct" : "Not correct"}</p>}
        </section>
      )}

      {online && sponsor && !(user && (!me || me.premium)) && (
        <section className="card mx-4 space-y-3 p-4">
          <h2 className="font-semibold">Sponsor</h2>
          {sponsor.media_url && <video src={sponsor.media_url} muted autoPlay playsInline className="w-full rounded-xl" />}
          <button type="button" className="btn-primary" disabled={skipIn > 0} onClick={() => { setSponsor(null); setEnded((current) => ({ ...current, waiting: false })); }}>
            {skipIn > 0 ? `Skip in ${skipIn}` : "Skip"}
          </button>
        </section>
      )}

      {online && ended && ((!ended.waiting && !sponsor) || (sponsor && user && (!me || me.premium))) && (
        <section className="celebrate card mx-4 p-6 text-center">
          <h1 className="text-xl font-semibold">Round finished</h1>
          <p className="mt-2">Score {ended.score}</p>
          <p className="text-sm">Level {ended.level}</p>
          {!user && <p className="mt-2 text-sm">Login with Google to save your score</p>}
          <div className="mt-4 flex flex-col gap-2">
            <button type="button" className="btn-primary" onClick={() => { setEnded(null); if (tab === "Practice") startPractice().catch((error) => setNotice(error.message)); }}>Try again</button>
            <button type="button" className="btn-secondary" onClick={() => setEnded(null)}>Back</button>
          </div>
        </section>
      )}
      </div>
    </div>
  );
}
