import React, { useEffect, useState } from "react";
import { api } from "../apiClient";
import { useAuth } from "../context/AuthContext";
import Avatar from "../components/Avatar";

export default function PremiumPage() {
  const { user, me, config } = useAuth();
  const [data, setData] = useState({ wall: [], payments_enabled: false, is_store_app: false });
  const [message, setMessage] = useState("");

  useEffect(() => {
    api("/api/premium").then(setData).catch(() => {});
  }, []);

  const subscribe = async () => {
    try {
      const result = await api("/api/premium/subscribe", { method: "POST", body: {} });
      if (result.authorization_url) window.location.assign(result.authorization_url);
      else setMessage(result.message || "Coming soon");
    } catch (error) {
      setMessage(error.message);
    }
  };

  const storeApp = data.is_store_app || config.is_store_app;

  return (
    <div className="mx-auto w-full max-w-[720px] space-y-3 px-4 pb-8">
      <section className="card p-4">
        <h1 className="font-semibold text-[var(--blue-700)]">Premium</h1>
        <p className="mt-2 text-sm">Premium is an optional supporter plan. Every parish feature stays available to Free members.</p>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm">
          <li>No sponsor cards or banners</li>
          <li>Gold crown badge and gold profile ring</li>
          <li>Premium Supporter label and a place on the Supporters Wall</li>
          <li>A blue profile banner and one pinned post</li>
          <li>A bigger monthly photo and video allowance</li>
          <li>2 lives in contests</li>
        </ul>
        {!storeApp && <p className="mt-3 text-sm">Premium is ₦3,000 per month. The amount charged is the Paystack plan price.</p>}
        {me?.premium && <p className="mt-2 text-sm font-medium text-[var(--blue-700)]">Your Premium is active.</p>}
        {!storeApp && !me?.premium && (
          <button type="button" className="btn-primary mt-3" onClick={() => (user ? subscribe() : setMessage("Please login to subscribe"))}>
            {data.payments_enabled ? "Subscribe" : "Coming soon"}
          </button>
        )}
        {message && <p className="mt-2 text-sm text-[var(--muted)]">{message}</p>}
      </section>
      <section className="card p-4">
        <h2 className="font-medium">Supporters Wall</h2>
        {data.wall?.length === 0 && <p className="mt-2 text-sm text-[var(--muted)]">No supporters are listed yet.</p>}
        <div className="mt-3 space-y-2">
          {data.wall?.map((person) => (
            <div key={`${person.display_name}-${person.photo_url}`} className="flex items-center gap-3">
              <Avatar name={person.display_name} photo={person.photo_url} premium />
              <p className="text-sm">{person.display_name}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
