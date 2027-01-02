import React, { useEffect, useState } from "react";
import { api } from "../apiClient";
import { auth } from "../firebase/config";
import { youtubeChannelUrl } from "../../youtube-links.js";
import { androidAppUrl } from "../../android-link.js";
import { askAppConfirm } from "../appNotice.js";

export function AdminChurchInformation() {
  const [link, setLink] = useState("");
  const [androidLink, setAndroidLink] = useState("");
  const [tagline, setTagline] = useState("");
  const [cupName, setCupName] = useState("");
  const [tour, setTour] = useState(["", "", ""]);
  const [showCounts, setShowCounts] = useState(true);
  const [androidError, setAndroidError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    api("/api/admin/church-information")
      .then((data) => {
        setLink(data.youtube_channel_url || "");
        setAndroidLink(data.android_app_url || "");
        setTagline(data.tagline || "");
        setCupName(data.cup_name || "");
        setTour(Array.isArray(data.tour) ? data.tour : ["", "", ""]);
        setShowCounts(data.show_activity_counts !== false);
        setLoaded(true);
      })
      .catch((err) => setError(err.message));
  }, []);

  const save = async (event) => {
    event.preventDefault();
    setMessage("");
    setError("");
    setAndroidError("");
    if (link.trim() && !youtubeChannelUrl(link)) {
      setError("Enter a valid youtube.com channel or handle link");
      return;
    }
    if (androidLink.trim() && !androidAppUrl(androidLink)) {
      setAndroidError("Enter a full link that starts with https://");
      return;
    }
    setBusy(true);
    try {
      const data = await api("/api/admin/church-information", { method: "POST", body: { youtube_channel_url: link.trim(), android_app_url: androidLink.trim(), tagline: tagline.trim(), cup_name: cupName.trim(), tour, show_activity_counts: showCounts } });
      setLink(data.youtube_channel_url);
      setAndroidLink(data.android_app_url || "");
      setTagline(data.tagline || "");
      setCupName(data.cup_name || "");
      setTour(Array.isArray(data.tour) ? data.tour : tour);
      setShowCounts(data.show_activity_counts !== false);
      setMessage("Church information saved");
      window.dispatchEvent(new Event("parish-church-information"));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const downloadText = async () => {
    setError("");
    setMessage("");
    try {
      const token = await auth.currentUser.getIdToken();
      const response = await fetch("/api/admin/app-text", { headers: { authorization: `Bearer ${token}` } });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "The app text could not be downloaded");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const file = document.createElement("a");
      file.href = url;
      file.download = "ccc-app-text.txt";
      document.body.appendChild(file);
      file.click();
      file.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage("Download started");
    } catch (err) {
      setError(err.message);
    }
  };

  const downloadBible = async () => {
    setError("");
    setMessage("");
    try {
      const token = await auth.currentUser.getIdToken();
      const response = await fetch("/api/admin/kjv.xlsx", { headers: { authorization: `Bearer ${token}` } });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "The Bible file could not be downloaded");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "CCC-KJV-Bible.xlsx";
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage("Download started");
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="space-y-3">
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
      <label htmlFor="church-android-link" className="block text-sm font-medium">Android app link</label>
      <input
        id="church-android-link"
        type="url"
        value={androidLink}
        onChange={(event) => setAndroidLink(event.target.value)}
        placeholder="https://play.google.com/store/apps/details?id=…"
        aria-describedby="church-android-help"
        aria-invalid={Boolean(androidError)}
        disabled={!loaded}
        className="min-h-11 w-full rounded-xl border px-3"
      />
      <p id="church-android-help" className="text-sm text-[var(--muted)]">
        The Play Store page or APK file that opens from the "Install our app for Android" card. Leave empty to use the phone's own Install prompt.
      </p>
      {androidError && <p role="alert" className="text-sm text-[var(--danger)]">{androidError}</p>}
      <p role="status" aria-live="polite" className="text-sm">{message}</p>
      <label htmlFor="church-tagline" className="block text-sm font-medium">Tagline</label>
      <input id="church-tagline" value={tagline} onChange={(event) => setTagline(event.target.value)} disabled={!loaded} className="min-h-11 w-full rounded-xl border px-3" />
      <label htmlFor="church-cup-name" className="block text-sm font-medium">Hallelujah Cup name</label>
      <input id="church-cup-name" value={cupName} onChange={(event) => setCupName(event.target.value)} disabled={!loaded} className="min-h-11 w-full rounded-xl border px-3" />
      {tour.map((card, index) => (
        <div key={index}>
          <label htmlFor={`church-tour-${index}`} className="block text-sm font-medium">Welcome tour card {index + 1}</label>
          <textarea id={`church-tour-${index}`} value={card} onChange={(event) => setTour((current) => current.map((item, itemIndex) => (itemIndex === index ? event.target.value : item)))} disabled={!loaded} className="mt-1 w-full rounded-xl border p-3" />
        </div>
      ))}
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={showCounts} onChange={(event) => setShowCounts(event.target.checked)} />
        Show activity counts
      </label>
      <button type="submit" className="btn-primary" disabled={!loaded || busy}>{busy ? "Saving..." : "Save church information"}</button>
    </form>
    <div className="card space-y-2 p-4">
      <button type="button" className="btn-secondary" onClick={downloadBible}>Download KJV as Excel</button>
      <button type="button" className="btn-secondary" onClick={downloadText}>Download all app text</button>
    </div>
    <AdminLearnMore />
    </div>
  );
}

function AdminLearnMore() {
  const [sections, setSections] = useState([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    api("/api/admin/learn-more").then((data) => setSections(data.sections || [])).catch((err) => setError(err.message));
  }, []);

  const save = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const data = await api("/api/admin/learn-more", { method: "POST", body: { sections } });
      setSections(data.sections || sections);
      setMessage("Learn More saved");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card space-y-3 p-4" onSubmit={save}>
      <h2 className="font-medium">Learn More</h2>
      {sections.map((section, index) => (
        <div key={section.key} className="space-y-1">
          <label className="block text-sm font-medium" htmlFor={`learn-title-${section.key}`}>{section.title} title</label>
          <input id={`learn-title-${section.key}`} value={section.title} onChange={(event) => setSections((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, title: event.target.value } : item))} className="min-h-11 w-full rounded-xl border px-3" />
          <label className="block text-sm font-medium" htmlFor={`learn-body-${section.key}`}>{section.title} text</label>
          <textarea id={`learn-body-${section.key}`} value={section.body} onChange={(event) => setSections((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, body: event.target.value } : item))} className="min-h-24 w-full rounded-xl border p-3" />
        </div>
      ))}
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      <p role="status" aria-live="polite" className="text-sm">{message}</p>
      <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Saving..." : "Save Learn More"}</button>
    </form>
  );
}

export function AdminBackups() {
  const [backups, setBackups] = useState([]);
  const [warning, setWarning] = useState("");
  const [storage, setStorage] = useState(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = () => api("/api/admin/backups").then((data) => {
    setBackups(data.backups || []);
    setWarning(data.warning || "");
    setStorage(data);
  }).catch((err) => setError(err.message));

  useEffect(() => { load(); }, []);

  const create = async () => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const data = await api("/api/admin/backups", { method: "POST", body: {} });
      setBackups(data.backups || []);
      setWarning(data.warning || "");
      setStorage(data);
      setMessage(data.skipped ? data.warning : "Backup created");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const download = async (name) => {
    if (!(await askAppConfirm("This file contains private member data. Keep it safe."))) return;
    setError("");
    setMessage("");
    try {
      const token = await auth.currentUser.getIdToken();
      const response = await fetch(`/api/admin/backups/${encodeURIComponent(name)}/download`, { headers: { authorization: `Bearer ${token}` } });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "The backup could not be downloaded");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage("Download started");
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <section className="card space-y-3 p-4" aria-labelledby="admin-backups-heading">
      <h2 id="admin-backups-heading" className="text-lg font-semibold">Backups</h2>
      <p className="text-sm text-[var(--muted)]">Database snapshots only. Media files stay in storage.</p>
      {storage && (
        <p className={`text-sm font-medium ${storage.storage_persistent ? "text-green-700" : "text-[var(--danger)]"}`} role="status">
          {storage.storage_label}
          {storage.storage_persistent ? ` · ${storage.file_size} bytes · last backup ${storage.last_backup_at ? new Date(storage.last_backup_at).toLocaleString() : "none yet"}` : ""}
        </p>
      )}
      {storage && <p className="text-sm" role="status">{storage.offsite_label}</p>}
      {warning && <p role="alert" className="text-sm text-[var(--danger)]">{warning}</p>}
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      <p role="status" aria-live="polite" className="text-sm">{message}</p>
      <button type="button" className="btn-primary" onClick={create} disabled={busy}>{busy ? "Creating backup…" : "Create backup now"}</button>
      {backups.length === 0 ? <p className="text-sm">No backups yet.</p> : (
        <ul className="space-y-2">
          {backups.map((item) => (
            <li key={item.name} className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm">{new Date(item.created_at).toLocaleString()} · {item.size} bytes</span>
              <button type="button" className="btn-secondary" onClick={() => download(item.name)} aria-label={`Download backup ${item.name}`}>Download backup</button>
            </li>
          ))}
        </ul>
      )}
    </section>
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
      <button type="submit" className="btn-primary" disabled={!loaded || busy}>{busy ? "Saving..." : "Save settings"}</button>
    </form>
  );
}
