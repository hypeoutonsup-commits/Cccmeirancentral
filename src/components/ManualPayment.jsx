import React, { useEffect, useId, useRef, useState } from "react";
import { api } from "../apiClient";
import TimeText from "./TimeText";
import { useAuth } from "../context/AuthContext";
import { openAuthFile } from "./AuthMedia";

export const PLANS = [
  { months: 1, label: "1 month", amount: 3000 },
  { months: 3, label: "3 months", amount: 8500 },
  { months: 6, label: "6 months", amount: 15000 },
  { months: 12, label: "1 year", amount: 25000 },
];

export const inputClass = "min-h-11 w-full rounded-xl border border-[var(--blue-100)] bg-white px-3 text-sm";

export function formatMoney(amount, currency = "NGN") {
  const value = Number(amount || 0).toLocaleString("en-NG", { maximumFractionDigits: 2 });
  return currency === "USD" ? `$${value}` : `₦${value}`;
}

export function validAmount(value) {
  const clean = String(value ?? "").trim();
  return /^\d{1,10}(?:\.\d{1,2})?$/.test(clean) && Number(clean) > 0 && Number(clean) <= 1_000_000_000;
}

export function CopyButton({ value, label }) {
  const [status, setStatus] = useState("");
  const copy = async () => {
    try {
      let copied = false;
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(value);
          copied = true;
        }
      } catch {
        copied = false;
      }
      if (!copied) {
        const previous = document.activeElement;
        const area = document.createElement("textarea");
        area.value = value;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        const ok = document.execCommand("copy");
        area.remove();
        previous?.focus?.();
        if (!ok) throw new Error("copy");
      }
      setStatus("Copied");
    } catch {
      setStatus("Could not copy. Select and copy the text yourself.");
    }
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button type="button" className="btn-secondary" onClick={copy} aria-label={`Copy ${label}`}>Copy</button>
      <span role="status" className="text-xs text-[var(--muted)]">{status}</span>
    </span>
  );
}

export function ReceiptButton({ payment }) {
  const [error, setError] = useState("");
  if (!payment.receipt) return <span>No receipt</span>;
  return (
    <span>
      <button
        type="button"
        className="btn-secondary"
        aria-label={`Download receipt for ${payment.remark}`}
        onClick={() => openAuthFile(payment.receipt.url, payment.receipt.filename).catch((err) => setError(err.message))}
      >
        Download receipt
      </button>
      {error && <span role="alert" className="ml-2 text-[var(--danger)]">{error}</span>}
    </span>
  );
}

export function accountLabel(account) {
  if (!account) return "";
  return `${account.label} · ${account.bank_name} · ${account.account_number} (${account.currency})`;
}

function readReceipt(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      resolve({ filename: file.name, content_type: file.type || "", data: result.slice(result.indexOf(",") + 1) });
    };
    reader.onerror = () => reject(new Error("Could not read the receipt"));
    reader.readAsDataURL(file);
  });
}

const initialForm = {
  amount: "",
  payment_from: "",
  bank_from: "",
  account_id: "",
  purpose: "",
  anonymous: false,
  show_supporter: false,
};

export default function ManualPayment({ type, needs = [], selectedNeed = "", onNeedChange, plan = 1, onPlanChange, onSubmitted, hideHistory = false }) {
  const { user } = useAuth();
  const uid = useId();
  const [draft, setDraft] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [form, setForm] = useState(initialForm);
  const [needId, setNeedId] = useState(selectedNeed);
  const [file, setFile] = useState(null);
  const [history, setHistory] = useState([]);
  const [submitted, setSubmitted] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const fileRef = useRef(null);
  const savingRef = useRef(false);
  const id = (name) => `${uid}-${name}`;

  const loadHistory = () =>
    api(`/api/manual-payments/mine?type=${type}`)
      .then((data) => setHistory(data.payments || []))
      .catch(() => {});

  useEffect(() => {
    if (!user) return undefined;
    let cancelled = false;
    setLoading(true);
    setError("");
    setDraft(null);
    setSubmitted(null);
    api("/api/manual-payments/start", {
      method: "POST",
      body: { type, ...(type === "Need" && selectedNeed ? { need_id: selectedNeed } : {}) },
      retry: true,
    })
      .then((data) => {
        if (cancelled) return;
        setDraft(data.payment);
        setAccounts(data.accounts || []);
        setNeedId(type === "Need" ? selectedNeed || data.payment.need_id || "" : "");
        setForm((current) => ({
          ...current,
          account_id: (data.accounts || []).some((account) => account.id === current.account_id)
            ? current.account_id
            : data.accounts?.[0]?.id || "",
        }));
      })
      .catch((err) => { if (!cancelled) setError(err.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    loadHistory();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid, type, selectedNeed, attempt]);

  const account = accounts.find((item) => item.id === form.account_id) || accounts[0];
  const currency = account?.currency || "NGN";
  const selectedPlan = PLANS.find((item) => item.months === Number(plan)) || PLANS[0];
  const fixedPremium = type === "Premium" && currency === "NGN";
  const set = (key, value) => setForm((current) => ({ ...current, [key]: value }));

  const chooseNeed = (value) => {
    setNeedId(value);
    if (draft && value) {
      api(`/api/manual-payments/${draft.id}/need`, { method: "POST", body: { need_id: value } })
        .catch((err) => setError(err.message));
      onNeedChange?.(value);
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    if (!draft || savingRef.current) return;
    setError("");
    const amount = fixedPremium ? String(selectedPlan.amount) : form.amount.trim();
    if (!validAmount(amount)) {
      setError("Enter a positive amount with at most 2 decimal places.");
      return;
    }
    if (!form.payment_from.trim()) {
      setError("Enter the sender's name.");
      return;
    }
    if (!account) {
      setError("Choose the account you paid into.");
      return;
    }
    if (type === "Need" && !needId) {
      setError("Choose a need.");
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      const body = {
        amount,
        currency,
        payment_from: form.payment_from.trim(),
        bank_from: form.bank_from.trim(),
        account_id: account.id,
      };
      if (type === "Premium") {
        body.plan_months = selectedPlan.months;
        body.show_supporter = form.show_supporter;
      }
      body.purpose = form.purpose.trim();
      if (type === "Need") body.need_id = needId;
      if (type !== "Tithe") body.anonymous = form.anonymous;
      if (file) body.receipt = await readReceipt(file);
      const data = await api(`/api/manual-payments/${draft.id}/submit`, { method: "POST", body });
      setSubmitted(data.payment);
      setDraft(null);
      setForm({ ...initialForm, account_id: accounts[0]?.id || "" });
      setFile(null);
      if (fileRef.current) fileRef.current.value = "";
      await loadHistory();
      onSubmitted?.(data.payment);
    } catch (err) {
      setError(err.message);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  if (!user) return <p className="card p-4 text-sm">Continue with Google to make a payment.</p>;

  return (
    <div className="space-y-3 text-left">
      <section className="card space-y-4 p-4" aria-labelledby={id("manual")}>
        <h2 id={id("manual")} className="text-lg font-semibold text-[var(--blue-900)]">Pay manually (available now)</h2>
        <div className="space-y-3">
          {accounts.map((item) => (
            <article key={item.id} className="space-y-1 rounded-xl border border-[var(--blue-100)] p-3 text-sm">
              <h3 className="font-semibold">{item.label} ({item.currency})</h3>
              <p>{item.bank_name}</p>
              <p className="text-lg font-semibold tracking-wide break-all">{item.account_number}</p>
              <p>{item.account_name}</p>
              {item.swift && <p>SWIFT: {item.swift}</p>}
              {item.routing && <p>Routing: {item.routing}</p>}
              {item.note && <p className="whitespace-pre-wrap text-[var(--muted)]">{item.note}</p>}
              <CopyButton value={item.account_number} label={`${item.label} account number`} />
            </article>
          ))}
          {!loading && draft && accounts.length === 0 && <p className="text-sm">No bank accounts are available right now.</p>}
        </div>

        {loading && <p role="status" className="text-sm">Loading payment details…</p>}
        {draft && (
          <div className="space-y-2 rounded-xl bg-[var(--blue-50)] p-3">
            <p className="text-sm font-medium">Your reference number</p>
            <p className="text-4xl font-bold tracking-widest text-[var(--blue-900)]">
              {draft.reference}
            </p>
            <p className="font-medium">Remark: {draft.remark}</p>
            <CopyButton value={draft.remark} label={`reference ${draft.remark}`} />
            <p className="text-sm font-medium">
              You must write this as the remark on your transfer, for example: Premium 4827.
            </p>
          </div>
        )}
        {submitted && (
          <div className="space-y-2 rounded-xl bg-[var(--blue-50)] p-3" role="status">
            <p className="font-medium">Your payment {submitted.remark} is pending.</p>
            <p className="text-sm">An admin will check your transfer, and you will receive a notification.</p>
            {type === "Premium" && !hideHistory && <p className="text-sm">Thank you for supporting our growth.</p>}
          </div>
        )}
        {!loading && !draft && !submitted && error && (
          <button type="button" className="btn-secondary" onClick={() => setAttempt((value) => value + 1)}>Try again</button>
        )}
      </section>

      <section className="card space-y-3 p-4" aria-labelledby={id("automatic")}>
        <h2 id={id("automatic")} className="font-semibold text-[var(--muted)]">Automatic payments (coming soon)</h2>
        <div className="grid grid-cols-3 gap-2">
          {["Paystack", "Google Pay", "OPay"].map((name) => (
            <div key={name} role="button" aria-disabled="true" className="pointer-events-none flex min-h-11 select-none items-center justify-center rounded-xl border bg-gray-100 px-2 text-center text-sm text-gray-500">
              {name}
            </div>
          ))}
        </div>
      </section>

      {draft && (
        <form className="card space-y-3 p-4" onSubmit={submit} aria-labelledby={id("form")}>
          <h2 id={id("form")} className="text-lg font-semibold text-[var(--blue-900)]">Confirm your transfer</h2>
          <p className="text-sm text-[var(--muted)]">After paying in your bank app, fill in this form and tap Confirm.</p>

          {type === "Premium" && (
            <div className="space-y-1">
              <label htmlFor={id("plan")} className="block text-sm font-medium">Premium plan</label>
              <select id={id("plan")} className={inputClass} value={selectedPlan.months} onChange={(e) => onPlanChange?.(Number(e.target.value))}>
                {PLANS.map((item) => <option key={item.months} value={item.months}>{item.label} — {formatMoney(item.amount)}</option>)}
              </select>
            </div>
          )}

          {type === "Need" && (
            <div className="space-y-1">
              <label htmlFor={id("need")} className="block text-sm font-medium">Need</label>
              <select id={id("need")} className={inputClass} required value={needId} onChange={(e) => chooseNeed(e.target.value)}>
                <option value="">Choose a need</option>
                {needs.map((need) => <option key={need.id} value={need.id}>{need.title}</option>)}
              </select>
            </div>
          )}

          <div className="space-y-1">
            <label htmlFor={id("amount")} className="block text-sm font-medium">
              {type === "Give" ? "Amount given" : "Amount"} ({currency}){type === "Premium" && fixedPremium ? "" : " (required)"}
            </label>
            <input
              id={id("amount")}
              className={inputClass}
              type="text"
              inputMode="decimal"
              required={!fixedPremium}
              maxLength={13}
              pattern="[0-9]{1,10}([.][0-9]{1,2})?"
              readOnly={fixedPremium}
              value={fixedPremium ? String(selectedPlan.amount) : form.amount}
              onChange={(e) => set("amount", e.target.value)}
              aria-describedby={type === "Premium" && currency === "USD" ? id("usd") : undefined}
            />
            {type === "Premium" && currency === "USD" && (
              <p id={id("usd")} className="text-xs text-[var(--muted)]">
                This plan is {formatMoney(selectedPlan.amount)}. Enter the amount in USD that you transferred.
              </p>
            )}
          </div>

          <div className="space-y-1">
            <label htmlFor={id("from")} className="block text-sm font-medium">Payment from (sender's name) (required)</label>
            <input id={id("from")} className={inputClass} required maxLength={120} autoComplete="name" value={form.payment_from} onChange={(e) => set("payment_from", e.target.value)} />
          </div>
          <div className="space-y-1">
            <label htmlFor={id("bank")} className="block text-sm font-medium">Bank paid from (optional)</label>
            <input id={id("bank")} className={inputClass} maxLength={100} value={form.bank_from} onChange={(e) => set("bank_from", e.target.value)} />
          </div>
          <div className="space-y-1">
            <label htmlFor={id("account")} className="block text-sm font-medium">Account paid into (optional)</label>
            <select
              id={id("account")}
              className={inputClass}
              value={account?.id || ""}
              onChange={(e) => {
                const next = accounts.find((item) => item.id === e.target.value);
                setForm((current) => ({
                  ...current,
                  account_id: e.target.value,
                  amount: next && next.currency !== currency ? "" : current.amount,
                }));
              }}
            >
              {!accounts.length && <option value="">No accounts available</option>}
              {accounts.map((item) => <option key={item.id} value={item.id}>{accountLabel(item)}</option>)}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor={id("purpose")} className="block text-sm font-medium">Purpose (optional)</label>
            <input id={id("purpose")} className={inputClass} maxLength={300} value={form.purpose} onChange={(e) => set("purpose", e.target.value)} />
          </div>

          <div className="space-y-1">
            <label htmlFor={id("receipt")} className="block text-sm font-medium">Receipt (optional)</label>
            <input
              ref={fileRef}
              id={id("receipt")}
              type="file"
              className="block w-full text-sm"
              accept=".jpg,.jpeg,.png,.gif,.webp,.heic,.pdf,.txt,.csv,.docx,.xlsx,.pptx"
              aria-describedby={id("receipt-help")}
              onChange={(e) => setFile(e.target.files?.[0] || null)}
            />
            <p id={id("receipt-help")} className="text-xs text-[var(--muted)]">Only you and admins who manage payments can see your receipt.</p>
          </div>

          {type !== "Tithe" && (
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" checked={form.anonymous} onChange={(e) => set("anonymous", e.target.checked)} />
              Anonymous (optional)
            </label>
          )}
          {type === "Premium" && !form.anonymous && (
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" checked={form.show_supporter} onChange={(e) => set("show_supporter", e.target.checked)} />
              Show my name on the Supporters list
            </label>
          )}
          {type === "Tithe" && <p className="text-sm text-[var(--muted)]">Your tithe is private and is never shown publicly.</p>}

          <button type="submit" className="btn-primary w-full" disabled={saving || !accounts.length}>
            {saving ? "Sending…" : "Confirm"}
          </button>
        </form>
      )}

      {error && <p role="alert" className="card p-3 text-sm text-[var(--danger)]">{error}</p>}

      {submitted && (
        <button type="button" className="btn-secondary w-full" onClick={() => setAttempt((value) => value + 1)}>
          Make another payment
        </button>
      )}

      {!hideHistory && history.length > 0 && (
        <section className="card space-y-3 p-4" aria-labelledby={id("history")}>
          <h2 id={id("history")} className="font-semibold">Your {type} payments</h2>
          <ul className="space-y-3">
            {history.map((payment) => (
              <li key={payment.id} className="space-y-1 border-t border-[var(--blue-100)] pt-3 text-sm first:border-0 first:pt-0">
                <p className="font-medium">{payment.remark} · {formatMoney(payment.amount, payment.currency)} · <span className="capitalize">{payment.status}</span></p>
                {payment.need_title && <p>{payment.need_title}</p>}
                <p className="break-words">Paid into: {accountLabel(payment.account)}</p>
                <TimeText value={payment.submitted_at} prefix="Paid" />
                {payment.status === "rejected" && <p>Reason: {payment.rejection_reason}</p>}
                {payment.status === "confirmed" && type === "Premium" && <p>Thank you for supporting our growth.</p>}
                {payment.receipt && <ReceiptButton payment={payment} />}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export function DonationList({ donations, type }) {
  if (!donations.length) return null;
  return (
    <ul className="mt-2 space-y-1 text-sm">
      {donations.map((donation, index) => (
        <li key={index} className="break-words">
          {donation.name}{donation.anonymous ? " (Anonymous)" : ""} gave {formatMoney(donation.amount, donation.currency)}
          {type === "Need" ? ` for ${donation.need_title}` : ""}
        </li>
      ))}
    </ul>
  );
}
