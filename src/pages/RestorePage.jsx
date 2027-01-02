import React, { useState } from "react";
import { Navigate } from "react-router-dom";
import { api } from "../apiClient";
import { useAuth } from "../context/AuthContext";
import { peekReturnPath } from "../signInReturn.js";

export default function RestorePage() {
  const { user, me, loading, logout, refreshMe } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (loading) return <div className="skeleton mx-4 mt-8 h-40" />;
  if (!user) return <Navigate to="/login" replace />;
  if (!me?.restore_available) return <Navigate to={peekReturnPath()} replace />;

  const restore = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api("/api/account/restore", { method: "POST", body: {} });
      await refreshMe();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-md px-4 py-8">
      <div className="card space-y-3 p-5">
        <h1 className="text-xl font-semibold text-[var(--blue-900)]">Restore your account?</h1>
        <p className="text-sm">Your account was deleted recently. You can restore it and bring your posts and profile back.</p>
        {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
        <button type="button" className="btn-primary w-full" disabled={busy} onClick={restore}>Restore</button>
        <button type="button" className="btn-secondary w-full" disabled={busy} onClick={() => logout()}>Not now</button>
      </div>
    </div>
  );
}
