import React, { useEffect, useState } from "react";
import { BrowserRouter as Router, Navigate, Routes, Route, NavLink, useLocation, Link, useNavigate } from "react-router-dom";
import { Home, Users, Globe, Heart, MoreHorizontal, Bell } from "lucide-react";
import { AuthProvider, useAuth } from "./context/AuthContext";
import HomePage from "./pages/HomePage";
import CommunityPage from "./pages/CommunityPage";
import GamePage from "./pages/GamePage";
import DonatePage from "./pages/DonatePage";
import MorePage from "./pages/MorePage";
import ContactPage from "./pages/ContactPage";
import AdminPage from "./pages/AdminPage";
import DailyCommitPage from "./pages/DailyCommitPage";
import BiblePage from "./pages/BiblePage";
import ProfilePage from "./pages/ProfilePage";
import PostPage from "./pages/PostPage";
import AnnouncementPage from "./pages/AnnouncementPage";
import EventPage from "./pages/EventPage";
import NewsPage from "./pages/NewsPage";
import PremiumPage from "./pages/PremiumPage";
import SupportersPage from "./pages/SupportersPage";
import HeaderLogo from "./components/HeaderLogo";
import SettingsPage from "./pages/SettingsPage";
import LoginPage from "./pages/LoginPage";
import WelcomePage from "./pages/WelcomePage";
import { TermsPage, GuidelinesPage, PrivacyPage, DeleteAccountPage } from "./pages/LegalPages";
import { api } from "./apiClient";
import Avatar from "./components/Avatar";
import LoginGate from "./components/LoginGate";
import { PlayerProvider } from "./components/SharedPlayer";
import { WorldwideHome, DocumentsPage, DocumentReader, FactsPage, CelestialAbout, CelestialAboutSection } from "./pages/WorldwidePage";
import ConstitutionPage from "./pages/ConstitutionPage";
import HallOfFamePage from "./pages/HallOfFamePage";
import GlobalSearch from "./components/GlobalSearch";
import MemberPage from "./pages/MemberPage";
import BecomeSponsorPage from "./pages/BecomeSponsorPage";
import { DesktopSponsorColumn, SponsorProvider, SponsorStrip, useSponsors } from "./components/SponsorStrip";
import OfflineStatus, { OfflinePage, useOnline } from "./components/OfflineStatus";
import InstallOffline from "./components/InstallOffline";
import { useInstalled } from "./hooks/useInstalled";
import SavedContentPage from "./pages/SavedContentPage";
import { NEEDS_INTERNET, offlineRoute } from "./offline/routes";

function offlineFeature(pathname) {
  if (pathname === "/members" || pathname.startsWith("/members/")) return "People search";
  return "";
}

const links = [
  { to: "/", label: "Home", icon: Home },
  { to: "/community", label: "Community", icon: Users },
  { to: "/worldwide", label: "Celestial", icon: Globe },
  { to: "/donate", label: "Donate", icon: Heart },
  { to: "/more", label: "More", icon: MoreHorizontal },
];

function Wordmark({ compact = false }) {
  const [logo, setLogo] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetch("/logo.svg").then((response) => {
      const type = response.headers.get("content-type") || "";
      if (response.ok && type.startsWith("image/") && !cancelled) setLogo("/logo.svg");
      else {
        fetch("/logo.png").then((png) => {
          const pngType = png.headers.get("content-type") || "";
          if (png.ok && pngType.startsWith("image/") && !cancelled) setLogo("/logo.png");
        }).catch(() => {});
      }
    }).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className={`wordmark${compact ? " wordmark-compact" : ""}`}>
      {logo && <img src={logo} alt="" className="wordmark-logo" />}
      <div className="min-w-0">
        <p className="wordmark-name">Celestial Church of Christ</p>
        <p className="wordmark-sub">Meiran Central Parish</p>
      </div>
    </div>
  );
}

function Shell() {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, me, loading } = useAuth();
  const sponsors = useSponsors();
  const online = useOnline();
  const installed = useInstalled();
  const [notes, setNotes] = useState([]);
  const [unread, setUnread] = useState(0);
  const [openNotes, setOpenNotes] = useState(false);

  const loadNotes = () => {
    if (!user) {
      setNotes([]);
      setUnread(0);
      return;
    }
    api("/api/notifications").then((data) => {
      setNotes(data.items || []);
      setUnread(data.unread || 0);
    }).catch(() => {
      setNotes([]);
      setUnread(0);
    });
  };

  useEffect(() => {
    loadNotes();
  }, [user, location.pathname]);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return undefined;
    const update = () => {
      const inset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      document.documentElement.style.setProperty("--keyboard-inset", `${inset}px`);
    };
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    update();
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, []);

  useEffect(() => {
    if (!user) return undefined;
    const timer = window.setInterval(() => {
      if (!document.hidden) loadNotes();
    }, 15000);
    return () => window.clearInterval(timer);
  }, [user]);

  const openNote = async (item) => {
    setOpenNotes(false);
    await api("/api/notifications/read", { method: "POST", body: { id: item.id } }).catch(() => {});
    loadNotes();
    if (item.post_id) navigate(`/post/${item.post_id}`);
    else if (item.type === "contest") navigate("/game");
    else if (item.type === "constitution") navigate("/worldwide/constitution");
    else if (item.type === "prayer") navigate("/profile");
    else if (item.type === "payment") navigate("/profile");
  };

  if (loading && !online) {
    return (
      <div className="app-shell">
        <main id="main" className="app-content">
          {installed ? <OfflinePage /> : <InstallOffline standalone />}
        </main>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="app-shell">
        <header className={`topbar${location.pathname === "/" ? " topbar-home" : ""}`}>
          <HeaderLogo />
        </header>
        <main className="app-content px-4 pt-4">
          <div className="skeleton h-24" />
          <div className="skeleton mt-3 h-40" />
        </main>
      </div>
    );
  }

  return (
    <div className={`app-shell${sponsors.strip ? " has-sponsor-strip" : ""}${location.pathname.replace(/\/+$/, "") === "/admin" ? " app-shell-admin" : ""}${sponsors.eligible && sponsors.desktop && !sponsors.hidden && location.pathname.replace(/\/+$/, "") !== "/admin" ? " has-desktop-column" : ""}`}>
      <a className="skip-link" href="#main">Skip to main content</a>
      <aside className="sidebar">
        <div className="mb-6 px-2">
          <Wordmark compact />
        </div>
        <nav className="space-y-1" aria-label="Main menu">
          {links.map((link) => (
            <NavLink key={link.to} to={link.to} end={link.to === "/"} className={({ isActive }) => `flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm ${isActive ? "bg-white text-[var(--blue-700)]" : "text-white"}`}>
              <link.icon size={20} aria-hidden="true" /> {link.label}
            </NavLink>
          ))}
        </nav>
      </aside>

      <div className="app-main">
        <header className={`topbar${user ? " topbar-signed-in" : ""}${location.pathname === "/" ? " topbar-home" : ""}`}>
          <HeaderLogo />
          <GlobalSearch />
          {user && (
            <button type="button" className="relative flex h-11 w-11 shrink-0 items-center justify-center text-white" aria-label="Notifications" onClick={() => setOpenNotes((open) => !open)}>
              <Bell size={20} />
              {unread > 0 && <span className="absolute right-0 top-1 min-w-4 rounded-full bg-white px-1 text-[10px] font-semibold leading-4 text-[var(--blue-900)]">{unread > 99 ? "99+" : unread}</span>}
            </button>
          )}
          {user && (
            <Link to="/profile" aria-label="Profile" className="shrink-0">
              <Avatar name={me?.display_name || user.displayName} photo={me?.photo_url || user.photoURL} size={36} premium={me?.premium} birthday={me?.birthday_today} />
            </Link>
          )}
        </header>
        {openNotes && (
          <div className="app-notifications card mx-4 mt-2 p-3">
            {notes.length === 0 && <p className="text-sm text-[var(--muted)]">No notifications yet.</p>}
            {notes.map((item) => (
              <button key={item.id} type="button" className="block w-full border-t border-[var(--blue-100)] py-2 text-left text-sm first:border-0" onClick={() => openNote(item)}>
                {item.body}
                {!item.read_at && <span className="ml-2 text-xs text-[var(--blue-700)]">Unread</span>}
              </button>
            ))}
          </div>
        )}
        <OfflineStatus />
        <main id="main" className="app-content">
          {/^\/(about|about-us)(\/|$)/i.test(location.pathname) ? (
            <Navigate to="/" replace />
          ) : !online && !installed && !["/bible", "/daily", "/game", "/more"].includes(location.pathname.replace(/\/+$/, "")) ? (
            <InstallOffline />
          ) : !online && offlineRoute(location.pathname) === "admin" ? (
            <section className="mx-auto w-full max-w-[720px] px-4 py-6">
              <div className="card space-y-3 p-5">
                <h1 className="text-xl font-semibold">Admin tools need internet</h1>
                <p>{NEEDS_INTERNET}</p>
                <Link to="/more" className="btn-secondary inline-flex min-h-11 items-center">Back to More</Link>
              </div>
            </section>
          ) : !online && offlineRoute(location.pathname) === "saved" ? (
            user ? <SavedContentPage /> : <LoginGate />
          ) : !online && offlineRoute(location.pathname) === "online-only" ? (
            <section className="mx-auto w-full max-w-[720px] px-4 py-6">
              <div className="card space-y-3 p-5">
                <h1 className="text-xl font-semibold">You are offline</h1>
                <p>{NEEDS_INTERNET}</p>
                <Link to="/more" className="btn-secondary inline-flex min-h-11 items-center">Back to More</Link>
              </div>
            </section>
          ) : !online && offlineRoute(location.pathname) !== "available" ? (
            <OfflinePage feature={offlineFeature(location.pathname.replace(/\/+$/, ""))} />
          ) : !user && !["/login", "/game", "/become-a-sponsor"].includes(location.pathname) ? (
            <LoginGate />
          ) : (
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/community" element={<CommunityPage />} />
            <Route path="/post/:id" element={<PostPage />} />
            <Route path="/announcement/:id" element={<AnnouncementPage />} />
            <Route path="/event/:id" element={<EventPage />} />
            <Route path="/news" element={<NewsPage />} />
            <Route path="/game" element={<GamePage />} />
            <Route path="/donate" element={<DonatePage />} />
            <Route path="/more" element={<MorePage />} />
            <Route path="/contact" element={<ContactPage />} />
            <Route path="/admin" element={<AdminPage />} />
            <Route path="/daily" element={<DailyCommitPage />} />
            <Route path="/bible" element={<BiblePage />} />
            <Route path="/profile" element={<ProfilePage />} />
            <Route path="/members/:id" element={<MemberPage />} />
            <Route path="/premium" element={<PremiumPage />} />
            <Route path="/supporters" element={<SupportersPage />} />
            <Route path="/become-a-sponsor" element={<BecomeSponsorPage />} />
            <Route path="/about" element={<Navigate to="/" replace />} />
            <Route path="/about/*" element={<Navigate to="/" replace />} />
            <Route path="/about-us" element={<Navigate to="/" replace />} />
            <Route path="/about-us/*" element={<Navigate to="/" replace />} />
            <Route path="/worldwide" element={<WorldwideHome />} />
            <Route path="/worldwide/documents" element={<DocumentsPage />} />
            <Route path="/worldwide/documents/:id" element={<DocumentReader />} />
            <Route path="/worldwide/facts" element={<FactsPage />} />
            <Route path="/worldwide/constitution" element={<ConstitutionPage />} />
            <Route path="/worldwide/order-of-service" element={<ConstitutionPage course="order_of_service" />} />
            <Route path="/worldwide/about" element={<CelestialAbout />} />
            <Route path="/worldwide/about/:slug" element={<CelestialAboutSection />} />
            <Route path="/hall-of-fame" element={<HallOfFamePage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/terms" element={<TermsPage />} />
            <Route path="/guidelines" element={<GuidelinesPage />} />
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="/delete-account" element={<DeleteAccountPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/welcome" element={<WelcomePage />} />
          </Routes>
          )}
        </main>
        <DesktopSponsorColumn />
      </div>

      <SponsorStrip />
      <nav className="bottom-nav" aria-label="Main menu">
        {links.map((link) => (
          <NavLink key={link.to} to={link.to} end={link.to === "/"} className={({ isActive }) => `flex min-h-11 min-w-11 flex-col items-center justify-center px-2 text-xs ${isActive ? "font-medium text-[var(--blue-700)]" : "text-[var(--muted)]"}`}>
            <link.icon size={22} aria-hidden="true" /> {link.label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

function SponsoredShell() {
  return (
    <SponsorProvider>
      <Shell />
    </SponsorProvider>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <PlayerProvider>
        <Router>
          <SponsoredShell />
        </Router>
      </PlayerProvider>
    </AuthProvider>
  );
}
