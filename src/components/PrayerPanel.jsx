import React, { useEffect, useState } from "react";
import { api, timeLabel } from "../apiClient";
import { useAuth } from "../context/AuthContext";
import AmenIcon from "./AmenIcon";

export default function PrayerPanel() {
  const { user, can } = useAuth();
  const [tab, setTab] = useState("Public");
  const [prayers, setPrayers] = useState([]);
  const [publicText, setPublicText] = useState("");
  const [privateTitle, setPrivateTitle] = useState("");
  const [privateText, setPrivateText] = useState("");
  const [contact, setContact] = useState(false);
  const [replyDrafts, setReplyDrafts] = useState({});
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [hidden, setHidden] = useState([]);

  const loadPublic = () => api("/api/prayers").then((data) => setPrayers(data.prayers || [])).catch(() => setPrayers([]));
  const loadHidden = () => {
    if (!can("reports")) return;
    api("/api/admin/prayers/hidden").then((data) => setHidden(data.prayers || [])).catch(() => setHidden([]));
  };

  useEffect(() => {
    loadPublic();
    loadHidden();
  }, [user]);

  const onTabKey = (event) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    setTab((current) => (current === "Public" ? "Private" : "Public"));
  };

  const sendPublic = async () => {
    if (!user || busy || !publicText.trim()) return;
    setBusy(true);
    try {
      await api("/api/prayers", { method: "POST", body: { body: publicText.trim(), visibility: "public" } });
      setPublicText("");
      await loadPublic();
      setMessage("Prayer request shared");
    } catch (error) {
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  };

  const sendPrivate = async () => {
    if (!user || busy || !privateText.trim()) return;
    setBusy(true);
    try {
      await api("/api/prayers", {
        method: "POST",
        body: { title: privateTitle.trim(), body: privateText.trim(), visibility: "private", contact_requested: contact },
      });
      setPrivateTitle("");
      setPrivateText("");
      setContact(false);
      setMessage("Private prayer request sent");
    } catch (error) {
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 px-4 pb-8">
      <div role="tablist" aria-label="Prayer" className="flex gap-2" onKeyDown={onTabKey}>
        {["Public", "Private"].map((name) => (
          <button
            key={name}
            type="button"
            role="tab"
            id={`prayer-tab-${name}`}
            aria-selected={tab === name}
            aria-controls={`prayer-panel-${name}`}
            tabIndex={tab === name ? 0 : -1}
            className={`min-h-11 rounded-full px-4 text-sm ${tab === name ? "bg-[var(--blue-700)] text-white" : "bg-white text-[var(--blue-900)]"}`}
            onClick={() => setTab(name)}
          >
            {name}
          </button>
        ))}
      </div>
      <p aria-live="polite" className="text-sm">{message}</p>
      {tab === "Public" && (
        <div role="tabpanel" id="prayer-panel-Public" aria-labelledby="prayer-tab-Public" className="space-y-3">
          {user && (
            <div className="card p-4">
              <label htmlFor="public-prayer" className="block text-sm font-medium">Prayer request</label>
              <textarea id="public-prayer" value={publicText} onChange={(event) => setPublicText(event.target.value)} className="mt-1 min-h-20 w-full rounded-2xl border border-[var(--blue-100)] p-3 text-sm" />
              <button type="button" disabled={busy} onClick={sendPublic} className="btn-primary mt-2 w-full">Share</button>
            </div>
          )}
          {prayers.map((prayer) => (
            <article key={prayer.id} className="card space-y-2 p-4">
              <p className="text-sm font-medium">{prayer.author_name}</p>
              <p className="scripture mt-1 text-sm">{prayer.body}</p>
              <p className="text-xs text-[var(--muted)]">{timeLabel(prayer.created_at)}</p>
              <button
                type="button"
                className="inline-flex min-h-11 items-center gap-1 px-2"
                aria-label="Amen"
                aria-pressed={Boolean(prayer.liked)}
                onClick={() => api("/api/prayers/amen", { method: "POST", body: { id: prayer.id } }).then(loadPublic).catch((error) => setMessage(error.message))}
              >
                <AmenIcon size={18} filled={Boolean(prayer.liked)} /> Amen {prayer.likes || 0}
              </button>
              {(prayer.replies || []).map((reply) => (
                <p key={reply.id} className="text-sm"><span className="font-medium">{reply.author_name}</span> {reply.body}</p>
              ))}
              {user && (
                <div>
                  <label htmlFor={`prayer-reply-${prayer.id}`} className="sr-only">Write a reply</label>
                  <input
                    id={`prayer-reply-${prayer.id}`}
                    value={replyDrafts[prayer.id] || ""}
                    onChange={(event) => setReplyDrafts({ ...replyDrafts, [prayer.id]: event.target.value })}
                    className="min-h-11 w-full rounded-xl border px-3 text-sm"
                  />
                  <button
                    type="button"
                    className="btn-secondary mt-2"
                    onClick={() => api("/api/prayers/reply", { method: "POST", body: { id: prayer.id, body: replyDrafts[prayer.id] || "" } }).then(() => {
                      setReplyDrafts({ ...replyDrafts, [prayer.id]: "" });
                      return loadPublic();
                    }).catch((error) => setMessage(error.message))}
                  >
                    Reply
                  </button>
                </div>
              )}
              {can("reports") && (
                <button type="button" className="btn-secondary" onClick={() => setConfirm({ title: "Hide this prayer request?", action: () => api("/api/prayers/hide", { method: "POST", body: { id: prayer.id } }).then(() => { loadPublic(); loadHidden(); }) })}>Hide</button>
              )}
            </article>
          ))}
          {prayers.length === 0 && <p className="card p-6 text-center text-sm text-[var(--muted)]">No prayer requests yet. Be the first to share.</p>}
          {can("reports") && hidden.map((prayer) => (
            <article key={prayer.id} className="card space-y-2 p-4">
              <p className="text-sm font-medium">{prayer.author_name}</p>
              <p className="text-sm">{prayer.body}</p>
              <button type="button" className="btn-secondary" onClick={() => api("/api/prayers/restore", { method: "POST", body: { id: prayer.id } }).then(() => { loadPublic(); loadHidden(); }).catch((error) => setMessage(error.message))}>Restore</button>
            </article>
          ))}
        </div>
      )}
      {tab === "Private" && (
        <div role="tabpanel" id="prayer-panel-Private" aria-labelledby="prayer-tab-Private" className="card space-y-2 p-4">
          <label htmlFor="private-title" className="block text-sm font-medium">Title (optional)</label>
          <input id="private-title" value={privateTitle} onChange={(event) => setPrivateTitle(event.target.value)} className="min-h-11 w-full rounded-xl border px-3 text-sm" />
          <label htmlFor="private-prayer" className="block text-sm font-medium">Private prayer request</label>
          <textarea id="private-prayer" maxLength={2000} value={privateText} onChange={(event) => setPrivateText(event.target.value)} className="min-h-28 w-full rounded-2xl border p-3 text-sm" />
          <p className="text-xs text-[var(--muted)]">{privateText.length} of 2000 characters</p>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={contact} onChange={(event) => setContact(event.target.checked)} />
            Please contact me by phone or email
          </label>
          <button type="button" disabled={busy} onClick={sendPrivate} className="btn-primary w-full">Send private request</button>
        </div>
      )}
      {confirm && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4">
          <div role="alertdialog" aria-modal="true" aria-labelledby="prayer-confirm-title" className="card w-full max-w-md p-4">
            <h2 id="prayer-confirm-title" className="text-lg font-semibold">{confirm.title}</h2>
            <div className="mt-4 flex gap-2">
              <button type="button" className="btn-secondary" onClick={() => setConfirm(null)}>Cancel</button>
              <button type="button" className="btn-primary" onClick={() => { const action = confirm.action; setConfirm(null); action().catch((error) => setMessage(error.message)); }}>Hide</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
