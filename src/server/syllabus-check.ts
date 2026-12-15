/**
 * Out-of-syllabus detector. Every question on the paper is compared with what was actually taught: the course page with
 * the exam's course code (description, outcomes, each week's topic, notes and materials) and the lecture files uploaded
 * to this exam's Exam Studio. A question whose topic was not taught and whose key terms mostly do not appear anywhere in
 * that material is highlighted for the examiner to check. It is a prompt to look, never a block: the examiner decides.
 *
 * Deterministic, no external service: words are compared after light stemming, with common and instruction words left out.
 */
import { and, asc, eq } from "drizzle-orm";
import { courses, examQuestions, examSections, questions, studioSources } from "../../db/schema";
import { database } from "./database";
import { ownedExam } from "./exam-lookup";
import { contentWords } from "./rechecking";

/** Words that say what to do, not what it is about. */
const INSTRUCTIONS = new Set(("explain describe define calculate compute find determine state give list discuss compare contrast evaluate " +
  "identify name show prove derive outline justify write select choose correct true false following answer question marks mark briefly " +
  "example examples using use used one two three first second value values").split(" "));
/** At least this share of a question's key terms found in the taught material counts as taught. */
export const TAUGHT = 0.6;
/** Below this share, with an untaught topic, the question is "not found". */
export const NOT_FOUND = 0.3;

export function stem(word: string) {
  if (word.length > 4 && word.endsWith("ies")) return word.slice(0, -3) + "y";
  if (word.length > 5 && word.endsWith("ing")) return word.slice(0, -3);
  if (word.length > 4 && word.endsWith("ed")) return word.slice(0, -2);
  if (word.length > 4 && word.endsWith("es") && /(?:ss|sh|ch|x|z)es$/.test(word)) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

/**
 * Two words are forms of one word when one extends the other by a short ending and they share at least five letters
 * (algebra / algebraic, logic / logical, equation / equations), not when one merely starts the other (cell / cellular).
 */
export function sameRoot(a: string, b: string) {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.length >= 5 && long.startsWith(short) && long.length - short.length <= 3;
}

/** A text's key terms: stemmed content words, without instruction words or bare numbers. */
export function keyTerms(text: string) {
  return new Set([...contentWords(text)].filter((word) => !INSTRUCTIONS.has(word) && !/^\d/.test(word) && word.length > 2).map((word) => stem(word.replace(/'s$/, ""))));
}

export type TaughtPart = { label: string; text: string };
export type Verdict = "taught" | "partly" | "not_found";

/** How one question compares with the taught material. */
export function checkQuestion(question: { text: string; topic: string }, taught: TaughtPart[], topics: string[]) {
  const index = new Map<string, Set<string>>();
  for (const part of taught) for (const term of keyTerms(part.text)) index.set(term, (index.get(term) ?? new Set()).add(part.label));
  const taughtTerms = [...index.keys()];
  // The taught labels for a term: the same word, or another form of it (algebra / algebraic, logic / logical).
  const labels = (term: string): string[] => index.has(term) ? [...index.get(term)!]
    : taughtTerms.filter((taughtTerm) => sameRoot(term, taughtTerm)).flatMap((taughtTerm) => [...index.get(taughtTerm)!]);
  const terms = [...keyTerms(`${question.topic} ${question.text}`)];
  const matched = new Map(terms.map((term) => [term, labels(term)]));
  const found = terms.filter((term) => matched.get(term)!.length);
  const missing = terms.filter((term) => !matched.get(term)!.length);
  const topicTerms = [...keyTerms(question.topic)];
  const topicTaught = topics.some((topic) => topic.trim().toLowerCase() === question.topic.trim().toLowerCase())
    || (topicTerms.length > 0 && topicTerms.every((term) => labels(term).length > 0));
  const share = terms.length ? found.length / terms.length : 1;
  const verdict: Verdict = share >= TAUGHT || topicTaught ? "taught" : share < NOT_FOUND ? "not_found" : "partly";
  const where = new Map<string, number>();
  for (const term of found) for (const label of new Set(matched.get(term))) where.set(label, (where.get(label) ?? 0) + 1);
  return { verdict, topicTaught, found: found.length, terms: terms.length, missing: missing.slice(0, 12),
    foundIn: [...where].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([label]) => label) };
}

export async function syllabusCheck(examinerId: string, examId: string) {
  return database().transaction(async (tx) => {
    const exam = await ownedExam(tx, examinerId, examId);
    const [course] = exam.course ? await tx.select().from(courses).where(and(eq(courses.ownerId, examinerId), eq(courses.code, exam.course))) : [];
    const sources = await tx.select({ name: studioSources.name, pages: studioSources.pages }).from(studioSources).where(eq(studioSources.examId, exam.id));
    const taught: TaughtPart[] = [];
    if (course) {
      taught.push({ label: "Course description", text: `${course.title} ${course.description}` });
      for (const outcome of course.outcomes) taught.push({ label: `Outcome ${outcome.id}`, text: `${outcome.text} ${(outcome.topics ?? []).join(" ")}` });
      for (const week of course.weeks) taught.push({ label: `Week ${week.week}`, text: [week.topic, week.notes,
        ...(week.materials ?? []).map((material) => `${material.title} ${material.note}`)].join(" ") });
    }
    for (const source of sources) for (const page of source.pages) taught.push({ label: `${source.name} · ${page.label}`, text: page.text });
    const topics = [...(course?.weeks.map(({ topic }) => topic) ?? []), ...(course?.outcomes.flatMap(({ topics: list }) => list ?? []) ?? [])];

    const rows = await tx.select({ id: examQuestions.questionId, snapshot: examQuestions.snapshot, question: questions })
      .from(examQuestions).innerJoin(examSections, eq(examSections.id, examQuestions.sectionId)).innerJoin(questions, eq(questions.id, examQuestions.questionId))
      .where(eq(examQuestions.examId, exam.id)).orderBy(asc(examSections.position), asc(examQuestions.position));
    const checked = rows.map((row, index) => {
      const source = row.snapshot ?? row.question;
      // The right options say what the question is about; distractors may be untaught on purpose.
      const right = source.options.filter((option) => option.isCorrect).map((option) => option.text).join(" ");
      return { questionId: row.id, number: index + 1, text: source.text, topic: source.topic,
        ...(taught.length ? checkQuestion({ text: `${source.text} ${right}`, topic: source.topic }, taught, topics)
          : { verdict: "taught" as Verdict, topicTaught: false, found: 0, terms: 0, missing: [], foundIn: [] }) };
    });
    return {
      basis: { course: course ? { id: course.id, code: course.code, title: course.title, weeks: course.weeks.length } : null,
        lectureFiles: sources.map(({ name }) => name), parts: taught.length },
      questions: checked,
      notFound: checked.filter(({ verdict }) => verdict === "not_found").length,
      partly: checked.filter(({ verdict }) => verdict === "partly").length,
    };
  });
}
