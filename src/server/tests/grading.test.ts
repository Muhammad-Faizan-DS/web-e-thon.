import { describe, expect, it } from "vitest";
import { answered, mark, objectiveMarksCents, type GradeRow } from "../grading";

// Marks are kept in cents (1 mark = 100) so partial credit never drifts through floating point.
describe("objectiveMarksCents (PRD §6 multi-select rules)", () => {
  const key = ["a", "b"];

  it("all_or_nothing gives full marks only for the exact set", () => {
    expect(objectiveMarksCents(key, ["a", "b"], 2, "all_or_nothing")).toBe(200);
    expect(objectiveMarksCents(key, ["b", "a"], 2, "all_or_nothing")).toBe(200);
    expect(objectiveMarksCents(key, ["a"], 2, "all_or_nothing")).toBe(0);
    expect(objectiveMarksCents(key, ["a", "b", "c"], 2, "all_or_nothing")).toBe(0);
  });

  it("partial gives credit per correct choice but nothing if any choice is wrong", () => {
    expect(objectiveMarksCents(key, ["a"], 2, "partial")).toBe(100);
    expect(objectiveMarksCents(key, ["a", "b"], 2, "partial")).toBe(200);
    expect(objectiveMarksCents(key, ["a", "c"], 2, "partial")).toBe(0);
  });

  it("partial_negative subtracts wrong choices and never goes below zero", () => {
    expect(objectiveMarksCents(key, ["a", "b", "c"], 2, "partial_negative")).toBe(100);
    expect(objectiveMarksCents(key, ["a", "c"], 2, "partial_negative")).toBe(0);
    expect(objectiveMarksCents(key, ["c", "d"], 2, "partial_negative")).toBe(0);
    expect(objectiveMarksCents(["a", "b", "c"], ["a", "b"], 3, "partial_negative")).toBe(200);
  });

  it("counts a repeated choice once, so it cannot earn credit twice", () => {
    expect(objectiveMarksCents(key, ["a", "a"], 2, "partial")).toBe(100);
    expect(objectiveMarksCents(["a"], ["a", "a"], 1, "all_or_nothing")).toBe(100);
  });

  it("accepts a single string response and rounds fractional credit", () => {
    expect(objectiveMarksCents(["a"], "a", 1, "all_or_nothing")).toBe(100);
    expect(objectiveMarksCents(["a", "b", "c"], ["a"], 1, "partial")).toBe(33);
  });

  it("gives zero for no answer or a question without a key", () => {
    expect(objectiveMarksCents(key, [], 2, "partial")).toBe(0);
    expect(objectiveMarksCents(key, null, 2, "partial")).toBe(0);
    expect(objectiveMarksCents([], ["a"], 2, "partial")).toBe(0);
  });
});

describe("answered", () => {
  it("treats blank text and empty selections as unanswered", () => {
    expect(answered("  ")).toBe(false);
    expect(answered([])).toBe(false);
    expect(answered(null)).toBe(false);
    expect(answered("Gravity pulls.")).toBe(true);
    expect(answered(["a"])).toBe(true);
  });
});

describe("mark", () => {
  const row = (fields: Partial<GradeRow>) => ({
    attemptId: "attempt", qid: "question", position: 1, text: "Question", type: "multi", marks: 2, options: [],
    key: ["a", "b"], response: null, awardedCents: null, zeroed: false, feedback: null, editTimeline: null, ...fields,
  }) as GradeRow;

  it("auto-marks objective questions with the exam's rule", () => {
    expect(mark(row({ response: ["a"] }), "partial")).toBe(100);
    expect(mark(row({ response: ["a"] }), "all_or_nothing")).toBe(0);
  });

  it("always marks single-choice questions all-or-nothing, whatever the exam rule", () => {
    expect(mark(row({ type: "single", key: ["a"], response: ["a"] }), "partial")).toBe(200);
    expect(mark(row({ type: "single", key: ["a"], response: ["b"] }), "partial_negative")).toBe(0);
  });

  it("leaves an answered written question pending (null) until an examiner grades it", () => {
    expect(mark(row({ type: "written", key: [], response: "An essay." }), "partial")).toBeNull();
    expect(mark(row({ type: "written", key: [], response: "   " }), "partial")).toBe(0);
  });

  it("uses the examiner's awarded marks over the automatic mark", () => {
    expect(mark(row({ response: ["a", "b"], awardedCents: 50 }), "all_or_nothing")).toBe(50);
    expect(mark(row({ type: "written", key: [], response: "An essay.", awardedCents: 175 }), "partial")).toBe(175);
  });

  it("gives zero to a zeroed answer, even a correct or already graded one", () => {
    expect(mark(row({ response: ["a", "b"], zeroed: true }), "all_or_nothing")).toBe(0);
    expect(mark(row({ type: "written", key: [], response: "An essay.", awardedCents: 200, zeroed: true }), "partial")).toBe(0);
  });
});
