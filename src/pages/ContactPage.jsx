import React, { useState } from "react";
import { useAuth } from "../context/AuthContext";
import { api } from "../apiClient";

export default function ContactPage() {
  const { user } = useAuth();
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState("");
  const [error, setError] = useState("");

  const handleSend = async () => {
    if (!user || sending || !subject.trim() || !message.trim()) return;
    setSending(true);
    setError("");
    try {
      const result = await api("/api/contact", { method: "POST", body: { subject: subject.trim(), message: message.trim() } });
      setSent(result.message || "Message sent successfully!");
      setSubject("");
      setMessage("");
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-[720px] px-4 pb-8">
      <p className="mb-4 text-sm text-[var(--muted)]">Send a message to the church. Replies will appear in your Profile.</p>
      {!user && <p className="mb-3 text-sm">Continue with Google to send a message.</p>}
      <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" className="mb-3 min-h-11 w-full rounded-2xl border px-4 text-sm" />
      <textarea value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Write your message..." className="mb-3 h-32 w-full rounded-2xl border p-3 text-sm" />
      <button type="button" disabled={!user || sending} onClick={handleSend} className="btn-primary">
        {sending ? "Sending…" : "Send Message"}
      </button>
      {sent && <p className="mt-2 text-sm text-[var(--blue-700)]">{sent}</p>}
      {error && <p className="mt-2 text-sm text-[var(--danger)]">{error}</p>}
    </div>
  );
}
