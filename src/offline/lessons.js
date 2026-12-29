import { readData, removeData, updateData } from "./storage";
import { isInstalled } from "./installed";

const keyFor = (uid, course) => `lessons:${uid}:${course}`;

export async function savedLessons(uid, course) {
  if (!uid || !isInstalled()) return [];
  return readData(keyFor(uid, course), []);
}

export async function saveLesson(uid, course, lesson) {
  if (!uid || !lesson || !isInstalled()) return;
  try {
    if (localStorage.getItem(`ccc-offline-cleared-${uid}`) === "1") return;
  } catch {
    // Continue if local storage is unavailable.
  }
  // Save only the reading content. Quiz questions and answers are never stored.
  const saved = {
    day: lesson.day,
    title: lesson.title || "",
    body: lesson.body || "",
    key_points: lesson.key_points || "",
    opened_at: new Date().toISOString(),
  };
  await updateData(keyFor(uid, course), [], (items) => [
    ...items.filter((item) => item.day !== saved.day),
    saved,
  ].sort((a, b) => a.day - b.day));
}

export async function removeSavedLesson(uid, course, day) {
  if (!uid) return;
  await updateData(keyFor(uid, course), [], (items) => items.filter((item) => item.day !== day));
}

export async function clearPersonalOfflineData(uid) {
  if (!uid) return;
  // Unsynced commits remain tied to this member and sync when the same member signs in again.
  await removeData((key) => key.startsWith(`lessons:${uid}:`) || key === `daily-status:${uid}` || key.startsWith(`devotion:${uid}:`));
}
