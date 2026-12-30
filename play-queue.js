import { afterEnded } from "./player-repeat.js";
import { isVideoId } from "./youtube-links.js";

export const YOUTUBE_ORIGIN = "https://www.youtube-nocookie.com";

export function youtubePlayerVars(origin, autoplay = false) {
  return {
    rel: 0,
    iv_load_policy: 3,
    playsinline: 1,
    modestbranding: 1,
    enablejsapi: 1,
    autoplay: autoplay ? 1 : 0,
    origin,
  };
}

export function samePlayback(a, b) {
  return Boolean(a && b && a.id === b.id && a.listId === b.listId);
}

export function queueItems(posts, listId) {
  return (posts || []).flatMap((post) => {
    const base = {
      id: post.id,
      title: post.title || post.body || "Post",
      listId,
      poster: post.thumb_url,
    };
    if (post.media_type === "youtube" && isVideoId(post.youtube_id)) {
      return [{ ...base, type: "youtube", youtube_id: post.youtube_id, src: "" }];
    }
    if ((post.media_type === "audio" || post.media_type === "video") && post.media_url) {
      return [{ ...base, type: post.media_type, src: post.media_url }];
    }
    return [];
  });
}

const PARENT_LISTS = {
  "most-loved-community": "posts",
  "most-loved-hymns": "hymns",
  "most-loved-messages": "message",
};

export function nextPlayback({ current, lists, repeat = "off", repeatedOnce = false }) {
  if (!current) return { action: "stop", repeat, repeatedOnce: false, item: null };
  const parent = PARENT_LISTS[current.listId];
  const parentList = parent ? lists[parent] || [] : [];
  let list = lists[current.listId] || [];
  let index = list.findIndex((item) => item.id === current.id);

  if (parent && parentList.length) {
    list = parentList;
    index = parentList.findIndex((item) => item.id === current.id);
    if (index < 0) {
      list = [current, ...parentList];
      index = 0;
    }
  } else if (!list.length) {
    list = [current];
    index = 0;
  }

  if (index < 0) return { action: "stop", repeat: repeat === "once" && repeatedOnce ? "off" : repeat, repeatedOnce: false, item: null };

  const decision = afterEnded({ repeat, repeatedOnce, index, length: list.length });
  if (decision.action === "replay") return { ...decision, item: current };
  if (decision.action === "next") return { ...decision, item: list[decision.index] || null };
  return { ...decision, item: null };
}
