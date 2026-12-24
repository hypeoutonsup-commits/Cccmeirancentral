import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getDb } from "./db.js";
import { verifyIdToken } from "./auth-verify.js";
import { flags, notify } from "./part2.js";
import { activatePermissions, requirePermission } from "./permissions.js";
import { isPublicMediaUrl, putPublicObject, readObjectBytes, storageProvider } from "./storage.js";
import { SAFETY_MESSAGE, inspectUpload } from "./file-safety.js";

const root = path.dirname(fileURLToPath(import.meta.url));
const storeDir = path.join(root, "data", "worldwide");
const SOURCE = "https://celestialchurch.com";
const FACTS_URL = "https://celestialchurch.com/some-amazing-facts-about-celestial-church-of-christ/";
const OFFICIAL_CONSTITUTION = "https://celestialchurch.com/wp-content/uploads/2018/01/Constitution-Celestial-Church-of-Christ.pdf";
const FALLBACK_CONSTITUTION = "https://celestialweekly.com/wp-content/uploads/2017/04/ccc-constitution.pdf";

function nowIso() {
  return new Date().toISOString();
}

function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 2_000_000) {
        reject(Object.assign(new Error("Request too large"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(Object.assign(new Error("Invalid JSON"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function audit(actorId, action, target) {
  getDb()
    .prepare("INSERT INTO audit_log (id, actor_id, action, target, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(crypto.randomUUID(), actorId, action, String(target || "").slice(0, 500), nowIso());
}

async function optionalUser(req) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return null;
  const identity = await verifyIdToken(token);
  const db = getDb();
  let user = db.prepare("SELECT * FROM users WHERE id = ?").get(identity.uid);
  if (!user) {
    if (flags().auth_signup_flow_enabled) return null;
    db.prepare(
      `INSERT INTO users (id, email, display_name, photo_url, role, created_at)
       VALUES (?, ?, ?, ?, 'member', ?)`
    ).run(identity.uid, identity.email || "", identity.name || "", identity.picture || "", nowIso());
    user = db.prepare("SELECT * FROM users WHERE id = ?").get(identity.uid);
  }
  if (!user || user.deleted_at || user.suspended_at) return null;
  activatePermissions(user);
  return db.prepare("SELECT * FROM users WHERE id = ?").get(identity.uid);
}

async function requireUser(req) {
  const user = await optionalUser(req);
  if (!user) {
    const error = new Error("Please login");
    error.status = 401;
    throw error;
  }
  return user;
}

function pageText(file, startMarker) {
  const raw = fs.readFileSync(path.join(root, "seed", file), "utf8");
  const start = raw.indexOf(startMarker);
  const sliced = start >= 0 ? raw.slice(start) : raw;
  return sliced.replace(/\nShare\s*$/m, "").trim();
}

function clauseBlock(clause) {
  return `Clause ${clause.number}\n${clause.text}`;
}

function buildLessons() {
  const data = JSON.parse(fs.readFileSync(path.join(root, "seed", "constitution.json"), "utf8"));
  const byNumber = new Map(data.clauses.map((clause) => [clause.number, clause]));
  const range = (from, to) => {
    const parts = [];
    for (let n = from; n <= to; n += 1) {
      const clause = byNumber.get(n);
      if (clause) parts.push(clauseBlock(clause));
    }
    return parts.join("\n\n");
  };
  const lessons = [];
  lessons.push({
    day: 1,
    title: "Deed, schedules, and clauses 1 to 9",
    clause_from: 1,
    clause_to: 9,
    body: `${data.preamble}\n\n${range(1, 9)}`,
  });
  const history = [];
  for (let n = 10; n <= 90; n += 1) history.push(n);
  const base = Math.floor(history.length / 8);
  let extra = history.length % 8;
  let cursor = 0;
  for (let day = 2; day <= 9; day += 1) {
    const take = base + (extra > 0 ? 1 : 0);
    extra -= 1;
    const slice = history.slice(cursor, cursor + take);
    cursor += take;
    lessons.push({
      day,
      title: `Foundation history, clauses ${slice[0]} to ${slice[slice.length - 1]}`,
      clause_from: slice[0],
      clause_to: slice[slice.length - 1],
      body: range(slice[0], slice[slice.length - 1]),
    });
  }
  // Clause 99 stays whole: a clause is never split. Day 11 is clauses 95 to 99, and day 12 starts at clause 100.
  const days = [
    [10, 91, 94, "Clauses 91 to 94"],
    [11, 95, 99, "Clauses 95 to 99"],
    [12, 100, 106, "Clauses 100 to 106"],
    [13, 107, 111, "Clauses 107 to 111"],
    [14, 112, 126, "Clauses 112 to 126"],
    [15, 127, 142, "Clauses 127 to 142"],
    [16, 143, 155, "Clauses 143 to 155"],
    [17, 156, 163, "Clauses 156 to 163"],
    [18, 164, 170, "Clauses 164 to 170"],
    [19, 171, 176, "Clauses 171 to 176"],
    [20, 177, 182, "Clauses 177 to 182"],
    [21, 183, 188, "Clauses 183 to 188"],
    [22, 189, 194, "Clauses 189 to 194"],
    [23, 195, 197, "Clauses 195 to 197"],
    [24, 198, 200, "Clauses 198 to 200"],
  ];
  for (const [day, from, to, title] of days) {
    lessons.push({ day, title, clause_from: from, clause_to: to, body: range(from, to) });
  }
  lessons.push({
    day: 25,
    title: "Appendix",
    clause_from: null,
    clause_to: null,
    body: data.appendix,
  });
  const weeks = [
    [26, 1, 7, "Revision: days 1 to 7"],
    [27, 8, 14, "Revision: days 8 to 14"],
    [28, 15, 21, "Revision: days 15 to 21"],
    [29, 22, 25, "Revision: days 22 to 25"],
  ];
  for (const [day, from, to, title] of weeks) {
    const lines = lessons
      .filter((lesson) => lesson.day >= from && lesson.day <= to)
      .map((lesson) => `Day ${lesson.day}: ${lesson.title}`);
    lines.push("Open the Constitution quiz from Game when questions are approved.");
    lessons.push({ day, title, clause_from: null, clause_to: null, body: lines.join("\n") });
  }
  lessons.push({
    day: 30,
    title: "Revision: the whole Constitution",
    clause_from: null,
    clause_to: null,
    body: lessons
      .filter((lesson) => lesson.day <= 25)
      .map((lesson) => `Day ${lesson.day}: ${lesson.title}`)
      .join("\n"),
  });
  return lessons;
}

async function fetchBytes(url) {
  if (process.env.WORLDWIDE_SKIP_FETCH === "1") return null;
  const response = await fetch(url, { signal: AbortSignal.timeout(20000), redirect: "follow" });
  if (!response.ok) return null;
  const type = response.headers.get("content-type") || "";
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length) return null;
  if (type.includes("text/html") && bytes.slice(0, 20).toString("utf8").includes("<")) return null;
  return bytes;
}

async function storeFile(id, bytes, contentType) {
  fs.mkdirSync(storeDir, { recursive: true });
  const local = path.join(storeDir, id);
  fs.writeFileSync(local, bytes);
  let fileUrl = `/api/worldwide/file/${id}`;
  if (storageProvider() === "r2") {
    try {
      const remote = await putPublicObject(`worldwide/${id}`, bytes, contentType);
      if (remote) fileUrl = remote;
    } catch (error) {
      console.error("Worldwide storage copy failed", error.message);
    }
  }
  return fileUrl;
}

function upsertDocument(row) {
  const existing = getDb().prepare("SELECT id FROM worldwide_documents WHERE id = ?").get(row.id);
  if (existing) return;
  getDb()
    .prepare(
      `INSERT INTO worldwide_documents
       (id, title, summary, source_url, file_url, body_text, kind, hidden, sort_order, fetch_status, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
    )
    .run(row.id, row.title, row.summary, row.source_url, row.file_url || null, row.body_text || null, row.kind, row.sort_order, row.fetch_status, nowIso());
}

export async function seedWorldwide() {
  fs.mkdirSync(storeDir, { recursive: true });
  const docs = getDb().prepare("SELECT COUNT(*) AS count FROM worldwide_documents").get().count;
  if (!docs) {
    const constitutionLocal = path.join(root, "seed", "constitution.pdf");
    let constitutionBytes = fs.existsSync(constitutionLocal) ? fs.readFileSync(constitutionLocal) : null;
    let constitutionSource = OFFICIAL_CONSTITUTION;
    const official = await fetchBytes(OFFICIAL_CONSTITUTION);
    if (official) {
      constitutionBytes = official;
    } else if (!constitutionBytes) {
      constitutionBytes = await fetchBytes(FALLBACK_CONSTITUTION);
      constitutionSource = FALLBACK_CONSTITUTION;
    } else {
      constitutionSource = FALLBACK_CONSTITUTION;
    }
    const constitutionUrl = constitutionBytes ? await storeFile("constitution.pdf", constitutionBytes, "application/pdf") : null;

    const sundayUrl = "https://celestialchurch.com/wp-content/uploads/2018/01/Celestial-Church-of-Christ-Order-of-Service-Sunday.pdf";
    const weekdayUrl = "https://celestialchurch.com/wp-content/uploads/2018/01/Celestial-Church-of-Christ-Order-of-Service-wednesday-friday.pdf";
    const sunday = await fetchBytes(sundayUrl);
    const weekday = await fetchBytes(weekdayUrl);
    const sundayFile = sunday ? await storeFile("order-sunday.pdf", sunday, "application/pdf") : null;
    const weekdayFile = weekday ? await storeFile("order-weekday.pdf", weekday, "application/pdf") : null;

    upsertDocument({
      id: "order-sunday",
      title: "Order of Service for Sunday",
      summary: "The Sunday order of service of the Celestial Church of Christ.",
      source_url: "https://celestialchurch.com/documents/",
      file_url: sundayFile,
      kind: "pdf",
      sort_order: 1,
      fetch_status: sundayFile ? "stored" : "missing",
    });
    upsertDocument({
      id: "order-weekday",
      title: "Order of Service for Wednesday and Friday",
      summary: "The Wednesday and Friday order of service of the Celestial Church of Christ.",
      source_url: "https://celestialchurch.com/documents/",
      file_url: weekdayFile,
      kind: "pdf",
      sort_order: 2,
      fetch_status: weekdayFile ? "stored" : "missing",
    });
    upsertDocument({
      id: "naming",
      title: "Order of Service for Naming Ceremony",
      summary: "The naming ceremony order of service, as published by Celestial Church of Christ Worldwide.",
      source_url: "https://celestialchurch.com/document/order-of-service-for-naming-ceremony-in-celestial-church/",
      body_text: pageText("naming.txt", "Order Of Service For Naming Ceremony In Celestial Church"),
      kind: "page",
      sort_order: 3,
      fetch_status: "stored",
    });
    upsertDocument({
      id: "tenets",
      title: "Lecture on the Tenets",
      summary: "The lecture on the tenets of the Celestial Church of Christ.",
      source_url: "https://celestialchurch.com/document/lecture-on-the-tenets-of-celestial-church-of-christ/",
      body_text: pageText("tenets.txt", "Lecture on the Tenets of Celestial Church of Christ\nDELIVERED"),
      kind: "page",
      sort_order: 4,
      fetch_status: "stored",
    });
    upsertDocument({
      id: "constitution",
      title: "Constitution of the Celestial Church of Christ",
      summary: "The Constitution of the Celestial Church of Christ, Nigeria Diocese, 1980.",
      source_url: constitutionSource === OFFICIAL_CONSTITUTION ? "https://celestialchurch.com/documents/" : FALLBACK_CONSTITUTION,
      file_url: constitutionUrl,
      kind: "pdf",
      sort_order: 5,
      fetch_status: constitutionUrl ? (constitutionSource === OFFICIAL_CONSTITUTION ? "stored" : "fallback") : "missing",
    });
  }

  if (!getDb().prepare("SELECT id FROM worldwide_about WHERE id = 1").get()) {
    getDb().prepare("INSERT INTO worldwide_about (id, body, source_url, updated_at) VALUES (1, '', ?, ?)").run(SOURCE, nowIso());
  }

  if (!getDb().prepare("SELECT id FROM worldwide_facts WHERE id = 1").get()) {
    const body = fs.readFileSync(path.join(root, "seed", "facts.txt"), "utf8").trim();
    getDb().prepare("INSERT INTO worldwide_facts (id, body, source_url, updated_at) VALUES (1, ?, ?, ?)").run(body, FACTS_URL, nowIso());
  }

  if (!getDb().prepare("SELECT day FROM constitution_lessons WHERE day = 1").get()) {
    const insert = getDb().prepare(
      "INSERT INTO constitution_lessons (day, title, clause_from, clause_to, body, key_points) VALUES (?, ?, ?, ?, ?, '')"
    );
    for (const lesson of buildLessons()) {
      insert.run(lesson.day, lesson.title, lesson.clause_from, lesson.clause_to, lesson.body);
    }
  }
}

function publicDoc(row) {
  return {
    id: row.id,
    title: row.title,
    summary: row.summary,
    source_url: row.source_url,
    kind: row.kind,
    hidden: Boolean(row.hidden),
    sort_order: row.sort_order,
    fetch_status: row.fetch_status,
    readable: Boolean(row.file_url || row.body_text),
    file_path: row.file_url || row.body_text ? `/api/worldwide/documents/${row.id}` : null,
    download_path: row.file_url ? `/api/worldwide/file/${row.id}` : null,
    source_credit: "Source: Celestial Church of Christ Worldwide (celestialchurch.com)",
    source_home: SOURCE,
  };
}

function constitutionState(userId) {
  return getDb().prepare("SELECT * FROM constitution_state WHERE user_id = ?").get(userId) || {
    user_id: userId,
    last_read_at: null,
    streak: 0,
    longest_streak: 0,
    last_day: 0,
  };
}

function hoursBetween(later, earlier) {
  return (new Date(later).getTime() - new Date(earlier).getTime()) / 36e5;
}

export function constitutionSummary(userId) {
  const state = constitutionState(userId);
  return {
    constitution_streak: state.streak || 0,
    constitution_longest: state.longest_streak || 0,
    constitution_day: state.last_day || 0,
  };
}

function quizCount(day) {
  return getDb()
    .prepare("SELECT COUNT(*) AS count FROM question_bank WHERE lesson_day = ? AND active = 1 AND status = 'approved' AND hidden_at IS NULL")
    .get(day).count;
}

function shuffle(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function publicQuizQuestion(session, question) {
  const order = JSON.parse(session.option_order || "[]");
  const map = { a: question.option_a, b: question.option_b, c: question.option_c, d: question.option_d };
  const total = JSON.parse(session.question_ids || "[]").length;
  return {
    id: question.id,
    question: question.question,
    options: order.map((key, index) => ({ index, text: map[key] })),
    token: session.question_token,
    question_number: session.question_index + 1,
    total,
    score: session.score,
  };
}

function serveQuizQuestion(session) {
  const ids = JSON.parse(session.question_ids || "[]");
  const questionId = ids[session.question_index];
  if (!questionId) {
    getDb().prepare("UPDATE lesson_quiz_sessions SET status = 'finished', current_question_id = NULL, question_token = NULL WHERE id = ?").run(session.id);
    return getDb().prepare("SELECT * FROM lesson_quiz_sessions WHERE id = ?").get(session.id);
  }
  const order = shuffle(["a", "b", "c", "d"]);
  const token = crypto.randomBytes(16).toString("hex");
  getDb()
    .prepare(
      `UPDATE lesson_quiz_sessions
       SET current_question_id = ?, option_order = ?, question_token = ?, answered = 0
       WHERE id = ?`
    )
    .run(questionId, JSON.stringify(order), token, session.id);
  return getDb().prepare("SELECT * FROM lesson_quiz_sessions WHERE id = ?").get(session.id);
}

function lessonAccess(userId) {
  const state = constitutionState(userId);
  const read = getDb().prepare("SELECT day, read_at, best_quiz_score FROM constitution_progress WHERE user_id = ? ORDER BY day").all(userId);
  const readDays = new Set(read.map((row) => row.day));
  const lessons = getDb().prepare("SELECT day, title, clause_from, clause_to, key_points FROM constitution_lessons ORDER BY day").all();
  return lessons.map((lesson) => {
    const previous = lesson.day === 1 ? null : read.find((row) => row.day === lesson.day - 1);
    const progress = read.find((row) => row.day === lesson.day);
    const unlocked =
      lesson.day === 1 ||
      (previous && hoursBetween(nowIso(), previous.read_at) >= 24) ||
      readDays.has(lesson.day);
    return {
      ...lesson,
      read: readDays.has(lesson.day),
      unlocked: Boolean(unlocked),
      locked_reason: unlocked ? "" : "Unlocks tomorrow",
      quiz_count: quizCount(lesson.day),
      best_quiz_score: progress?.best_quiz_score ?? null,
    };
  });
}

export async function handleWorldwide(req, res) {
  const url = new URL(req.url, "http://127.0.0.1");
  const pathName = url.pathname;
  const method = req.method || "GET";
  const owned =
    pathName.startsWith("/api/worldwide") ||
    pathName.startsWith("/api/constitution") ||
    pathName.startsWith("/api/admin/worldwide");
  if (!owned) return false;

  if (method === "GET" && pathName === "/api/worldwide/documents") {
    const rows = getDb().prepare("SELECT * FROM worldwide_documents WHERE hidden = 0 ORDER BY sort_order, title").all();
    json(res, 200, { documents: rows.map(publicDoc) });
    return true;
  }

  if (method === "GET" && pathName.startsWith("/api/worldwide/documents/")) {
    const id = decodeURIComponent(pathName.slice("/api/worldwide/documents/".length));
    const row = getDb().prepare("SELECT * FROM worldwide_documents WHERE id = ? AND hidden = 0").get(id);
    if (!row) {
      json(res, 404, { error: "Document not found" });
      return true;
    }
    json(res, 200, { document: { ...publicDoc(row), body_text: row.body_text || "" } });
    return true;
  }

  if (method === "GET" && pathName.startsWith("/api/worldwide/file/")) {
    const id = decodeURIComponent(pathName.slice("/api/worldwide/file/".length));
    const row = getDb().prepare("SELECT * FROM worldwide_documents WHERE id = ?").get(id);
    const localName = id === "constitution" ? "constitution.pdf" : id === "order-sunday" ? "order-sunday.pdf" : id === "order-weekday" ? "order-weekday.pdf" : id;
    const local = path.join(storeDir, localName);
    if (fs.existsSync(local)) {
      const bytes = fs.readFileSync(local);
      res.writeHead(200, {
        "content-type": "application/octet-stream",
        "content-disposition": `attachment; filename="${localName}"`,
        "x-content-type-options": "nosniff",
        "cache-control": "private, no-store",
      });
      res.end(bytes);
      return true;
    }
    if (row?.file_url && /^https?:/.test(row.file_url)) {
      const upstream = await fetch(row.file_url);
      if (!upstream.ok) {
        json(res, 502, { error: "File unavailable" });
        return true;
      }
      const bytes = Buffer.from(await upstream.arrayBuffer());
      res.writeHead(200, {
        "content-type": "application/octet-stream",
        "content-disposition": `attachment; filename="${id}.pdf"`,
        "x-content-type-options": "nosniff",
        "cache-control": "private, no-store",
      });
      res.end(bytes);
      return true;
    }
    json(res, 404, { error: "File is not stored yet" });
    return true;
  }

  if (method === "GET" && pathName === "/api/worldwide/about") {
    const about = getDb().prepare("SELECT body, source_url, updated_at FROM worldwide_about WHERE id = 1").get();
    json(res, 200, {
      body: about?.body || "",
      source_url: about?.source_url || SOURCE,
      source_credit: "Source: Celestial Church of Christ Worldwide (celestialchurch.com)",
    });
    return true;
  }

  if (method === "GET" && pathName === "/api/worldwide/facts") {
    const facts = getDb().prepare("SELECT body, source_url, updated_at FROM worldwide_facts WHERE id = 1").get();
    json(res, 200, {
      body: facts?.body || "",
      source_url: facts?.source_url || FACTS_URL,
      source_credit: "Source: Celestial Church of Christ Worldwide (celestialchurch.com)",
    });
    return true;
  }

  if (method === "GET" && pathName === "/api/constitution") {
    const user = await requireUser(req);
    const lessons = lessonAccess(user.id);
    const state = constitutionState(user.id);
    const open = [...lessons].reverse().find((lesson) => lesson.read) || lessons[0];
    const next = lessons.find((lesson) => !lesson.read);
    if (next?.unlocked && state.last_day && next.day === state.last_day + 1) {
      const already = getDb()
        .prepare("SELECT id FROM notifications WHERE user_id = ? AND type = 'constitution' AND body = ?")
        .get(user.id, `Constitution lesson ${next.day} is ready`);
      if (!already) notify(user.id, "constitution", `Constitution lesson ${next.day} is ready`);
    }
    json(res, 200, {
      lessons,
      open_day: open?.day || 1,
      streak: state.streak || 0,
      longest_streak: state.longest_streak || 0,
      last_day: state.last_day || 0,
      finished: (state.last_day || 0) >= 30,
    });
    return true;
  }

  if (method === "POST" && pathName === "/api/constitution/quiz/start") {
    const user = await requireUser(req);
    const body = await readBody(req);
    const day = Number(body.day);
    const access = lessonAccess(user.id).find((lesson) => lesson.day === day);
    if (!access?.unlocked) {
      json(res, 403, { error: "Unlocks tomorrow" });
      return true;
    }
    if (!access.read) {
      json(res, 403, { error: "Mark this lesson as read before the quiz" });
      return true;
    }
    const rows = getDb()
      .prepare("SELECT id FROM question_bank WHERE lesson_day = ? AND active = 1 AND status = 'approved' AND hidden_at IS NULL")
      .all(day)
      .map((row) => row.id);
    if (!rows.length) {
      json(res, 200, { empty: true, message: "Quiz for this lesson is coming soon", day });
      return true;
    }
    const picked = shuffle(rows).slice(0, 10);
    const id = crypto.randomUUID();
    getDb()
      .prepare(
        `INSERT INTO lesson_quiz_sessions
         (id, user_id, day, question_ids, question_index, score, status, created_at)
         VALUES (?, ?, ?, ?, 0, 0, 'playing', ?)`
      )
      .run(id, user.id, day, JSON.stringify(picked), nowIso());
    const session = serveQuizQuestion(getDb().prepare("SELECT * FROM lesson_quiz_sessions WHERE id = ?").get(id));
    const question = getDb().prepare("SELECT * FROM question_bank WHERE id = ?").get(session.current_question_id);
    json(res, 200, { session_id: session.id, day, question: publicQuizQuestion(session, question) });
    return true;
  }

  if (method === "POST" && pathName === "/api/constitution/quiz/answer") {
    const user = await requireUser(req);
    const body = await readBody(req);
    const session = getDb().prepare("SELECT * FROM lesson_quiz_sessions WHERE id = ?").get(body.session_id);
    if (!session || session.user_id !== user.id) {
      json(res, 404, { error: "Quiz not found" });
      return true;
    }
    if (session.status !== "playing" || session.answered) {
      json(res, 409, { error: "This question is already closed" });
      return true;
    }
    if (!body.token || body.token !== session.question_token) {
      json(res, 409, { error: "This question is already closed" });
      return true;
    }
    const question = getDb().prepare("SELECT * FROM question_bank WHERE id = ?").get(session.current_question_id);
    const order = JSON.parse(session.option_order || "[]");
    const optionIndex = Number(body.option);
    const chosen = Number.isInteger(optionIndex) && optionIndex >= 0 && optionIndex < order.length ? order[optionIndex] : null;
    const correct = Boolean(chosen && question && chosen === question.correct);
    const score = session.score + (correct ? 1 : 0);
    const nextIndex = session.question_index + 1;
    const total = JSON.parse(session.question_ids || "[]").length;
    getDb()
      .prepare("UPDATE lesson_quiz_sessions SET answered = 1, score = ?, question_index = ?, question_token = NULL WHERE id = ?")
      .run(score, nextIndex, session.id);
    if (nextIndex >= total) {
      getDb().prepare("UPDATE lesson_quiz_sessions SET status = 'finished', current_question_id = NULL WHERE id = ?").run(session.id);
      const progress = getDb().prepare("SELECT best_quiz_score FROM constitution_progress WHERE user_id = ? AND day = ?").get(user.id, session.day);
      const best = Math.max(progress?.best_quiz_score || 0, score);
      getDb().prepare("UPDATE constitution_progress SET best_quiz_score = ? WHERE user_id = ? AND day = ?").run(best, user.id, session.day);
      json(res, 200, { finished: true, correct, score, total, best_quiz_score: best, day: session.day });
      return true;
    }
    const next = serveQuizQuestion(getDb().prepare("SELECT * FROM lesson_quiz_sessions WHERE id = ?").get(session.id));
    const nextQuestion = getDb().prepare("SELECT * FROM question_bank WHERE id = ?").get(next.current_question_id);
    json(res, 200, { finished: false, correct, score, question: publicQuizQuestion(next, nextQuestion) });
    return true;
  }

  if (method === "GET" && pathName.startsWith("/api/constitution/")) {
    const user = await requireUser(req);
    const day = Number(pathName.slice("/api/constitution/".length));
    const access = lessonAccess(user.id).find((lesson) => lesson.day === day);
    if (!access) {
      json(res, 404, { error: "Lesson not found" });
      return true;
    }
    if (!access.unlocked) {
      json(res, 403, { error: "Unlocks tomorrow", locked: true });
      return true;
    }
    const lesson = getDb().prepare("SELECT * FROM constitution_lessons WHERE day = ?").get(day);
    json(res, 200, { lesson: { ...lesson, read: access.read, quiz_count: access.quiz_count, best_quiz_score: access.best_quiz_score } });
    return true;
  }

  if (method === "POST" && pathName === "/api/constitution/read") {
    const user = await requireUser(req);
    const body = await readBody(req);
    const day = Number(body.day);
    const access = lessonAccess(user.id).find((lesson) => lesson.day === day);
    if (!access?.unlocked) {
      json(res, 403, { error: "Unlocks tomorrow" });
      return true;
    }
    const state = constitutionState(user.id);
    if (access.read) {
      json(res, 200, { ok: true, streak: state.streak, already: true });
      return true;
    }
    if (state.last_read_at && hoursBetween(nowIso(), state.last_read_at) < 24) {
      json(res, 409, { error: "Please wait 24 hours before marking the next lesson", next_available_at: new Date(new Date(state.last_read_at).getTime() + 24 * 36e5).toISOString() });
      return true;
    }
    let streak = 1;
    if (state.last_read_at && hoursBetween(nowIso(), state.last_read_at) <= 48) streak = (state.streak || 0) + 1;
    const longest = Math.max(state.longest_streak || 0, streak);
    const readAt = nowIso();
    getDb()
      .prepare("INSERT INTO constitution_progress (user_id, day, read_at, streak, longest_streak) VALUES (?, ?, ?, ?, ?)")
      .run(user.id, day, readAt, streak, longest);
    getDb()
      .prepare(
        `INSERT INTO constitution_state (user_id, last_read_at, streak, longest_streak, last_day)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET last_read_at = excluded.last_read_at, streak = excluded.streak, longest_streak = excluded.longest_streak, last_day = excluded.last_day`
      )
      .run(user.id, readAt, streak, longest, day);
    json(res, 200, { ok: true, streak, longest_streak: longest, day });
    return true;
  }

  if (method === "POST" && pathName === "/api/constitution/again") {
    const user = await requireUser(req);
    const state = constitutionState(user.id);
    if ((state.last_day || 0) < 30) {
      json(res, 409, { error: "Finish day 30 first" });
      return true;
    }
    getDb().prepare("DELETE FROM constitution_progress WHERE user_id = ?").run(user.id);
    getDb().prepare("UPDATE constitution_state SET last_day = 0, last_read_at = NULL WHERE user_id = ?").run(user.id);
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "GET" && pathName === "/api/admin/worldwide") {
    const user = await requireUser(req);
    requirePermission(user, "about");
    json(res, 200, {
      documents: getDb().prepare("SELECT * FROM worldwide_documents ORDER BY sort_order, title").all(),
      facts: getDb().prepare("SELECT body, source_url FROM worldwide_facts WHERE id = 1").get(),
      about: getDb().prepare("SELECT body, source_url FROM worldwide_about WHERE id = 1").get(),
      lessons: getDb().prepare("SELECT day, title, key_points FROM constitution_lessons ORDER BY day").all(),
    });
    return true;
  }

  if (method === "POST" && pathName === "/api/admin/worldwide/document") {
    const user = await requireUser(req);
    requirePermission(user, "about");
    const body = await readBody(req);
    const id = body.id || crypto.randomUUID();
    const existing = getDb().prepare("SELECT id FROM worldwide_documents WHERE id = ?").get(id);
    if (existing) {
      getDb()
        .prepare(
          `UPDATE worldwide_documents
           SET title = ?, summary = ?, source_url = ?, hidden = ?, sort_order = ?, body_text = COALESCE(?, body_text), updated_at = ?
           WHERE id = ?`
        )
        .run(body.title || "", body.summary || "", body.source_url || SOURCE, body.hidden ? 1 : 0, Number(body.sort_order) || 0, body.body_text ?? null, nowIso(), id);
    } else {
      getDb()
        .prepare(
          `INSERT INTO worldwide_documents
           (id, title, summary, source_url, file_url, body_text, kind, hidden, sort_order, fetch_status, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?)`
        )
        .run(id, body.title || "", body.summary || "", body.source_url || SOURCE, body.file_url || null, body.body_text || "", body.kind || "page", body.hidden ? 1 : 0, Number(body.sort_order) || 0, nowIso());
    }
    audit(user.id, "save_worldwide_document", id);
    json(res, 200, { id });
    return true;
  }

  if (method === "POST" && pathName === "/api/admin/worldwide/document-file") {
    const user = await requireUser(req);
    requirePermission(user, "about");
    const body = await readBody(req);
    const id = String(body.id || "");
    const row = getDb().prepare("SELECT * FROM worldwide_documents WHERE id = ?").get(id);
    if (!row) {
      json(res, 404, { error: "Document not found" });
      return true;
    }
    const fileUrl = String(body.file_url || "");
    if (!isPublicMediaUrl(fileUrl)) {
      json(res, 400, { error: "Upload the file first" });
      return true;
    }
    const bytes = await readObjectBytes(fileUrl, 20 * 1024 * 1024);
    if (!bytes) {
      json(res, 400, { error: "Uploaded file could not be read back from storage" });
      return true;
    }
    try {
      const checked = inspectUpload({ filename: body.filename || "document.pdf", bytes, declaredType: body.content_type || "application/pdf" });
      if (checked.ext !== "pdf") {
        json(res, 400, { error: SAFETY_MESSAGE });
        return true;
      }
    } catch (error) {
      getDb().prepare("INSERT INTO audit_log (id, actor_id, action, target, created_at) VALUES (?, ?, ?, ?, ?)").run(
        crypto.randomUUID(),
        user.id,
        "blocked_upload",
        user.id,
        nowIso()
      );
      json(res, 400, { error: error.blocked ? SAFETY_MESSAGE : error.message || SAFETY_MESSAGE });
      return true;
    }
    const stored = await storeFile(`${id}.pdf`, bytes, "application/pdf");
    getDb()
      .prepare("UPDATE worldwide_documents SET file_url = ?, kind = 'pdf', fetch_status = 'stored', updated_at = ? WHERE id = ?")
      .run(stored, nowIso(), id);
    json(res, 200, { id, file_url: stored });
    return true;
  }

  if (method === "POST" && pathName === "/api/admin/worldwide/about") {
    const user = await requireUser(req);
    requirePermission(user, "about");
    const body = await readBody(req);
    getDb().prepare("UPDATE worldwide_about SET body = ?, updated_at = ? WHERE id = 1").run(String(body.body || ""), nowIso());
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "POST" && pathName === "/api/admin/worldwide/facts") {
    const user = await requireUser(req);
    requirePermission(user, "about");
    const body = await readBody(req);
    getDb().prepare("UPDATE worldwide_facts SET body = ?, updated_at = ? WHERE id = 1").run(String(body.body || ""), nowIso());
    audit(user.id, "edit_worldwide_facts", "facts");
    json(res, 200, { ok: true });
    return true;
  }

  if (method === "POST" && pathName === "/api/admin/worldwide/lesson") {
    const user = await requireUser(req);
    requirePermission(user, "about");
    const body = await readBody(req);
    getDb().prepare("UPDATE constitution_lessons SET key_points = ? WHERE day = ?").run(String(body.key_points || ""), Number(body.day));
    audit(user.id, "edit_constitution_lesson", String(body.day));
    json(res, 200, { ok: true });
    return true;
  }

  json(res, 404, { error: "Not found" });
  return true;
}
