import React, { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../apiClient";
import TimeText from "../components/TimeText";
import { useAuth } from "../context/AuthContext";
import Avatar from "../components/Avatar";
import { PremiumBadge } from "../components/Premium";
import PostCard from "../components/PostCard";
import { LinkedText } from "../components/VerseSheet";
import { askAppConfirm, showAppNotice } from "../appNotice.js";

export default function PostPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user, isMaster } = useAuth();
  const isAdmin = isMaster;
  const [post, setPost] = useState(null);
  const [replies, setReplies] = useState([]);
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  const load = async () => {
    try {
      const data = await api(`/api/posts/${id}`);
      setPost(data.post);
      setReplies(data.replies);
      setError("");
    } catch (err) {
      setError(err.message);
    }
  };

  useEffect(() => {
    load();
  }, [id, user]);

  const sendReply = async () => {
    if (!user || sending || !body.trim()) return;
    setSending(true);
    try {
      await api("/api/replies", { method: "POST", body: { post_id: id, body: body.trim() } });
      setBody("");
      await load();
    } catch (err) {
      showAppNotice(err.message);
    } finally {
      setSending(false);
    }
  };

  const reactReply = async (reply, kind) => {
    if (!user) return showAppNotice("Continue with Google to do that.");
    setReplies((current) =>
      current.map((item) =>
        item.id === reply.id
          ? {
              ...item,
              loves: item.loves + (kind === "love" ? (item.loved ? -1 : 1) : 0),
              likes: item.likes + (kind === "like" ? (item.liked ? -1 : 1) : 0),
              loved: kind === "love" ? !item.loved : item.loved,
              liked: kind === "like" ? !item.liked : item.liked,
            }
          : item
      )
    );
    try {
      const confirmed = await api("/api/reactions", { method: "POST", body: { target_type: "reply", target_id: reply.id, kind } });
      setReplies((current) => current.map((item) => (item.id === reply.id ? { ...item, ...confirmed } : item)));
    } catch (err) {
      showAppNotice(err.message);
      load();
    }
  };

  const deleteReply = async (reply) => {
    if (!(await askAppConfirm("Delete this reply?"))) return;
    await api(`/api/replies/${reply.id}`, { method: "DELETE" });
    load();
  };

  if (error) return <p className="p-6 text-center text-sm text-[var(--muted)]">{error}</p>;
  if (!post) return <div className="skeleton mx-4 mt-4 h-40" />;

  return (
    <div className="post-page mx-auto w-full max-w-[720px] space-y-3 px-4 pb-8">
      <button type="button" onClick={() => navigate(-1)} className="min-h-11 text-sm text-[var(--blue-700)]">Back</button>
      {post.unavailable ? <p className="card p-4" role="status">This post is unavailable</p> : <PostCard post={post} onChange={load} listId="post-detail" />}
      <div className="space-y-3">
        {replies.map((reply) => (
          <article key={reply.id} className="card p-4">
            <div className="flex items-center gap-3">
              <Avatar name={reply.author_name} photo={reply.author_photo} largePhoto={reply.author_photo_large || reply.author_photo} size={32} premium={reply.premium} />
              <div>
                <p className="text-sm font-medium">{reply.author_name}<PremiumBadge premium={reply.premium} /></p>
                <TimeText value={reply.created_at} prefix="Replied" />
              </div>
            </div>
            <p className="mt-2 text-sm"><LinkedText text={reply.body} /></p>
            <div className="mt-2 flex gap-2 text-sm text-[var(--blue-700)]">
              <button type="button" className="min-h-11 px-2" aria-label="Love" aria-pressed={Boolean(reply.loved)} onClick={() => reactReply(reply, "love")}>Love {reply.loves}</button>
              <button type="button" className="min-h-11 px-2" aria-label="Amen" aria-pressed={Boolean(reply.liked)} onClick={() => reactReply(reply, "like")}>Amen {reply.likes}</button>
              {(user?.uid === reply.author_id || isAdmin) && (
                <button type="button" className="min-h-11 px-2 text-[var(--danger)]" onClick={() => deleteReply(reply)}>Delete</button>
              )}
              {user && reply.author_id !== user.uid && (
                <button type="button" className="min-h-11 px-2" onClick={async () => {
                  if (!(await askAppConfirm("Block this member?"))) return;
                  await api("/api/blocks", { method: "POST", body: { user_id: reply.author_id } });
                  load();
                }}>Block</button>
              )}
              {reply.can_report && user && (
                <button type="button" className="min-h-11 px-2" onClick={async () => {
                  const reason = window.prompt("Why are you reporting this reply?");
                  if (!reason) return;
                  try {
                    await api("/api/reports", { method: "POST", body: { target_type: "reply", target_id: reply.id, reason } });
                  } catch (err) {
                    showAppNotice(err.message);
                  }
                }}>Report</button>
              )}
            </div>
          </article>
        ))}
        {replies.length === 0 && <p className="text-center text-sm text-[var(--muted)]">No replies yet.</p>}
      </div>
      <Link to="/community" className="block text-center text-sm text-[var(--blue-700)]">Back to Community</Link>
      <div className="reply-dock">
        <div className="card p-3">
          <textarea value={body} onChange={(event) => setBody(event.target.value)} placeholder={user ? "Write a reply" : "Continue with Google to reply"} className="min-h-12 w-full rounded-2xl border border-[var(--blue-100)] p-3 text-sm" />
          <button type="button" disabled={!user || sending} onClick={async () => {
            if (!user) return;
            try {
              const me = await api("/api/me", { action: true });
              if (!me.terms_accepted) {
                if (!(await askAppConfirm("Please accept the Terms of Use before replying."))) return;
                await api("/api/terms", { method: "POST", body: {} });
              }
              await sendReply();
            } catch (err) {
              showAppNotice(err.message);
            }
          }} className="btn-primary mt-2 w-full">
            {sending ? "Sending…" : "Reply"}
          </button>
        </div>
      </div>
    </div>
  );
}
