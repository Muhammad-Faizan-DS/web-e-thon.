/**
 * Question checker (PRD §6.6): finds the patterns that let a student pass a multiple-choice bank without knowing the
 * subject. AI-written banks share them: the right answer is the longest, the most detailed or the one that repeats
 * the question's words; many questions are the same template with new numbers; the same made-up names appear everywhere.
 * Plain rules, no AI service. It warns; it never blocks publishing or changes a question.
 */

export type QualityQuestion = { id: string; text: string; type: string; options: Array<{ id: string; text: string; isCorrect: boolean }> };
export type Strategy = { name: string; detail: string; score: number; questions: number };
export type Flagged = { questionId: string; text: string; issues: string[] };
export type LookAlikes = { questionIds: string[]; sample: string };
export type Reused = { word: string; questions: number };
export type QualityReport = {
  choiceQuestions: number; guessScore: number; strategies: Strategy[]; flagged: Flagged[]; lookAlikes: LookAlikes[]; reused: Reused[];
};

const stop = new Set(("a an the of to in on at for by with from and or but not no is are was were be been being this that these those it its " +
  "as into than then which what who whom whose when where why how do does did can could should would will shall may might must " +
  "you your we our they their he she his her i me my all any each other some such only own same so too very just also there here " +
  "following above below true false best most least one two three four following statement statements option options correct answer").split(" "));
const absolute = /\b(always|never|all|none|every|only|completely|entirely|must|impossible|guaranteed|cannot)\b/i;
const aboveOption = /^(all|none|both|neither) of (the )?(above|these|them)\b/i;

const words = (text: string) => text.toLowerCase().match(/[a-z][a-z'-]+/g) ?? [];
const contentWords = (text: string) => new Set(words(text).filter((word) => word.length > 2 && !stop.has(word)));
const length = (text: string) => text.trim().length;
const numeric = (text: string) => /^\s*[-+]?[\d,]*\.?\d+\s*%?\s*$/.test(text) ? Number(text.replace(/[,%\s]/g, "")) : null;
const choice = (question: QualityQuestion) => question.type !== "written" && question.options.length >= 2;

/** The question with digits and quoted values replaced, so "What is 23 + 1?" and "What is 40 + 7?" share one template. */
export function templateKey(text: string) {
  return text.toLowerCase().replace(/\d+(\.\d+)?/g, "#").replace(/["'“”‘’`][^"'“”‘’`]{1,40}["'“”‘’`]/g, "'…'")
    .replace(/[^a-z#'…]+/g, " ").trim();
}

/** Share of meaningful words two options have in common (0–1), for spotting look-alike options. */
export const optionOverlap = (a: string, b: string) => similarity(contentWords(a), contentWords(b));

function similarity(a: Set<string>, b: Set<string>) {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared += 1;
  return shared / (a.size + b.size - shared);
}

/** Credit for a strategy that picks `chosen` options of a single-answer question: 1 if right, split over ties. */
function credit(question: QualityQuestion, chosen: number[]) {
  if (!chosen.length) return 1 / question.options.length;
  return chosen.filter((index) => question.options[index].isCorrect).length / chosen.length;
}

function best(values: number[]) {
  const top = Math.max(...values);
  return values.flatMap((value, index) => value === top ? [index] : []);
}

const strategyPickers: Array<{ name: string; detail: string; pick: (question: QualityQuestion) => number[] }> = [
  { name: "Always pick the longest option", detail: "AI-written options often make the right answer the longest.",
    pick: (question) => best(question.options.map(({ text }) => length(text))) },
  { name: "Pick the option that repeats the question's words", detail: "The right answer often echoes the question.",
    pick: (question) => {
      const stem = contentWords(question.text);
      return best(question.options.map(({ text }) => [...contentWords(text)].filter((word) => stem.has(word)).length));
    } },
  { name: "Avoid options that say always or never", detail: "Absolute wording is a classic sign of a wrong option.",
    pick: (question) => {
      const safe = question.options.flatMap(({ text }, index) => absolute.test(text) ? [] : [index]);
      return safe.length && safe.length < question.options.length ? safe : [];
    } },
  { name: "Pick All of the above when it is offered", detail: "Writers use it mostly when it is right.",
    pick: (question) => question.options.flatMap(({ text }, index) => aboveOption.test(text.trim()) ? [index] : []) },
  { name: "Pick a middle number", detail: "With numeric options the answer is rarely the smallest or largest.",
    pick: (question) => {
      const values = question.options.map(({ text }) => numeric(text));
      if (values.length < 4 || values.some((value) => value === null)) return [];
      const sorted = [...values as number[]].sort((a, b) => a - b);
      return values.flatMap((value, index) => value !== sorted[0] && value !== sorted.at(-1) ? [index] : []);
    } },
];

/** What is wrong with one choice question, in words an examiner can act on. */
export function questionIssues(question: QualityQuestion): string[] {
  if (!choice(question)) return [];
  const issues: string[] = [];
  const right = question.options.filter(({ isCorrect }) => isCorrect);
  const wrong = question.options.filter(({ isCorrect }) => !isCorrect);
  if (!right.length || !wrong.length) return issues;

  const longestWrong = Math.max(...wrong.map(({ text }) => length(text)));
  const shortestRight = Math.min(...right.map(({ text }) => length(text)));
  if (shortestRight >= longestWrong * 1.25 && shortestRight - longestWrong >= 8) {
    issues.push("The right answer is clearly the longest option. Make the options about the same length.");
  }

  const stem = contentWords(question.text);
  const echo = (text: string) => [...contentWords(text)].filter((word) => stem.has(word));
  const rightEcho = Math.min(...right.map(({ text }) => echo(text).length));
  if (rightEcho >= 2 && wrong.every(({ text }) => echo(text).length < rightEcho - 1)) {
    issues.push(`Only the right answer repeats words from the question (${echo(right[0].text).slice(0, 3).join(", ")}).`);
  }

  if (!right.some(({ text }) => absolute.test(text)) && wrong.filter(({ text }) => absolute.test(text)).length >= 2) {
    issues.push("Only the wrong options use absolute words such as always or never.");
  }
  if (right.some(({ text }) => aboveOption.test(text.trim()))) {
    issues.push("\"All of the above\" (or similar) is the right answer. Students learn to pick it.");
  }

  const ending = (text: string) => /[.!?]$/.test(text.trim());
  if (question.options.length >= 3 && right.length === 1 && ending(right[0].text) && wrong.every(({ text }) => !ending(text))) {
    issues.push("Only the right answer ends with a full stop.");
  }
  const article = question.text.trim().match(/\b(a|an)\s*(_{2,}|\.{3}|…)?\s*[.?:]?$/i)?.[1]?.toLowerCase();
  if (article) {
    const fits = (text: string) => /^[aeiou]/i.test(text.trim()) === (article === "an");
    if (right.every(({ text }) => fits(text)) && wrong.every(({ text }) => !fits(text))) {
      issues.push(`Only the right answer fits "${article}" at the end of the question.`);
    }
  }

  const seen: string[] = [];
  for (let i = 0; i < question.options.length; i++) {
    for (let j = i + 1; j < question.options.length; j++) {
      const a = question.options[i].text, b = question.options[j].text;
      const same = a.trim().toLowerCase() === b.trim().toLowerCase() || similarity(contentWords(a), contentWords(b)) >= 0.8;
      if (same) seen.push(`${i + 1} and ${j + 1}`);
    }
  }
  if (seen.length) issues.push(`Options ${seen[0]} are almost the same.`);
  return issues;
}

/** Groups questions that are the same template, or nearly the same wording, as each other. */
function lookAlikeGroups(questions: QualityQuestion[]): LookAlikes[] {
  const parent = questions.map((_, index) => index);
  const root = (index: number): number => parent[index] === index ? index : (parent[index] = root(parent[index]));
  const keys = questions.map(({ text }) => templateKey(text));
  const sets = questions.map(({ text }) => contentWords(text));
  for (let i = 0; i < questions.length; i++) {
    for (let j = i + 1; j < questions.length; j++) {
      if (keys[i] === keys[j] || (sets[i].size >= 4 && similarity(sets[i], sets[j]) >= 0.8)) parent[root(j)] = root(i);
    }
  }
  const groups = new Map<number, number[]>();
  questions.forEach((_, index) => groups.set(root(index), [...groups.get(root(index)) ?? [], index]));
  return [...groups.values()].filter((members) => members.length > 1).sort((a, b) => b.length - a.length)
    .map((members) => ({ questionIds: members.map((index) => questions[index].id), sample: questions[members[0]].text }));
}

/** Made-up names and places that turn up in many questions: a sign of one generated batch with the same demo data. */
function reusedNames(questions: QualityQuestion[]): Reused[] {
  const counts = new Map<string, number>();
  const common = new Set(["Which", "What", "When", "Where", "Why", "How", "Who", "The", "This", "That", "In", "If", "A", "An", "Select",
    "Choose", "Consider", "Given", "For", "True", "False", "None", "All", "Both", "Neither", "Each", "Assume", "Suppose", "Find", "Calculate"]);
  for (const question of questions) {
    const names = new Set<string>();
    const text = [question.text, ...question.options.map(({ text }) => text)].join(" . ");
    for (const match of text.matchAll(/(?<![.?!:]\s|^)\b([A-Z][a-z]{2,})\b/g)) if (!common.has(match[1])) names.add(match[1]);
    for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const threshold = Math.max(4, Math.ceil(questions.length * 0.15));
  return [...counts].filter(([, count]) => count >= threshold).sort((a, b) => b[1] - a[1]).slice(0, 8)
    .map(([word, count]) => ({ word, questions: count }));
}

export function checkQuality(questions: QualityQuestion[]): QualityReport {
  const single = questions.filter((question) => choice(question) && question.options.filter(({ isCorrect }) => isCorrect).length === 1);
  const percent = (value: number) => single.length ? Math.round((value / single.length) * 100) : 0;
  const guessScore = percent(single.reduce((sum, question) => sum + 1 / question.options.length, 0));
  const strategies = strategyPickers.map(({ name, detail, pick }) => {
    let used = 0;
    const total = single.reduce((sum, question) => {
      const chosen = pick(question);
      if (chosen.length && chosen.length < question.options.length) used += 1;
      return sum + credit(question, chosen);
    }, 0);
    return { name, detail, score: percent(total), questions: used };
  }).filter(({ questions: used }) => used > 0).sort((a, b) => b.score - a.score);
  return {
    choiceQuestions: single.length, guessScore, strategies,
    flagged: questions.flatMap((question) => {
      const issues = questionIssues(question);
      return issues.length ? [{ questionId: question.id, text: question.text, issues }] : [];
    }),
    lookAlikes: lookAlikeGroups(questions), reused: reusedNames(questions),
  };
}

/**
 * Reorders a shuffled list so each template appears once before any repeats: a paper that draws fewer questions
 * than the pool holds then gets different questions, not the same one with new numbers. Order is otherwise kept.
 */
export function spreadTemplates<T extends { text: string }>(items: T[]) {
  const seen = new Set<string>();
  const first: T[] = [], repeats: T[] = [];
  for (const item of items) {
    const key = templateKey(item.text);
    (seen.has(key) ? repeats : first).push(item);
    seen.add(key);
  }
  return [...first, ...repeats];
}
