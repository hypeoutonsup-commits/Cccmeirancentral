import crypto from "node:crypto";
import { getDb } from "./db.js";
import { notify } from "./part2.js";
import { requirePermission } from "./permissions.js";
import { canStartNewDay, nextMidnightIso, nextStreak } from "./calendar.js";

const COURSES = new Set(["constitution", "order_of_service"]);
const REVISION_WEEKS = {
  26: [1, 7],
  27: [8, 14],
  28: [15, 21],
  29: [22, 25],
  30: [1, 25],
};

function nowIso() {
  return new Date().toISOString();
}

function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

function audit(actorId, action, target) {
  getDb()
    .prepare("INSERT INTO audit_log (id, actor_id, action, target, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(crypto.randomUUID(), actorId, action, String(target || "").slice(0, 500), nowIso());
}

function shuffle(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function passMark(total) {
  return Math.ceil(Number(total || 0) * 0.7);
}

export function syncConstitutionCourse() {
  const db = getDb();
  const lessons = db.prepare("SELECT day, title, clause_from, clause_to, body, key_points FROM constitution_lessons").all();
  const insert = db.prepare(
    `INSERT OR IGNORE INTO course_lessons (course_key, day, title, clause_from, clause_to, body, key_points, sort_order)
     VALUES ('constitution', ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const lesson of lessons) {
    insert.run(lesson.day, lesson.title, lesson.clause_from, lesson.clause_to, lesson.body, lesson.key_points || "", lesson.day);
  }
}

function courseState(course, userId) {
  return getDb().prepare("SELECT * FROM course_state WHERE course_key = ? AND user_id = ?").get(course, userId) || {
    course_key: course,
    user_id: userId,
    last_read_at: null,
    streak: 0,
    longest_streak: 0,
    last_day: 0,
  };
}

function lessonsFor(course) {
  return getDb()
    .prepare("SELECT day, title, clause_from, clause_to, key_points, body, sort_order FROM course_lessons WHERE course_key = ? ORDER BY sort_order, day")
    .all(course);
}

function lessonQuestions(course, day) {
  const lessons = lessonsFor(course);
  const lesson = lessons.find((item) => item.day === day);
  if (!lesson) return [];
  const week = course === "constitution" ? REVISION_WEEKS[day] : null;
  const sourceDays = week ? lessons.filter((item) => item.day >= week[0] && item.day <= week[1]) : [lesson];
  const dayIds = new Set(sourceDays.map((item) => item.day));
  if (week) dayIds.add(day);
  const rows = getDb()
    .prepare(
      `SELECT id, lesson_day, clause_number, course_key FROM question_bank
       WHERE active = 1 AND status = 'approved' AND hidden_at IS NULL`
    )
    .all();
  return rows
    .filter((row) => {
      const key = row.course_key || "constitution";
      if (key !== course) return false;
      if (row.lesson_day && dayIds.has(row.lesson_day)) return true;
      if (!row.clause_number) return false;
      return sourceDays.some((item) => item.clause_from && item.clause_to && row.clause_number >= item.clause_from && row.clause_number <= item.clause_to);
    })
    .map((row) => row.id);
}

function progressRows(course, userId) {
  return getDb().prepare("SELECT * FROM course_progress WHERE course_key = ? AND user_id = ? ORDER BY day").all(course, userId);
}

export function lessonAccess(course, userId) {
  const state = courseState(course, userId);
  const lessons = lessonsFor(course);
  const progress = progressRows(course, userId);
  return lessons.map((lesson, index) => {
    const previous = index === 0 ? null : lessons[index - 1];
    const previousProgress = previous ? progress.find((row) => row.day === previous.day) : null;
    const mine = progress.find((row) => row.day === lesson.day);
    const previousQuestions = previous ? lessonQuestions(course, previous.day).length : 0;
    const previousPassed = !previous || previousQuestions === 0 || Boolean(previousProgress?.quiz_passed);
    const dayReady = !previous || (previousProgress?.read_at && canStartNewDay(previousProgress.read_at));
    const unlocked = index === 0 || Boolean(mine?.read_at) || Boolean(previousProgress?.read_at && previousPassed && dayReady);
    const quizCount = lessonQuestions(course, lesson.day).length;
    return {
      day: lesson.day,
      title: lesson.title,
      clause_from: lesson.clause_from,
      clause_to: lesson.clause_to,
      key_points: lesson.key_points,
      read: Boolean(mine?.read_at),
      unlocked,
      locked_reason: unlocked ? "" : previousPassed ? "Unlocks tomorrow" : "Pass the previous lesson quiz first",
      quiz_count: quizCount,
      best_quiz_score: mine?.best_quiz_score ?? null,
      quiz_passed: Boolean(mine?.quiz_passed) || quizCount === 0,
      pass_needed: quizCount ? passMark(Math.min(10, quizCount)) : 0,
      next_available_at: unlocked || !previousProgress?.read_at ? null : nextMidnightIso(),
    };
  });
}

export function courseOverview(course, userId) {
  syncConstitutionCourse();
  const lessons = lessonAccess(course, userId);
  const state = courseState(course, userId);
  const open = [...lessons].reverse().find((lesson) => lesson.read) || lessons[0] || null;
  const next = lessons.find((lesson) => !lesson.read);
  if (course === "constitution" && next?.unlocked && state.last_day && next.day === state.last_day + 1) {
    const already = getDb()
      .prepare("SELECT id FROM notifications WHERE user_id = ? AND type = 'constitution' AND body = ?")
      .get(userId, `Constitution lesson ${next.day} is ready`);
    if (!already) notify(userId, "constitution", `Constitution lesson ${next.day} is ready`);
  }
  return {
    course,
    lessons,
    open_day: open?.day || 1,
    streak: state.streak || 0,
    longest_streak: state.longest_streak || 0,
    last_day: state.last_day || 0,
    finished: lessons.length > 0 && (state.last_day || 0) >= lessons[lessons.length - 1].day,
    next_available_at: next && !next.unlocked ? next.next_available_at : null,
  };
}

export function constitutionSummary(userId) {
  syncConstitutionCourse();
  const state = courseState("constitution", userId);
  return {
    constitution_streak: state.streak || 0,
    constitution_longest: state.longest_streak || 0,
    constitution_day: state.last_day || 0,
  };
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
    needed: passMark(total),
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

function saveQuizResult(course, userId, day, score, total) {
  const passed = score >= passMark(total) ? 1 : 0;
  const existing = getDb().prepare("SELECT * FROM course_progress WHERE course_key = ? AND user_id = ? AND day = ?").get(course, userId, day);
  const best = Math.max(existing?.best_quiz_score || 0, score);
  const quizPassed = existing?.quiz_passed || passed;
  if (existing) {
    getDb()
      .prepare("UPDATE course_progress SET best_quiz_score = ?, quiz_passed = ? WHERE course_key = ? AND user_id = ? AND day = ?")
      .run(best, quizPassed, course, userId, day);
  } else {
    getDb()
      .prepare(
        `INSERT INTO course_progress (course_key, user_id, day, read_at, best_quiz_score, quiz_passed, streak, longest_streak)
         VALUES (?, ?, ?, NULL, ?, ?, 0, 0)`
      )
      .run(course, userId, day, best, quizPassed);
  }
  if (course === "constitution") {
    const old = getDb().prepare("SELECT day FROM constitution_progress WHERE user_id = ? AND day = ?").get(userId, day);
    if (old) getDb().prepare("UPDATE constitution_progress SET best_quiz_score = ? WHERE user_id = ? AND day = ?").run(best, userId, day);
  }
  return { best, passed: Boolean(quizPassed) };
}

export function startQuiz(course, user, day) {
  const access = lessonAccess(course, user.id).find((lesson) => lesson.day === day);
  if (!access?.unlocked) return { status: 403, body: { error: access?.locked_reason || "Unlocks tomorrow" } };
  const rows = lessonQuestions(course, day);
  if (!rows.length) return { status: 200, body: { empty: true, message: "Quiz coming soon", day } };
  const picked = shuffle(rows).slice(0, Math.min(10, rows.length));
  const needed = passMark(picked.length);
  const id = crypto.randomUUID();
  getDb()
    .prepare(
      `INSERT INTO lesson_quiz_sessions
       (id, user_id, day, question_ids, question_index, score, status, created_at, course_key)
       VALUES (?, ?, ?, ?, 0, 0, 'playing', ?, ?)`
    )
    .run(id, user.id, day, JSON.stringify(picked), nowIso(), course);
  const session = serveQuizQuestion(getDb().prepare("SELECT * FROM lesson_quiz_sessions WHERE id = ?").get(id));
  const question = getDb().prepare("SELECT * FROM question_bank WHERE id = ?").get(session.current_question_id);
  return {
    status: 200,
    body: {
      session_id: session.id,
      day,
      needed,
      rule: `You need ${needed} of ${picked.length} to unlock the next lesson`,
      question: publicQuizQuestion(session, question),
    },
  };
}

export function answerQuiz(course, user, body) {
  const session = getDb().prepare("SELECT * FROM lesson_quiz_sessions WHERE id = ?").get(body.session_id);
  if (!session || session.user_id !== user.id || (session.course_key || "constitution") !== course) {
    return { status: 404, body: { error: "Quiz not found" } };
  }
  if (session.status !== "playing" || session.answered) return { status: 409, body: { error: "This question is already closed" } };
  if (!body.token || body.token !== session.question_token) return { status: 409, body: { error: "This question is already closed" } };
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
  const reveal = !correct && question ? {
    question: question.question,
    options: order.map((key, index) => ({ index, text: { a: question.option_a, b: question.option_b, c: question.option_c, d: question.option_d }[key] })),
    correct_index: order.indexOf(question.correct),
    chosen_index: chosen ? order.indexOf(chosen) : null,
    correct_text: question[{ a: "option_a", b: "option_b", c: "option_c", d: "option_d" }[question.correct]],
    chosen_text: chosen ? question[{ a: "option_a", b: "option_b", c: "option_c", d: "option_d" }[chosen]] : "",
    timed_out: false,
  } : null;
  if (nextIndex >= total) {
    getDb().prepare("UPDATE lesson_quiz_sessions SET status = 'finished', current_question_id = NULL WHERE id = ?").run(session.id);
    const saved = saveQuizResult(course, user.id, session.day, score, total);
    const needed = passMark(total);
    const passed = score >= needed;
    return {
      status: 200,
      body: {
        finished: true,
        correct,
        ...(reveal ? { reveal } : {}),
        score,
        total,
        needed,
        passed,
        best_quiz_score: saved.best,
        day: session.day,
        message: passed ? `You scored ${score} of ${total}. Next lesson unlocked` : `You scored ${score} of ${total}. Try again`,
      },
    };
  }
  const next = serveQuizQuestion(getDb().prepare("SELECT * FROM lesson_quiz_sessions WHERE id = ?").get(session.id));
  const nextQuestion = getDb().prepare("SELECT * FROM question_bank WHERE id = ?").get(next.current_question_id);
  return { status: 200, body: { finished: false, correct, ...(reveal ? { reveal } : {}), score, question: publicQuizQuestion(next, nextQuestion) } };
}

export function readLesson(course, user, day) {
  const access = lessonAccess(course, user.id).find((lesson) => lesson.day === day);
  if (!access?.unlocked) return { status: 403, body: { error: access?.locked_reason || "Unlocks tomorrow" } };
  const state = courseState(course, user.id);
  if (access.read) return { status: 200, body: { ok: true, streak: state.streak, already: true, start_quiz: lessonQuestions(course, day).length > 0 } };
  if (state.last_read_at && !canStartNewDay(state.last_read_at)) {
    return {
      status: 409,
      body: { error: "The next lesson opens at midnight", next_available_at: nextMidnightIso() },
    };
  }
  const streak = nextStreak(state.streak, state.last_read_at);
  const longest = Math.max(state.longest_streak || 0, streak);
  const readAt = nowIso();
  const existing = getDb().prepare("SELECT * FROM course_progress WHERE course_key = ? AND user_id = ? AND day = ?").get(course, user.id, day);
  if (existing) {
    getDb()
      .prepare("UPDATE course_progress SET read_at = ?, streak = ?, longest_streak = ? WHERE course_key = ? AND user_id = ? AND day = ?")
      .run(readAt, streak, longest, course, user.id, day);
  } else {
    getDb()
      .prepare(
        `INSERT INTO course_progress (course_key, user_id, day, read_at, best_quiz_score, quiz_passed, streak, longest_streak)
         VALUES (?, ?, ?, ?, NULL, 0, ?, ?)`
      )
      .run(course, user.id, day, readAt, streak, longest);
  }
  getDb()
    .prepare(
      `INSERT INTO course_state (course_key, user_id, last_read_at, streak, longest_streak, last_day)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(course_key, user_id) DO UPDATE SET last_read_at = excluded.last_read_at, streak = excluded.streak, longest_streak = excluded.longest_streak, last_day = excluded.last_day`
    )
    .run(course, user.id, readAt, streak, longest, day);
  if (course === "constitution") {
    getDb()
      .prepare("INSERT OR IGNORE INTO constitution_progress (user_id, day, read_at, streak, longest_streak) VALUES (?, ?, ?, ?, ?)")
      .run(user.id, day, readAt, streak, longest);
    getDb()
      .prepare(
        `INSERT INTO constitution_state (user_id, last_read_at, streak, longest_streak, last_day)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET last_read_at = excluded.last_read_at, streak = excluded.streak, longest_streak = excluded.longest_streak, last_day = excluded.last_day`
      )
      .run(user.id, readAt, streak, longest, day);
  }
  return { status: 200, body: { ok: true, streak, longest_streak: longest, day, start_quiz: lessonQuestions(course, day).length > 0 } };
}

export function lessonDetail(course, userId, day) {
  const access = lessonAccess(course, userId).find((lesson) => lesson.day === day);
  if (!access) return { status: 404, body: { error: "Lesson not found" } };
  if (!access.unlocked) return { status: 403, body: { error: access.locked_reason || "Unlocks tomorrow", locked: true } };
  const lesson = getDb().prepare("SELECT * FROM course_lessons WHERE course_key = ? AND day = ?").get(course, day);
  return { status: 200, body: { lesson: { ...lesson, ...access } } };
}

function courseFromPath(pathName) {
  const match = pathName.match(/^\/api\/(?:admin\/)?courses\/([a-z_]+)/);
  const course = match?.[1];
  return COURSES.has(course) ? course : null;
}

export async function handleCourses(req, res, { requireUser, readBody }) {
  const url = new URL(req.url, "http://127.0.0.1");
  const pathName = url.pathname;
  const method = req.method || "GET";
  if (pathName === "/api/courses" && method === "GET") {
    await requireUser(req);
    syncConstitutionCourse();
    const count = getDb().prepare("SELECT COUNT(*) AS count FROM course_lessons WHERE course_key = 'order_of_service'").get().count;
    json(res, 200, { order_of_service: count > 0 });
    return true;
  }
  const course = courseFromPath(pathName);
  if (!course) return false;
  if (course === "constitution" && !pathName.startsWith("/api/admin/courses")) return false;
  syncConstitutionCourse();

  if (method === "GET" && pathName === `/api/courses/${course}`) {
    const user = await requireUser(req);
    json(res, 200, courseOverview(course, user.id));
    return true;
  }
  if (method === "POST" && pathName === `/api/courses/${course}/quiz/start`) {
    const user = await requireUser(req);
    const body = await readBody(req);
    const result = startQuiz(course, user, Number(body.day));
    json(res, result.status, result.body);
    return true;
  }
  if (method === "POST" && pathName === `/api/courses/${course}/quiz/answer`) {
    const user = await requireUser(req);
    const body = await readBody(req);
    const result = answerQuiz(course, user, body);
    json(res, result.status, result.body);
    return true;
  }
  if (method === "POST" && pathName === `/api/courses/${course}/read`) {
    const user = await requireUser(req);
    const body = await readBody(req);
    const result = readLesson(course, user, Number(body.day));
    json(res, result.status, result.body);
    return true;
  }
  if (method === "GET" && pathName.startsWith(`/api/courses/${course}/`)) {
    const user = await requireUser(req);
    const day = Number(pathName.slice(`/api/courses/${course}/`.length));
    const result = lessonDetail(course, user.id, day);
    json(res, result.status, result.body);
    return true;
  }

  if (method === "GET" && pathName === `/api/admin/courses/${course}`) {
    const user = await requireUser(req);
    requirePermission(user, "about");
    json(res, 200, {
      lessons: getDb().prepare("SELECT day, title, clause_from, clause_to, body, key_points, sort_order FROM course_lessons WHERE course_key = ? ORDER BY sort_order, day").all(course),
    });
    return true;
  }
  if (method === "POST" && pathName === `/api/admin/courses/${course}/lesson`) {
    const user = await requireUser(req);
    requirePermission(user, "about");
    const body = await readBody(req);
    const title = String(body.title || "").trim();
    const text = String(body.body || "").trim();
    if (!title || !text) {
      json(res, 400, { error: "Title and text are required" });
      return true;
    }
    const clauseFrom = body.clause_from === "" || body.clause_from == null ? null : Number(body.clause_from);
    const clauseTo = body.clause_to === "" || body.clause_to == null ? null : Number(body.clause_to);
    const day = body.day ? Number(body.day) : (getDb().prepare("SELECT MAX(day) AS day FROM course_lessons WHERE course_key = ?").get(course).day || 0) + 1;
    const existing = getDb().prepare("SELECT day FROM course_lessons WHERE course_key = ? AND day = ?").get(course, day);
    if (existing) {
      getDb()
        .prepare("UPDATE course_lessons SET title = ?, body = ?, clause_from = ?, clause_to = ?, key_points = ? WHERE course_key = ? AND day = ?")
        .run(title, text, clauseFrom, clauseTo, String(body.key_points || ""), course, day);
    } else {
      getDb()
        .prepare(
          `INSERT INTO course_lessons (course_key, day, title, clause_from, clause_to, body, key_points, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(course, day, title, clauseFrom, clauseTo, text, String(body.key_points || ""), day);
    }
    audit(user.id, "save_course_lesson", `${course}:${day}`);
    json(res, 200, { day });
    return true;
  }
  if (method === "POST" && pathName === `/api/admin/courses/${course}/reorder`) {
    const user = await requireUser(req);
    requirePermission(user, "about");
    const body = await readBody(req);
    const order = Array.isArray(body.order) ? body.order.map(Number) : [];
    order.forEach((day, index) => {
      getDb().prepare("UPDATE course_lessons SET sort_order = ? WHERE course_key = ? AND day = ?").run(index + 1, course, day);
    });
    audit(user.id, "reorder_course_lessons", course);
    json(res, 200, { ok: true });
    return true;
  }
  if (method === "POST" && pathName === `/api/admin/courses/${course}/attach`) {
    const user = await requireUser(req);
    requirePermission(user, "about");
    const body = await readBody(req);
    const question = getDb().prepare("SELECT id FROM question_bank WHERE id = ?").get(body.question_id);
    if (!question) {
      json(res, 404, { error: "Question not found" });
      return true;
    }
    const day = Number(body.day);
    getDb().prepare("UPDATE question_bank SET course_key = ?, lesson_day = ?, updated_at = ? WHERE id = ?").run(course, day, nowIso(), body.question_id);
    audit(user.id, "attach_course_question", `${course}:${day}`);
    json(res, 200, { ok: true });
    return true;
  }

  json(res, 404, { error: "Not found" });
  return true;
}
