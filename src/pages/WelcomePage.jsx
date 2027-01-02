import React, { useEffect, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { api } from "../apiClient";
import { useAuth } from "../context/AuthContext";
import Avatar from "../components/Avatar";
import { squarePhoto, uploadAvatar } from "../avatarPhoto";
import { takeReturnPath } from "../signInReturn.js";

export default function WelcomePage() {
  const { user, me, config, refreshMe, logout } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({
    display_name: me?.display_name || user?.displayName || "",
    phone: "",
    birth_month: "",
    birth_day: "",
    birthday_share_consent: false,
    terms_accepted: false,
    invite_code: localStorage.getItem("ccc-invite") || "",
  });
  const [photo, setPhoto] = useState(me?.photo_url || user?.photoURL || "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!photo) setPhoto(me?.photo_url || user?.photoURL || "");
  }, [me, user, photo]);

  if (!config?.auth_signup_flow_enabled) return <Navigate to="/" replace />;
  if (!user) return <Navigate to="/login" replace />;

  const keepPhoto = () => {
    setPhoto(me?.photo_url || user?.photoURL || "");
    setMessage(me?.photo_url || user?.photoURL ? "Current photo kept" : "Your initials will be shown");
  };

  const choosePhoto = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError("");
    try {
      const blob = await squarePhoto(file);
      const saved = await uploadAvatar(blob);
      setPhoto(saved.photo_url);
      setMessage("Profile picture saved");
      await refreshMe();
    } catch (err) {
      setError(err.message);
    }
  };

  const save = async () => {
    if (!form.terms_accepted || busy) return;
    setBusy(true);
    setError("");
    try {
      const saved = await api("/api/account/welcome", { method: "POST", body: form });
      if (saved.invite_error) setError(saved.invite_error);
      localStorage.removeItem("ccc-invite");
      await refreshMe();
      navigate(takeReturnPath());
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-md space-y-3 px-4 py-6">
      <h1 className="font-semibold text-[var(--blue-700)]">Welcome</h1>
      <div className="flex items-center gap-3">
        <Avatar name={form.display_name || user.displayName} photo={photo} size={64} label="Your profile picture" />
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-secondary" onClick={keepPhoto}>Keep this photo</button>
        <label className="btn-secondary inline-flex min-h-11 cursor-pointer items-center px-3">
          Choose a different photo
          <input type="file" accept="image/*" className="sr-only" aria-label="Choose a different photo" onChange={choosePhoto} />
        </label>
        <label className="btn-secondary inline-flex min-h-11 cursor-pointer items-center px-3">
          Take a new photo
          <input type="file" accept="image/*" capture="user" className="sr-only" aria-label="Take a new photo" onChange={choosePhoto} />
        </label>
      </div>
      <p role="status" aria-live="polite" className="text-sm">{message}</p>
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      <input value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} className="min-h-11 w-full rounded-xl border px-3 text-sm" placeholder="Display name" aria-label="Display name" />
      <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="min-h-11 w-full rounded-xl border px-3 text-sm" placeholder="Phone (optional)" aria-label="Phone (optional)" />
      <div className="flex gap-2">
        <input value={form.birth_month} onChange={(e) => setForm({ ...form, birth_month: e.target.value })} className="min-h-11 w-full rounded-xl border px-3 text-sm" placeholder="Birth month" inputMode="numeric" aria-label="Birth month" />
        <input value={form.birth_day} onChange={(e) => setForm({ ...form, birth_day: e.target.value })} className="min-h-11 w-full rounded-xl border px-3 text-sm" placeholder="Birth day" inputMode="numeric" aria-label="Birth day" />
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={form.birthday_share_consent} onChange={(e) => setForm({ ...form, birthday_share_consent: e.target.checked })} />
        Share my birthday greeting in Community
      </label>
      <label className="block text-sm" htmlFor="invite-code">Invite code (optional)</label>
      <input id="invite-code" value={form.invite_code} onChange={(e) => setForm({ ...form, invite_code: e.target.value.toUpperCase() })} className="min-h-11 w-full rounded-xl border px-3 text-sm" autoComplete="off" />
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={form.terms_accepted} onChange={(e) => setForm({ ...form, terms_accepted: e.target.checked })} />
        I accept the <Link to="/terms" className="text-[var(--blue-700)]">Terms</Link> and <Link to="/privacy" className="text-[var(--blue-700)]">Privacy Policy</Link>
      </label>
      <button type="button" disabled={!form.terms_accepted || busy} className="btn-primary w-full" onClick={save}>Continue</button>
      <button type="button" className="min-h-11 text-sm text-[var(--blue-700)]" onClick={() => logout()}>Use a different Google account</button>
    </div>
  );
}
