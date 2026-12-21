import React, { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { api } from "../apiClient";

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
        <BibleReader book={bibleBook} chapter={bibleChapter} onBack={() => setShowBible(false)} onChange={(b, c) => { setBibleBook(b); setBibleChapter(c); }} />
      )}
    </div>
  );
}

function BibleReader({ book, chapter, onBack, onChange }) {
  const [verses, setVerses] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    fetch(`https://bible-api.com/${book}+${chapter}`)
      .then(res => res.json())
      .then(data => {
        setVerses(data.verses || []);
        setLoading(false);
      })
      .catch(() => {
        setVerses([{ verse: 1, text: "Unable to load. Please try again." }]);
        setLoading(false);
      });
  }, [book, chapter]);

  const books = ["Genesis", "Exodus", "Psalms", "Matthew", "John", "Romans", "Revelation"];

  return (
    <div>
      <button type="button" onClick={onBack} className="mb-3 min-h-11 text-sm text-[var(--blue-700)]">← Back to Daily Commit</button>
      <div className="mb-4 flex gap-2">
        <select value={book} onChange={(e) => onChange(e.target.value, 1)} className="min-h-11 rounded border px-2 text-sm">
          {books.map(b => <option key={b}>{b}</option>)}
        </select>
        <input type="number" min="1" value={chapter} onChange={(e) => onChange(book, parseInt(e.target.value) || 1)} className="min-h-11 w-20 rounded border px-2 text-sm" />
      </div>
      <div className="card max-h-[60vh] overflow-y-auto p-4">
        <h2 className="mb-3 font-bold">{book} {chapter}</h2>
        {loading ? <p className="text-[var(--muted)]">Loading...</p> : verses.map(v => (
          <p key={v.verse} className="scripture mb-2 text-sm"><sup className="font-medium text-[var(--blue-700)]">{v.verse}</sup> {v.text}</p>
        ))}
      </div>
    </div>
  );
}
