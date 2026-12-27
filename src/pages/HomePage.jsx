import React, { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import LoginButton from "../components/LoginButton";
import Featured from "../components/Featured";
import NewsCard from "../components/NewsCard";
import { MediaBlock, usePlaylist } from "../components/SharedPlayer";
import { api } from "../apiClient";
import { useAuth } from "../context/AuthContext";
import useLivePoll from "../hooks/useLivePoll";
import { PremiumHome } from "../components/Premium";

function greetingFor(name) {
  const hour = new Date().getHours();
  const hello = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  return name ? `${hello}, ${name}` : hello;
}

function formatCountdown(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = String(Math.floor(total / 3600)).padStart(2, "0");
  const minutes = String(Math.floor((total % 3600) / 60)).padStart(2, "0");
  const seconds = String(total % 60).padStart(2, "0");
  return `${hours}:${minutes}:${seconds}`;
}

function naira(value) {
  return `₦${Number(value || 0).toLocaleString("en-NG")}`;
}

export default function HomePage() {
  const { user, me, loading } = useAuth();
  const navigate = useNavigate();
  const [home, setHome] = useState(null);
  const [news, setNews] = useState([]);
  const [newsTotal, setNewsTotal] = useState(0);
  const [churchBanner, setChurchBanner] = useState(null);
  const newsSince = useRef(new Date().toISOString());
  const [daily, setDaily] = useState(null);
  const [banner, setBanner] = useState(null);
  const [birthday, setBirthday] = useState(null);
  const [confetti, setConfetti] = useState(false);

  usePlaylist(
    "news",
    news.filter((item) => item.media_type === "audio" || item.media_type === "video").map((item) => ({
      id: `${item.kind}-${item.id}`,
      src: item.media_url,
      type: item.media_type,
      title: item.title,
      listId: "news",
      poster: item.thumb_url,
    }))
  );

  useEffect(() => {
    api("/api/home").then(setHome).catch(() => setHome(null));
    api("/api/news?limit=5").then((data) => {
      setNews(data.items || []);
      setNewsTotal(data.total || 0);
      newsSince.current = data.server_now || new Date().toISOString();
    }).catch(() => {
      setNews([]);
      setNewsTotal(0);
    });
    if (user) {
      api("/daily-commit/status").then(setDaily).catch(() => setDaily(null));
      api("/api/sponsors/banner").then((data) => setBanner(data.sponsor)).catch(() => setBanner(null));
      api("/api/birthdays/today").then((data) => {
        setBirthday(data.birthday_today ? data.greeting : null);
        if (data.birthday_today && !sessionStorage.getItem(`birthday-${data.lagos_date}`)) {
          sessionStorage.setItem(`birthday-${data.lagos_date}`, "1");
          setConfetti(true);
        }
      }).catch(() => setBirthday(null));
    }
  }, [user]);

  useLivePoll(async () => {
    const data = await api(`/api/news?since=${encodeURIComponent(newsSince.current)}`);
    if (data.items?.length) setChurchBanner(data.items[0]);
    newsSince.current = data.server_now || newsSince.current;
  }, true);

  const openChurchItem = (item) => {
    if (!item) return;
    setChurchBanner(null);
    if (item.kind === "event") navigate(`/event/${item.id}`);
    else if (item.kind === "post" || item.kind === "message" || item.kind === "hymn" || item.kind === "video") navigate(`/post/${item.id}`);
    else navigate(`/announcement/${item.id}`);
  };

  const content = home?.content || {};
  const remaining = daily?.next_available_at && daily?.server_now
    ? new Date(daily.next_available_at).getTime() - new Date(daily.server_now).getTime()
    : 0;

  return (
    <div className="mx-auto w-full max-w-[960px] space-y-3 px-4 pb-8 pt-3">
      {!loading && !user && <LoginButton />}
      {churchBanner && (
        <button type="button" className="card w-full p-3 text-left text-sm text-[var(--blue-700)]" onClick={() => openChurchItem(churchBanner)}>
          New from the church
        </button>
      )}
      {confetti && <div className="confetti pointer-events-none fixed inset-0 z-40" aria-hidden="true" />}
      {birthday && (
        <section className="card bg-[var(--blue-100)] p-4">
          <p className="font-medium">Happy birthday, {birthday.first_name}</p>
          {birthday.verse_text && <p className="scripture mt-1 text-sm">{birthday.verse_text}</p>}
          {birthday.verse_reference && <p className="text-xs text-[var(--blue-700)]">{birthday.verse_reference}</p>}
        </section>
      )}

      <section className="card p-4">
        <p className="text-sm font-medium text-[var(--blue-700)]">{greetingFor(me?.display_name || user?.displayName)}</p>
        <p className="scripture mt-2 text-sm">“I was glad when they said unto me, Let us go into the house of the Lord.”</p>
        <p className="text-xs text-[var(--blue-700)]">Psalm 122:1</p>
        <div className="mt-3 flex items-center justify-between gap-3">
          <p className="text-sm">Streak: {daily?.streak_current ?? 0}</p>
          <Link to="/daily" className="btn-primary">{daily?.can_commit === false ? formatCountdown(remaining) : "Daily Commit"}</Link>
        </div>
      </section>

      <PremiumHome />

      <div className="grid grid-cols-4 gap-2">
        <Link to="/donate" className="card flex min-h-11 items-center justify-center text-sm text-[var(--blue-700)]">Give</Link>
        <Link to="/community?tab=Hymns" className="card flex min-h-11 items-center justify-center text-sm text-[var(--blue-700)]">Hymns</Link>
        <Link to="/game" className="card flex min-h-11 items-center justify-center text-sm text-[var(--blue-700)]">Game</Link>
        <Link to="/community?tab=Prayer" className="card flex min-h-11 items-center justify-center text-sm text-[var(--blue-700)]">Prayer</Link>
      </div>

      <div className="flex snap-x gap-3 overflow-x-auto pb-1">
        <div className="min-w-[85%] snap-start"><Featured /></div>
      </div>

      <section className="space-y-2">
        <h2 className="font-semibold text-[var(--blue-700)]">News feed</h2>
        {news.map((item) => <NewsCard key={`${item.kind}-${item.id}`} item={item} />)}
        {news.length === 0 && <p className="card p-6 text-center text-sm text-[var(--muted)]">No news yet.</p>}
        {newsTotal > 5 && <Link to="/news" className="btn-secondary w-full">See more</Link>}
      </section>

      {home?.hymn && (
        <section className="card p-4">
          <p className="text-xs font-semibold text-[var(--blue-700)]">Hymn of the Day</p>
          <p className="font-medium">{home.hymn.title}</p>
          {(home.hymn.media_type === "audio" || home.hymn.media_type === "video") && home.hymn.media_url && (
            <MediaBlock id={home.hymn.id} src={home.hymn.media_url} type={home.hymn.media_type} title={home.hymn.title} listId="home-hymn" />
          )}
        </section>
      )}

      {content.prayer_text && (
        <section className="card p-4">
          <p className="text-xs font-semibold text-[var(--blue-700)]">Prayer of the Day</p>
          <p className="scripture mt-1 text-sm">{content.prayer_text}</p>
        </section>
      )}

      {content.memory_text && (
        <Link to="/game" className="card block p-4">
          <p className="text-xs font-semibold text-[var(--blue-700)]">Memory Verse of the Week</p>
          <p className="scripture mt-1 text-sm">{content.memory_text}</p>
          <p className="text-xs text-[var(--blue-700)]">{content.memory_reference}</p>
        </Link>
      )}

      {home?.fund && (
        <section className="card p-4">
          <p className="text-xs font-semibold text-[var(--blue-700)]">Hosting and Media Fund</p>
          <p className="font-medium">{home.fund.title}</p>
          <p className="mt-1 text-sm text-[var(--muted)]">{naira(home.fund.raised)} of {naira(home.fund.target)} · {home.fund.percent}%</p>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--blue-100)]">
            <div className="h-full bg-[var(--blue-700)]" style={{ width: `${home.fund.percent}%` }} />
          </div>
          {home.fund.goal_reached && <p className="mt-2 text-sm text-[var(--blue-700)]">Goal reached</p>}
        </section>
      )}

      {banner && (
        <a href={banner.link_url || "#"} target="_blank" rel="noreferrer" className="card flex items-center gap-3 p-3" onClick={() => api("/api/sponsors/click", { method: "POST", body: { id: banner.id } }).catch(() => {})}>
          <span className="text-xs font-semibold text-[var(--blue-700)]">Sponsored</span>
          <span className="truncate text-sm">{banner.title}</span>
        </a>
      )}

      {home?.celebrants?.length > 0 && (
        <section className="card p-4">
          <p className="text-xs font-semibold text-[var(--blue-700)]">Celebrants of the Day</p>
          <p className="mt-1 text-sm">{home.celebrants.map((person) => person.first_name).join(", ")}</p>
        </section>
      )}

      {(content.address || content.service_times) && (
        <section className="card p-4">
          <p className="text-xs font-semibold text-[var(--blue-700)]">Visit us</p>
          {content.watchword && <p className="scripture mt-1 text-sm">{content.watchword}</p>}
          {content.address && <p className="mt-1 text-sm text-[var(--muted)]">{content.address}</p>}
          {content.service_times && <p className="mt-1 text-sm">{content.service_times}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {content.directions_url && <a className="btn-secondary" href={content.directions_url} target="_blank" rel="noreferrer">Directions</a>}
          </div>
        </section>
      )}
    </div>
  );
}
