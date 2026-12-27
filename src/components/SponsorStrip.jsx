import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { api } from "../apiClient";
import { useAuth } from "../context/AuthContext";

const SponsorContext = createContext({ visible: false, sponsor: null });

export function isPaymentPage(pathname) {
  const clean = String(pathname || "").toLowerCase().replace(/\/+$/, "") || "/";
  return clean === "/premium" || clean.startsWith("/premium/") || clean === "/donate" || clean.startsWith("/donate/");
}

function useDesktop() {
  const query = "(min-width: 1024px)";
  const [desktop, setDesktop] = useState(() => typeof window !== "undefined" && Boolean(window.matchMedia?.(query).matches));
  useEffect(() => {
    const media = window.matchMedia?.(query);
    if (!media) return undefined;
    const update = () => setDesktop(media.matches);
    update();
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, []);
  return desktop;
}

export function SponsorProvider({ children }) {
  const location = useLocation();
  const { user, me, loading } = useAuth();
  const desktop = useDesktop();
  const [sponsors, setSponsors] = useState([]);
  const [ready, setReady] = useState(false);
  const [turn, setTurn] = useState(0);
  const page = `${location.pathname}${location.search}`;
  const previous = useRef(page);
  const premium = Boolean(user && me?.premium);
  const known = !loading && (!user || Boolean(me));
  const eligible = known && !premium;
  const hidden = isPaymentPage(location.pathname);

  useEffect(() => {
    if (previous.current !== page) {
      previous.current = page;
      setTurn((value) => value + 1);
    }
  }, [page]);

  useEffect(() => {
    let cancelled = false;
    if (!eligible) {
      setSponsors([]);
      setReady(false);
      return undefined;
    }
    const load = () => api("/api/sponsors/strip")
      .then((data) => {
        if (!cancelled) {
          setSponsors(data.sponsors || []);
          setReady(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSponsors([]);
          setReady(true);
        }
      });
    load();
    window.addEventListener("parish-sponsors", load);
    return () => {
      cancelled = true;
      window.removeEventListener("parish-sponsors", load);
    };
  }, [eligible, user?.uid, page]);

  const sponsor = sponsors.length ? sponsors[turn % sponsors.length] : null;
  const value = {
    eligible,
    desktop,
    hidden,
    ready,
    sponsor,
    strip: eligible && !desktop && !hidden,
  };
  return <SponsorContext.Provider value={value}>{children}</SponsorContext.Provider>;
}

export const useSponsors = () => useContext(SponsorContext);

function safeLink(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? value : "";
  } catch {
    return "";
  }
}

export function SponsorStrip() {
  const { strip, ready, sponsor } = useSponsors();
  const ref = useRef(null);

  useEffect(() => {
    if (!strip) return undefined;
    const nav = document.querySelector(".bottom-nav");
    const shell = ref.current?.closest?.(".app-shell");
    if (!nav || !shell) return undefined;
    const update = () => shell.style.setProperty("--bottom-nav-height", `${nav.getBoundingClientRect().height}px`);
    update();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    observer?.observe(nav);
    return () => observer?.disconnect();
  }, [strip]);

  if (!strip) return null;

  let content;
  if (!ready) {
    content = <div className="sponsor-strip-content" />;
  } else if (sponsor) {
    const inner = (
      <>
        {sponsor.logo && <img src={sponsor.logo} alt="" width="28" height="28" className="sponsor-strip-logo" />}
        <span className="truncate">Sponsored by {sponsor.name}</span>
      </>
    );
    const link = safeLink(sponsor.link);
    content = link ? (
      <a className="sponsor-strip-content" href={link} target="_blank" rel="noopener noreferrer" aria-label={`Sponsored, ${sponsor.name}`}>
        {inner}
      </a>
    ) : (
      <div className="sponsor-strip-content" role="note" aria-label={`Sponsored, ${sponsor.name}`}>{inner}</div>
    );
  } else {
    content = (
      <Link to="/become-a-sponsor" className="sponsor-strip-content">
        <span className="truncate">Your business here. Become a sponsor</span>
      </Link>
    );
  }

  return (
    <aside ref={ref} className="sponsor-strip" aria-label={sponsor ? `Sponsored, ${sponsor.name}` : "Sponsorship"}>
      {content}
    </aside>
  );
}

export function DesktopSponsorColumn() {
  const { eligible, desktop, hidden, ready, sponsor } = useSponsors();
  const location = useLocation();
  if (!eligible || !desktop || hidden || location.pathname.replace(/\/+$/, "") === "/admin") return null;

  const link = sponsor ? safeLink(sponsor.link) : "";
  const details = sponsor && (
    <>
      <p className="text-xs font-semibold text-[var(--muted)]">Sponsored</p>
      {sponsor.logo && <img src={sponsor.logo} alt="" className="desktop-sponsor-logo" />}
      <p className="break-words text-lg font-semibold text-[var(--blue-900)]">{sponsor.name}</p>
      <p className="text-sm">Sponsored by {sponsor.name}</p>
    </>
  );

  return (
    <aside className="desktop-sponsor-column" aria-label="Sponsors and Premium">
      {ready && (
        sponsor ? (
          link ? (
            <a href={link} target="_blank" rel="noopener noreferrer" className="desktop-sponsor-card" aria-label={`Sponsored, ${sponsor.name}`}>
              {details}
            </a>
          ) : (
            <div className="desktop-sponsor-card" role="note" aria-label={`Sponsored, ${sponsor.name}`}>{details}</div>
          )
        ) : (
          <Link to="/become-a-sponsor" className="desktop-sponsor-card">
            <p className="text-lg font-semibold text-[var(--blue-900)]">Your business here.</p>
            <p className="text-sm">Become a sponsor</p>
          </Link>
        )
      )}
      <section className="card desktop-premium-card space-y-3 p-4" aria-labelledby="desktop-premium-heading">
        <h2 id="desktop-premium-heading" className="text-lg font-semibold text-[var(--blue-900)]">Go Premium</h2>
        <p className="text-sm">Your Premium membership helps this church app grow, stay running, and reach more people.</p>
        <Link to="/premium" className="btn-primary w-full">Go Premium</Link>
      </section>
    </aside>
  );
}
