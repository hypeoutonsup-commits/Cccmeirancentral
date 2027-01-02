const listeners = new Set();

export const SAVE_ERROR = "Could not save. Please try again.";

export function subscribeSaveNotice(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit(detail) {
  for (const listener of listeners) listener(detail);
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("ccc-save-notice", { detail }));
}

export function announceSaved() {
  emit({ ok: true, text: "Saved" });
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") navigator.vibrate(20);
  } catch {
    // Some phones do not allow vibration.
  }
}

export function announceSaveError() {
  emit({ ok: false, text: SAVE_ERROR });
}

export function saveButtonLabel(phase, idle) {
  if (phase === "saving") return "Saving...";
  if (phase === "saved") return "Saved ✓";
  return idle;
}

let watching = 0;
let watchedButton = null;
let watchedLabel = "";

export function isSaveControl(text) {
  return /^(Save|Submit|Post)\b/.test(String(text || "").trim());
}

export function watchSaveButton(button) {
  watching = Date.now();
  watchedButton = button || null;
  watchedLabel = button ? button.textContent : "";
  if (button) button.textContent = "Saving...";
}

export function noteSaveResult(ok, method) {
  if (!watching || method === "GET") return;
  if (Date.now() - watching > 15000) {
    watching = 0;
    return;
  }
  watching = 0;
  const button = watchedButton;
  const label = watchedLabel;
  watchedButton = null;
  if (ok) {
    announceSaved();
    if (button) {
      button.textContent = "Saved ✓";
      window.setTimeout(() => {
        if (button.textContent === "Saved ✓") button.textContent = label;
      }, 2000);
    }
  } else {
    announceSaveError();
    if (button) button.textContent = label;
  }
}
