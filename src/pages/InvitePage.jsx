import React, { useEffect, useState } from "react";
import { api } from "../apiClient";
import { useBrand } from "../brandClient";

export default function InvitePage() {
  const brand = useBrand();
  const [data, setData] = useState(null);
  const shareText = data?.share_text
    ? data.share_text.replace("Join CCC Meiran Central Parish on our app.", brand.tagline ? `Join CCC Meiran Central Parish on our app. ${brand.tagline}` : "Join CCC Meiran Central Parish on our app.")
    : "";
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const load = () => api("/api/invites").then(setData).catch((err) => setError(err.message));
  useEffect(() => { load(); }, []);

  const generate = async () => {
    setError("");
    try {
      setData(await api("/api/invites/code", { method: "POST", body: {} }));
      setMessage("Invite code ready");
    } catch (err) {
      setError(err.message);
    }
  };

  const copy = async (text, done) => {
    try {
      await navigator.clipboard.writeText(text);
      setMessage(done);
    } catch {
      setError("Copy is not available on this phone");
    }
  };

  const share = async () => {
    if (!shareText) return;
    if (navigator.share) {
      try {
        await navigator.share({ text: shareText });
        setMessage("Invite shared");
      } catch (err) {
        if (err?.name !== "AbortError") setError("The invite could not be shared");
      }
      return;
    }
    await copy(shareText, "Invite link copied");
  };

  return (
    <div className="mx-auto w-full max-w-[720px] space-y-3 px-4 pb-8">
      <h1 className="text-xl font-semibold text-[var(--blue-900)]">Invite friends</h1>
      <p className="text-sm">Share your invite code. Gift days are added to Premium. There is no money.</p>
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      <p role="status" aria-live="polite" className="text-sm">{message}</p>
      {!data?.code ? (
        <button type="button" className="btn-primary" onClick={generate}>Generate my code</button>
      ) : (
        <section className="card space-y-2 p-4">
          <p className="text-lg font-semibold" aria-label={`Your invite code ${data.code}`}>{data.code}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-secondary" onClick={() => copy(data.code, "Invite code copied")}>Copy code</button>
            <button type="button" className="btn-secondary" onClick={() => copy(data.link, "Invite link copied")}>Copy link</button>
            <button type="button" className="btn-primary" onClick={share}>Share</button>
          </div>
          <p>{data.invited ? `You have invited ${data.invited} ${data.invited === 1 ? "friend" : "friends"}.` : "No friends have joined with your code yet."}</p>
          <p>{data.days_earned ? `You have earned ${data.days_earned} gift ${data.days_earned === 1 ? "day" : "days"}.` : "No gift days yet. Invite a friend to begin."}</p>
          <ul className="space-y-1">
            {(data.friends || []).map((friend, index) => (
              <li key={`${friend.first_name}-${index}`}>{friend.first_name} · {friend.status}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
