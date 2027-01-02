import crypto from "node:crypto";
import { getDb, withTransaction } from "./db.js";
import { gameTypes } from "./game-registry.js";
import { isGameLive } from "./game-items.js";
import { teamsAreLive } from "./teams.js";
import { foldText } from "./hymn-search.js";
import { celestialSections } from "./celestial-sections.js";
import { hasPermission, isMasterUser } from "./permissions.js";
import { lessonAccess, syncConstitutionCourse } from "./courses.js";
import { androidAppUrl } from "./android-link.js";
import { buildKjvWorkbook, KJV_FILE } from "./kjv-export.js";
import { discoverySettings, PLACES, refreshAllMostLoved, refreshMostLoved } from "./most-loved.js";
import { cleanBrandText, DEFAULT_CUP_NAME, DEFAULT_TAGLINE, DEFAULT_TOUR, publicBrand } from "./brand.js";
import { appTextExport } from "./copy-export.js";
import { learnMoreSections, saveLearnMore } from "./learn-more.js";
import {
  isVideoId,
  sameYoutubeChannel,
  subscribeUrl,
  watchUrl,
  youtubeVideoId,
  youtubeChannelUrl,
} from "./youtube-links.js";

const SEARCH_LIMIT = 60;
const SEARCH_WINDOW = 60 * 1000;
const metadataCache = new Map();
const channelCache = new Map();
let fetcher = (...args) => fetch(...args);

export function setDiscoveryFetcher(next) {
  fetcher = next || ((...args) => fetch(...args));
  metadataCache.clear();
  channelCache.clear();
}

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

function audit(user, action, target = "") {
  getDb().prepare("INSERT INTO audit_log (id, actor_id, action, target, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(crypto.randomUUID(), user.id, action, target, new Date().toISOString());
}

export function canEditChurchInformation(user) {
  return Boolean(user && (isMasterUser(user) || hasPermission(user, "about") || hasPermission(user, "home_content")));
}

function canEditSettings(user) {
  return Boolean(user && isMasterUser(user));
}

async function videoMetadata(id) {
  const cached = metadataCache.get(id);
  if (cached && cached.until > Date.now()) return cached.promise;
  const promise = (async () => {
    try {
      const endpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl(id))}&format=json`;
      const response = await fetcher(endpoint, { signal: AbortSignal.timeout(5000), redirect: "error" });
      if ([400, 401, 403, 404].includes(response.status)) {
        return { embeddable: false, author_url: "" };
      }
      if (!response.ok) return { embeddable: true, author_url: "", failed: true };
      const data = await response.json();
      return { embeddable: true, author_url: typeof data.author_url === "string" ? data.author_url : "" };
    } catch {
      return { embeddable: true, author_url: "", failed: true };
    }
  })();
  if (metadataCache.size > 500) metadataCache.delete(metadataCache.keys().next().value);
  const entry = { promise, until: Date.now() + 30 * 60 * 1000 };
  metadataCache.set(id, entry);
  promise.then((value) => {
    if (value.failed) entry.until = Date.now() + 60 * 1000;
  });
  return promise;
}

// oEmbed usually identifies a channel by its handle. Resolve other forms of the
// saved church channel through that public channel's own metadata.
async function churchChannelAliases(channel) {
  const cached = channelCache.get(channel);
  if (cached && cached.until > Date.now()) return cached.promise;
  const promise = (async () => {
    try {
      const response = await fetcher(channel, {
        signal: AbortSignal.timeout(5000),
        redirect: "error",
        headers: { "accept-language": "en-US" },
      });
      if (!response.ok) return [];
      const html = await response.text();
      const marker = '"channelMetadataRenderer":';
      const start = html.indexOf(marker);
      if (start < 0) return [];
      const begin = start + marker.length;
      let depth = 0;
      let quoted = false;
      let escaped = false;
      for (let i = begin; i < html.length; i += 1) {
        const ch = html[i];
        if (quoted) {
          if (escaped) escaped = false;
          else if (ch === "\\") escaped = true;
          else if (ch === '"') quoted = false;
          continue;
        }
        if (ch === '"') quoted = true;
        else if (ch === "{") depth += 1;
        else if (ch === "}") {
          depth -= 1;
          if (depth === 0) {
            const meta = JSON.parse(html.slice(begin, i + 1));
            const aliases = [];
            if (typeof meta.externalId === "string") aliases.push(`https://www.youtube.com/channel/${meta.externalId}`);
            for (const value of [meta.vanityChannelUrl, meta.channelUrl, meta.ownerUrls?.[0]]) {
              if (typeof value === "string") aliases.push(value.replace(/^http:\/\//i, "https://"));
            }
            if (Array.isArray(meta.ownerUrls)) {
              for (const value of meta.ownerUrls) {
                if (typeof value === "string") aliases.push(value.replace(/^http:\/\//i, "https://"));
              }
            }
            const valid = aliases.map(youtubeChannelUrl).filter(Boolean);
            return valid.some((alias) => sameYoutubeChannel(alias, channel)) ? valid : [];
          }
        }
      }
      return [];
    } catch {
      return [];
    }
  })();
  if (channelCache.size > 20) channelCache.clear();
  channelCache.set(channel, { promise, until: Date.now() + 60 * 60 * 1000 });
  return promise;
}

export async function youtubeDetails(id) {
  const meta = await videoMetadata(id);
  const channel = youtubeChannelUrl(discoverySettings().youtube_channel_url);
  let owns = false;
  if (channel && meta.author_url && meta.embeddable) {
    owns = sameYoutubeChannel(meta.author_url, channel);
    if (!owns && youtubeChannelUrl(meta.author_url)) {
      const author = youtubeChannelUrl(meta.author_url);
      const differentForms = author.includes("/@") !== channel.includes("/@") ||
        (!author.includes("/@") && !channel.includes("/@") &&
          new URL(author).pathname.split("/")[1] !== new URL(channel).pathname.split("/")[1]);
      if (differentForms) {
        const aliases = await churchChannelAliases(channel);
        owns = aliases.some((alias) => sameYoutubeChannel(alias, author));
      }
    }
  }
  // The administrator may have changed the channel while metadata was loading.
  if (youtubeChannelUrl(discoverySettings().youtube_channel_url) !== channel) owns = false;
  return {
    video_id: id,
    embeddable: meta.embeddable,
    watch_url: watchUrl(id),
    subscribe_url: owns ? subscribeUrl(channel) : "",
  };
}

function distance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before = [];
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j += 1) {
      let value = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        value = Math.min(value, before[j - 2] + 1);
      }
      current[j] = value;
      if (value < rowMin) rowMin = value;
    }
    if (rowMin > max) return max + 1;
    before = previous;
    previous = current;
  }
  return previous[b.length];
}

function tokenMatches(words, text, token) {
  if (text.includes(token)) return true;
  if (token.length < 4) return false;
  const max = token.length >= 8 ? 2 : 1;
  for (const word of words) {
    if (Math.abs(word.length - token.length) <= max && distance(word, token, max) <= max) return true;
    if (word.length > token.length) {
      for (let length = token.length - 1; length <= token.length + 1; length += 1) {
        if (distance(word.slice(0, length), token, 1) <= 1) return true;
      }
    }
  }
  return false;
}

export function searchRank(rawQuery, titleValue, bodyValue = "") {
  const query = foldText(rawQuery);
  const title = foldText(titleValue);
  const body = foldText(bodyValue);
  if (title.startsWith(query)) return 0;
  if (title.includes(query)) return 1;
  if (body.includes(query)) return 2;
  const text = `${title} ${body}`;
  const words = [...new Set(text.split(/[^\p{L}\p{N}]+/u).filter(Boolean))];
  const tokens = query.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (tokens.length && tokens.every((token) => tokenMatches(words, text, token))) return 3;
  return -1;
}

function excerpt(value, query) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (text.length <= 160) return text;
  const index = foldText(text).indexOf(foldText(query));
  const start = index > 60 ? Math.max(0, index - 50) : 0;
  return `${start ? "…" : ""}${text.slice(start, start + 160)}${start + 160 < text.length ? "…" : ""}`;
}

function blockedFor(userId) {
  const rows = getDb().prepare(
    "SELECT blocker_id, blocked_id FROM blocks WHERE blocker_id = ? OR blocked_id = ?"
  ).all(userId, userId);
  return new Set(rows.map((row) => row.blocker_id === userId ? row.blocked_id : row.blocker_id));
}

function visibleMember(id, viewer) {
  const blocked = blockedFor(viewer.id);
  if (blocked.has(id)) return null;
  return getDb().prepare(
    `SELECT id, display_name, photo_url, avatar_url, premium_until, premium_since FROM users
     WHERE id = ? AND (suspended_at IS NULL OR suspended_at = '')
       AND (deleted_at IS NULL OR deleted_at = '')
       AND TRIM(COALESCE(display_name, '')) != ''`
  ).get(id) || null;
}

export function validateSearchQuery(value) {
  const raw = String(value ?? "");
  if (raw.length > 32) fail(400, "Search can be at most 32 characters");
  const query = raw.trim();
  const letters = query.match(/[\p{L}\p{N}]/gu) || [];
  if (letters.length < 3) fail(400, "Type at least 3 letters");
  return query;
}

function limitSearch(userId) {
  withTransaction((db) => {
    const now = Date.now();
    db.prepare("DELETE FROM global_search_rate WHERE created_at <= ?").run(now - SEARCH_WINDOW);
    const count = db.prepare("SELECT COUNT(*) AS count FROM global_search_rate WHERE user_id = ?").get(userId).count;
    if (count >= SEARCH_LIMIT) fail(429, "Too many searches. Please wait a minute and try again.");
    db.prepare("INSERT INTO global_search_rate (user_id, created_at) VALUES (?, ?)").run(userId, now);
  });
}

function globalSearch(user, query) {
  const db = getDb();
  const blocked = blockedFor(user.id);
  const groups = { people: [], posts: [], hymns: [], messages: [], lessons: [] };

  const members = db.prepare(
    `SELECT id, display_name, photo_url, avatar_url FROM users
     WHERE (suspended_at IS NULL OR suspended_at = '')
       AND (deleted_at IS NULL OR deleted_at = '')
       AND TRIM(COALESCE(display_name, '')) != ''
       AND id != 'church-account'`
  ).all();
  for (const member of members) {
    if (blocked.has(member.id)) continue;
    const rank = searchRank(query, member.display_name);
    if (rank >= 0) {
      groups.people.push({
        id: member.id,
        display_name: member.display_name,
        photo_url: member.avatar_url || member.photo_url || "",
        link: `/members/${encodeURIComponent(member.id)}`,
        rank,
      });
    }
  }

  const posts = db.prepare(
    `SELECT p.id, p.author_id, p.category, p.title, p.body, p.hymn_number,
            p.media_type, p.media_url, p.thumb_url, p.youtube_id, p.created_at
     FROM posts p LEFT JOIN users u ON u.id = p.author_id
     WHERE p.status = 'visible' AND p.category IN ('general', 'hymn', 'video')
       AND (u.suspended_at IS NULL OR u.suspended_at = '')
       AND (u.deleted_at IS NULL OR u.deleted_at = '')
       AND (u.purged_at IS NULL OR p.created_at > u.purged_at)
     ORDER BY p.created_at DESC`
  ).all();
  for (const post of posts) {
    if (blocked.has(post.author_id)) continue;
    const group = post.category === "hymn" ? "hymns" : post.category === "video" ? "messages" : "posts";
    const title = post.title || excerpt(post.body, query) || (group === "hymns" ? "Hymn" : group === "messages" ? "Message" : "Community post");
    const rank = searchRank(query, title, `${post.body || ""} ${post.hymn_number || ""}`);
    if (rank < 0) continue;
    const item = {
      id: post.id,
      title,
      excerpt: excerpt(post.body, query),
      link: `/post/${encodeURIComponent(post.id)}`,
      rank,
    };
    if (group === "hymns" || group === "messages") {
      item.media_type = post.media_type;
      item.media_url = !post.youtube_id && post.media_url ? `/media/${encodeURIComponent(post.id)}/view` : "";
      item.thumb_url = post.thumb_url ? `/media/${encodeURIComponent(post.id)}/thumb` : "";
      item.youtube_id = isVideoId(post.youtube_id) ? post.youtube_id : "";
    }
    groups[group].push(item);
  }

  syncConstitutionCourse();
  for (const [course, label, base] of [
    ["constitution", "Constitution", "/worldwide/constitution"],
    ["order_of_service", "Order of Service", "/worldwide/order-of-service"],
  ]) {
    const unlocked = new Set(lessonAccess(course, user.id).filter((lesson) => lesson.unlocked).map((lesson) => lesson.day));
    const lessons = db.prepare(
      "SELECT day, title, body, key_points FROM course_lessons WHERE course_key = ? ORDER BY sort_order, day"
    ).all(course);
    for (const lesson of lessons) {
      if (!unlocked.has(lesson.day)) continue;
      const rank = searchRank(query, lesson.title, `${lesson.body || ""} ${lesson.key_points || ""}`);
      if (rank >= 0) {
        groups.lessons.push({
          id: `${course}-${lesson.day}`,
          title: lesson.title,
          excerpt: `${label} · Day ${lesson.day}`,
          link: `${base}?day=${lesson.day}`,
          rank,
        });
      }
    }
  }

  for (const section of celestialSections()) {
    const body = section.body
      .split("\n")
      .map((line) => line.replace(/^#{1,6}\s+/, "").replace(/^-\s+/, ""))
      .join(" ")
      .replace(/\s*\|\s*/g, " ");
    const rank = searchRank(query, section.title, body);
    if (rank >= 0) {
      groups.lessons.push({
        id: `celestial-${section.slug}`,
        title: section.title,
        excerpt: `Celestial Church of Christ Worldwide · ${excerpt(body, query)}`,
        link: section.path,
        rank,
      });
    }
  }

  const cupName = publicBrand(discoverySettings()).cup_name;
  const cupRank = searchRank(query, cupName, "Hallelujah Cup contest contests");
  const games = gameTypes().filter((type) => type.flags.practice && (!type.engine || isGameLive(type)))
    .map((type) => ({ id: `game-${type.key}`, title: type.name, excerpt: type.description, link: `/game?play=${type.key}`, rank: searchRank(query, type.name) }))
    .filter((game) => game.rank >= 0);
  if (teamsAreLive()) {
    const rank = searchRank(query, "Teams");
    if (rank >= 0) games.push({ id: "game-teams", title: "Teams", excerpt: "Play the weekly team challenge.", link: "/game?tab=teams", rank });
    for (const team of getDb().prepare("SELECT id, name, description FROM teams WHERE active = 1").all()) {
      const teamRank = searchRank(query, team.name, team.description);
      if (teamRank >= 0) games.push({ id: `team-${team.id}`, title: team.name, excerpt: team.description || "Team", link: `/game?tab=teams&team=${encodeURIComponent(team.id)}`, rank: teamRank });
    }
  }
  if (cupRank >= 0) games.unshift({ id: "game-cup", title: cupName, excerpt: "Play live rounds and see the champions.", link: "/game?tab=contests", rank: cupRank });
  if (games.length) groups.games = games;

  let count = 0;
  for (const key of Object.keys(groups)) {
    groups[key] = groups[key].sort((a, b) => a.rank - b.rank).slice(0, 20).map(({ rank, ...item }) => item);
    count += groups[key].length;
  }
  return { query, count, groups };
}

export async function handleDiscovery(req, res, { requireUser, readBody, serializePost }) {
  const url = new URL(req.url, "http://127.0.0.1");
  const path = url.pathname;
  const method = req.method || "GET";
  const owned =
    path === "/api/search" ||
    path === "/api/most-loved" ||
    path === "/api/learn-more" ||
    path === "/api/admin/learn-more" ||
    path === "/api/admin/church-information" ||
    path === "/api/admin/app-text" ||
    path === "/api/admin/kjv.xlsx" ||
    path === "/api/admin/most-loved" ||
    path.startsWith("/api/members/") ||
    /^\/api\/youtube\/[^/]+$/.test(path);
  if (!owned) return false;

  const user = await requireUser(req);
  const db = getDb();

  if (method === "GET" && path === "/api/search") {
    limitSearch(user.id);
    const values = url.searchParams.getAll("q");
    if (values.length > 1) fail(400, "Enter one search");
    const query = validateSearchQuery(values[0] || "");
    json(res, 200, globalSearch(user, query));
    return true;
  }

  if (method === "GET" && path === "/api/most-loved") {
    const place = url.searchParams.get("place") || "";
    if (!Object.hasOwn(PLACES, place)) fail(400, "Unknown page");
    const holder = refreshMostLoved(place);
    let post = null;
    if (holder) {
      const row = db.prepare("SELECT * FROM posts WHERE id = ? AND status = 'visible'").get(holder.holder_id);
      if (row && !blockedFor(user.id).has(row.author_id)) post = serializePost(row, user);
    }
    json(res, 200, {
      place,
      post,
      taken_at: post ? holder.taken_at : null,
      expires_at: post ? holder.expires_at : null,
    });
    return true;
  }

  if (method === "GET" && path.startsWith("/api/members/")) {
    let id;
    try {
      id = decodeURIComponent(path.slice("/api/members/".length));
    } catch {
      fail(404, "Member not found");
    }
    const member = visibleMember(id, user);
    if (!member || member.id === "church-account") fail(404, "Member not found");
    const premium = Boolean(member.premium_until && new Date(member.premium_until).getTime() > Date.now());
    json(res, 200, { member: { display_name: member.display_name, photo_url: member.avatar_url || member.photo_url || "", premium, premium_since: premium ? member.premium_since || null : null } });
    return true;
  }

  if (method === "GET" && path.startsWith("/api/youtube/")) {
    const postId = path.slice("/api/youtube/".length);
    const post = db.prepare(
      `SELECT p.* FROM posts p LEFT JOIN users u ON u.id = p.author_id
       WHERE p.id = ? AND p.status = 'visible' AND p.media_type = 'youtube'
         AND (u.suspended_at IS NULL OR u.suspended_at = '')`
    ).get(postId);
    if (!post || !isVideoId(post.youtube_id) || blockedFor(user.id).has(post.author_id)) fail(404, "Video not found");
    json(res, 200, await youtubeDetails(post.youtube_id));
    return true;
  }

  if (method === "GET" && path === "/api/admin/kjv.xlsx") {
    if (!canEditChurchInformation(user)) fail(403, "Admin permission required");
    const file = await buildKjvWorkbook();
    res.writeHead(200, {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="${KJV_FILE}"`,
      "content-length": file.buffer.length,
      "cache-control": "no-store",
    });
    res.end(file.buffer);
    return true;
  }

  if (path === "/api/admin/app-text") {
    if (!canEditChurchInformation(user)) fail(403, "Admin permission required");
    if (method !== "GET") fail(405, "Use GET");
    const text = appTextExport(publicBrand(discoverySettings()));
    res.writeHead(200, {
      "content-type": "text/plain; charset=utf-8",
      "content-disposition": 'attachment; filename="ccc-app-text.txt"',
      "cache-control": "no-store",
    });
    res.end(text);
    return true;
  }

  if (path === "/api/learn-more") {
    if (method !== "GET") fail(405, "Use GET");
    json(res, 200, { sections: learnMoreSections() });
    return true;
  }

  if (path === "/api/admin/learn-more") {
    if (!canEditChurchInformation(user)) fail(403, "Admin permission required");
    if (method === "GET") {
      json(res, 200, { sections: learnMoreSections() });
      return true;
    }
    if (method === "POST") {
      const body = await readBody(req);
      if (!Array.isArray(body?.sections)) fail(400, "Enter the Learn More sections");
      json(res, 200, { sections: saveLearnMore(body.sections) });
      return true;
    }
    fail(405, "Method not allowed");
  }

  if (path === "/api/admin/church-information") {
    if (!canEditChurchInformation(user)) fail(403, "Admin permission required");
    if (method === "GET") {
      const settings = discoverySettings();
      json(res, 200, { youtube_channel_url: settings.youtube_channel_url, android_app_url: settings.android_app_url, show_activity_counts: settings.show_activity_counts !== 0, ...publicBrand(settings) });
      return true;
    }
    if (method === "POST") {
      const body = await readBody(req);
      const hasChannel = typeof body?.youtube_channel_url === "string";
      const hasAndroid = typeof body?.android_app_url === "string";
      const hasTagline = typeof body?.tagline === "string";
      const hasCup = typeof body?.cup_name === "string";
      const hasTour = Array.isArray(body?.tour);
      const hasActivity = typeof body?.show_activity_counts === "boolean";
      if (!hasChannel && !hasAndroid && !hasTagline && !hasCup && !hasTour && !hasActivity) fail(400, "Enter a YouTube channel or handle link");
      const saved = discoverySettings();
      const channel = hasChannel && body.youtube_channel_url.trim() ? youtubeChannelUrl(body.youtube_channel_url.trim()) : "";
      if (hasChannel && body.youtube_channel_url.trim() && !channel) fail(400, "Enter a valid youtube.com channel or handle link");
      const android = hasAndroid ? androidAppUrl(body.android_app_url) : "";
      if (hasAndroid && body.android_app_url.trim() && !android) fail(400, "Enter a valid https link to the APK or Play Store page");
      if (hasChannel) {
        db.prepare("UPDATE discovery_settings SET youtube_channel_url = ? WHERE id = 1").run(channel);
        if (channel !== saved.youtube_channel_url || !hasAndroid) audit(user, "edit_church_youtube_channel", channel);
      }
      if (hasAndroid) {
        db.prepare("UPDATE discovery_settings SET android_app_url = ? WHERE id = 1").run(android);
        if (android !== saved.android_app_url || !hasChannel) audit(user, "edit_android_app_link", android);
      }
      if (hasTagline || hasCup || hasTour) {
        const brand = publicBrand({
          app_tagline: hasTagline ? String(body.tagline || "").replace(/\s+/g, " ").trim().slice(0, 180) : saved.app_tagline,
          cup_name: hasCup ? cleanBrandText(body.cup_name, DEFAULT_CUP_NAME, 40) : saved.cup_name,
          tour_card_1: hasTour ? cleanBrandText(body.tour[0], DEFAULT_TOUR[0], 220) : saved.tour_card_1,
          tour_card_2: hasTour ? cleanBrandText(body.tour[1], DEFAULT_TOUR[1], 220) : saved.tour_card_2,
          tour_card_3: hasTour ? cleanBrandText(body.tour[2], DEFAULT_TOUR[2], 220) : saved.tour_card_3,
        });
        db.prepare("UPDATE discovery_settings SET app_tagline = ?, cup_name = ?, tour_card_1 = ?, tour_card_2 = ?, tour_card_3 = ? WHERE id = 1")
          .run(brand.tagline, brand.cup_name, brand.tour[0], brand.tour[1], brand.tour[2]);
        audit(user, "edit_church_brand", brand.cup_name);
      }
      if (hasActivity) {
        db.prepare("UPDATE discovery_settings SET show_activity_counts = ? WHERE id = 1").run(body.show_activity_counts ? 1 : 0);
        audit(user, "edit_show_activity_counts", body.show_activity_counts ? "on" : "off");
      }
      const settings = discoverySettings();
      json(res, 200, { youtube_channel_url: settings.youtube_channel_url, android_app_url: settings.android_app_url, show_activity_counts: settings.show_activity_counts !== 0, ...publicBrand(settings) });
      return true;
    }
  }

  if (path === "/api/admin/most-loved") {
    if (!canEditSettings(user)) fail(403, "Master admin only");
    if (method === "POST") {
      const body = await readBody(req);
      const parse = (value) => {
        if (typeof value === "number") return value;
        if (typeof value === "string" && /^\d+$/.test(value.trim())) return Number(value);
        return NaN;
      };
      const min = parse(body?.min_loves);
      const days = parse(body?.days);
      if (!Number.isInteger(min) || min < 1 || min > 100000) fail(400, "Minimum Loves must be a whole number from 1 to 100000");
      if (!Number.isInteger(days) || days < 1 || days > 3650) fail(400, "Days must be a whole number from 1 to 3650");
      db.prepare("UPDATE discovery_settings SET most_loved_min = ?, most_loved_days = ? WHERE id = 1").run(min, days);
      audit(user, "edit_most_loved_settings", `${min} loves, ${days} days`);
      refreshAllMostLoved();
    } else if (method !== "GET") {
      fail(405, "Method not allowed");
    }
    const settings = discoverySettings();
    json(res, 200, { min_loves: settings.most_loved_min, days: settings.most_loved_days });
    return true;
  }

  fail(405, "Method not allowed");
}

export function createYoutubePost(user, body, category) {
  const title = String(body.title || "").trim();
  if (!title) fail(400, "Title is required");
  const idVideo = youtubeVideoId(body.youtube_url);
  if (!idVideo) fail(400, "Paste a valid YouTube or YouTube Music link");
  if (body.media_url) fail(400, "Choose either a YouTube link or a file");
  const text = String(body.body || body.description || "").trim();
  if (text.length > 1000) fail(400, "Posts can be at most 1000 characters");
  const id = crypto.randomUUID();
  getDb().prepare(
    `INSERT INTO posts (id, author_id, author_name, author_photo, category, title, body, media_type, media_url, thumb_url, youtube_id, status, created_at, content_type, hymn_number)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'youtube', '', '', ?, 'visible', ?, '', ?)`
  ).run(
    id,
    user.id,
    user.display_name || "Member",
    user.photo_url || "",
    category,
    title.slice(0, 200),
    text,
    idVideo,
    new Date().toISOString(),
    category === "hymn" ? String(body.hymn_number || "").replace(/[^\d]/g, "").slice(0, 12) : ""
  );
  audit(user, category === "hymn" ? "create_hymn" : "create_message", id);
  return getDb().prepare("SELECT * FROM posts WHERE id = ?").get(id);
}
