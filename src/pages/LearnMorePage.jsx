import React, { useEffect, useState } from "react";
import { api } from "../apiClient";

export default function LearnMorePage() {
  const [sections, setSections] = useState([]);
  const [error, setError] = useState("");

  useEffect(() => {
    api("/api/learn-more").then((data) => setSections(data.sections || [])).catch((err) => setError(err.message));
  }, []);

  return (
    <div className="mx-auto w-full max-w-[720px] space-y-4 px-4 pb-8">
      <h1 className="text-xl font-semibold text-[var(--blue-900)]">Learn More</h1>
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      {sections.map((section) => (
        <section key={section.key} className="card space-y-2 p-4">
          <h2 className="font-semibold text-[var(--blue-900)]">{section.title}</h2>
          <p className="whitespace-pre-wrap text-sm leading-relaxed">{section.body}</p>
        </section>
      ))}
    </div>
  );
}
