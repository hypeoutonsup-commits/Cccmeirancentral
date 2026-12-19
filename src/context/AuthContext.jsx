import React, { createContext, useContext, useEffect, useState } from "react";
import { getRedirectResult, onAuthStateChanged, signOut } from "firebase/auth";
import { auth } from "../firebase/config";
import { GOOGLE_REDIRECT_FLAG } from "../firebase/auth";
import { api } from "../apiClient";

const AuthContext = createContext();

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [role, setRole] = useState("member");

  useEffect(() => {
    let unsubscribe = () => {};
    let cancelled = false;

    async function listen() {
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
          setLoading(false);
          return;
        }
        try {
          const me = await api("/api/me");
          if (!cancelled) setRole(me.role || "member");
        } catch (error) {
          console.error("Could not load account role:", error);
          if (!cancelled) setRole("member");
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
    try {
      await signOut(auth);
    } catch (error) {
      console.error("Authentication failed completely:", error);
    }
  };

  const isAdmin = role === "admin" || role === "master_admin";

  return (
    <AuthContext.Provider value={{ user, loading, logout, role, isAdmin, isMaster: role === "master_admin" }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
