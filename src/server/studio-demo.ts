import { and, eq } from "drizzle-orm";
import type { StudioItem } from "@/lib/contracts/studio";
import { settings } from "@/lib/contracts/core";
import { examSections, exams, type StudioPage } from "../../db/schema";
import type { Tx } from "./database";

/**
 * The fictional sample lecture for Exam Studio (PRD §24.11) and the drafts and critic notes recorded for it. Using the
 * sample, or uploading its PDF (public/samples), replays these: they are labelled Demo replay everywhere. One draft is
 * deliberately ambiguous, so the critic has something real to catch in the presentation.
 */
export const SAMPLE_LECTURE_NAME = "DS-101 Lecture 3 - Evaluating classifiers (sample).pdf";
export const SAMPLE_LECTURE_FILE = "/samples/ds101-lecture-3-evaluating-classifiers.pdf";
export const SAMPLE_TOPIC = "Evaluating classifiers";

export const SAMPLE_PAGES: StudioPage[] = [
  { label: "Page 1", text: [
    "Data Science Fundamentals (DS-101). Lecture 3: Evaluating classifiers. This is a fictional lecture written for the FairMark demo.",
    "A classifier sorts each case into a class, for example fraud or not fraud. To judge it, we compare its decisions with what really happened.",
    "The confusion matrix counts four kinds of outcome. A true positive (TP) is a fraud case the model flagged. A false positive (FP) is a genuine order the model flagged by mistake. A false negative (FN) is a fraud case the model missed. A true negative (TN) is a genuine order the model correctly left alone.",
    "Running example: last week a shop's fraud filter flagged 10 orders. Investigators confirmed that 8 of the flagged orders were fraud, so TP = 8 and FP = 2. They also found 12 fraudulent orders that the filter missed, so FN = 12.",
  ].join("\n") },
  { label: "Page 2", text: [
    "Precision answers the question: when the model raises an alarm, how often is it right?",
    "Precision = TP / (TP + FP). The denominator is every case the model flagged, not every fraud case.",
    "In the running example precision is 8 / 10 = 0.8, so 8 of the 10 flagged orders were really fraud.",
    "Recall answers a different question: of all the real fraud, how much did the model catch?",
    "Recall = TP / (TP + FN). The denominator is every real fraud case, flagged or not.",
    "In the running example recall is 8 / (8 + 12) = 8 / 20 = 0.4, so the filter caught 40% of the fraud.",
    "If there are no real positive cases, TP + FN = 0 and recall is undefined. In this course we report it as 0 and say why.",
  ].join("\n") },
  { label: "Page 3", text: [
    "Most classifiers give a score, and a threshold turns the score into a decision.",
    "Lowering the threshold flags more cases: recall usually rises and precision usually falls. Raising it does the opposite.",
    "The F1 score combines both into one number: F1 = 2 x precision x recall / (precision + recall).",
    "For the fraud filter, F1 = 2 x 0.8 x 0.4 / (0.8 + 0.4) = 0.64 / 1.2, which is about 0.53.",
    "F1 is only high when precision and recall are both high, so a model cannot hide a weak recall behind a strong precision.",
  ].join("\n") },
  { label: "Page 4", text: [
    "Accuracy is the share of all cases the model got right: (TP + TN) / all cases.",
    "Accuracy misleads when one class is rare. Imagine 1,000 orders of which 20 are fraud.",
    "A model that always predicts not fraud is right on 980 orders, so its accuracy is 98%, yet its recall is 0 because it never catches any fraud.",
    "Choose the metric from the cost of each mistake. When missing fraud is expensive, watch recall. When false alarms annoy customers, watch precision.",
  ].join("\n") },
];

const option = (id: string, text: string, isCorrect: boolean) => ({ id, text, isCorrect });

/** The three first drafts. The first is the ambiguous one: option b states the same precision in words. */
export const SAMPLE_DRAFTS: StudioItem[] = [
  { type: "single", marks: 1, difficulty: 1, topic: SAMPLE_TOPIC, bloom: "understand",
    text: "A fraud filter flagged 10 orders, and 8 of them were fraud. Which statement describes the filter's precision?",
    options: [option("a", "Its precision is 0.8", true), option("b", "8 of the 10 flagged orders were fraud", false),
      option("c", "It caught 80% of all the fraud", false), option("d", "It raised a false alarm 80% of the time", false)],
    criteria: [], modelAnswer: "",
    citation: { page: 2, quote: "In the running example precision is 8 / 10 = 0.8, so 8 of the 10 flagged orders were really fraud." } },
  { type: "written", marks: 2, difficulty: 2, topic: SAMPLE_TOPIC, bloom: "apply",
    text: "The same filter missed 12 fraudulent orders. Calculate its recall and explain in one sentence what that number tells the shop.",
    options: [],
    criteria: [
      { label: "Calculates recall as 8 / 20 = 0.4", points: 1, guidance: "Denominator: all real fraud, 8 caught + 12 missed." },
      { label: "Explains recall as the share of all fraud the filter caught", points: 1, guidance: "Not the share of flagged orders that were fraud (that is precision)." },
    ],
    modelAnswer: "Recall = 8 / (8 + 12) = 0.4. The filter caught 40% of all the fraud; 60% of fraudulent orders went through unflagged.",
    citation: { page: 2, quote: "Recall = TP / (TP + FN). The denominator is every real fraud case, flagged or not." } },
  { type: "multi", marks: 2, difficulty: 2, topic: SAMPLE_TOPIC, bloom: "analyse",
    text: "Out of 1,000 orders, 20 are fraud. A model always predicts \"not fraud\". Which statements are true? Select all that apply.",
    options: [option("a", "Its accuracy is 98%", true), option("b", "Its recall is 0", true),
      option("c", "Its precision is 98%", false), option("d", "It is a good fraud filter because it is rarely wrong", false)],
    criteria: [], modelAnswer: "",
    citation: { page: 4, quote: "A model that always predicts not fraud is right on 980 orders, so its accuracy is 98%, yet its recall is 0 because it never catches any fraud." } },
];

/** Recorded drafts for the pages the first three leave uncovered (the coverage gap). */
export const SAMPLE_GAP_DRAFTS: Record<number, StudioItem> = {
  1: { type: "single", marks: 1, difficulty: 1, topic: SAMPLE_TOPIC, bloom: "remember",
    text: "In the confusion matrix, what is a false negative?",
    options: [option("a", "A fraud case the model missed", true), option("b", "A genuine order the model flagged", false),
      option("c", "A genuine order the model left alone", false), option("d", "A fraud case the model flagged", false)],
    criteria: [], modelAnswer: "",
    citation: { page: 1, quote: "A false negative (FN) is a fraud case the model missed." } },
  3: { type: "single", marks: 1, difficulty: 2, topic: SAMPLE_TOPIC, bloom: "understand",
    text: "A team lowers its fraud model's threshold so it flags more orders. What usually happens?",
    options: [option("a", "Recall rises and precision falls", true), option("b", "Fewer genuine orders get flagged by mistake", false),
      option("c", "Both precision and recall rise", false), option("d", "Accuracy becomes exactly 50%", false)],
    criteria: [], modelAnswer: "",
    citation: { page: 3, quote: "Lowering the threshold flags more cases: recall usually rises and precision usually falls." } },
};

const letters = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
/** True when uploaded pages are the sample lecture (its PDF, however the text was wrapped). */
export function isSampleLecture(pages: StudioPage[]) {
  return pages.length === SAMPLE_PAGES.length && pages.every((page, index) => letters(page.text) === letters(SAMPLE_PAGES[index].text));
}

/**
 * The critic's recorded note for the sample: while a single-choice draft still offers "8 of the 10 flagged orders were
 * fraud" as a wrong answer next to a right answer about precision 0.8, two options can be defended.
 */
export function sampleCriticNotes(item: StudioItem) {
  const ambiguous = item.options.find((entry) => letters(entry.text) === letters("8 of the 10 flagged orders were fraud"));
  const precise = item.options.find((entry) => entry.isCorrect && /0\.8|80\s*%/.test(entry.text) && /precision/i.test(entry.text));
  if (item.type === "single" && ambiguous && !ambiguous.isCorrect && precise) {
    return [{ code: "multiple_correct", message: `Two options can be defended: "${precise.text}" and "${ambiguous.text}" state the same precision (page 2 says "8 of the 10 flagged orders were really fraud"). Reword or replace one of them.` }];
  }
  return [];
}

export const STUDIO_DEMO_TITLE = "Test — Exam Studio (Data Science Fundamentals)";

/** An empty draft exam to approve Exam Studio drafts into (in pnpm db:seed and the admin's Create test exams). */
export async function seedStudioDemo(tx: Tx, examinerId: string) {
  const [found] = await tx.select().from(exams).where(and(eq(exams.examinerId, examinerId), eq(exams.title, STUDIO_DEMO_TITLE)));
  if (found) return found;
  const start = new Date(Date.now() + 7 * 86_400_000);
  const [exam] = await tx.insert(exams).values({ examinerId, title: STUDIO_DEMO_TITLE, examType: "quiz", course: "DS-101",
    instructions: "Test scenario. Exam Studio demo: open the Exam Studio tab, use the sample lecture, check the drafts and approve them into this draft exam.",
    startsAt: start, endsAt: new Date(start.getTime() + 2 * 3_600_000), durationMin: 30, totalMarks: 10, status: "draft",
    settings: settings.parse({}) }).returning();
  await tx.insert(examSections).values({ examId: exam.id, title: "Lecture 3 questions", position: 1, blueprint: [] });
  return exam;
}
