import React, { useEffect, useState } from "react";
import { api } from "../apiClient";

export function AdminWelcomeGift() {
  const [form, setForm] = useState({ enabled: true, days: 7, ends_on: "" });
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    api("/api/admin/welcome-gift").then((data) => setForm({ enabled: Boolean(data.enabled), days: data.days, ends_on: data.ends_on || "" })).catch((err) => setError(err.message));
  }, []);

  const save = async (event) => {
    event.preventDefault();
    setError("");
    try {
      const saved = await api("/api/admin/welcome-gift", { method: "POST", body: { enabled: form.enabled, days: Number(form.days), ends_on: form.ends_on } });
      setForm({ enabled: Boolean(saved.enabled), days: saved.days, ends_on: saved.ends_on || "" });
      setMessage("Welcome gift saved");
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <form className="card space-y-3 p-4" onSubmit={save}>
      <h2 className="text-lg font-semibold">Welcome gift</h2>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} /> Enabled</label>
      <label className="block text-sm" htmlFor="gift-days">Days</label>
      <input id="gift-days" type="number" min="1" max="90" value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })} className="min-h-11 w-full rounded-xl border px-3" />
      <label className="block text-sm" htmlFor="gift-end">End date (Lagos time, optional)</label>
      <input id="gift-end" type="date" value={form.ends_on} onChange={(e) => setForm({ ...form, ends_on: e.target.value })} className="min-h-11 w-full rounded-xl border px-3" />
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      <p role="status" aria-live="polite" className="text-sm">{message}</p>
      <button type="submit" className="btn-primary">Save welcome gift</button>
    </form>
  );
}

export function AdminInvites() {
  const [data, setData] = useState(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const load = () => api("/api/admin/invites").then(setData).catch((err) => setError(err.message));
  useEffect(() => { load(); }, []);

  const save = async (event) => {
    event.preventDefault();
    setError("");
    try {
      const settings = data.settings;
      setData(await api("/api/admin/invites", { method: "POST", body: settings }));
      setMessage("Invite settings saved");
    } catch (err) {
      setError(err.message);
    }
  };

  const voidInvite = async (id) => {
    setError("");
    try {
      setData(await api("/api/admin/invites/void", { method: "POST", body: { id } }));
      setMessage("Invite reward voided");
    } catch (err) {
      setError(err.message);
    }
  };

  if (!data) return <p className="card p-4 text-sm">{error || "Loading invites…"}</p>;
  const settings = data.settings;
  return (
    <div className="space-y-3">
      <form className="card space-y-3 p-4" onSubmit={save}>
        <h2 className="text-lg font-semibold">Invites</h2>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(settings.enabled)} onChange={(e) => setData({ ...data, settings: { ...settings, enabled: e.target.checked ? 1 : 0 } })} /> Invites on</label>
        <label className="block text-sm" htmlFor="friend-days">Friend gift days</label>
        <input id="friend-days" type="number" value={settings.friend_days} onChange={(e) => setData({ ...data, settings: { ...settings, friend_days: Number(e.target.value) } })} className="min-h-11 w-full rounded-xl border px-3" />
        <label className="block text-sm" htmlFor="referrer-days">Referrer gift days</label>
        <input id="referrer-days" type="number" value={settings.referrer_days} onChange={(e) => setData({ ...data, settings: { ...settings, referrer_days: Number(e.target.value) } })} className="min-h-11 w-full rounded-xl border px-3" />
        <label className="block text-sm" htmlFor="month-cap">Monthly gift-day cap</label>
        <input id="month-cap" type="number" value={settings.monthly_cap} onChange={(e) => setData({ ...data, settings: { ...settings, monthly_cap: Number(e.target.value) } })} className="min-h-11 w-full rounded-xl border px-3" />
        <button type="submit" className="btn-primary">Save invite settings</button>
      </form>
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      <p role="status" aria-live="polite" className="text-sm">{message}</p>
      <section className="card space-y-2 p-4">
        <h3 className="font-medium">Referrers</h3>
        {(data.referrers || []).length === 0 && <p className="text-sm">No referrers yet.</p>}
        {(data.referrers || []).map((row) => <p key={row.id} className="text-sm">{row.first_name}: {row.invited} invited, {row.days_earned} gift days</p>)}
      </section>
      <section className="card space-y-2 p-4">
        <h3 className="font-medium">Invite list</h3>
        {(data.invites || []).length === 0 && <p className="text-sm">No invites yet.</p>}
        {(data.invites || []).map((row) => (
          <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>{row.referrer} invited {row.friend}{row.voided ? " · Voided" : ""}</span>
            {!row.voided && <button type="button" className="btn-secondary" onClick={() => voidInvite(row.id)}>Void</button>}
          </div>
        ))}
      </section>
    </div>
  );
}
