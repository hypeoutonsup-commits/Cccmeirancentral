import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { api } from "../apiClient";
import TimeText from "../components/TimeText";
import Avatar from "../components/Avatar";
import { JourneyBadges, JourneyReminder } from "../components/JourneyExtras";
import { PremiumBadge, PremiumEntry, premiumDate } from "../components/Premium";
import { useBrand } from "../brandClient";
import SaveButton from "../components/SaveButton";

const banners = {
  "blue-900": "bg-[var(--blue-900)]",
  "blue-700": "bg-[var(--blue-700)]",
  "blue-600": "bg-[var(--blue-600)]",
  "blue-100": "bg-[var(--blue-100)]",
};

const labels = {
  loved: "Someone loved my post",
  liked: "Someone said Amen to my post",
  replied: "Someone replied to my post",
  admin_media: "New Message or hymn",
  daily_commit: "Daily Commit reminder",
  birthday: "My birthday greeting",
};

function Section({ title, children }) {
  return (
    <details className="card p-4">
      <summary className="min-h-11 cursor-pointer font-medium">{title}</summary>
      <div className="mt-3 space-y-3">{children}</div>
    </details>
  );
}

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
  const [lateCode, setLateCode] = useState("");
  const [notes, setNotes] = useState({ loved: 0, liked: 0, replied: 0, admin_media: 0, daily_commit: 0, birthday: 0 });
  const [confirmDelete, setConfirmDelete] = useState(false);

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
        premium_wall_opt_in: Boolean(data.premium_wall_opt_in),
        profile_banner: data.profile_banner || "blue-700",
        pinned_post_id: data.pinned_post_id || "",
        email_contests: data.email_contests !== false,
      });
      if (data.pinned_post_id) api(`/api/posts/${data.pinned_post_id}`).then((post) => setPinned(post.post)).catch(() => setPinned(null));
    }).catch(() => setProfile(null));
    api("/api/contact/replies").then((data) => setReplies(data.replies)).catch(() => setReplies([]));
    api("/api/prayers/mine").then((data) => setPrayers(data.requests || [])).catch(() => setPrayers([]));
    api("/api/push/settings").then((data) => setNotes(data.settings || notes)).catch(() => {});
  };

  useEffect(() => {
    if (!user) return;
    load();
  }, [user]);

  if (!user) return <div className="p-8 text-center">Log in or sign up with your Google account to view this page</div>;

  const saveProfile = async (patch) => {
    const next = { ...form, ...patch };
    await api("/api/account/profile", { method: "POST", body: next });
    setForm(next);
    load();
  };

  const changePhoto = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const { uploadAvatarPair } = await import("../avatarPhoto");
      const saved = await uploadAvatarPair(file);
      setProfile((current) => ({ ...current, photo_url: saved.photo_url }));
      setPhotoMessage("Profile picture saved");
      await refreshMe?.();
    } catch (error) {
      setPhotoMessage(error.message);
    }
  };

  const remove = async () => {
    setConfirmDelete(false);
    await api("/api/account/delete", { method: "POST", body: {} });
    await logout();
  };

  return (
    <div className="mx-auto w-full max-w-[720px] px-4 pb-8">
      <div className={`mb-4 rounded-2xl p-5 text-center text-white ${banners[profile?.profile_banner] || banners["blue-700"]} ${profile?.premium ? "profile-premium" : ""}`}>
        <div className="mb-2 flex justify-center">
          <Avatar name={profile?.display_name || user.displayName} photo={profile?.photo_url || user.photoURL} largePhoto={profile?.photo_large || profile?.photo_url || user.photoURL} size={64} premium={profile?.premium} birthday={me?.birthday_today} label="Your profile picture" />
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
        <p className="mt-3"><Link to="/invite" className="text-sm font-medium underline">Invite friends</Link></p>
      </div>

      <div className="space-y-2">
        {form && (
          <Section title="My details">
            <label className="block text-sm" htmlFor="profile-name">Display name</label>
            <input id="profile-name" value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} className="min-h-11 w-full rounded-xl border px-3 text-sm" />
            <div className="flex gap-2">
              <input value={form.birth_month} onChange={(e) => setForm({ ...form, birth_month: e.target.value })} placeholder="Birth month" aria-label="Birth month" className="min-h-11 w-full rounded-xl border px-3 text-sm" />
              <input value={form.birth_day} onChange={(e) => setForm({ ...form, birth_day: e.target.value })} placeholder="Birth day" aria-label="Birth day" className="min-h-11 w-full rounded-xl border px-3 text-sm" />
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.birthday_share_consent} onChange={(e) => setForm({ ...form, birthday_share_consent: e.target.checked })} /> Share my birthday greeting in Community</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.birthday_decor_off} onChange={(e) => setForm({ ...form, birthday_decor_off: e.target.checked })} /> Turn off birthday decoration</label>
            <SaveButton idle="Save" onSave={() => saveProfile({})} />
          </Section>
        )}

        {form && (
          <Section title="Notifications and emails">
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" checked={form.email_contests !== false} onChange={(e) => setForm({ ...form, email_contests: e.target.checked })} />
              Email me about the {brand.cup_name}
            </label>
            {Object.entries(labels).map(([key, label]) => (
              <label key={key} className="flex min-h-11 items-center justify-between gap-3 text-sm">
                {label}
                <input type="checkbox" checked={Boolean(notes[key])} onChange={(event) => setNotes({ ...notes, [key]: event.target.checked ? 1 : 0 })} />
              </label>
            ))}
            <JourneyReminder />
            <SaveButton
              idle="Save"
              onSave={async () => {
                await api("/api/account/contest-email", { method: "POST", body: { email_contests: form.email_contests !== false } });
                await api("/api/push/settings", { method: "POST", body: notes });
              }}
            />
          </Section>
        )}

        <Section title="My activity">
          {pinned && (
            <Link to={`/post/${pinned.id}`} className="block">
              <p className="text-xs text-[var(--blue-700)]">Pinned post</p>
              <p className="text-sm">{pinned.body}</p>
            </Link>
          )}
          <p className="font-medium">My prayer requests</p>
          {prayers.length === 0 && <p className="text-sm text-[var(--muted)]">No private prayer requests yet.</p>}
          {prayers.map((request) => (
            <article key={request.id} className="space-y-1 border-t border-[var(--blue-100)] pt-2">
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
          <JourneyBadges />
          <p className="font-medium">Game Achievements</p>
          <p className="text-sm text-[var(--muted)]">{profile?.achievements?.length ? profile.achievements.join(", ") : "No achievements yet"}</p>
          <p className="font-medium">Practice Rank</p>
          <p className="text-sm text-[var(--muted)]">{profile?.rank || "Unranked"}</p>
          {profile?.practice_longest_streak > 0 && (
            <>
              <p className="text-sm text-[var(--muted)]">Practice streak: {profile.practice_streak} {profile.practice_streak === 1 ? "day" : "days"}</p>
              <p className="text-sm text-[var(--muted)]">Personal activity streak: {profile.personal_streak} {profile.personal_streak === 1 ? "day" : "days"}</p>
            </>
          )}
          <p className="font-medium">Daily Commit</p>
          <p className="text-sm text-[var(--muted)]">Current streak: {profile?.streak_current ?? 0}</p>
          <p className="text-sm text-[var(--muted)]">Longest streak: {profile?.streak_longest ?? 0}</p>
          <p className="text-sm text-[var(--muted)]">Total days: {profile?.total_commits ?? 0}</p>
          <p className="font-medium">Constitution lessons</p>
          <p className="text-sm text-[var(--muted)]">Current streak: {profile?.constitution_streak ?? 0}</p>
          <p className="text-sm text-[var(--muted)]">Longest streak: {profile?.constitution_longest ?? 0}</p>
          <p className="font-medium">{brand.cup_name} wins</p>
          <p className="text-[var(--muted)]">{profile?.contest_wins?.length ? profile.contest_wins.map((win) => `${win.place === 1 ? "1st" : win.place === 2 ? "2nd" : "3rd"}`).join(", ") : `No ${brand.cup_name} wins yet`}</p>
          <p className="font-medium">Contact Replies</p>
          {replies.length === 0 && <p className="text-sm text-[var(--muted)]">No replies yet</p>}
          {replies.map((reply) => (
            <div key={reply.id} className="border-t border-[var(--blue-100)] pt-2">
              <p className="text-xs text-[var(--muted)]">{reply.subject} · <TimeText value={reply.created_at} prefix="Replied" /></p>
              <p className="text-sm">{reply.body}</p>
            </div>
          ))}
        </Section>

        {form && (
          <Section title="Premium and gifts">
            <label className="block text-sm" htmlFor="late-invite">Invite code</label>
            <input id="late-invite" value={lateCode} onChange={(e) => setLateCode(e.target.value.toUpperCase())} className="min-h-11 w-full rounded-xl border px-3 text-sm" />
            <SaveButton
              idle="Save invite code"
              className="btn-secondary"
              onSave={async () => {
                await api("/api/invites/apply", { method: "POST", body: { code: lateCode } });
              }}
            />
            {profile?.premium && (
              <>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.premium_wall_opt_in} onChange={(e) => setForm({ ...form, premium_wall_opt_in: e.target.checked })} /> Show me on the Supporters Wall</label>
                <select value={form.profile_banner} onChange={(e) => setForm({ ...form, profile_banner: e.target.value })} aria-label="Profile banner" className="min-h-11 w-full rounded-xl border px-3 text-sm">
                  <option value="blue-900">Deep blue</option>
                  <option value="blue-700">Parish blue</option>
                  <option value="blue-600">Bright blue</option>
                  <option value="blue-100">Light blue</option>
                </select>
                <input value={form.pinned_post_id} onChange={(e) => setForm({ ...form, pinned_post_id: e.target.value })} placeholder="Pinned post id" aria-label="Pinned post id" className="min-h-11 w-full rounded-xl border px-3 text-sm" />
                <SaveButton idle="Save" onSave={() => saveProfile({})} />
              </>
            )}
          </Section>
        )}

        <Section title="Account">
          <button type="button" onClick={logout} className="min-h-11 text-sm text-[var(--blue-700)]">Logout</button>
          <button type="button" onClick={() => setConfirmDelete(true)} className="block min-h-11 text-sm text-[var(--danger)]">Delete my account</button>
        </Section>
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
      {confirmDelete && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4">
          <div role="alertdialog" aria-modal="true" aria-labelledby="delete-account-title" className="card w-full max-w-md p-4">
            <h2 id="delete-account-title" className="text-lg font-semibold">Delete your account?</h2>
            <p className="mt-2 text-sm">You can restore it within 30 days.</p>
            <div className="mt-4 flex gap-2">
              <button type="button" className="btn-secondary" onClick={() => setConfirmDelete(false)}>Cancel</button>
              <button type="button" className="btn-primary" onClick={remove}>Delete my account</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
