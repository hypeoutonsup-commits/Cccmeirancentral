import React, { createContext, useContext, useEffect, useState } from "react";
import { getRedirectResult, onAuthStateChanged, signOut } from "firebase/auth";
import { auth, authPersistence } from "../firebase/config";
import { GOOGLE_REDIRECT_FLAG } from "../firebase/auth";
import { api } from "../apiClient";
import { clearPersonalOfflineData } from "../offline/lessons";
import { clearUserState } from "../offline/state";
import { useOnline } from "../hooks/useOnline";

const AuthContext = createContext();

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [role, setRole] = useState("member");
  const [me, setMe] = useState(null);
  const [config, setConfig] = useState({ auth_signup_flow_enabled: false, is_store_app: false });
  const [authMessage, setAuthMessage] = useState("");

  const refreshMe = async () => {
    const profile = await api("/api/me");
    try {
      const uid = auth.currentUser?.uid;
      if (uid) localStorage.setItem(`ccc-membership-${uid}`, JSON.stringify({ premium: Boolean(profile.premium) }));
    } catch {
      // The current session still has the membership status.
    }
    setMe(profile);
    setRole(profile.role || "member");
    setAuthMessage("");
    return profile;
  };

  useEffect(() => {
    api("/api/config").then(setConfig).catch(() => {});
  }, []);

  useEffect(() => {
    let unsubscribe = () => {};
    let cancelled = false;

    async function listen() {
      authPersistence.catch(() => {});
      if (sessionStorage.getItem(GOOGLE_REDIRECT_FLAG) === "1") {
        sessionStorage.removeItem(GOOGLE_REDIRECT_FLAG);
        try {
          await getRedirectResult(auth);
        } catch (error) {
          console.error("Authentication failed completely:", error);
        }
      }
      if (cancelled) return;
      unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
        setUser(currentUser);
        if (!currentUser) {
          setRole("member");
          setMe(null);
          setLoading(false);
          return;
        }
        try {
          const currentConfig = await api("/api/config").catch(() => config);
          if (currentConfig.auth_signup_flow_enabled) {
            const intent = sessionStorage.getItem("ccc-auth-intent") || "login";
            if (intent === "signup") {
              await api("/api/signup", { method: "POST", body: {} });
            }
          }
          await refreshMe();
          const guestRuns = Number(localStorage.getItem("ccc-practice-runs") || 0);
          if (guestRuns > 0) {
            await api("/api/practice/merge", { method: "POST", body: { guest_runs: guestRuns } }).catch(() => {});
            localStorage.removeItem("ccc-practice-runs");
          }
        } catch (error) {
          if (!error.offline) console.error("Could not load account role:", error);
          if (!cancelled) {
            setRole("member");
            setMe(null);
            setAuthMessage(error.message || "");
          }
        }
        if (!cancelled) setLoading(false);
      });
    }

    listen();
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const logout = async () => {
    const uid = user?.uid;
    try {
      await signOut(auth);
      await clearPersonalOfflineData(uid).catch(() => {});
      try {
        const { clearGameOfflineData } = await import("../offline/game");
        await clearGameOfflineData(uid);
      } catch {
        // Local storage may be unavailable.
      }
      try {
        const { clearReading } = await import("../offline/content");
        await clearReading(uid);
        localStorage.removeItem(`ccc-membership-${uid}`);
      } catch {
        // Local storage may be unavailable.
      }
      clearUserState(uid);
    } catch (error) {
      console.error("Authentication failed completely:", error);
    }
    sessionStorage.removeItem("ccc-auth-intent");
    if (config.auth_signup_flow_enabled) window.location.assign("/login");
  };

  const online = useOnline();
  const isAdmin = online && (role === "admin" || role === "master_admin");
  const can = (permission) => online && (role === "master_admin" || (me?.permissions || []).includes(permission));

  useEffect(() => {
    if (online && user) refreshMe().catch(() => {});
    // Restore the account's permissions after reconnecting.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online]);

  let visibleMe = me;
  if (!online && user) {
    let premium = Boolean(me?.premium);
    if (!me) {
      try {
        premium = Boolean(JSON.parse(localStorage.getItem(`ccc-membership-${user.uid}`) || "{}").premium);
      } catch {
        premium = false;
      }
    }
    visibleMe = { ...(me || {}), premium, role: "member", permissions: [] };
  }

  return (
    <AuthContext.Provider value={{ user, loading, logout, role: online ? role : "member", isAdmin, isMaster: online && role === "master_admin", can, me: visibleMe, config, authMessage, refreshMe }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
