import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Heart, MessageCircle, Share2, Flag, Download } from "lucide-react";
import AmenIcon from "./AmenIcon";
import { downloadMedia } from "../download";
import { api } from "../apiClient";
import { useAuth } from "../context/AuthContext";
import { loadUploadConfig, uploadFile, capturePoster } from "../media";

function VideoSlide({ post, active, dataSaver, onReply, user }) {
  const videoRef = useRef(null);
  const [muted, setMuted] = useState(true);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || post.media_type === "youtube") return;
    if (active && !dataSaver) {
      video.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
    } else {
      video.pause();
      setPlaying(false);
    }
  }, [active, dataSaver, post.media_type]);

  const toggle = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.muted = false;
      setMuted(false);
      video.play();
      setPlaying(true);
    } else if (muted) {
      video.muted = false;
      setMuted(false);
    } else {
      video.pause();
      setPlaying(false);
    }
  };

  return (
    <section className="relative h-full">
      <div className="relative mx-auto h-full w-full max-w-[420px] bg-black">
        {post.media_type === "youtube" ? (
          active ? (
            <iframe
              title={post.body || "Parish video"}
              className="h-full w-full"
              src={`https://www.youtube.com/embed/${post.youtube_id}?autoplay=${dataSaver ? 0 : 1}&mute=1&playsinline=1`}
              allow="autoplay; encrypted-media; picture-in-picture"
              allowFullScreen
            />
          ) : (
            <img src={`https://i.ytimg.com/vi/${post.youtube_id}/hqdefault.jpg`} alt="" className="h-full w-full object-cover" />
          )
        ) : (
          <video
            ref={videoRef}
            src={post.media_url}
            poster={post.thumb_url || "/poster-blue.svg"}
            className="h-full w-full object-cover"
            playsInline
            muted={muted}
            loop
            preload={active ? "auto" : "metadata"}
            onClick={toggle}
          />
        )}
        {!playing && post.media_type !== "youtube" && (
          <button type="button" onClick={toggle} className="absolute inset-0 m-auto h-14 w-14 rounded-full bg-[var(--blue-700)] text-white">Play</button>
        )}
        <div className="absolute bottom-6 left-4 right-16 text-white">
          <p className="font-medium">{post.author_name}</p>
          <p className="text-sm">{post.body}</p>
        </div>
        <div className="absolute bottom-24 right-3 flex flex-col gap-3 text-white">
          <Link to={`/post/${post.id}`} aria-label="Love" className="flex min-h-11 min-w-11 flex-col items-center text-xs"><Heart size={22} />{post.loves}</Link>
          <Link to={`/post/${post.id}`} aria-label="Amen" className="flex min-h-11 min-w-11 flex-col items-center text-xs"><AmenIcon size={22} />{post.likes}</Link>
          <button type="button" onClick={() => onReply(post)} className="flex min-h-11 min-w-11 flex-col items-center text-xs"><MessageCircle size={22} />Reply</button>
          <button type="button" onClick={() => navigator.share?.({ url: `${location.origin}/post/${post.id}` }) || navigator.clipboard.writeText(`${location.origin}/post/${post.id}`)} className="flex min-h-11 min-w-11 flex-col items-center text-xs"><Share2 size={22} />Share</button>
          {user && post.can_download && (
            <button type="button" aria-label="Download" onClick={() => downloadMedia(post.id).catch((error) => alert(error.message))} className="flex min-h-11 min-w-11 flex-col items-center text-xs"><Download size={22} />Save</button>
          )}
          {post.can_report && (
            <button type="button" onClick={() => {
              const reason = window.prompt("Why are you reporting this video?");
              if (reason) api("/api/reports", { method: "POST", body: { target_type: "post", target_id: post.id, reason } }).catch((error) => alert(error.message));
            }} className="flex min-h-11 min-w-11 flex-col items-center text-xs"><Flag size={22} />Report</button>
          )}
        </div>
      </div>
    </section>
  );
}

export default function VideosPage() {
  const { can, user } = useAuth();
  const isAdmin = can("videos");
  const [posts, setPosts] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [replyPost, setReplyPost] = useState(null);
  const [replyBody, setReplyBody] = useState("");
  const [sending, setSending] = useState(false);
  const [youtube, setYoutube] = useState("");
  const [caption, setCaption] = useState("");
  const [busy, setBusy] = useState(false);
  const [uploadMessage, setUploadMessage] = useState("");
  const scroller = useRef(null);
  const dataSaver = typeof navigator !== "undefined" && (navigator.connection?.saveData || false);

  const load = () => api("/api/posts?category=video&limit=20").then((data) => {
    setPosts(data.posts);
    setActiveId((current) => current || data.posts[0]?.id || null);
  });

  useEffect(() => {
    load().catch(() => setPosts([]));
    loadUploadConfig().then((config) => setUploadMessage(config.uploads_enabled ? "" : config.upload_message)).catch(() => {});
  }, []);

  useEffect(() => {
    const root = scroller.current;
    if (!root) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((entry) => entry.isIntersecting && entry.intersectionRatio >= 0.6);
        if (visible[0]) setActiveId(visible[0].target.getAttribute("data-id"));
      },
      { root, threshold: [0.6] }
    );
    root.querySelectorAll("[data-id]").forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, [posts]);

  useEffect(() => {
    const onKey = (event) => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      const index = posts.findIndex((post) => post.id === activeId);
      const next = event.key === "ArrowDown" ? index + 1 : index - 1;
      if (next < 0 || next >= posts.length) return;
      scroller.current?.children[next]?.scrollIntoView({ behavior: "smooth" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [posts, activeId]);

  const addYoutube = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await api("/api/videos", { method: "POST", body: { youtube_url: youtube, body: caption } });
      setYoutube("");
      setCaption("");
      await load();
    } catch (error) {
      alert(error.message);
    } finally {
      setBusy(false);
    }
  };

  const addFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || busy) return;
    if (file.size > 50 * 1024 * 1024) return alert("Videos can be at most 50 MB");
    setBusy(true);
    try {
      const mediaUrl = await uploadFile(file, "video");
      const poster = await capturePoster(file);
      let thumbUrl = "";
      if (poster) {
        const posterFile = new File([poster], "poster.jpg", { type: "image/jpeg" });
        thumbUrl = await uploadFile(posterFile, "photo");
      }
      await api("/api/videos", { method: "POST", body: { media_url: mediaUrl, thumb_url: thumbUrl, body: caption } });
      await load();
    } catch (error) {
      alert(error.message);
    } finally {
      setBusy(false);
    }
  };

  const sendReply = async () => {
    if (!user || sending || !replyBody.trim()) return;
    setSending(true);
    try {
      await api("/api/replies", { method: "POST", body: { post_id: replyPost.id, body: replyBody.trim() } });
      setReplyBody("");
      setReplyPost(null);
    } catch (error) {
      alert(error.message);
    } finally {
      setSending(false);
    }
  };

  const move = (direction) => {
    const index = posts.findIndex((post) => post.id === activeId);
    const next = index + direction;
    if (next < 0 || next >= posts.length) return;
    scroller.current?.children[next]?.scrollIntoView({ behavior: "smooth" });
  };

  return (
    <div className="relative">
      {isAdmin && (
        <div className="card mx-4 mb-3 space-y-2 p-4">
          <p className="font-medium">Add video</p>
          <input value={caption} onChange={(event) => setCaption(event.target.value)} placeholder="Caption" className="min-h-11 w-full rounded-full border px-4 text-sm" />
          <input value={youtube} onChange={(event) => setYoutube(event.target.value)} placeholder="YouTube link" className="min-h-11 w-full rounded-full border px-4 text-sm" />
          <button type="button" disabled={busy} onClick={addYoutube} className="btn-primary w-full">{busy ? "Saving…" : "Add YouTube video"}</button>
          {uploadMessage ? <p className="text-sm text-[var(--muted)]">{uploadMessage}</p> : (
            <label className="btn-secondary block w-full cursor-pointer text-center">
              Upload video file
              <input type="file" accept="video/mp4,video/webm,video/quicktime,.mp4,.mov,.webm" className="hidden" onChange={addFile} />
            </label>
          )}
        </div>
      )}
      {posts.length === 0 ? (
        <p className="card mx-4 p-6 text-center text-sm text-[var(--muted)]">No videos yet.</p>
      ) : (
        <div className="relative">
          <div ref={scroller} className="video-feed">
            {posts.map((post) => (
              <div key={post.id} data-id={post.id} className="video-slide">
                <VideoSlide post={post} active={post.id === activeId} dataSaver={dataSaver} onReply={setReplyPost} user={user} />
              </div>
            ))}
          </div>
          <div className="pointer-events-none absolute inset-y-0 right-2 hidden flex-col justify-center gap-2 md:flex">
            <button type="button" onClick={() => move(-1)} className="pointer-events-auto min-h-11 rounded-full bg-white px-3 text-sm shadow">Up</button>
            <button type="button" onClick={() => move(1)} className="pointer-events-auto min-h-11 rounded-full bg-white px-3 text-sm shadow">Down</button>
          </div>
        </div>
      )}
      {replyPost && (
        <div className="fixed inset-x-0 bottom-0 z-50 rounded-t-3xl bg-white p-4 shadow-2xl md:left-1/2 md:w-[420px] md:-translate-x-1/2">
          <p className="font-medium">Reply</p>
          <textarea value={replyBody} onChange={(event) => setReplyBody(event.target.value)} className="mt-2 min-h-20 w-full rounded-2xl border p-3 text-sm" />
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={() => setReplyPost(null)} className="btn-secondary flex-1">Close</button>
            <button type="button" disabled={sending} onClick={sendReply} className="btn-primary flex-1">{sending ? "Sending…" : "Send"}</button>
          </div>
        </div>
      )}
    </div>
  );
}
