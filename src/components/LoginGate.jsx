import React, { useEffect, useState } from "react";
import { handleGoogleLogin } from "../firebase/auth";
import { rememberReturnPath } from "../signInReturn.js";

export const SIGN_IN_HEADLINE = "Log in or sign up with your Google account to view this page";

export default function LoginGate() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    rememberReturnPath();
  }, []);

  const login = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    rememberReturnPath();
    try {
      sessionStorage.setItem("ccc-auth-intent", "google");
      await handleGoogleLogin();
    } catch (err) {
      setError(err.message || "Could not start Google sign-in. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-[50vh] items-center justify-center px-4">
      <div className="card w-full max-w-md p-6 text-center">
        <h1 className="text-xl font-semibold text-[var(--blue-900)]">{SIGN_IN_HEADLINE}</h1>
        <button type="button" className="btn-primary mt-4 min-h-12 w-full" onClick={login} disabled={busy}>
          {busy ? "Opening Google…" : "Continue with Google"}
        </button>
        {error && <p className="mt-3 text-sm text-[var(--danger)]" role="alert">{error}</p>}
      </div>
    </div>
  );
}
