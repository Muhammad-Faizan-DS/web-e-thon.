import { describe, expect, it } from "vitest";
import { checkItem, comparable, coverageGaps, findPassage, shapeItem, toQuestion } from "../exam-studio";
import { isSampleLecture, SAMPLE_DRAFTS, SAMPLE_GAP_DRAFTS, SAMPLE_PAGES, sampleCriticNotes } from "../studio-demo";
import type { StudioItem } from "@/lib/contracts/studio";

const ambiguous = SAMPLE_DRAFTS[0];
const written = SAMPLE_DRAFTS[1];
const codes = (item: StudioItem, others: Array<{ label: string; text: string }> = []) => checkItem(item, SAMPLE_PAGES, others).map((issue) => issue.code);

describe("exam studio: citations", () => {
  it("finds a passage across PDF line wrapping, quotes and dashes, and maps it back to the page", () => {
    const page = "Precision = TP / (TP + FP). The denominator is every case the model flagged, not every fraud\ncase.";
    const place = findPassage(page, "The denominator is every case the model flagged, not every fraud case.")!;
    expect(page.slice(place.start, place.end)).toBe("The denominator is every case the model flagged, not every fraud\ncase");
    expect(findPassage("He said “stop” — now.", "he said \"stop\" - now")).toBeDefined();
    expect(findPassage(page, "Recall = TP / (TP + FN).")).toBeUndefined();
    expect(comparable("  A\n\tB ")).toBe("a b");
  });

  it("recognises the sample lecture however its text is wrapped, and nothing else", () => {
    expect(isSampleLecture(SAMPLE_PAGES.map((page) => ({ ...page, text: page.text.replace(/ /g, "\n") })))).toBe(true);
    expect(isSampleLecture(SAMPLE_PAGES.slice(0, 3))).toBe(false);
    expect(isSampleLecture(SAMPLE_PAGES.map((page, index) => index ? page : { ...page, text: page.text + " Extra." }))).toBe(false);
  });
});

describe("exam studio: checker", () => {
  it("passes every recorded sample draft", () => {
    for (const item of [...SAMPLE_DRAFTS, ...Object.values(SAMPLE_GAP_DRAFTS)]) expect(codes(item)).toEqual([]);
  });

  it("blocks broken structure, criteria that do not add up and citations that are not on the page", () => {
    expect(codes({ ...ambiguous, options: ambiguous.options.map((option) => ({ ...option, isCorrect: true })) })).toContain("STRUCTURE");
    expect(codes({ ...ambiguous, options: ambiguous.options.slice(0, 2) })).toContain("STRUCTURE");
    expect(codes({ ...written, criteria: [{ ...written.criteria[0], points: 1.5 }] })).toContain("CRITERIA_TOTAL");
    expect(codes({ ...written, criteria: [] })).toContain("CRITERIA_MISSING");
    expect(codes({ ...ambiguous, citation: { page: 3, quote: ambiguous.citation.quote } })).toContain("CITATION_NOT_FOUND");
    expect(codes({ ...ambiguous, citation: { page: 9, quote: ambiguous.citation.quote } })).toContain("CITATION_PAGE");
    for (const issue of checkItem({ ...written, criteria: [] }, SAMPLE_PAGES)) if (issue.code === "CRITERIA_MISSING") expect(issue.blocking).toBe(true);
  });

  it("warns about give-away options and duplicates without blocking", () => {
    const giveaway = { ...ambiguous, options: [{ id: "a", text: "Precision is the share of flagged orders that were really fraud, by definition", isCorrect: true },
      { id: "b", text: "Recall", isCorrect: false }, { id: "c", text: "Accuracy", isCorrect: false }, { id: "d", text: "F1", isCorrect: false }] };
    const issues = checkItem(giveaway, SAMPLE_PAGES);
    expect(issues.some((issue) => issue.code === "GIVEAWAY" && !issue.blocking)).toBe(true);
    expect(codes(ambiguous, [{ label: "exam question 1", text: ambiguous.text }])).toEqual(["DUPLICATE"]);
  });

  it("becomes the strict import shape", () => {
    expect(toQuestion(written)).toMatchObject({ type: "written", marks: 2, options: [] });
    expect(toQuestion(ambiguous).options.filter((option) => option.isCorrect)).toHaveLength(1);
  });
});

describe("exam studio: AI drafts and the recorded critic", () => {
  it("shapes a model item, and reports what to repair when it does not fit", () => {
    const good = shapeItem({ type: "multi", text: "Which are true?", options: [{ text: "A", isCorrect: true }, { text: "B", isCorrect: true }, { text: "C", isCorrect: false }],
      bloom: "Analyze", citation: { page: "2", quote: "Recall = TP / (TP + FN)." } }, "Lecture 3");
    expect(good.item).toMatchObject({ type: "multi", bloom: "analyse", marks: 2, topic: "Lecture 3", citation: { page: 2 } });
    expect(good.item!.options.map((option) => option.id)).toEqual(["a", "b", "c"]);
    expect(shapeItem({ type: "essay", text: "Discuss.", citation: { page: 1, quote: "A long enough quote." } }, "x").problems.join(" ")).toMatch(/single, multi or written/);
    expect(shapeItem({ type: "single", text: "Q?", options: [] }, "x").problems.join(" ")).toMatch(/citation/);
    expect(shapeItem("nonsense", "x").item).toBeUndefined();
  });

  it("flags the ambiguous sample option until the examiner fixes it", () => {
    expect(sampleCriticNotes(ambiguous)).toEqual([expect.objectContaining({ code: "multiple_correct", message: expect.stringMatching(/Two options can be defended/) })]);
    const reworded = { ...ambiguous, options: ambiguous.options.map((option) => option.id === "b" ? { ...option, text: "8 of the 20 fraud orders were flagged" } : option) };
    expect(sampleCriticNotes(reworded)).toEqual([]);
    const multi = { ...ambiguous, type: "multi" as const, options: ambiguous.options.map((option) => option.id === "b" ? { ...option, isCorrect: true } : option) };
    expect(sampleCriticNotes(multi)).toEqual([]);
    for (const item of SAMPLE_DRAFTS.slice(1)) expect(sampleCriticNotes(item)).toEqual([]);
  });

  it("finds the coverage gap: substantive pages that no live draft cites", () => {
    const drafts = SAMPLE_DRAFTS.map((item) => ({ item, status: "draft" as const }));
    expect(coverageGaps(SAMPLE_PAGES, drafts)).toEqual([{ page: 1, label: "Page 1" }, { page: 3, label: "Page 3" }]);
    expect(coverageGaps(SAMPLE_PAGES, [...drafts, { item: SAMPLE_GAP_DRAFTS[3], status: "discarded" as const }]).map((gap) => gap.page)).toEqual([1, 3]);
    expect(coverageGaps(SAMPLE_PAGES, [...drafts, { item: SAMPLE_GAP_DRAFTS[3], status: "approved" as const }]).map((gap) => gap.page)).toEqual([1]);
    expect(coverageGaps([{ label: "Page 1", text: "Title only" }], [])).toEqual([]);
  });
});
