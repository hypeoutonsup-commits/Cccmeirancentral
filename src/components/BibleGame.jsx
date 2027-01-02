import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { sendStep } from "../answers";
import { api } from "../apiClient";
import AnswerOptions, { resultMessage } from "./AnswerOptions";
import OrderOptions, { orderMessage, tapMessage } from "./OrderOptions";
import LoginGate from "./LoginGate";
import Avatar from "./Avatar";
import { useInstalled } from "../hooks/useInstalled";
import { readGamePack } from "../offline/game";
import { isOffline } from "../offline/state";
import { answerSavedGame, canFallBack, keepSavedGame, readEngineProgress, savedGame, startSavedGame } from "../offline/engine";
import { correctPause, clueState, PRACTICE_SECONDS, scoreFor } from "../offline/engineRules";
import { useBrand } from "../brandClient";

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

function guestId() {
  let id = localStorage.getItem("ccc-guest-id");
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem("ccc-guest-id", id);
  }
  return id;
}

function clueClock(data) {
  const { clues, clues_shown: shown, clues_total: total, next_clue_in_ms: wait, points } = data;
  if (!clues) return { clues: null, points };
  return { clues, shown, total, points, nextAt: wait == null ? null : Date.now() + wait };
}

function savedClues(run, taps, now) {
  const { payload, served_at: served } = run.current;
  if (!payload.clues) return { clues: null, points: scoreFor(run.rules.scoring, true) };
  const { shown, nextAt } = clueState(Math.max(0, now - served), taps);
  return { clues: payload.clues.slice(0, shown), shown, total: payload.clues.length, points: scoreFor(run.rules.scoring, true, shown), nextAt: nextAt === null ? null : served + nextAt };
}

function Spoken({ text }) {
  const [before, after] = text.split("_____");
  if (after === undefined) return text;
  return <>{before}<span aria-hidden="true">_____</span><span className="sr-only">blank</span>{after}</>;
}

export function BoardList({ leaders, contest = false }) {
  if (!leaders) return <p className="text-sm">Loading</p>;
  if (!leaders.length) return <p className="card p-6 text-center text-sm text-[var(--muted)]">{contest ? "No scores yet." : "No practice scores yet. Play a round and your name can appear here."}</p>;
  return (
    <ol className="space-y-2" aria-label="Leaderboard">
      {leaders.map((row) => (
        <li key={row.rank} className="card flex justify-between gap-2 p-3 text-sm">
          <span className="flex items-center gap-2"><Avatar name={row.name} photo={row.photo_url} size={28} />{row.rank}. {row.name}{row.two_lives ? " · 2 lives" : ""}</span>
          <span>Level {row.level} · {row.score}</span>
        </li>
      ))}
    </ol>
  );
}

export default function BibleGame({ game, contestId = null, autoStart = false, initialView = "practice" }) {
  const { user, me } = useAuth();
  const cup = useBrand().cup_name;
  const uid = user?.uid || null;
  const installed = useInstalled();
  const type = game.key;
  const [view, setView] = useState(contestId ? "practice" : initialView);
  const [leaders, setLeaders] = useState(null);
  const [best, setBest] = useState(game.progress || null);
  const [hasSaved, setHasSaved] = useState(false);
  const [notice, setNotice] = useState("");
  const [starting, setStarting] = useState(false);
  const [session, setSession] = useState(null);
  const [clues, setClues] = useState({ clues: null });
  const [chosen, setChosen] = useState(null);
  const [picked, setPickedState] = useState([]);
  const picks = useRef([]);
  const lastReference = useRef("");
  const setPicked = (next) => { picks.current = next; setPickedState(next); };
  const [locked, setLocked] = useState(false);
  const [result, setResult] = useState(null);
  const [ready, setReady] = useState(false);
  const [ended, setEnded] = useState(null);
  const [showBoard, setShowBoard] = useState(false);
  const [sponsor, setSponsor] = useState(null);
  const [skipIn, setSkipIn] = useState(5);
  const [announcement, setAnnouncement] = useState("");
  const [clueNews, setClueNews] = useState("");
  const [now, setNow] = useState(Date.now());
  const heading = useRef(null);
  const turn = useRef(0);
  const busy = useRef(false);
  const asking = useRef(false);
  const taps = useRef([]);
  const tapSent = useRef(null);
  const live = useRef(null);
  live.current = session && !result ? session : null;

  const player = () => (user ? {} : { guest_id: guestId(), guest_key: guestId() });
  const later = (ms, action) => {
    const mine = turn.current;
    setTimeout(() => { if (mine === turn.current) action(); }, ms);
  };
  const keep = (active, paused) => {
    if (active?.run) keepSavedGame(uid, type, active.run, taps.current, paused).catch(() => {});
  };

  const show = (next, nextClues) => {
    turn.current += 1;
    busy.current = false;
    asking.current = false;
    tapSent.current = null;
    setSession(next);
    setClues(nextClues);
    setNow(Date.now());
    setPicked([]);
    for (const reset of [setChosen, setResult, setEnded]) reset(null);
    setLocked(false);
    setReady(false);
    setNotice("");
    setClueNews("");
  };
  const showOnline = (data) => {
    const received = data.received_at || Date.now();
    const left = Date.parse(data.question.deadline_at) - Date.parse(data.server_now) - Math.min(3000, (data.round_trip || 0) / 2);
    // Clues follow the server's clock, so timed items use it in every mode.
    const deadline = data.mode === "practice" && !data.question.clues ? received + data.question.seconds * 1000 : received + left;
    taps.current = [];
    show({ ...data, turn: data.question.token, deadline, before: data.mode === "contest" && session?.question.ordered ? lastReference.current : "" }, clueClock(data.question));
  };
  const showSaved = (input) => {
    const run = { ...input, rules: { key: type, scoring: game.scoring } };
    const { id, payload, options, deadline_at: deadline } = run.current;
    taps.current = [...run.current.taps];
    show({
      run, turn: `${run.id}:${run.answers.length}`, mode: "practice", session_id: run.id, level: run.level, score: run.score, lives_left: 1, lives_total: 1, deadline,
      question: { id, question: payload.prompt, reference: payload.hide_reference ? "" : payload.reference, ordered: Boolean(payload.ordered), seconds: PRACTICE_SECONDS, question_number: run.item_index + 1, options: options.map(({ index, text }) => ({ index, text })) },
    }, savedClues(run, taps.current, Date.now()));
  };

  const clear = () => {
    keep(live.current, true);
    live.current = null;
    turn.current += 1;
    busy.current = false;
    setSession(null);
    setResult(null);
    setEnded(null);
    setSponsor(null);
    setShowBoard(false);
    setNotice("");
    setAnnouncement("");
    setClueNews("");
  };

  const loadBoard = () => {
    setLeaders(null);
    api(contestId ? `/api/contests/${encodeURIComponent(contestId)}/leaderboard` : `/api/engine/leaderboard/${type}`)
      .then((data) => setLeaders(data.leaders || [])).catch((error) => setNotice(error.message));
  };

  useEffect(() => {
    if (view === "leaderboard" && user) loadBoard();
  }, [view, uid]);

  useEffect(() => {
    if (session || contestId) return undefined;
    let cancelled = false;
    const take = (next) => {
      if (cancelled || !next) return;
      setBest((old) => (!old || next.level > old.level || (next.level === old.level && next.score > old.score) ? next : old));
    };
    if (installed) {
      readEngineProgress(uid, type).then((progress) => {
        if (!cancelled) setHasSaved(Boolean(progress.active));
        take(progress.best);
      }).catch(() => {});
    }
    if (uid && !isOffline()) api("/api/engine/games", { retry: false }).then((data) => take(data.games?.find((item) => item.key === type)?.progress)).catch(() => {});
    return () => { cancelled = true; };
  }, [installed, uid, type, Boolean(session)]);

  useEffect(() => {
    if (session || ended) heading.current?.focus({ preventScroll: true });
  }, [session?.turn, Boolean(ended)]);

  const reveal = (next) => {
    setClues(next);
    if (next.shown > clues.shown) setClueNews(`Clue ${next.shown}: ${next.clues[next.shown - 1]} Worth ${next.points} points.`);
  };

  const askClue = (tap) => {
    const active = live.current;
    if (!active || busy.current) return;
    if (active.run) {
      const elapsed = Math.max(0, Date.now() - active.run.current.served_at);
      if (tap && clueState(elapsed, taps.current).shown < 4) {
        taps.current = [...taps.current, elapsed];
        keep(active, false);
      }
      reveal(savedClues(active.run, taps.current, Date.now()));
      return;
    }
    if (asking.current) return;
    asking.current = true;
    const mine = turn.current;
    const request = api("/api/engine/clue", {
      method: "POST", retry: false, timeout: 5000,
      body: { session_id: active.session_id, token: active.question.token, ...(tap ? { tap: clues.shown + 1 } : {}), ...player() },
    }).then((data) => {
      if (mine !== turn.current || busy.current) return;
      const next = clueClock(data);
      if (next.nextAt !== null) next.nextAt = Math.max(next.nextAt + 100, Date.now() + 300);
      reveal(next);
    }).catch(() => {
      if (mine === turn.current && !busy.current) setClues((old) => ({ ...old, nextAt: Date.now() + 2000 }));
    }).finally(() => {
      if (mine === turn.current) {
        asking.current = false;
        tapSent.current = null;
      }
    });
    tapSent.current = request;
  };
  const askRef = useRef(askClue);
  askRef.current = askClue;

  useEffect(() => {
    if (!session || result) return undefined;
    const tick = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(tick);
  }, [session, result]);

  useEffect(() => {
    if (!session || result || locked || !clues.nextAt) return undefined;
    const timer = setTimeout(() => askRef.current(false), Math.max(0, clues.nextAt - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [session, result, locked, clues]);

  useEffect(() => {
    if (!session || result || locked) return undefined;
    const timer = setTimeout(() => { if (!busy.current) answer(session.question.ordered ? picks.current : -1); }, Math.max(0, session.deadline - Date.now() + 50));
    return () => clearTimeout(timer);
  }, [session, locked, Boolean(result)]);

  useEffect(() => {
    const block = (event) => { if (live.current) event.preventDefault(); };
    const leave = () => {
      const active = live.current;
      if (!active || active.run || busy.current) return;
      busy.current = true;
      setLocked(true);
      const mine = turn.current;
      api("/api/engine/leave", { method: "POST", retry: false, timeout: 6000, body: { session_id: active.session_id, token: active.question.token, hold_next: true, ...player() } })
        .catch(() => ({ ignored: true })).then((data) => {
          if (mine !== turn.current) return;
          if (!data.ignored) judge(data);
          else {
            busy.current = false;
            setLocked(false);
          }
        });
    };
    const onVisibility = () => { if (document.hidden) leave(); };
    const onHide = () => { keep(live.current, true); leave(); };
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
  }, [session, clues, user]);

  useEffect(() => () => {
    keep(live.current, true);
    turn.current += 1;
  }, []);

  useEffect(() => {
    if (!sponsor) return undefined;
    setSkipIn(5);
    const timer = setInterval(() => { if (!document.hidden) setSkipIn((value) => Math.max(0, value - 1)); }, 1000);
    return () => clearInterval(timer);
  }, [sponsor]);

  const adsAllowed = !(user && (!me || me.premium));

  const openScore = (score) => {
    turn.current += 1;
    busy.current = false;
    setResult(null);
    setSession(null);
    setAnnouncement("");
    setClueNews("");
    setEnded(score);
    if (score.mode === "contest" || score.saved) return;
    if (score.show_sponsor && score.sponsor && adsAllowed) setSponsor(score.sponsor);
    if (!user && score.guest_runs && score.guest_runs % 20 === 0) {
      const mine = turn.current;
      api(`/api/practice/sponsor?runs=${score.guest_runs}`, { retry: false }).then((data) => {
        if (data.sponsor && mine === turn.current) setSponsor(data.sponsor);
      }).catch(() => {});
    }
  };

  const judge = (reply) => {
    if (reply.closed) return openScore({ ...reply, mode: session.mode });
    if (reply.skipped) return reply.finished ? openScore(reply) : showOnline(reply);
    const judged = { ...reply, mode: session.mode };
    if (!user && !reply.saved && reply.finished) {
      judged.guest_runs = Number(localStorage.getItem("ccc-practice-runs") || 0) + 1;
      localStorage.setItem("ccc-practice-runs", String(judged.guest_runs));
    }
    busy.current = true;
    setLocked(true);
    setResult(judged);
    lastReference.current = reply.correct && reply.reveal?.correct_order ? reply.reveal.reference : "";
    setClueNews("");
    setAnnouncement(reply.reveal?.correct_order ? orderMessage(reply) : reply.correct ? `Correct. ${reply.points} points. Score ${reply.score}.` : resultMessage(reply));
    // A contest item starts its clock on the server, so contests keep the short pause.
    if (reply.correct) later(session.mode === "contest" ? 900 : correctPause(type), () => (reply.finished ? openScore(judged) : reply.saved ? showSaved(reply.run) : showOnline(reply)));
    else if (!reply.finished) later(3000, () => setReady(true));
    else if (session.mode === "contest") later(4000, () => openScore(judged));
  };

  const attempt = async (mine, action) => {
    try {
      await action();
    } catch (error) {
      if (mine !== turn.current) return;
      clear();
      setNotice(error.message);
    }
  };

  const answerSaved = async (option) => {
    const { run } = session;
    const elapsed = () => Date.now() - run.current.served_at;
    const pack = await readGamePack(uid).catch(() => null);
    const out = await answerSavedGame(uid, pack, type, run, option, elapsed(), taps.current);
    const finished = out.run.status === "finished";
    return { ...out, saved: true, finished, score: out.run.score, level: out.run.level, lives_left: out.run.lives_left };
  };

  const answerOnline = async (option) => {
    if (tapSent.current) await tapSent.current;
    const body = { session_id: session.session_id, token: session.question.token, ...(Array.isArray(option) ? { order: option } : { option_index: option }), hold_next: true, ...player() };
    const practice = session.mode === "practice";
    const controller = new AbortController();
    const pack = practice && installed ? await readGamePack(uid).catch(() => null) : null;
    if (!pack || !(await canFallBack(uid, pack, type).catch(() => false))) {
      return sendStep("/api/engine/answer", body, { signal: controller.signal, note: practice });
    }
    let moveOn;
    const slow = new Promise((resolve) => { moveOn = () => resolve(null); });
    const timer = setTimeout(moveOn, 8000);
    const sent = sendStep("/api/engine/answer", body, { signal: controller.signal, onFailed: (count) => { if (count > 0 || isOffline()) moveOn(); } });
    const reply = await Promise.race([sent, slow]).finally(() => clearTimeout(timer));
    if (reply) return reply;
    controller.abort();
    sent.catch(() => {});
    const base = { session_id: session.session_id, score: session.score, answered: session.answered };
    return { moved: await startSavedGame(uid, pack, type, { base, skip: session.question.id }) };
  };

  const answer = async (option) => {
    if (!session || result || busy.current) return;
    busy.current = true;
    const mine = turn.current;
    const started = Date.now();
    setLocked(true);
    const complete = Array.isArray(option) ? option.length === session.question.options.length : option >= 0;
    if (complete && Array.isArray(option)) {
      setAnnouncement(tapMessage(option.length, option.length, session.question.options[option.at(-1)].text));
    } else if (option >= 0) {
      setChosen(option);
      setAnnouncement(`You chose ${session.question.options[option].text}.`);
    }
    await attempt(mine, async () => {
      const reply = await (session.run ? answerSaved(option) : answerOnline(option));
      if (complete) await pause(Math.max(0, 350 - (Date.now() - started)));
      if (mine !== turn.current) return;
      if (reply.moved) showSaved(reply.moved);
      else judge(reply);
    });
  };

  const tapItem = (index) => {
    if (busy.current || picks.current.includes(index)) return;
    const next = [...picks.current, index];
    const { options } = session.question;
    setPicked(next);
    if (next.length === options.length) answer(next);
    else setAnnouncement(tapMessage(next.length, options.length, options[index].text));
  };
  const undoTap = () => {
    if (busy.current || !picks.current.length) return;
    const { options } = session.question;
    const removed = options[picks.current.at(-1)].text;
    setPicked(picks.current.slice(0, -1));
    setAnnouncement(`Removed ${removed}. ${picks.current.length} of ${options.length} chosen.`);
  };

  const start = async () => {
    if (starting) return;
    setStarting(true);
    setNotice("");
    const mine = turn.current;
    try {
      if (contestId) {
        const round = await sendStep("/api/engine/contest", { contest_id: contestId }, { note: true });
        if (mine === turn.current) showOnline(round);
        return;
      }
      const begin = (options) => sendStep("/api/engine/start", { type, ...player() }, { note: true, ...options });
      const pack = installed ? await readGamePack(uid).catch(() => null) : null;
      let round = null;
      if (!savedGame(pack, type)) round = await begin();
      else if (!isOffline() && !(await readEngineProgress(uid, type)).active) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 6000);
        round = await begin({ signal: controller.signal, note: false, onFailed: () => controller.abort() })
          .catch((error) => { if (controller.signal.aborted) return null; throw error; })
          .finally(() => clearTimeout(timer));
      }
      if (mine !== turn.current) return;
      if (round) showOnline(round);
      else {
        const run = await startSavedGame(uid, pack, type);
        if (mine === turn.current) showSaved(run);
      }
    } catch (error) {
      if (mine === turn.current) setNotice(error.message);
    } finally {
      setStarting(false);
    }
  };

  useEffect(() => {
    if (!contestId || !autoStart) return undefined;
    // Wait a moment so the screen is settled before the one allowed contest run begins.
    const timer = setTimeout(start, 0);
    return () => clearTimeout(timer);
  }, []);

  const nextLife = () => {
    if (!ready) return;
    setReady(false);
    const mine = turn.current;
    attempt(mine, async () => {
      const reply = await sendStep("/api/engine/next", { session_id: session.session_id });
      if (mine !== turn.current) return;
      if (reply.finished) openScore({ ...reply, mode: "contest" });
      else showOnline(reply);
    });
  };

  const question = session?.question;
  const leftMs = question ? Math.max(0, session.deadline - now) : 0;
  const idle = !session && !ended;
  const pill = (active) => `min-h-11 rounded-full px-4 text-sm ${active ? "bg-[var(--blue-700)] text-white" : "bg-white"}`;
  const canTap = clues.clues && clues.shown < clues.total && !locked;

  return (
    <div className="space-y-3 px-4 pb-8">
      <h1 className="text-xl font-semibold text-[var(--blue-900)]">{contestId ? `${game.name} ${cup}` : game.name}</h1>
      {!contestId && idle && (
        <div role="group" aria-label={`${game.name} sections`} className="flex flex-wrap gap-2">
          {[["practice", "Practice"], ["leaderboard", "Leaderboard"]].map(([key, label]) => (
            <button key={key} type="button" aria-pressed={view === key} className={pill(view === key)} onClick={() => { clear(); setView(key); }}>{label}</button>
          ))}
        </div>
      )}
      {notice && <p role="alert" className="text-sm text-[var(--danger)]">{notice}</p>}

      {idle && ((view === "leaderboard") || (contestId && !user)) && !user && <LoginGate />}
      {idle && view === "leaderboard" && user && (
        <section className="space-y-3">
          <h2 className="font-semibold">{game.name} leaderboard</h2>
          <BoardList leaders={leaders} />
        </section>
      )}
      {idle && view === "practice" && (
        <section className="space-y-3 py-2">
          <p>Take your time and enjoy the round.</p>
          <p className="text-[var(--muted)]">{game.how_to_play}</p>
          <p className="text-[var(--muted)]">
            {contestId ? "Each level has 10 items. You get less time as you move up levels." : `Each level has ${game.items_per_level} items, with ${game.timer.practice_seconds} seconds for each.`}
          </p>
          {(!contestId || user) && (
            <>
              {best?.level > 0 && !contestId && <p className="text-sm">Your best: Level {best.level}, score {best.score}</p>}
              {!user && <p className="text-sm">Continue with Google to save your score</p>}
              <button type="button" className="btn-primary w-full" aria-disabled={starting ? "true" : undefined} onClick={start}>
                {contestId ? "Play" : hasSaved ? "Resume saved round" : "Start practice"}
              </button>
            </>
          )}
        </section>
      )}

      <div className="sr-only">
        <p role="status" aria-live="assertive" aria-atomic="true">{announcement}</p>
        <p aria-live="polite" aria-atomic="true">{clueNews}</p>
      </div>

      {question && (
        <section className="no-select space-y-3">
          <div className="flex items-center justify-between gap-2 text-sm">
            <span className="rounded-full bg-[var(--blue-100)] px-3 py-1 font-medium">Level {session.level}</span>
            <span>{question.question_number} of {game.items_per_level}</span>
            <span>Score {session.score}</span>
            {session.lives_total > 1 && <span>Lives {result?.lives_left ?? session.lives_left}</span>}
          </div>
          {!result && (
            <>
              <div className="timer-bar" aria-hidden="true"><span style={{ width: `${Math.min(100, (leftMs / (question.seconds * 1000)) * 100)}%` }} /></div>
              <p className="text-sm">Time left {Math.ceil(leftMs / 1000)} seconds</p>
            </>
          )}
          {clues.clues ? (
            <div className="card space-y-2 p-4">
              <h2 ref={heading} tabIndex={-1} className="text-base font-medium">Who am I? <span className="text-sm font-normal">{!result && `(worth ${clues.points} points)`}</span></h2>
              <ol className="space-y-2" aria-label="Clues">
                {clues.clues.map((clue, i) => <li key={i}><span className="font-semibold">Clue {i + 1}:</span> {clue}</li>)}
              </ol>
              {/* The button stays in place so the choices below do not jump. */}
              {!result && (
                <button type="button" className="btn-secondary" aria-disabled={canTap ? undefined : "true"} onClick={() => { if (canTap) askClue(true); }}>
                  {clues.shown < clues.total ? "Next clue" : "All clues shown"}
                </button>
              )}
            </div>
          ) : (
            <div className="card space-y-2 p-4">
              {question.reference && <p className="text-sm font-semibold text-[var(--blue-700)]">{question.reference} (KJV)</p>}
              <h2 ref={heading} tabIndex={-1} className="text-base font-medium"><Spoken text={question.question} /></h2>
              {session.before && !result && <p className="text-sm text-[var(--muted)]">Previous verse: {session.before}</p>}
            </div>
          )}
          {question.ordered
            ? <OrderOptions options={question.options} taps={picked} locked={locked} result={result} onTap={tapItem} onUndo={undoTap} />
            : <AnswerOptions options={question.options} chosen={chosen} locked={locked} result={result} onChoose={answer} />}
          {result && <p className="text-sm font-medium">{result.correct ? `Correct, +${result.points} points` : result.reveal?.timed_out ? "Time is up" : "Not correct"}</p>}
          {result && !result.correct && (result.finished ? (
            <div className="flex flex-col gap-2">
              <button type="button" className="btn-primary" onClick={() => openScore(result)}>See my score</button>
              {session.mode === "practice" && <button type="button" className="btn-secondary" onClick={start}>Try again</button>}
              {session.mode === "practice" && <button type="button" className="btn-secondary" onClick={clear}>Back</button>}
            </div>
          ) : (
            <button type="button" className="btn-primary" aria-disabled={ready ? undefined : "true"} onClick={nextLife}>Try again</button>
          ))}
        </section>
      )}

      {sponsor && adsAllowed && (
        <section className="card space-y-3 p-4">
          <h2 className="font-semibold">Sponsor</h2>
          {sponsor.media_url && <video src={sponsor.media_url} muted autoPlay playsInline className="w-full rounded-xl" />}
          <button type="button" className="btn-primary" disabled={skipIn > 0} onClick={() => setSponsor(null)}>{skipIn > 0 ? `Skip in ${skipIn}` : "Skip"}</button>
        </section>
      )}
      {ended && !(sponsor && adsAllowed) && (
        <section className="celebrate card p-6 text-left">
          <h2 ref={heading} tabIndex={-1} className="text-xl font-semibold">{ended.mode === "contest" ? `Well done! You finished the ${cup}` : "Round finished"}</h2>
          {ended.out_of_items && <p className="mt-2 text-sm">You have played every question available in this game.{ended.reveal?.correct_order && ended.reveal.reference ? ` The last verse was ${ended.reveal.reference}.` : ""}</p>}
          <p className="mt-2 text-lg font-semibold">Score {ended.score}</p>
          <p className="text-sm">Level {ended.level}</p>
          {ended.mode === "contest" && ended.reveal?.correct_text && <p className="mt-2 text-sm">{ended.reveal.correct_order && ended.reveal.reference ? `${ended.reveal.reference}: ` : ""}The correct {ended.reveal.correct_order ? "order" : "answer"} was: {ended.reveal.correct_text}</p>}
          {!user && <p className="mt-2 text-sm">Continue with Google to save your score</p>}
          <div className="mt-4 flex flex-col gap-2">
            {ended.mode === "contest" ? (
              <>
                <button type="button" className="btn-primary" onClick={() => { setShowBoard(true); loadBoard(); }}>See {cup} leaderboard</button>
                <Link to="/game?tab=contests" className="btn-secondary">Back to {cup}</Link>
              </>
            ) : (
              <>
                <button type="button" className="btn-primary" onClick={start}>Try again</button>
                <button type="button" className="btn-secondary" onClick={clear}>Back</button>
              </>
            )}
          </div>
        </section>
      )}
      {showBoard && (
        <section className="space-y-2">
          <h2 className="font-semibold">{cup} leaderboard</h2>
          <BoardList leaders={leaders} contest />
        </section>
      )}
    </div>
  );
}
