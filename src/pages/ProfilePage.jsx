import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { api } from "../apiClient";
import TimeText from "../components/TimeText";
import Avatar from "../components/Avatar";
import { JourneyBadges } from "../components/JourneyExtras";
import { PremiumBadge, PremiumEntry, premiumDate } from "../components/Premium";
import { useBrand } from "../brandClient";

const banners = {
  "blue-900": "bg-[var(--blue-900)]",
  "blue-700": "bg-[var(--blue-700)]",
  "blue-600": "bg-[var(--blue-600)]",
  "blue-100": "bg-[var(--blue-100)]",
};

export default function ProfilePage() {
  const { user, logout, me, refreshMe } = useAuth();
  const brand = useBrand();
  const [profile, setProfile] = useState(null);
  const [replies, setReplies] = useState([]);
  const [pinned, setPinned] = useState(null);
  const [prayers, setPrayers] = useState([]);
  const [form, setForm] = useState(null);
  const [closePrayer, setClosePrayer] = useState(null);
  const [photoMessage, setPhotoMessage] = useState("");
  const [saveError, setSaveError] = useState("");
  const [lateCode, setLateCode] = useState("");

  const load = () => {
    api("/api/profile").then((data) => {
      setProfile(data);
      setForm({
        display_name: data.display_name,
        phone: "",
        birth_month: data.birth_month || "",
        birth_day: data.birth_day || "",
        birthday_share_consent: data.birthday_share_consent,
        birthday_decor_off: data.birthday_decor_off,
        premium_wall_opt_in: false,
        profile_banner: data.profile_banner || "blue-700",
        pinned_post_id: data.pinned_post_id || "",
        email_contests: data.email_contests !== false,
      });
      if (data.pinned_post_id) api(`/api/posts/${data.pinned_post_id}`).then((post) => setPinned(post.post)).catch(() => setPinned(null));
    }).catch(() => setProfile(null));
    api("/api/contact/replies").then((data) => setReplies(data.replies)).catch(() => setReplies([]));
    api("/api/prayers/mine").then((data) => setPrayers(data.requests || [])).catch(() => setPrayers([]));
  };

  useEffect(() => {
    if (!user) return;
    load();
  }, [user]);

  if (!user) return <div className="p-8 text-center">Log in or sign up with your Google account to view this page</div>;

  const save = async () => {
    setSaveError("");
    try {
      await api("/api/account/profile", { method: "POST", body: form });
    } catch (error) {
      setSaveError(error.message || "Your profile could not be saved. Please try again.");
      return;
    }
    const wanted = form.email_contests !== false;
    const already = profile?.email_contests !== false;
    if (wanted !== already) {
      try {
        await api("/api/account/contest-email", { method: "POST", body: { email_contests: wanted } });
      } catch (error) {
        setSaveError(error.message || "Your profile was saved. The Hallelujah Cup email choice could not be saved. Please try again.");
      }
    }
    load();
  };

  const changePhoto = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const { squarePhoto, uploadAvatar } = await import("../avatarPhoto");
      const saved = await uploadAvatar(await squarePhoto(file));
      setProfile((current) => ({ ...current, photo_url: saved.photo_url }));
      setPhotoMessage("Profile picture saved");
      await refreshMe?.();
    } catch (error) {
      setPhotoMessage(error.message);
    }
  };

  const saveInvite = async () => {
    try {
      await api("/api/invites/apply", { method: "POST", body: { code: lateCode } });
      setPhotoMessage("Invite code saved");
    } catch (error) {
      setPhotoMessage(error.message);
    }
  };

  const remove = async () => {
    if (!window.confirm("Delete your account? You can restore it within 30 days.")) return;
    await api("/api/account/delete", { method: "POST", body: {} });
    await logout();
  };

  return (
    <div className="mx-auto w-full max-w-[720px] px-4 pb-8">
      <div className={`mb-4 rounded-2xl p-5 text-center text-white ${banners[profile?.profile_banner] || banners["blue-700"]} ${profile?.premium ? "profile-premium" : ""}`}>
        <div className="mb-2 flex justify-center">
          <Avatar name={profile?.display_name || user.displayName} photo={profile?.photo_url || user.photoURL} size={64} premium={profile?.premium} birthday={me?.birthday_today} label="Your profile picture" />
        </div>
        <p className="font-medium">
          {profile?.display_name || user.displayName}
          <PremiumBadge premium={profile?.premium} />
          {profile?.winner_badge && <span className="ml-2 rounded-full bg-[var(--gold)] px-2 py-0.5 text-xs text-[var(--blue-900)]">{profile.winner_badge.label} medal</span>}
        </p>
        {profile?.premium && <p className="text-sm">Premium member since {premiumDate(profile.premium_since)}</p>}
        <div className="mt-3 flex justify-center"><PremiumEntry profile={profile} /></div>
        <div className="mt-3 flex flex-wrap justify-center gap-2">
          <label className="btn-secondary inline-flex min-h-11 cursor-pointer items-center px-3">
            Choose a different photo
            <input type="file" accept="image/*" className="sr-only" aria-label="Choose a different photo" onChange={changePhoto} />
          </label>
          <label className="btn-secondary inline-flex min-h-11 cursor-pointer items-center px-3">
            Take a new photo
            <input type="file" accept="image/*" capture="user" className="sr-only" aria-label="Take a new photo" onChange={changePhoto} />
          </label>
        </div>
        <p role="status" aria-live="polite" className="mt-2 text-sm">{photoMessage}</p>
      </div>
      <p className="mb-4 text-center"><Link to="/invite" className="text-sm font-medium underline">Invite friends</Link></p>
      <div className="space-y-2">
        {pinned && (
          <Link to={`/post/${pinned.id}`} className="card block p-4">
            <p className="text-xs text-[var(--blue-700)]">Pinned post</p>
            <p className="text-sm">{pinned.body}</p>
          </Link>
        )}
        <div className="card space-y-3 p-4">
          <p className="font-medium">My prayer requests</p>
          {prayers.length === 0 && <p className="text-sm text-[var(--muted)]">No private prayer requests yet.</p>}
          {prayers.map((request) => (
            <article key={request.id} className="space-y-1 border-t border-[var(--blue-100)] pt-2 first:border-0">
              {request.title && <p className="font-medium">{request.title}</p>}
              <p className="text-sm">{request.body}</p>
              <p className="text-xs text-[var(--muted)]">{request.status} · <TimeText value={request.created_at} /></p>
              {(request.replies || []).map((reply) => (
                <p key={reply.id} className="text-sm">Reply: {reply.body} · <TimeText value={reply.created_at} prefix="Replied" /></p>
              ))}
              {request.status !== "closed" && (
                <button type="button" className="btn-secondary" onClick={() => setClosePrayer(request.id)}>Close</button>
              )}
            </article>
          ))}
        </div>
        <JourneyBadges />
        <div className="card p-4">
          <p className="font-medium">Game Achievements</p>
          <p className="mt-1 text-sm text-[var(--muted)]">{profile?.achievements?.length ? profile.achievements.join(", ") : "No achievements yet"}</p>
        </div>
        <div className="card p-4">
          <p className="font-medium">Practice Rank</p>
          <p className="mt-1 text-sm text-[var(--muted)]">{profile?.rank || "Unranked"}</p>
          {profile?.practice_longest_streak > 0 && (
            <>
              <p className="mt-1 text-sm text-[var(--muted)]">Practice streak: {profile.practice_streak} {profile.practice_streak === 1 ? "day" : "days"}</p>
              <p className="text-sm text-[var(--muted)]">Personal activity streak: {profile.personal_streak} {profile.personal_streak === 1 ? "day" : "days"}</p>
            </>
          )}
        </div>
        <div className="card p-4">
          <p className="font-medium">Daily Commit</p>
          <p className="mt-1 text-sm text-[var(--muted)]">Current streak: {profile?.streak_current ?? 0}</p>
          <p className="text-sm text-[var(--muted)]">Longest streak: {profile?.streak_longest ?? 0}</p>
          <p className="text-sm text-[var(--muted)]">Total days: {profile?.total_commits ?? 0}</p>
        </div>
        <div className="card p-4">
          <p className="font-medium">Constitution lessons</p>
          <p className="mt-1 text-sm text-[var(--muted)]">Current streak: {profile?.constitution_streak ?? 0}</p>
          <p className="text-sm text-[var(--muted)]">Longest streak: {profile?.constitution_longest ?? 0}</p>
        </div>
        <div className="card p-4">
          <p className="font-medium">{brand.cup_name} wins</p>
          <p className="mt-1 text-[var(--muted)]">{profile?.contest_wins?.length ? profile.contest_wins.map((win) => `${win.place === 1 ? "1st" : win.place === 2 ? "2nd" : "3rd"}`).join(", ") : `No ${brand.cup_name} wins yet`}</p>
        </div>
        {form && (
          <div className="card space-y-2 p-4">
            <p className="font-medium">Profile settings</p>
            <label className="block text-sm" htmlFor="late-invite">Invite code</label>
            <div className="flex flex-wrap gap-2">
              <input id="late-invite" value={lateCode} onChange={(e) => setLateCode(e.target.value.toUpperCase())} className="min-h-11 w-full rounded-xl border px-3 text-sm" />
              <button type="button" className="btn-secondary shrink-0 whitespace-nowrap" onClick={saveInvite}>Save invite code</button>
            </div>
            <input value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} className="min-h-11 w-full rounded-xl border px-3 text-sm" />
            <div className="flex gap-2">
              <input value={form.birth_month} onChange={(e) => setForm({ ...form, birth_month: e.target.value })} placeholder="Birth month" className="min-h-11 w-full rounded-xl border px-3 text-sm" />
              <input value={form.birth_day} onChange={(e) => setForm({ ...form, birth_day: e.target.value })} placeholder="Birth day" className="min-h-11 w-full rounded-xl border px-3 text-sm" />
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.birthday_share_consent} onChange={(e) => setForm({ ...form, birthday_share_consent: e.target.checked })} /> Share my birthday greeting in Community</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.birthday_decor_off} onChange={(e) => setForm({ ...form, birthday_decor_off: e.target.checked })} /> Turn off birthday decoration</label>
            {profile?.premium && (
              <>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.premium_wall_opt_in} onChange={(e) => setForm({ ...form, premium_wall_opt_in: e.target.checked })} /> Show me on the Supporters Wall</label>
                <select value={form.profile_banner} onChange={(e) => setForm({ ...form, profile_banner: e.target.value })} className="min-h-11 w-full rounded-xl border px-3 text-sm">
                  <option value="blue-900">Deep blue</option>
                  <option value="blue-700">Parish blue</option>
                  <option value="blue-600">Bright blue</option>
                  <option value="blue-100">Light blue</option>
                </select>
                <input value={form.pinned_post_id} onChange={(e) => setForm({ ...form, pinned_post_id: e.target.value })} placeholder="Pinned post id" className="min-h-11 w-full rounded-xl border px-3 text-sm" />
              </>
            )}
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" checked={form.email_contests !== false} onChange={(e) => setForm({ ...form, email_contests: e.target.checked })} />
              Email me about the {brand.cup_name}
            </label>
            {saveError && <p role="alert" className="text-sm text-[var(--danger)]">{saveError}</p>}
            <button type="button" className="btn-primary" onClick={save}>Save settings</button>
          </div>
        )}
        <div className="card p-4">
          <p className="font-medium">Contact Replies</p>
          {replies.length === 0 && <p className="mt-1 text-sm text-[var(--muted)]">No replies yet</p>}
          {replies.map((reply) => (
            <div key={reply.id} className="mt-2 border-t border-[var(--blue-100)] pt-2">
              <p className="text-xs text-[var(--muted)]">{reply.subject} · <TimeText value={reply.created_at} prefix="Replied" /></p>
              <p className="text-sm">{reply.body}</p>
            </div>
          ))}
        </div>
      </div>
      {closePrayer && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4">
          <div role="alertdialog" aria-modal="true" aria-labelledby="close-prayer-title" className="card w-full max-w-md p-4">
            <h2 id="close-prayer-title" className="text-lg font-semibold">Close this prayer request?</h2>
            <div className="mt-4 flex gap-2">
              <button type="button" className="btn-secondary" onClick={() => setClosePrayer(null)}>Cancel</button>
              <button type="button" className="btn-primary" onClick={() => {
                const id = closePrayer;
                setClosePrayer(null);
                api("/api/prayers/close", { method: "POST", body: { id } }).then(load);
              }}>Close</button>
            </div>
          </div>
        </div>
      )}
      <button type="button" onClick={logout} className="mt-6 min-h-11 text-sm text-[var(--blue-700)]">Logout</button>
      <button type="button" onClick={remove} className="mt-2 block min-h-11 text-sm text-[var(--danger)]">Delete my account</button>
    </div>
  );
}
