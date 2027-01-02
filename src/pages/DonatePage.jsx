import React, { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { api } from "../apiClient";
import ManualPayment, { DonationList } from "../components/ManualPayment";
import { showAppNotice } from "../appNotice.js";

function naira(value) {
  return `₦${Number(value || 0).toLocaleString("en-NG")}`;
}

export default function DonatePage() {
  const { can, user } = useAuth();
  const isAdmin = can("needs");
  const [searchParams, setSearchParams] = useSearchParams();
  const storageKey = `ccc-need-payment-${user?.uid || "guest"}`;
  const [savedNeed] = useState(() => {
    try { return JSON.parse(localStorage.getItem(storageKey) || "null"); } catch { return null; }
  });
  const recentNeed = savedNeed?.id && Date.now() - Number(savedNeed.at || 0) < 30 * 864e5 ? savedNeed.id : "";
  const [activeTab, setActiveTab] = useState(() => {
    const tab = searchParams.get("tab");
    if (tab === "Needs" || tab === "Tithe" || tab === "Offering") return tab;
    return recentNeed ? "Needs" : "Offering";
  });
  const [selectedNeed, setSelectedNeed] = useState(() => searchParams.get("need") || recentNeed);
  const [donations, setDonations] = useState({ Give: [], Need: [] });
  const paymentRef = useRef(null);
  const [needs, setNeeds] = useState([]);
  const [newNeed, setNewNeed] = useState({ title: "", description: "", goal: "", end_date: "" });
  const [saving, setSaving] = useState(false);

  const load = () => api("/api/needs").then((data) => setNeeds(data.needs)).catch(() => setNeeds([]));

  const loadDonations = () => {
    if (!user) return;
    Promise.all([
      api("/api/manual-payments/donations?type=Give"),
      api("/api/manual-payments/donations?type=Need"),
    ]).then(([give, need]) => setDonations({ Give: give.donations || [], Need: need.donations || [] })).catch(() => {});
  };

  useEffect(() => {
    load();
    loadDonations();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid]);

  const rememberNeed = (id) => {
    try {
      if (id) localStorage.setItem(storageKey, JSON.stringify({ id, at: Date.now() }));
      else localStorage.removeItem(storageKey);
    } catch {
      // The server also remembers the selected need.
    }
  };

  const chooseNeed = (id) => {
    setSelectedNeed(id);
    rememberNeed(id);
    setSearchParams({ tab: "Needs", need: id }, { replace: true });
    window.setTimeout(() => {
      paymentRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      paymentRef.current?.focus({ preventScroll: true });
    }, 0);
  };

  const changeTab = (tab) => {
    setActiveTab(tab);
    setSearchParams(tab === "Needs" && selectedNeed ? { tab, need: selectedNeed } : { tab }, { replace: true });
  };

  const createNeed = async () => {
    if (!isAdmin || saving || !newNeed.title) return;
    setSaving(true);
    try {
      await api("/api/needs", { method: "POST", body: newNeed });
      setNewNeed({ title: "", description: "", goal: "", end_date: "" });
      await load();
    } catch (error) {
      showAppNotice(error.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-[720px]">
      <div className="flex gap-2 px-4 py-3">
        {["Offering", "Tithe", "Needs"].map((tab) => (
          <button key={tab} type="button" onClick={() => changeTab(tab)} aria-pressed={activeTab === tab} className={`min-h-11 rounded-full px-4 text-sm ${activeTab === tab ? "bg-[var(--blue-700)] text-white" : "bg-white"}`}>
            {tab}
          </button>
        ))}
      </div>

      {activeTab === "Offering" && (
        <div className="space-y-3 px-4 pb-8">
          <h1 className="text-xl font-semibold text-[var(--blue-900)]">General freewill offering</h1>
          <ManualPayment key="Give" type="Give" onSubmitted={loadDonations} />
          <section className="card p-4" aria-labelledby="confirmed-giving">
            <h2 id="confirmed-giving" className="font-semibold">Confirmed gifts</h2>
            {donations.Give.length > 0
              ? <DonationList donations={donations.Give} type="Give" />
              : <p className="mt-2 text-sm text-[var(--muted)]">No confirmed gifts yet.</p>}
          </section>
        </div>
      )}

      {activeTab === "Tithe" && (
        <div className="space-y-3 px-4 pb-8">
          <h1 className="text-xl font-semibold text-[var(--blue-900)]">Tithe giving</h1>
          <ManualPayment key="Tithe" type="Tithe" />
        </div>
      )}

      {activeTab === "Needs" && (
        <div className="space-y-3 px-4 pb-8">
          {isAdmin && (
            <div className="card p-4">
              <p className="mb-2 text-sm font-medium">Create Need</p>
              <input placeholder="Title" value={newNeed.title} onChange={(e) => setNewNeed({ ...newNeed, title: e.target.value })} className="mb-2 min-h-11 w-full rounded-xl border px-3 text-sm" />
              <textarea placeholder="Description" value={newNeed.description} onChange={(e) => setNewNeed({ ...newNeed, description: e.target.value })} className="mb-2 w-full rounded-xl border p-3 text-sm" />
              <input placeholder="Target amount" value={newNeed.goal} onChange={(e) => setNewNeed({ ...newNeed, goal: e.target.value })} className="mb-2 min-h-11 w-full rounded-xl border px-3 text-sm" />
              <input type="date" value={newNeed.end_date} onChange={(e) => setNewNeed({ ...newNeed, end_date: e.target.value })} className="mb-2 min-h-11 w-full rounded-xl border px-3 text-sm" />
              <button type="button" disabled={saving} onClick={createNeed} className="btn-primary">{saving ? "Saving…" : "Create"}</button>
            </div>
          )}
          {needs.map((need) => (
            <div key={need.id} className="card p-4">
              {need.pinned && <p className="text-xs font-semibold text-[var(--blue-700)]">Hosting and Media Fund</p>}
              <p className="font-medium">{need.title}</p>
              <p className="mt-1 text-sm text-[var(--muted)]">{need.description}</p>
              <p className="mt-2 text-sm">{naira(need.raised)} raised of {naira(need.target)} · {need.percent}%</p>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--blue-100)]">
                <div className="h-full bg-[var(--blue-700)]" style={{ width: `${need.percent || 0}%` }} />
              </div>
              {need.goal_reached && <p className="mt-2 text-sm text-[var(--blue-700)]">Goal reached</p>}
              {need.end_date && <p className="mt-1 text-xs text-[var(--muted)]">Ends {need.end_date}</p>}
              {donations.Need.some((donation) => donation.need_id === need.id) && (
                <div className="mt-3 border-t border-[var(--blue-100)] pt-2">
                  <DonationList donations={donations.Need.filter((donation) => donation.need_id === need.id)} type="Need" />
                </div>
              )}
              <button type="button" className="btn-primary mt-2" aria-label={`Give to ${need.title}`} aria-pressed={selectedNeed === need.id} onClick={() => chooseNeed(need.id)}>Give</button>
            </div>
          ))}
          {needs.length === 0 && <p className="card p-6 text-center text-sm text-[var(--muted)]">No active needs right now.</p>}
          {needs.length > 0 && (
            <div ref={paymentRef} tabIndex={-1} className="space-y-3 outline-none">
              {selectedNeed && needs.some((need) => need.id === selectedNeed) && (
                <h2 className="text-lg font-semibold text-[var(--blue-900)]">
                  Give to {needs.find((need) => need.id === selectedNeed)?.title}
                </h2>
              )}
              <ManualPayment
                key="Need"
                type="Need"
                needs={needs}
                selectedNeed={needs.some((need) => need.id === selectedNeed) ? selectedNeed : ""}
                onNeedChange={(id) => {
                  rememberNeed(id);
                  setSearchParams({ tab: "Needs", need: id }, { replace: true });
                }}
                onSubmitted={() => {
                  rememberNeed("");
                  load();
                  loadDonations();
                }}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
