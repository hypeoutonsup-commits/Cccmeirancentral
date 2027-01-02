import React, { useEffect, useState } from "react";
import { api } from "../apiClient";
import { useAuth } from "../context/AuthContext";
import { JourneyReminder } from "../components/JourneyExtras";

const labels = {
  loved: "Someone loved my post",
  liked: "Someone said Amen to my post",
  replied: "Someone replied to my post",
  admin_media: "New Message or hymn",
  daily_commit: "Daily Commit reminder",
  birthday: "My birthday greeting",
};

export default function SettingsPage() {
  const { user } = useAuth();
  const [settings, setSettings] = useState({ loved: 0, liked: 0, replied: 0, admin_media: 0, daily_commit: 0, birthday: 0 });
  const [pushEnabled, setPushEnabled] = useState(false);
  const [publicKey, setPublicKey] = useState("");

  useEffect(() => {
    if (!user) return;
    api("/api/push/settings").then((data) => {
      setSettings(data.settings);
      setPushEnabled(data.push_enabled);
      setPublicKey(data.vapid_public_key || "");
    }).catch(() => {});
  }, [user]);

  if (!user) return <p className="p-8 text-center">Log in or sign up with your Google account to view this page</p>;

  const save = async (next) => {
    setSettings(next);
    await api("/api/push/settings", { method: "POST", body: next });
    if (pushEnabled && publicKey && "serviceWorker" in navigator && "PushManager" in window) {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") return;
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: publicKey,
      });
      await api("/api/push/subscribe", { method: "POST", body: subscription.toJSON() });
    }
  };

  return (
    <div className="mx-auto w-full max-w-[720px] space-y-2 px-4 pb-8">
      <h1 className="font-semibold text-[var(--blue-700)]">Notifications</h1>
      <p className="text-sm text-[var(--muted)]">All notifications stay off until you turn them on. The in-app bell still shows parish activity.</p>
      {Object.entries(labels).map(([key, label]) => (
        <label key={key} className="card flex min-h-11 items-center justify-between gap-3 p-4 text-sm">
          {label}
          <input type="checkbox" checked={Boolean(settings[key])} onChange={(event) => save({ ...settings, [key]: event.target.checked ? 1 : 0 })} />
        </label>
      ))}
      <JourneyReminder />
    </div>
  );
}
