/**
 * Adds camera-checked demo exams for candidate@example.test and prints a fresh activation key for each.
 *
 * Safe to run more than once: every run revokes the candidate's previous keys and issues new ones. An exam the
 * candidate has not started yet is reused (and reopened if its window passed); once they have an attempt on it,
 * the next run adds a fresh copy such as "Camera check — Quiz (2)", because each exam allows one attempt.
 * The keys depend on AUTH_SECRET, so run it with the same AUTH_SECRET as the app (see README).
 */
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { activationKeys, attempts, enrollments, examQuestions, examSections, exams, questions, users } from "../db/schema";
import { settings, type BlueprintCell, type ExamType } from "../src/lib/contracts/core";
import { database } from "../src/server/database";
import { activationKeyFor, displayKey, hashKey } from "../src/server/paper";

const candidateEmail = "candidate@example.test";
const examinerEmail = "examiner@example.test";
const course = "MATH-101";
const day = 86_400_000;

type Plan = { title: string; examType: ExamType; durationMin: number; integrityMode: "review" | "strict"; blueprint: BlueprintCell[]; instructions: string };

const plans: Plan[] = [
  {
    title: "Camera check — Quiz", examType: "quiz", durationMin: 20, integrityMode: "review",
    blueprint: [{ topic: "Arithmetic", difficulty: 1, count: 2 }, { topic: "Algebra", difficulty: 1, count: 2 }],
    instructions: "A short quiz with the camera check on. Keep your face in view; signals are reviewed by your examiner, never scored automatically.",
  },
  {
    title: "Camera check — Midterm", examType: "midterm", durationMin: 30, integrityMode: "strict",
    blueprint: [{ topic: "Arithmetic", difficulty: 2, count: 1 }, { topic: "Algebra", difficulty: 2, count: 1 },
      { topic: "Data literacy", difficulty: 2, count: 1 }, { topic: "Logic", difficulty: 2, count: 1 }],
    instructions: "Strict mode with the camera check on. Leaving fullscreen for more than 20 seconds voids the attempt and sends a re-attempt request.",
  },
  {
    title: "Camera check — Final", examType: "final", durationMin: 45, integrityMode: "review",
    blueprint: [{ topic: "Arithmetic", difficulty: 3, count: 2 }, { topic: "Algebra", difficulty: 2, count: 2 },
      { topic: "Data literacy", difficulty: 1, count: 1 }, { topic: "Logic", difficulty: 3, count: 1 }],
    instructions: "A longer paper with the camera check on. Several people in view raises a priority alert for your examiner to review.",
  },
];

async function run() {
  if (process.env.NODE_ENV === "production") throw new Error("Run this from your machine, not inside the deployed app.");
  activationKeyFor(randomUUID()); // fails early with a clear message when AUTH_SECRET is missing
  const db = database();
  try {
    const keys = await db.transaction(async (tx) => {
      const people = await tx.select({ id: users.id, email: users.email }).from(users).where(inArray(users.email, [candidateEmail, examinerEmail]));
      const candidate = people.find((row) => row.email === candidateEmail)?.id;
      const examiner = people.find((row) => row.email === examinerEmail)?.id;
      if (!candidate || !examiner) throw new Error("Run pnpm db:seed first: the demo candidate and examiner accounts are missing.");
      const pool = await tx.select().from(questions).where(and(eq(questions.ownerId, examiner), eq(questions.course, course)));
      const now = Date.now();
      const printed: { title: string; key: string }[] = [];

      for (const plan of plans) {
        let title = plan.title;
        let [exam] = await tx.select().from(exams).where(and(eq(exams.examinerId, examiner), eq(exams.title, title)));
        for (let copy = 2; exam; copy++) {
          const [used] = await tx.select({ id: attempts.id }).from(attempts)
            .where(and(eq(attempts.examId, exam.id), eq(attempts.candidateId, candidate), eq(attempts.isSandbox, false))).limit(1);
          if (!used) break;
          title = `${plan.title} (${copy})`;
          [exam] = await tx.select().from(exams).where(and(eq(exams.examinerId, examiner), eq(exams.title, title)));
        }
        if (!exam) {
          const picked = plan.blueprint.flatMap((cell) => {
            const cellPool = pool.filter((q) => q.topic === cell.topic && q.difficulty === cell.difficulty);
            if (cellPool.length < cell.count) throw new Error(`Not enough ${cell.topic} questions at difficulty ${cell.difficulty}.`);
            return cellPool;
          });
          const totalMarks = plan.blueprint.reduce((sum, cell) =>
            sum + cell.count * picked.find((q) => q.topic === cell.topic && q.difficulty === cell.difficulty)!.marks, 0);
          [exam] = await tx.insert(exams).values({
            title, instructions: plan.instructions, examType: plan.examType, course, durationMin: plan.durationMin,
            startsAt: new Date(now - 60_000), endsAt: new Date(now + 14 * day), examinerId: examiner, totalMarks, status: "published",
            settings: settings.parse({ blueprint: plan.blueprint, integrityMode: plan.integrityMode, cameraCheck: true, openLimit: 2 }),
          }).returning();
          const [section] = await tx.insert(examSections).values({ examId: exam.id, title: "Section A", instructions: "", position: 1, blueprint: [] }).returning();
          await tx.insert(examQuestions).values(picked.map((q, index) => ({
            examId: exam.id, questionId: q.id, sectionId: section.id, position: index + 1,
            snapshot: { type: q.type, text: q.text, topic: q.topic, difficulty: q.difficulty, marks: q.marks, options: q.options },
          })));
        } else if (exam.endsAt.getTime() < now + day) {
          // Reopen a demo exam whose window has passed, so the new key can be used.
          await tx.update(exams).set({ startsAt: new Date(now - 60_000), endsAt: new Date(now + 14 * day) }).where(eq(exams.id, exam.id));
        }

        let [enrollment] = await tx.select().from(enrollments).where(and(eq(enrollments.examId, exam.id), eq(enrollments.candidateId, candidate)));
        if (!enrollment) [enrollment] = await tx.insert(enrollments).values({ examId: exam.id, candidateId: candidate }).returning();
        await tx.update(activationKeys).set({ status: "revoked" })
          .where(and(eq(activationKeys.enrollmentId, enrollment.id), eq(activationKeys.status, "active")));
        const id = randomUUID();
        const key = activationKeyFor(id);
        await tx.insert(activationKeys).values({ id, enrollmentId: enrollment.id, keyHash: hashKey(key), hint: key.slice(-2) });
        printed.push({ title, key: displayKey(key) });
      }
      return printed;
    });

    console.log(`Camera-checked exams for ${candidateEmail} (open for 14 days):`);
    for (const { title, key } of keys) console.log(`  ${title.padEnd(30)} ${key}`);
    console.log("Each run issues new keys and revokes the previous ones.");
  } finally {
    await db.$client.end();
  }
}

run().catch((error) => {
  console.error(error instanceof Error ? error.message : "Camera exam seed failed.");
  process.exitCode = 1;
});
