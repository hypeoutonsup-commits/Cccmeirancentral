import React, { useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { handleGoogleLogin } from "../firebase/auth";
import { useBrand } from "../brandClient";

export default function LoginPage() {
  const { user, loading, config, authMessage, me } = useAuth();
  const brand = useBrand();
  const [busy, setBusy] = useState(false);

  if (loading) return <div className="skeleton mx-4 mt-8 h-40" />;
  if (!config.auth_signup_flow_enabled) return <Navigate to="/" replace />;
  if (user && me?.onboarding_completed) return <Navigate to="/" replace />;
  if (user && me && !me.onboarding_completed) return <Navigate to="/welcome" replace />;

  const start = async (intent) => {
    if (busy) return;
    setBusy(true);
    sessionStorage.setItem("ccc-auth-intent", intent);
    try {
      await handleGoogleLogin();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-md px-4 py-8">
      <div className="card space-y-3 p-5">
        <img src="/logo.svg" alt="" className="h-14 w-14" onError={(event) => { event.currentTarget.src = "/logo.png"; }} />
        <h1 className="font-semibold text-[var(--blue-700)]">CCC Meiran Central Parish</h1>
        <p className="tagline">{brand.tagline}</p>
        <button type="button" disabled={busy} className="btn-primary w-full" onClick={() => start("login")}>Log in</button>
        <button type="button" disabled={busy} className="btn-secondary w-full" onClick={() => start("signup")}>Sign up</button>
        {authMessage && <p className="text-sm text-[var(--danger)]">{authMessage}</p>}
        <p className="text-xs text-[var(--muted)]">Both options use Continue with Google.</p>
        <Link to="/terms" className="block text-sm text-[var(--blue-700)]">Terms of Use</Link>
      </div>
    </div>
  );
}
