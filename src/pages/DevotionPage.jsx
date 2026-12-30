import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { api } from "../apiClient";
import { readDailyStatus } from "../offline/daily";
import { loadJourneys } from "../offline/devotion";

function streakLabel(status) {
  if (!status) return "Your daily reading and streak";
  const days = Number(status.streak_current) || 0;
  return days >= 1 ? `${days}-day streak` : "Start your streak today";
}

const ROWS = [
  { id: "bible", to: "/bible", title: "Bible", text: () => "Read, Listen, and Explain verses" },
  { id: "daily", to: "/daily", title: "Daily Commit", text: streakLabel },
];

const JOURNEYS = [
  { id: "prayer", to: "/devotion/prayer", title: "Prayer Journey", text: () => "One step of prayer each day" },
  { id: "fruit", to: "/devotion/fruit", title: "Fruit of the Spirit", text: () => "Nine fruits, seven days each" },
];
const JOURNAL = { id: "journal", to: "/devotion/journal", title: "My Journal", text: () => "Private notes only you can read" };

function journeyRow(row, journeys) {
  const mine = journeys.filter((item) => item.kind === row.id);
  if (!mine.length) return [];
  const active = mine.find((item) => item.active);
  return [active ? { ...row, text: () => `${row.id === "fruit" ? "" : `${active.name}: `}Day ${active.status.day} of ${active.total_days}` } : row];
}

export default function DevotionPage() {
  const { user } = useAuth();
  const uid = user?.uid;
  const [status, setStatus] = useState(null);
  const [journeys, setJourneys] = useState([]);
  const heading = useRef(null);

  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);

  useEffect(() => {
    if (!uid) return undefined;
    const controller = new AbortController();
    let live = false;
    const load = () => {
      readDailyStatus(uid).then((saved) => { if (saved && !live && !controller.signal.aborted) setStatus(saved); }).catch(() => {});
      api("/daily-commit/status", { signal: controller.signal }).then((next) => {
        live = true;
        if (!controller.signal.aborted) setStatus(next);
      }).catch(() => {});
    };
    load();
    window.addEventListener("ccc-daily-synced", load);
    return () => {
      controller.abort();
      window.removeEventListener("ccc-daily-synced", load);
    };
  }, [uid]);

  useEffect(() => {
    if (!uid) return undefined;
    let live = true;
    const load = () => loadJourneys(uid).then((data) => { if (live) setJourneys(data.journeys || []); }).catch(() => {});
    load();
    window.addEventListener("ccc-devotion-synced", load);
    return () => {
      live = false;
      window.removeEventListener("ccc-devotion-synced", load);
    };
  }, [uid]);

  const rows = [...ROWS, ...JOURNEYS.flatMap((row) => journeyRow(row, journeys)), JOURNAL];

  return (
    <div className="mx-auto w-full max-w-[720px] space-y-3 px-4 pb-8">
      <Link to="/more" className="inline-flex min-h-11 items-center text-sm text-[var(--blue-700)]"><span aria-hidden="true" className="mr-1">←</span>Back to More</Link>
      <h1 ref={heading} tabIndex={-1} className="text-xl font-semibold text-[var(--blue-900)]">Devotion</h1>
      <nav aria-label="Devotion">
        <ul role="list" className="space-y-2">
          {rows.map((row) => (
            <li key={row.id}>
              <Link to={row.to} aria-labelledby={`devotion-${row.id}`} aria-describedby={`devotion-${row.id}-text`} className="card block min-h-11 p-4">
                <span id={`devotion-${row.id}`} className="block font-semibold text-[var(--blue-900)]">{row.title}</span>
                <span id={`devotion-${row.id}-text`} className="block text-sm text-[var(--muted)]">{row.text(status)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
