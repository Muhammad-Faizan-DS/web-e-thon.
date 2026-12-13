import { z } from "zod";
import { questionInput, type QuestionInput } from "@/lib/contracts/core";
import { and, count, eq, gte } from "drizzle-orm";
import { auditLog } from "../../db/schema";
import { audit } from "./admin";
import { database } from "./database";
import { fail } from "./errors";
import { importIntoSection } from "./sections";

/**
 * Topic → multiple-choice questions with Groq's free API (PRD §24.7). Optional: without GROQ_API_KEY the feature is off.
 * Only what the examiner typed (topic, level, notes) is sent. The reply is treated as untrusted text: it is parsed,
 * checked against the same contract as a hand-written question, and the options are shuffled here, so the right answer's
 * position never comes from the model. Nothing is saved: the examiner reviews the questions and adds them through the
 * normal import.
 */
export const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
export const DEFAULT_MODEL = "llama-3.3-70b-versatile";
export const generatorAvailable = () => Boolean(process.env.GROQ_API_KEY);

export const generateInput = z.object({
  topic: z.string().trim().min(3).max(300),
  level: z.string().trim().max(120).default(""),
  notes: z.string().trim().max(1_000).default(""),
  count: z.number().int().min(1).max(20).default(10),
  difficulty: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(2),
  marks: z.number().int().min(1).max(100).default(1),
}).strict();
export type GenerateInput = z.infer<typeof generateInput>;

/** The shape the model is asked for. Extra fields are ignored; anything else drops that question. */
const generated = z.object({
  questions: z.array(z.object({
    question: z.string(),
    correct: z.string(),
    wrong: z.array(z.string()),
  }).passthrough()),
});

const DIFFICULTY = { 1: "easy (recall and recognition)", 2: "medium (apply a concept to a short scenario)", 3: "hard (analyse or compare, needs real understanding)" };

export function buildPrompt(input: GenerateInput) {
  const system = [
    "You write multiple-choice exam questions for teachers. Reply with JSON only, in this shape:",
    '{"questions":[{"question":"...","correct":"the one right answer","wrong":["wrong 1","wrong 2","wrong 3"]}]}',
    "Rules for every question:",
    "- Exactly one correct answer and exactly three wrong answers.",
    "- All four answers about the same length and the same level of detail. The correct answer must not be the longest.",
    "- Wrong answers are believable mistakes a student who half-knows the topic would make, never obviously silly.",
    "- Do not repeat words from the question only in the correct answer.",
    "- Never use \"all of the above\", \"none of the above\", or words like always and never only in wrong answers.",
    "- Same grammar and punctuation in all four answers. No letters or numbering in front of answers.",
    "- Every question uses a different scenario, different names and different numbers. Do not reuse a template.",
    "- Factually correct. If unsure about a fact, write a different question.",
  ].join("\n");
  const user = [
    `Topic: ${input.topic}`,
    input.level && `Students: ${input.level}`,
    `Difficulty: ${DIFFICULTY[input.difficulty]}`,
    input.notes && `Teacher's notes: ${input.notes}`,
    `Write ${input.count} questions.`,
  ].filter(Boolean).join("\n");
  return { system, user };
}

/** Fisher–Yates with an injectable random source, so tests are deterministic. */
function shuffle<T>(items: T[], random: () => number) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const clean = (text: string) => text.trim().replace(/^(?:[A-Da-d][.)]|\d+[.)])\s+/, "").replace(/\s+/g, " ");

/** Turns the model's JSON into valid questions; anything malformed is reported, not imported. */
export function toQuestions(raw: unknown, input: GenerateInput, random = Math.random) {
  const parsed = generated.safeParse(raw);
  if (!parsed.success) fail(502, "GENERATOR_FAILED", "The AI reply was not in the expected format. Try again.");
  const valid: Array<{ row: number; question: QuestionInput }> = [];
  const errors: Array<{ row: number; message: string }> = [];
  const seen = new Set<string>();
  parsed.data.questions.slice(0, input.count).forEach((item, index) => {
    const row = index + 1;
    const correct = clean(item.correct);
    const wrong = [...new Set(item.wrong.map(clean).filter((text) => text && text.toLowerCase() !== correct.toLowerCase()))].slice(0, 3);
    const text = item.question.trim();
    if (!text || !correct || wrong.length < 3) {
      errors.push({ row, message: "Skipped: the AI did not give one right answer and three different wrong answers." });
      return;
    }
    if (seen.has(text.toLowerCase())) { errors.push({ row, message: "Skipped: a repeat of an earlier question." }); return; }
    seen.add(text.toLowerCase());
    const options = shuffle([{ text: correct, isCorrect: true }, ...wrong.map((option) => ({ text: option, isCorrect: false }))], random)
      .map((option, i) => ({ id: "abcd"[i], ...option }));
    const result = questionInput.safeParse({ type: "single", text, topic: input.topic.slice(0, 100), difficulty: input.difficulty, marks: input.marks, options });
    if (result.success) valid.push({ row, question: result.data });
    else errors.push({ row, message: "Skipped: " + result.error.issues.map((issue) => issue.message).join("; ") });
  });
  if (valid.length === 0 && errors.length === 0) fail(502, "GENERATOR_FAILED", "The AI returned no questions. Try again.");
  return { valid, errors };
}

/** Calls Groq once. Errors are turned into plain messages; the key never leaves the server. */
export async function generateQuestions(input: GenerateInput, fetcher: typeof fetch = fetch) {
  const key = process.env.GROQ_API_KEY;
  if (!key) fail(503, "GENERATOR_OFF", "AI question generation is not set up on this server.");
  const { system, user } = buildPrompt(input);
  let response: Response;
  try {
    response = await fetcher(GROQ_URL, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: process.env.GROQ_MODEL || DEFAULT_MODEL,
        messages: [{ role: "system", content: system }, { role: "user", content: user }],
        response_format: { type: "json_object" },
        temperature: 0.7,
        max_tokens: 6_000,
      }),
      signal: AbortSignal.timeout(45_000),
    });
  } catch {
    fail(502, "GENERATOR_FAILED", "Could not reach the AI service. Try again in a moment.");
  }
  if (response.status === 429) fail(429, "GENERATOR_BUSY", "The free AI quota is busy. Wait a minute and try again.");
  if (!response.ok) fail(502, "GENERATOR_FAILED", "The AI service could not answer. Try again in a moment.");
  const body = await response.json().catch(() => null) as { choices?: Array<{ message?: { content?: string } }> } | null;
  let content: unknown;
  try { content = JSON.parse(body?.choices?.[0]?.message?.content ?? ""); } catch {
    fail(502, "GENERATOR_FAILED", "The AI reply was not in the expected format. Try again.");
  }
  return toQuestions(content, input);
}

/** Each examiner may generate this many batches per window, so one class cannot use up the free quota. */
export const GENERATE_LIMIT = 10;
const GENERATE_WINDOW_MS = 10 * 60_000;

/**
 * Generates a preview for one section: checks ownership and that questions can still be edited (importIntoSection),
 * applies the per-examiner limit, records the request in the audit log (topic and count only), then calls the AI.
 * The preview is not saved; the examiner adds the questions they keep through the normal import.
 */
export function previewGenerated(examinerId: string, examId: string, sectionId: string, input: GenerateInput, fetcher: typeof fetch = fetch) {
  return importIntoSection(examinerId, examId, sectionId, async () => {
    if (!generatorAvailable()) fail(503, "GENERATOR_OFF", "AI question generation is not set up on this server.");
    await database().transaction(async (tx) => {
      const [recent] = await tx.select({ total: count() }).from(auditLog).where(and(eq(auditLog.actorId, examinerId),
        eq(auditLog.action, "questions_generated"), gte(auditLog.at, new Date(Date.now() - GENERATE_WINDOW_MS))));
      if (recent.total >= GENERATE_LIMIT) fail(429, "GENERATOR_LIMIT", `You can generate ${GENERATE_LIMIT} batches every 10 minutes. Try again shortly.`);
      await audit(tx, examinerId, "questions_generated", "exam", examId, { after: { sectionId, topic: input.topic, count: input.count } });
    });
    return { ...await generateQuestions(input, fetcher), commit: false };
  });
}
