import React, { useEffect, useState } from "react";
import { BrowserRouter as Router, Routes, Route, NavLink, useLocation, Link } from "react-router-dom";
import { Home, Users, Trophy, Heart, MoreHorizontal, Bell } from "lucide-react";
import { AuthProvider, useAuth } from "./context/AuthContext";
import HomePage from "./pages/HomePage";
import CommunityPage from "./pages/CommunityPage";
import GamePage from "./pages/GamePage";
import DonatePage from "./pages/DonatePage";
import MorePage from "./pages/MorePage";
import ContactPage from "./pages/ContactPage";
import AdminPage from "./pages/AdminPage";
import DailyCommitPage from "./pages/DailyCommitPage";
import ProfilePage from "./pages/ProfilePage";
import PostPage from "./pages/PostPage";
import PremiumPage from "./pages/PremiumPage";
import AboutPage from "./pages/AboutPage";
import SettingsPage from "./pages/SettingsPage";
import LoginPage from "./pages/LoginPage";
import WelcomePage from "./pages/WelcomePage";
import { TermsPage, GuidelinesPage, PrivacyPage, DeleteAccountPage } from "./pages/LegalPages";
import { api } from "./apiClient";
import Avatar from "./components/Avatar";

const titles = {
  "/": "Home",
  "/community": "Community",
  "/game": "Game",
  "/donate": "Donate",
  "/more": "More",
  "/contact": "Contact",
  "/admin": "Admin Panel",
  "/daily": "Daily Commit",
  "/profile": "Profile",
  "/premium": "Premium",
  "/about": "About Us",
  "/settings": "Notifications",
  "/terms": "Terms of Use",
  "/guidelines": "Community Guidelines",
  "/privacy": "Privacy Policy",
  "/delete-account": "Delete account",
  "/login": "Log in",
  "/welcome": "Welcome",
};

function titleFor(pathname) {
  if (pathname.startsWith("/post/")) return "Post";
  return titles[pathname] || "CCC Meiran Central Parish";
}

const links = [
  { to: "/", label: "Home", icon: Home },
  { to: "/community", label: "Community", icon: Users },
  { to: "/game", label: "Game", icon: Trophy },
  { to: "/donate", label: "Donate", icon: Heart },
  { to: "/more", label: "More", icon: MoreHorizontal },
];

function Shell() {
  const location = useLocation();
  const { user, me } = useAuth();
  const [notes, setNotes] = useState([]);
  const [openNotes, setOpenNotes] = useState(false);

  useEffect(() => {
    if (!user) return;
    api("/api/notifications").then((data) => setNotes(data.items)).catch(() => setNotes([]));
  }, [user, location.pathname]);

  const unread = notes.filter((item) => !item.read_at).length;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="mb-6 flex items-center gap-3 px-2">
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-xs font-bold text-[var(--blue-700)]">CCC</div>
          <p className="text-sm font-semibold text-white">CCC Meiran Central Parish</p>
        </div>
        <nav className="space-y-1">
          {links.map((link) => (
            <NavLink key={link.to} to={link.to} className={({ isActive }) => `flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm ${isActive ? "bg-white text-[var(--blue-700)]" : "text-white"}`}>
              <link.icon size={20} /> {link.label}
            </NavLink>
          ))}
        </nav>
      </aside>

      <div className="app-main">
        <header className="topbar">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white text-xs font-bold text-[var(--blue-700)]">CCC</div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-white">{titleFor(location.pathname)}</p>
            <p className="truncate text-xs text-[var(--blue-100)]">CCC Meiran Central Parish</p>
          </div>
          {user && (
            <button type="button" className="relative flex h-11 w-11 items-center justify-center text-white" aria-label="Notifications" onClick={() => {
              setOpenNotes((open) => !open);
              api("/api/notifications/read", { method: "POST", body: {} }).catch(() => {});
            }}>
              <Bell size={20} />
              {unread > 0 && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-white" />}
            </button>
          )}
          {user && (
            <Link to="/profile" aria-label="Profile">
              <Avatar name={me?.display_name || user.displayName} photo={me?.photo_url || user.photoURL} size={36} premium={me?.premium} birthday={me?.birthday_today} />
            </Link>
          )}
        </header>
        {openNotes && (
          <div className="card mx-4 mt-2 p-3">
            {notes.length === 0 && <p className="text-sm text-[var(--muted)]">No notifications yet.</p>}
            {notes.map((item) => <p key={item.id} className="border-t border-[var(--blue-100)] py-2 text-sm first:border-0">{item.body}</p>)}
          </div>
        )}
        <main className="app-content">
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/community" element={<CommunityPage />} />
            <Route path="/post/:id" element={<PostPage />} />
            <Route path="/game" element={<GamePage />} />
            <Route path="/donate" element={<DonatePage />} />
            <Route path="/more" element={<MorePage />} />
            <Route path="/contact" element={<ContactPage />} />
            <Route path="/admin" element={<AdminPage />} />
            <Route path="/daily" element={<DailyCommitPage />} />
            <Route path="/profile" element={<ProfilePage />} />
            <Route path="/premium" element={<PremiumPage />} />
            <Route path="/about" element={<AboutPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/terms" element={<TermsPage />} />
            <Route path="/guidelines" element={<GuidelinesPage />} />
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="/delete-account" element={<DeleteAccountPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/welcome" element={<WelcomePage />} />
          </Routes>
        </main>
      </div>

      <nav className="bottom-nav">
        {links.map((link) => (
          <NavLink key={link.to} to={link.to} className={({ isActive }) => `flex min-h-11 min-w-11 flex-col items-center justify-center px-2 text-xs ${isActive ? "font-medium text-[var(--blue-700)]" : "text-[var(--muted)]"}`}>
            <link.icon size={22} /> {link.label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <Router>
        <Shell />
      </Router>
    </AuthProvider>
  );
}
