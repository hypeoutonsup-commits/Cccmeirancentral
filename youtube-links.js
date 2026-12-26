const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com"]);

function parse(link) {
  if (typeof link !== "string") return null;
  const text = link.trim();
  if (!text || text.length > 2048 || /[\u0000-\u0020\u007f\\]/.test(text)) return null;
  if (!/^https?:\/\//i.test(text)) return null;
  try {
    const url = new URL(text);
    if (url.username || url.password || url.port) return null;
    return url;
  } catch {
    return null;
  }
}

export function isVideoId(value) {
  return typeof value === "string" && VIDEO_ID.test(value);
}

export function youtubeVideoId(link) {
  const url = parse(link);
  if (!url) return null;
  let id = null;
  if (url.hostname === "youtu.be") {
    const match = url.pathname.match(/^\/([^/]+)\/?$/);
    id = match?.[1] || null;
  } else if (YOUTUBE_HOSTS.has(url.hostname) || url.hostname === "music.youtube.com") {
    if (url.pathname === "/watch" || url.pathname === "/watch/") {
      const values = url.searchParams.getAll("v");
      if (values.length === 1) id = values[0];
    } else {
      const match = url.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)\/?$/);
      id = match?.[1] || null;
    }
  }
  return isVideoId(id) ? id : null;
}

export function youtubeChannelUrl(link) {
  const url = parse(link);
  if (!url || !YOUTUBE_HOSTS.has(url.hostname)) return null;
  let parts;
  try {
    parts = url.pathname.replace(/\/$/, "").slice(1).split("/").map(decodeURIComponent);
  } catch {
    return null;
  }
  if (parts.length === 1 && /^@[\p{L}\p{M}\p{N}_.\-·]{3,100}$/u.test(parts[0])) {
    return `https://www.youtube.com/@${encodeURIComponent(parts[0].slice(1))}`;
  }
  if (parts.length === 2) {
    const [kind, value] = parts;
    if (kind === "channel" && /^UC[A-Za-z0-9_-]{22}$/.test(value)) {
      return `https://www.youtube.com/channel/${value}`;
    }
    if ((kind === "c" || kind === "user") && /^[\p{L}\p{M}\p{N}_.\-]{1,100}$/u.test(value) && value !== "." && value !== "..") {
      return `https://www.youtube.com/${kind}/${encodeURIComponent(value)}`;
    }
  }
  return null;
}

export function sameYoutubeChannel(left, right) {
  const a = youtubeChannelUrl(left);
  const b = youtubeChannelUrl(right);
  if (!a || !b) return false;
  const key = (value) => {
    const path = value.slice("https://www.youtube.com".length);
    return path.startsWith("/@") ? path.toLowerCase() : path;
  };
  return key(a) === key(b);
}

export function watchUrl(id) {
  return isVideoId(id) ? `https://www.youtube.com/watch?v=${id}` : "";
}

export function subscribeUrl(channel) {
  const normalized = youtubeChannelUrl(channel);
  return normalized ? `${normalized}?sub_confirmation=1` : "";
}
