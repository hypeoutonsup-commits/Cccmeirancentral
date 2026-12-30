import React, { useEffect, useRef, useState } from "react";
import { api, timeLabel } from "../apiClient";
import { useAuth } from "../context/AuthContext";
import { ReceiptButton, accountLabel, formatMoney, inputClass, validAmount } from "./ManualPayment";
import { premiumDate } from "./Premium";

const emptyAccount = {
  label: "", bank_name: "", account_number: "", account_name: "",
  currency: "NGN", swift: "", routing: "", note: "",
};

const accountFields = [
  ["label", "Label", 80, true],
  ["bank_name", "Bank name", 100, true],
  ["account_number", "Account number", 34, true],
  ["account_name", "Account name", 120, true],
  ["swift", "SWIFT (optional)", 11, false],
  ["routing", "Routing number (optional)", 20, false],
];

export function AdminPaymentSettings() {
  const [accounts, setAccounts] = useState([]);
  const [form, setForm] = useState(emptyAccount);
  const [editing, setEditing] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const load = () => api("/api/admin/payment-accounts").then((data) => setAccounts(data.accounts || []));

  useEffect(() => { load().catch((err) => setError(err.message)); }, []);

  const run = async (fn, success) => {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await fn();
      await load();
      setMessage(success);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const save = (event) => {
    event.preventDefault();
    run(async () => {
      await api(editing ? `/api/admin/payment-accounts/${encodeURIComponent(editing)}` : "/api/admin/payment-accounts", {
        method: "POST", body: form,
      });
      setEditing("");
      setForm(emptyAccount);
    }, editing ? "Account updated" : "Account added");
  };

  const move = (index, direction) => {
    const next = [...accounts];
    const target = index + direction;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    run(() => api("/api/admin/payment-accounts/reorder", { method: "POST", body: { ids: next.map((item) => item.id) } }), "Accounts reordered");
  };

  return (
    <div className="space-y-3">
      <p role="status" className="text-sm">{message}</p>
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      <form className="card space-y-3 p-4" onSubmit={save}>
        <h2 className="font-semibold">{editing ? "Edit payment account" : "Add payment account"}</h2>
        <div className="space-y-1">
          <label htmlFor="payment-account-currency" className="block text-sm font-medium">Currency</label>
          <select id="payment-account-currency" className={inputClass} value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })}>
            <option value="NGN">NGN</option>
            <option value="USD">USD</option>
          </select>
        </div>
        {accountFields.map(([key, label, max, required]) => (
          <div key={key} className="space-y-1">
            <label htmlFor={`payment-account-${key}`} className="block text-sm font-medium">{label}</label>
            <input
              id={`payment-account-${key}`}
              className={inputClass}
              required={required}
              maxLength={max}
              inputMode={key === "account_number" && form.currency === "NGN" ? "numeric" : undefined}
              pattern={key === "account_number" && form.currency === "NGN" ? "[0-9]{10}" : undefined}
              value={form[key]}
              onChange={(e) => setForm({ ...form, [key]: e.target.value })}
            />
          </div>
        ))}
        <div className="space-y-1">
          <label htmlFor="payment-account-note" className="block text-sm font-medium">Note (optional)</label>
          <textarea id="payment-account-note" className="w-full rounded-xl border p-3 text-sm" maxLength={500} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="btn-primary" disabled={busy}>{editing ? "Save account" : "Add account"}</button>
          {editing && <button type="button" className="btn-secondary" onClick={() => { setEditing(""); setForm(emptyAccount); }}>Cancel</button>}
        </div>
      </form>

      {accounts.map((account, index) => (
        <article key={account.id} className="card space-y-2 p-4 text-sm">
          <h2 className="font-semibold">{account.label} {account.active ? "" : <span className="font-normal text-[var(--muted)]">(Hidden)</span>}</h2>
          <p>{account.bank_name} · {account.currency}</p>
          <p className="break-all">{account.account_number}</p>
          <p>{account.account_name}</p>
          {account.swift && <p>SWIFT: {account.swift}</p>}
          {account.routing && <p>Routing: {account.routing}</p>}
          {account.note && <p className="whitespace-pre-wrap">{account.note}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-secondary" disabled={busy} aria-label={`Edit ${account.label}`} onClick={() => {
              setEditing(account.id);
              const next = {};
              for (const key of Object.keys(emptyAccount)) next[key] = account[key] || "";
              setForm(next);
              window.scrollTo({ top: 0, behavior: "smooth" });
              window.setTimeout(() => document.getElementById("payment-account-label")?.focus(), 0);
            }}>Edit</button>
            <button type="button" className="btn-secondary" disabled={busy || index === 0} aria-label={`Move ${account.label} up`} onClick={() => move(index, -1)}>Move up</button>
            <button type="button" className="btn-secondary" disabled={busy || index === accounts.length - 1} aria-label={`Move ${account.label} down`} onClick={() => move(index, 1)}>Move down</button>
            <button type="button" className="btn-secondary" disabled={busy} aria-label={`${account.active ? "Hide" : "Show"} ${account.label}`} onClick={() => run(
              () => api(`/api/admin/payment-accounts/${encodeURIComponent(account.id)}/visibility`, { method: "POST", body: { active: !account.active } }),
              account.active ? "Account hidden" : "Account shown"
            )}>{account.active ? "Hide" : "Show"}</button>
          </div>
        </article>
      ))}
    </div>
  );
}

function PaymentReview({ payment, onDone }) {
  const [amount, setAmount] = useState(String(payment.amount));
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);

  const act = async (action) => {
    if (lock.current) return;
    setError("");
    if (action === "confirm" && !validAmount(amount)) {
      setError("Enter a positive amount with at most 2 decimal places.");
      return;
    }
    if (action === "reject" && !reason.trim()) {
      setError("Enter a reason for rejecting this payment.");
      return;
    }
    lock.current = true;
    setBusy(true);
    try {
      await api(`/api/admin/manual-payments/${encodeURIComponent(payment.id)}/${action}`, {
        method: "POST",
        body: action === "confirm" ? { amount: amount.trim() } : { reason: reason.trim() },
      });
      await onDone(action === "confirm" ? `Payment ${payment.remark} confirmed` : `Payment ${payment.remark} rejected`);
    } catch (err) {
      setError(err.message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  return (
    <article className="card space-y-3 p-4 text-sm">
      <PaymentDetails payment={payment} />
      {payment.status === "pending" && (
        <div className="space-y-3 border-t border-[var(--blue-100)] pt-3">
          <div className="space-y-1">
            <label htmlFor={`amount-${payment.id}`} className="block font-medium">Amount received ({payment.currency})</label>
            <input id={`amount-${payment.id}`} className={inputClass} inputMode="decimal" maxLength={13} value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
          <button type="button" className="btn-primary" disabled={busy} onClick={() => act("confirm")}>Confirm</button>
          <div className="space-y-1">
            <label htmlFor={`reason-${payment.id}`} className="block font-medium">Reason for rejection</label>
            <textarea id={`reason-${payment.id}`} className="w-full rounded-xl border p-3" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => act("reject")}>Reject</button>
          {error && <p role="alert" className="text-[var(--danger)]">{error}</p>}
        </div>
      )}
    </article>
  );
}

function PaymentDetails({ payment }) {
  return (
    <>
      <h3 className="text-base font-semibold">Reference: {payment.reference}</h3>
      <dl className="grid grid-cols-1 gap-x-3 gap-y-1 sm:grid-cols-[9rem_1fr]">
        <dt className="font-medium">Member</dt>
        <dd className="break-words">{payment.member?.display_name}{payment.member?.email ? ` (${payment.member.email})` : ""}</dd>
        <dt className="font-medium">Type</dt>
        <dd>{payment.type}{payment.plan_months ? ` · ${payment.plan_months} ${payment.plan_months === 1 ? "month" : "months"}` : ""}{payment.need_title ? ` · ${payment.need_title}` : ""}</dd>
        <dt className="font-medium">Amount</dt>
        <dd>{formatMoney(payment.amount, payment.currency)}{payment.original_amount != null && payment.original_amount !== payment.amount ? ` (member reported ${formatMoney(payment.original_amount, payment.currency)})` : ""}</dd>
        <dt className="font-medium">Payment from</dt>
        <dd className="break-words">{payment.payment_from}</dd>
        <dt className="font-medium">Bank</dt>
        <dd className="break-words">{payment.bank_from}</dd>
        <dt className="font-medium">Account</dt>
        <dd className="break-words">{accountLabel(payment.account)}</dd>
        <dt className="font-medium">Time</dt>
        <dd>{timeLabel(payment.submitted_at)}</dd>
        <dt className="font-medium">Receipt</dt>
        <dd><ReceiptButton payment={payment} /></dd>
        {payment.purpose && <><dt className="font-medium">Purpose</dt><dd className="break-words">{payment.purpose}</dd></>}
        {payment.anonymous && payment.type !== "Tithe" && <><dt className="font-medium">Display</dt><dd>Anonymous</dd></>}
        {payment.status !== "pending" && <><dt className="font-medium">Status</dt><dd className="capitalize">{payment.status}{payment.rejection_reason ? `: ${payment.rejection_reason}` : ""}</dd></>}
      </dl>
    </>
  );
}

export default function AdminPayments() {
  const { can, isMaster } = useAuth();
  const allowed = isMaster || can("payments");
  const [tab, setTab] = useState("Premium");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [data, setData] = useState({ pending: [], history: [], members: [] });
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const requestId = useRef(0);
  const tabRefs = useRef({});
  const tabs = ["Premium", "Give", "Tithe", "Need"];

  const load = async () => {
    if (!allowed) return;
    const current = ++requestId.current;
    setLoading(true);
    try {
      const params = new URLSearchParams({ type: tab });
      if (query) params.set("reference", query);
      const result = await api(`/api/admin/manual-payments?${params}`);
      if (current === requestId.current) {
        setData(result);
        setError("");
      }
    } catch (err) {
      if (current === requestId.current) setError(err.message);
    } finally {
      if (current === requestId.current) setLoading(false);
    }
  };

  useEffect(() => {
    setData({ pending: [], history: [], members: [] });
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, query, allowed]);

  if (!allowed) return null;

  const done = async (text) => {
    setMessage(text);
    await load();
  };

  const grant = async (revoke = false) => {
    setError("");
    setMessage("");
    try {
      await api("/api/admin/premium", { method: "POST", body: { email, ...(revoke ? { revoke: true } : {}) } });
      setEmail("");
      await done(revoke ? "Premium revoked" : "Premium granted");
    } catch (err) {
      setError(err.message);
    }
  };

  const onTabKey = (event, index) => {
    let next = null;
    if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
    if (event.key === "ArrowLeft") next = (index + tabs.length - 1) % tabs.length;
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = tabs.length - 1;
    if (next !== null) {
      event.preventDefault();
      setTab(tabs[next]);
      tabRefs.current[tabs[next]]?.focus();
    }
  };

  return (
    <div className="space-y-3">
      <div role="tablist" aria-label="Payment types" className="flex flex-wrap gap-2">
        {tabs.map((name, index) => (
          <button
            key={name}
            ref={(element) => { tabRefs.current[name] = element; }}
            type="button"
            role="tab"
            id={`payments-tab-${name}`}
            aria-selected={tab === name}
            aria-controls="payments-panel"
            tabIndex={tab === name ? 0 : -1}
            onKeyDown={(event) => onTabKey(event, index)}
            onClick={() => { setTab(name); setMessage(""); }}
            className={`min-h-11 rounded-full px-4 text-sm ${tab === name ? "bg-[var(--blue-700)] text-white" : "bg-white"}`}
          >
            {name}
          </button>
        ))}
      </div>

      <div id="payments-panel" role="tabpanel" aria-labelledby={`payments-tab-${tab}`} className="space-y-3">
        <form className="card space-y-2 p-4" role="search" onSubmit={(event) => { event.preventDefault(); setQuery(search.trim()); }}>
          <label htmlFor="payment-reference-search" className="block text-sm font-medium">Search by reference</label>
          <div className="flex gap-2">
            <input id="payment-reference-search" className={inputClass} maxLength={30} value={search} onChange={(e) => setSearch(e.target.value)} />
            <button type="submit" className="btn-primary">Search</button>
          </div>
          {query && <button type="button" className="btn-secondary" onClick={() => { setSearch(""); setQuery(""); }}>Clear search</button>}
        </form>

        <p role="status" className="text-sm">{message}</p>
        {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
        {loading && <p role="status" className="text-sm">Loading payments…</p>}

        <h2 className="font-semibold">Pending payments</h2>
        {!loading && data.pending.length === 0 && <p className="card p-4 text-sm text-[var(--muted)]">No pending payments found.</p>}
        {data.pending.map((payment) => <PaymentReview key={payment.id} payment={payment} onDone={done} />)}

        {tab === "Premium" && (
          <section className="card space-y-3 p-4" aria-labelledby="premium-members-heading">
            <h2 id="premium-members-heading" className="font-semibold">Premium members</h2>
            {(data.members || []).length === 0 && <p className="text-sm text-[var(--muted)]">No Premium members yet.</p>}
            <ul className="space-y-2">
              {(data.members || []).map((member) => (
                <li key={member.id} className="break-words border-t border-[var(--blue-100)] pt-2 text-sm">
                  <span className="font-medium">{member.display_name || "Member"}</span>
                  {member.email && <span> ({member.email})</span>}
                  <span className="block">Expires {premiumDate(member.premium_until)}</span>
                </li>
              ))}
            </ul>
            {isMaster && (
              <form className="space-y-2 border-t border-[var(--blue-100)] pt-3" onSubmit={(event) => { event.preventDefault(); grant(false); }}>
                <label htmlFor="payments-premium-email" className="block text-sm font-medium">Member email</label>
                <input id="payments-premium-email" type="email" required className={inputClass} value={email} onChange={(e) => setEmail(e.target.value)} />
                <div className="flex flex-wrap gap-2">
                  <button type="submit" className="btn-primary">Grant Premium</button>
                  <button type="button" className="btn-secondary" onClick={() => grant(true)}>Revoke Premium</button>
                </div>
              </form>
            )}
          </section>
        )}

        {data.history.length > 0 && (
          <section className="space-y-3" aria-labelledby="reviewed-payments-heading">
            <h2 id="reviewed-payments-heading" className="font-semibold">Reviewed payments</h2>
            {data.history.map((payment) => <PaymentReview key={payment.id} payment={payment} onDone={done} />)}
          </section>
        )}
      </div>
    </div>
  );
}
