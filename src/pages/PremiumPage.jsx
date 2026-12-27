import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../apiClient";
import { useAuth } from "../context/AuthContext";
import ManualPayment, { PLANS, formatMoney } from "../components/ManualPayment";
import { premiumDate } from "../components/Premium";

const BENEFITS = [
  "A Premium badge beside your name on posts, replies and your profile",
  "A gold ring around your profile picture and a special profile card style",
  "Practice with no sponsor videos and no sponsor strip",
  "2 lives in contests",
  "A \"Premium member since\" line",
];

export default function PremiumPage() {
  const { user, me, refreshMe } = useAuth();
  const [plan, setPlan] = useState(1);

  useEffect(() => {
    if (user) refreshMe().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid]);

  return (
    <div className="mx-auto w-full max-w-[720px] space-y-3 px-4 pb-8">
      <section className="card p-4">
        <h1 className="text-2xl font-semibold text-[var(--blue-900)]">Support our growth by going Premium</h1>
        <p className="mt-2 text-sm">Your Premium membership helps this church app grow, stay running, and reach more people. Thank you for standing with us.</p>
        {user && me?.premium && (
          <p className="mt-3 text-sm font-medium text-[var(--blue-700)]">Premium member until {premiumDate(me.premium_until)}</p>
        )}
      </section>

      <section className="space-y-2" aria-labelledby="premium-benefits">
        <h2 id="premium-benefits" className="text-lg font-semibold text-[var(--blue-900)]">What you get</h2>
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {BENEFITS.map((benefit) => <li key={benefit} className="card premium-benefit p-4 text-sm">{benefit}</li>)}
        </ul>
      </section>

      <fieldset className="card space-y-2 p-4">
        <legend className="px-1 text-lg font-semibold text-[var(--blue-900)]">Choose your plan</legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {PLANS.map((item) => (
            <label key={item.months} className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border p-3 ${plan === item.months ? "border-[var(--blue-700)] bg-[var(--blue-50)]" : "border-[var(--blue-100)]"}`}>
              <input type="radio" name="premium-plan" value={item.months} checked={plan === item.months} onChange={() => setPlan(item.months)} />
              <span className="text-sm"><span className="font-medium">{item.label}</span> — {formatMoney(item.amount)}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <section className="space-y-3" aria-labelledby="premium-how-to-pay">
        <h2 id="premium-how-to-pay" className="text-lg font-semibold text-[var(--blue-900)]">How to pay</h2>
        <ManualPayment type="Premium" plan={plan} onPlanChange={setPlan} />
      </section>

      <Link to="/supporters" className="card block min-h-11 p-4">Supporters</Link>
    </div>
  );
}

export function SupportersPage() {
  const [supporters, setSupporters] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api("/api/manual-payments/supporters")
      .then((data) => setSupporters(data.supporters || []))
      .catch((err) => setError(err.message));
  }, []);

  return (
    <div className="mx-auto w-full max-w-[720px] space-y-3 px-4 pb-8">
      <h1 className="text-2xl font-semibold text-[var(--blue-900)]">Supporters</h1>
      <p className="text-sm">Thank you for supporting our growth.</p>
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      {!supporters && !error && <p role="status" className="text-sm">Loading…</p>}
      {supporters?.length === 0 && <p className="card p-4 text-sm text-[var(--muted)]">No supporters are listed yet.</p>}
      {supporters?.length > 0 && (
        <ul className="card divide-y divide-[var(--blue-100)] px-4">
          {supporters.map((person, index) => <li key={index} className="break-words py-3">{person.name}</li>)}
        </ul>
      )}
      <Link to="/premium" className="btn-secondary inline-flex items-center">Back to Premium</Link>
    </div>
  );
}
