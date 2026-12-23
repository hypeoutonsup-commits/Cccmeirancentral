import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Download, Flag, Heart, MessageCircle, Share2, Trash2, Ban } from "lucide-react";
import { api, timeLabel } from "../apiClient";
import { useAuth } from "../context/AuthContext";
import { downloadMedia } from "../download";
import Avatar from "./Avatar";
import AmenIcon from "./AmenIcon";

export default function PostCard({ post, onChange }) {
  const { user, isMaster } = useAuth();
  const isAdmin = isMaster;
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [local, setLocal] = useState(post);

  const react = async (kind) => {
    if (!user) return alert("Please login");
    const optimistic = {
      ...local,
      loves: local.loves + (kind === "love" ? (local.loved ? -1 : 1) : 0),
      likes: local.likes + (kind === "like" ? (local.liked ? -1 : 1) : 0),
      loved: kind === "love" ? !local.loved : local.loved,
      liked: kind === "like" ? !local.liked : local.liked,
    };
    setLocal(optimistic);
    try {
      const confirmed = await api("/api/reactions", { method: "POST", body: { target_type: "post", target_id: local.id, kind } });
      setLocal((current) => ({ ...current, ...confirmed }));
      onChange?.();
    } catch (error) {
      setLocal(post);
      alert(error.message);
    }
  };

  const share = async () => {
    const url = `${window.location.origin}/post/${local.id}`;
    if (navigator.share) await navigator.share({ title: "CCC Meiran Central Parish", url });
    else {
      await navigator.clipboard.writeText(url);
      alert("Link copied");
    }
  };

  const report = async () => {
    if (!user) return alert("Please login");
    const reason = window.prompt("Why are you reporting this post?");
    if (!reason) return;
    try {
      await api("/api/reports", { method: "POST", body: { target_type: "post", target_id: local.id, reason } });
      alert("Report sent");
    } catch (error) {
      alert(error.message);
    }
  };

  const remove = async () => {
    if (!window.confirm("Delete this post?")) return;
    setBusy(true);
    try {
      await api(`/api/posts/${local.id}`, { method: "DELETE" });
      onChange?.();
    } catch (error) {
      alert(error.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className="card p-4">
      <button type="button" className="flex w-full items-center gap-3 text-left" onClick={() => navigate(`/post/${local.id}`)}>
        <Avatar name={local.author_name} photo={local.author_photo} premium={local.premium} birthday={local.birthday_today} />
        <div>
          <p className="font-medium">
            {local.author_name}
            {local.premium && <span className="ml-1 text-[var(--gold)]" aria-label="Premium">♛</span>}
            {local.winner_badge && <span className="ml-2 rounded-full px-2 py-0.5 text-xs" style={{ background: local.winner_badge.place === 1 ? "var(--gold)" : local.winner_badge.place === 2 ? "var(--silver)" : "#E7C7A1", color: "var(--blue-900)" }}>{local.winner_badge.label} medal</span>}
            {local.birthday_today && <span className="ml-2 rounded-full bg-[var(--blue-100)] px-2 py-0.5 text-xs text-[var(--blue-900)]">🎂 Birthday today</span>}
          </p>
          <p className="text-xs text-[var(--muted)]">{timeLabel(local.created_at)}</p>
        </div>
      </button>
      {local.body && <p className="mt-3 whitespace-pre-wrap text-sm">{local.body}</p>}
      {local.media_type === "photo" && local.media_url && (
        <Link to={`/post/${local.id}`}>
          <img src={local.media_url} alt="" className="mt-3 max-h-96 w-full rounded-2xl object-cover" />
        </Link>
      )}
      {local.media_type === "audio" && local.media_url && (
        <audio controls src={local.media_url} className="mt-3 w-full" />
      )}
      {(local.media_type === "video" || local.media_type === "youtube") && (
        <Link to={`/post/${local.id}`} className="mt-3 block overflow-hidden rounded-2xl bg-[var(--blue-900)]">
          {local.youtube_id ? (
            <img src={`https://i.ytimg.com/vi/${local.youtube_id}/hqdefault.jpg`} alt="" className="aspect-video w-full object-cover" />
          ) : (
            <video src={local.media_url} poster={local.thumb_url || "/poster-blue.svg"} className="aspect-video w-full" muted preload="metadata" />
          )}
        </Link>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-1 text-sm text-[var(--blue-700)]">
        <button type="button" aria-label="Love" aria-pressed={Boolean(local.loved)} onClick={() => react("love")} className="inline-flex min-h-11 items-center gap-1 px-2">
          <Heart size={18} className={local.loved ? "fill-[var(--blue-600)]" : ""} /> {local.loves}
        </button>
        <button type="button" aria-label="Amen" aria-pressed={Boolean(local.liked)} onClick={() => react("like")} className="inline-flex min-h-11 items-center gap-1 px-2">
          <AmenIcon size={18} filled={Boolean(local.liked)} /> Amen {local.likes}
        </button>
        <Link to={`/post/${local.id}`} className="inline-flex min-h-11 items-center gap-1 px-2">
          <MessageCircle size={18} /> {local.replies}
        </Link>
        <button type="button" onClick={share} className="inline-flex min-h-11 items-center gap-1 px-2">
          <Share2 size={18} /> Share
        </button>
        {local.can_download && user && (
          <button type="button" aria-label="Download" onClick={() => downloadMedia(local.id).catch((error) => alert(error.message))} className="inline-flex min-h-11 items-center gap-1 px-2">
            <Download size={18} />
          </button>
        )}
        {user && local.author_id !== user.uid && (
          <button type="button" onClick={async () => {
            if (!window.confirm("Block this member? You will no longer see their posts or replies.")) return;
            try {
              await api("/api/blocks", { method: "POST", body: { user_id: local.author_id } });
              onChange?.();
            } catch (error) {
              alert(error.message);
            }
          }} className="inline-flex min-h-11 items-center gap-1 px-2">
            <Ban size={18} /> Block
          </button>
        )}
        {local.can_report && (
          <button type="button" onClick={report} className="ml-auto inline-flex min-h-11 items-center gap-1 px-2">
            <Flag size={18} /> Report
          </button>
        )}
        {(user?.uid === local.author_id || isAdmin) && (
          <button type="button" disabled={busy} onClick={remove} className="inline-flex min-h-11 items-center gap-1 px-2 text-[var(--danger)]">
            <Trash2 size={18} /> Delete
          </button>
        )}
      </div>
      {local.status === "hidden" && <p className="mt-2 text-xs text-[var(--muted)]">Hidden from members</p>}
    </article>
  );
}
