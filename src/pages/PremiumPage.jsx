import React, { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { api } from "../apiClient";
import ManualPayment, { PLANS, formatMoney } from "../components/ManualPayment";
import { premiumDate } from "../components/Premium";
import TimeText from "../components/TimeText";

const BENEFITS = [
  "A Premium badge beside your name on posts, replies and your profile",
  "A gold ring around your profile picture and a special profile card style",
  "No advertisements",
  "2 lives in contests",
  "A \"Premium member since\" line",
  "Bible Explain: 10 new explanations a day while the Bible set is being generated, and unlimited reading after every verse is finished. Free members get 3 a day while generation continues, and 50 readings a day after completion.",
  "Download the completed Bible explanations after every verse is finished",
];

function Purchase({ plan, setPlan, onSubmitted, extending = false }) {
  return (
    <>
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
        <ManualPayment type="Premium" plan={plan} onPlanChange={setPlan} onSubmitted={onSubmitted} hideHistory={extending} />
      </section>
    </>
  );
}

function PremiumStatus() {
  const { user, me } = useAuth();
  const [params] = useSearchParams();
  const [extend, setExtend] = useState(() => params.get("extend") === "1");
  const [plan, setPlan] = useState(1);
  const [history, setHistory] = useState(null);
  const [error, setError] = useState("");
  const extension = useRef(null);
  const focusExtension = useRef(false);

  const load = () => {
    setError("");
    return api("/api/manual-payments/mine?type=Premium")
      .then((data) => setHistory(data.payments || []))
      .catch((err) => setError(err.message || "Could not load your payment history."));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid]);

  useEffect(() => {
    if (params.get("extend") === "1") setExtend(true);
  }, [params]);

  useEffect(() => {
    if (extend && focusExtension.current) {
      focusExtension.current = false;
      extension.current?.focus();
    }
  }, [extend]);

  return (
    <div className="mx-auto w-full max-w-[720px] space-y-3 px-4 pb-8">
      <section className="card space-y-3 p-4">
        <h1 className="text-2xl font-semibold text-[var(--blue-900)]">Premium membership</h1>
        {me?.gift_until && new Date(me.gift_until).getTime() > Date.now() ? (
          <>
            <p className="text-sm font-medium">Premium (welcome gift) until {premiumDate(me.gift_until)}</p>
            {me.premium_until && new Date(me.premium_until).getTime() > new Date(me.gift_until).getTime() && (
              <p className="text-sm font-medium">Paid Premium until {premiumDate(me.premium_until)}</p>
            )}
          </>
        ) : (
          <p className="text-sm font-medium">You are a Premium member. Your membership ends on {premiumDate(me.premium_until)}.</p>
        )}
        <ul className="space-y-2 text-sm">
          {BENEFITS.filter((benefit) => benefit.startsWith("Bible Explain") || benefit.startsWith("Download")).map((benefit) => (
            <li key={benefit}>{benefit}</li>
          ))}
        </ul>
        <button
          type="button"
          className="btn-primary"
          aria-expanded={extend}
          aria-controls="premium-extension"
          onClick={() => {
            focusExtension.current = !extend;
            setExtend((value) => !value);
          }}
        >
          {extend ? "Cancel extension" : "Extend"}
        </button>
      </section>

      <div id="premium-extension" ref={extension} tabIndex={-1} className="space-y-3">
        {extend && <Purchase plan={plan} setPlan={setPlan} onSubmitted={load} extending />}
      </div>

      <section className="card space-y-3 p-4" aria-labelledby="premium-history">
        <h2 id="premium-history" className="text-lg font-semibold text-[var(--blue-900)]">Payment history</h2>
        {error && (
          <div role="alert" className="space-y-2 text-sm">
            <p>{error}</p>
            <button type="button" className="btn-secondary" onClick={load}>Try again</button>
          </div>
        )}
        {!history && !error && <p role="status" className="text-sm">Loading payment history…</p>}
        {history?.length === 0 && <p className="text-sm text-[var(--muted)]">No Premium payments yet.</p>}
        {history?.length > 0 && (
          <ul className="space-y-3">
            {history.map((payment) => (
              <li key={payment.id} className="border-t border-[var(--blue-100)] pt-3 text-sm first:border-0 first:pt-0">
                <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div><dt className="text-xs text-[var(--muted)]">Date</dt><dd><TimeText value={payment.submitted_at || payment.created_at} prefix="Paid" /></dd></div>
                  <div><dt className="text-xs text-[var(--muted)]">Plan</dt><dd>{PLANS.find((item) => item.months === Number(payment.plan_months))?.label || "Premium"}</dd></div>
                  <div><dt className="text-xs text-[var(--muted)]">Amount</dt><dd>{formatMoney(payment.amount, payment.currency)}</dd></div>
                  <div><dt className="text-xs text-[var(--muted)]">Status</dt><dd>{payment.status}</dd></div>
                </dl>
                {payment.status === "rejected" && payment.rejection_reason && <p className="mt-2">Reason: {payment.rejection_reason}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export default function PremiumPage() {
  const { user, me, refreshMe } = useAuth();
  const [plan, setPlan] = useState(1);

  useEffect(() => {
    if (user) refreshMe().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid]);

  if (user && me?.premium) return <PremiumStatus />;

  return (
    <div className="mx-auto w-full max-w-[720px] space-y-3 px-4 pb-8">
      <section className="card p-4">
        <h1 className="text-2xl font-semibold text-[var(--blue-900)]">Support our growth by going Premium</h1>
        <p className="mt-2 text-sm">Your Premium membership helps this church app grow, stay running, and reach more people. Thank you for standing with us.</p>
      </section>

      <section className="space-y-2" aria-labelledby="premium-benefits">
        <h2 id="premium-benefits" className="text-lg font-semibold text-[var(--blue-900)]">What you get</h2>
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {BENEFITS.map((benefit) => <li key={benefit} className="card premium-benefit p-4 text-sm">{benefit}</li>)}
        </ul>
      </section>

      <Purchase plan={plan} setPlan={setPlan} />

      <Link to="/supporters" className="card block min-h-11 p-4">Supporters</Link>
    </div>
  );
}
