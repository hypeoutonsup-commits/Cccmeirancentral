import React, { useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { handleGoogleLogin } from "../firebase/auth";
import { useBrand } from "../brandClient";
import { peekReturnPath, rememberReturnPath } from "../signInReturn.js";

export default function LoginPage() {
  const { user, loading, config, authMessage, me } = useAuth();
  const brand = useBrand();
  const [busy, setBusy] = useState(false);

  if (loading) return <div className="skeleton mx-4 mt-8 h-40" />;
  if (!config?.auth_signup_flow_enabled) return <Navigate to="/" replace />;
  if (user && me?.restore_available) return <Navigate to="/restore" replace />;
  if (user && me?.onboarding_completed) return <Navigate to={peekReturnPath()} replace />;
  if (user && me && !me.needs_signup && !me.onboarding_completed) return <Navigate to="/welcome" replace />;
  if (user && me?.needs_signup) return <Navigate to="/welcome" replace />;

  const start = async () => {
    if (busy) return;
    setBusy(true);
    sessionStorage.setItem("ccc-auth-intent", "google");
    rememberReturnPath();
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
        {brand.tagline ? <p className="tagline">{brand.tagline}</p> : null}
        <button type="button" disabled={busy} className="btn-primary w-full" onClick={start}>Continue with Google</button>
        {authMessage && <p className="text-sm text-[var(--danger)]">{authMessage}</p>}
        <Link to="/terms" className="block text-sm text-[var(--blue-700)]">Terms of Use</Link>
      </div>
    </div>
  );
}
