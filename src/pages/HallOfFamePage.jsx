import React, { useEffect, useState } from "react";
import { api } from "../apiClient";

const styles = {
  1: { background: "#F8E8C0", label: "1st" },
  2: { background: "var(--silver)", label: "2nd" },
  3: { background: "#F3E0D0", label: "3rd" },
};

export default function HallOfFamePage() {
  const [contests, setContests] = useState([]);
  useEffect(() => {
    api("/api/hall-of-fame").then((data) => setContests(data.contests || [])).catch(() => setContests([]));
  }, []);
  return (
    <div className="mx-auto w-full max-w-[720px] space-y-3 px-4 pb-8">
      <h1 className="text-xl font-semibold text-[var(--blue-900)]">Hall of Fame</h1>
      {contests.map((contest) => (
        <article key={contest.id} className="card space-y-2 p-4">
          <h2 className="font-semibold">{contest.kind === "team" ? `Team · ${contest.title}` : contest.title}</h2>
          {contest.places.map((place) => (
            <div key={place.place} className="rounded-xl p-3" style={{ background: styles[place.place]?.background }}>
              <p className="font-medium">{styles[place.place]?.label} place{contest.kind === "team" ? " · Team" : ""}</p>
              <p>{place.name}</p>
              <p className="text-sm">{place.prize_text}</p>
            </div>
          ))}
        </article>
      ))}
      {contests.length === 0 && <p className="card p-6 text-center text-sm text-[var(--muted)]">Winners will appear here when a contest ends.</p>}
    </div>
  );
}
