import React, { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { api } from "../apiClient";
import AdminExtras from "../components/AdminExtras";
import AdminAnnouncements from "../components/AdminAnnouncements";

const PERMISSIONS = ["events", "announcements", "videos", "hymns", "needs", "contests", "reports", "home_content", "about", "sponsors", "birthdays", "suspend"];

export default function AdminPage() {
  const { user, isAdmin, isMaster, can } = useAuth();
  const [reported, setReported] = useState([]);
  const [messages, setMessages] = useState([]);
  const [admins, setAdmins] = useState([]);
  const [audit, setAudit] = useState([]);
  const [adminEmail, setAdminEmail] = useState("");
  const [ticks, setTicks] = useState({});
  const [eventForm, setEventForm] = useState({ title: "", body: "", starts_at: "" });
  const [needForm, setNeedForm] = useState({ title: "", description: "", goal: "" });
  const [contestTitle, setContestTitle] = useState("");
  const [replyDrafts, setReplyDrafts] = useState({});
  const [busy, setBusy] = useState(false);
  const [storageCheck, setStorageCheck] = useState(null);
  const [storageBusy, setStorageBusy] = useState(false);

  const load = async () => {
    if (!isAdmin) return;
    if (can("reports")) {
      const reportedData = await api("/api/admin/reported");
      setReported(reportedData.items);
    }
    if (isMaster) {
      const [contactData, adminData, auditData] = await Promise.all([
        api("/api/admin/contact"),
        api("/api/admin/admins"),
        api("/api/admin/audit"),
      ]);
      setMessages(contactData.messages);
      setAdmins(adminData.admins);
      setAudit(auditData.items);
    }
  };

  useEffect(() => {
    load().catch(() => {});
  }, [isAdmin, isMaster]);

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

  const editAdmin = (admin) => {
    setAdminEmail(admin.email);
    const next = {};
    for (const key of PERMISSIONS) next[key] = admin.permissions.includes(key);
    setTicks(next);
  };

  return (
    <div className="mx-auto w-full max-w-[720px] space-y-4 px-4 pb-8">
      {can("reports") && (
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
      )}

      {can("events") && (
        <section className="card space-y-2 p-4">
          <h2 className="font-medium">Events</h2>
          <input value={eventForm.title} onChange={(e) => setEventForm({ ...eventForm, title: e.target.value })} placeholder="Event title" className="min-h-11 w-full rounded-xl border px-3 text-sm" />
          <textarea value={eventForm.body} onChange={(e) => setEventForm({ ...eventForm, body: e.target.value })} placeholder="Details" className="w-full rounded-xl border p-3 text-sm" />
          <input value={eventForm.starts_at} onChange={(e) => setEventForm({ ...eventForm, starts_at: e.target.value })} placeholder="Date" className="min-h-11 w-full rounded-xl border px-3 text-sm" />
          <button type="button" disabled={busy} className="btn-primary" onClick={() => run(() => api("/api/events", { method: "POST", body: eventForm }))}>Save event</button>
        </section>
      )}

      {can("needs") && (
        <section className="card space-y-2 p-4">
          <h2 className="font-medium">Needs</h2>
          <input value={needForm.title} onChange={(e) => setNeedForm({ ...needForm, title: e.target.value })} placeholder="Title" className="min-h-11 w-full rounded-xl border px-3 text-sm" />
          <textarea value={needForm.description} onChange={(e) => setNeedForm({ ...needForm, description: e.target.value })} placeholder="Description" className="w-full rounded-xl border p-3 text-sm" />
          <input value={needForm.goal} onChange={(e) => setNeedForm({ ...needForm, goal: e.target.value })} placeholder="Goal amount" className="min-h-11 w-full rounded-xl border px-3 text-sm" />
          <button type="button" disabled={busy} className="btn-primary" onClick={() => run(() => api("/api/needs", { method: "POST", body: needForm }))}>Save need</button>
        </section>
      )}

      {can("announcements") && <AdminAnnouncements isMaster={isMaster} />}

      {(can("videos") || can("hymns")) && (
        <section className="card p-4">
          <h2 className="font-medium">Videos and Hymns</h2>
          <p className="mt-1 text-sm text-[var(--muted)]">Add videos and hymns from the Community Videos and Hymns tabs.</p>
        </section>
      )}

      {can("contests") && (
        <section className="card space-y-2 p-4">
          <h2 className="font-medium">Contests</h2>
          <input value={contestTitle} onChange={(e) => setContestTitle(e.target.value)} placeholder="Contest title" className="min-h-11 w-full rounded-xl border px-3 text-sm" />
          <button type="button" disabled={busy} className="btn-primary" onClick={() => run(async () => {
            await api("/api/admin/contests", { method: "POST", body: { title: contestTitle } });
            setContestTitle("");
          })}>Save contest</button>
        </section>
      )}

      {isMaster && (
        <section className="card space-y-2 p-4">
          <h2 className="font-medium">Admins</h2>
          <input value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} placeholder="Admin email" className="min-h-11 w-full rounded-xl border px-3 text-sm" />
          <div className="grid grid-cols-2 gap-2">
            {PERMISSIONS.map((key) => (
              <label key={key} className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" checked={Boolean(ticks[key])} onChange={(e) => setTicks({ ...ticks, [key]: e.target.checked })} />
                {key.replaceAll("_", " ")}
              </label>
            ))}
          </div>
          <button type="button" disabled={busy} className="btn-primary" onClick={() => run(() => api("/api/admin/admins", { method: "POST", body: { email: adminEmail, permissions: PERMISSIONS.filter((key) => ticks[key]) } }))}>Save admin</button>
          {admins.map((admin) => (
            <div key={admin.email} className="border-t border-[var(--blue-100)] pt-2 text-sm">
              <p className="font-medium">{admin.email}</p>
              <p className="text-xs text-[var(--muted)]">{admin.permissions.length ? admin.permissions.join(", ") : "No permissions yet"}{admin.user_id ? "" : " · waiting for first login"}</p>
              <div className="mt-1 flex gap-2">
                <button type="button" className="btn-secondary" onClick={() => editAdmin(admin)}>Edit</button>
                <button type="button" className="text-[var(--danger)]" onClick={() => run(() => api("/api/admin/admins", { method: "DELETE", body: { email: admin.email } }))}>Remove</button>
              </div>
            </div>
          ))}
        </section>
      )}

      {isMaster && (
        <section className="card space-y-2 p-4">
          <h2 className="font-medium">Storage check</h2>
          <p className="text-sm text-[var(--muted)]">Uploads a tiny test file, reads it back, then deletes it.</p>
          <button
            type="button"
            className="btn-secondary"
            disabled={storageBusy}
            onClick={async () => {
              if (storageBusy) return;
              setStorageBusy(true);
              try {
                const result = await api("/api/admin/storage-check", { method: "POST", body: {} });
                setStorageCheck(result);
              } catch (error) {
                setStorageCheck({ ok: false, steps: [{ step: "check", ok: false, detail: error.message }] });
              } finally {
                setStorageBusy(false);
              }
            }}
          >
            {storageBusy ? "Checking…" : "Storage check"}
          </button>
          {storageCheck?.steps?.map((step) => (
            <p key={step.step} className="text-sm">{step.step}: {step.ok ? "ok" : step.detail}</p>
          ))}
        </section>
      )}

      {isMaster && (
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
      )}

      {isMaster && (
        <section className="card p-4">
          <h2 className="font-medium">Audit log</h2>
          {audit.length === 0 && <p className="mt-2 text-sm text-[var(--muted)]">No audit entries yet</p>}
          {audit.map((item) => (
            <p key={item.id} className="border-t border-[var(--blue-100)] py-2 text-sm first:border-0">{item.action} · {item.target}</p>
          ))}
        </section>
      )}
      <AdminExtras />
    </div>
  );
}
