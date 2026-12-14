/**
 * Personal AI examiner: a candidate practises one topic of a course they belong to against an examiner that asks one
 * new single-choice question at a time and adapts: a right answer raises the next question's level (1 recall ... 5
 * multi-step), a wrong one lowers it and explains why. Practice only: it never touches a mark, staff never see it, and a
 * question is refused if it repeats one of the course teacher's own questions (BR-05).
 *
 * Questions come from the free AI service (Groq) when the server has a key. Without it, numeric topics (arithmetic,
 * fractions and percentages, equations) use a built-in generator, labelled "practice set"; other topics need the AI.
 */
import { randomInt } from "node:crypto";
import { and, asc, count, desc, eq, gte } from "drizzle-orm";
import { aiExaminerRounds, auditLog, questions, type CoachOption } from "../../db/schema";
import { audit } from "./admin";
import { chat, groqKey } from "./ai-provider";
import { checkPractice } from "./coach";
import { guarded, memberCourse } from "./courses";
import { database, type Tx } from "./database";
import { ApiError, fail } from "./errors";

export const START_LEVEL = 2;
/** New questions per candidate per window. */
export const EXAMINER_LIMIT = 20;
const WINDOW_MS = 10 * 60_000;
const RECENT = 10;

export const LEVELS = ["", "recall a definition or fact", "explain or recognise the idea in a simple case", "apply the idea to a new situation",
  "combine two steps or ideas", "multi-step reasoning, or a common misconception to see through"];

export const nextLevel = (level: number, correct: boolean) => Math.min(5, Math.max(1, level + (correct ? 1 : -1)));

// ── Built-in practice set for numeric topics ─────────────────────────────────────────────────────────────────────────

export const generatable = (topic: string) => /number|operation|arithmetic|fraction|percent|equation|algebra|calculat|math/i.test(topic);
const pick = <T>(items: readonly T[]) => items[randomInt(items.length)];
const int = (low: number, high: number) => low + randomInt(high - low + 1);

type Built = { question: string; answer: number; working: string; mistakes: Array<{ value: number; why: string }> };

function percentQuestion(level: number): Built {
  if (level <= 3) {
    const share = pick([[10, 25, 50], [5, 20, 75], [12.5, 15, 35]][level - 1]);
    const whole = pick([40, 60, 80, 120, 160, 200, 240, 360]);
    const answer = share * whole / 100;
    return { question: `What is ${share}% of ${whole}?`, answer, working: `${share}% of ${whole} = ${share} ÷ 100 × ${whole} = ${answer}.`,
      mistakes: [{ value: whole / share, why: `That divides ${whole} by ${share}; a percentage means "out of 100", so multiply by ${share} ÷ 100.` },
        { value: share * whole / 10, why: "That divides by 10 instead of 100." }, { value: whole - answer, why: `That is what is left after taking ${share}% away.` }] };
  }
  const price = pick([80, 120, 200, 250, 400]);
  const rise = pick([10, 20, 25]);
  const fall = pick([10, 20]);
  if (level === 4) {
    const answer = price * (1 + rise / 100);
    return { question: `A price of ${price} rises by ${rise}%. What is the new price?`, answer, working: `${price} × (1 + ${rise}/100) = ${answer}.`,
      mistakes: [{ value: price * rise / 100, why: "That is only the increase; add it to the original price." },
        { value: price + rise, why: `That adds ${rise} itself, not ${rise}% of ${price}.` }, { value: price * (1 - rise / 100), why: "That is a decrease, not a rise." }] };
  }
  const answer = Math.round(price * (1 + rise / 100) * (1 - fall / 100) * 100) / 100;
  return { question: `A price of ${price} rises by ${rise}% and then falls by ${fall}%. What is the final price?`, answer,
    working: `${price} × ${1 + rise / 100} = ${price * (1 + rise / 100)}, then × ${1 - fall / 100} = ${answer}.`,
    mistakes: [{ value: price * (1 + (rise - fall) / 100), why: `The ${fall}% fall is taken from the new, higher price, so the changes do not simply cancel to ${rise - fall}%.` },
      { value: price, why: "The rise and the fall are percentages of different amounts, so the price does not return to where it started." },
      { value: price * (1 + rise / 100), why: "That stops after the rise; apply the fall too." }] };
}

function equationQuestion(level: number): Built {
  const x = int(2, 9);
  const a = int(2, 6), b = int(1, 9), c = int(2, 4);
  const forms: Array<() => Built> = [
    () => ({ question: `Solve for x: x + ${b} = ${x + b}`, answer: x, working: `Subtract ${b} from both sides: x = ${x + b} − ${b} = ${x}.`,
      mistakes: [{ value: x + 2 * b, why: `That adds ${b} instead of subtracting it.` }] }),
    () => ({ question: `Solve for x: ${a}x = ${a * x}`, answer: x, working: `Divide both sides by ${a}: x = ${a * x} ÷ ${a} = ${x}.`,
      mistakes: [{ value: a * x - a, why: `That subtracts ${a}; ${a}x means ${a} times x, so divide.` }] }),
    () => ({ question: `Solve for x: ${a}x + ${b} = ${a * x + b}`, answer: x, working: `Subtract ${b}: ${a}x = ${a * x}. Divide by ${a}: x = ${x}.`,
      mistakes: [{ value: (a * x + b) / a, why: `Subtract ${b} first, then divide; dividing first leaves ${b} unaccounted for.` }] }),
    () => ({ question: `Solve for x: ${a}(x + ${b}) = ${a * (x + b)}`, answer: x, working: `Divide by ${a}: x + ${b} = ${x + b}. Subtract ${b}: x = ${x}.`,
      mistakes: [{ value: (a * (x + b) - b) / a, why: `Expanding gives ${a}x + ${a * b}, not ${a}x + ${b}: the ${a} multiplies both terms.` }] }),
    () => ({ question: `Solve for x: ${a + c}x + ${b} = ${c}x + ${a * x + b}`, answer: x,
      working: `Subtract ${c}x from both sides: ${a}x + ${b} = ${a * x + b}. Subtract ${b}: ${a}x = ${a * x}. So x = ${x}.`,
      mistakes: [{ value: (a * x + b) / (a + 2 * c), why: `Move ${c}x by subtracting it from both sides, not adding it.` }] }),
  ];
  const built = forms[level - 1]();
  return { ...built, mistakes: [...built.mistakes, { value: -x, why: "Check the sign: put your value back into the equation." }] };
}

function arithmeticQuestion(level: number): Built {
  const a = int(2, 12), b = int(2, 12), c = int(2, 9), d = int(2, 6);
  const forms: Array<() => Built> = [
    () => ({ question: `What is ${a * 7} + ${b * 6}?`, answer: a * 7 + b * 6, working: `${a * 7} + ${b * 6} = ${a * 7 + b * 6}.`,
      mistakes: [{ value: a * 7 + b * 6 + 10, why: "Check the carry when adding the units." }] }),
    () => ({ question: `What is ${a} × ${b * 3}?`, answer: a * b * 3, working: `${a} × ${b * 3} = ${a * b * 3}.`,
      mistakes: [{ value: a + b * 3, why: "That adds the numbers; × means multiply." }] }),
    () => ({ question: `What is ${a} + ${b} × ${c}?`, answer: a + b * c, working: `Multiply first: ${b} × ${c} = ${b * c}, then add ${a}: ${a + b * c}.`,
      mistakes: [{ value: (a + b) * c, why: "That works left to right; multiplication comes before addition." }] }),
    () => ({ question: `What is (${a} + ${b}) × ${c} − ${d * c} ÷ ${d}?`, answer: (a + b) * c - c,
      working: `Brackets: ${a + b}. Then ${a + b} × ${c} = ${(a + b) * c} and ${d * c} ÷ ${d} = ${c}. Finally ${(a + b) * c} − ${c} = ${(a + b) * c - c}.`,
      mistakes: [{ value: ((a + b) * c - d * c) / d, why: "Division comes before subtraction; do not subtract first." }] }),
    () => ({ question: `What is ${a * 10} − ${b} × (${c + d} − ${d}) + ${c}²?`, answer: a * 10 - b * c + c * c,
      working: `Brackets: ${c}. Powers: ${c}² = ${c * c}. Multiply: ${b} × ${c} = ${b * c}. Then ${a * 10} − ${b * c} + ${c * c} = ${a * 10 - b * c + c * c}.`,
      mistakes: [{ value: (a * 10 - b) * c + c * c, why: "Multiplication comes before subtraction: work out b × (…) first." },
        { value: a * 10 - b * c + 2 * c, why: `${c}² means ${c} × ${c}, not ${c} × 2.` }] }),
  ];
  return forms[level - 1]();
}

/** A built-in question for a numeric topic: one right option and three plausible wrong ones, each with a reason. */
export function builtInQuestion(topic: string, level: number): { question: string; options: CoachOption[] } {
  const built = /fraction|percent/i.test(topic) ? percentQuestion(level) : /equation|algebra/i.test(topic) ? equationQuestion(level) : arithmeticQuestion(level);
  const tidy = (value: number) => Math.round(value * 100) / 100;
  const used = new Set([tidy(built.answer)]);
  const wrong: Array<{ value: number; why: string }> = [];
  for (const mistake of built.mistakes) {
    const value = tidy(mistake.value);
    if (!used.has(value) && Number.isFinite(value)) { used.add(value); wrong.push({ value, why: mistake.why }); }
  }
  for (let step = 1; wrong.length < 3; step++) {
    for (const value of [tidy(built.answer + step), tidy(built.answer - step), tidy(built.answer * (step + 1))]) {
      if (wrong.length < 3 && !used.has(value)) { used.add(value); wrong.push({ value, why: `Not quite. ${built.working}` }); }
    }
  }
  const options = [{ text: String(tidy(built.answer)), isCorrect: true, why: `Right. ${built.working}` },
    ...wrong.slice(0, 3).map(({ value, why }) => ({ text: String(value), isCorrect: false, why }))];
  for (let i = options.length - 1; i > 0; i--) { const j = randomInt(i + 1); [options[i], options[j]] = [options[j], options[i]]; }
  return { question: built.question, options: options.map((option, index) => ({ id: "abcd"[index], ...option })) };
}

// ── AI questions ─────────────────────────────────────────────────────────────────────────────────────────────────────

const SYSTEM = [
  "You are a friendly examiner helping a university student practise. Write ONE new multiple-choice question on the topic given, at the level asked.",
  "Levels: 1 recall a definition or fact; 2 explain or recognise the idea in a simple case; 3 apply it to a new situation; 4 combine two steps or ideas; 5 multi-step reasoning or a common misconception to see through.",
  "Exactly one option is right. Write 4 options of similar length; wrong options should be real misconceptions. For EVERY option, write one sentence saying why it is right or wrong.",
  "Never repeat a question already asked. Reply with JSON only: {\"question\":\"...\",\"options\":[{\"text\":\"...\",\"correct\":true,\"why\":\"...\"}]}",
].join("\n");

export function examinerPrompt(course: { code: string; title: string }, topic: string, notes: string, level: number,
  last: { question: string; correct: boolean } | null, avoid: string[]) {
  return { system: SYSTEM, user: [
    `Course: ${course.code} · ${course.title}`, `Topic: ${topic}`, notes ? `What the course says about it: ${notes}` : "",
    `Level: ${level} (${LEVELS[level]})`,
    last ? `The student's last answer was ${last.correct ? "right" : "wrong"}, to: ${last.question}` : "",
    avoid.length ? `Questions already asked (write a different one):\n${avoid.map((text) => `- ${text}`).join("\n")}` : "",
  ].filter(Boolean).join("\n") };
}

// ── Candidate views ──────────────────────────────────────────────────────────────────────────────────────────────────

type Round = typeof aiExaminerRounds.$inferSelect;
function roundView(row: Round) {
  const answered = row.choice !== null;
  const chosen = row.options.find((option) => option.id === row.choice);
  return { id: row.id, topic: row.topic, level: row.level, question: row.question, source: row.source, choice: row.choice,
    correct: answered ? chosen?.isCorrect ?? false : null, feedback: answered ? chosen?.why ?? null : null,
    options: row.options.map((option) => answered ? option : { id: option.id, text: option.text }) };
}

async function rounds(db: Tx | ReturnType<typeof database>, candidateId: string, courseId: string) {
  return db.select().from(aiExaminerRounds).where(and(eq(aiExaminerRounds.candidateId, candidateId), eq(aiExaminerRounds.courseId, courseId)))
    .orderBy(asc(aiExaminerRounds.createdAt));
}

function topicsOf(course: { weeks: Array<{ topic: string; notes: string }> }) {
  const seen = new Map<string, string>();
  for (const week of course.weeks) if (week.topic.trim() && !seen.has(week.topic.trim())) seen.set(week.topic.trim(), week.notes);
  return seen;
}

/** The candidate's practice on each topic of the course: level now, questions answered and right, and any open question. */
export function examinerOverview(candidateId: string, courseId: string) {
  return guarded(async () => {
    const db = database();
    const { course } = await memberCourse(db, candidateId, courseId);
    const all = await rounds(db, candidateId, course.id);
    const ai = Boolean(groqKey());
    return { ai, startLevel: START_LEVEL, topics: [...topicsOf(course).keys()].map((topic) => {
      const list = all.filter((row) => row.topic === topic);
      const answered = list.filter((row) => row.choice !== null);
      const last = answered.at(-1);
      const open = list.find((row) => row.choice === null);
      return { topic, available: ai || generatable(topic), answered: answered.length,
        right: answered.filter((row) => row.options.find((option) => option.id === row.choice)?.isCorrect).length,
        level: open?.level ?? (last ? nextLevel(last.level, Boolean(last.options.find((option) => option.id === last.choice)?.isCorrect)) : START_LEVEL),
        highest: answered.reduce((max, row) => row.options.find((option) => option.id === row.choice)?.isCorrect ? Math.max(max, row.level) : max, 0),
        open: open ? roundView(open) : null, last: last ? roundView(last) : null };
    }) };
  });
}

/** The open question on a topic, or a new one at the level the last answer earned. */
export function examinerQuestion(candidateId: string, courseId: string, topic: string, fetcher: typeof fetch = fetch) {
  return guarded(async () => {
    const db = database();
    const { course } = await memberCourse(db, candidateId, courseId);
    const notes = topicsOf(course).get(topic);
    if (notes === undefined) fail(404, "TOPIC_NOT_FOUND", "Choose one of this course's topics.");
    const list = (await rounds(db, candidateId, course.id)).filter((row) => row.topic === topic);
    const open = list.find((row) => row.choice === null);
    if (open) return roundView(open);
    const [used] = await db.select({ total: count() }).from(auditLog).where(and(eq(auditLog.actorId, candidateId),
      eq(auditLog.action, "ai_examiner_question"), gte(auditLog.at, new Date(Date.now() - WINDOW_MS))));
    if (used.total >= EXAMINER_LIMIT) fail(429, "EXAMINER_LIMIT", `The examiner can set ${EXAMINER_LIMIT} questions every 10 minutes. Take a short break and try again.`);
    const lastRow = list.filter((row) => row.choice !== null).at(-1);
    const lastCorrect = Boolean(lastRow?.options.find((option) => option.id === lastRow.choice)?.isCorrect);
    const level = lastRow ? nextLevel(lastRow.level, lastCorrect) : START_LEVEL;
    const avoid = list.slice(-RECENT).map((row) => row.question);
    const teacher = (await db.select({ text: questions.text }).from(questions)
      .where(and(eq(questions.ownerId, course.ownerId), eq(questions.course, course.code))).orderBy(desc(questions.createdAt)).limit(2_000)).map((row) => row.text);
    let made: { question: string; options: CoachOption[]; source: "live_ai" | "practice_set"; model: string | null } | null = null;
    const key = groqKey();
    if (key) {
      let model: string | null = null;
      const prompt = examinerPrompt(course, topic, notes, level, lastRow ? { question: lastRow.question, correct: lastCorrect } : null, avoid);
      for (let round = 0; round < 2 && !made; round++) {
        try {
          const raw = await chat(key, prompt.system, prompt.user, fetcher, { temperature: 0.8, maxTokens: 2_000, onModel: (name) => { model = name; } });
          const checked = checkPractice(raw, teacher, avoid);
          if (checked) made = { ...checked, source: "live_ai", model };
        } catch (error) {
          if (!generatable(topic)) throw error;
          console.warn("AI examiner: AI unavailable; using the practice set.", error instanceof ApiError ? error.code : "error");
          break;
        }
      }
    }
    if (!made && generatable(topic)) {
      for (let tries = 0; tries < 5 && !made; tries++) {
        const built = builtInQuestion(topic, level);
        if (!avoid.includes(built.question)) made = { ...built, source: "practice_set", model: null };
      }
    }
    if (!made) {
      if (!key) fail(503, "EXAMINER_NO_AI", "Questions on this topic need the AI service, which this server does not have. Try a numeric topic, or the past-paper practice.");
      fail(502, "EXAMINER_FAILED", "The AI could not write a usable question. Try again in a moment.");
    }
    return db.transaction(async (tx) => {
      const [row] = await tx.insert(aiExaminerRounds).values({ candidateId, courseId: course.id, topic, level, ...made }).returning();
      await audit(tx, candidateId, "ai_examiner_question", "course", course.id, { after: { roundId: row.id, topic, level, source: made.source } });
      return roundView(row);
    });
  });
}

/** Records the candidate's answer and shows why each option is right or wrong. */
export function examinerAnswer(candidateId: string, courseId: string, roundId: string, choice: string) {
  return guarded(async () => {
    const db = database();
    const { course } = await memberCourse(db, candidateId, courseId);
    return db.transaction(async (tx) => {
      const [row] = await tx.select().from(aiExaminerRounds).where(and(eq(aiExaminerRounds.id, roundId), eq(aiExaminerRounds.candidateId, candidateId),
        eq(aiExaminerRounds.courseId, course.id))).for("update");
      if (!row) fail(404, "ROUND_NOT_FOUND", "That practice question is not one of yours.");
      if (!row.options.some((option) => option.id === choice)) fail(400, "INVALID_CHOICE", "Choose one of the options.");
      if (row.choice !== null && row.choice !== choice) fail(409, "ROUND_ANSWERED", "You already answered this question. Ask for the next one.");
      if (row.choice === null) await tx.update(aiExaminerRounds).set({ choice, answeredAt: new Date() }).where(eq(aiExaminerRounds.id, row.id));
      const view = roundView({ ...row, choice });
      return { ...view, nextLevel: nextLevel(row.level, Boolean(view.correct)) };
    });
  });
}
