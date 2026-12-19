import React from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

export default function MorePage() {
  const { isAdmin } = useAuth();
  return (
    <div className="mx-auto w-full max-w-[720px] space-y-2 px-4 pb-8">
      <Link to="/daily" className="card block min-h-11 p-4">Daily Commit</Link>
      <Link to="/profile" className="card block min-h-11 p-4">Profile & Achievements</Link>
      <Link to="/contact" className="card block min-h-11 p-4">Contact Us</Link>
      {isAdmin && <Link to="/admin" className="card block min-h-11 p-4">Admin Panel</Link>}
    </div>
  );
}
