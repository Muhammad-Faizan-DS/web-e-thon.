import { sql } from "drizzle-orm";
import { boolean, check, foreignKey, index, integer, jsonb, pgEnum, pgTable, primaryKey, real, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { WorkspacePreferences } from "../src/lib/contracts/operations";
import type { StudioIssue, StudioItem } from "../src/lib/contracts/studio";
import type { AnswerResponse, BlueprintCell, ExamSettings, QuestionInput } from "../src/lib/contracts/core";

const time = (name: string) => timestamp(name, { withTimezone: true });
export const userRole = pgEnum("user_role", ["admin", "examiner", "candidate"]);
export const questionType = pgEnum("question_type", ["single", "multi", "written"]);
export const examStatus = pgEnum("exam_status", ["draft", "published"]);
export const enrollmentStatus = pgEnum("enrollment_status", ["active", "pending_review", "cooldown", "rejected", "blocked"]);
export const keyStatus = pgEnum("key_status", ["active", "used", "revoked", "locked"]);
export const examType = pgEnum("exam_type", ["practice", "quiz", "assignment", "midterm", "final"]);
export const attemptStatus = pgEnum("attempt_status", ["in_progress", "submitted", "auto_submitted", "voided", "graded"]);

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  passwordHash: text("password_hash").notNull(),
  role: userRole("role").notNull(),
  active: boolean("active").notNull().default(true),
  isExternal: boolean("is_external").notNull().default(false),
  /** Class section a candidate belongs to (e.g. "BSCS-5A"), stored upper-case; examiners can invite a whole section at once. */
  classSection: text("class_section"),
  createdAt: time("created_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("users_email_lower_idx").on(sql`lower(${t.email})`), index("users_class_section_idx").on(t.classSection)]);

export const questions = pgTable("questions", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id").notNull().references(() => users.id),
  topic: text("topic").notNull(),
  difficulty: integer("difficulty").$type<QuestionInput["difficulty"]>().notNull(),
  type: questionType("type").notNull(),
  text: text("text").notNull(),
  options: jsonb("options").$type<QuestionInput["options"]>().notNull(),
  marks: integer("marks").notNull(),
  course: text("course").notNull().default(""),
  tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
  archived: boolean("archived").notNull().default(false),
  createdAt: time("created_at").notNull().defaultNow(),
}, (t) => [index("questions_owner_idx").on(t.ownerId), index("questions_owner_course_idx").on(t.ownerId, t.course), check("question_marks_positive", sql`${t.marks} > 0`),
  check("question_difficulty_range", sql`${t.difficulty} between 1 and 3`)]);

export const exams = pgTable("exams", {
  id: uuid("id").primaryKey().defaultRandom(),
  examinerId: uuid("examiner_id").notNull().references(() => users.id),
  title: text("title").notNull(),
  examType: examType("exam_type").notNull().default("quiz"),
  course: text("course").notNull().default(""),
  instructions: text("instructions").notNull(),
  startsAt: time("starts_at").notNull(),
  endsAt: time("ends_at").notNull(),
  durationMin: integer("duration_min").notNull(),
  totalMarks: integer("total_marks").notNull(),
  status: examStatus("status").notNull().default("draft"),
  resultsPublished: boolean("results_published").notNull().default(false),
  settings: jsonb("settings").$type<ExamSettings>().notNull(),
  frozenAt: time("frozen_at"),
  liveOpenLimit: integer("live_open_limit"),
}, (t) => [index("exams_examiner_idx").on(t.examinerId)]);

export const examSections = pgTable("exam_sections", {
  id: uuid("id").primaryKey().defaultRandom(),
  examId: uuid("exam_id").notNull().references(() => exams.id),
  title: text("title").notNull(),
  instructions: text("instructions").notNull().default(""),
  position: integer("position").notNull(),
  allowedTypes: text("allowed_types").array().$type<QuestionInput["type"][]>().notNull().default(sql`'{}'::text[]`),
  shuffle: boolean("shuffle").notNull().default(true),
  blueprint: jsonb("blueprint").$type<BlueprintCell[]>().notNull().default([]),
  marksPerQuestion: integer("marks_per_question"),
}, (t) => [index("exam_sections_exam_idx").on(t.examId, t.position),
  check("section_marks_positive", sql`${t.marksPerQuestion} is null or ${t.marksPerQuestion} > 0`)]);

export const examQuestions = pgTable("exam_questions", {
  examId: uuid("exam_id").notNull().references(() => exams.id),
  questionId: uuid("question_id").notNull().references(() => questions.id),
  sectionId: uuid("section_id").notNull().references(() => examSections.id),
  position: integer("position").notNull().default(0),
  snapshot: jsonb("snapshot").$type<QuestionInput>(),
}, (t) => [primaryKey({ columns: [t.examId, t.questionId] }), index("exam_questions_question_idx").on(t.questionId),
  index("exam_questions_section_idx").on(t.sectionId, t.position)]);

export const enrollments = pgTable("enrollments", {
  id: uuid("id").primaryKey().defaultRandom(),
  examId: uuid("exam_id").notNull().references(() => exams.id),
  candidateId: uuid("candidate_id").notNull().references(() => users.id),
  status: enrollmentStatus("status").notNull().default("active"),
  strikes: integer("strikes").notNull().default(0),
  cooldownUntil: time("cooldown_until"),
  timeMultiplier: real("time_multiplier").notNull().default(1),
  allowPaste: boolean("allow_paste").notNull().default(false),
  cameraException: boolean("camera_exception").notNull().default(false),
  openLimitOverride: integer("open_limit_override"),
}, (t) => [unique().on(t.examId, t.candidateId), index("enrollments_candidate_idx").on(t.candidateId),
  check("enrollment_multiplier_range", sql`${t.timeMultiplier} between 1 and 2`)]);

export const activationKeys = pgTable("activation_keys", {
  id: uuid("id").primaryKey().defaultRandom(),
  enrollmentId: uuid("enrollment_id").notNull().references(() => enrollments.id),
  keyHash: text("key_hash").notNull(),
  hint: text("hint").notNull(),
  status: keyStatus("status").notNull().default("active"),
  failedTries: integer("failed_tries").notNull().default(0),
  issuedAt: time("issued_at").notNull().defaultNow(),
  usedAt: time("used_at"),
}, (t) => [index("keys_enrollment_idx").on(t.enrollmentId),
  uniqueIndex("keys_one_active_idx").on(t.enrollmentId).where(sql`${t.status} = 'active'`)]);

export const attempts = pgTable("attempts", {
  id: uuid("id").primaryKey().defaultRandom(),
  enrollmentId: uuid("enrollment_id").references(() => enrollments.id),
  examId: uuid("exam_id").notNull().references(() => exams.id),
  candidateId: uuid("candidate_id").notNull().references(() => users.id),
  attemptNo: integer("attempt_no").notNull().default(1),
  isSandbox: boolean("is_sandbox").notNull().default(false),
  status: attemptStatus("status").notNull().default("in_progress"),
  startedAt: time("started_at").notNull(),
  deadlineAt: time("deadline_at").notNull(),
  submittedAt: time("submitted_at"),
  activeSessionId: uuid("active_session_id").notNull(),
  currentIndex: integer("current_index").notNull().default(1),
  timeCreditSec: integer("time_credit_sec").notNull().default(0),
  lastHeartbeatAt: time("last_heartbeat_at"),
  pendingIntegrityAt: time("pending_integrity_at"),
  integrityIncidentId: uuid("integrity_incident_id"),
  reviewUntil: time("review_until"),
  /** "Ask examiner" (raised hand): set by the candidate, cleared when they lower it or the examiner replies privately. */
  handRaisedAt: time("hand_raised_at"),
  /** Start of the current "no face in camera" stretch (camera-checked exams); cleared when the face returns. */
  cameraAbsentSince: time("camera_absent_since"),
  handMessage: text("hand_message"),
  scoreCents: integer("score_cents"),
  /** Exam settings plus optional start-gate fields (`awaitingRules`, `activationKeyId`) until rules are acknowledged. */
  settings: jsonb("settings").$type<ExamSettings & { awaitingRules?: boolean; activationKeyId?: string }>().notNull(),
}, (t) => [index("attempts_exam_idx").on(t.examId), index("attempts_candidate_idx").on(t.candidateId),
  index("attempts_deadline_idx").on(t.deadlineAt).where(sql`${t.status} = 'in_progress'`),
  unique().on(t.enrollmentId, t.attemptNo),
  uniqueIndex("attempts_one_active_idx").on(t.enrollmentId).where(sql`${t.status} = 'in_progress'`),
  check("attempt_sandbox_enrollment", sql`${t.isSandbox} = (${t.enrollmentId} is null)`)]);

export const attemptQuestions = pgTable("attempt_questions", {
  attemptId: uuid("attempt_id").notNull().references(() => attempts.id),
  questionId: uuid("question_id").notNull().references(() => questions.id),
  sectionId: uuid("section_id").references(() => examSections.id),
  position: integer("position").notNull(),
  type: questionType("type").notNull(),
  text: text("text").notNull(),
  options: jsonb("options").$type<Array<{ id: string; text: string }>>().notNull(),
  answerKey: jsonb("answer_key").$type<string[]>().notNull(),
  marks: integer("marks").notNull(),
  seenAt: time("seen_at"),
  lockedAt: time("locked_at"),
}, (t) => [primaryKey({ columns: [t.attemptId, t.questionId] }),
  unique().on(t.attemptId, t.position), index("attempt_questions_question_idx").on(t.questionId),
  index("attempt_questions_section_idx").on(t.sectionId)]);

export const answers = pgTable("answers", {
  attemptId: uuid("attempt_id").notNull(),
  questionId: uuid("question_id").notNull(),
  response: jsonb("response").$type<AnswerResponse>(),
  seq: integer("seq").notNull().default(0),
  flagged: boolean("flagged").notNull().default(false),
  savedAt: time("saved_at").notNull().defaultNow(),
  awardedCents: integer("awarded_cents"),
  zeroed: boolean("zeroed").notNull().default(false),
  feedback: text("feedback"),
  graderId: uuid("grader_id").references(() => users.id),
  editTimeline: jsonb("edit_timeline").$type<Array<{ at: string; chars: number }>>().notNull().default([]),
}, (t) => [primaryKey({ columns: [t.attemptId, t.questionId] }),
  foreignKey({ columns: [t.attemptId, t.questionId], foreignColumns: [attemptQuestions.attemptId, attemptQuestions.questionId] })]);

export const auditLog = pgTable("audit_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  actorId: uuid("actor_id").notNull().references(() => users.id),
  action: text("action").notNull(),
  entity: text("entity").notNull(),
  entityId: uuid("entity_id").notNull(),
  at: time("at").notNull().defaultNow(),
  reason: text("reason"),
  before: jsonb("before"),
  after: jsonb("after"),
}, (t) => [index("audit_actor_idx").on(t.actorId), index("audit_entity_idx").on(t.entityId, t.at)]);
export const preferences = pgTable("user_prefs", {
  userId: uuid("user_id").primaryKey().references(() => users.id),
  prefs: jsonb("prefs").$type<WorkspacePreferences>().notNull(),
});

export const incidents = pgTable("incidents", {
  id: uuid("id").primaryKey().defaultRandom(),
  attemptId: uuid("attempt_id").notNull().references(() => attempts.id),
  startedAt: time("started_at").notNull(),
  endedAt: time("ended_at").notNull(),
  priority: text("priority").$type<"low" | "review" | "priority">().notNull(),
  summary: text("summary").notNull(),
  reviewStatus: text("review_status").$type<"unreviewed" | "cleared" | "confirmed">().notNull().default("unreviewed"),
  outcome: text("outcome").$type<"warning_only" | "zero_question" | "escalate_void">(),
  reviewerId: uuid("reviewer_id").references(() => users.id),
  note: text("note"),
}, (t) => [index("incidents_attempt_time_idx").on(t.attemptId, t.endedAt), index("incidents_reviewer_idx").on(t.reviewerId)]);

export const integrityEvents = pgTable("events", {
  id: uuid("id").primaryKey().defaultRandom(),
  attemptId: uuid("attempt_id").notNull().references(() => attempts.id),
  type: text("type").notNull(),
  questionId: uuid("question_id").references(() => questions.id),
  at: time("at").notNull(),
  incidentId: uuid("incident_id").references(() => incidents.id),
  meta: jsonb("meta").$type<{ detail?: string; chars?: number }>(),
}, (t) => [index("events_attempt_time_idx").on(t.attemptId, t.at), index("events_incident_idx").on(t.incidentId),
  index("events_question_idx").on(t.questionId)]);

export const snapshots = pgTable("snapshots", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventId: uuid("event_id").notNull().references(() => integrityEvents.id),
  seq: integer("seq").notNull(),
  image: text("image").notNull(),
}, (t) => [unique().on(t.eventId, t.seq)]);

export const gaps = pgTable("heartbeat_gaps", {
  attemptId: uuid("attempt_id").notNull().references(() => attempts.id),
  startedAt: time("started_at").notNull(),
  endedAt: time("ended_at").notNull(),
}, (t) => [primaryKey({ columns: [t.attemptId, t.startedAt] })]);

export const reattemptRequests = pgTable("reattempt_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  attemptId: uuid("attempt_id").notNull().references(() => attempts.id).unique(),
  enrollmentId: uuid("enrollment_id").notNull().references(() => enrollments.id),
  status: text("status").$type<"pending_examiner" | "pending_admin" | "approved" | "rejected">().notNull().default("pending_examiner"),
  examinerNote: text("examiner_note"),
  adminId: uuid("admin_id").references(() => users.id),
  adminReason: text("admin_reason"),
  createdAt: time("created_at").notNull().defaultNow(),
  decidedAt: time("decided_at"),
}, (t) => [index("requests_enrollment_idx").on(t.enrollmentId), index("requests_admin_idx").on(t.adminId)]);

export const announcements = pgTable("announcements", {
  id: uuid("id").primaryKey().defaultRandom(),
  examId: uuid("exam_id").notNull().references(() => exams.id),
  targetCandidateId: uuid("target_candidate_id").references(() => users.id),
  message: text("message").notNull(),
  createdAt: time("created_at").notNull().defaultNow(),
}, (t) => [index("announcements_exam_idx").on(t.examId, t.createdAt), index("announcements_candidate_idx").on(t.targetCandidateId)]);

export const reports = pgTable("reports", {
  id: uuid("id").primaryKey().defaultRandom(),
  attemptId: uuid("attempt_id").notNull().references(() => attempts.id).unique(),
  verifyCode: text("verify_code").notNull().unique(),
  hmac: text("hmac").notNull(),
  issuedAt: time("issued_at").notNull().defaultNow(),
});

/**
 * The candidate's submission receipt: a fingerprint (SHA-256) of exactly what was submitted (each question's final
 * answer and its saved revision), signed by the server. Recomputing it later shows whether anything has changed since.
 */
export const receipts = pgTable("receipts", {
  attemptId: uuid("attempt_id").primaryKey().references(() => attempts.id),
  /** Short, human-readable reference, e.g. FM-2Q8K-7HMX-C4TA. */
  code: text("code").notNull().unique(),
  digest: text("digest").notNull(),
  signature: text("signature").notNull(),
  answered: integer("answered").notNull(),
  total: integer("total").notNull(),
  issuedAt: time("issued_at").notNull().defaultNow(),
});

export const gradeNotices = pgTable("grade_notices", {
  id: uuid("id").primaryKey().defaultRandom(),
  attemptId: uuid("attempt_id").notNull().references(() => attempts.id),
  questionId: uuid("question_id").notNull().references(() => questions.id),
  createdAt: time("created_at").notNull().defaultNow(),
}, (t) => [index("grade_notices_attempt_idx").on(t.attemptId, t.createdAt), index("grade_notices_question_idx").on(t.questionId)]);

/**
 * One appeal fixes everyone's marks: a correction to an objective question's marking, applied to the candidates the
 * examiner approved. The per-candidate changes are ordinary regrades (answers.awarded_cents + grade_notices + audit_log).
 */
export const questionCorrections = pgTable("question_corrections", {
  id: uuid("id").primaryKey().defaultRandom(),
  examId: uuid("exam_id").notNull().references(() => exams.id),
  questionId: uuid("question_id").notNull().references(() => questions.id),
  disputeId: uuid("dispute_id").references(() => disputes.id),
  kind: text("kind").$type<"accept_also" | "replace_key" | "full_marks">().notNull(),
  options: jsonb("options").$type<string[]>().notNull().default([]),
  reason: text("reason").notNull(),
  applied: integer("applied").notNull(),
  raised: integer("raised").notNull(),
  lowered: integer("lowered").notNull(),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: time("created_at").notNull().defaultNow(),
}, (t) => [index("question_corrections_exam_idx").on(t.examId, t.createdAt)]);

/**
 * Follow-on questions (double punishment prevention): the examiner records that one question uses the result of an
 * earlier one, so a candidate who carried their own earlier mistake forward can be considered for method marks.
 */
export const questionLinks = pgTable("question_links", {
  id: uuid("id").primaryKey().defaultRandom(),
  examId: uuid("exam_id").notNull().references(() => exams.id),
  questionId: uuid("question_id").notNull().references(() => questions.id),
  dependsOnId: uuid("depends_on_id").notNull().references(() => questions.id),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: time("created_at").notNull().defaultNow(),
}, (t) => [unique("question_links_pair").on(t.examId, t.questionId, t.dependsOnId)]);


/** Single-institution settings (PRD §24.2). One row, enforced by the boolean key. */
export const orgSettings = pgTable("org_settings", {
  id: boolean("id").primaryKey().default(true),
  name: text("name").notNull().default("Fairmark"),
  allowedDomains: text("allowed_domains").array().notNull().default(sql`'{}'::text[]`),
  allowExternalInvites: boolean("allow_external_invites").notNull().default(true),
  updatedAt: time("updated_at").notNull().defaultNow(),
}, (t) => [check("org_settings_singleton", sql`${t.id}`)]);

/** Read receipts: a candidate pressed "Got it" on an announcement. */
export const announcementReads = pgTable("announcement_reads", {
  announcementId: uuid("announcement_id").notNull().references(() => announcements.id),
  candidateId: uuid("candidate_id").notNull().references(() => users.id),
  readAt: time("read_at").notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.announcementId, t.candidateId] }), index("announcement_reads_candidate_idx").on(t.candidateId)]);

/** In-app notification bar items: one row per recipient. Nothing is emailed. */
export const notifications = pgTable("notifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id),
  kind: text("kind").notNull(),
  title: text("title").notNull(),
  body: text("body").notNull().default(""),
  link: text("link"),
  createdAt: time("created_at").notNull().defaultNow(),
  readAt: time("read_at"),
}, (t) => [index("notifications_user_idx").on(t.userId, t.createdAt)]);

/** Candidate disputes. about_examiner = routed to administrators only (concerns the exam's own examiner). */
export const disputes = pgTable("disputes", {
  id: uuid("id").primaryKey().defaultRandom(),
  candidateId: uuid("candidate_id").notNull().references(() => users.id),
  examId: uuid("exam_id").references(() => exams.id),
  category: text("category").$type<"grading" | "conduct" | "technical" | "accommodation" | "other">().notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  aboutExaminer: boolean("about_examiner").notNull().default(false),
  status: text("status").$type<"open" | "in_review" | "resolved" | "rejected">().notNull().default("open"),
  response: text("response"),
  handledBy: uuid("handled_by").references(() => users.id),
  createdAt: time("created_at").notNull().defaultNow(),
  updatedAt: time("updated_at").notNull().defaultNow(),
}, (t) => [index("disputes_candidate_idx").on(t.candidateId), index("disputes_exam_idx").on(t.examId), index("disputes_handler_idx").on(t.handledBy)]);

/**
 * Failed sign-in counters (BR-01 hardening). `key` is a SHA-256 of "email:<address>" or "ip:<address>",
 * so raw addresses are never stored. Rows reset when their window passes and are pruned by the daily sweep.
 */
export const loginThrottle = pgTable("login_throttle", {
  key: text("key").primaryKey(),
  failures: integer("failures").notNull().default(0),
  windowStartedAt: time("window_started_at").notNull().defaultNow(),
  lockedUntil: time("locked_until"),
});

/** Marking criteria for one written question in one exam (PRD §24.9). Editing makes a new version; the newest is current. */
export type RubricCriterion = { id: string; label: string; points: number; guidance: string };
export const rubrics = pgTable("rubrics", {
  id: uuid("id").primaryKey().defaultRandom(),
  examId: uuid("exam_id").notNull().references(() => exams.id),
  questionId: uuid("question_id").notNull().references(() => questions.id),
  version: integer("version").notNull(),
  criteria: jsonb("criteria").$type<RubricCriterion[]>().notNull(),
  modelAnswer: text("model_answer").notNull().default(""),
  authorId: uuid("author_id").notNull().references(() => users.id),
  createdAt: time("created_at").notNull().defaultNow(),
}, (t) => [unique().on(t.examId, t.questionId, t.version)]);

/** Per-exam opt-in for sending pseudonymized written answers to the free AI provider. Off unless an examiner turns it on. */
export const examAiSettings = pgTable("exam_ai_settings", {
  examId: uuid("exam_id").primaryKey().references(() => exams.id),
  gradingEnabled: boolean("grading_enabled").notNull().default(false),
  updatedBy: uuid("updated_by").notNull().references(() => users.id),
  updatedAt: time("updated_at").notNull().defaultNow(),
});

export type SuggestedCriterion = { criterionId: string; label: string; max: number; points: number; reason: string;
  evidence: Array<{ start: number; end: number; text: string }> };
/**
 * A marking suggestion: a draft only. The examiner's decision is stored beside it (final, decided_by) and the mark itself
 * goes through the normal grading action, so nothing here changes a score on its own.
 */
export const gradeSuggestions = pgTable("grade_suggestions", {
  id: uuid("id").primaryKey().defaultRandom(),
  attemptId: uuid("attempt_id").notNull(),
  questionId: uuid("question_id").notNull(),
  rubricId: uuid("rubric_id").notNull().references(() => rubrics.id),
  source: text("source").$type<"live_ai" | "demo_replay">().notNull(),
  model: text("model"),
  criteria: jsonb("criteria").$type<SuggestedCriterion[]>().notNull(),
  flags: jsonb("flags").$type<string[]>().notNull().default([]),
  feedback: text("feedback").notNull().default(""),
  status: text("status").$type<"draft" | "needs_review" | "approved">().notNull().default("draft"),
  requestedBy: uuid("requested_by").notNull().references(() => users.id),
  createdAt: time("created_at").notNull().defaultNow(),
  final: jsonb("final").$type<Array<{ criterionId: string; points: number }>>(),
  reviewNote: text("review_note"),
  decidedBy: uuid("decided_by").references(() => users.id),
  decidedAt: time("decided_at"),
}, (t) => [index("grade_suggestions_answer_idx").on(t.attemptId, t.questionId, t.createdAt),
  foreignKey({ columns: [t.attemptId, t.questionId], foreignColumns: [attemptQuestions.attemptId, attemptQuestions.questionId] })]);

/**
 * Typed viva (PRD §24.10): after submitting, a candidate answers one or two follow-up questions about one written answer.
 * The transcript is evidence for the examiner, kept apart from the written mark; it never changes a score on its own.
 */
export const vivaSettings = pgTable("viva_settings", {
  examId: uuid("exam_id").primaryKey().references(() => exams.id),
  enabled: boolean("enabled").notNull().default(false),
  /** The written question the viva is about; null = the written question worth the most marks. */
  questionId: uuid("question_id").references(() => questions.id),
  updatedBy: uuid("updated_by").notNull().references(() => users.id),
  updatedAt: time("updated_at").notNull().defaultNow(),
});

export const vivaSessions = pgTable("viva_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  attemptId: uuid("attempt_id").notNull(),
  questionId: uuid("question_id").notNull(),
  status: text("status").$type<"open" | "completed">().notNull().default("open"),
  createdAt: time("created_at").notNull().defaultNow(),
  completedAt: time("completed_at"),
  /** The examiner's separate viva record: it sits beside the written mark and never changes it. */
  reviewOutcome: text("review_outcome").$type<"consistent" | "follow_up">(),
  reviewNote: text("review_note"),
  reviewedBy: uuid("reviewed_by").references(() => users.id),
  reviewedAt: time("reviewed_at"),
  /**
   * "Ask, don't accuse": set when the examiner asked about an integrity incident instead of deciding on the signals alone.
   * One question thread per incident; the exam-wide viva (incident_id null) stays one per attempt.
   */
  incidentId: uuid("incident_id").unique().references(() => incidents.id),
  requestedBy: uuid("requested_by").references(() => users.id),
}, (t) => [foreignKey({ columns: [t.attemptId, t.questionId], foreignColumns: [attemptQuestions.attemptId, attemptQuestions.questionId] }),
  uniqueIndex("viva_sessions_exam_viva_unique").on(t.attemptId).where(sql`${t.incidentId} is null`)]);

export const vivaTurns = pgTable("viva_turns", {
  sessionId: uuid("session_id").notNull().references(() => vivaSessions.id),
  turn: integer("turn").notNull(),
  question: text("question").notNull(),
  /** "examiner": the examiner wrote this question themselves (incident inquiries). */
  source: text("source").$type<"live_ai" | "prepared" | "examiner">().notNull(),
  model: text("model"),
  askedAt: time("asked_at").notNull().defaultNow(),
  answer: text("answer"),
  answeredAt: time("answered_at"),
}, (t) => [primaryKey({ columns: [t.sessionId, t.turn] }), check("viva_turn_range", sql`${t.turn} between 1 and 3`)]);

/**
 * Exam Studio (PRD §24.11): a lecture file's text, page by page, and the questions drafted from it. A draft is only a
 * proposal: it carries its page citation, the critic's notes and the AI's original wording, and becomes an exam
 * question only when the examiner approves it through the normal section import.
 */
export type StudioPage = { label: string; text: string };
export const studioSources = pgTable("studio_sources", {
  id: uuid("id").primaryKey().defaultRandom(),
  examId: uuid("exam_id").notNull().references(() => exams.id),
  ownerId: uuid("owner_id").notNull().references(() => users.id),
  name: text("name").notNull(),
  kind: text("kind").notNull(),
  /** The fictional sample lecture: drafts and critic notes replay recorded output (labelled Demo replay). */
  demo: boolean("demo").notNull().default(false),
  pages: jsonb("pages").$type<StudioPage[]>().notNull(),
  createdAt: time("created_at").notNull().defaultNow(),
}, (t) => [index("studio_sources_exam_idx").on(t.examId)]);

export const studioDrafts = pgTable("studio_drafts", {
  id: uuid("id").primaryKey().defaultRandom(),
  sourceId: uuid("source_id").notNull().references(() => studioSources.id),
  examId: uuid("exam_id").notNull().references(() => exams.id),
  item: jsonb("item").$type<StudioItem>().notNull(),
  /** What the AI (or the replay) first wrote, kept after the examiner edits. */
  original: jsonb("original").$type<StudioItem>().notNull(),
  origin: text("origin").$type<"live_ai" | "demo_replay">().notNull(),
  model: text("model"),
  issues: jsonb("issues").$type<StudioIssue[]>().notNull().default([]),
  critic: text("critic").$type<"live_ai" | "demo_replay" | "checker_only">().notNull(),
  repaired: boolean("repaired").notNull().default(false),
  status: text("status").$type<"draft" | "approved" | "discarded">().notNull().default("draft"),
  /** The exam question it became (not a foreign key: deleting that question later must not be blocked by this record). */
  questionId: uuid("question_id"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: time("created_at").notNull().defaultNow(),
  updatedAt: time("updated_at").notNull().defaultNow(),
  decidedBy: uuid("decided_by").references(() => users.id),
  decidedAt: time("decided_at"),
}, (t) => [index("studio_drafts_source_idx").on(t.sourceId, t.createdAt)]);

/**
 * Course hub (PRD §24.13). A course page belongs to one examiner; its students are the candidates enrolled in that
 * examiner's published exams with the same course code. Past papers are released by the examiner only after results are
 * published, with answers and marking criteria only when chosen.
 */
/** `topics` is optional: pages saved before the CLO report have none (jsonb, no migration). */
export type CourseOutcome = { id: string; text: string; topics?: string[] };
export type CourseMaterial = { title: string; url: string; kind: "slides" | "reading" | "video" | "notes" | "link"; note: string };
/** `materials` is optional: pages saved before course materials existed have none (no migration; jsonb). */
export type CourseWeek = { week: number; topic: string; notes: string; outcomes: string[]; materials?: CourseMaterial[] };
export const courses = pgTable("courses", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id").notNull().references(() => users.id),
  code: text("code").notNull(),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  term: text("term").notNull().default(""),
  outcomes: jsonb("outcomes").$type<CourseOutcome[]>().notNull().default([]),
  weeks: jsonb("weeks").$type<CourseWeek[]>().notNull().default([]),
  createdAt: time("created_at").notNull().defaultNow(),
  updatedAt: time("updated_at").notNull().defaultNow(),
}, (t) => [unique("courses_owner_code_unique").on(t.ownerId, t.code)]);

export const pastPapers = pgTable("past_papers", {
  id: uuid("id").primaryKey().defaultRandom(),
  examId: uuid("exam_id").notNull().unique().references(() => exams.id),
  courseId: uuid("course_id").notNull().references(() => courses.id),
  includeAnswers: boolean("include_answers").notNull().default(false),
  includeRubrics: boolean("include_rubrics").notNull().default(false),
  note: text("note").notNull().default(""),
  releasedBy: uuid("released_by").notNull().references(() => users.id),
  releasedAt: time("released_at").notNull().defaultNow(),
}, (t) => [index("past_papers_course_idx").on(t.courseId)]);

/**
 * Practice packs (PRD §24.13 study hub): a teacher's named set of objective questions from their course bank, for students
 * to drill with instant feedback. Never marked or stored per student. A question that is also in one of the teacher's exams
 * whose results are not out is held back from students until they are (answers are shown in practice).
 */
export const practicePacks = pgTable("practice_packs", {
  id: uuid("id").primaryKey().defaultRandom(),
  courseId: uuid("course_id").notNull().references(() => courses.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  note: text("note").notNull().default(""),
  questionIds: uuid("question_ids").array().notNull(),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: time("created_at").notNull().defaultNow(),
  updatedAt: time("updated_at").notNull().defaultNow(),
}, (t) => [index("practice_packs_course_idx").on(t.courseId)]);

/**
 * Learning coach (PRD §24.14): after results are published, a candidate can ask why they lost marks on a question (or one
 * of its marking criteria) and practise the idea on fresh questions. Everything here is learning support kept apart from
 * the assessment: it never changes a mark, and practice questions never come from the exam's own questions.
 */
export const coachSettings = pgTable("coach_settings", {
  examId: uuid("exam_id").primaryKey().references(() => exams.id),
  enabled: boolean("enabled").notNull().default(false),
  updatedBy: uuid("updated_by").notNull().references(() => users.id),
  updatedAt: time("updated_at").notNull().defaultNow(),
});

/** What the coach showed in "Explain this mark": stored before it is shown, so a refresh shows the same explanation. */
export type CoachStep = { kind: "marks" | "feedback" | "source" | "explanation"; label: string };
export const coachExplanations = pgTable("coach_explanations", {
  attemptId: uuid("attempt_id").notNull(),
  questionId: uuid("question_id").notNull(),
  /** The rubric criterion explained, or "" for the whole question. */
  criterionKey: text("criterion_key").notNull().default(""),
  text: text("text").notNull(),
  keyIdea: text("key_idea").notNull().default(""),
  steps: jsonb("steps").$type<CoachStep[]>().notNull(),
  source: text("source").$type<"live_ai" | "demo_replay" | "marked_result">().notNull(),
  model: text("model"),
  createdAt: time("created_at").notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.attemptId, t.questionId, t.criterionKey] }),
  foreignKey({ columns: [t.attemptId, t.questionId], foreignColumns: [attemptQuestions.attemptId, attemptQuestions.questionId] })]);

/**
 * Personal AI examiner: a candidate's practice rounds on one topic of a course they belong to. Each round is one new
 * single-choice question at a level from 1 (recall) to 5 (multi-step); the next level follows the last answer. The right
 * option and explanations stay on the server until the candidate answers. Practice only: never a mark, never shown to staff.
 */
export const aiExaminerRounds = pgTable("ai_examiner_rounds", {
  id: uuid("id").primaryKey().defaultRandom(),
  candidateId: uuid("candidate_id").notNull().references(() => users.id),
  courseId: uuid("course_id").notNull().references(() => courses.id),
  topic: text("topic").notNull(),
  level: integer("level").notNull(),
  question: text("question").notNull(),
  options: jsonb("options").$type<CoachOption[]>().notNull(),
  source: text("source").$type<"live_ai" | "practice_set">().notNull(),
  model: text("model"),
  choice: text("choice"),
  answeredAt: time("answered_at"),
  createdAt: time("created_at").notNull().defaultNow(),
}, (t) => [index("ai_examiner_rounds_session_idx").on(t.candidateId, t.courseId, t.topic, t.createdAt), check("ai_examiner_level", sql`${t.level} between 1 and 5`)]);

/** One practice question: the right option and the per-option explanations stay on the server until the candidate answers. */
export type CoachOption = { id: string; text: string; isCorrect: boolean; why: string };
export const coachPractice = pgTable("coach_practice", {
  id: uuid("id").primaryKey().defaultRandom(),
  attemptId: uuid("attempt_id").notNull(),
  questionId: uuid("question_id").notNull(),
  criterionKey: text("criterion_key").notNull().default(""),
  question: text("question").notNull(),
  options: jsonb("options").$type<CoachOption[]>().notNull(),
  source: text("source").$type<"live_ai" | "demo_replay">().notNull(),
  model: text("model"),
  createdAt: time("created_at").notNull().defaultNow(),
  choice: text("choice"),
  answeredAt: time("answered_at"),
}, (t) => [index("coach_practice_question_idx").on(t.attemptId, t.questionId, t.createdAt),
  foreignKey({ columns: [t.attemptId, t.questionId], foreignColumns: [attemptQuestions.attemptId, attemptQuestions.questionId] })]);

/**
 * Integrity briefing (PRD §24.15): a neutral summary of one attempt's logged events. Every claim cites the event ids it
 * rests on; possibilities are labelled as such. The examiner may reword any claim (the original wording is kept) and add a
 * note. It never records a ruling: incidents are still reviewed on their own.
 */
export type BriefingClaim = { kind: "observation" | "possibility"; text: string; originalText: string; eventIds: string[] };
export const integrityBriefings = pgTable("integrity_briefings", {
  attemptId: uuid("attempt_id").primaryKey().references(() => attempts.id),
  claims: jsonb("claims").$type<BriefingClaim[]>().notNull(),
  /** How many events the briefing read, so a later event marks it out of date. */
  eventCount: integer("event_count").notNull(),
  source: text("source").$type<"live_ai" | "demo_replay" | "event_log">().notNull(),
  model: text("model"),
  note: text("note"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: time("created_at").notNull().defaultNow(),
  reviewedBy: uuid("reviewed_by").references(() => users.id),
  reviewedAt: time("reviewed_at"),
});

/** Class insights (PRD §24.15): a teaching recap and exercise drafted for one counted finding, editable by the examiner. */
export type InsightExercise = { question: string; answer: string };
export const insightRecaps = pgTable("insight_recaps", {
  examId: uuid("exam_id").notNull().references(() => exams.id),
  findingKey: text("finding_key").notNull(),
  /** The counts the recap was drafted from; when the class's counts change the recap is shown as out of date. */
  count: integer("count").notNull(),
  total: integer("total").notNull(),
  recap: text("recap").notNull(),
  exercise: jsonb("exercise").$type<InsightExercise>().notNull(),
  source: text("source").$type<"live_ai" | "demo_replay" | "counts_only">().notNull(),
  model: text("model"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: time("created_at").notNull().defaultNow(),
  editedBy: uuid("edited_by").references(() => users.id),
  editedAt: time("edited_at"),
}, (t) => [primaryKey({ columns: [t.examId, t.findingKey] })]);
