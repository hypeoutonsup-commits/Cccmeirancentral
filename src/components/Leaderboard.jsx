import React, { useEffect, useState } from "react";
import { api } from "../apiClient";

export default function Leaderboard() {
  const [leaders, setLeaders] = useState([]);

  useEffect(() => {
    api("/api/leaderboard").then((data) => setLeaders(data.leaders)).catch(() => setLeaders([]));
  }, []);

  return (
    <div className="space-y-2 px-4 pb-8">
      <h2 className="font-bold text-[var(--blue-700)]">Leaderboard</h2>
      {leaders.map((leader, index) => (
        <div key={`${leader.display_name}-${index}`} className="card flex justify-between p-3">
          <span className="font-medium">{index + 1}. {leader.display_name || "Member"}{leader.premium ? <span className="ml-1 text-[var(--gold)]" aria-label="Premium">♛</span> : null}</span>
          <span>{leader.practice_best} pts</span>
        </div>
      ))}
      {leaders.length === 0 && <p className="text-sm text-[var(--muted)]">No scores yet</p>}
    </div>
  );
}
