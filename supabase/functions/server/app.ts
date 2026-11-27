import { Hono, type Context } from "npm:hono";
import { cors } from "npm:hono/cors";
import { bodyLimit } from "npm:hono/body-limit";
import { HTTPException } from "npm:hono/http-exception";
import { sampleCourses } from "./sample-content.ts";

type User = { id: string; email?: string; user_metadata?: Record<string, unknown>; identities?: unknown[] };
type Profile = { id: string; name: string; role: "student" | "instructor" };
type RecordData = Record<string, any>;
export type Store = {
  get: (key: string) => Promise<any>;
  set: (key: string, value: any) => Promise<void>;
  insert: (key: string, value: any) => Promise<boolean>;
  advance: (key: string, expected: number, value: any, removedAt?: string) => Promise<boolean>;
  updateAttempt: (key: string, revision: number, value: any) => Promise<boolean>;
  getByPrefix: (prefix: string) => Promise<any[]>;
};
export type Dependencies = {
  store: Store;
  authenticate: (token: string) => Promise<User | null>;
  register: (input: { email: string; password: string; name: string; redirectTo: string }) => Promise<User | null>;
};
const prefix = "/make-server-6593f319";
const root = "skillverse:v2:";
function fail(status: 400 | 401 | 403 | 404 | 409, message: string): never {
  throw new HTTPException(status, { message });
}
function text(value: unknown, max: number, required = true): string {
  if (typeof value !== "string" || value.trim().length > max || (required && !value.trim())) fail(400, "Invalid or missing text field");
  return value.trim();
}
function integer(value: unknown, min: number, max: number) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) fail(400, `Expected a whole number between ${min} and ${max}`);
  return value;
}
function object(value: unknown): RecordData {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(400, "Expected a JSON object");
  return value as RecordData;
}
async function bodyFor(c: Context) {
  return object(await c.req.json());
}
function videoUrl(value: unknown) {
  const raw = text(value ?? "", 2000, false);
  if (!raw) return "";
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") fail(400, "Video links must use HTTPS");
    return url.href;
  } catch { return fail(400, "Enter a valid HTTPS video link"); }
}
function httpsLink(value: unknown, message: string) {
  const raw = text(value ?? "", 2000, false);
  if (!raw) return "";
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") fail(400, message);
    return url.href;
  } catch (error) { if (error instanceof HTTPException) throw error; return fail(400, message); }
}
const difficulties = ["Beginner", "Intermediate", "Advanced"];
function courseDetails(body: RecordData, current: RecordData = {}) {
  const pick = (key: string) => body[key] === undefined ? current[key] ?? "" : body[key];
  const difficulty = pick("difficulty");
  if (difficulty !== "" && !difficulties.includes(difficulty)) fail(400, "Choose Beginner, Intermediate, or Advanced");
  return {
    category: text(pick("category"), 60, false), difficulty, duration: text(pick("duration"), 40, false),
    thumbnail: httpsLink(pick("thumbnail"), "Thumbnail links must use HTTPS"),
  };
}
function parseQuestions(value: unknown, previous: RecordData[] = []) {
  if (!Array.isArray(value) || !value.length || value.length > 50) fail(400, "Add between 1 and 50 questions");
  return value.map((entry: unknown) => {
    const item = object(entry);
    if (!Array.isArray(item.options) || item.options.length < 2 || item.options.length > 6) fail(400, "Each question needs 2 to 6 options");
    const saved = previous.find(question => question.q === item.q && question.answer === item.answer && JSON.stringify(question.options) === JSON.stringify(item.options));
    return { q: text(item.q, 1000), options: item.options.map((option: unknown) => text(option, 500)), answer: integer(item.answer, 0, item.options.length - 1), marks: integer(item.marks ?? saved?.marks ?? 1, 1, 1000) };
  });
}
function assessmentStatus(value: unknown) {
  if (value !== "Draft" && value !== "Published") fail(400, "Choose Draft or Published");
  return value as "Draft" | "Published";
}
const isPublished = (item: RecordData) => (item.status ?? "Published") === "Published";
const isArchived = (item: RecordData) => typeof item.archivedAt === "string" && !!item.archivedAt;
const isAvailable = (item: RecordData) => isPublished(item) && !isArchived(item);
const activeEnrollment = (item: RecordData) => !item.removedAt;
function assignmentDetails(body: RecordData, current: RecordData = {}) {
  const dueDate = text(body.dueDate ?? current.dueDate, 40);
  if (!Number.isFinite(Date.parse(dueDate))) fail(400, "Enter a valid deadline");
  return {
    title: text(body.title ?? current.title, 160),
    description: text(body.description ?? current.description ?? "", 8000, false),
    instructions: text(body.instructions ?? current.instructions ?? "", 12000, false),
    dueDate, maxMarks: integer(body.maxMarks ?? current.maxMarks ?? 100, 1, 10000),
    status: assessmentStatus(body.status ?? current.status ?? "Published"),
  };
}
function quizDetails(body: RecordData, current: RecordData = {}) {
  const questions = parseQuestions(body.questions ?? current.questions, current.questions ?? []);
  return {
    title: text(body.title ?? current.title, 160),
    description: text(body.description ?? current.description ?? "", 8000, false),
    instructions: text(body.instructions ?? current.instructions ?? "", 12000, false),
    duration: integer(body.duration ?? current.duration ?? 0, 0, 240),
    passingScore: integer(body.passingScore ?? current.passingScore ?? 50, 0, 100),
    status: assessmentStatus(body.status ?? current.status ?? "Published"),
    questions, maxMarks: questions.reduce((sum, question) => sum + question.marks, 0),
  };
}
const publicQuestions = (questions: RecordData[]) => questions.map(({ answer: _answer, ...question }) => question);
const publicAttempt = ({ questions: _questions, ...attempt }: RecordData) => attempt;
const initials = (name: string) => String(name || "Learner").split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase();

export function createApp({ store, authenticate, register }: Dependencies) {
  const app = new Hono<{ Variables: { profile: Profile } }>();
  const list = (kind: string) => store.getByPrefix(`${root}${kind}:`);
  const get = (kind: string, id: string) => store.get(`${root}${kind}:${id}`);
  const put = (kind: string, id: string, record: RecordData) => store.set(`${root}${kind}:${id}`, record);
  const profile = (c: Context) => c.get("profile") as Profile;
  const instructor = (c: Context) => {
    const user = profile(c);
    if (user.role !== "instructor") fail(403, "An instructor account is required");
    return user;
  };
  const student = (c: Context) => {
    const user = profile(c);
    if (user.role !== "student") fail(403, "A student account is required");
    return user;
  };
  async function courseFor(id: string) {
    const course = await get("course", id);
    if (!course) fail(404, "Course not found");
    return course;
  }
  async function ownedCourse(c: Context, id: string) {
    const user = instructor(c);
    const course = await courseFor(id);
    if (course.instructorId !== user.id) fail(403, "You can only manage your own courses");
    return course;
  }
  async function activeOwnedCourse(c: Context, id: string) {
    const course = await ownedCourse(c, id);
    if (isArchived(course)) fail(409, "Restore this archived course before making changes");
    return course;
  }
  async function enrollment(c: Context, courseId: string) {
    const saved = await get("enrollment", `${profile(c).id}:${courseId}`);
    return saved && activeEnrollment(saved) ? saved : undefined;
  }
  async function learnerCourse(c: Context, courseId: string) {
    const course = await courseFor(courseId);
    const user = profile(c);
    if (user.role === "instructor") {
      if (course.instructorId !== user.id) fail(403, "You can only access your own course");
      return course;
    }
    student(c);
    if (!isAvailable(course) || !await enrollment(c, courseId)) fail(403, "Enroll in this published course first");
    return course;
  }
  async function accessibleQuiz(c: Context, id: string) {
    const quiz = await get("quiz", id);
    if (!quiz || !isPublished(quiz)) fail(404, "Published quiz not found");
    await learnerCourse(c, quiz.courseId);
    if (!await enrollment(c, quiz.courseId)) fail(403, "Enroll before taking this quiz");
    return quiz;
  }
  function scoreAttempt(attempt: RecordData, questions: RecordData[], answers: number[], expired: boolean): RecordData {
    const maxMarks = questions.reduce((sum, question) => sum + (question.marks ?? 1), 0);
    const marks = questions.reduce((sum, question, index) => sum + (question.answer === answers[index] ? (question.marks ?? 1) : 0), 0);
    const score = Math.round(marks / maxMarks * 100);
    return {
      ...attempt, answers, correct: questions.filter((question, index) => question.answer === answers[index]).length,
      total: questions.length, marks, maxMarks, score, passed: score >= (attempt.passingScore ?? 50),
      status: expired ? "Expired" : "Completed", createdAt: new Date().toISOString(),
    };
  }
  async function settleExpiredAttempts(attempts: RecordData[]) {
    return Promise.all(attempts.map(async attempt => {
      if (attempt.status !== "InProgress" || !attempt.expiresAt || Date.now() < Date.parse(attempt.expiresAt)) return attempt;
      const key = `${root}attempt:${attempt.studentId}:${attempt.quizId}:${attempt.id}`;
      const result = { ...scoreAttempt(attempt, attempt.questions, attempt.answers, true), revision: attempt.revision + 1 };
      if (await store.updateAttempt(key, attempt.revision, result)) return result;
      return await store.get(key) ?? attempt;
    }));
  }
  async function visibleMessages(c: Context) {
    const user = profile(c);
    const enrolled = await store.getByPrefix(`${root}enrollment:${user.id}:`);
    const courses = await list("course");
    const allowed = new Set(enrolled.filter(activeEnrollment).map(item => item.courseId));
    const teachers = new Set(courses.filter(item => allowed.has(item.id)).map(item => item.instructorId));
    const messages = (await list("message")).filter(item =>
      item.instructorId === user.id || (Array.isArray(item.recipientIds)
        ? item.recipientIds.includes(user.id)
        : item.courseId ? allowed.has(item.courseId) : teachers.has(item.instructorId)));
    return Promise.all(messages.map(async item => ({ ...item, read: !!await get("read", `${user.id}:${item.id}`) })));
  }
  async function studentNotifications(c: Context) {
    const user = profile(c);
    if (user.role !== "student") fail(403, "A student account is required");
    const [messages, enrollments, courses, assignments, submissions] = await Promise.all([
      visibleMessages(c), store.getByPrefix(`${root}enrollment:${user.id}:`), list("course"), list("assignment"), list("submission"),
    ]);
    const enrolled = new Set(enrollments.filter(activeEnrollment).map(item => item.courseId));
    const courseMap = new Map(courses.map(item => [item.id, item]));
    const publishedCourses = new Set(courses.filter(item => isAvailable(item) && enrolled.has(item.id)).map(item => item.id));
    const visibleAssignments = assignments.filter(item => isPublished(item) && publishedCourses.has(item.courseId));
    const ownSubmissions = submissions.filter(item => item.studentId === user.id);
    const notificationRead = async (type: string, id: string) => !!await get("notificationRead", `${user.id}:${type}:${id}`);
    const announcements = await Promise.all(messages.map(async item => ({
      id: item.id, type: "announcement", title: `Announcement from ${item.author}`, body: item.body,
      context: item.audience, occurredAt: item.createdAt, href: "/notifications",
      read: item.read || await notificationRead("announcement", item.id),
    })));
    const assignmentUpdates = await Promise.all(visibleAssignments.map(async item => ({
      id: item.id, type: "assignment", title: `Assignment available: ${item.title}`,
      body: `${courseMap.get(item.courseId)?.name ?? item.course} · Due ${item.dueDate}`, context: courseMap.get(item.courseId)?.name ?? item.course,
      occurredAt: item.publishedAt || item.createdAt || courseMap.get(item.courseId)?.createdAt || item.dueDate, href: "/assignments",
      read: await notificationRead("assignment", item.id),
    })));
    const grades = await Promise.all(ownSubmissions.filter(item => item.status === "Graded").map(async item => ({
      id: item.id, type: "grade", title: `${item.assignment} graded`,
      body: `${item.score}/100${item.feedback ? ` · ${item.feedback}` : ""}`, context: courseMap.get(item.courseId)?.name ?? item.course,
      occurredAt: item.gradedAt || item.submitted, href: "/assignments",
      read: await notificationRead("grade", item.id),
    })));
    const dismissed = new Set((await store.getByPrefix(`${root}notificationDismissed:${user.id}:`)).map(item => `${item.type}:${item.id}`));
    return [...announcements, ...assignmentUpdates, ...grades].filter(item => !dismissed.has(`${item.type}:${item.id}`))
      .sort((a, b) => String(b.occurredAt).localeCompare(String(a.occurredAt)));
  }

  app.use("*", cors({
    origin: "*", allowHeaders: ["Content-Type", "Authorization", "X-Access-Token"],
    allowMethods: ["GET", "POST", "PUT", "OPTIONS"], maxAge: 600,
  }));
  app.use("*", bodyLimit({ maxSize: 1024 * 1024 }));
  app.onError((error, c) => {
    if (error instanceof HTTPException) return c.json({ error: error.message }, error.status);
    if (error instanceof SyntaxError) return c.json({ error: "Invalid JSON request" }, 400);
    console.error("SkillVerse request failed:", error.name);
    return c.json({ error: "The server could not complete this request. Please retry." }, 500);
  });
  app.notFound(c => c.json({ error: "API endpoint not found. Check the deployed SkillVerse server version." }, 404));
  app.get(`${prefix}/health`, c => c.json({ status: "ok", version: "2.2.0", authentication: true, capabilities: ["assessment-management-v1", "student-notifications-v1", "course-archive-v1", "notification-management-v1", "enrollment-removal-v1"] }));

  app.post(`${prefix}/auth/register`, async c => {
    const body = await bodyFor(c);
    const email = text(body.email, 254).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, "Enter a valid email address");
    const password = typeof body.password === "string" ? body.password : "";
    if (password.length < 10 || password.length > 128) fail(400, "Use a password with 10 to 128 characters");
    const name = text(body.name, 100);
    if (!["student", "instructor"].includes(body.role)) fail(400, "Choose Student or Instructor");
    let redirectTo: string;
    try {
      const url = new URL(body.redirectTo);
      if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) fail(400, "Invalid account callback URL");
      redirectTo = `${url.origin}/login`;
    } catch { return fail(400, "Invalid account callback URL"); }
    let user: User | null;
    try { user = await register({ email, password, name, redirectTo }); }
    catch (error) { return c.json({ error: error instanceof Error ? error.message : "Unable to create account" }, 400); }
    // Supabase returns an obfuscated user for an existing confirmed email.
    // Never overwrite an existing profile or trust editable user metadata for roles.
    if (user && user.identities?.length) {
      await store.insert(`${root}profile:${user.id}`, { id: user.id, name, role: body.role });
    }
    return c.json({ message: "Check your email to confirm your account, then sign in." }, 201);
  });

  app.use(`${prefix}/*`, async (c, next) => {
    if (c.req.path === `${prefix}/health` || c.req.path === `${prefix}/auth/register`) return next();
    const token = c.req.header("X-Access-Token") || c.req.header("Authorization")?.replace(/^Bearer /, "");
    if (!token) fail(401, "Sign in to continue");
    const user = await authenticate(token);
    if (!user) fail(401, "Your session has expired. Please sign in again.");
    const saved = await get("profile", user.id) as Profile | undefined;
    const name = typeof user.user_metadata?.name === "string" ? user.user_metadata.name.slice(0, 100) : user.email?.split("@")[0] || "Learner";
    c.set("profile", saved || { id: user.id, name, role: "student" });
    await next();
  });
  app.get(`${prefix}/auth/me`, c => c.json(profile(c)));
  app.put(`${prefix}/auth/me`, async c => {
    const updated = { ...profile(c), name: text((await bodyFor(c)).name, 100) };
    await put("profile", updated.id, updated);
    return c.json(updated);
  });

  app.get(`${prefix}/workspace`, async c => {
    const user = profile(c);
    const teaching = user.role === "instructor";
    const [allCourses, allEnrollments, allSubmissions, profiles] = await Promise.all([list("course"), list("enrollment"), list("submission"), list("profile")]);
    const names = new Map(profiles.map(item => [item.id, item.name]));
    const courseMap = new Map(allCourses.map(item => [item.id, item]));
    const courses = allCourses.filter(item => teaching ? item.instructorId === user.id : isAvailable(item));
    const owned = new Set(allCourses.filter(item => item.instructorId === user.id).map(item => item.id));
    const submissions = allSubmissions.filter(item => teaching ? owned.has(item.courseId) : item.studentId === user.id).map(item => ({
      ...item, course: courseMap.get(item.courseId)?.name ?? item.course,
      student: names.get(item.studentId) ?? item.student,
      initials: initials(names.get(item.studentId) ?? item.student),
    }));
    const students = teaching ? allEnrollments.filter(item => owned.has(item.courseId)).map(item => ({
      id: `${item.studentId}:${item.courseId}`, studentId: item.studentId, courseId: item.courseId, name: names.get(item.studentId) ?? item.student, initials: initials(names.get(item.studentId) ?? item.student),
      course: allCourses.find(course => course.id === item.courseId)?.name,
      progress: Math.round(item.completed / (allCourses.find(course => course.id === item.courseId)?.lessons || 1) * 100),
      lastActive: new Date(item.updatedAt).toLocaleDateString(), enrolledAt: item.enrolledAt,
    })) : [];
    return c.json({
      courses: courses.map(course => {
        const enrolled = allEnrollments.filter(item => item.courseId === course.id);
        return { ...course, instructor: names.get(course.instructorId) ?? course.instructor, students: enrolled.length, completion: enrolled.length ? Math.round(enrolled.reduce((sum, item) => sum + item.completed / course.lessons * 100, 0) / enrolled.length) : 0 };
      }), submissions, students,
    });
  });
  app.post(`${prefix}/courses`, async c => {
    const user = instructor(c);
    const body = await bodyFor(c);
    const course = {
      id: crypto.randomUUID(), instructorId: user.id, instructor: user.name,
      name: text(body.name, 160), description: text(body.description ?? "", 4000, false), ...courseDetails(body),
      lessons: integer(body.lessons, 1, 100), status: "Draft", students: 0, completion: 0, createdAt: new Date().toISOString(),
    };
    await put("course", course.id, course);
    return c.json(course, 201);
  });
  app.put(`${prefix}/courses/:id`, async c => {
    const course = await ownedCourse(c, c.req.param("id"));
    const body = await bodyFor(c);
    if (body.archived !== undefined && typeof body.archived !== "boolean") fail(400, "Archived must be true or false");
    if (typeof body.archived === "boolean") {
      if (Object.keys(body).some(key => key !== "archived")) fail(400, "Archive or restore separately from other course changes");
      // Change only lifecycle metadata, never curriculum, enrollment, or assessment records.
      const { archivedAt, archivedBy, ...details } = course;
      const updated = body.archived
        ? { ...details, status: "Draft", archivedAt: archivedAt || new Date().toISOString(), archivedBy: archivedBy || profile(c).id }
        : { ...details, status: "Draft" };
      await put("course", course.id, updated);
      return c.json(updated);
    }
    if (body.status === "Published" && isArchived(course)) fail(409, "Restore this archived course before publishing");
    const status = body.status ?? course.status;
    if (!["Draft", "Published"].includes(status)) fail(400, "Invalid course status");
    const lessons = await get("lessons", course.id) || [];
    if (body.status === "Published" && (lessons.length !== course.lessons || lessons.some((item: RecordData) => !item.content && !item.videoUrl))) fail(400, "Add content or a video link to every lesson before publishing");
    const updated = {
      ...course, status, ...courseDetails(body, course),
      name: body.name === undefined ? course.name : text(body.name, 160),
      description: body.description === undefined ? course.description : text(body.description, 4000, false),
    };
    await put("course", course.id, updated);
    return c.json(updated);
  });
  app.get(`${prefix}/courses/:id/lessons`, async c => {
    const course = await learnerCourse(c, c.req.param("id"));
    return c.json(await get("lessons", course.id) || []);
  });
  app.put(`${prefix}/courses/:id/lessons`, async c => {
    const course = await activeOwnedCourse(c, c.req.param("id"));
    const body = await bodyFor(c);
    if (!Array.isArray(body.lessons) || body.lessons.length !== course.lessons) fail(400, `Provide exactly ${course.lessons} lessons`);
    const lessons = body.lessons.map((value: unknown, index: number) => {
      const item = object(value);
      return {
        id: String(index + 1), title: text(item.title, 160), content: text(item.content ?? "", 20000, false), videoUrl: videoUrl(item.videoUrl),
        module: text(item.module ?? "", 120, false), description: text(item.description ?? "", 500, false),
      };
    });
    if (course.status === "Published" && lessons.some((item: RecordData) => !item.content && !item.videoUrl)) fail(400, "Published lessons must contain content or a video");
    await put("lessons", course.id, lessons);
    return c.json(lessons);
  });
  app.get(`${prefix}/enrollments`, async c => c.json((await store.getByPrefix(`${root}enrollment:${student(c).id}:`)).filter(activeEnrollment)));
  app.put(`${prefix}/enrollments/:id`, async c => {
    const user = student(c);
    const course = await courseFor(c.req.param("id"));
    const body = await bodyFor(c);
    const key = `${root}enrollment:${user.id}:${course.id}`;
    const savedEnrollment = await store.get(key);
    if (body.action === "remove") {
      if (!savedEnrollment) fail(404, "Enrollment not found");
      const removed = { ...savedEnrollment, removedAt: savedEnrollment.removedAt || new Date().toISOString() };
      if (!await store.advance(key, savedEnrollment.completed, removed, savedEnrollment.removedAt)) fail(409, "Your enrollment changed. Refresh and try again.");
      return c.json(removed);
    }
    if (!isAvailable(course)) fail(404, "Published course not found");
    if (body.action === "enroll" && savedEnrollment?.removedAt) {
      const { removedAt: _removedAt, ...restored } = savedEnrollment;
      if (!await store.advance(key, savedEnrollment.completed, restored, savedEnrollment.removedAt)) fail(409, "Your enrollment changed. Refresh and try again.");
      return c.json(restored);
    }
    if (savedEnrollment?.removedAt) fail(403, "Re-enroll before recording progress");
    const completed = integer(body.completed, 0, course.lessons);
    const current = await enrollment(c, course.id);
    if (!current && completed !== 0) fail(400, "Enroll before recording lesson progress");
    if (current && completed !== current.completed && completed !== current.completed + 1) fail(400, "Complete lessons in order");
    const now = new Date().toISOString();
    const record = { courseId: course.id, studentId: user.id, student: user.name, completed, ...(current ? current.enrolledAt && { enrolledAt: current.enrolledAt } : { enrolledAt: now }), updatedAt: now };
    const saved = current ? await store.advance(key, current.completed, record) : await store.insert(key, record);
    if (!saved) fail(409, "Your progress changed in another session. Refresh and try again.");
    return c.json(record);
  });

  app.get(`${prefix}/assignments`, async c => {
    const user = profile(c);
    const enrolled = new Set((await store.getByPrefix(`${root}enrollment:${user.id}:`)).filter(activeEnrollment).map(item => item.courseId));
    const [courses, submissions, profiles] = await Promise.all([list("course"), list("submission"), list("profile")]);
    const courseMap = new Map(courses.map(item => [item.id, item]));
    const names = new Map(profiles.map(item => [item.id, item.name]));
    const published = new Set(courses.filter(isAvailable).map(item => item.id));
    return c.json((await list("assignment")).filter(item => item.instructorId === user.id || isPublished(item) && enrolled.has(item.courseId) && published.has(item.courseId)).map(item => ({
      ...item, course: courseMap.get(item.courseId)?.name ?? item.course,
      submission: (() => {
        const submission = submissions.find(sub => sub.assignmentId === item.id && sub.studentId === user.id);
        return submission ? { ...submission, course: courseMap.get(submission.courseId)?.name ?? submission.course, student: names.get(submission.studentId) ?? submission.student } : null;
      })(),
    })));
  });
  app.post(`${prefix}/assignments`, async c => {
    const body = await bodyFor(c);
    const course = await activeOwnedCourse(c, text(body.courseId, 100));
    const details = assignmentDetails(body);
    const now = new Date().toISOString();
    const item = { id: crypto.randomUUID(), courseId: course.id, course: course.name, instructorId: profile(c).id, ...details, createdAt: now, ...(details.status === "Published" ? { publishedAt: now } : {}) };
    await put("assignment", item.id, item);
    return c.json(item, 201);
  });
  app.post(`${prefix}/assignments/:id/submit`, async c => {
    const user = student(c);
    const assignment = await get("assignment", c.req.param("id"));
    if (!assignment || !isPublished(assignment)) fail(404, "Published assignment not found");
    await learnerCourse(c, assignment.courseId);
    if (!await enrollment(c, assignment.courseId)) fail(403, "Enroll before submitting work");
    const id = `${user.id}:${assignment.id}`;
    if (await get("submission", id)) fail(409, "You have already submitted this assignment");
    const submission = {
      id, studentId: user.id, student: user.name, initials: initials(user.name),
      assignmentId: assignment.id, assignment: assignment.title, courseId: assignment.courseId, course: assignment.course,
      content: text((await bodyFor(c)).content, 20000), submitted: new Date().toISOString(), status: "Pending",
      maxMarks: assignment.maxMarks ?? 100,
    };
    if (!await store.insert(`${root}submission:${id}`, submission)) fail(409, "You have already submitted this assignment");
    return c.json(submission, 201);
  });
  app.put(`${prefix}/submissions/:id`, async c => {
    const submission = await get("submission", c.req.param("id"));
    if (!submission) fail(404, "Submission not found");
    await ownedCourse(c, submission.courseId);
    const body = await bodyFor(c);
    const assignment = await get("assignment", submission.assignmentId);
    const maxMarks = submission.maxMarks ?? assignment?.maxMarks ?? 100;
    const score = body.marks === undefined ? integer(body.score, 0, 100) : null;
    const marks = body.marks === undefined ? Number((score! / 100 * maxMarks).toFixed(2)) : body.marks;
    if (typeof marks !== "number" || !Number.isFinite(marks) || marks < 0 || marks > maxMarks) fail(400, `Marks must be between 0 and ${maxMarks}`);
    const updated = { ...submission, marks, maxMarks, score: score ?? Math.round(marks / maxMarks * 100), feedback: text(body.feedback ?? "", 4000, false), status: "Graded", gradedAt: new Date().toISOString() };
    await put("submission", submission.id, updated);
    return c.json(updated);
  });
  app.post(`${prefix}/quizzes`, async c => {
    const body = await bodyFor(c);
    const course = await activeOwnedCourse(c, text(body.courseId, 100));
    const quiz = { id: crypto.randomUUID(), instructorId: profile(c).id, courseId: course.id, course: course.name, ...quizDetails(body) };
    await put("quiz", quiz.id, quiz);
    return c.json({ id: quiz.id }, 201);
  });
  app.get(`${prefix}/quizzes`, async c => {
    const user = profile(c);
    const enrolled = new Set((await store.getByPrefix(`${root}enrollment:${user.id}:`)).filter(activeEnrollment).map(item => item.courseId));
    const courses = await list("course");
    const courseMap = new Map(courses.map(item => [item.id, item]));
    const published = new Set(courses.filter(isAvailable).map(item => item.id));
    const attempts = await settleExpiredAttempts(await store.getByPrefix(`${root}attempt:${user.id}:`));
    return c.json((await list("quiz")).filter(item => item.instructorId === user.id || isPublished(item) && enrolled.has(item.courseId) && published.has(item.courseId)).map(quiz => ({
      ...quiz, course: courseMap.get(quiz.courseId)?.name ?? quiz.course, questions: publicQuestions(quiz.questions),
      attempts: attempts.filter(item => item.quizId === quiz.id && item.status !== "InProgress").length,
      bestScore: attempts.filter(item => item.quizId === quiz.id && item.status !== "InProgress").reduce((best, item) => Math.max(best, item.score), 0),
      inProgress: attempts.some(item => item.quizId === quiz.id && item.status === "InProgress"),
    })));
  });
  app.post(`${prefix}/quizzes/:id/start`, async c => {
    student(c);
    const quiz = await accessibleQuiz(c, c.req.param("id"));
    const user = profile(c);
    const existing = (await store.getByPrefix(`${root}attempt:${user.id}:${quiz.id}:`)).find(item => item.status === "InProgress");
    let attempt = existing;
    if (!attempt) {
      const startedAt = new Date().toISOString();
      attempt = {
        id: crypto.randomUUID(), quizId: quiz.id, courseId: quiz.courseId, studentId: user.id, student: user.name,
        status: "InProgress", revision: 0, startedAt, passingScore: quiz.passingScore ?? 50,
        expiresAt: quiz.duration ? new Date(Date.now() + quiz.duration * 60000).toISOString() : null,
        questions: quiz.questions, answers: quiz.questions.map(() => -1),
      };
      await put("attempt", `${user.id}:${quiz.id}:${attempt.id}`, attempt);
    }
    return c.json({ ...publicAttempt(attempt), questions: publicQuestions(attempt.questions), serverTime: new Date().toISOString() });
  });
  app.put(`${prefix}/quizzes/:id/attempts/:attemptId`, async c => {
    student(c);
    const quiz = await accessibleQuiz(c, c.req.param("id"));
    const key = `${root}attempt:${profile(c).id}:${quiz.id}:${c.req.param("attemptId")}`;
    const attempt = await store.get(key);
    if (!attempt) fail(404, "Attempt not found");
    if (attempt.status !== "InProgress") fail(409, "This attempt has already been submitted");
    if (attempt.expiresAt && Date.now() >= Date.parse(attempt.expiresAt)) fail(409, "Time has expired. Submit to see your saved result.");
    const body = await bodyFor(c);
    if (!Array.isArray(body.answers) || body.answers.length !== attempt.questions.length) fail(400, "Invalid answers");
    const answers = body.answers.map((answer: unknown, index: number) => integer(answer, -1, attempt.questions[index].options.length - 1));
    const updated = { ...attempt, answers, revision: attempt.revision + 1 };
    if (!await store.updateAttempt(key, attempt.revision, updated)) fail(409, "Your attempt changed. Reopen the quiz before continuing.");
    return c.json(publicAttempt(updated));
  });
  app.post(`${prefix}/quizzes/:id/attempts`, async c => {
    student(c);
    const quiz = await accessibleQuiz(c, c.req.param("id"));
    const body = await bodyFor(c);
    if (body.attemptId !== undefined) {
      const key = `${root}attempt:${profile(c).id}:${quiz.id}:${text(body.attemptId, 100)}`;
      const attempt = await store.get(key);
      if (!attempt) fail(404, "Attempt not found");
      if (attempt.status !== "InProgress") return c.json(publicAttempt(attempt));
      const expired = !!attempt.expiresAt && Date.now() >= Date.parse(attempt.expiresAt);
      if (!expired && (!Array.isArray(body.answers) || body.answers.length !== attempt.questions.length)) fail(400, "Answer every question");
      const answers = expired ? attempt.answers : body.answers.map((answer: unknown, index: number) => integer(answer, 0, attempt.questions[index].options.length - 1));
      const updated = { ...scoreAttempt(attempt, attempt.questions, answers, expired), revision: attempt.revision + 1 };
      if (!await store.updateAttempt(key, attempt.revision, updated)) fail(409, "Your attempt changed. Reopen the quiz to retrieve its result.");
      return c.json(publicAttempt(updated), 201);
    }
    if (quiz.duration) fail(400, "Start this timed quiz before submitting");
    if (!Array.isArray(body.answers) || body.answers.length !== quiz.questions.length) fail(400, "Answer every question before submitting");
    const answers = body.answers.map((answer: unknown, index: number) => integer(answer, 0, quiz.questions[index].options.length - 1));
    const attempt = scoreAttempt({ id: crypto.randomUUID(), quizId: quiz.id, courseId: quiz.courseId, studentId: profile(c).id, student: profile(c).name, passingScore: quiz.passingScore ?? 50 }, quiz.questions, answers, false);
    await put("attempt", `${profile(c).id}:${quiz.id}:${attempt.id}`, attempt);
    return c.json(attempt, 201);
  });
  app.get(`${prefix}/courses/:id/assessments`, async c => {
    const course = await ownedCourse(c, c.req.param("id"));
    const [assignments, quizzes] = await Promise.all([list("assignment"), list("quiz")]);
    return c.json({ assignments: assignments.filter(item => item.courseId === course.id), quizzes: quizzes.filter(item => item.courseId === course.id) });
  });
  app.get(`${prefix}/instructor/assessments`, async c => {
    const user = instructor(c);
    const [allCourses, assignments, quizzes, submissions, attempts, enrollments, profiles] = await Promise.all([
      list("course"), list("assignment"), list("quiz"), list("submission"), list("attempt"), list("enrollment"), list("profile"),
    ]);
    const courses = new Set(allCourses.filter(item => item.instructorId === user.id).map(item => item.id));
    const courseNames = new Map(allCourses.map(item => [item.id, item.name]));
    const ownedQuizzes = quizzes.filter(item => courses.has(item.courseId));
    const quizIds = new Set(ownedQuizzes.map(item => item.id));
    const names = new Map<string, string>();
    for (const item of enrollments) if (courses.has(item.courseId) && item.studentId && item.student) names.set(item.studentId, item.student);
    for (const item of profiles) if (item.id && item.name) names.set(item.id, item.name);
    return c.json({
      capability: "assessment-management-v1",
      assignments: assignments.filter(item => courses.has(item.courseId)).map(item => ({ ...item, course: courseNames.get(item.courseId) ?? item.course })),
      quizzes: ownedQuizzes.map(item => ({ ...item, course: courseNames.get(item.courseId) ?? item.course })),
      submissions: submissions.filter(item => courses.has(item.courseId)).map(item => ({
        ...item, course: courseNames.get(item.courseId) ?? item.course,
        student: names.get(item.studentId) ?? item.student,
        initials: initials(names.get(item.studentId) ?? item.student),
      })),
      attempts: (await settleExpiredAttempts(attempts.filter(item => quizIds.has(item.quizId)))).map(item => ({
        ...publicAttempt(item),
        student: names.get(item.studentId) ?? item.student,
      })),
    });
  });
  app.put(`${prefix}/assignments/:id`, async c => {
    const item = await get("assignment", c.req.param("id"));
    if (!item) fail(404, "Assignment not found");
    await activeOwnedCourse(c, item.courseId);
    const body = await bodyFor(c);
    if (body.courseId !== undefined && body.courseId !== item.courseId) fail(400, "An existing assessment cannot be moved to another course");
    const details = assignmentDetails(body, item);
    if (details.maxMarks !== (item.maxMarks ?? 100) && (await list("submission")).some(sub => sub.assignmentId === item.id)) fail(409, "Maximum marks are locked after the first submission");
    const updated = { ...item, ...details, ...(details.status === "Published" && !isPublished(item) ? { publishedAt: new Date().toISOString() } : {}) };
    await put("assignment", item.id, updated);
    return c.json(updated);
  });
  app.put(`${prefix}/quizzes/:id`, async c => {
    const item = await get("quiz", c.req.param("id"));
    if (!item) fail(404, "Quiz not found");
    await activeOwnedCourse(c, item.courseId);
    const body = await bodyFor(c);
    if (body.courseId !== undefined && body.courseId !== item.courseId) fail(400, "An existing assessment cannot be moved to another course");
    const details = quizDetails(body, item);
    const previous = quizDetails({}, item);
    if ((await list("attempt")).some(attempt => attempt.quizId === item.id) &&
      ["questions", "duration", "passingScore"].some(field => JSON.stringify(details[field as keyof typeof details]) !== JSON.stringify(previous[field as keyof typeof previous]))) fail(409, "Questions, marks, duration, and passing score are locked after the first attempt. Create a new quiz for different assessment criteria.");
    const updated = { ...item, ...details };
    await put("quiz", item.id, updated);
    return c.json({ id: item.id });
  });
  // Idempotent: existing records are never overwritten, so repeated calls cannot reset learner data.
  app.post(`${prefix}/seed/sample-courses`, async c => {
    const user = instructor(c);
    const result = [];
    for (const sample of sampleCourses) {
      const id = `sample-${sample.slug}`;
      const existing = await get("course", id);
      if (existing) { result.push({ id, name: existing.name, created: false, yours: existing.instructorId === user.id }); continue; }
      const lessons = sample.lessons.map((lesson, index) => ({ id: String(index + 1), videoUrl: "", ...lesson }));
      await store.insert(`${root}lessons:${id}`, lessons);
      await store.insert(`${root}quiz:${id}-quiz`, { id: `${id}-quiz`, instructorId: user.id, courseId: id, course: sample.name, ...sample.quiz });
      const dueDate = new Date(Date.now() + sample.assignment.dueInDays * 86400000).toISOString().slice(0, 10);
      await store.insert(`${root}assignment:${id}-assignment`, {
        id: `${id}-assignment`, courseId: id, course: sample.name, instructorId: user.id,
        title: sample.assignment.title, description: sample.assignment.description, dueDate,
      });
      const course = {
        id, instructorId: user.id, instructor: user.name, name: sample.name, description: sample.description, category: sample.category,
        difficulty: sample.difficulty, duration: sample.duration, thumbnail: sample.thumbnail, lessons: lessons.length,
        status: "Published", students: 0, completion: 0, createdAt: new Date().toISOString(),
      };
      const created = await store.insert(`${root}course:${id}`, course);
      result.push({ id, name: sample.name, created, yours: created });
    }
    return c.json({ courses: result }, 201);
  });
  app.get(`${prefix}/messages`, async c => c.json((await visibleMessages(c)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))));
  app.post(`${prefix}/messages`, async c => {
    const user = instructor(c);
    const body = await bodyFor(c);
    const audience = text(body.audience, 160);
    const [courses, enrollments, profiles] = await Promise.all([list("course"), list("enrollment"), list("profile")]);
    const owned = courses.filter(item => item.instructorId === user.id && item.status === "Published");
    const course = audience === "all" ? null : owned.find(item => item.id === audience);
    if (audience !== "all" && !course) fail(400, "Select one of your published courses");
    const courseIds = new Set(course ? [course.id] : owned.map(item => item.id));
    const roles = new Map(profiles.map(item => [item.id, item.role]));
    const recipientIds = [...new Set(enrollments.filter(item =>
      activeEnrollment(item) && courseIds.has(item.courseId) && item.studentId !== user.id && roles.get(item.studentId) !== "instructor"
    ).map(item => item.studentId))];
    if (!recipientIds.length) fail(400, course ? "This course has no enrolled students" : "You have no active enrolled students to message");
    const requestId = body.clientRequestId === undefined ? crypto.randomUUID() : text(body.clientRequestId, 100);
    if (!/^[a-zA-Z0-9_-]{8,100}$/.test(requestId)) fail(400, "Invalid message request ID");
    const id = `${user.id}:${requestId}`;
    const message = {
      id, instructorId: user.id, author: user.name, courseId: course?.id || null,
      audience: course?.name || "all", body: text(body.body, 4000), createdAt: new Date().toISOString(),
      recipientIds, recipientCount: recipientIds.length, read: false,
    };
    if (!await store.insert(`${root}message:${message.id}`, message)) {
      const existing = await get("message", message.id);
      if (!existing || existing.instructorId !== user.id) fail(409, "Unable to confirm this announcement");
      return c.json(existing);
    }
    return c.json(message, 201);
  });
  app.put(`${prefix}/messages/:id`, async c => {
    const message = (await visibleMessages(c)).find(item => item.id === c.req.param("id"));
    if (!message) fail(404, "Announcement not found");
    await put("read", `${profile(c).id}:${message.id}`, { read: true });
    return c.json({ ...message, read: true });
  });
  app.get(`${prefix}/notifications`, async c => c.json(await studentNotifications(c)));
  app.put(`${prefix}/notifications/manage`, async c => {
    const user = student(c);
    const body = await bodyFor(c);
    if (!["clear", "read"].includes(body.action)) fail(400, "Choose clear or read");
    const items = await studentNotifications(c);
    for (const item of items) {
      if (body.action === "clear") await put("notificationDismissed", `${user.id}:${item.type}:${item.id}`, { type: item.type, id: item.id, dismissedAt: new Date().toISOString() });
      else {
        await put("notificationRead", `${user.id}:${item.type}:${item.id}`, { read: true, readAt: new Date().toISOString() });
        if (item.type === "announcement") await put("read", `${user.id}:${item.id}`, { read: true });
      }
    }
    return c.json({ action: body.action, affected: items.map(item => ({ type: item.type, id: item.id })) });
  });
  app.put(`${prefix}/notifications/:type/:id`, async c => {
    const user = profile(c);
    if (user.role !== "student") fail(403, "A student account is required");
    const type = c.req.param("type");
    const id = c.req.param("id");
    if (!["announcement", "assignment", "grade"].includes(type)) fail(404, "Notification not found");
    const notifications = await studentNotifications(c);
    const item = notifications.find(notification => notification.type === type && notification.id === id);
    if (!item) fail(404, "Notification not found");
    const body = await bodyFor(c);
    if (body.action === "dismiss") {
      await put("notificationDismissed", `${user.id}:${type}:${id}`, { type, id, dismissedAt: new Date().toISOString() });
      return c.json({ ...item, dismissed: true });
    }
    if (body.action !== undefined && body.action !== "read") fail(400, "Choose read or dismiss");
    await put("notificationRead", `${user.id}:${type}:${id}`, { read: true, readAt: new Date().toISOString() });
    if (type === "announcement") await put("read", `${user.id}:${id}`, { read: true });
    return c.json({ ...item, read: true });
  });
  return app;
}
