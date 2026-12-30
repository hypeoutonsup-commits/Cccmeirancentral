import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../apiClient";

export function PremiumNote({ what }) {
  return (
    <div className="mt-2 rounded-xl bg-[var(--blue-50)] p-3 text-sm text-[var(--blue-900)]">
      <p role="status">{what} part of Premium. Your journeys and your journal stay free.</p>
      <Link to="/premium" className="inline-flex min-h-11 items-center font-semibold underline">Go Premium</Link>
    </div>
  );
}

export function JourneyBadges() {
  const [data, setData] = useState(null);
  const [note, setNote] = useState(false);
  useEffect(() => {
    let live = true;
    Promise.resolve().then(() => api("/api/devotion/achievements", { retry: false })).then((next) => { if (live) setData(next); }).catch(() => {});
    return () => { live = false; };
  }, []);
  if (!data?.completed) return null;
  return (
    <section className="card p-4" aria-labelledby="journey-badges-title">
      <h2 id="journey-badges-title" className="font-medium">Devotion journeys</h2>
      {data.premium && data.badges?.length ? (
        <ul role="list" className="mt-2 flex flex-wrap gap-2">
          {data.badges.map((badge) => (
            <li key={badge.key} className="rounded-full bg-[var(--gold)] px-3 py-1 text-sm font-semibold text-[var(--blue-900)]">
              <span aria-hidden="true">✦ </span>{badge.name}<span className="sr-only"> completion badge</span>
            </li>
          ))}
        </ul>
      ) : (
        <>
          <p className="mt-1 text-sm text-[var(--muted)]">Journey completed</p>
          <button type="button" className="min-h-11 text-sm text-[var(--blue-700)] underline" onClick={() => setNote(true)}>See completion badges</button>
          {note && <PremiumNote what="Completion badges for each journey are" />}
        </>
      )}
    </section>
  );
}

export function JourneyReminder() {
  const [on, setOn] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    api("/api/devotion/reminder").then((data) => { if (live) setOn(Boolean(data.enabled)); }).catch((err) => { if (live) setError(err.message); });
    return () => { live = false; };
  }, []);
  const change = (enabled) => {
    setOn(enabled);
    setError("");
    api("/api/devotion/reminder", { method: "POST", body: { enabled } }).catch((err) => { setOn(!enabled); setError(err.message); });
  };
  return (
    <section className="space-y-2 pt-4" aria-labelledby="journey-reminder-title">
      <h2 id="journey-reminder-title" className="font-semibold text-[var(--blue-700)]">Devotion journeys</h2>
      <label className="card flex min-h-11 items-center justify-between gap-3 p-4 text-sm">
        <span>Daily journey reminder<span className="block text-[var(--muted)]">A quiet note in the bell at about 6:00 in the morning.</span></span>
        <input type="checkbox" className="h-5 w-5" disabled={on === null} checked={Boolean(on)} onChange={(event) => change(event.target.checked)} />
      </label>
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
    </section>
  );
}
