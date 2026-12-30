import React, { useEffect, useState } from "react";
import { api, timeLabel } from "../apiClient";

export default function AdminDailyCommits() {
  const [commits, setCommits] = useState([]);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    api("/api/admin/daily-commits")
      .then((data) => { if (!cancelled) setCommits(data.commits || []); })
      .catch((err) => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, []);

  return (
    <section className="card space-y-2 p-4" aria-labelledby="admin-daily-commits">
      <h2 id="admin-daily-commits" className="font-medium">Recent Daily Commits</h2>
      {error && <p role="alert" className="text-sm">{error}</p>}
      {!error && commits.length === 0 && <p className="text-sm text-[var(--muted)]">No recent Daily Commits.</p>}
      <ul className="space-y-2">
        {commits.map((commit) => (
          <li key={commit.id} className="border-t border-[var(--blue-100)] pt-2 text-sm first:border-0 first:pt-0">
            <p className="font-medium">{commit.display_name || "Member"} · {commit.calendar_day}</p>
            <p>
              {commit.source === "offline" ? "Offline" : "Online"} · {commit.status}
              {commit.reason ? ` · ${commit.reason}` : ""}
            </p>
            {commit.source === "offline" && <p className="text-xs text-[var(--muted)]">Synced {timeLabel(commit.synced_at)}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}
