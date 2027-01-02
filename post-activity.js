import { getDb } from "./db.js";

function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

export function viewCount(postId) {
  return getDb().prepare("SELECT COUNT(*) AS n FROM post_views WHERE post_id = ?").get(postId).n;
}

export function showActivityCounts() {
  const row = getDb().prepare("SELECT show_activity_counts FROM discovery_settings WHERE id = 1").get();
  return row?.show_activity_counts !== 0;
}

function visiblePost(id) {
  return getDb().prepare("SELECT * FROM posts WHERE id = ? AND status = 'visible'").get(id);
}

export function popularScore(post, now = Date.now()) {
  const amens = getDb().prepare("SELECT COUNT(*) AS n FROM reactions WHERE target_type = 'post' AND target_id = ? AND kind = 'like'").get(post.id).n;
  const comments = getDb().prepare("SELECT COUNT(*) AS n FROM replies WHERE post_id = ? AND status = 'visible'").get(post.id).n;
  const views = viewCount(post.id);
  const hours = Math.max(0, (now - new Date(post.created_at).getTime()) / 36e5);
  return (amens * 2 + comments * 3 + views * 0.1) / (hours + 2);
}

export async function handlePostActivity(req, res, { requireUser, optionalUser, authorHidden, authorRow, serializePost, blockedIds }) {
  const url = new URL(req.url, "http://localhost");
  const path = url.pathname;
  const method = req.method;

  const amenMatch = path.match(/^\/api\/posts\/([^/]+)\/amens$/);
  if (method === "GET" && amenMatch) {
    await optionalUser(req);
    const post = visiblePost(amenMatch[1]);
    if (!post || authorHidden(authorRow(post.author_id), post.created_at)) {
      json(res, 404, { error: "This post is not available." });
      return true;
    }
    const people = getDb()
      .prepare(
        `SELECT users.display_name AS name
         FROM reactions
         JOIN users ON users.id = reactions.user_id
         WHERE reactions.target_type = 'post' AND reactions.target_id = ? AND reactions.kind = 'like'
           AND (users.deleted_at IS NULL OR users.deleted_at = '')
         ORDER BY reactions.created_at DESC`
      )
      .all(post.id)
      .map((row) => row.name || "Member");
    json(res, 200, { people });
    return true;
  }

  const viewMatch = path.match(/^\/api\/posts\/([^/]+)\/view$/);
  if (method === "POST" && viewMatch) {
    const user = await requireUser(req);
    const post = visiblePost(viewMatch[1]);
    if (!post || authorHidden(authorRow(post.author_id), post.created_at)) {
      json(res, 404, { error: "This post is not available." });
      return true;
    }
    getDb()
      .prepare("INSERT OR IGNORE INTO post_views (post_id, user_id, created_at) VALUES (?, ?, ?)")
      .run(post.id, user.id, new Date().toISOString());
    json(res, 200, { views: viewCount(post.id) });
    return true;
  }

  if (method === "GET" && path === "/api/posts/popular") {
    const viewer = await optionalUser(req);
    const since = new Date(Date.now() - 48 * 36e5).toISOString();
    const blocked = blockedIds?.(viewer?.id) || new Set();
    const rows = getDb()
      .prepare("SELECT * FROM posts WHERE status = 'visible' AND created_at >= ?")
      .all(since)
      .filter((row) => {
        const author = authorRow(row.author_id);
        return !blocked.has(row.author_id) && !authorHidden(author, row.created_at) && !author?.suspended_at;
      });
    const ranked = rows
      .map((row) => ({ row, score: popularScore(row) }))
      .sort((a, b) => b.score - a.score || String(b.row.created_at).localeCompare(String(a.row.created_at)))
      .slice(0, 20)
      .map((item) => item.row);
    json(res, 200, { posts: ranked.map((row) => serializePost(row, viewer)), next_before: null, server_now: new Date().toISOString() });
    return true;
  }

  return false;
}
