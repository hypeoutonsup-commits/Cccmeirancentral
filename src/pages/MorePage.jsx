import React from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

export default function MorePage() {
  const { isAdmin } = useAuth();
  return (
    <div className="mx-auto w-full max-w-[720px] space-y-2 px-4 pb-8">
      <Link to="/daily" className="card block min-h-11 p-4">Daily Commit</Link>
      <Link to="/profile" className="card block min-h-11 p-4">Profile & Achievements</Link>
      <Link to="/premium" className="card block min-h-11 p-4">Premium</Link>
      <Link to="/worldwide" className="card block min-h-11 p-4">Celestial Worldwide</Link>
      <Link to="/hall-of-fame" className="card block min-h-11 p-4">Hall of Fame</Link>
      <Link to="/about" className="card block min-h-11 p-4">About Us</Link>
      <Link to="/settings" className="card block min-h-11 p-4">Notification settings</Link>
      <Link to="/contact" className="card block min-h-11 p-4">Contact Us</Link>
      <Link to="/terms" className="card block min-h-11 p-4">Terms of Use</Link>
      <Link to="/guidelines" className="card block min-h-11 p-4">Community Guidelines</Link>
      <Link to="/privacy" className="card block min-h-11 p-4">Privacy Policy</Link>
      {isAdmin && <Link to="/admin" className="card block min-h-11 p-4">Admin Panel</Link>}
    </div>
  );
}
