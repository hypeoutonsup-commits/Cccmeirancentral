import React, { useState } from "react";
import { useAuth } from "../context/AuthContext";
import { handleGoogleLogin } from "../firebase/auth";
import { rememberReturnPath } from "../signInReturn.js";
import { LogIn } from "lucide-react";

const touchTarget =
  "inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full px-5 py-3 text-sm font-medium shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 sm:w-auto";

export default function LoginButton() {
  const { user, loading } = useAuth();
  const [signingIn, setSigningIn] = useState(false);

  const onGoogleLogin = async () => {
    if (signingIn) return;
    setSigningIn(true);
    rememberReturnPath();
    try {
      sessionStorage.setItem("ccc-auth-intent", "google");
      await handleGoogleLogin();
    } finally {
      setSigningIn(false);
    }
  };

  if (loading || user) return null;

  return (
    <div className="flex w-full flex-col items-stretch gap-2 sm:items-end">
      <button
        type="button"
        onClick={onGoogleLogin}
        disabled={signingIn}
        className={`${touchTarget} bg-[var(--blue-700)] text-white disabled:opacity-70 btn-primary`}
      >
        <LogIn size={18} aria-hidden="true" />
        {signingIn ? "Opening Google…" : "Continue with Google"}
      </button>
    </div>
  );
}
