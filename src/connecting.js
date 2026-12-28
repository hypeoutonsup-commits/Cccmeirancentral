import { RETRY_DELAYS } from "./offline/state.js";

const NOTE = "Connecting...";
let tapped = null;

function remember(event) {
  const target = event.type === "submit" ? event.submitter || event.target : event.target;
  const element = target?.closest?.("button, a, label, [role='button'], input, select, form");
  if (element) tapped = { element, at: Date.now() };
}

if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
  for (const name of ["click", "submit", "change"]) document.addEventListener(name, remember, true);
}

/** The button a member tapped to start the current action, if it is still on the page. */
export function tappedButton(within = 60_000) {
  if (!tapped || Date.now() - tapped.at > within || !tapped.element.isConnected) return null;
  return tapped.element;
}

/** Shows a small note after the button and returns a function that removes it. */
export function showConnecting(button) {
  if (!button?.isConnected || typeof button.insertAdjacentElement !== "function") return () => {};
  if (button.nextElementSibling?.dataset?.connecting) return () => {};
  const note = document.createElement("span");
  note.className = "connecting-note";
  note.dataset.connecting = "1";
  note.setAttribute("role", "status");
  button.insertAdjacentElement("afterend", note);
  // Text added after the status element exists is announced by screen readers.
  setTimeout(() => { note.textContent = NOTE; }, 50)?.unref?.();
  return () => note.remove();
}

/** Waits before the next quiet retry. A restored connection ends the wait at once. */
export function waitToRetry(count, signal) {
  return new Promise((resolve) => {
    const target = typeof window !== "undefined" && typeof window.addEventListener === "function" ? window : null;
    const events = ["online", "ccc-reconnected"];
    const done = () => {
      clearTimeout(timer);
      events.forEach((name) => target?.removeEventListener(name, done));
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, RETRY_DELAYS[Math.min(count, RETRY_DELAYS.length - 1)]);
    timer?.unref?.();
    events.forEach((name) => target?.addEventListener(name, done));
    if (signal?.aborted) done();
    else signal?.addEventListener("abort", done, { once: true });
  });
}
