import { getDb } from "./db.js";

export const LEARN_MORE_SECTIONS = [
  ["welcome", "Welcome", "Welcome to the CCC Meiran Central Parish app. You can read, pray, play, and stay close to parish life in one place. Visitors are welcome to look around after signing in with a Google account."],
  ["bible", "Bible and Devotion", "Open the Bible, read a chapter, and listen if you like. Daily Commit and devotion journeys help you keep a quiet time. Your journal stays private to you."],
  ["games", "Games and Practice", "Practice Bible questions at your own pace. Your practice rank and streak stay on your profile."],
  ["cup", "Hallelujah Cup", "The Hallelujah Cup is the parish contest. Open Game, choose the cup, and play when a contest is open."],
  ["teams", "Teams", "Join a team from the Game area. Team pages show members and the current standing."],
  ["premium", "Premium", "Premium adds extra time and a few profile choices. Journeys and the journal stay free. You can see Premium from More or from your profile."],
  ["invite", "Invite friends", "Share your invite code with a friend. When they join with your code, the parish can thank you with the invite gift if that gift is turned on."],
  ["give", "Give", "Give lets you support the parish and follow a need. Payment details are shown in the app when giving is open."],
  ["community", "Community", "Community is where members share posts, prayer, events, hymns, and messages. You can say Amen, reply, and see popular posts from the last two days."],
  ["hymns", "Hymns and Order of Service", "Hymns and Messages are on the Community tabs. Order of Service lessons are under the Celestial pages, so you can read them in the app."],
];

export function learnMoreSections() {
  const db = getDb();
  const rows = db.prepare("SELECT key, title, body FROM learn_more_sections").all();
  const saved = new Map(rows.map((row) => [row.key, row]));
  return LEARN_MORE_SECTIONS.map(([key, title, body]) => ({
    key,
    title: saved.get(key)?.title || title,
    body: saved.get(key)?.body || body,
  }));
}

export function saveLearnMore(sections) {
  const db = getDb();
  const allowed = new Set(LEARN_MORE_SECTIONS.map(([key]) => key));
  const write = db.prepare(`INSERT INTO learn_more_sections (key, title, body) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET title = excluded.title, body = excluded.body`);
  for (const section of sections) {
    if (!allowed.has(section.key)) continue;
    const title = String(section.title || "").trim().slice(0, 80);
    const body = String(section.body || "").trim().slice(0, 1200);
    if (!title || !body) continue;
    write.run(section.key, title, body);
  }
  return learnMoreSections();
}
