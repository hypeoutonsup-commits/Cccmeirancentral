import React, { useEffect, useState } from "react";
import { api } from "../apiClient";
import { formatBytes } from "../offline/gameRules";

export default function AdminOfflineGame() {
  const [share, setShare] = useState("25");
  const [summary, setSummary] = useState(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api("/api/admin/game-offline").then((data) => {
      if (cancelled) return;
      setSummary(data);
      setShare(String(data.offline_share ?? 25));
    }).catch((err) => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, []);

  const save = async (event) => {
    event.preventDefault();
    setMessage("");
    setError("");
    const value = Number(share);
    if (share.trim() === "" || !Number.isInteger(value) || value < 0 || value > 100) {
      setError("Offline share of questions must be a whole number from 0 to 100");
      return;
    }
    setSaving(true);
    try {
      const data = await api("/api/admin/game-offline", { method: "POST", body: { offline_share: value } });
      setSummary(data);
      setMessage("Offline share saved. It applies to new questions and imports.");
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="card space-y-3 p-4" onSubmit={save}>
      <h2 className="font-medium">Offline Practice settings</h2>
      <label htmlFor="setting-offline-share" className="block text-sm font-medium">Offline share of questions</label>
      <input
        id="setting-offline-share"
        type="number"
        min="0"
        max="100"
        step="1"
        required
        inputMode="numeric"
        aria-describedby="setting-offline-share-help"
        className="min-h-11 w-full rounded-xl border px-3"
        value={share}
        onChange={(event) => setShare(event.target.value)}
      />
      <p id="setting-offline-share-help" className="text-sm">Percentage of new questions available offline. Existing questions keep their current assignment.</p>
      {summary && (
        <p className="text-sm">
          {summary.offline_questions} of {summary.total_questions} active questions are available offline; {summary.server_questions} are server only.
          {" "}Offline pack: {formatBytes(summary.compressed_bytes)} compressed ({summary.compressed_bytes} bytes).
        </p>
      )}
      <p role="status" aria-live="polite" className="text-sm">{message}</p>
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      <button type="submit" className="btn-primary" disabled={saving}>Save offline share</button>
    </form>
  );
}
