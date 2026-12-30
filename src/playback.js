const youtubePlayers = new Set();
let installed = false;
let apiPromise = null;

export function loadYoutubeApi() {
  if (typeof window === "undefined") return Promise.reject(new Error("YouTube player is unavailable"));
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (apiPromise) return apiPromise;
  apiPromise = new Promise((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady;
    let script = document.querySelector('script[src="https://www.youtube.com/iframe_api"]');
    const fail = () => {
      window.clearTimeout(timer);
      apiPromise = null;
      script?.remove();
      reject(new Error("Could not load the YouTube player"));
    };
    const timer = window.setTimeout(fail, 15000);
    window.onYouTubeIframeAPIReady = () => {
      window.clearTimeout(timer);
      try {
        previous?.();
      } finally {
        resolve(window.YT);
      }
    };
    if (!script) {
      script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.async = true;
      document.head.appendChild(script);
    }
    script.addEventListener("error", fail, { once: true });
  });
  return apiPromise;
}

export function pauseYoutubePlayers(except = null) {
  for (const player of youtubePlayers) {
    if (player !== except) player.pause();
  }
}

export function startYoutube(player) {
  pauseYoutubePlayers(player);
  document.querySelectorAll("audio, video").forEach((media) => {
    if (!media.paused && !media.muted) media.pause();
  });
  window.dispatchEvent(new CustomEvent("parish-youtube-start"));
}

export function registerYoutube(player) {
  youtubePlayers.add(player);
  return () => youtubePlayers.delete(player);
}

export function findYoutube(item) {
  for (const player of youtubePlayers) {
    if (item && player.matches?.(item)) return player;
  }
  return null;
}

export function installPlaybackCoordination() {
  if (installed || typeof document === "undefined") return;
  installed = true;
  document.addEventListener("play", (event) => {
    const media = event.target;
    if (!(media instanceof HTMLMediaElement)) return;
    if (media.muted) return;
    pauseYoutubePlayers();
  }, true);
}
