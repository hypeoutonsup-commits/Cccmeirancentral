import React from "react";
import { BrowserRouter as Router, Routes, Route, NavLink, useLocation } from "react-router-dom";
import { Home, Users, Trophy, Heart, MoreHorizontal } from "lucide-react";
import { AuthProvider } from "./context/AuthContext";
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
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-white">{titleFor(location.pathname)}</p>
            <p className="truncate text-xs text-[var(--blue-100)]">CCC Meiran Central Parish</p>
          </div>
        </header>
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
