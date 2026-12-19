import React, { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import LoginButton from "../components/LoginButton";
import Featured from "../components/Featured";
import { api } from "../apiClient";

export default function HomePage() {
  const [announcements, setAnnouncements] = useState([]);
  const [query, setQuery] = useState("");
  const navigate = useNavigate();

  useEffect(() => {
    api("/api/announcements").then((data) => setAnnouncements(data.announcements)).catch(() => setAnnouncements([]));
  }, []);

  return (
    <div className="mx-auto w-full max-w-[960px]">
      <div className="px-4 pt-3">
        <LoginButton />
      </div>

      <section className="mx-4 mt-4 rounded-2xl bg-[var(--blue-50)] px-5 py-6 text-center">
        <p className="text-sm italic leading-relaxed text-[var(--blue-700)]">“I was glad when they said unto me, Let us go into the house of the Lord.”</p>
        <p className="mt-3 text-xs font-medium tracking-wide text-[var(--blue-700)]">Psalm 122:1</p>
        <p className="mt-4 text-sm leading-relaxed">Welcome to the house of God. The love and light of the glory of God is our watchword.</p>
        <p className="mt-3 text-xs leading-relaxed text-[var(--muted)]">22 Along Ajasa Command Rd, off Abule Egba, Lagos State, Nigeria</p>
      </section>

      <div className="p-4">
        <form
          className="relative"
          onSubmit={(event) => {
            event.preventDefault();
            navigate(`/community?q=${encodeURIComponent(query)}`);
          }}
        >
          <Search className="absolute left-3 top-3 text-[var(--muted)]" size={18} />
          <input value={query} onChange={(event) => setQuery(event.target.value)} type="text" placeholder="Search posts..." className="min-h-11 w-full rounded-full border bg-white py-2.5 pl-10 pr-4 text-sm" />
        </form>
      </div>

      <div className="px-4">
        <Featured />
      </div>

      <div className="space-y-3 px-4 pb-6 pt-4">
        <h2 className="font-semibold text-[var(--blue-700)]">News Feed</h2>
        {announcements.map((item) => (
          <article key={item.id} className="card p-4">
            <p className="font-medium">{item.title}</p>
            <p className="mt-1 text-sm text-[var(--muted)]">{item.body}</p>
          </article>
        ))}
        {announcements.length === 0 && (
          <Link to="/community" className="card block p-4 text-sm text-[var(--muted)]">Parish updates will appear here.</Link>
        )}
      </div>
    </div>
  );
}
