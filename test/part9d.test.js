import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parish-part9d-"));
process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
process.env.MASTER_ADMIN_EMAIL = "master@example.com";
process.env.STORAGE_PROVIDER = "none";
process.env.WORLDWIDE_SKIP_FETCH = "1";
process.env.CONTEST_EMAIL_ENABLED = "false";

const { setTestVerifier } = await import("../auth-verify.js");
const { handleApi } = await import("../api.js");
const { getDb } = await import("../db.js");
const teams = await import("../teams.js");

const people = ["master", "ada", "bola", "chidi", "dayo", "emi", "femi", "sola", "tunde", "kemi", "yemi", "bola2", "chidi2", "n1", "n2", "n3", "n4"];
setTestVerifier(async (token) => {
  if (!people.includes(token)) throw Object.assign(new Error("Invalid token"), { status: 401 });
  return { uid: token, email: `${token}@example.com`, name: token === "ada" ? "Ada Member" : token, picture: "" };
});

const server = http.createServer((req, res) => handleApi(req, res));
let base;
async function request(method, url, { token = "ada", body } = {}) {
  const response = await fetch(base + url, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: await response.json() };
}
const post = (url, body, token = "ada") => request("POST", url, { token, body });
const db = () => getDb();

before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const token of people) await request("GET", "/api/me", { token });
  db().prepare("UPDATE users SET terms_accepted_at = ?").run(new Date().toISOString());
  db().prepare("UPDATE users SET display_name = 'Ada Member' WHERE id = 'ada'").run();
});

after(async () => {
  await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
  fs.rmSync(dir, { recursive: true, force: true });
});

const create = (name, extra = {}) => post("/api/admin/teams", { name, description: "Parish team", ...extra }, "master");
const join = async (team, token) => {
  assert.equal((await post("/api/teams/request", { team_id: team }, token)).status, 200);
  assert.equal((await post("/api/admin/teams/decide", { team_id: team, user_id: token, approve: true }, "master")).status, 200);
};
function triviaRun(user, score, at, source = "online") {
  db().prepare("INSERT INTO practice_runs (id, user_id, guest_id, score, level, completed_at, source) VALUES (?, ?, NULL, ?, 1, ?, ?)").run(crypto.randomUUID(), user, score, at, source);
}
function engineRun(user, type, levels, at, source = "online") {
  const id = crypto.randomUUID();
  db().prepare(
    `INSERT INTO game_engine_sessions (id, type, user_id, mode, source, level, score, status, created_at, updated_at)
     VALUES (?, ?, ?, 'practice', ?, 1, ?, 'finished', ?, ?)`
  ).run(id, type, user, source, levels.reduce((sum, score) => sum + score, 0), at, at);
  levels.forEach((score, index) => {
    db().prepare("INSERT INTO game_engine_answers (session_id, item_id, level, chosen, correct, points, elapsed_ms, answered_at) VALUES (?, ?, ?, 'a', 1, ?, 2000, ?)").run(id, `item-${index}`, index + 1, score, at);
  });
}

test("members cannot create teams and admins can", async () => {
  assert.equal((await request("GET", "/api/teams", { token: null })).data.teams.length, 0);
  assert.equal((await post("/api/admin/teams", { name: "Choir Team" }, "ada")).status, 403);
  assert.equal((await post("/api/teams", { name: "Choir Team" }, "ada")).status, 404);
  const made = await create("Choir Team");
  assert.equal(made.status, 201);
  assert.equal((await create("Choir Team")).status, 409);
  assert.equal((await create("ab")).status, 400);
  const list = (await request("GET", "/api/teams", { token: null })).data;
  assert.equal(list.teams[0].name, "Choir Team");
  assert.equal(list.cooldown_days, 7);
  assert.doesNotMatch(JSON.stringify(list), /@example\.com|email/);
});

test("one active team, leader approval, and the cooldown", async () => {
  const choir = (await request("GET", "/api/teams")).data.teams.find((team) => team.name === "Choir Team").id;
  const youth = (await create("Youth Team")).data.id;
  assert.equal((await post("/api/teams/request", { team_id: choir }, "ada")).status, 200);
  assert.equal((await post("/api/teams/request", { team_id: youth }, "ada")).status, 409);
  assert.equal((await post("/api/admin/teams/add", { team_id: choir, user_id: "bola" }, "master")).status, 200);
  assert.equal((await post("/api/admin/teams/leader", { team_id: choir, user_id: "bola" }, "master")).status, 200);
  assert.equal((await post("/api/teams/decide", { team_id: choir, user_id: "ada", approve: true }, "chidi")).status, 403);
  assert.equal((await post("/api/teams/decide", { team_id: choir, user_id: "ada", approve: true }, "bola")).status, 200);
  const note = db().prepare("SELECT body FROM notifications WHERE user_id = 'ada' AND type = 'team' ORDER BY created_at DESC").get();
  assert.match(note.body, /approved/);
  const page = (await request("GET", `/api/teams/${choir}`, { token: "ada" })).data;
  assert.deepEqual(page.members.map((row) => row.name).sort(), ["Ada Member", "bola"]);
  assert.equal(page.team.mine.role, "member");
  assert.doesNotMatch(JSON.stringify(page), /@example\.com/);

  assert.equal((await post("/api/teams/leave", {}, "ada")).status, 200);
  assert.equal((await post("/api/teams/request", { team_id: youth }, "ada")).status, 409);
  assert.match((await post("/api/teams/request", { team_id: youth }, "ada")).data.error, /different team/);
  assert.equal((await post("/api/teams/request", { team_id: choir }, "ada")).status, 200);
  await post("/api/admin/teams/decide", { team_id: choir, user_id: "ada", approve: false }, "master");
  assert.match(db().prepare("SELECT body FROM notifications WHERE user_id = 'ada' AND type = 'team' ORDER BY created_at DESC").get().body, /rejected/);

  await post("/api/admin/teams/cooldown", { days: 7 }, "master");
  assert.equal((await post("/api/admin/teams/cooldown", { days: 7 }, "ada")).status, 403);
});

test("the week follows Lagos time and the challenge rotates", async () => {
  const monday = teams.mondayOf(new Date("2026-12-28T12:00:00Z"));
  assert.equal(monday, "2026-12-28");
  const bounds = teams.weekBounds(monday);
  assert.equal(bounds.start, "2026-12-27T23:00:00.000Z");
  assert.equal(bounds.end, "2027-01-03T23:00:00.000Z");
  const first = teams.challengeFor("2026-12-28");
  const next = teams.challengeFor("2027-01-04");
  assert.equal(teams.TEAM_GAMES.includes(first.game_type), true);
  assert.notEqual(first.game_type, next.game_type);
  assert.equal(first.chosen, false);
  assert.equal((await post("/api/admin/teams/week", { week_start: monday, game_type: "verse_builder" }, "master")).status, 200);
  assert.equal(teams.challengeFor(monday).game_type, "verse_builder");
  assert.equal(teams.challengeFor(monday).chosen, true);
  await post("/api/admin/teams/week", { week_start: monday, game_type: "" }, "master");
});

test("only verified online runs count, and scores stay with the team at play time", async () => {
  const choir = db().prepare("SELECT id FROM teams WHERE name = 'Choir Team'").get().id;
  const youth = db().prepare("SELECT id FROM teams WHERE name = 'Youth Team'").get().id;
  for (const token of ["chidi", "dayo", "emi"]) await join(choir, token);
  for (const token of ["femi", "sola", "tunde"]) await join(youth, token);
  const monday = teams.mondayOf(new Date());
  const { start, end } = teams.weekBounds(monday);
  db().prepare("UPDATE team_members SET joined_at = ? WHERE joined_at IS NOT NULL").run(start);
  const inside = new Date(Date.parse(start) + 3600e3).toISOString();
  const before = new Date(Date.parse(start) - 1000).toISOString();
  await post("/api/admin/teams/week", { week_start: monday, game_type: "trivia" }, "master");

  triviaRun("chidi", 40, inside);
  triviaRun("chidi", 90, inside);
  triviaRun("chidi", 100, inside, "offline");
  triviaRun("dayo", 70, inside);
  triviaRun("emi", 50, before);
  triviaRun("femi", 80, inside);
  triviaRun("sola", 60, inside);
  triviaRun("tunde", 30, inside);
  const standings = (await request("GET", "/api/teams/standings?period=this")).data.standings;
  const choirRow = standings.find((row) => row.team_id === choir);
  const youthRow = standings.find((row) => row.team_id === youth);
  assert.equal(choirRow.ranked, false);
  assert.match(choirRow.label, /Not ranked yet: needs 3 members to play/);
  assert.equal(youthRow.ranked, true);
  assert.equal(youthRow.average, 56.7);
  assert.equal(youthRow.players, 3);

  triviaRun("emi", 20, inside);
  const again = (await request("GET", "/api/teams/standings?period=this")).data.standings.find((row) => row.team_id === choir);
  assert.equal(again.ranked, true);
  assert.equal(again.average, 60);
  assert.equal(again.players, 3);

  const page = (await request("GET", `/api/teams/${choir}`, { token: "chidi" })).data;
  assert.equal(page.contribution, 90);
  assert.equal(page.scorers[0].name, "chidi");
  assert.equal(page.scorers[0].score, 90);

  const movedAt = new Date().toISOString();
  await post("/api/admin/teams/move", { team_id: youth, user_id: "chidi" }, "master");
  db().prepare("UPDATE team_members SET left_at = ? WHERE user_id = 'chidi' AND team_id = ?").run(movedAt, choir);
  db().prepare("UPDATE team_members SET joined_at = ? WHERE user_id = 'chidi' AND team_id = ? AND status = 'active'").run(movedAt, youth);
  triviaRun("chidi", 10, new Date(Date.parse(movedAt) + 1000).toISOString());
  const after = (await request("GET", "/api/teams/standings?period=this")).data.standings;
  assert.equal(after.find((row) => row.team_id === choir).players, 3);
  assert.ok(after.find((row) => row.team_id === youth).players >= 3);
});

test("engine runs use the best single level, and the best ten scores are averaged", async () => {
  const monday = teams.mondayOf(new Date());
  await post("/api/admin/teams/week", { week_start: monday, game_type: "who_am_i" }, "master");
  const choir = db().prepare("SELECT id FROM teams WHERE name = 'Choir Team'").get().id;
  const { start } = teams.weekBounds(monday);
  const at = new Date(Date.parse(start) + 7200e3).toISOString();
  engineRun("dayo", "who_am_i", [40, 90], at);
  engineRun("dayo", "who_am_i", [70], at, "offline");
  engineRun("emi", "who_am_i", [100], at);
  const page = (await request("GET", `/api/teams/${choir}`, { token: "dayo" })).data;
  assert.equal(page.contribution, 90);

  const extra = ["kemi", "yemi", "bola2", "chidi2", "n1", "n2", "n3", "n4"];
  for (const token of extra) {
    await request("GET", "/api/me", { token });
    db().prepare("UPDATE users SET terms_accepted_at = ? WHERE id = ?").run(new Date().toISOString(), token);
    await join(choir, token);
    db().prepare("UPDATE team_members SET joined_at = ? WHERE user_id = ? AND status = 'active'").run(start, token);
  }
  const scores = [5, 15, 25, 35, 45, 55, 65, 75, 85, 95, 100];
  ["bola", "dayo", "emi", ...extra].forEach((token, index) => engineRun(token, "who_am_i", [scores[index]], at));
  const row = (await request("GET", "/api/teams/standings?period=this")).data.standings.find((item) => item.team_id === choir);
  assert.equal(row.players, 11);
  assert.equal(row.average, 74.5);
});

test("week finalisation is idempotent and sends the top teams to the Hall of Fame", async () => {
  const before = db().prepare("SELECT * FROM hall_of_fame").all();
  const last = teams.mondayOf(new Date(Date.now() - 7 * 864e5));
  const choir = db().prepare("SELECT id FROM teams WHERE name = 'Choir Team'").get().id;
  db().prepare("UPDATE teams SET created_at = ? WHERE id = ?").run(teams.weekBounds(last).start, choir);
  db().prepare("UPDATE team_members SET joined_at = ? WHERE team_id = ? AND joined_at IS NOT NULL").run(teams.weekBounds(last).start, choir);
  await post("/api/admin/teams/week", { week_start: last, game_type: "trivia" }, "master");
  const at = new Date(Date.parse(teams.weekBounds(last).start) + 3600e3).toISOString();
  for (const token of ["bola", "dayo", "emi"]) triviaRun(token, 80, at);
  const mondayMorning = Date.parse(teams.weekBounds(teams.mondayOf(new Date())).start) + 7 * 3600e3;
  const first = teams.settleTeams(mondayMorning);
  assert.ok(first.finalised.includes(last));
  const hall = db().prepare("SELECT * FROM hall_of_fame WHERE contest_id = ? ORDER BY place").all(`team-week:${last}`);
  assert.ok(hall.length >= 1);
  assert.equal(hall[0].prize_text, "Team");
  assert.deepEqual(db().prepare("SELECT * FROM hall_of_fame WHERE contest_id NOT LIKE 'team-week:%'").all(), before);
  const notes = db().prepare("SELECT body FROM notifications WHERE type = 'team' AND body LIKE 'Last week%'").all();
  assert.ok(notes.length >= 1);
  const second = teams.settleTeams(mondayMorning);
  assert.deepEqual(second.finalised, []);
  assert.equal(db().prepare("SELECT COUNT(*) AS n FROM hall_of_fame WHERE contest_id = ?").get(`team-week:${last}`).n, hall.length);
  assert.equal(db().prepare("SELECT COUNT(*) AS n FROM notifications WHERE type = 'team' AND body LIKE 'Last week%'").get().n, notes.length);

  const month = (await request("GET", "/api/teams/standings?period=month")).data.standings;
  assert.ok(month.every((row) => row.ranked));
  const history = (await request("GET", "/api/teams/standings?period=history")).data.weeks;
  assert.ok(history.some((week) => week.week_start === last));
  const shown = (await request("GET", "/api/hall-of-fame", { token: "ada" })).data.contests.find((item) => item.id === `team-week:${last}`);
  assert.equal(shown.kind, "team");
  assert.match(shown.title, /^Team week/);
});

test("admins export standings and search can find Teams", async () => {
  const csv = (await request("GET", "/api/admin/teams/export", { token: "master" })).data;
  const text = Buffer.from(csv.data, "base64").toString("utf8");
  assert.match(text, /^place,team,average,players,ranked/);
  assert.match(text, /Choir Team|Youth Team/);
  assert.equal((await request("GET", "/api/admin/teams/export", { token: "ada" })).status, 403);
  const found = (await request("GET", "/api/search?q=teams", { token: "ada" })).data.groups.games;
  assert.equal(found[0].link, "/game?tab=teams");
  const named = (await request("GET", "/api/search?q=Choir%20Team", { token: "ada" })).data.groups.games;
  assert.equal(named[0].title, "Choir Team");
});

test("team screens do not mention being offline", () => {
  for (const file of ["src/pages/TeamsPage.jsx", "src/components/AdminTeams.jsx"]) {
    assert.doesNotMatch(fs.readFileSync(path.join(root, file), "utf8"), /offline|internet|install the app|no connection/i);
  }
});
