import React, { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { api } from "../apiClient";

export default function DonatePage() {
  const { isAdmin } = useAuth();
  const [activeTab, setActiveTab] = useState("Offering");
  const [needs, setNeeds] = useState([]);
  const [newNeed, setNewNeed] = useState({ title: "", description: "", goal: "" });
  const [saving, setSaving] = useState(false);

  const load = () => api("/api/needs").then((data) => setNeeds(data.needs)).catch(() => setNeeds([]));

  useEffect(() => {
    load();
  }, []);

  const createNeed = async () => {
    if (!isAdmin || saving || !newNeed.title) return;
    setSaving(true);
    try {
      await api("/api/needs", { method: "POST", body: newNeed });
      setNewNeed({ title: "", description: "", goal: "" });
      await load();
    } catch (error) {
      alert(error.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-[720px]">
      <div className="flex gap-2 px-4 py-3">
        {["Offering", "Tithe", "Needs"].map((tab) => (
          <button key={tab} type="button" onClick={() => setActiveTab(tab)} className={`min-h-11 rounded-full px-4 text-sm ${activeTab === tab ? "bg-[var(--blue-700)] text-white" : "bg-white"}`}>
            {tab}
          </button>
        ))}
      </div>

      {activeTab === "Offering" && (
        <div className="p-6 text-center">
          <p className="mb-4">General freewill offering</p>
          <button type="button" className="btn-primary">Give Offering</button>
        </div>
      )}

      {activeTab === "Tithe" && (
        <div className="p-6 text-center">
          <p className="mb-4">Tithe giving</p>
          <button type="button" className="btn-primary">Give Tithe</button>
        </div>
      )}

      {activeTab === "Needs" && (
        <div className="space-y-3 px-4 pb-8">
          {isAdmin && (
            <div className="card p-4">
              <p className="mb-2 text-sm font-medium">Create Need</p>
              <input placeholder="Title" value={newNeed.title} onChange={(e) => setNewNeed({ ...newNeed, title: e.target.value })} className="mb-2 min-h-11 w-full rounded-xl border px-3 text-sm" />
              <textarea placeholder="Description" value={newNeed.description} onChange={(e) => setNewNeed({ ...newNeed, description: e.target.value })} className="mb-2 w-full rounded-xl border p-3 text-sm" />
              <input placeholder="Goal amount" value={newNeed.goal} onChange={(e) => setNewNeed({ ...newNeed, goal: e.target.value })} className="mb-2 min-h-11 w-full rounded-xl border px-3 text-sm" />
              <button type="button" disabled={saving} onClick={createNeed} className="btn-primary">{saving ? "Saving…" : "Create"}</button>
            </div>
          )}
          {needs.map((need) => (
            <div key={need.id} className="card p-4">
              <p className="font-medium">{need.title}</p>
              <p className="mt-1 text-sm text-[var(--muted)]">{need.description}</p>
              <p className="mt-2 text-xs">Goal: {need.goal || "Open"}</p>
              <button type="button" className="btn-primary mt-2">Give</button>
            </div>
          ))}
          {needs.length === 0 && <p className="card p-6 text-center text-sm text-[var(--muted)]">No active needs right now.</p>}
        </div>
      )}
    </div>
  );
}
