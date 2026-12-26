import React, { useEffect, useRef, useState } from "react";
import { api } from "../apiClient";
import { useAuth } from "../context/AuthContext";
import { highlightParts, queryReady } from "../../hymn-search.js";
import { createSearchQueue } from "../../search-queue.js";
import { contentTypeFor, fileProblem, kindFromFile, loadUploadConfig, uploadFile } from "../media";
import PostCard from "./PostCard";
import MostLoved from "./MostLoved";
import YouTubeLinkForm from "./YouTubeLinkForm";
import YouTubePlayer from "./YouTubePlayer";
import { MediaBlock, usePlaylist } from "./SharedPlayer";

function Highlight({ text, query }) {
  return (
    <span>
      {highlightParts(text, query).map((part, index) => (
        part.match ? <mark key={index}>{part.text}</mark> : <span key={index}>{part.text}</span>
      ))}
    </span>
  );
}

export default function HymnsPage() {
  const { can, user } = useAuth();
  const isAdmin = can("hymns");
  const [posts, setPosts] = useState([]);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [hymnNumber, setHymnNumber] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadMessage, setUploadMessage] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [searched, setSearched] = useState(false);
  const [announce, setAnnounce] = useState("");
  const queue = useRef(createSearchQueue());
  const abortRef = useRef(null);

  const load = () => api("/api/posts?category=hymn&limit=20").then((data) => setPosts(data.posts || [])).catch(() => setPosts([]));

  const playable = (searched ? results : posts)
    .filter((post) => post.media_type === "audio" || post.media_type === "video")
    .map((post) => ({
      id: post.id,
      src: post.media_url,
      type: post.media_type,
      title: post.title || post.body,
      listId: searched ? "hymn-search" : "hymns",
      poster: post.thumb_url,
    }));

  usePlaylist(searched ? "hymn-search" : "hymns", playable);

  useEffect(() => {
    load();
    loadUploadConfig().then((config) => setUploadMessage(config.uploads_enabled ? "" : config.upload_message)).catch(() => {});
  }, []);

  useEffect(() => {
    if (!user) return undefined;
    if (!queryReady(query)) {
      queue.current.next();
      abortRef.current?.abort();
      setSearched(false);
      setResults([]);
      setAnnounce("");
      return undefined;
    }
    const timer = setTimeout(() => {
      const id = queue.current.next();
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      api(`/api/hymns/search?q=${encodeURIComponent(query)}`, { signal: controller.signal })
        .then((data) => {
          if (!queue.current.accept(id)) return;
          setResults(data.hymns || []);
          setSearched(true);
          setAnnounce(`${data.count || 0} songs found`);
        })
        .catch((error) => {
          if (error.name === "AbortError" || !queue.current.accept(id)) return;
          setAnnounce("Could not search songs");
        });
    }, 200);
    return () => clearTimeout(timer);
  }, [query, user]);

  const uploadHymn = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !isAdmin || uploading) return;
    if (!title.trim()) return alert("Title is required");
    const kind = kindFromFile(file);
    if (!kind) return alert("This file type is not allowed for safety.");
    const problem = fileProblem(file, kind);
    if (problem) return alert(problem);
    setUploading(true);
    try {
      const url = await uploadFile(file, kind);
      await api("/api/hymns", {
        method: "POST",
        body: {
          title: title.trim(),
          body: description.trim(),
          hymn_number: hymnNumber.trim(),
          media_url: url,
          media_type: kind,
          content_type: contentTypeFor(file, kind),
        },
      });
      setTitle("");
      setDescription("");
      setHymnNumber("");
      await load();
    } catch (error) {
      alert(error.message);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-3 px-4 pb-24">
      <h2 className="font-bold text-[var(--blue-700)]">Hymns</h2>
      <MostLoved place="hymns" />
      {user && (
        <div>
          <label htmlFor="hymn-search" className="block text-sm font-medium">Search songs</label>
          <input
            id="hymn-search"
            type="search"
            aria-label="Search songs"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="mt-1 min-h-11 w-full rounded-xl border px-3 text-sm"
            style={{ minHeight: 44 }}
            autoComplete="off"
          />
          {!queryReady(query) && <p className="mt-1 text-sm text-[var(--muted)]">Type at least 3 letters</p>}
          <p className="sr-only" aria-live="polite">{announce}</p>
        </div>
      )}
      {isAdmin && (
        <div className="card space-y-2 p-4">
          <label htmlFor="hymn-title" className="block text-sm font-medium">Title</label>
          <input id="hymn-title" value={title} onChange={(event) => setTitle(event.target.value)} className="min-h-11 w-full rounded-xl border px-3 text-sm" />
          <label htmlFor="hymn-number" className="block text-sm font-medium">Hymn number (optional)</label>
          <input id="hymn-number" value={hymnNumber} onChange={(event) => setHymnNumber(event.target.value)} className="min-h-11 w-full rounded-xl border px-3 text-sm" inputMode="numeric" />
          <label htmlFor="hymn-description" className="block text-sm font-medium">Description (optional)</label>
          <textarea id="hymn-description" value={description} onChange={(event) => setDescription(event.target.value)} className="min-h-20 w-full rounded-xl border p-3 text-sm" />
          {uploadMessage ? (
            <p className="text-sm text-[var(--muted)]">{uploadMessage}</p>
          ) : (
            <label className="btn-primary block w-full cursor-pointer text-center">
              {uploading ? "Uploading..." : "Attach file"}
              <input type="file" accept=".jpg,.jpeg,.png,.gif,.webp,.heic,.mp3,.m4a,.aac,.wav,.ogg,.opus,.mp4,.mov,.webm,.3gp,.pdf,.txt,.csv,.docx,.xlsx,.pptx" onChange={uploadHymn} className="hidden" />
            </label>
          )}
          <YouTubeLinkForm
            endpoint="/api/hymns"
            title={title}
            description={description}
            hymnNumber={hymnNumber}
            onPosted={async () => {
              setTitle("");
              setDescription("");
              setHymnNumber("");
              await load();
            }}
          />
        </div>
      )}
      {searched && results.length === 0 && <p className="card p-6 text-center text-sm text-[var(--muted)]">No songs found</p>}
      {searched && results.map((hymn) => (
        <article key={hymn.id} className="card p-4">
          <p className="font-medium"><Highlight text={hymn.title} query={query} /></p>
          {hymn.hymn_number && <p className="text-sm text-[var(--muted)]">Hymn <Highlight text={hymn.hymn_number} query={query} /></p>}
          {hymn.body && <p className="mt-1 text-sm"><Highlight text={hymn.body} query={query} /></p>}
          {hymn.media_type === "youtube" && hymn.youtube_id && <YouTubePlayer post={hymn} />}
          {(hymn.media_type === "audio" || hymn.media_type === "video") && hymn.media_url && (
            <MediaBlock id={hymn.id} src={hymn.media_url} type={hymn.media_type} poster={hymn.thumb_url} title={hymn.title} listId="hymn-search" />
          )}
        </article>
      ))}
      {!searched && posts.map((post) => (
        <PostCard key={post.id} post={post} listId="hymns" onChange={() => load()} />
      ))}
      {!searched && posts.length === 0 && <p className="card p-6 text-center text-sm text-[var(--muted)]">No hymns yet.</p>}
    </div>
  );
}
