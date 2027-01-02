import React, { useState } from "react";
import { handleGoogleLogin } from "../firebase/auth";
import { useBrand } from "../brandClient";

export default function LoginGate() {
  const brand = useBrand();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const login = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await handleGoogleLogin();
    } catch (err) {
      setError(err.message || "Could not start Google login");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-[50vh] items-center justify-center px-4">
      <div className="card w-full max-w-md p-6 text-center">
        <h1 className="text-xl font-semibold text-[var(--blue-900)]">Login with Google to view this page</h1>
        {brand.tagline ? <p className="tagline mt-2">{brand.tagline}</p> : null}
        <button type="button" className="btn-primary mt-4 min-h-12 w-full" onClick={login} disabled={busy}>
          {busy ? "Opening Google…" : "Login with Google"}
        </button>
        {error && <p className="mt-3 text-sm text-[var(--danger)]" role="alert">{error}</p>}
      </div>
    </div>
  );
}
