import React, { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { api } from "../apiClient";
import AdminExtras from "../components/AdminExtras";

export default function AdminPage() {
  const { user, isAdmin, isMaster } = useAuth();
  const [reported, setReported] = useState([]);
  const [messages, setMessages] = useState([]);
  const [adminEmail, setAdminEmail] = useState("");
  const [eventForm, setEventForm] = useState({ title: "", body: "", starts_at: "" });
  const [needForm, setNeedForm] = useState({ title: "", description: "", goal: "" });
  const [announcement, setAnnouncement] = useState({ title: "", body: "" });
  const [replyDrafts, setReplyDrafts] = useState({});
  const [busy, setBusy] = useState(false);

  const load = async () => {
    if (!isAdmin) return;
    const [reportedData, contactData] = await Promise.all([api("/api/admin/reported"), api("/api/admin/contact")]);
    setReported(reportedData.items);
    setMessages(contactData.messages);
  };

  useEffect(() => {
    load().catch(() => {});
  }, [isAdmin]);

  if (!user) return <div className="p-8 text-center">Please login to access Admin</div>;
  if (!isAdmin) return <div className="p-8 text-center text-[var(--muted)]">Admin access only</div>;

  const run = async (fn) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      await load();
    } catch (error) {
      alert(error.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-[720px] space-y-4 px-4 pb-8">
      <section className="card p-4">
        <h2 className="font-medium">Reported</h2>
        {reported.length === 0 && <p className="mt-2 text-sm text-[var(--muted)]">No reported items</p>}
        {reported.map((item) => (
          <div key={`${item.target_type}-${item.target_id}`} className="mt-3 border-t border-[var(--blue-100)] pt-3">
            <p className="text-sm">{item.body || item.target_id}</p>
            <p className="text-xs text-[var(--muted)]">{item.report_count} reports · {item.status}</p>
            <p className="text-xs text-[var(--muted)]">{item.reasons}</p>
            <div className="mt-2 flex gap-2">
              <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/restore", { method: "POST", body: { target_type: item.target_type, target_id: item.target_id } }))}>Restore</button>
              {isMaster && (
                <button type="button" className="min-h-11 text-sm text-[var(--danger)]" onClick={() => {
                  if (window.confirm("Permanently delete this item?")) {
                    run(() => api("/api/admin/delete", { method: "POST", body: { target_type: item.target_type, target_id: item.target_id } }));
                  }
                }}>Delete</button>
              )}
            </div>
          </div>
        ))}
      </section>

      <section className="card space-y-2 p-4">
        <h2 className="font-medium">Events</h2>
        <input value={eventForm.title} onChange={(e) => setEventForm({ ...eventForm, title: e.target.value })} placeholder="Event title" className="min-h-11 w-full rounded-xl border px-3 text-sm" />
        <textarea value={eventForm.body} onChange={(e) => setEventForm({ ...eventForm, body: e.target.value })} placeholder="Details" className="w-full rounded-xl border p-3 text-sm" />
        <input value={eventForm.starts_at} onChange={(e) => setEventForm({ ...eventForm, starts_at: e.target.value })} placeholder="Date" className="min-h-11 w-full rounded-xl border px-3 text-sm" />
        <button type="button" disabled={busy} className="btn-primary" onClick={() => run(() => api("/api/events", { method: "POST", body: eventForm }))}>Save event</button>
      </section>

      <section className="card space-y-2 p-4">
        <h2 className="font-medium">Needs</h2>
        <input value={needForm.title} onChange={(e) => setNeedForm({ ...needForm, title: e.target.value })} placeholder="Title" className="min-h-11 w-full rounded-xl border px-3 text-sm" />
        <textarea value={needForm.description} onChange={(e) => setNeedForm({ ...needForm, description: e.target.value })} placeholder="Description" className="w-full rounded-xl border p-3 text-sm" />
        <input value={needForm.goal} onChange={(e) => setNeedForm({ ...needForm, goal: e.target.value })} placeholder="Goal amount" className="min-h-11 w-full rounded-xl border px-3 text-sm" />
        <button type="button" disabled={busy} className="btn-primary" onClick={() => run(() => api("/api/needs", { method: "POST", body: needForm }))}>Save need</button>
      </section>

      <section className="card space-y-2 p-4">
        <h2 className="font-medium">Announcements</h2>
        <input value={announcement.title} onChange={(e) => setAnnouncement({ ...announcement, title: e.target.value })} placeholder="Title" className="min-h-11 w-full rounded-xl border px-3 text-sm" />
        <textarea value={announcement.body} onChange={(e) => setAnnouncement({ ...announcement, body: e.target.value })} placeholder="Message" className="w-full rounded-xl border p-3 text-sm" />
        <button type="button" disabled={busy} className="btn-primary" onClick={() => run(() => api("/api/announcements", { method: "POST", body: announcement }))}>Post announcement</button>
      </section>

      <section className="card p-4">
        <h2 className="font-medium">Videos and Hymns</h2>
        <p className="mt-1 text-sm text-[var(--muted)]">Add videos and hymns from the Community Videos and Hymns tabs.</p>
      </section>

      {isMaster && (
        <section className="card space-y-2 p-4">
          <h2 className="font-medium">Admin permissions</h2>
          <input value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} placeholder="Member email" className="min-h-11 w-full rounded-xl border px-3 text-sm" />
          <button type="button" disabled={busy} className="btn-primary" onClick={() => run(() => api("/api/admin/role", { method: "POST", body: { email: adminEmail, role: "admin" } }))}>Make admin</button>
        </section>
      )}

      <section className="card p-4">
        <h2 className="font-medium">Contact messages</h2>
        {messages.length === 0 && <p className="mt-2 text-sm text-[var(--muted)]">No messages yet</p>}
        {messages.map((message) => (
          <div key={message.id} className="mt-3 border-t border-[var(--blue-100)] pt-3">
            <p className="text-sm font-medium">{message.subject}</p>
            <p className="text-sm">{message.message}</p>
            <textarea value={replyDrafts[message.id] || ""} onChange={(e) => setReplyDrafts({ ...replyDrafts, [message.id]: e.target.value })} className="mt-2 w-full rounded-xl border p-2 text-sm" placeholder="Reply" />
            <button type="button" className="btn-secondary mt-2" onClick={() => run(() => api("/api/admin/contact/reply", { method: "POST", body: { message_id: message.id, body: replyDrafts[message.id] || "" } }))}>Send reply</button>
          </div>
        ))}
      </section>
      <AdminExtras />
    </div>
  );
}
