import crypto from "node:crypto";
import { getDb, withTransaction } from "./db.js";
import { APP_TIMEZONE, calendarDate, zoneOffsetMinutes } from "./calendar.js";
import { notify } from "./part2.js";
import { requirePermission } from "./permissions.js";
import { gameType } from "./game-registry.js";
import { engineHooks as hooks } from "./game.js";

export const TEAM_GAMES = ["trivia", "who_am_i", "fill_blank", "bible_order", "verse_builder"];
const EPOCH_MONDAY = "2024-01-01";
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const invalid = (message) => fail(400, message);
const str = (value) => (typeof value === "string" ? value : "");
const db = () => getDb();

function addDays(dateText, days) {
  const [year, month, day] = dateText.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

function weekday(dateText) {
  const [year, month, day] = dateText.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

function zonedMidnight(dateText) {
  const [year, month, day] = dateText.split("-").map(Number);
  let utc = Date.UTC(year, month - 1, day, 0, 0, 0);
  for (let i = 0; i < 3; i += 1) {
    const offset = zoneOffsetMinutes(new Date(utc));
    utc = Date.UTC(year, month - 1, day, 0, 0, 0) - offset * 60000;
  }
  return utc;
}

export function mondayOf(value = new Date()) {
  const day = calendarDate(value);
  const wd = weekday(day);
  return addDays(day, wd === 0 ? -6 : 1 - wd);
}

export function weekBounds(monday) {
  return { start: new Date(zonedMidnight(monday)).toISOString(), end: new Date(zonedMidnight(addDays(monday, 7))).toISOString() };
}

function autoGame(monday) {
  const weeks = Math.round((Date.parse(`${monday}T00:00:00Z`) - Date.parse(`${EPOCH_MONDAY}T00:00:00Z`)) / (7 * 864e5));
  return TEAM_GAMES[((weeks % TEAM_GAMES.length) + TEAM_GAMES.length) % TEAM_GAMES.length];
}

export function challengeFor(monday) {
  const row = db().prepare("SELECT game_type, chosen_by FROM team_weeks WHERE week_start = ?").get(monday);
  const key = row?.game_type && TEAM_GAMES.includes(row.game_type) ? row.game_type : autoGame(monday);
  return { week_start: monday, game_type: key, game_name: gameType(key)?.name || key, chosen: Boolean(row?.game_type) };
}

function cooldownDays() {
  return db().prepare("SELECT cooldown_days FROM team_settings WHERE id = 1").get()?.cooldown_days ?? 7;
}

function displayName(userId) {
  return db().prepare("SELECT display_name FROM users WHERE id = ?").get(userId)?.display_name || "Member";
}

function activeCount(teamId) {
  return db().prepare("SELECT COUNT(*) AS n FROM team_members WHERE team_id = ? AND status = 'active'").get(teamId).n;
}

function openMembership(userId) {
  return db().prepare("SELECT * FROM team_members WHERE user_id = ? AND status IN ('pending', 'active') ORDER BY created_at DESC LIMIT 1").get(userId);
}

function lastExit(userId) {
  return db().prepare("SELECT * FROM team_members WHERE user_id = ? AND status IN ('left', 'removed') AND left_at IS NOT NULL ORDER BY left_at DESC LIMIT 1").get(userId);
}

function cooldownLeft(userId, teamId, at = Date.now()) {
  const exit = lastExit(userId);
  if (!exit || exit.team_id === teamId) return 0;
  const days = cooldownDays();
  if (!days) return 0;
  const ready = Date.parse(exit.left_at) + days * 864e5;
  return ready > at ? Math.ceil((ready - at) / 864e5) : 0;
}

function teamRow(id) {
  return db().prepare("SELECT * FROM teams WHERE id = ?").get(id);
}

function publicTeam(team, user) {
  const mine = user ? db().prepare("SELECT role, status FROM team_members WHERE team_id = ? AND user_id = ? AND status IN ('pending', 'active')").get(team.id, user.id) : null;
  return {
    id: team.id,
    name: team.name,
    description: team.description,
    max_members: team.max_members,
    members: activeCount(team.id),
    leader: team.leader_id ? displayName(team.leader_id) : "",
    mine: mine || null,
  };
}

function memberList(teamId) {
  return db().prepare(
    `SELECT team_members.user_id, team_members.role, users.display_name, users.photo_url, users.avatar_url
     FROM team_members JOIN users ON users.id = team_members.user_id
     WHERE team_members.team_id = ? AND team_members.status = 'active'
       AND (users.deleted_at IS NULL OR users.deleted_at = '')
     ORDER BY team_members.role = 'leader' DESC, users.display_name COLLATE NOCASE`
  ).all(teamId).map((row) => ({ name: row.display_name || "Member", role: row.role, user_id: row.user_id, photo_url: row.avatar_url || row.photo_url || "" }));
}

function teamAt(userId, at) {
  return db().prepare(
    `SELECT team_id FROM team_members
     WHERE user_id = ? AND status IN ('active', 'left', 'removed') AND joined_at IS NOT NULL AND joined_at <= ?
       AND (left_at IS NULL OR left_at > ?)
     ORDER BY joined_at DESC LIMIT 1`
  ).get(userId, at, at)?.team_id || null;
}

function triviaRuns(start, end) {
  return db().prepare(
    `SELECT user_id, score, completed_at AS at FROM practice_runs
     WHERE user_id IS NOT NULL AND source = 'online' AND completed_at >= ? AND completed_at < ?`
  ).all(start, end).map((row) => ({ ...row, score: Math.min(100, row.score) }));
}

function engineRuns(type, start, end) {
  const sessions = db().prepare(
    `SELECT id, user_id, updated_at AS at FROM game_engine_sessions
     WHERE user_id IS NOT NULL AND type = ? AND mode = 'practice' AND source = 'online' AND status = 'finished'
       AND updated_at >= ? AND updated_at < ?`
  ).all(type, start, end);
  const points = db().prepare("SELECT level, SUM(points) AS score FROM game_engine_answers WHERE session_id = ? GROUP BY level");
  return sessions.map((session) => {
    const best = points.all(session.id).reduce((max, row) => Math.max(max, row.score), 0);
    return { user_id: session.user_id, score: Math.min(100, best), at: session.at };
  });
}

function bestScores(monday) {
  const challenge = challengeFor(monday);
  const { start, end } = weekBounds(monday);
  const runs = challenge.game_type === "trivia" ? triviaRuns(start, end) : engineRuns(challenge.game_type, start, end);
  const best = new Map();
  for (const run of runs) {
    const teamId = teamAt(run.user_id, run.at);
    if (!teamId) continue;
    const key = `${teamId}\n${run.user_id}`;
    const current = best.get(key);
    if (!current || run.score > current.score) best.set(key, { team_id: teamId, user_id: run.user_id, score: run.score });
  }
  return { challenge, scores: [...best.values()] };
}

function averageOf(scores) {
  const best = [...scores].sort((a, b) => b - a).slice(0, 10);
  if (!best.length) return 0;
  return Math.round((best.reduce((sum, score) => sum + score, 0) / best.length) * 10) / 10;
}

function standingsFor(monday, { snapshot = false } = {}) {
  const week = db().prepare("SELECT finalised_at FROM team_weeks WHERE week_start = ?").get(monday);
  if (snapshot && week?.finalised_at) {
    const rows = db().prepare(
      `SELECT team_week_results.*, teams.name FROM team_week_results JOIN teams ON teams.id = team_week_results.team_id
       WHERE week_start = ? ORDER BY ranked DESC, place ASC, teams.name COLLATE NOCASE`
    ).all(monday);
    return rows.map((row) => ({
      team_id: row.team_id, name: row.name, place: row.place, average: row.average, players: row.players, ranked: Boolean(row.ranked),
      label: row.ranked ? `Place ${row.place}, ${row.name}, average ${row.average} points, ${row.players} players scored` : `${row.name}, Not ranked yet: needs 3 members to play`,
    }));
  }
  const { scores } = bestScores(monday);
  const teams = db().prepare("SELECT id, name FROM teams").all();
  const rows = teams.map((team) => {
    const mine = scores.filter((row) => row.team_id === team.id).map((row) => row.score);
    const ranked = mine.length >= 3;
    return { team_id: team.id, name: team.name, average: averageOf(mine), players: mine.length, ranked, place: null };
  }).filter((row) => row.players > 0 || db().prepare("SELECT active FROM teams WHERE id = ?").get(row.team_id)?.active);
  const ranked = rows.filter((row) => row.ranked).sort((a, b) => b.average - a.average || b.players - a.players || a.name.localeCompare(b.name));
  ranked.forEach((row, index) => { row.place = index + 1; });
  const rest = rows.filter((row) => !row.ranked).sort((a, b) => a.name.localeCompare(b.name));
  return [...ranked, ...rest].map((row) => ({
    ...row,
    label: row.ranked ? `Place ${row.place}, ${row.name}, average ${row.average} points, ${row.players} players scored` : `${row.name}, Not ranked yet: needs 3 members to play`,
  }));
}

function monthWeeks(monday) {
  const month = monday.slice(0, 7);
  const weeks = [];
  let cursor = `${month}-01`;
  cursor = mondayOf(`${cursor}T12:00:00Z`);
  if (cursor.slice(0, 7) !== month) cursor = addDays(cursor, 7);
  const limit = mondayOf(new Date());
  while (cursor.slice(0, 7) === month && cursor <= limit) {
    weeks.push(cursor);
    cursor = addDays(cursor, 7);
  }
  return weeks;
}

function monthStandings(monday) {
  const totals = new Map();
  for (const week of monthWeeks(monday)) {
    const ended = week < mondayOf(new Date()) || db().prepare("SELECT finalised_at FROM team_weeks WHERE week_start = ?").get(week)?.finalised_at;
    for (const row of standingsFor(week, { snapshot: Boolean(ended) })) {
      if (!row.ranked) continue;
      const current = totals.get(row.team_id) || { team_id: row.team_id, name: row.name, sum: 0, weeks: 0, players: 0 };
      current.sum += row.average;
      current.weeks += 1;
      current.players = Math.max(current.players, row.players);
      totals.set(row.team_id, current);
    }
  }
  const ranked = [...totals.values()].map((row) => ({
    team_id: row.team_id, name: row.name, average: Math.round((row.sum / row.weeks) * 10) / 10, players: row.players, ranked: true, weeks: row.weeks,
  })).sort((a, b) => b.average - a.average || a.name.localeCompare(b.name));
  ranked.forEach((row, index) => { row.place = index + 1; });
  return ranked.map((row) => ({
    ...row,
    label: `Place ${row.place}, ${row.name}, average ${row.average} points, ${row.players} players scored`,
  }));
}

function topScorers(monday, teamId) {
  const saved = db().prepare("SELECT finalised_at FROM team_weeks WHERE week_start = ?").get(monday)?.finalised_at;
  const scores = saved
    ? db().prepare("SELECT user_id, score FROM team_week_scores WHERE week_start = ? AND team_id = ?").all(monday, teamId)
    : bestScores(monday).scores.filter((row) => row.team_id === teamId);
  return scores.sort((a, b) => b.score - a.score || displayName(a.user_id).localeCompare(displayName(b.user_id)))
    .slice(0, 10)
    .map((row) => ({ name: displayName(row.user_id), score: row.score }));
}

function writeHall(monday, rows) {
  const contestId = `team-week:${monday}`;
  const top = rows.filter((row) => row.ranked).slice(0, 3);
  const now = new Date().toISOString();
  for (const row of top) {
    db().prepare(
      `INSERT OR IGNORE INTO hall_of_fame (contest_id, place, user_id, name, level, score, prize_text, paid, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'Team', 0, ?)`
    ).run(contestId, row.place, `team:${row.team_id}`, row.name, row.players, Math.round(row.average), now);
  }
}

export function teamHall() {
  const weeks = db().prepare("SELECT DISTINCT week_start FROM team_week_results ORDER BY week_start DESC").all();
  return weeks.map((week) => {
    const contestId = `team-week:${week.week_start}`;
    const places = db().prepare("SELECT place, name, prize_text, paid, level, score FROM hall_of_fame WHERE contest_id = ? ORDER BY place").all(contestId);
    if (!places.length) return null;
    const challenge = challengeFor(week.week_start);
    return { id: contestId, title: `Team week of ${week.week_start}`, ended_at: week.week_start, kind: "team", game_name: challenge.game_name, places };
  }).filter(Boolean);
}

function finaliseWeek(monday) {
  const existing = db().prepare("SELECT finalised_at FROM team_weeks WHERE week_start = ?").get(monday);
  if (existing?.finalised_at) return false;
  const rows = standingsFor(monday);
  const { scores } = bestScores(monday);
  const now = new Date().toISOString();
  withTransaction(() => {
    db().prepare("INSERT INTO team_weeks (week_start, game_type, chosen_by, finalised_at) VALUES (?, ?, NULL, ?) ON CONFLICT(week_start) DO UPDATE SET finalised_at = excluded.finalised_at")
      .run(monday, challengeFor(monday).chosen ? challengeFor(monday).game_type : null, now);
    for (const row of rows) {
      db().prepare(
        `INSERT OR IGNORE INTO team_week_results (week_start, team_id, place, average, players, ranked) VALUES (?, ?, ?, ?, ?, ?)`
      ).run(monday, row.team_id, row.place, row.average, row.players, row.ranked ? 1 : 0);
    }
    for (const score of scores) {
      db().prepare("INSERT OR IGNORE INTO team_week_scores (week_start, team_id, user_id, score) VALUES (?, ?, ?, ?)").run(monday, score.team_id, score.user_id, score.score);
    }
    writeHall(monday, rows);
  });
  return true;
}

function lagosHour(at) {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: APP_TIMEZONE, hour: "2-digit", hourCycle: "h23" }).format(new Date(at)));
}

function notifyWeek(monday, at) {
  const week = db().prepare("SELECT finalised_at, notified_at FROM team_weeks WHERE week_start = ?").get(monday);
  if (!week?.finalised_at || week.notified_at) return 0;
  const nextMonday = addDays(monday, 7);
  if (calendarDate(new Date(at)) < nextMonday) return 0;
  if (calendarDate(new Date(at)) === nextMonday && lagosHour(at) < 6) return 0;
  const results = db().prepare("SELECT team_id, place, ranked FROM team_week_results WHERE week_start = ?").all(monday);
  const byTeam = new Map(results.map((row) => [row.team_id, row]));
  const members = db().prepare("SELECT user_id, team_id FROM team_members WHERE status = 'active'").all();
  const sent = new Set();
  for (const member of members) {
    if (sent.has(member.user_id)) continue;
    const result = byTeam.get(member.team_id);
    if (!result) continue;
    sent.add(member.user_id);
    const place = result.ranked ? `Your team finished in place ${result.place}.` : "Your team was not ranked.";
    notify(member.user_id, "team", `Last week's results are in. ${place}`);
  }
  db().prepare("UPDATE team_weeks SET notified_at = ? WHERE week_start = ?").run(new Date(at).toISOString(), monday);
  return sent.size;
}

export function settleTeams(at = Date.now()) {
  const current = mondayOf(new Date(at));
  const first = db().prepare("SELECT MIN(created_at) AS at FROM teams").get()?.at;
  if (!first) return { finalised: [], notified: 0 };
  let cursor = mondayOf(first);
  const done = [];
  let notified = 0;
  while (cursor < current) {
    if (finaliseWeek(cursor)) done.push(cursor);
    notified += notifyWeek(cursor, at);
    cursor = addDays(cursor, 7);
  }
  return { finalised: done, notified };
}

export function startTeamScheduler() {
  const tick = () => { try { settleTeams(); } catch { console.error("Team week could not be finalised"); } };
  tick();
  setInterval(tick, 60_000).unref();
}

function cleanName(value) {
  const name = str(value).replace(/\s+/g, " ").trim();
  if (name.length < 3 || name.length > 40) invalid("Team name must be 3 to 40 characters");
  return name;
}

function cleanDescription(value) {
  const description = str(value).replace(/\s+/g, " ").trim();
  if (description.length > 140) invalid("Description must be at most 140 characters");
  return description;
}

function cleanMax(value) {
  if (value === "" || value == null) return null;
  const max = Number(value);
  if (!Number.isInteger(max) || max < 1 || max > 500) invalid("Maximum members must be a whole number, or empty");
  return max;
}

function audit(user, action, target) {
  hooks.audit(user.id, action, target);
}

function closeOpen(userId, status, at) {
  const open = openMembership(userId);
  if (!open) return null;
  db().prepare("UPDATE team_members SET status = ?, left_at = ?, role = 'member' WHERE id = ?").run(open.status === "pending" ? "rejected" : status, at, open.id);
  if (open.status === "active") {
    const team = teamRow(open.team_id);
    if (team?.leader_id === userId) db().prepare("UPDATE teams SET leader_id = NULL, updated_at = ? WHERE id = ?").run(at, team.id);
  }
  return open;
}

function addActive(team, userId, role, at) {
  if (team.max_members && activeCount(team.id) >= team.max_members) fail(409, "This team is full");
  db().prepare(
    `INSERT INTO team_members (id, team_id, user_id, role, status, joined_at, created_at) VALUES (?, ?, ?, ?, 'active', ?, ?)`
  ).run(crypto.randomUUID(), team.id, userId, role, at, at);
  if (role === "leader") db().prepare("UPDATE teams SET leader_id = ?, updated_at = ? WHERE id = ?").run(userId, at, team.id);
}

export async function handleTeams(req, res, { requireUser, optionalUser }) {
  const url = new URL(req.url, "http://127.0.0.1");
  const path = url.pathname;
  const method = req.method || "GET";
  const owned = path === "/api/teams" || path.startsWith("/api/teams/") || path === "/api/admin/teams" || path.startsWith("/api/admin/teams/");
  if (!owned) return false;
  const send = (status, body) => { hooks.json(res, status, body); return true; };
  const readJson = async () => {
    const body = await hooks.readBody(req, 16_000);
    return body && typeof body === "object" && !Array.isArray(body) ? body : {};
  };
  if (path.startsWith("/api/admin/teams")) {
    const user = await requireUser(req);
    requirePermission(user, "contests");
    return handleAdmin(method, path, url, user, send, readJson);
  }

  if (method === "GET" && path === "/api/teams") {
    const user = await optionalUser(req);
    const teams = db().prepare("SELECT * FROM teams WHERE active = 1 ORDER BY name COLLATE NOCASE").all().map((team) => publicTeam(team, user));
    const monday = mondayOf(new Date());
    const mine = user ? openMembership(user.id) : null;
    return send(200, {
      teams,
      challenge: challengeFor(monday),
      timezone: APP_TIMEZONE,
      cooldown_days: cooldownDays(),
      me: mine ? { team_id: mine.team_id, role: mine.role, status: mine.status, name: teamRow(mine.team_id)?.name || "" } : null,
    });
  }

  if (method === "GET" && path === "/api/teams/standings") {
    const period = url.searchParams.get("period") || "this";
    const current = mondayOf(new Date());
    if (period === "history") {
      const weeks = db().prepare("SELECT week_start, finalised_at FROM team_weeks WHERE finalised_at IS NOT NULL ORDER BY week_start DESC LIMIT 26").all();
      return send(200, { weeks: weeks.map((week) => ({ ...week, ...challengeFor(week.week_start), standings: standingsFor(week.week_start, { snapshot: true }) })) });
    }
    if (period === "month") return send(200, { period, standings: monthStandings(current), challenge: challengeFor(current) });
    const monday = period === "last" ? addDays(current, -7) : current;
    return send(200, { period, week_start: monday, challenge: challengeFor(monday), standings: standingsFor(monday, { snapshot: period === "last" }) });
  }

  if (method === "GET" && path.startsWith("/api/teams/")) {
    const user = await optionalUser(req);
    const id = path.slice("/api/teams/".length);
    const team = teamRow(id);
    if (!team || !team.active) fail(404, "Team not found");
    const monday = mondayOf(new Date());
    const members = memberList(team.id).map(({ user_id, ...row }) => row);
    const scorers = topScorers(monday, team.id);
    const mine = user ? bestScores(monday).scores.find((row) => row.team_id === team.id && row.user_id === user.id) : null;
    const leader = Boolean(user && team.leader_id === user.id);
    return send(200, {
      team: publicTeam(team, user),
      members,
      scorers,
      contribution: mine ? mine.score : null,
      challenge: challengeFor(monday),
      requests: leader ? pendingRequests(team.id) : [],
    });
  }

  const user = await requireUser(req);
  if (method !== "POST") fail(404, "Not found");
  const body = await readJson();

  if (path === "/api/teams/request") {
    const team = teamRow(str(body.team_id));
    if (!team?.active) fail(404, "Team not found");
    if (openMembership(user.id)) fail(409, "You already belong to a team or have a request waiting");
    const wait = cooldownLeft(user.id, team.id);
    if (wait) fail(409, `You can join a different team in ${wait} ${wait === 1 ? "day" : "days"}`);
    if (team.max_members && activeCount(team.id) >= team.max_members) fail(409, "This team is full");
    const now = new Date().toISOString();
    db().prepare(
      `INSERT INTO team_members (id, team_id, user_id, role, status, created_at) VALUES (?, ?, ?, 'member', 'pending', ?)`
    ).run(crypto.randomUUID(), team.id, user.id, now);
    return send(200, { ok: true, message: "Your request was sent." });
  }

  if (path === "/api/teams/leave") {
    const open = openMembership(user.id);
    if (!open || open.status !== "active") fail(409, "You are not on a team");
    const now = new Date().toISOString();
    closeOpen(user.id, "left", now);
    return send(200, { ok: true, message: "You left the team." });
  }

  if (path === "/api/teams/decide") {
    const team = teamRow(str(body.team_id));
    if (!team) fail(404, "Team not found");
    if (team.leader_id !== user.id) fail(403, "Only the team leader or an admin can decide requests");
    return send(200, decide(team, str(body.user_id), body.approve === true, user.id));
  }

  fail(404, "Not found");
}

function pendingRequests(teamId) {
  return db().prepare(
    `SELECT team_members.user_id, users.display_name FROM team_members JOIN users ON users.id = team_members.user_id
     WHERE team_members.team_id = ? AND team_members.status = 'pending' ORDER BY team_members.created_at`
  ).all(teamId).map((row) => ({ user_id: row.user_id, name: row.display_name || "Member" }));
}

function decide(team, userId, approve, actorId) {
  const request = db().prepare("SELECT * FROM team_members WHERE team_id = ? AND user_id = ? AND status = 'pending'").get(team.id, userId);
  if (!request) fail(404, "Request not found");
  const now = new Date().toISOString();
  if (!approve) {
    db().prepare("UPDATE team_members SET status = 'rejected', decided_by = ?, left_at = ? WHERE id = ?").run(actorId, now, request.id);
    notify(userId, "team", `Your request to join ${team.name} was rejected.`);
    return { ok: true, message: "Request rejected." };
  }
  if (openMembership(userId)?.id !== request.id && openMembership(userId)) fail(409, "This member already belongs to a team");
  if (team.max_members && activeCount(team.id) >= team.max_members) fail(409, "This team is full");
  db().prepare("UPDATE team_members SET status = 'active', joined_at = ?, decided_by = ? WHERE id = ?").run(now, actorId, request.id);
  notify(userId, "team", `Your request to join ${team.name} was approved.`);
  return { ok: true, message: "Request approved." };
}

async function handleAdmin(method, path, url, user, send, readJson) {
  if (method === "GET" && path === "/api/admin/teams") {
    const monday = mondayOf(new Date());
    const teams = db().prepare("SELECT * FROM teams ORDER BY active DESC, name COLLATE NOCASE").all().map((team) => ({
      ...publicTeam(team, null),
      active: Boolean(team.active),
      leader_id: team.leader_id,
      pending: pendingRequests(team.id),
      roster: db().prepare(
        `SELECT team_members.user_id, team_members.role, team_members.status, users.display_name
         FROM team_members JOIN users ON users.id = team_members.user_id
         WHERE team_members.team_id = ? AND team_members.status IN ('pending', 'active')
         ORDER BY team_members.status, users.display_name COLLATE NOCASE`
      ).all(team.id).map((row) => ({
        user_id: row.user_id, name: row.display_name || "Member", role: row.role, status: row.status,
        score: bestScores(monday).scores.find((item) => item.user_id === row.user_id && item.team_id === team.id)?.score ?? null,
      })),
    }));
    const weeks = [];
    let cursor = monday;
    for (let i = 0; i < 8; i += 1) {
      weeks.push(challengeFor(cursor));
      cursor = addDays(cursor, 7);
    }
    return send(200, { teams, cooldown_days: cooldownDays(), weeks, standings: standingsFor(monday), games: TEAM_GAMES.map((key) => ({ key, name: gameType(key)?.name || key })) });
  }

  if (method === "GET" && path === "/api/admin/teams/export") {
    const monday = url.searchParams.get("week") || mondayOf(new Date());
    const rows = standingsFor(monday, { snapshot: monday < mondayOf(new Date()) });
    const csv = ["place,team,average,players,ranked", ...rows.map((row) => [row.place ?? "", csvCell(row.name), row.average, row.players, row.ranked ? "yes" : "no"].join(","))].join("\n");
    return send(200, { filename: `team-standings-${monday}.csv`, mime: "text/csv", data: Buffer.from(csv).toString("base64") });
  }

  if (method !== "POST") fail(404, "Not found");
  const body = await readJson();
  const now = new Date().toISOString();

  if (path === "/api/admin/teams") {
    const name = cleanName(body.name);
    if (db().prepare("SELECT id FROM teams WHERE name = ? COLLATE NOCASE").get(name)) fail(409, "A team with this name already exists");
    const id = crypto.randomUUID();
    db().prepare(
      `INSERT INTO teams (id, name, description, leader_id, max_members, active, created_by, created_at, updated_at) VALUES (?, ?, ?, NULL, ?, 1, ?, ?, ?)`
    ).run(id, name, cleanDescription(body.description), cleanMax(body.max_members), user.id, now, now);
    audit(user, "create_team", id);
    return send(201, { id });
  }

  if (path === "/api/admin/teams/edit") {
    const team = teamRow(str(body.id));
    if (!team) fail(404, "Team not found");
    const name = cleanName(body.name ?? team.name);
    const clash = db().prepare("SELECT id FROM teams WHERE name = ? COLLATE NOCASE AND id != ?").get(name, team.id);
    if (clash) fail(409, "A team with this name already exists");
    const active = body.active == null ? team.active : body.active ? 1 : 0;
    db().prepare("UPDATE teams SET name = ?, description = ?, max_members = ?, active = ?, updated_at = ? WHERE id = ?")
      .run(name, cleanDescription(body.description ?? team.description), body.max_members === undefined ? team.max_members : cleanMax(body.max_members), active, now, team.id);
    audit(user, "edit_team", team.id);
    return send(200, { ok: true });
  }

  if (path === "/api/admin/teams/leader") {
    const team = teamRow(str(body.team_id));
    if (!team) fail(404, "Team not found");
    const userId = str(body.user_id);
    const member = db().prepare("SELECT * FROM team_members WHERE team_id = ? AND user_id = ? AND status = 'active'").get(team.id, userId);
    if (!member) fail(400, "The leader must be an active member of this team");
    withTransaction(() => {
      db().prepare("UPDATE team_members SET role = 'member' WHERE team_id = ? AND role = 'leader'").run(team.id);
      db().prepare("UPDATE team_members SET role = 'leader' WHERE id = ?").run(member.id);
      db().prepare("UPDATE teams SET leader_id = ?, updated_at = ? WHERE id = ?").run(userId, now, team.id);
    });
    audit(user, "team_leader", `${team.id}:${userId}`);
    return send(200, { ok: true });
  }

  if (path === "/api/admin/teams/add") {
    const team = teamRow(str(body.team_id));
    if (!team?.active) fail(404, "Team not found");
    const userId = str(body.user_id);
    if (!db().prepare("SELECT id FROM users WHERE id = ? AND deleted_at IS NULL").get(userId)) fail(404, "Member not found");
    withTransaction(() => {
      const open = openMembership(userId);
      if (open?.status === "active" && open.team_id === team.id) return;
      if (open) closeOpen(userId, "removed", now);
      addActive(teamRow(team.id), userId, "member", now);
    });
    audit(user, "team_add", `${team.id}:${userId}`);
    return send(200, { ok: true });
  }

  if (path === "/api/admin/teams/remove") {
    const open = db().prepare("SELECT * FROM team_members WHERE team_id = ? AND user_id = ? AND status = 'active'").get(str(body.team_id), str(body.user_id));
    if (!open) fail(404, "Member not found");
    closeOpen(open.user_id, "removed", now);
    audit(user, "team_remove", `${open.team_id}:${open.user_id}`);
    return send(200, { ok: true });
  }

  if (path === "/api/admin/teams/move") {
    const team = teamRow(str(body.team_id));
    if (!team?.active) fail(404, "Team not found");
    const userId = str(body.user_id);
    withTransaction(() => {
      const open = openMembership(userId);
      if (open) closeOpen(userId, "removed", now);
      addActive(team, userId, "member", now);
    });
    audit(user, "team_move", `${team.id}:${userId}`);
    return send(200, { ok: true });
  }

  if (path === "/api/admin/teams/decide") {
    const team = teamRow(str(body.team_id));
    if (!team) fail(404, "Team not found");
    audit(user, "team_decide", team.id);
    return send(200, decide(team, str(body.user_id), body.approve === true, user.id));
  }

  if (path === "/api/admin/teams/cooldown") {
    const days = Number(body.days);
    if (!Number.isInteger(days) || days < 0 || days > 90) invalid("Cooldown must be a whole number of days from 0 to 90");
    db().prepare("UPDATE team_settings SET cooldown_days = ? WHERE id = 1").run(days);
    audit(user, "team_cooldown", String(days));
    return send(200, { cooldown_days: days });
  }

  if (path === "/api/admin/teams/week") {
    const monday = str(body.week_start);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(monday) || mondayOf(`${monday}T12:00:00Z`) !== monday) invalid("Choose a Monday");
    const game = str(body.game_type);
    if (game && !TEAM_GAMES.includes(game)) invalid("Choose a challenge game");
    if (db().prepare("SELECT finalised_at FROM team_weeks WHERE week_start = ?").get(monday)?.finalised_at) fail(409, "This week is already finished");
    db().prepare(
      `INSERT INTO team_weeks (week_start, game_type, chosen_by) VALUES (?, ?, ?)
       ON CONFLICT(week_start) DO UPDATE SET game_type = excluded.game_type, chosen_by = excluded.chosen_by`
    ).run(monday, game || null, game ? user.id : null);
    audit(user, "team_week", `${monday}:${game || "auto"}`);
    return send(200, challengeFor(monday));
  }

  fail(404, "Not found");
}

function csvCell(value) {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function teamsAreLive() {
  return Boolean(db().prepare("SELECT 1 FROM teams WHERE active = 1 LIMIT 1").get());
}
