import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../apiClient";

export function whatsappLink(number) {
  let digits = String(number || "").replace(/\D/g, "");
  if (!digits) return "";
  // Nigerian local numbers start with 0; convert them to the country code.
  if (!String(number).trim().startsWith("+") && digits.length === 11 && digits.startsWith("0")) {
    digits = `234${digits.slice(1)}`;
  }
  return `https://wa.me/${digits}`;
}

export default function BecomeSponsorPage() {
  const [info, setInfo] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api("/api/sponsorship").then(setInfo).catch((err) => setError(err.message));
  }, []);

  return (
    <div className="mx-auto w-full max-w-[720px] space-y-3 px-4 pb-8">
      <h1 className="text-2xl font-semibold text-[var(--blue-900)]">Become a sponsor</h1>
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      {!info && !error && <p role="status" className="text-sm">Loading…</p>}
      {info && (
        <>
          <section className="card p-4">
            <p className="whitespace-pre-wrap break-words text-sm leading-6">{info.body}</p>
          </section>
          <section className="card space-y-3 p-4" aria-labelledby="sponsor-contact-heading">
            <h2 id="sponsor-contact-heading" className="font-semibold">Contact the parish</h2>
            {info.whatsapp && (
              <p className="text-sm">
                WhatsApp:{" "}
                <a className="inline-flex min-h-11 items-center underline" href={whatsappLink(info.whatsapp)} target="_blank" rel="noopener noreferrer">
                  {info.whatsapp}
                </a>
              </p>
            )}
            {info.email && (
              <p className="break-words text-sm">
                Email:{" "}
                <a className="inline-flex min-h-11 items-center underline" href={`mailto:${info.email}`}>{info.email}</a>
              </p>
            )}
            {!info.whatsapp && !info.email && (
              <p className="text-sm">
                Please <Link to="/contact" className="underline">contact the parish</Link> to ask about sponsoring.
              </p>
            )}
          </section>
        </>
      )}
      <section className="card space-y-2 p-4" aria-labelledby="sponsor-banned-heading">
        <h2 id="sponsor-banned-heading" className="font-semibold">Banned categories</h2>
        <p className="text-sm">We do not accept sponsors from these categories:</p>
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li>Alcohol</li>
          <li>Betting and gambling</li>
          <li>Adult content</li>
          <li>Anything against church teaching</li>
        </ul>
      </section>
    </div>
  );
}

export function AdminSponsorshipPage() {
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    api("/api/admin/sponsorship").then(setForm).catch((err) => setError(err.message));
  }, []);

  const save = async (event) => {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const data = await api("/api/admin/sponsorship", { method: "POST", body: form });
      setForm(data);
      setMessage("Become a sponsor page saved");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card space-y-3 p-4" onSubmit={save}>
      <h2 className="font-medium">Become a sponsor page</h2>
      {form && (
        <>
          <div className="space-y-1">
            <label htmlFor="sponsorship-body" className="block text-sm font-medium">Text for businesses</label>
            <textarea id="sponsorship-body" required maxLength={3000} rows={6} className="w-full rounded-xl border p-3" value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
          </div>
          <div className="space-y-1">
            <label htmlFor="sponsorship-whatsapp" className="block text-sm font-medium">WhatsApp number</label>
            <input id="sponsorship-whatsapp" type="tel" maxLength={30} className="min-h-11 w-full rounded-xl border px-3" value={form.whatsapp} onChange={(e) => setForm({ ...form, whatsapp: e.target.value })} aria-describedby="sponsorship-whatsapp-help" />
            <p id="sponsorship-whatsapp-help" className="text-xs text-[var(--muted)]">Include the country code, for example +234.</p>
          </div>
          <div className="space-y-1">
            <label htmlFor="sponsorship-email" className="block text-sm font-medium">Email address</label>
            <input id="sponsorship-email" type="email" maxLength={254} className="min-h-11 w-full rounded-xl border px-3" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </div>
          <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Saving…" : "Save Become a sponsor page"}</button>
        </>
      )}
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      <p role="status" className="text-sm">{message}</p>
    </form>
  );
}
