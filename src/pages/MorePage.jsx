import React from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { PremiumEntry } from "../components/Premium";
import { InstallButton } from "../components/OfflineStatus";
import OfflineContent from "../components/OfflineContent";
import { useOnline } from "../hooks/useOnline";

export default function MorePage() {
  const { isAdmin, user } = useAuth();
  const online = useOnline();
  return (
    <div className="mx-auto w-full max-w-[720px] space-y-2 px-4 pb-8">
      <Link to="/bible" className="card block min-h-11 p-4 font-semibold">Bible</Link>
      <InstallButton />
      <Link to="/game" className="card block min-h-11 p-4">Game</Link>
      <Link to="/community?tab=Message" className="card block min-h-11 p-4">Message</Link>
      <Link to="/community?tab=Events" className="card block min-h-11 p-4">Events</Link>
      <Link to="/donate?tab=Needs" className="card block min-h-11 p-4">Needs</Link>
      <Link to="/profile" className="card block min-h-11 p-4">Profile</Link>
      {user && <div className="card flex min-h-11 items-center p-4"><PremiumEntry /></div>}
      {user && <Link to="/supporters" className="card block min-h-11 p-4">Supporters</Link>}
      <OfflineContent />
      <Link to="/settings" className="card block min-h-11 p-4">Settings</Link>
      <Link to="/daily" className="card block min-h-11 p-4">Daily Commit</Link>
      <Link to="/hall-of-fame" className="card block min-h-11 p-4">Hall of Fame</Link>
      <Link to="/become-a-sponsor" className="card block min-h-11 p-4">Become a sponsor</Link>
      <Link to="/contact" className="card block min-h-11 p-4">Contact Us</Link>
      <Link to="/terms" className="card block min-h-11 p-4">Terms of Use</Link>
      <Link to="/guidelines" className="card block min-h-11 p-4">Community Guidelines</Link>
      <Link to="/privacy" className="card block min-h-11 p-4">Privacy Policy</Link>
      {online && isAdmin && <Link to="/admin" className="card block min-h-11 p-4">Admin Panel</Link>}
    </div>
  );
}
