import React, { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Download, Eye, Flag, Heart, MessageCircle, Share2, Trash2, Ban } from "lucide-react";
import { activityLabel, compactCount } from "../compactCount.js";
import { api } from "../apiClient";
import TimeText from "./TimeText";
import { LinkedText } from "./VerseSheet";
import { publicShareUrl } from "../publicUrl";
import { useAuth } from "../context/AuthContext";
import { downloadMedia } from "../download";
import Avatar from "./Avatar";
import { PremiumBadge } from "./Premium";
import AmenIcon from "./AmenIcon";
import AuthMedia, { openAuthFile } from "./AuthMedia";
import { MediaBlock } from "./SharedPlayer";
import YouTubePlayer from "./YouTubePlayer";
import { askAppConfirm, showAppNotice } from "../appNotice.js";

export default function PostCard({ post, onChange, listId = "posts", autoPlay = false }) {
  const { user, isMaster, config } = useAuth();
  const showCounts = config?.show_activity_counts !== false;
  const isAdmin = isMaster;
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [local, setLocal] = useState(post);
  const [replyOpen, setReplyOpen] = useState(false);
  const [replies, setReplies] = useState([]);
  const [replyBody, setReplyBody] = useState("");
  const [sending, setSending] = useState(false);
  const [amenPeople, setAmenPeople] = useState(null);
  const [activityOpen, setActivityOpen] = useState(false);
  const cardRef = useRef(null);

  useEffect(() => {
    setLocal(post);
  }, [post]);

  useEffect(() => {
    if (!user || typeof IntersectionObserver !== "function" || !cardRef.current) return undefined;
    let timer = 0;
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.some((entry) => entry.isIntersecting);
      window.clearTimeout(timer);
      if (!visible) return;
      timer = window.setTimeout(() => {
        api(`/api/posts/${post.id}/view`, { method: "POST", body: {}, retry: false })
          .then((data) => setLocal((current) => ({ ...current, views: data.views })))
          .catch(() => {});
      }, 1000);
    }, { threshold: 0.5 });
    observer.observe(cardRef.current);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
    };
  }, [post.id, user]);

  const loadReplies = async () => {
    const data = await api(`/api/posts/${local.id}`, { action: true });
    setReplies(data.replies || []);
    setLocal((current) => ({ ...current, replies: (data.replies || []).length }));
  };

  const react = async (kind) => {
    if (!user) return showAppNotice("Continue with Google to do that.");
    const optimistic = {
      ...local,
      loves: Number(local.loves || 0) + (kind === "love" ? (local.loved ? -1 : 1) : 0),
      likes: Number(local.likes || 0) + (kind === "like" ? (local.liked ? -1 : 1) : 0),
      loved: kind === "love" ? !local.loved : local.loved,
      liked: kind === "like" ? !local.liked : local.liked,
    };
    setLocal(optimistic);
    try {
      const confirmed = await api("/api/reactions", { method: "POST", body: { target_type: "post", target_id: local.id, kind } });
      if (kind === "love") window.dispatchEvent(new Event("parish-most-loved"));
      setLocal((current) => ({ ...current, ...confirmed }));
      onChange?.();
    } catch (error) {
      setLocal(post);
      showAppNotice(error.message);
    }
  };

  const share = async () => {
    const url = await publicShareUrl(`/post/${local.id}`);
    if (navigator.share) await navigator.share({ title: "CCC Meiran Central Parish", url });
    else {
      await navigator.clipboard.writeText(url);
      showAppNotice("Link copied");
    }
  };

  const report = async () => {
    if (!user) return showAppNotice("Continue with Google to do that.");
    const reason = window.prompt("Why are you reporting this post?");
    if (!reason) return;
    try {
      await api("/api/reports", { method: "POST", body: { target_type: "post", target_id: local.id, reason } });
      showAppNotice("Report sent");
    } catch (error) {
      showAppNotice(error.message);
    }
  };

  const remove = async () => {
    if (!(await askAppConfirm("Delete this post?"))) return;
    setBusy(true);
    try {
      await api(`/api/posts/${local.id}`, { method: "DELETE" });
      window.dispatchEvent(new Event("parish-most-loved"));
      onChange?.();
    } catch (error) {
      showAppNotice(error.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <article ref={cardRef} className="card p-4">
      <div role="link" tabIndex={0} className="flex w-full items-center gap-3 text-left" onClick={() => navigate(`/post/${local.id}`)} onKeyDown={(event) => { if (event.key === "Enter") navigate(`/post/${local.id}`); }}>
        <Avatar name={local.author_name} photo={local.author_photo} largePhoto={local.author_photo_large} premium={local.premium} birthday={local.birthday_today} />
        <div>
          <p className="font-medium">
            {local.author_name}
            <PremiumBadge premium={local.premium} />
            {local.winner_badge && <span className="ml-2 rounded-full px-2 py-0.5 text-xs" style={{ background: local.winner_badge.place === 1 ? "var(--gold)" : local.winner_badge.place === 2 ? "var(--silver)" : "#E7C7A1", color: "var(--blue-900)" }}>{local.winner_badge.label} medal</span>}
            {local.birthday_today && <span className="chip ml-2 rounded-full bg-[var(--blue-100)] px-2 py-0.5 text-xs text-[var(--blue-900)]">🎂 Birthday today</span>}
          </p>
          <TimeText value={local.created_at} />
        </div>
      </div>
      {local.title && <p className="mt-3 font-medium">{local.title}</p>}
      {local.body && <p className="mt-3 whitespace-pre-wrap text-sm"><LinkedText text={local.body} /></p>}
      {local.media_type === "photo" && local.media_url && (
        <AuthMedia src={local.media_url} alt="" className="mt-3 max-h-96 w-full rounded-2xl object-cover" />
      )}
      {(local.media_type === "audio" || local.media_type === "video") && local.media_url && (
        <MediaBlock id={local.id} src={local.media_url} type={local.media_type} poster={local.thumb_url} title={local.title || local.body} listId={listId} />
      )}
      {local.media_type === "document" && local.media_url && (
        <button type="button" className="btn-secondary mt-3" onClick={() => openAuthFile(local.media_url, local.title || "parish-file").catch((error) => showAppNotice(error.message))}>
          Download file
        </button>
      )}
      {local.media_type === "youtube" && local.youtube_id && <YouTubePlayer post={local} listId={listId} autoPlay={autoPlay} />}
      <div className="mt-3 flex flex-wrap items-center gap-1 text-sm text-[var(--blue-700)]">
        <button type="button" aria-label="Love" aria-pressed={Boolean(local.loved)} onClick={() => react("love")} className="inline-flex min-h-11 items-center gap-1 px-2">
          <Heart size={18} className={local.loved ? "fill-[var(--blue-600)]" : ""} /> {local.loves}
        </button>
      </div>
      <div role="group" className="mt-2 flex flex-wrap items-center gap-1 text-sm text-[var(--blue-700)]" aria-label={activityLabel({ amens: local.likes || 0, comments: local.replies || 0, views: local.views || 0 })}>
        <button
          type="button"
          className="inline-flex min-h-11 items-center gap-1 px-2"
          aria-expanded={replyOpen}
          onClick={async () => {
            const next = !replyOpen;
            setReplyOpen(next);
            if (next) await loadReplies().catch((error) => showAppNotice(error.message));
          }}
        >
          <span className="sr-only">Reply</span>
          <MessageCircle size={18} aria-hidden="true" /> Comments{showCounts ? ` ${compactCount(local.replies)}` : ""}
        </button>
        <button type="button" aria-label="Amen" aria-pressed={Boolean(local.liked)} onClick={() => react("like")} className="inline-flex min-h-11 items-center gap-1 px-2">
          <AmenIcon size={18} filled={Boolean(local.liked)} />
        </button>
        <button
          type="button"
          className="inline-flex min-h-11 items-center px-2"
          aria-label={`${local.likes || 0} people said Amen`}
          onClick={async () => {
            const data = await api(`/api/posts/${local.id}/amens`).catch(() => ({ people: [] }));
            setAmenPeople(data.people || []);
          }}
        >
          {showCounts ? compactCount(local.likes) : "Amen"}
        </button>
        <span className="inline-flex min-h-11 items-center gap-1 px-2">
          <Eye size={18} aria-hidden="true" />
          {showCounts ? compactCount(local.views) : "Views"}
        </span>
        <button type="button" onClick={share} className="inline-flex min-h-11 items-center gap-1 px-2">
          <Share2 size={18} aria-hidden="true" /> Share
        </button>
        {user?.uid === local.author_id && (
          <button type="button" className="inline-flex min-h-11 items-center px-2" onClick={() => setActivityOpen((open) => !open)}>
            Post activity
          </button>
        )}
      </div>
      {amenPeople && (
        <div className="mt-2 rounded-xl bg-[var(--blue-50)] p-3" role="dialog" aria-label="People who said Amen">
          {amenPeople.length === 0 && <p className="text-sm">No Amens yet.</p>}
          <ul className="space-y-1 text-sm">{amenPeople.map((name) => <li key={name}>{name}</li>)}</ul>
          <button type="button" className="btn-secondary mt-2" onClick={() => setAmenPeople(null)}>Close</button>
        </div>
      )}
      {activityOpen && (
        <p className="mt-2 text-sm">{activityLabel({ amens: local.likes || 0, comments: local.replies || 0, views: local.views || 0 })}</p>
      )}
      <div className="mt-1 flex flex-wrap items-center gap-1 text-sm text-[var(--blue-700)]">
        {local.can_download && user && (
          <button type="button" aria-label="Download" onClick={() => downloadMedia(local.id).catch((error) => showAppNotice(error.message))} className="inline-flex min-h-11 items-center gap-1 px-2">
            <Download size={18} />
          </button>
        )}
        {user && local.author_id !== user.uid && (
          <button type="button" onClick={async () => {
            if (!(await askAppConfirm("Block this member? You will no longer see their posts or replies."))) return;
            try {
              await api("/api/blocks", { method: "POST", body: { user_id: local.author_id } });
              onChange?.();
            } catch (error) {
              showAppNotice(error.message);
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
      {replyOpen && (
        <div className="mt-3 space-y-2 border-t border-[var(--blue-100)] pt-3">
          {replies.map((reply) => (
            <article key={reply.id} className="rounded-2xl bg-[var(--blue-50)] p-3">
              <div className="flex items-center gap-2">
                <Avatar name={reply.author_name} photo={reply.author_photo} largePhoto={reply.author_photo_large || reply.author_photo} size={32} premium={reply.premium} />
                <p className="text-sm font-medium">{reply.author_name}<PremiumBadge premium={reply.premium} /></p>
              </div>
              <TimeText value={reply.created_at} prefix="Replied" />
              <p className="mt-1 text-sm"><LinkedText text={reply.body} /></p>
            </article>
          ))}
          {replies.length === 0 && <p className="text-sm text-[var(--muted)]">No replies yet.</p>}
          {user && (
            <div>
              <label className="sr-only" htmlFor={`reply-${local.id}`}>Write a reply</label>
              <textarea id={`reply-${local.id}`} value={replyBody} onChange={(event) => setReplyBody(event.target.value)} placeholder="Write a reply" className="min-h-12 w-full rounded-2xl border border-[var(--blue-100)] p-3 text-sm" />
              <button
                type="button"
                disabled={sending}
                className="btn-primary mt-2 w-full"
                onClick={async () => {
                  if (!replyBody.trim() || sending) return;
                  setSending(true);
                  try {
                    const me = await api("/api/me", { action: true });
                    if (!me.terms_accepted) {
                      if (!(await askAppConfirm("Please accept the Terms of Use before replying."))) return;
                      await api("/api/terms", { method: "POST", body: {} });
                    }
                    await api("/api/replies", { method: "POST", body: { post_id: local.id, body: replyBody.trim() } });
                    setReplyBody("");
                    await loadReplies();
                    onChange?.();
                  } catch (error) {
                    showAppNotice(error.message);
                  } finally {
                    setSending(false);
                  }
                }}
              >
                {sending ? "Sending…" : "Reply"}
              </button>
            </div>
          )}
        </div>
      )}
    </article>
  );
}
