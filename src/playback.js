const youtubePlayers = new Set();
let installed = false;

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
