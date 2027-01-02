import React, { useEffect, useRef, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { DailyListen } from "../components/ListenControls";
import { useAuth } from "../context/AuthContext";
import { api } from "../apiClient";
import { BIBLE_BOOKS, loadBible, referenceLabel } from "../bible";
import ExplainVerse from "../components/ExplainVerse";
import { LinkedText } from "../components/VerseSheet";
import { isInstalled } from "../offline/installed";
import { isOffline } from "../offline/state";
import { getQueue, queueDailyCommit, readDailyContent, readDailyStatus, saveDailyStatus, syncDailyCommits } from "../offline/daily";

function formatCountdown(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = String(Math.floor(total / 3600)).padStart(2, "0");
  const minutes = String(Math.floor((total % 3600) / 60)).padStart(2, "0");
  const seconds = String(total % 60).padStart(2, "0");
  return `${hours}:${minutes}:${seconds}`;
}

export default function DailyCommitPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const requestedBook = params.get("book");
  const linked = BIBLE_BOOKS.some(([name]) => name === requestedBook);
  const [status, setStatus] = useState(null);
  const [offset, setOffset] = useState(0);
  const [remaining, setRemaining] = useState(0);
  const [busy, setBusy] = useState(false);
  const [showBible, setShowBible] = useState(false);
  const [bibleBook, setBibleBook] = useState("Genesis");
  const [bibleChapter, setBibleChapter] = useState(1);
  const [reading, setReading] = useState(null);
  const [pending, setPending] = useState([]);
  const [today, setToday] = useState("");
  const [message, setMessage] = useState("");
  const uid = user?.uid;
  const live = useRef(false);

  const applyStatus = (next) => {
    live.current = true;
    setStatus(next);
    if (uid) saveDailyStatus(uid, next).catch(() => {});
    const serverNow = new Date(next.server_now).getTime();
    setOffset(serverNow - Date.now());
    if (next.next_available_at) {
      setRemaining(new Date(next.next_available_at).getTime() - serverNow);
    } else {
      setRemaining(0);
    }
  };

  const loadLocal = async () => {
    if (!uid) return;
    try {
      const [content, queue, saved] = await Promise.all([readDailyContent(uid), getQueue(uid), readDailyStatus(uid)]);
      setReading(content.reading);
      setToday(content.today);
      setPending(queue);
      const showSaved = () => {
        if (saved && !live.current) setStatus({ ...saved, can_commit: saved.completed_day !== content.today, next_available_at: null });
      };
      if (isOffline()) showSaved();
      else window.setTimeout(showSaved, 4000);
    } catch {
      // The online page still works if local storage is unavailable.
    }
  };

  const refresh = () => {
    if (!user) return;
    loadLocal();
    api("/daily-commit/status").then(applyStatus).catch(() => {});
  };

  useEffect(() => {
    live.current = false;
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  useEffect(() => {
    const changed = () => refresh();
    const synced = (event) => {
      setMessage(event.detail?.message || "");
      refresh();
    };
    window.addEventListener("ccc-daily-content", changed);
    window.addEventListener("ccc-daily-synced", synced);
    return () => {
      window.removeEventListener("ccc-daily-content", changed);
      window.removeEventListener("ccc-daily-synced", synced);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  useEffect(() => {
    const timer = setInterval(() => {
      readDailyContent(uid).then((content) => {
        if (today && content.today !== today) refresh();
      }).catch(() => {});
    }, 30000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid, today]);

  useEffect(() => {
    if (!status || status.can_commit || !status.next_available_at) return undefined;
    const timer = setInterval(() => {
      const serverNow = Date.now() + offset;
      const left = new Date(status.next_available_at).getTime() - serverNow;
      setRemaining(left);
      if (left <= 0) refresh();
    }, 1000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, offset, user]);

  const sendCommit = async (options) => applyStatus(await api("/daily-commit", { method: "POST", ...options }));

  // The installed app saves the commit on the phone if the server cannot be reached and sends it later.
  const saveCommit = async () => {
    if (!isInstalled()) return sendCommit();
    if (!isOffline()) {
      try {
        if ((await getQueue(uid).catch(() => [])).length) await syncDailyCommits(uid);
        return await sendCommit({ retry: false, timeout: 15_000 });
      } catch (error) {
        if (!error.connection) throw error;
      }
    }
    try {
      await queueDailyCommit(uid);
    } catch (error) {
      if (error.connection) return sendCommit();
      throw error;
    }
    await loadLocal();
    setMessage("Your Daily Commit is saved.");
    return undefined;
  };

  const markRead = async () => {
    if (!user || busy || locked) return;
    setBusy(true);
    setMessage("");
    try {
      await saveCommit();
    } catch (error) {
      if (error.status === 409) applyStatus(error.data);
      else setMessage(error.message);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (linked) {
      setBibleBook(requestedBook);
      setBibleChapter(Math.max(1, parseInt(params.get("chapter"), 10) || 1));
      setShowBible(true);
    }
  }, [linked, requestedBook, params]);

  const pendingToday = pending.some((item) => item.day === today);
  const locked = Boolean((status && !status.can_commit) || pendingToday);

  if (linked || params.has("ref") || params.has("reference")) {
    return <Navigate to={`/bible?${params.toString()}`} replace />;
  }

  return (
    <div className="mx-auto w-full max-w-[720px] px-4 pb-8">
      {!showBible ? (
        <>
          <div className="card mb-4 p-5">
            <p className="text-xs font-semibold text-[var(--blue-700)]">Today’s Reference</p>
            {reading ? (
              <>
                <p className="mt-1 font-medium"><LinkedText text={reading.reference} /></p>
                <p className="scripture mt-2 text-sm">“{reading.text}”</p>
                {reading.explanation_label && <p className="mt-3 text-xs font-semibold">{reading.explanation_label === "AI-generated" ? "Verse Reflection" : reading.explanation_label}</p>}
                <p className={`${reading.explanation_label ? "mt-1" : "mt-3"} whitespace-pre-wrap text-xs text-[var(--muted)]`}><LinkedText text={String(reading.explanation || "").replace(/\s*(?:please\s+)?(?:speak with|talk to|ask|consult|check with)\s+(?:your\s+)?pastor\b[^.!?]*\b(?:church|teaching|teachings|doctrine)\b[^.!?]*[.!?]?/gi, "").trim()} /></p>
                <DailyListen reading={reading} />
              </>
            ) : (
              <p className="mt-2 text-sm text-[var(--muted)]">
                Loading today’s reading…
              </p>
            )}
          </div>

          <div className="mb-4 rounded-2xl bg-[var(--blue-50)] p-4 text-center">
            <p className="text-sm">Current Streak</p>
            <p className="text-3xl font-bold text-[var(--blue-700)]">{status?.streak_current || 0} days</p>
            <p className="mt-1 text-xs text-[var(--muted)]">Longest {status?.streak_longest || 0} · Total {status?.total_commits || 0}</p>
          </div>

          {!user && <p className="mb-3 text-center text-sm text-[var(--muted)]">Continue with Google to complete Daily Commit.</p>}
          <button type="button" onClick={markRead} disabled={!user || busy || locked} className="btn-primary mb-3 w-full">
            {locked ? "Completed ✓" : busy ? "Saving…" : "Mark as Read Today"}
          </button>
          <p role="status" aria-live="polite" className="mb-3 text-center text-sm text-[var(--blue-700)]">
            {message}
          </p>
          {locked && status?.next_available_at && <p className="mb-3 text-center text-sm text-[var(--blue-700)]">Available again in {formatCountdown(remaining)}</p>}
          <Link to="/bible" className="btn-secondary w-full">Open Full Bible</Link>
        </>
      ) : (
        <BibleReader
          book={linked ? requestedBook : bibleBook}
          chapter={linked ? Math.max(1, parseInt(params.get("chapter"), 10) || 1) : bibleChapter}
          verse={linked ? parseInt(params.get("verse"), 10) || 0 : 0}
          end={linked ? parseInt(params.get("end") || params.get("verse"), 10) || 0 : 0}
          onBack={() => { setShowBible(false); if (linked) setParams({}, { replace: true }); }}
          onChange={(b, c) => { setBibleBook(b); setBibleChapter(c); if (linked) setParams({ book: b, chapter: String(c) }, { replace: true }); }}
        />
      )}
    </div>
  );
}

function BibleReader({ book, chapter, verse = 0, end = 0, onBack, onChange }) {
  const [verses, setVerses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [chosenVerse, setChosenVerse] = useState(0);
  const container = useRef(null);

  useEffect(() => { setChosenVerse(0); }, [book, chapter, verse, end]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    loadBible()
      .then((bible) => {
        if (cancelled) return;
        const found = bible.find(([name]) => name === book);
        const text = found?.[1]?.[chapter - 1] || [];
        setVerses(text.map((value, index) => ({ verse: index + 1, text: value })));
        setFailed(false);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setFailed(true);
        setVerses([{ verse: 1, text: "Unable to load. Please try again." }]);
        setLoading(false);
      });
    return () => { cancelled = true; };
  }, [book, chapter]);

  useEffect(() => {
    if (loading || !container.current) return;
    const target = verse ? container.current.querySelector(`[data-verse="${verse}"]`) : null;
    container.current.scrollTop = target ? target.offsetTop - container.current.offsetTop : 0;
  }, [loading, book, chapter, verse]);

  return (
    <div>
      <button type="button" onClick={onBack} className="mb-3 min-h-11 text-sm text-[var(--blue-700)]">← Back to Daily Commit</button>
      <div className="mb-4 flex gap-2">
        <select aria-label="Bible book" value={book} onChange={(e) => onChange(e.target.value, 1)} className="min-h-11 min-w-0 rounded border px-2 text-sm">
          {BIBLE_BOOKS.map(([name]) => <option key={name}>{name}</option>)}
        </select>
        <input aria-label="Bible chapter" type="number" min="1" value={chapter} onChange={(e) => onChange(book, parseInt(e.target.value) || 1)} className="min-h-11 w-20 rounded border px-2 text-sm" />
      </div>
      {!loading && !failed && verses.length > 0 && (
        <section className="card mb-4 p-4" aria-label="Verse explanation">
          <label htmlFor="daily-explain-verse" className="mb-1 block text-sm font-medium">Verse to explain</label>
          <select
            id="daily-explain-verse"
            className="min-h-11 w-full rounded border px-2 text-sm"
            value={chosenVerse || verse || 1}
            onChange={(event) => setChosenVerse(Number(event.target.value))}
          >
            {verses.map((v) => <option key={v.verse} value={v.verse}>{referenceLabel({ book, chapter, verse: v.verse })}</option>)}
          </select>
          <ExplainVerse
            reference={referenceLabel({
              book,
              chapter,
              verse: chosenVerse || verse || 1,
              end: chosenVerse ? chosenVerse : verse ? end || verse : 1,
            })}
          />
        </section>
      )}
      <div ref={container} className="card relative max-h-[60vh] overflow-y-auto p-4" tabIndex={0} role="region" aria-label={`${book} ${chapter}`}>
        <h2 className="mb-1 font-bold">{book} {chapter}</h2>
        <p className="mb-3 text-xs text-[var(--muted)]">King James Version</p>
        {loading ? <p className="text-[var(--muted)]" role="status">Loading...</p> : verses.length ? verses.map(v => {
          const selected = verse > 0 && v.verse >= verse && v.verse <= (end || verse);
          return (
            <p key={v.verse} data-verse={v.verse} aria-current={selected ? "true" : undefined} className={`scripture mb-2 text-sm ${selected ? "rounded bg-[var(--blue-100)] px-1" : ""}`}>
              <sup className="font-medium text-[var(--blue-700)]">{v.verse}</sup> {v.text}
            </p>
          );
        }) : <p className="text-sm text-[var(--muted)]">This chapter is not available. Choose another chapter.</p>}
      </div>
    </div>
  );
}
