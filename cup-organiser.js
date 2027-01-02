import crypto from "node:crypto";
import { getDb } from "./db.js";
import { isMasterUser } from "./permissions.js";
import { parseMultipart, readRaw } from "./question-import.js";
import { gameType } from "./game-registry.js";
import { allowedSeconds, cupQuestionCount, gameChoices, organiserResults } from "./cup-runtime.js";
import { columnsFor, cupTemplate, parseCupFile, previewCupFile, publicCupQuestion, saveCupItems } from "./cup-questions.js";

const nowIso = () => new Date().toISOString();

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function audit(actorId, action, target) {
  getDb()
    .prepare("INSERT INTO audit_log (id, actor_id, action, target, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(crypto.randomUUID(), actorId, action, String(target || "").slice(0, 500), nowIso());
}

export function isCupOrganiser(user) {
  if (!user?.id || user.deleted_at || user.suspended_at) return false;
  return Boolean(getDb().prepare("SELECT 1 FROM cup_organisers WHERE user_id = ?").get(user.id));
}

export function listCupOrganisers() {
  return getDb()
    .prepare(
      `SELECT users.id, users.display_name, users.email, cup_organisers.granted_at
       FROM cup_organisers
       JOIN users ON users.id = cup_organisers.user_id
       WHERE users.deleted_at IS NULL
       ORDER BY users.display_name`
    )
    .all()
    .map((row) => ({
      id: row.id,
      display_name: row.display_name || "Member",
      email: row.email || "",
      granted_at: row.granted_at,
    }));
}

export function setCupOrganiser(actor, userId, enabled) {
  if (!isMasterUser(actor)) fail(403, "Only the master admin can change Cup organiser");
  const member = getDb().prepare("SELECT id, display_name, deleted_at FROM users WHERE id = ?").get(userId);
  if (!member || member.deleted_at) fail(404, "That member is not available");
  if (enabled) {
    getDb()
      .prepare("INSERT OR IGNORE INTO cup_organisers (user_id, granted_by, granted_at) VALUES (?, ?, ?)")
      .run(member.id, actor.id, nowIso());
    audit(actor.id, "grant_cup_organiser", member.id);
  } else {
    getDb().prepare("DELETE FROM cup_organisers WHERE user_id = ?").run(member.id);
    audit(actor.id, "remove_cup_organiser", member.id);
  }
  return { id: member.id, cup_organiser: Boolean(enabled) };
}

function ownCup(user, id) {
  const cup = getDb().prepare("SELECT * FROM contests WHERE id = ? AND organiser_id = ?").get(id, user.id);
  if (!cup) fail(404, "This cup is not available");
  return cup;
}

function questionsOpen(cup) {
  if (cup.questions_locked || cup.status === "live" || cup.status === "ended") return false;
  if (cup.starts_at && Date.now() >= Date.parse(cup.starts_at)) return false;
  return true;
}

function readDetails(body) {
  const title = String(body.title || "").trim();
  if (title.length < 3 || title.length > 80) fail(400, "Give the cup a name of 3 to 80 characters");
  const description = String(body.description || "").trim();
  if (description.length > 300) fail(400, "Keep the short description to 300 characters");
  const prize = String(body.prize_text || "").trim();
  if (prize.length > 160) fail(400, "Keep the prize text to 160 characters");
  const type = gameType(body.game_type);
  if (!type) fail(400, "Choose a game from the list");
  const starts = body.starts_at ? new Date(body.starts_at) : null;
  const ends = body.ends_at ? new Date(body.ends_at) : null;
  if (!starts || Number.isNaN(starts.getTime())) fail(400, "Choose a start date and time in Lagos time");
  if (!ends || Number.isNaN(ends.getTime())) fail(400, "Choose an end date and time in Lagos time");
  if (ends.getTime() <= starts.getTime()) fail(400, "The end must be after the start");
  if (starts.getTime() <= Date.now()) fail(400, "The start cannot be in the past");
  const questionCount = Number(body.question_count);
  if (!Number.isInteger(questionCount) || questionCount < 1 || questionCount > 40) fail(400, "Choose from 1 to 40 questions for each attempt");
  const seconds = Number(body.seconds_per_question);
  if (!allowedSeconds().includes(seconds)) fail(400, `Choose seconds per question from ${allowedSeconds().join(", ")}`);
  const attempts = Number(body.attempts_allowed);
  if (![1, 2, 3].includes(attempts)) fail(400, "Attempts per member must be 1, 2, or 3");
  const joinRule = String(body.join_rule || "all");
  if (!["all", "premium", "team"].includes(joinRule)) fail(400, "Choose who can join");
  let teamId = null;
  if (joinRule === "team") {
    teamId = String(body.join_team_id || "");
    const team = getDb().prepare("SELECT id FROM teams WHERE id = ? AND active = 1").get(teamId);
    if (!team) fail(400, "Choose a team");
  }
  return {
    title,
    description,
    prize_text: prize,
    game_type: type.key,
    starts_at: starts.toISOString(),
    ends_at: ends.toISOString(),
    question_count: questionCount,
    seconds_per_question: seconds,
    attempts_allowed: attempts,
    join_rule: joinRule,
    join_team_id: teamId,
  };
}

function saveDetails(cup, details) {
  getDb().prepare(
    `UPDATE contests SET title = ?, description = ?, prize_text = ?, prize_first = ?, game_type = ?, starts_at = ?, ends_at = ?,
     question_count = ?, seconds_per_question = ?, attempts_allowed = ?, join_rule = ?, join_team_id = ?
     WHERE id = ?`
  ).run(
    details.title, details.description, details.prize_text, details.prize_text, details.game_type, details.starts_at, details.ends_at,
    details.question_count, details.seconds_per_question, details.attempts_allowed, details.join_rule, details.join_team_id, cup.id
  );
}

function cupView(cup) {
  return {
    id: cup.id,
    title: cup.title,
    description: cup.description || "",
    prize_text: cup.prize_text || "",
    game_type: cup.game_type,
    game_name: gameType(cup.game_type)?.name || "Trivia",
    starts_at: cup.starts_at,
    ends_at: cup.ends_at,
    question_count: cup.question_count,
    seconds_per_question: cup.seconds_per_question,
    attempts_allowed: cup.attempts_allowed,
    join_rule: cup.join_rule,
    join_team_id: cup.join_team_id,
    status: cup.status,
    questions: cupQuestionCount(cup.id),
    questions_locked: !questionsOpen(cup),
    organiser_hold: cup.organiser_hold || "",
    hall_approved_at: cup.hall_approved_at || "",
  };
}

async function readUpload(req) {
  const contentType = String(req.headers["content-type"] || "");
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) fail(400, "Choose an Excel or CSV file");
  const raw = await readRaw(req, 2 * 1024 * 1024 + 64 * 1024).catch((error) => {
    if (error.status === 413) fail(413, "The file is larger than 2 MB");
    throw error;
  });
  const { file } = parseMultipart(raw, contentType);
  if (!file?.filename) fail(400, "Choose an Excel or CSV file");
  if (file.body.length > 2 * 1024 * 1024) fail(413, "The file is larger than 2 MB");
  const name = file.filename.split(/[/\\]/).pop();
  if (!/\.(xlsx|csv)$/i.test(name)) fail(400, "Upload an Excel or CSV file");
  return { name, buffer: file.body };
}

function oneQuestionCsv(gameKey, fields) {
  const columns = columnsFor(gameKey);
  const quote = (value) => {
    const text = String(value ?? "");
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return `${columns.join(",")}\n${columns.map((column) => quote(fields?.[column] || "")).join(",")}\n`;
}

function csvResults(rows) {
  const lines = [["rank", "name", "score", "time"].join(",")];
  for (const row of rows) {
    const name = /[",\n]/.test(row.name) ? `"${row.name.replace(/"/g, '""')}"` : row.name;
    lines.push([row.rank, name, row.score, row.time_seconds].join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}

export async function handleCupOrganiser(req, res, { requireUser, readBody, json }) {
  const url = new URL(req.url, "http://localhost");
  const path = url.pathname;
  const method = req.method || "GET";
  const owned =
    path === "/api/admin/cup-organisers" ||
    path === "/api/admin/organiser-cups" ||
    path.startsWith("/api/admin/organiser-cups/") ||
    path === "/api/organiser/cups" ||
    path.startsWith("/api/organiser/");
  if (!owned) return false;

  const user = await requireUser(req);

  if (path === "/api/admin/cup-organisers") {
    if (!isMasterUser(user)) fail(403, "Only the master admin can change Cup organiser");
    if (method === "GET") {
      json(res, 200, { organisers: listCupOrganisers() });
      return true;
    }
    if (method === "POST") {
      const body = await readBody(req);
      json(res, 200, setCupOrganiser(user, String(body.user_id || ""), body.enabled !== false));
      return true;
    }
    fail(405, "Method not allowed");
  }

  if (path === "/api/admin/organiser-cups" || path.startsWith("/api/admin/organiser-cups/")) {
    if (!isMasterUser(user)) fail(403, "Only the master admin can do that");
    if (method === "GET" && path === "/api/admin/organiser-cups") {
      const cups = getDb().prepare("SELECT * FROM contests WHERE organiser_id IS NOT NULL ORDER BY created_at DESC").all().map((cup) => ({
        ...cupView(cup),
        organiser_name: getDb().prepare("SELECT display_name FROM users WHERE id = ?").get(cup.organiser_id)?.display_name || "Member",
      }));
      json(res, 200, { cups });
      return true;
    }
    const body = method === "POST" ? await readBody(req) : {};
    const cup = getDb().prepare("SELECT * FROM contests WHERE id = ? AND organiser_id IS NOT NULL").get(String(body.id || path.split("/").pop()));
    if (!cup) fail(404, "This cup is not available");
    if (method === "POST" && path === "/api/admin/organiser-cups/suspend") {
      getDb().prepare("UPDATE contests SET organiser_hold = 'suspended' WHERE id = ?").run(cup.id);
      audit(user.id, "suspend_organiser_cup", cup.id);
      json(res, 200, { ok: true });
      return true;
    }
    if (method === "POST" && path === "/api/admin/organiser-cups/close") {
      const { forceEndContest } = await import("./game.js");
      forceEndContest(cup.id);
      audit(user.id, "close_organiser_cup", cup.id);
      json(res, 200, { ok: true });
      return true;
    }
    if (method === "POST" && path === "/api/admin/organiser-cups/approve-hall") {
      if (cup.status !== "ended") fail(409, "Close the cup before approving the Hall of Fame");
      getDb().prepare("UPDATE contests SET hall_approved_at = ? WHERE id = ?").run(nowIso(), cup.id);
      const { writeApprovedHall } = await import("./game.js");
      writeApprovedHall(cup.id);
      audit(user.id, "approve_organiser_hall", cup.id);
      json(res, 200, { ok: true });
      return true;
    }
    fail(404, "This is not available right now. Please try again.");
  }

  const ownsAny = Boolean(getDb().prepare("SELECT 1 FROM contests WHERE organiser_id = ? LIMIT 1").get(user.id));
  if (!isCupOrganiser(user) && !ownsAny) fail(403, "Cup organiser permission required");

  if (method === "GET" && path === "/api/organiser/options") {
    const teams = getDb().prepare("SELECT id, name FROM teams WHERE active = 1 ORDER BY name COLLATE NOCASE").all();
    json(res, 200, { games: gameChoices(), teams, can_create: isCupOrganiser(user) });
    return true;
  }

  if (method === "GET" && path.startsWith("/api/organiser/templates/")) {
    const gameKey = path.slice("/api/organiser/templates/".length);
    if (!gameType(gameKey)) fail(400, "Choose a game from the list");
    json(res, 200, await cupTemplate(gameKey, url.searchParams.get("format") === "xlsx" ? "xlsx" : "csv"));
    return true;
  }

  if (method === "GET" && path === "/api/organiser/cups") {
    const cups = getDb()
      .prepare("SELECT * FROM contests WHERE organiser_id = ? ORDER BY created_at DESC")
      .all(user.id)
      .map(cupView);
    json(res, 200, { cups, can_create: isCupOrganiser(user) });
    return true;
  }

  if (method === "POST" && path === "/api/organiser/cups") {
    if (!isCupOrganiser(user)) fail(403, "Cup organiser permission required");
    const details = readDetails(await readBody(req));
    const id = crypto.randomUUID();
    getDb().prepare(
      `INSERT INTO contests (id, title, created_at, description, starts_at, status, game_type, organiser_id, ends_at, question_count, seconds_per_question, attempts_allowed, join_rule, join_team_id, prize_text, prize_first)
       VALUES (?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, details.title, nowIso(), details.description, details.starts_at, details.game_type, user.id, details.ends_at, details.question_count, details.seconds_per_question, details.attempts_allowed, details.join_rule, details.join_team_id, details.prize_text, details.prize_text);
    audit(user.id, "create_organiser_cup", id);
    json(res, 201, { cup: cupView(getDb().prepare("SELECT * FROM contests WHERE id = ?").get(id)) });
    return true;
  }

  const cupMatch = path.match(/^\/api\/organiser\/cups\/([^/]+)(?:\/(.*))?$/);
  if (!cupMatch) fail(404, "This is not available right now. Please try again.");
  const cup = ownCup(user, cupMatch[1]);
  const action = cupMatch[2] || "";

  if (method === "GET" && !action) {
    json(res, 200, { cup: cupView(cup), questions: getDb().prepare("SELECT * FROM cup_questions WHERE contest_id = ? ORDER BY created_at").all(cup.id).map(publicCupQuestion) });
    return true;
  }

  if (method === "POST" && action === "details") {
    if (cup.status !== "draft") fail(409, "This cup is already published");
    saveDetails(cup, readDetails(await readBody(req)));
    json(res, 200, { cup: cupView(getDb().prepare("SELECT * FROM contests WHERE id = ?").get(cup.id)) });
    return true;
  }

  if (method === "POST" && action === "publish") {
    if (!isCupOrganiser(user)) fail(403, "Cup organiser permission required");
    if (cup.status !== "draft") fail(409, "This cup is already published");
    readDetails({
      title: cup.title,
      description: cup.description,
      prize_text: cup.prize_text,
      game_type: cup.game_type,
      starts_at: cup.starts_at,
      ends_at: cup.ends_at,
      question_count: cup.question_count,
      seconds_per_question: cup.seconds_per_question,
      attempts_allowed: cup.attempts_allowed,
      join_rule: cup.join_rule,
      join_team_id: cup.join_team_id,
    });
    const count = cupQuestionCount(cup.id);
    if (count < Number(cup.question_count)) fail(400, `Add at least ${cup.question_count} questions before publishing`);
    getDb().prepare("UPDATE contests SET status = 'scheduled' WHERE id = ?").run(cup.id);
    audit(user.id, "publish_organiser_cup", cup.id);
    json(res, 200, { cup: cupView(getDb().prepare("SELECT * FROM contests WHERE id = ?").get(cup.id)) });
    return true;
  }

  if (method === "POST" && (action === "questions/preview" || action === "questions/confirm")) {
    if (!questionsOpen(cup)) fail(409, "Questions are locked because this cup has started");
    const upload = await readUpload(req);
    const parsed = await parseCupFile(cup.game_type, upload.name, upload.buffer);
    const preview = previewCupFile(parsed, upload.name);
    if (action === "questions/preview") {
      json(res, 200, preview);
      return true;
    }
    if (parsed.errors.length) {
      json(res, 400, { ...preview, error: parsed.errors[0] });
      return true;
    }
    const saved = saveCupItems(cup.id, cup.game_type, parsed.items);
    audit(user.id, "upload_cup_questions", `${cup.id} ${saved}`);
    json(res, 200, { ...preview, saved, questions: cupQuestionCount(cup.id) });
    return true;
  }

  if (method === "POST" && action === "questions") {
    if (!questionsOpen(cup)) fail(409, "Questions are locked because this cup has started");
    const body = await readBody(req);
    const parsed = await parseCupFile(cup.game_type, "one.csv", Buffer.from(oneQuestionCsv(cup.game_type, body.fields)));
    if (parsed.errors.length || !parsed.items.length) fail(400, parsed.errors[0] || "Check this question");
    saveCupItems(cup.id, cup.game_type, parsed.items);
    json(res, 200, { questions: cupQuestionCount(cup.id) });
    return true;
  }

  if (method === "POST" && action === "questions/edit") {
    if (!questionsOpen(cup)) fail(409, "Questions are locked because this cup has started");
    const body = await readBody(req);
    const row = getDb().prepare("SELECT * FROM cup_questions WHERE id = ? AND contest_id = ?").get(String(body.id || ""), cup.id);
    if (!row) fail(404, "That question is not in this cup");
    const parsed = await parseCupFile(cup.game_type, "one.csv", Buffer.from(oneQuestionCsv(cup.game_type, body.fields)));
    if (parsed.errors.length || !parsed.items.length) fail(400, parsed.errors[0] || "Check this question");
    const item = parsed.items[0];
    getDb().prepare("UPDATE cup_questions SET difficulty = ?, topic = ?, fields = ?, payload = ?, dedupe_key = ?, updated_at = ? WHERE id = ?")
      .run(item.difficulty, item.topic || "", JSON.stringify(item.fields), JSON.stringify(item.payload), item.dedupe_key, nowIso(), row.id);
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "POST" && action === "questions/remove") {
    if (!questionsOpen(cup)) fail(409, "Questions are locked because this cup has started");
    const body = await readBody(req);
    getDb().prepare("DELETE FROM cup_questions WHERE id = ? AND contest_id = ?").run(String(body.id || ""), cup.id);
    json(res, 200, { questions: cupQuestionCount(cup.id) });
    return true;
  }

  if (method === "GET" && (action === "results" || action === "results.csv")) {
    const rows = organiserResults(cup.id);
    if (action === "results.csv") {
      res.writeHead(200, { "content-type": "text/csv; charset=utf-8", "content-disposition": "attachment; filename=\"cup-results.csv\"", "cache-control": "no-store" });
      res.end(csvResults(rows));
      return true;
    }
    json(res, 200, { results: rows.map(({ user_id, ...row }) => row) });
    return true;
  }

  fail(404, "This is not available right now. Please try again.");
}

