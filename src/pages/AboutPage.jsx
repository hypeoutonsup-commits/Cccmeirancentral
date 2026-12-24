import React, { useEffect, useState } from "react";
import { api } from "../apiClient";

export default function AboutPage() {
  const [data, setData] = useState({ sections: [], leaders: [] });
  const [open, setOpen] = useState("");

  useEffect(() => {
    api("/api/about").then(setData).catch(() => setData({ sections: [], leaders: [] }));
  }, []);

  const sections = data.sections.filter((section) => section.body || (section.id === "leadership" && data.leaders.length));

  return (
    <div className="mx-auto w-full max-w-[720px] space-y-2 px-4 pb-8">
      <h1 className="font-semibold text-[var(--blue-700)]">About Us (Meiran Central Parish)</h1>
      {sections.map((section) => (
        <section key={section.id} className="card overflow-hidden">
          <button type="button" className="flex min-h-11 w-full items-center justify-between px-4 text-left font-medium" onClick={() => setOpen(open === section.id ? "" : section.id)}>
            {section.title}
            <span>{open === section.id ? "−" : "+"}</span>
          </button>
          {open === section.id && (
            <div className="space-y-3 px-4 pb-4">
              {section.body && <p className="whitespace-pre-wrap text-sm">{section.body}</p>}
              {section.id === "leadership" && data.leaders.map((leader) => (
                <div key={leader.id} className="flex items-center gap-3">
                  {leader.photo_url ? <img src={leader.photo_url} alt="" className="h-12 w-12 rounded-full object-cover" /> : <div className="h-12 w-12 rounded-full bg-[var(--blue-100)]" />}
                  <div>
                    <p className="text-sm font-medium">{leader.name}</p>
                    <p className="text-xs text-[var(--muted)]">{leader.role}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      ))}
      {sections.length === 0 && <p className="card p-6 text-center text-sm text-[var(--muted)]">Parish information will appear here.</p>}
    </div>
  );
}
