import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../apiClient";

export default function SupportersPage() {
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
