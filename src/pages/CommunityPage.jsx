import React, { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowUp } from "lucide-react";
import { api } from "../apiClient";
import TimeText, { DayText } from "../components/TimeText";
import { useAuth } from "../context/AuthContext";
import Composer from "../components/Composer";
import Featured from "../components/Featured";
import MostLoved from "../components/MostLoved";
import PostCard from "../components/PostCard";
import HymnsPage from "../components/HymnsPage";
import PrayerPanel from "../components/PrayerPanel";
import MessagePage from "../components/VideosPage";
import SponsorOverlay from "../components/SponsorOverlay";
import useLivePoll from "../hooks/useLivePoll";
import { usePlaylist } from "../components/SharedPlayer";
import { queueItems } from "../../play-queue.js";
import EmptyState from "../components/EmptyState";
import { CalendarDays, MessageCircle } from "lucide-react";
import { showAppNotice } from "../appNotice.js";

export default function CommunityPage() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const requestedTab = searchParams.get("tab") === "Videos" ? "Message" : searchParams.get("tab");
  const tabs = ["Posts", "Popular", "Events", "Prayer", "Hymns", "Message"];
  const [activeTab, setActiveTab] = useState(tabs.includes(requestedTab) ? requestedTab : "Posts");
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

  usePlaylist("posts", queueItems(posts, "posts"));

  useEffect(() => {
    if (tabs.includes(requestedTab)) setActiveTab(requestedTab);
  }, [requestedTab]);

  const atTop = () => window.scrollY < 80;

  const loadPosts = async (before) => {
    setLoading(true);
    try {
      const data = activeTab === "Popular"
        ? await api("/api/posts/popular")
        : await api(`/api/posts?limit=10${before ? `&before=${encodeURIComponent(before)}` : ""}`, { action: Boolean(before) });
      setPosts((current) => (before ? [...current, ...data.posts] : data.posts));
      setNextBefore(data.next_before);
      if (!before) sinceRef.current = data.server_now || new Date().toISOString();
    } catch {
      // The posts already on screen stay as they are.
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
  }, [user, activeTab]);

  useEffect(() => {
    const onScroll = () => setShowTop(window.scrollY > 240);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useLivePoll(async () => {
    if (activeTab === "Posts") {
      const ids = postsRef.current.map((post) => post.id).join(",");
      const data = await api(`/api/posts?limit=10&since=${encodeURIComponent(sinceRef.current)}${ids ? `&ids=${encodeURIComponent(ids)}` : ""}`, { retry: false });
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
      const data = await api(`/api/events?since=${encodeURIComponent(eventSince.current)}`, { retry: false });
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
      showAppNotice(error.message);
    } finally {
      setSendingPrayer(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-[960px]">
      <div
        className="flex items-center gap-2 overflow-x-auto px-4 pt-3"
        onKeyDown={(event) => {
          const order = ["Posts", "Popular", "Events", "Prayer", "Hymns", "Message"];
          const index = order.indexOf(activeTab);
          let next = null;
          if (event.key === "ArrowRight") next = (index + 1) % order.length;
          if (event.key === "ArrowLeft") next = (index - 1 + order.length) % order.length;
          if (event.key === "Home") next = 0;
          if (event.key === "End") next = order.length - 1;
          if (next === null) return;
          event.preventDefault();
          setActiveTab(order[next]);
          document.getElementById(`community-tab-${order[next]}`)?.focus();
        }}
      >
        <div
          className="tab-row !px-0 !pt-0"
          role="tablist"
          aria-label="Community"
          onKeyDown={(event) => {
            const order = ["Posts", "Popular", "Events", "Prayer", "Hymns", "Message"];
            const index = order.indexOf(activeTab);
            let next = null;
            if (event.key === "ArrowRight") next = (index + 1) % order.length;
            if (event.key === "ArrowLeft") next = (index - 1 + order.length) % order.length;
            if (event.key === "Home") next = 0;
            if (event.key === "End") next = order.length - 1;
            if (next === null) return;
            event.preventDefault();
            setActiveTab(order[next]);
            document.getElementById(`community-tab-${order[next]}`)?.focus();
          }}
        >
          {["Posts", "Events", "Prayer", "Hymns", "Message"].map((tab) => (
            <button
              key={tab}
              id={`community-tab-${tab}`}
              type="button"
              role="tab"
              aria-selected={activeTab === tab}
              aria-controls={`community-panel-${tab}`}
              tabIndex={activeTab === tab ? 0 : -1}
              onClick={() => setActiveTab(tab)}
              className="tab-pill"
              style={{ order: tab === "Posts" ? 1 : 3 }}
            >
              {tab}
            </button>
          ))}
        </div>
        <button
          id="community-tab-Popular"
          type="button"
          role="tab"
          aria-selected={activeTab === "Popular"}
          aria-controls="community-panel-Popular"
          tabIndex={activeTab === "Popular" ? 0 : -1}
          onClick={() => setActiveTab("Popular")}
          className="tab-pill shrink-0"
        >
          Popular
        </button>
      </div>

      <div role="tabpanel" id={`community-panel-${activeTab}`} aria-labelledby={`community-tab-${activeTab}`}>
      {(activeTab === "Posts" || activeTab === "Popular") && activeTab === "Posts" && <MostLoved place="community" className="px-4 pb-3" />}

      {activeTab === "Posts" && pending.length > 0 && (
        <div className="px-4">
          <button type="button" className="btn-primary mb-3 w-full" onClick={revealPending}>New posts</button>
        </div>
      )}

      {(activeTab === "Posts" || activeTab === "Popular") && (
        <div className="community-feed grid gap-4 px-4 lg:grid-cols-[minmax(0,1fr)_280px]">
          <div className="space-y-3">
            <div className="lg:hidden">
              <Featured />
            </div>
            {loading && posts.length === 0 && <div className="skeleton h-32" />}
            {posts.map((post) => (
              <PostCard key={post.id} post={post} onChange={() => loadPosts()} />
            ))}
            {!loading && posts.length === 0 && <EmptyState icon={MessageCircle} line="No posts yet. Be the first to share a kind word." />}
            {activeTab === "Posts" && nextBefore && (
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
              <p className="mt-2 text-xs text-[var(--muted)]">{event.starts_at ? <DayText value={event.starts_at} /> : <TimeText value={event.created_at} />}</p>
            </Link>
          ))}
          {events.length === 0 && <EmptyState icon={CalendarDays} line="No events yet. Check back soon for the next gathering." />}
        </div>
      )}

      {activeTab === "Prayer" && <PrayerPanel />}

      {activeTab === "Hymns" && <HymnsPage />}
      {activeTab === "Message" && <MessagePage />}
      {user && activeTab === "Posts" && <SponsorOverlay placement="community" />}
      {user && activeTab === "Message" && <SponsorOverlay placement="videos" />}
      </div>

      {showTop && (
        <button type="button" className="back-to-top" aria-label="Back to top" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}>
          <ArrowUp size={20} />
        </button>
      )}
    </div>
  );
}
