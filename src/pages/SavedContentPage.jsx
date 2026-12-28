import React, { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { timeLabel } from "../apiClient";
import { listData } from "../offline/storage";
import { readReading } from "../offline/content";
import { CELESTIAL_ABOUT_LINKS, CELESTIAL_COURTESY, aboutBlocks } from "../../celestial-about.js";

export const NEEDS_INTERNET = "This needs internet to show correct information";

export function SavedLabel({ time }) {
  if (!time) return <p className="card p-4 text-sm">You are offline. No saved content is available for this page yet.</p>;
  return (
    <p className="rounded-xl bg-[var(--blue-50)] p-3 text-sm text-[var(--blue-900)]" role="status">
      Showing saved content, last updated {timeLabel(time)}
    </p>
  );
}

function hasMedia(item) {
  return ["audio", "video", "youtube"].includes(item?.media_type);
}

function linkFor(type, item) {
  if (type === "document") return `/worldwide/documents/${encodeURIComponent(item.id)}`;
  return `/${type}/${encodeURIComponent(item.id)}`;
}

function SavedItem({ item, type = "post", detail = false }) {
  const [message, setMessage] = useState("");
  const title = item.title || (item.hymn_number ? `Hymn ${item.hymn_number}` : "");
  return (
    <article className="card space-y-2 p-4 break-words">
      {title && (detail ? <h1 className="text-xl font-semibold">{title}</h1> : (
        <h2 className="font-semibold"><Link to={linkFor(type, item)}>{title}</Link></h2>
      ))}
      {(item.author_name || item.created_at || item.starts_at) && (
        <p className="text-xs text-[var(--muted)]">
          {[item.author_name, item.starts_at || timeLabel(item.created_at)].filter(Boolean).join(" · ")}
        </p>
      )}
      {(item.body || item.body_text || item.summary) && (
        <p className="whitespace-pre-wrap text-base leading-7">{item.body_text || item.body || item.summary}</p>
      )}
      {hasMedia(item) && <p className="text-sm text-[var(--muted)]">{NEEDS_INTERNET}</p>}
      {item.source_credit && <p className="text-sm">{item.source_credit}</p>}
      {!detail && type !== "document" && !title && <Link className="inline-flex min-h-11 items-center text-sm underline" to={linkFor(type, item)}>Open</Link>}
      {type === "document" && !detail && <Link className="inline-flex min-h-11 items-center text-sm underline" to={linkFor(type, item)}>Read {item.title}</Link>}
      {type === "post" && (
        <div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-secondary min-h-11" onClick={() => setMessage("Reactions need an internet connection.")}>React</button>
            <button type="button" className="btn-secondary min-h-11" onClick={() => setMessage("Replies need an internet connection.")}>Reply</button>
          </div>
          <p role="status" aria-live="polite" className="mt-1 text-sm">{message}</p>
        </div>
      )}
    </article>
  );
}

async function load(uid, pathname, search) {
  const params = new URLSearchParams(search);
  const opened = async (type) => (await listData((key) => key.startsWith(`reading:${uid}:opened:${type}:`))).map((entry) => entry.value);
  if (pathname === "/community") {
    const requested = params.get("tab");
    const tab = requested === "Videos" ? "Message" : requested || "Posts";
    if (tab === "Prayer") return { title: "Prayer", tab, prayer: true };
    const config = {
      Posts: ["community", "Community", "post"],
      Hymns: ["hymns", "Hymns", "post"],
      Message: ["messages", "Message", "post"],
      Events: ["events", "Events", "event"],
    }[tab] || ["community", "Community", "post"];
    const [feed, title, type] = config;
    const saved = await readReading(uid, `feed:${feed}`);
    const items = [...(saved?.items || [])];
    for (const entry of await opened(type)) {
      const item = entry.item;
      const matches = feed === "hymns" ? item.category === "hymn" : feed === "messages" ? item.category === "video" : true;
      if (matches && !items.some((existing) => String(existing.id) === String(item.id))) items.push(item);
    }
    return { title, tab, type, items, time: saved?.updated_at || (await opened(type))[0]?.updated_at };
  }
  if (pathname === "/news") {
    const saved = await readReading(uid, "feed:news");
    return { title: "News feed", type: "news", items: saved?.items || [], time: saved?.updated_at };
  }
  let match = pathname.match(/^\/(post|announcement|event)\/(.+)$/);
  if (match) {
    const type = match[1];
    const id = decodeURIComponent(match[2]);
    const direct = await readReading(uid, `opened:${type}:${id}`);
    if (direct) return { detail: true, type, item: direct.item, time: direct.updated_at };
    const feeds = await listData((key) => key.startsWith(`reading:${uid}:feed:`));
    for (const feed of feeds) {
      const name = feed.key.split(":").at(-1);
      for (const item of feed.value?.items || []) {
        const itemType = name === "announcements" ? "announcement" : name === "events" ? "event"
          : name === "news" ? (["announcement", "event"].includes(item.kind) ? item.kind : "post") : "post";
        if (itemType === type && String(item.id) === id) return { detail: true, type, item, time: feed.value.updated_at };
      }
    }
    return { title: "Saved content" };
  }
  if (pathname === "/worldwide") return { title: "Celestial", celestial: true };
  if (pathname === "/worldwide/documents") {
    const saved = await readReading(uid, "page:/worldwide/documents");
    return { title: "Documents", type: "document", items: saved?.items || [], time: saved?.updated_at };
  }
  match = pathname.match(/^\/worldwide\/documents\/(.+)$/);
  if (match) {
    const id = decodeURIComponent(match[1]);
    const saved = await readReading(uid, `opened:document:${id}`);
    if (saved) return { detail: true, type: "document", item: saved.item, time: saved.updated_at, pdf: saved.item.kind === "pdf" && !saved.item.body_text };
    const list = await readReading(uid, "page:/worldwide/documents");
    const doc = list?.items?.find((item) => String(item.id) === id);
    return doc ? { detail: true, type: "document", item: doc, time: list.updated_at, pdf: true } : { title: "Document" };
  }
  if (pathname === "/worldwide/about" || pathname.startsWith("/worldwide/about/") || pathname === "/worldwide/facts") {
    const saved = await readReading(uid, `page:${pathname}`);
    const section = CELESTIAL_ABOUT_LINKS.find((item) => item.path === pathname);
    return {
      title: section?.title || (pathname === "/worldwide/facts" ? "Facts You Should Know" : "About Us"),
      time: saved?.updated_at,
      page: saved?.item || null,
      about: pathname !== "/worldwide/facts",
    };
  }
  return { title: "Saved content" };
}

export default function SavedContentPage() {
  const { user } = useAuth();
  const location = useLocation();
  const [data, setData] = useState(null);
  const [message, setMessage] = useState("");
  const pathname = location.pathname.replace(/\/+$/, "") || "/";

  useEffect(() => {
    let cancelled = false;
    setData(null);
    setMessage("");
    if (!user) {
      setData({ title: "Saved content" });
      return undefined;
    }
    load(user.uid, pathname, location.search)
      .then((value) => { if (!cancelled) setData(value); })
      .catch(() => { if (!cancelled) setData({ title: "Saved content" }); });
    return () => { cancelled = true; };
  }, [user, pathname, location.search]);

  if (!data) return <p className="p-6" role="status">Loading</p>;

  return (
    <div className="mx-auto w-full max-w-[720px] space-y-3 px-4 pb-8 pt-3">
      {data.title && <h1 className="text-xl font-semibold text-[var(--blue-900)]">{data.title}</h1>}
      {pathname === "/community" && (
        <nav className="flex flex-wrap gap-2" aria-label="Community sections">
          {["Posts", "Events", "Prayer", "Hymns", "Message"].map((tab) => (
            <Link key={tab} to={`/community?tab=${tab}`} aria-current={data.tab === tab ? "page" : undefined}
              className={`inline-flex min-h-11 items-center rounded-full px-4 text-sm ${data.tab === tab ? "bg-[var(--blue-700)] text-white" : "bg-white text-[var(--blue-900)]"}`}>
              {tab}
            </Link>
          ))}
        </nav>
      )}
      {data.celestial ? (
        <nav className="space-y-2" aria-label="Celestial">
          {[
            ["/worldwide/documents", "Documents"],
            ["/worldwide/facts", "Facts You Should Know"],
            ["/worldwide/constitution", "Constitution lessons"],
            ["/worldwide/order-of-service", "Order of Service lessons"],
            ["/worldwide/about", "About Us"],
          ].map(([to, label]) => <Link key={to} to={to} className="card block min-h-12 p-4">{label}</Link>)}
        </nav>
      ) : data.prayer ? (
        <p className="card p-4">Prayer requests need an internet connection.</p>
      ) : (
        <>
          <SavedLabel time={data.time} />
          {data.time && <p className="text-sm text-[var(--muted)]">Saved content is read-only.</p>}
        </>
      )}
      {data.items?.map((item) => {
        const type = data.type === "news" ? (["announcement", "event"].includes(item.kind) ? item.kind : "post") : data.type;
        return <SavedItem key={`${type}-${item.id}`} item={item} type={type} />;
      })}
      {data.items && data.items.length === 0 && data.time && <p className="card p-4 text-sm">There are no saved items here.</p>}
      {data.detail && (
        <>
          <SavedItem item={data.item} type={data.type} detail />
          {data.pdf && <p className="card p-4 text-sm">{NEEDS_INTERNET}</p>}
          <Link className="btn-secondary inline-flex min-h-11 items-center" to={data.type === "document" ? "/worldwide/documents" : "/community"}>Back</Link>
        </>
      )}
      {data.page && (
        <>
          {data.about && <p className="card p-3 text-sm"><strong>{CELESTIAL_COURTESY}</strong></p>}
          <article className="card space-y-3 p-4 text-base leading-7 break-words">
            {aboutBlocks(data.page.body).map((block, index) => block.type === "heading"
              ? <h2 key={index} className="text-lg font-semibold">{block.text}</h2>
              : <p key={index} className="whitespace-pre-wrap">{block.text}</p>)}
          </article>
          {!data.about && data.page.source_credit && <p className="text-sm">{data.page.source_credit}</p>}
          {pathname === "/worldwide/about" && (
            <nav className="card space-y-2 p-4" aria-label="Learn more">
              {CELESTIAL_ABOUT_LINKS.map((item) => <Link key={item.slug} to={item.path} className="block min-h-11 py-2 underline">{item.title}</Link>)}
            </nav>
          )}
        </>
      )}
      {pathname === "/community" && !data.prayer && (
        <div>
          <button type="button" className="btn-secondary min-h-11" onClick={() => setMessage("Posting needs an internet connection.")}>Create a post</button>
          <p role="status" aria-live="polite" className="mt-1 text-sm">{message}</p>
        </div>
      )}
    </div>
  );
}
