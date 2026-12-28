import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useOnline } from "../hooks/useOnline";

export function premiumDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Lagos" });
}

export function PremiumBadge({ premium }) {
  if (!premium) return null;
  return (
    <span className="premium-badge">
      <span aria-hidden="true">♛ Premium</span>
      <span className="sr-only">Premium member</span>
    </span>
  );
}

export function PremiumEntry({ profile = null }) {
  const { user, me } = useAuth();
  const online = useOnline();
  if (!online && user) {
    return <Link to="/premium" className="inline-flex min-h-11 items-center text-sm underline">Premium: This needs internet to show correct information</Link>;
  }
  if (!user || (!me && !profile)) return null;
  const membership = profile?.premium ? profile : me;
  if (membership?.premium) {
    return (
      <div className="premium-chip">
        <span>Premium member until {premiumDate(membership.premium_until)}</span>
        <Link to="/premium?extend=1" className="inline-flex min-h-11 items-center font-semibold underline">Extend</Link>
      </div>
    );
  }
  return <Link to="/premium" className="btn-primary inline-flex items-center justify-center">Go Premium</Link>;
}

const WEEK = 7 * 864e5;

export function PremiumHome() {
  const { user, me } = useAuth();
  const key = `ccc-premium-card-${me?.id || user?.uid || ""}`;
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!user || !me) {
      setVisible(false);
      return;
    }
    try {
      const dismissed = Number(localStorage.getItem(key) || 0);
      setVisible(!dismissed || Date.now() - dismissed >= WEEK);
    } catch {
      setVisible(true);
    }
  }, [user, me, key]);

  if (!user || !me) return null;
  if (me.premium) return <div><PremiumEntry /></div>;
  if (!visible) return null;

  const dismiss = () => {
    try { localStorage.setItem(key, String(Date.now())); } catch { /* Keep the card dismissed for this visit. */ }
    setVisible(false);
  };

  return (
    <aside className="premium-home-card" aria-label="Support our growth">
      <Link to="/premium" className="flex min-h-11 flex-1 items-center text-sm font-medium text-[var(--blue-900)]">
        Support our growth. Go Premium
      </Link>
      <button type="button" className="flex min-h-11 min-w-11 items-center justify-center rounded-lg" onClick={dismiss} aria-label="Dismiss Premium card">
        <span aria-hidden="true">×</span>
      </button>
    </aside>
  );
}
