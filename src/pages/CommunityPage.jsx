import React, { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowUp } from "lucide-react";
import { api, timeLabel } from "../apiClient";
import { useAuth } from "../context/AuthContext";
import Composer from "../components/Composer";
import Featured from "../components/Featured";
import PostCard from "../components/PostCard";
import HymnsPage from "../components/HymnsPage";
import MessagePage from "../components/VideosPage";
import SponsorOverlay from "../components/SponsorOverlay";
import useLivePoll from "../hooks/useLivePoll";
import { usePlaylist } from "../components/SharedPlayer";

export default function CommunityPage() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const requestedTab = searchParams.get("tab") === "Videos" ? "Message" : searchParams.get("tab");
  const [activeTab, setActiveTab] = useState(["Posts", "Events", "Prayer", "Hymns", "Message"].includes(requestedTab) ? requestedTab : "Posts");
  const [posts, setPosts] = useState([]);
  const [nextBefore, setNextBefore] = useState(null);
  const [loading, setLoading] = useState(true);
  const [events, setEvents] = useState([]);
  const [prayers, setPrayers] = useState([]);
  const [prayerText, setPrayerText] = useState("");
  const [sendingPrayer, setSendingPrayer] = useState(false);
  const [pending, setPending] = useState([]);
  const [showTop, setShowTop] = useState(false);
  const sinceRef = useRef(new Date().toISOString());
  const eventSince = useRef(new Date().toISOString());
  const postsRef = useRef(posts);
  postsRef.current = posts;

  usePlaylist(
    "posts",
    posts.filter((post) => post.media_type === "audio" || post.media_type === "video").map((post) => ({
      id: post.id,
      src: post.media_url,
      type: post.media_type,
      title: post.title || post.body,
      listId: "posts",
      poster: post.thumb_url,
    }))
  );

  useEffect(() => {
    if (["Posts", "Events", "Prayer", "Hymns", "Message"].includes(requestedTab)) setActiveTab(requestedTab);
  }, [requestedTab]);

  const atTop = () => window.scrollY < 80;

  const loadPosts = async (before) => {
    setLoading(true);
    try {
      const data = await api(`/api/posts?limit=10${before ? `&before=${encodeURIComponent(before)}` : ""}`);
      setPosts((current) => (before ? [...current, ...data.posts] : data.posts));
      setNextBefore(data.next_before);
      if (!before) sinceRef.current = data.server_now || new Date().toISOString();
    } finally {
      setLoading(false);
    }
  };

  const loadEvents = async () => {
    const data = await api("/api/events");
    setEvents(data.events || []);
    eventSince.current = data.server_now || new Date().toISOString();
  };

  useEffect(() => {
    loadPosts();
    loadEvents().catch(() => setEvents([]));
    api("/api/prayers").then((data) => setPrayers(data.prayers)).catch(() => setPrayers([]));
  }, [user]);

  useEffect(() => {
    const onScroll = () => setShowTop(window.scrollY > 240);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useLivePoll(async () => {
    if (activeTab === "Posts") {
      const ids = postsRef.current.map((post) => post.id).join(",");
      const data = await api(`/api/posts?limit=10&since=${encodeURIComponent(sinceRef.current)}${ids ? `&ids=${encodeURIComponent(ids)}` : ""}`);
      const known = new Set(postsRef.current.map((post) => post.id));
      const fresh = (data.posts || []).filter((post) => !known.has(post.id));
      if (data.updates?.length) {
        const byId = new Map(data.updates.map((post) => [post.id, post]));
        setPosts((current) => current.map((post) => byId.get(post.id) || post));
      }
      if (fresh.length) {
        if (atTop()) {
          setPosts((current) => [...fresh, ...current.filter((post) => !fresh.some((item) => item.id === post.id))]);
          setPending([]);
        } else {
          setPending((current) => [...fresh, ...current.filter((post) => !fresh.some((item) => item.id === post.id))]);
        }
      }
      sinceRef.current = data.server_now || sinceRef.current;
    }
    if (activeTab === "Events") {
      const data = await api(`/api/events?since=${encodeURIComponent(eventSince.current)}`);
      if (data.events?.length) {
        setEvents((current) => {
          const known = new Set(current.map((event) => event.id));
          return [...data.events.filter((event) => !known.has(event.id)), ...current];
        });
      }
      eventSince.current = data.server_now || eventSince.current;
    }
  }, activeTab === "Posts" || activeTab === "Events");

  const revealPending = () => {
    setPosts((current) => [...pending, ...current.filter((post) => !pending.some((item) => item.id === post.id))]);
    setPending([]);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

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
        {["Posts", "Events", "Prayer", "Hymns", "Message"].map((tab) => (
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

      {activeTab === "Posts" && pending.length > 0 && (
        <div className="px-4">
          <button type="button" className="btn-primary mb-3 w-full" onClick={revealPending}>New posts</button>
        </div>
      )}

      {activeTab === "Posts" && (
        <div className="community-feed grid gap-4 px-4 lg:grid-cols-[minmax(0,1fr)_280px]">
          <div className="space-y-3">
            <div className="lg:hidden">
              <Featured />
            </div>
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
            {user && (
              <div className="composer-dock">
                <Composer
                  docked
                  onPosted={(post) => {
                    if (post) setPosts((current) => [post, ...current.filter((item) => item.id !== post.id)]);
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                />
              </div>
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
      {activeTab === "Message" && <MessagePage />}
      {user && activeTab === "Posts" && <SponsorOverlay placement="community" />}
      {user && activeTab === "Message" && <SponsorOverlay placement="videos" />}

      {showTop && (
        <button type="button" className="back-to-top" aria-label="Back to top" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}>
          <ArrowUp size={20} />
        </button>
      )}
    </div>
  );
}
