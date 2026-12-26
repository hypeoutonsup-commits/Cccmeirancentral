import React, { useEffect, useState } from "react";
import { api, timeLabel } from "../apiClient";

export default function AdminPrivatePrayer({ say }) {
  const [counts, setCounts] = useState({ new: 0, replied: 0, closed: 0 });
  const [requests, setRequests] = useState([]);
  const [query, setQuery] = useState("");
  const [drafts, setDrafts] = useState({});
  const [emails, setEmails] = useState("");
  const [flagOn, setFlagOn] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [live, setLive] = useState("");
  const [confirm, setConfirm] = useState(null);

  const load = async (phrase = query) => {
    const data = await api(`/api/admin/prayers?q=${encodeURIComponent(phrase.trim())}`);
    setCounts(data.counts || { new: 0, replied: 0, closed: 0 });
    setRequests(data.requests || []);
    setLive(`${(data.requests || []).length} prayer requests shown`);
  };

  useEffect(() => {
    load("").catch((error) => say(error.message));
    api("/api/admin/prayers/settings").then((data) => {
      setEmails((data.emails || []).join(", "));
      setFlagOn(Boolean(data.prayer_email_enabled));
    }).catch(() => {});
  }, []);

  const run = async (fn, ok) => {
    try {
      await fn();
      say(ok);
      await load();
    } catch (error) {
      say(`Could not save: ${error.message}`);
    }
  };

  return (
    <div className="space-y-3">
      <p className="sr-only" aria-live="polite">{live}</p>
      <div className="card p-4">
        <p>New: {counts.new}</p>
        <p>Replied: {counts.replied}</p>
        <p>Closed: {counts.closed}</p>
      </div>
      <form className="card space-y-2 p-4" onSubmit={(event) => { event.preventDefault(); load().catch((error) => say(error.message)); }}>
        <label htmlFor="private-prayer-search" className="block text-sm font-medium">Search</label>
        <input id="private-prayer-search" value={query} onChange={(event) => setQuery(event.target.value)} className="min-h-11 w-full rounded-xl border px-3" />
        <button type="submit" className="btn-secondary">Search</button>
      </form>
      <button type="button" className="btn-secondary" aria-expanded={settingsOpen} onClick={() => setSettingsOpen((value) => !value)}>Settings</button>
      {settingsOpen && (
        <form className="card space-y-2 p-4" onSubmit={(event) => {
          event.preventDefault();
          run(() => api("/api/admin/prayers/settings", { method: "POST", body: { emails } }), "Saved");
        }}>
          <p className="text-sm">Prayer email notices are {flagOn ? "on" : "off"}.</p>
          <label htmlFor="prayer-team-emails" className="block text-sm font-medium">Prayer team email address(es)</label>
          <textarea id="prayer-team-emails" value={emails} onChange={(event) => setEmails(event.target.value)} className="min-h-20 w-full rounded-xl border p-3 text-sm" />
          <p className="text-xs text-[var(--muted)]">Up to 5 addresses. Separate them with commas.</p>
          <button type="submit" className="btn-primary">Save settings</button>
        </form>
      )}
      {requests.map((request) => (
        <article key={request.id} className="card space-y-2 p-4">
          <p className="font-medium">{request.member_name}</p>
          <p className="text-sm text-[var(--muted)]">{timeLabel(request.created_at)} · {request.status}</p>
          {request.title && <p className="font-medium">{request.title}</p>}
          <p className="whitespace-pre-wrap text-sm">{request.body}</p>
          {request.contact_requested && <p className="text-sm">Please contact me by phone or email</p>}
          {(request.replies || []).map((reply) => (
            <p key={reply.id} className="text-sm">Reply: {reply.body}</p>
          ))}
          <label htmlFor={`admin-reply-${request.id}`} className="block text-sm font-medium">Reply</label>
          <textarea id={`admin-reply-${request.id}`} value={drafts[request.id] || ""} onChange={(event) => setDrafts({ ...drafts, [request.id]: event.target.value })} className="min-h-20 w-full rounded-xl border p-3 text-sm" />
          <button type="button" className="btn-primary" onClick={() => run(() => api("/api/admin/prayers/reply", { method: "POST", body: { id: request.id, body: drafts[request.id] || "" } }), "Reply sent")}>Send reply</button>
          {request.status === "closed" ? (
            <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/prayers/reopen", { method: "POST", body: { id: request.id } }), "Reopened")}>Reopen</button>
          ) : (
            <button type="button" className="btn-secondary" onClick={() => setConfirm({ id: request.id })}>Mark closed</button>
          )}
        </article>
      ))}
      {confirm && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4">
          <div role="alertdialog" aria-modal="true" aria-labelledby="private-prayer-confirm" className="card w-full max-w-md p-4">
            <h2 id="private-prayer-confirm" className="text-lg font-semibold">Close this prayer request?</h2>
            <div className="mt-4 flex gap-2">
              <button type="button" className="btn-secondary" onClick={() => setConfirm(null)}>Cancel</button>
              <button type="button" className="btn-primary" onClick={() => {
                const id = confirm.id;
                setConfirm(null);
                run(() => api("/api/admin/prayers/close", { method: "POST", body: { id } }), "Closed");
              }}>Mark closed</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
