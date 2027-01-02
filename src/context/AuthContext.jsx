import React, { createContext, useContext, useEffect, useState } from "react";
import { getRedirectResult, onAuthStateChanged, signOut } from "firebase/auth";
import { auth, authPersistence } from "../firebase/config";
import { GOOGLE_REDIRECT_FLAG } from "../firebase/auth";
import { api } from "../apiClient";
import { clearPersonalOfflineData } from "../offline/lessons";
import { clearUserState } from "../offline/state";
import { useOnline } from "../hooks/useOnline";

export const AuthContext = createContext();

const START_WAIT = 4000;
const membershipKey = (uid) => `ccc-membership-${uid}`;

function savedMembership(uid) {
  try {
    const saved = JSON.parse(localStorage.getItem(membershipKey(uid)) || "null");
    return saved && { onboarding_completed: true, ...saved };
  } catch {
    return null;
  }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [role, setRole] = useState("member");
  const [me, setMe] = useState(null);
  const [config, setConfig] = useState({ auth_signup_flow_enabled: false, is_store_app: false });
  const [authMessage, setAuthMessage] = useState("");

  const refreshMe = async () => {
    const uid = auth.currentUser?.uid;
    const profile = await api("/api/me");
    if (auth.currentUser?.uid !== uid) return profile;
    try {
      // Used only to draw the screen while the server is slow. The server checks every right itself.
      if (uid) {
        localStorage.setItem(membershipKey(uid), JSON.stringify({
          premium: Boolean(profile.premium),
          premium_until: profile.premium_until || null,
          role: profile.role || "member",
          permissions: profile.permissions || [],
          display_name: profile.display_name || "",
          terms_accepted: Boolean(profile.terms_accepted),
          onboarding_completed: Boolean(profile.onboarding_completed),
        }));
      }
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
        const current = () => !cancelled && (auth.currentUser?.uid || null) === (currentUser?.uid || null);
        setUser(currentUser);
        if (!currentUser) {
          setRole("member");
          setMe(null);
          setLoading(false);
          return;
        }
        const saved = savedMembership(currentUser.uid);
        setMe(null);
        setRole(saved?.role || "member");
        const start = (async () => {
          const currentConfig = await api("/api/config").catch(() => config);
          if (currentConfig.auth_signup_flow_enabled) {
            const profile = await api("/api/me");
            if (profile.restore_available) {
              if (auth.currentUser?.uid !== currentUser.uid) return;
              setMe(profile);
              setAuthMessage("");
              return;
            }
            if (profile.needs_signup) {
              await api("/api/signup", { method: "POST", body: {}, retry: true });
            }
          }
          await refreshMe();
          const guestRuns = Number(localStorage.getItem("ccc-practice-runs") || 0);
          if (guestRuns > 0) {
            await api("/api/practice/merge", { method: "POST", body: { guest_runs: guestRuns }, retry: true })
              .then(() => localStorage.removeItem("ccc-practice-runs"))
              .catch(() => {});
          }
        })().catch((error) => {
          if (!current()) return;
          // Only a clear answer from the server changes what the member can see.
          if (error.connection || error.status >= 500 || error.status === 429) return;
          console.error("Could not load account role:", error);
          setRole("member");
          setMe(null);
          setAuthMessage(error.data?.needs_signup || error.data?.restore_available ? "" : (error.message || ""));
        });
        // A slow server must not keep the app on its loading screen. The account arrives when it can.
        const wait = navigator.onLine === false ? 0 : START_WAIT;
        await Promise.race([start, new Promise((resolve) => { window.setTimeout(resolve, wait); })]);
        if (current()) setLoading(false);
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
        localStorage.removeItem(membershipKey(uid));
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
  const profile = me || (user ? savedMembership(user.uid) : null);
  // Admin tools follow navigator.onLine only. A slow or failed reply never hides them.
  const account = {
    role,
    isAdmin: role === "admin" || role === "master_admin",
    isMaster: role === "master_admin",
    can: (permission) => role === "master_admin" || (profile?.permissions || []).includes(permission),
  };
  const isAdmin = online && account.isAdmin;
  const can = (permission) => online && account.can(permission);

  useEffect(() => {
    if (online && user) refreshMe().catch(() => {});
    // Restore the account's permissions after reconnecting.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online]);

  const visibleMe = online || !profile ? profile : { ...profile, role: "member", permissions: [] };

  return (
    <AuthContext.Provider value={{ user, loading, logout, role: online ? role : "member", isAdmin, isMaster: online && account.isMaster, can, online, account, me: visibleMe, config, authMessage, refreshMe }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
