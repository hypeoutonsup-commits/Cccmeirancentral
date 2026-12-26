import React, { useEffect, useState } from "react";
import { api } from "../apiClient";
import { youtubeChannelUrl } from "../../youtube-links.js";

export function AdminChurchInformation() {
  const [link, setLink] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    api("/api/admin/church-information")
      .then((data) => {
        setLink(data.youtube_channel_url || "");
        setLoaded(true);
      })
      .catch((err) => setError(err.message));
  }, []);

  const save = async (event) => {
    event.preventDefault();
    setMessage("");
    setError("");
    if (link.trim() && !youtubeChannelUrl(link)) {
      setError("Enter a valid youtube.com channel or handle link");
      return;
    }
    setBusy(true);
    try {
      const data = await api("/api/admin/church-information", { method: "POST", body: { youtube_channel_url: link.trim() } });
      setLink(data.youtube_channel_url);
      setMessage("Church information saved");
      window.dispatchEvent(new Event("parish-church-information"));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card space-y-3 p-4" onSubmit={save} noValidate>
      <label htmlFor="church-youtube-channel" className="block text-sm font-medium">YouTube channel link</label>
      <input
        id="church-youtube-channel"
        type="url"
        value={link}
        onChange={(event) => setLink(event.target.value)}
        placeholder="https://www.youtube.com/@yourchurch"
        aria-describedby="church-youtube-help"
        aria-invalid={Boolean(error)}
        disabled={!loaded}
        className="min-h-11 w-full rounded-xl border px-3"
      />
      <p id="church-youtube-help" className="text-sm text-[var(--muted)]">
        Videos from this channel show a Subscribe on YouTube button. Leave empty to hide that button on all videos.
      </p>
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      <p role="status" aria-live="polite" className="text-sm">{message}</p>
      <button type="submit" className="btn-primary" disabled={!loaded || busy}>{busy ? "Saving…" : "Save church information"}</button>
    </form>
  );
}

export function AdminMostLovedSettings() {
  const [min, setMin] = useState("3");
  const [days, setDays] = useState("7");
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    api("/api/admin/most-loved")
      .then((data) => {
        setMin(String(data.min_loves));
        setDays(String(data.days));
        setLoaded(true);
      })
      .catch((err) => setError(err.message));
  }, []);

  const save = async (event) => {
    event.preventDefault();
    setMessage("");
    setError("");
    setBusy(true);
    try {
      await api("/api/admin/most-loved", { method: "POST", body: { min_loves: Number(min), days: Number(days) } });
      setMessage("Settings saved");
      window.dispatchEvent(new Event("parish-most-loved"));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card space-y-3 p-4" onSubmit={save}>
      <h2 className="font-medium">Most loved</h2>
      <label htmlFor="most-loved-min" className="block text-sm font-medium">Minimum Loves</label>
      <input id="most-loved-min" type="number" inputMode="numeric" min="1" max="100000" step="1" required value={min} disabled={!loaded} onChange={(event) => setMin(event.target.value)} className="min-h-11 w-full rounded-xl border px-3" />
      <label htmlFor="most-loved-days" className="block text-sm font-medium">Consider posts from the last number of days</label>
      <input id="most-loved-days" type="number" inputMode="numeric" min="1" max="3650" step="1" required value={days} disabled={!loaded} onChange={(event) => setDays(event.target.value)} className="min-h-11 w-full rounded-xl border px-3" />
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      <p role="status" aria-live="polite" className="text-sm">{message}</p>
      <button type="submit" className="btn-primary" disabled={!loaded || busy}>{busy ? "Saving…" : "Save settings"}</button>
    </form>
  );
}
