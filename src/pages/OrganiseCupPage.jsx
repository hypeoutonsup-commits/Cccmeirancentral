import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../apiClient";
import { useAuth } from "../context/AuthContext";

export default function OrganiseCupPage() {
  const { me } = useAuth();
  const [cups, setCups] = useState([]);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!me?.cup_organiser) return;
    api("/api/organiser/cups").then((data) => setCups(data.cups || [])).catch((err) => setError(err.message));
  }, [me?.cup_organiser]);

  if (!me?.cup_organiser) {
    return <p className="p-6 text-center" role="status">This page is for cup organisers.</p>;
  }

  return (
    <div className="mx-auto w-full max-w-[720px] space-y-4 px-4 pb-8">
      <h1 className="text-xl font-semibold text-[var(--blue-900)]">Organise a cup</h1>
      <p className="text-sm">Create a cup for members. You can manage only the cups you create.</p>
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      {cups.map((cup) => (
        <article key={cup.id} className="card p-4">
          <h2 className="font-medium">{cup.title}</h2>
          <p className="text-sm">{cup.status}</p>
        </article>
      ))}
      <Link to="/game?tab=contests" className="btn-secondary inline-flex min-h-11 items-center">Back to the cup list</Link>
    </div>
  );
}
