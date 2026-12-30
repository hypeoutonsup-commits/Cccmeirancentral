import React, { useEffect, useState } from "react";
import { api } from "../apiClient";

const INPUT = "min-h-11 w-full rounded-xl border px-3";

function download(file) {
  const bytes = Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: file.mime }));
  const link = document.createElement("a");
  link.href = url;
  link.download = file.filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function AdminTeams() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [form, setForm] = useState({ name: "", description: "", max_members: "" });
  const [days, setDays] = useState("7");
  const [member, setMember] = useState("");

  const load = () => api("/api/admin/teams").then((next) => { setData(next); setDays(String(next.cooldown_days)); }).catch((err) => setError(err.message));
  useEffect(() => { load(); }, []);

  const run = async (action) => {
    setError("");
    try { await action(); await load(); } catch (err) { setError(err.message); }
  };

  if (!data) return <p role="status">{error || "Loading teams"}</p>;

  return (
    <section aria-labelledby="admin-teams-title" className="space-y-3">
      <h2 id="admin-teams-title" className="font-medium">Teams</h2>
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}

      <form className="card space-y-2 p-4" onSubmit={(event) => { event.preventDefault(); run(async () => { await api("/api/admin/teams", { method: "POST", body: form }); setForm({ name: "", description: "", max_members: "" }); }); }}>
        <h3 className="font-medium">Create team</h3>
        <label htmlFor="team-name" className="block text-sm font-medium">Team name</label>
        <input id="team-name" className={INPUT} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <label htmlFor="team-description" className="block text-sm font-medium">Short description</label>
        <input id="team-description" className={INPUT} maxLength={140} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        <label htmlFor="team-max" className="block text-sm font-medium">Maximum members, optional</label>
        <input id="team-max" className={INPUT} inputMode="numeric" value={form.max_members} onChange={(e) => setForm({ ...form, max_members: e.target.value })} />
        <button type="submit" className="btn-primary">Create team</button>
      </form>

      <form className="card space-y-2 p-4" onSubmit={(event) => { event.preventDefault(); run(() => api("/api/admin/teams/cooldown", { method: "POST", body: { days: Number(days) } })); }}>
        <label htmlFor="team-cooldown" className="block text-sm font-medium">Days before a member can join a different team</label>
        <input id="team-cooldown" className={INPUT} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
        <button type="submit" className="btn-secondary">Save cooldown</button>
      </form>

      <div className="card space-y-2 p-4">
        <h3 className="font-medium">Challenge game</h3>
        {data.weeks.map((week) => (
          <label key={week.week_start} className="block text-sm">
            Week of {week.week_start}
            <select className={`${INPUT} mt-1`} aria-label={`Challenge game for week of ${week.week_start}`} value={week.chosen ? week.game_type : ""} onChange={(e) => run(() => api("/api/admin/teams/week", { method: "POST", body: { week_start: week.week_start, game_type: e.target.value } }))}>
              <option value="">Automatic ({week.game_name})</option>
              {data.games.map((game) => <option key={game.key} value={game.key}>{game.name}</option>)}
            </select>
          </label>
        ))}
      </div>

      <div className="card space-y-2 p-4">
        <h3 className="font-medium">This week's standings</h3>
        <ol className="space-y-1">{data.standings.map((row) => <li key={row.team_id}>{row.label}</li>)}</ol>
        <button type="button" className="btn-secondary" onClick={() => run(async () => download(await api("/api/admin/teams/export")))}>Export standings CSV</button>
      </div>

      {data.teams.map((team) => (
        <article key={team.id} className="card space-y-2 p-4">
          <h3 className="font-medium">{team.name}{team.active ? "" : " · deactivated"}</h3>
          <p className="text-sm">{team.description}</p>
          <p className="text-sm">{team.members} {team.members === 1 ? "member" : "members"}{team.leader ? ` · Leader ${team.leader}` : ""}</p>
          <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/teams/edit", { method: "POST", body: { id: team.id, name: team.name, description: team.description, max_members: team.max_members, active: !team.active } }))}>{team.active ? `Deactivate ${team.name}` : `Activate ${team.name}`}</button>
          <Rename team={team} onSave={(body) => run(() => api("/api/admin/teams/edit", { method: "POST", body: { id: team.id, ...body, active: team.active } }))} />
          <ul className="space-y-1 text-sm">
            {team.roster.map((row) => (
              <li key={row.user_id} className="flex flex-wrap items-center gap-2">
                <span>{row.name} · {row.status}{row.score == null ? "" : ` · ${row.score} points`}</span>
                {row.status === "pending" && <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/teams/decide", { method: "POST", body: { team_id: team.id, user_id: row.user_id, approve: true } }))}>Approve {row.name}</button>}
                {row.status === "pending" && <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/teams/decide", { method: "POST", body: { team_id: team.id, user_id: row.user_id, approve: false } }))}>Reject {row.name}</button>}
                {row.status === "active" && <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/teams/leader", { method: "POST", body: { team_id: team.id, user_id: row.user_id } }))}>Make {row.name} leader</button>}
                {row.status === "active" && <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/teams/remove", { method: "POST", body: { team_id: team.id, user_id: row.user_id } }))}>Remove {row.name}</button>}
              </li>
            ))}
          </ul>
          <label htmlFor={`team-add-${team.id}`} className="block text-sm font-medium">Add or move a member by user id</label>
          <input id={`team-add-${team.id}`} className={INPUT} value={member} onChange={(e) => setMember(e.target.value)} />
          <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/teams/move", { method: "POST", body: { team_id: team.id, user_id: member } }))}>Move member to {team.name}</button>
        </article>
      ))}
    </section>
  );
}

function Rename({ team, onSave }) {
  const [name, setName] = useState(team.name);
  const [description, setDescription] = useState(team.description);
  return (
    <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); onSave({ name, description, max_members: team.max_members ?? "" }); }}>
      <label htmlFor={`rename-${team.id}`} className="block text-sm font-medium">Rename {team.name}</label>
      <input id={`rename-${team.id}`} className={INPUT} value={name} onChange={(e) => setName(e.target.value)} />
      <label htmlFor={`redesc-${team.id}`} className="block text-sm font-medium">Description for {team.name}</label>
      <input id={`redesc-${team.id}`} className={INPUT} value={description} onChange={(e) => setDescription(e.target.value)} />
      <button type="submit" className="btn-secondary">Save {team.name}</button>
    </form>
  );
}
