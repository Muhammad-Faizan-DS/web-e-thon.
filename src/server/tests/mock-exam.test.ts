import { describe, expect, it } from "vitest";
import { buildMock, onSyllabus, patternSlots, weakTopics, type Slot } from "../mock-exam";

type Q = Parameters<typeof buildMock>[0][number];
const question = (id: string, topic: string, type: Q["type"] = "single", marks = 1, paperId = "old"): Q =>
  ({ id, paperId, paper: paperId, topic, type, text: id, marks, options: [{ id: "a", text: "A", isCorrect: true }] });
const first = () => 0;

describe("Personal exam simulator", () => {
  it("finds weak topics from published marks, weakest first, with enough evidence", () => {
    expect(weakTopics([
      { topic: "Algebra", earned: 1, marks: 4 }, { topic: "Algebra", earned: 1, marks: 2 },
      { topic: "Arithmetic", earned: 5, marks: 5 },
      { topic: "Fractions", earned: 0, marks: 1 },
      { topic: "Graphs", earned: 1, marks: 2 }, { topic: " ", earned: 0, marks: 3 },
    ])).toEqual([{ topic: "General", marks: 3, percent: 0 }, { topic: "Algebra", marks: 6, percent: 33 }, { topic: "Graphs", marks: 2, percent: 50 }]);
    expect(weakTopics([])).toEqual([]);
  });

  it("matches syllabus topics loosely", () => {
    expect(onSyllabus("Linear equations", ["Week 3: linear equations"])).toBe(true);
    expect(onSyllabus("Algebra", ["algebra"])).toBe(true);
    expect(onSyllabus("Statistics", ["Algebra", "  "])).toBe(false);
  });

  it("takes the pattern's questions up to its total marks", () => {
    const paper = [{ type: "single" as const, marks: 2, topic: "A" }, { type: "written" as const, marks: 3, topic: null }, { type: "single" as const, marks: 1, topic: "B" }];
    expect(patternSlots(paper, 5)).toEqual([{ type: "single", marks: 2, topic: "A" }, { type: "written", marks: 3, topic: "General" }]);
    expect(patternSlots(paper, 100)).toHaveLength(3);
  });

  it("fills the pattern by type, leans on weak topics within the share, and never repeats a question", () => {
    const slots: Slot[] = [{ type: "single", marks: 1, topic: "Arithmetic" }, { type: "single", marks: 1, topic: "Arithmetic" },
      { type: "single", marks: 1, topic: "Arithmetic" }, { type: "written", marks: 3, topic: "Arithmetic" }];
    const pool = [question("w1", "Algebra"), question("w2", "Algebra"), question("w3", "Algebra"), question("a1", "Arithmetic"), question("a2", "Arithmetic"),
      question("x1", "Arithmetic", "written", 3)];
    const picks = buildMock(pool, slots, [{ topic: "algebra", percent: 20, marks: 4 }], "pattern", first);
    expect(picks.map((pick) => pick.id)).toHaveLength(4);
    expect(new Set(picks.map((pick) => pick.id)).size).toBe(4);
    expect(picks.map((pick) => pick.type)).toEqual(["single", "single", "single", "written"]);
    // 60% of 4 slots → at most 3 weak picks; all three single slots go to the weak topic.
    expect(picks.filter((pick) => pick.reason.startsWith("Weak area")).map((pick) => pick.topic)).toEqual(["Algebra", "Algebra", "Algebra"]);
    expect(picks[3]).toMatchObject({ id: "x1", reason: "Pattern question 4: Arithmetic" });
  });

  it("prefers questions from other papers than the pattern, and stops when the pool runs out", () => {
    const pool = [question("same", "T", "single", 1, "pattern"), question("other", "T", "single", 1, "older")];
    expect(buildMock(pool, [{ type: "single", marks: 1, topic: "T" }], [], "pattern", first)[0].id).toBe("other");
    expect(buildMock(pool, Array(5).fill({ type: "single", marks: 1, topic: "T" }), [], "pattern", first)).toHaveLength(2);
  });

  it("varies between mocks when several questions fit equally", () => {
    const pool = Array.from({ length: 8 }, (_, index) => question(`q${index}`, "T"));
    const seen = new Set(Array.from({ length: 30 }, () => buildMock(pool, [{ type: "single", marks: 1, topic: "T" }], [], "p")[0].id));
    expect(seen.size).toBeGreaterThan(1);
  });
});
