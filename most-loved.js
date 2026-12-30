import { getDb, withTransaction } from "./db.js";

export const PLACES = {
  community: "general",
  hymns: "hymn",
  messages: "video",
};

const DAY = 24 * 60 * 60 * 1000;

export function discoverySettings() {
  return getDb().prepare("SELECT * FROM discovery_settings WHERE id = 1").get();
}

export function placeForCategory(category) {
  return Object.keys(PLACES).find((place) => PLACES[place] === category) || null;
}

function candidates(db, category, now, settings) {
  const since = new Date(now - settings.most_loved_days * DAY).toISOString();
  return db.prepare(
    `SELECT p.id, p.created_at, COUNT(r.id) AS loves
     FROM posts p
     JOIN reactions r ON r.target_type = 'post' AND r.target_id = p.id AND r.kind = 'love'
     LEFT JOIN users u ON u.id = p.author_id
     WHERE p.category = ? AND p.status = 'visible'
       AND (u.suspended_at IS NULL OR u.suspended_at = '')
     GROUP BY p.id
     HAVING COUNT(r.id) >= ?
     ORDER BY loves DESC, p.created_at ASC, p.id ASC`
  ).all(category, settings.most_loved_min).map((row) => ({ ...row, recent: row.created_at >= since }));
}

export function refreshMostLoved(place, now = Date.now()) {
  const category = PLACES[place];
  if (!category) throw Object.assign(new Error("Unknown page"), { status: 400 });
  return withTransaction((db) => {
    const settings = db.prepare("SELECT * FROM discovery_settings WHERE id = 1").get();
    const current = db.prepare("SELECT * FROM most_loved WHERE place = ?").get(place);
    const all = candidates(db, category, now, settings);
    const recent = all.filter((item) => item.recent);
    const holder = current?.holder_id ? all.find((item) => item.id === current.holder_id) : null;
    const taken = current?.taken_at ? Date.parse(current.taken_at) : NaN;
    const expired = Boolean(current?.holder_id) && (!Number.isFinite(taken) || now - taken >= DAY);

    let next = holder || null;
    let restart = false;
    if (expired || !holder) {
      next = recent[0] || null;
      restart = true;
    } else {
      const best = recent[0];
      if (best && best.id !== holder.id && best.loves > holder.loves) {
        next = best;
        restart = true;
      }
    }

    if (restart) {
      if (next) {
        db.prepare(
          `INSERT INTO most_loved (place, holder_id, taken_at) VALUES (?, ?, ?)
           ON CONFLICT(place) DO UPDATE SET holder_id = excluded.holder_id, taken_at = excluded.taken_at`
        ).run(place, next.id, new Date(now).toISOString());
      } else if (current?.holder_id) {
        db.prepare("UPDATE most_loved SET holder_id = NULL, taken_at = NULL WHERE place = ?").run(place);
      }
    }
    const saved = db.prepare("SELECT * FROM most_loved WHERE place = ?").get(place);
    if (!saved?.holder_id) return null;
    return {
      holder_id: saved.holder_id,
      taken_at: saved.taken_at,
      expires_at: new Date(Date.parse(saved.taken_at) + DAY).toISOString(),
      loves: next?.loves || 0,
    };
  });
}

export function refreshMostLovedForPost(postId) {
  if (!postId) return;
  const post = getDb().prepare("SELECT category FROM posts WHERE id = ?").get(String(postId));
  const place = placeForCategory(post?.category);
  if (place) refreshMostLoved(place);
}

export function refreshAllMostLoved() {
  for (const place of Object.keys(PLACES)) refreshMostLoved(place);
}
