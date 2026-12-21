import React, { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, timeLabel } from "../apiClient";
import { useAuth } from "../context/AuthContext";
import Composer from "../components/Composer";
import Featured from "../components/Featured";
import PostCard from "../components/PostCard";
import HymnsPage from "../components/HymnsPage";
import VideosPage from "../components/VideosPage";
import SponsorOverlay from "../components/SponsorOverlay";

export default function CommunityPage() {
  const { user, isAdmin } = useAuth();
  const [searchParams] = useSearchParams();
  const requestedTab = searchParams.get("tab");
  const [activeTab, setActiveTab] = useState(["Posts", "Events", "Prayer", "Hymns", "Videos"].includes(requestedTab) ? requestedTab : "Posts");
  const [posts, setPosts] = useState([]);
  const [nextBefore, setNextBefore] = useState(null);
  const [loading, setLoading] = useState(true);
  const [events, setEvents] = useState([]);
  const [prayers, setPrayers] = useState([]);
  const [prayerText, setPrayerText] = useState("");
  const [sendingPrayer, setSendingPrayer] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);

  const loadPosts = async (before) => {
    setLoading(true);
    try {
      const data = await api(`/api/posts?limit=10${before ? `&before=${encodeURIComponent(before)}` : ""}`);
      setPosts((current) => (before ? [...current, ...data.posts] : data.posts));
      setNextBefore(data.next_before);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPosts();
    api("/api/events").then((data) => setEvents(data.events)).catch(() => setEvents([]));
    api("/api/prayers").then((data) => setPrayers(data.prayers)).catch(() => setPrayers([]));
  }, [user]);

  const sendPrayer = async () => {
    if (!user || sendingPrayer || !prayerText.trim()) return;
    setSendingPrayer(true);
    try {
      await api("/api/prayers", { method: "POST", body: { body: prayerText.trim() } });
      setPrayerText("");
      const data = await api("/api/prayers");
      setPrayers(data.prayers);
    } catch (error) {
      alert(error.message);
    } finally {
      setSendingPrayer(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-[960px]">
      <div className="flex flex-wrap gap-2 px-4 py-3">
        {["Posts", "Events", "Prayer", "Hymns", "Videos"].map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setActiveTab(tab)}
            className={`min-h-11 whitespace-nowrap rounded-full px-4 text-sm ${activeTab === tab ? "bg-[var(--blue-700)] text-white" : "bg-white text-[var(--blue-900)]"}`}
          >
            {tab}
          </button>
        ))}
      </div>

      {activeTab === "Posts" && (
        <div className="grid gap-4 px-4 pb-24 lg:grid-cols-[minmax(0,1fr)_280px]">
          <div className="space-y-3">
            <div className="lg:hidden">
              <Featured />
            </div>
            {user && <Composer onPosted={() => loadPosts()} />}
            {loading && posts.length === 0 && <div className="skeleton h-32" />}
            {posts.map((post) => (
              <PostCard key={post.id} post={post} onChange={() => loadPosts()} />
            ))}
            {!loading && posts.length === 0 && <p className="card p-6 text-center text-sm text-[var(--muted)]">No posts yet.</p>}
            {nextBefore && (
              <button type="button" onClick={() => loadPosts(nextBefore)} className="btn-secondary w-full">
                Load more
              </button>
            )}
          </div>
          <aside className="hidden lg:block">
            <Featured />
          </aside>
        </div>
      )}

      {activeTab === "Events" && (
        <div className="space-y-3 px-4 pb-8">
          {events.map((event) => (
            <Link key={event.id} to={`/event/${event.id}`} className="card block p-4">
              <h2 className="font-medium">{event.title}</h2>
              <p className="mt-1 text-sm text-[var(--muted)]">{event.body}</p>
              <p className="mt-2 text-xs text-[var(--muted)]">{event.starts_at || timeLabel(event.created_at)}</p>
            </Link>
          ))}
          {events.length === 0 && <p className="card p-6 text-center text-sm text-[var(--muted)]">No events yet. Check back soon.</p>}
        </div>
      )}

      {activeTab === "Prayer" && (
        <div className="space-y-3 px-4 pb-8">
          {user && (
            <div className="card p-4">
              <textarea value={prayerText} onChange={(event) => setPrayerText(event.target.value)} className="min-h-20 w-full rounded-2xl border border-[var(--blue-100)] p-3 text-sm" placeholder="Share a prayer request" />
              <button type="button" disabled={sendingPrayer} onClick={sendPrayer} className="btn-primary mt-2 w-full">
                {sendingPrayer ? "Sending…" : "Share"}
              </button>
            </div>
          )}
          {prayers.map((prayer) => (
            <article key={prayer.id} className="card p-4">
              <p className="text-sm font-medium">{prayer.author_name}</p>
              <p className="scripture mt-1 text-sm">{prayer.body}</p>
            </article>
          ))}
          {prayers.length === 0 && <p className="card p-6 text-center text-sm text-[var(--muted)]">No prayer requests yet. Be the first to share.</p>}
        </div>
      )}

      {activeTab === "Hymns" && <HymnsPage />}
      {activeTab === "Videos" && <VideosPage />}
      {user && activeTab === "Posts" && <SponsorOverlay placement="community" />}
      {user && activeTab === "Videos" && <SponsorOverlay placement="videos" />}

      {user && activeTab === "Posts" && (
        <button type="button" onClick={() => setComposerOpen((open) => !open)} className="fixed bottom-[calc(5.75rem+env(safe-area-inset-bottom))] right-4 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-[var(--blue-700)] text-2xl text-white shadow-lg md:bottom-8" aria-label="Write a post">
          +
        </button>
      )}
      {composerOpen && user && (
        <div className="fixed inset-x-0 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-40 max-h-[70dvh] overflow-y-auto px-4 md:bottom-8 md:left-auto md:right-8 md:w-96">
          <Composer onPosted={() => { setComposerOpen(false); loadPosts(); }} />
        </div>
      )}
      {isAdmin && activeTab === "Events" && (
        <p className="px-4 pb-4 text-center text-xs text-[var(--muted)]">Admins can add events from the Admin Panel.</p>
      )}
    </div>
  );
}
