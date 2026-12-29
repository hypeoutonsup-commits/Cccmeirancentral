import React, { useEffect, useState } from "react";
import { api } from "../apiClient";
import Avatar from "./Avatar";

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
          <span className="flex items-center gap-2 font-medium"><Avatar name={leader.name || leader.display_name} photo={leader.photo_url} size={28} premium={leader.premium} />{index + 1}. {leader.name || leader.display_name || "Member"}{leader.premium ? <span className="ml-1 text-[var(--gold)]" aria-label="Premium">♛</span> : null}</span>
          <span>{leader.practice_best} pts</span>
        </div>
      ))}
      {leaders.length === 0 && <p className="text-sm text-[var(--muted)]">No scores yet</p>}
    </div>
  );
}
