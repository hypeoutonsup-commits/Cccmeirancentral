import React, { useEffect, useMemo, useRef, useState } from "react";
import { useOnline } from "./OfflineStatus";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Play, Search, X } from "lucide-react";
import { api } from "../apiClient";
import { useAuth } from "../context/AuthContext";
import Avatar from "./Avatar";
import { MediaBlock } from "./SharedPlayer";
import YouTubePost from "./YouTubePost";
import { bibleQueryReady, loadBible, parseBibleReference, searchBible } from "../bible";
import { isOffline } from "../offline/state";
import { INSTALL_MESSAGE, isInstalled } from "../offline/installed";
import { searchSavedContent } from "../offline/content";

const GROUPS = [
  ["bible", "Bible"],
  ["people", "People"],
  ["posts", "Posts"],
  ["hymns", "Hymns"],
  ["messages", "Messages"],
  ["lessons", "Lessons"],
];
const FILTERS = [["all", "All"], ["bible", "Bible"], ["people", "People"], ["hymns", "Hymns"], ["messages", "Messages"], ["lessons", "Lessons"], ["posts", "Posts"]];

function ready(query) {
  return (query.trim().match(/[\p{L}\p{N}]/gu) || []).length >= 3;
}

function Result({ item, group, onOpen }) {
  const [youtubeOpen, setYoutubeOpen] = useState(false);
  if (group === "people") {
    return (
      <li className="border-t border-[var(--blue-100)] first:border-0">
        <Link to={item.link} onClick={onOpen} className="flex min-h-11 items-center gap-3 rounded-xl px-2 py-2">
          <Avatar name={item.display_name} photo={item.photo_url} size={36} />
          <span className="break-words font-medium">{item.display_name}</span>
        </Link>
      </li>
    );
  }
  const media = group === "hymns" || group === "messages";
  return (
    <li className="border-t border-[var(--blue-100)] py-1 first:border-0">
      <Link to={item.link} onClick={onOpen} className="block min-h-11 rounded-xl px-2 py-2">
        <span className="block break-words font-medium">{item.title}</span>
        {item.excerpt && item.excerpt !== item.title && <span className="mt-1 block break-words text-sm global-search-muted">{item.excerpt}</span>}
      </Link>
      {media && (item.media_type === "audio" || item.media_type === "video") && item.media_url && (
        <div className="px-2 pb-2">
          <MediaBlock id={item.id} src={item.media_url} type={item.media_type} poster={item.thumb_url} title={item.title} listId="global-search" />
        </div>
      )}
      {media && item.media_type === "youtube" && item.youtube_id && (
        <div className="px-2 pb-2">
          {youtubeOpen ? (
            <YouTubePost id={item.id} listId="global-search" autoPlay />
          ) : (
            <button type="button" className="btn-primary inline-flex min-h-11 items-center gap-2" aria-label={`Play ${item.title}`} onClick={() => setYoutubeOpen(true)}>
              <Play size={16} aria-hidden="true" /> Play
            </button>
          )}
        </div>
      )}
    </li>
  );
}

export default function GlobalSearch() {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [bible, setBible] = useState(null);
  const [bibleError, setBibleError] = useState("");
  const button = useRef(null);
  const input = useRef(null);
  const panel = useRef(null);
  const root = useRef(null);

  const close = (restore = true) => {
    setOpen(false);
    setQuery("");
    setData(null);
    setFilter("all");
    setError("");
    setLoading(false);
    if (restore) requestAnimationFrame(() => button.current?.focus());
  };

  useEffect(() => {
    if (open) requestAnimationFrame(() => (input.current || panel.current)?.focus());
  }, [open]);

  const previousLocation = useRef(location.key);
  useEffect(() => {
    if (previousLocation.current !== location.key) {
      previousLocation.current = location.key;
      setOpen(false);
      setQuery("");
      setData(null);
      setFilter("all");
      setError("");
    }
  }, [location.key]);

  useEffect(() => {
    if (!open || !user || bible) return undefined;
    let cancelled = false;
    setBibleError("");
    loadBible()
      .then((value) => { if (!cancelled) setBible(value); })
      .catch(() => { if (!cancelled) setBibleError("Could not load the Bible. Close and reopen search to try again."); });
    return () => { cancelled = true; };
  }, [open, user, bible]);

  const online = useOnline();
  useEffect(() => {
    setData(null);
    setError("");
    if (!open || !user || !ready(query)) {
      setLoading(false);
      return undefined;
    }
    if (isOffline()) {
      let cancelledOffline = false;
      setLoading(true);
      searchSavedContent(user.uid, query)
        .then((groups) => {
          if (!cancelledOffline) {
            setData({ groups, offline: true });
            setLoading(false);
          }
        })
        .catch(() => {
          if (!cancelledOffline) {
            setData({ groups: {}, offline: true });
            setLoading(false);
          }
        });
      return () => { cancelledOffline = true; };
    }
    const controller = new AbortController();
    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(() => {
      api(`/api/search?q=${encodeURIComponent(query.trim())}`, { signal: controller.signal })
        .then((result) => {
          if (cancelled) return;
          setData(result);
          setLoading(false);
        })
        .catch((err) => {
          if (cancelled || err.name === "AbortError") return;
          setError(err.message || "Could not search. Try again.");
          setLoading(false);
        });
    }, 300);
    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query, open, user, online]);

  useEffect(() => {
    if (!user) {
      setData(null);
      setQuery("");
    }
  }, [user]);

  const bibleResults = useMemo(
    () => (open && user && bible && ready(query) ? searchBible(bible, query) : []),
    [open, user, bible, query]
  );
  const isReference = parseBibleReference(query).length > 0;
  const groups = isReference ? GROUPS : [...GROUPS.filter(([key]) => key !== "bible"), GROUPS[0]];
  const visible = groups.filter(([key]) => filter === "all" || filter === key);
  const combined = { ...(data?.groups || {}), bible: bibleResults };
  const count = visible.reduce((sum, [key]) => sum + (combined[key]?.length || 0), 0);
  const bibleOnly = filter === "bible";
  const searching = bibleOnly ? Boolean(!bible && !bibleError && ready(query)) : loading;
  const announcement = bibleOnly && bibleError
    ? bibleError
    : error && !bibleOnly
      ? error
      : searching
        ? "Searching"
        : data || (ready(query) && (bible || bibleOnly))
          ? count === 0
            ? "No results"
            : `${count} ${count === 1 ? "result" : "results"}`
          : "";

  const onOpen = () => {
    close(false);
    requestAnimationFrame(() => {
      const main = document.getElementById("main");
      if (main) {
        main.setAttribute("tabindex", "-1");
        main.focus({ preventScroll: true });
      }
      window.scrollTo({ top: 0 });
    });
  };

  return (
    <div
      ref={root}
      className="global-search"
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.stopPropagation();
          close(true);
        }
      }}
    >
      <button
        ref={button}
        type="button"
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white"
        aria-label={open ? "Close search" : "Search"}
        aria-expanded={open}
        aria-controls="global-search-panel"
        onClick={() => (open ? close(true) : setOpen(true))}
      >
        {open ? <X size={20} aria-hidden="true" /> : <Search size={20} aria-hidden="true" />}
      </button>
      {open && (
        <div ref={panel} id="global-search-panel" className="global-search-panel card" tabIndex={-1}>
          {user ? (
            <div role="search" aria-label="Search the parish app">
              <label htmlFor="global-search-input" className="block text-sm font-medium">Search the parish app</label>
              <div className="mt-1 flex gap-2">
                <input
                  ref={input}
                  id="global-search-input"
                  type="search"
                  value={query}
                  maxLength={32}
                  autoComplete="off"
                  aria-describedby="global-search-help"
                  onChange={(event) => setQuery(event.target.value.slice(0, 32))}
                  className="min-h-11 min-w-0 flex-1 rounded-xl border px-3 text-sm"
                  placeholder="People, posts, hymns, Bible, lessons"
                />
                <button type="button" className="btn-secondary min-h-11" onClick={() => close(true)}>Close</button>
              </div>
              <p id="global-search-help" className="mt-1 text-xs global-search-muted">Type at least 3 letters. Maximum 32 characters.</p>
              <div role="group" aria-label="Filter search results" className="mt-3 flex flex-wrap gap-2">
                {FILTERS.map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    aria-label={`Show ${key === "all" ? "all results" : label.toLowerCase()}`}
                    aria-pressed={filter === key}
                    onClick={() => setFilter(key)}
                    className={`global-search-chip min-h-11 rounded-full px-4 text-sm ${filter === key ? "is-active" : ""}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {data?.offline && (
                <p className="mt-3 text-sm global-search-muted">
                  {isInstalled()
                    ? "You are offline. Search covers saved content, the Bible, and saved lessons. People search needs an internet connection."
                    : `You are offline. ${INSTALL_MESSAGE}.`}
                </p>
              )}
              <p className="mt-3 text-sm global-search-muted" role="status" aria-live="polite" aria-atomic="true">{announcement}</p>
              {!bibleOnly && bibleError && <p className="mt-2 text-sm global-search-muted">{bibleError}</p>}
              {ready(query) && (
                <Link
                  to={bibleQueryReady(query) ? `/bible?${new URLSearchParams({ q: query.trim() }).toString()}` : "/bible"}
                  onClick={onOpen}
                  className="mt-2 flex min-h-11 items-center rounded-xl px-2 py-2 font-medium underline"
                >
                  Open Bible
                </Link>
              )}
              {ready(query) && visible.map(([key, label]) => {
                const items = combined[key] || [];
                if (!items.length) return null;
                return (
                  <section key={key} className="mt-3" aria-labelledby={`global-search-${key}`}>
                    <h2 id={`global-search-${key}`} className="px-2 font-semibold">{label}</h2>
                    <ul className="mt-1">
                      {items.map((item) => <Result key={item.id} item={item} group={key} onOpen={onOpen} />)}
                    </ul>
                  </section>
                );
              })}
            </div>
          ) : (
            <div className="space-y-3">
              <p>Please login to search the parish app.</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn-primary" onClick={() => { close(false); navigate("/login"); }}>Login</button>
                <button type="button" className="btn-secondary" onClick={() => close(true)}>Close</button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
