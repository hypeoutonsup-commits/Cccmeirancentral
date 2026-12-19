import React, { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { api, timeLabel } from "../apiClient";
import Avatar from "../components/Avatar";

export default function ProfilePage() {
  const { user, logout } = useAuth();
  const [profile, setProfile] = useState(null);
  const [replies, setReplies] = useState([]);

  useEffect(() => {
    if (!user) return;
    api("/api/profile").then(setProfile).catch(() => setProfile(null));
    api("/api/contact/replies").then((data) => setReplies(data.replies)).catch(() => setReplies([]));
  }, [user]);

  if (!user) return <div className="p-8 text-center">Please login to view profile</div>;

  return (
    <div className="mx-auto w-full max-w-[720px] px-4 pb-8">
      <div className="card mb-4 p-5 text-center">
        <div className="mb-2 flex justify-center">
          <Avatar name={profile?.display_name || user.displayName} photo={profile?.photo_url || user.photoURL} size={64} />
        </div>
        <p className="font-medium">{profile?.display_name || user.displayName}</p>
      </div>
      <div className="space-y-2">
        <div className="card p-4">
          <p className="font-medium">Game Achievements</p>
          <p className="mt-1 text-sm text-[var(--muted)]">{profile?.achievements?.length ? profile.achievements.join(", ") : "No achievements yet"}</p>
        </div>
        <div className="card p-4">
          <p className="font-medium">Practice Rank</p>
          <p className="mt-1 text-sm text-[var(--muted)]">{profile?.rank || "Unranked"}</p>
        </div>
        <div className="card p-4">
          <p className="font-medium">Daily Commit</p>
          <p className="mt-1 text-sm text-[var(--muted)]">Current streak: {profile?.streak_current ?? 0}</p>
          <p className="text-sm text-[var(--muted)]">Longest streak: {profile?.streak_longest ?? 0}</p>
          <p className="text-sm text-[var(--muted)]">Total days: {profile?.total_commits ?? 0}</p>
        </div>
        <div className="card p-4">
          <p className="font-medium">Contact Replies</p>
          {replies.length === 0 && <p className="mt-1 text-sm text-[var(--muted)]">No replies yet</p>}
          {replies.map((reply) => (
            <div key={reply.id} className="mt-2 border-t border-[var(--blue-100)] pt-2">
              <p className="text-xs text-[var(--muted)]">{reply.subject} · {timeLabel(reply.created_at)}</p>
              <p className="text-sm">{reply.body}</p>
            </div>
          ))}
        </div>
      </div>
      <button type="button" onClick={logout} className="mt-6 min-h-11 text-sm text-[var(--blue-700)]">Logout</button>
    </div>
  );
}
