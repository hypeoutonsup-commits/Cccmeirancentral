import React, { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../apiClient";
import { useAuth } from "../context/AuthContext";
import LoginGate from "../components/LoginGate";
import Avatar from "../components/Avatar";
import { useBrand } from "../brandClient";
import { friendlyDay } from "../relativeTime.js";

const TABS = [["this", "This week"], ["last", "Last week"], ["month", "This month"], ["history", "Past weeks"]];

function announce(text) {
  const node = document.getElementById("team-live");
  if (node) node.textContent = text;
}

export default function TeamsPage() {
  const { user } = useAuth();
  const brand = useBrand();
  const [params] = useSearchParams();
  const teamId = params.get("team") || "";
  const [home, setHome] = useState(null);
  const [detail, setDetail] = useState(null);
  const [period, setPeriod] = useState("this");
  const [board, setBoard] = useState(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  const load = () => {
    api("/api/teams").then(setHome).catch((err) => setError(err.message));
    api(`/api/teams/standings?period=${period}`).then(setBoard).catch((err) => setError(err.message));
    if (teamId) api(`/api/teams/${encodeURIComponent(teamId)}`).then(setDetail).catch((err) => setError(err.message));
    else setDetail(null);
  };
  useEffect(load, [teamId, period, user?.uid]);

  const act = async (path, body, done) => {
    setError("");
    try {
      const result = await api(path, { method: "POST", body });
      setNote(result.message || done);
      announce(result.message || done);
      load();
    } catch (err) {
      setError(err.message);
      announce(err.message);
    }
  };

  if (!home) return <p className="p-6 text-center" role="status">{error || "Loading"}</p>;

  return (
    <div className="space-y-5 px-4 pb-8">
      <h1 className="text-xl font-semibold text-[var(--blue-900)]">Teams</h1>
      <p>Play together each week, and cheer one another on in the {brand.cup_name}.</p>
      <p id="team-live" className="sr-only" role="status" aria-live="polite">{note}</p>
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      {!user && <LoginGate />}
      {note && <p className="text-sm">{note}</p>}

      <section aria-labelledby="team-challenge" className="card space-y-1 p-4">
        <h2 id="team-challenge" className="font-semibold">This week's challenge</h2>
        <p>{home.challenge.game_name}</p>
        <p className="text-sm text-[var(--muted)]">{home.challenge.chosen ? "Chosen by an admin." : "Chosen automatically for this week."} Week of {friendlyDay(home.challenge.week_start)}.</p>
      </section>

      {home.me && (
        <section aria-labelledby="team-mine" className="card space-y-2 p-4">
          <h2 id="team-mine" className="font-semibold">Your team</h2>
          <p>{home.me.name} · {home.me.status === "pending" ? "Request waiting" : home.me.role === "leader" ? "Leader" : "Member"}</p>
          {home.me.status === "active" && <Link className="btn-secondary inline-flex min-h-11 items-center" to={`/game?tab=teams&team=${encodeURIComponent(home.me.team_id)}`}>Open your team</Link>}
          {home.me.status === "active" && <button type="button" className="btn-secondary" onClick={() => act("/api/teams/leave", {}, "You left the team.")}>Leave team</button>}
        </section>
      )}

      {detail && (
        <section aria-labelledby="team-detail" className="card space-y-3 p-4">
          <h2 id="team-detail" className="font-semibold">{detail.team.name}</h2>
          {detail.team.description && <p>{detail.team.description}</p>}
          <p className="text-sm">{detail.team.members} {detail.team.members === 1 ? "member" : "members"}{detail.team.leader ? ` · Leader ${detail.team.leader}` : ""}</p>
          <h3 className="font-medium">Members</h3>
          <ul className="space-y-1">{detail.members.map((member) => <li key={member.name + member.role} className="flex items-center gap-2"><Avatar name={member.name} photo={member.photo_url} size={32} />{member.name}{member.role === "leader" ? " · Leader" : ""}</li>)}</ul>
          <h3 className="font-medium">Top scorers this week</h3>
          {detail.scorers.length ? <ol className="list-decimal space-y-1 pl-5">{detail.scorers.map((row) => <li key={row.name}>{row.name}, {row.score} points</li>)}</ol> : <p className="text-sm">No scores yet.</p>}
          {user && detail.contribution != null && <p>Your contribution this week: {detail.contribution} points.</p>}
          {detail.requests.length > 0 && (
            <div className="space-y-2">
              <h3 className="font-medium">Join requests</h3>
              {detail.requests.map((row) => (
                <div key={row.user_id} className="flex flex-wrap gap-2">
                  <p className="min-h-11 self-center">{row.name}</p>
                  <button type="button" className="btn-primary" onClick={() => act("/api/teams/decide", { team_id: detail.team.id, user_id: row.user_id, approve: true }, "Request approved.")}>Approve {row.name}</button>
                  <button type="button" className="btn-secondary" onClick={() => act("/api/teams/decide", { team_id: detail.team.id, user_id: row.user_id, approve: false }, "Request rejected.")}>Reject {row.name}</button>
                </div>
              ))}
            </div>
          )}
          <Link to="/game?tab=teams" className="inline-flex min-h-11 items-center text-sm text-[var(--blue-700)]">Back to teams</Link>
        </section>
      )}

      <section aria-labelledby="team-list" className="space-y-2">
        <h2 id="team-list" className="font-semibold">Active teams</h2>
        <ul className="space-y-2">
          {home.teams.map((team) => (
            <li key={team.id} className="card space-y-2 p-4">
              <h3 className="font-medium"><Link to={`/game?tab=teams&team=${encodeURIComponent(team.id)}`}>{team.name}</Link></h3>
              {team.description && <p className="text-sm">{team.description}</p>}
              <p className="text-sm text-[var(--muted)]">{team.members} {team.members === 1 ? "member" : "members"}{team.max_members ? ` of ${team.max_members}` : ""}</p>
              {user && !home.me && <button type="button" className="btn-primary" onClick={() => act("/api/teams/request", { team_id: team.id }, "Your request was sent.")}>Request to join {team.name}</button>}
            </li>
          ))}
        </ul>
        {home.teams.length === 0 && <p className="text-sm">No teams are open right now.</p>}
      </section>

      <section aria-labelledby="team-standings" className="space-y-2">
        <h2 id="team-standings" className="font-semibold">Standings</h2>
        <div role="tablist" aria-label="Standings period" className="flex flex-wrap gap-2">
          {TABS.map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={period === key} className={period === key ? "btn-primary" : "btn-secondary"} onClick={() => setPeriod(key)}>{label}</button>
          ))}
        </div>
        {period === "history" ? (
          <div className="space-y-3">
            {(board?.weeks || []).map((week) => (
              <article key={week.week_start} className="card space-y-2 p-4">
                <h3 className="font-medium">Week of {friendlyDay(week.week_start)} · {week.game_name}</h3>
                <Standings rows={week.standings} />
              </article>
            ))}
            {board && !board.weeks?.length && <p className="text-sm">No finished weeks yet.</p>}
          </div>
        ) : <Standings rows={board?.standings || []} />}
      </section>
    </div>
  );
}

function Standings({ rows }) {
  if (!rows.length) return <p className="text-sm">No standings yet.</p>;
  return (
    <ol className="space-y-2">
      {rows.map((row) => (
        <li key={row.team_id} className="card p-3" aria-label={row.label}>
          <span aria-hidden="true">{row.ranked === false ? `${row.name}. Not ranked yet: needs 3 members to play` : `${row.place}. ${row.name} · average ${row.average} · ${row.players} scored`}</span>
        </li>
      ))}
    </ol>
  );
}
