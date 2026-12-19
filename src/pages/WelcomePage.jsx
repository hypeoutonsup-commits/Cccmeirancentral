import React, { useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { api } from "../apiClient";
import { useAuth } from "../context/AuthContext";

export default function WelcomePage() {
  const { user, me, config, refreshMe } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({
    display_name: me?.display_name || user?.displayName || "",
    phone: "",
    birth_month: "",
    birth_day: "",
    birthday_share_consent: false,
    terms_accepted: false,
  });
  const [busy, setBusy] = useState(false);

  if (!config.auth_signup_flow_enabled) return <Navigate to="/" replace />;
  if (!user) return <Navigate to="/login" replace />;

  const save = async () => {
    if (!form.terms_accepted || busy) return;
    setBusy(true);
    try {
      await api("/api/account/welcome", { method: "POST", body: form });
      await refreshMe();
      navigate("/");
    } catch (error) {
      alert(error.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-md space-y-3 px-4 py-6">
      <h1 className="font-semibold text-[var(--blue-700)]">Welcome</h1>
      <input value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} className="min-h-11 w-full rounded-xl border px-3 text-sm" placeholder="Display name" />
      <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="min-h-11 w-full rounded-xl border px-3 text-sm" placeholder="Phone (optional)" />
      <div className="flex gap-2">
        <input value={form.birth_month} onChange={(e) => setForm({ ...form, birth_month: e.target.value })} className="min-h-11 w-full rounded-xl border px-3 text-sm" placeholder="Birth month" inputMode="numeric" />
        <input value={form.birth_day} onChange={(e) => setForm({ ...form, birth_day: e.target.value })} className="min-h-11 w-full rounded-xl border px-3 text-sm" placeholder="Birth day" inputMode="numeric" />
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={form.birthday_share_consent} onChange={(e) => setForm({ ...form, birthday_share_consent: e.target.checked })} />
        Share my birthday greeting in Community
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={form.terms_accepted} onChange={(e) => setForm({ ...form, terms_accepted: e.target.checked })} />
        I accept the <Link to="/terms" className="text-[var(--blue-700)]">Terms</Link> and <Link to="/privacy" className="text-[var(--blue-700)]">Privacy Policy</Link>
      </label>
      <button type="button" disabled={!form.terms_accepted || busy} className="btn-primary w-full" onClick={save}>Continue</button>
    </div>
  );
}
