import React, { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { api } from "../apiClient";
import { BIBLE_BOOKS, loadBible } from "../bible";

const DAILY_VERSE = {
  reference: "Psalm 122:1",
  text: "I was glad when they said unto me, Let us go into the house of the Lord."
};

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

  const applyStatus = (next) => {
    setStatus(next);
    const serverNow = new Date(next.server_now).getTime();
    setOffset(serverNow - Date.now());
    if (next.next_available_at) {
      setRemaining(new Date(next.next_available_at).getTime() - serverNow);
    } else {
      setRemaining(0);
    }
  };

  const refresh = () => {
    if (!user) return;
    api("/daily-commit/status").then(applyStatus).catch(() => setStatus(null));
  };

  useEffect(() => {
    refresh();
  }, [user]);

  useEffect(() => {
    if (!status || status.can_commit || !status.next_available_at) return undefined;
    const timer = setInterval(() => {
      const serverNow = Date.now() + offset;
      const left = new Date(status.next_available_at).getTime() - serverNow;
      setRemaining(left);
      if (left <= 0) refresh();
    }, 1000);
    return () => clearInterval(timer);
  }, [status, offset, user]);

  const markRead = async () => {
    if (!user || busy || (status && !status.can_commit)) return;
    setBusy(true);
    try {
      const next = await api("/daily-commit", { method: "POST" });
      applyStatus(next);
    } catch (error) {
      if (error.status === 409) applyStatus(error.data);
      else alert(error.message);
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

  const locked = Boolean(status && !status.can_commit);

  return (
    <div className="mx-auto w-full max-w-[720px] px-4 pb-8">
      {!showBible ? (
        <>
          <div className="card mb-4 p-5">
            <p className="text-xs font-semibold text-[var(--blue-700)]">Today’s Reference</p>
            <p className="mt-1 font-medium">{DAILY_VERSE.reference}</p>
            <p className="scripture mt-2 text-sm">“{DAILY_VERSE.text}”</p>
            <p className="mt-3 text-xs text-[var(--muted)]">This verse expresses joy in gathering to worship God.</p>
          </div>

          <div className="mb-4 rounded-2xl bg-[var(--blue-50)] p-4 text-center">
            <p className="text-sm">Current Streak</p>
            <p className="text-3xl font-bold text-[var(--blue-700)]">{status?.streak_current || 0} days</p>
            <p className="mt-1 text-xs text-[var(--muted)]">Longest {status?.streak_longest || 0} · Total {status?.total_commits || 0}</p>
          </div>

          {!user && <p className="mb-3 text-center text-sm text-[var(--muted)]">Please login to complete Daily Commit.</p>}
          <button type="button" onClick={markRead} disabled={!user || busy || locked} className="btn-primary mb-3 w-full">
            {locked ? "Completed ✓" : busy ? "Saving…" : "Mark as Read Today"}
          </button>
          {locked && <p className="mb-3 text-center text-sm text-[var(--blue-700)]">Available again in {formatCountdown(remaining)}</p>}
          <button type="button" onClick={() => setShowBible(true)} className="btn-secondary w-full">Open Full Bible</button>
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
  const container = useRef(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    loadBible()
      .then((bible) => {
        if (cancelled) return;
        const found = bible.find(([name]) => name === book);
        const text = found?.[1]?.[chapter - 1] || [];
        setVerses(text.map((value, index) => ({ verse: index + 1, text: value })));
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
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
