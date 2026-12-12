import { beforeAll, describe, expect, it } from "vitest";
import { settings } from "@/lib/contracts/core";
import { activationKeyFor, checkPaper, displayKey, drawPaper, hashKey, normalizeKey, paperSeed, reattemptIssues, type PaperQuestion, type PaperSection } from "../paper";

beforeAll(() => { process.env.AUTH_SECRET ??= "unit-test-secret-for-paper-seeding-only"; });

const pool: PaperQuestion[] = Array.from({ length: 12 }, (_, i) => ({
  id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, type: "single", topic: i < 6 ? "Algebra" : "Logic",
  difficulty: 1, marks: 1, text: `Question ${i}`,
  options: ["a", "b", "c", "d"].map((id) => ({ id, text: id.toUpperCase(), isCorrect: id === "a" })),
}));
const config = settings.parse({ blueprint: [{ topic: "Algebra", difficulty: 1, count: 3 }, { topic: "Logic", difficulty: 1, count: 3 }] });
const order = (key: string) => drawPaper(pool, config, { seed: paperSeed(key) }).map(({ questionId, options }) => questionId + ":" + options.map(({ id }) => id).join(""));

describe("activation-key seeded papers", () => {
  it("the same key always reproduces the same paper, including option order", () => {
    expect(order("A1B2C3D4E5F60718")).toEqual(order("a1b2-c3d4-e5f6-0718"));
  });

  it("different candidates' keys give different papers drawn by the same blueprint", () => {
    const papers = new Set(Array.from({ length: 8 }, (_, i) => order(activationKeyFor(`key-row-${i}`)).join("|")));
    expect(papers.size).toBeGreaterThan(1);
    for (const key of ["K1", "K2", "K3"]) {
      const drawn = drawPaper(pool, config, { seed: paperSeed(key) });
      expect(drawn.filter(({ questionId }) => pool.find((q) => q.id === questionId)!.topic === "Algebra")).toHaveLength(3);
      expect(drawn).toHaveLength(6);
    }
  });

  it("derives re-displayable keys whose hash matches what is stored", () => {
    const key = activationKeyFor("row-1");
    expect(key).toMatch(/^[0-9A-F]{16}$/);
    expect(displayKey(key)).toMatch(/^[0-9A-F]{4}(-[0-9A-F]{4}){3}$/);
    expect(hashKey(displayKey(key).toLowerCase())).toBe(hashKey(key));
    expect(normalizeKey(" ab-cd ")).toBe("ABCD");
    expect(activationKeyFor("row-2")).not.toBe(key);
  });
});

// The examiner's publish checklist (PRD §24.3): every section has questions, every blueprint cell can be filled,
// and every possible paper totals the exam's marks.
const section = (fields: Partial<PaperSection> = {}): PaperSection => ({ id: null, title: "", blueprint: null, shuffle: true, marksPerQuestion: null, ...fields });
const question = (id: string, fields: Partial<PaperQuestion> = {}): PaperQuestion => ({ ...pool[0], id, text: id, ...fields });

describe("publish checklist (checkPaper)", () => {
  it("passes a paper whose every draw totals the exam marks", () => {
    expect(checkPaper(pool, [section({ blueprint: config.blueprint })], 6)).toEqual([]);
    expect(checkPaper(pool, [section()], 12)).toEqual([]); // no blueprint: every question, 12 x 1 mark
  });

  it("needs questions and sections", () => {
    expect(checkPaper([], [section()], 1)).toEqual(["Select at least one question."]);
    expect(checkPaper(pool, [], 1)).toContain("Add at least one section.");
    const sections = [section({ id: "s1", title: "A" }), section({ id: "s2", title: "B — Empty" })];
    expect(checkPaper(pool.map((q) => ({ ...q, sectionId: "s1" })), sections, 12)).toEqual(["B — Empty has no questions."]);
  });

  it("names a blueprint cell without enough questions, with the section when there are several", () => {
    expect(checkPaper(pool, [section({ blueprint: [{ topic: "Algebra", difficulty: 1, count: 7 }] })], 7))
      .toEqual(["Algebra (difficulty 1) needs 7; 6 available."]);
    const two = [section({ id: "s1", title: "Part 1", blueprint: [{ topic: "Logic", difficulty: 2, count: 1 }] }), section({ id: "s2", title: "Part 2" })];
    const placed = pool.map((q, i) => ({ ...q, sectionId: i % 2 ? "s2" : "s1" }));
    expect(checkPaper(placed, two, 7)).toEqual(["Part 1: Logic (difficulty 2) needs 1; 0 available."]);
  });

  it("refuses a blueprint whose papers could total different marks, unless the section fixes marks per question", () => {
    const mixed = [question("q1", { marks: 1 }), question("q2", { marks: 2 })];
    const draw = [{ topic: "Algebra", difficulty: 1, count: 1 }] satisfies PaperSection["blueprint"];
    expect(checkPaper(mixed, [section({ blueprint: draw })], 1)).toEqual(["Every possible paper must total 1 marks. The current range is 1–2."]);
    expect(checkPaper(mixed, [section({ blueprint: draw, marksPerQuestion: 3 })], 3)).toEqual([]);
    const sections = [section({ id: "s1", title: "A" }), section({ id: "s2", title: "B" })];
    expect(checkPaper(mixed.map((q, i) => ({ ...q, sectionId: `s${i + 1}` })), sections, 4))
      .toEqual(["Section marks must add up to 4 on every paper. The current range is 3–3."]);
  });
});

describe("strict-mode re-attempt check (reattemptIssues)", () => {
  const message = ["Add enough alternatives in the same blueprint cells to replace half of a re-attempt paper."];
  it("passes when each cell has spare questions for at least half the paper", () => {
    expect(reattemptIssues(pool, [section({ blueprint: config.blueprint })])).toEqual([]);
  });
  it("fails when the paper uses the whole pool", () => {
    expect(reattemptIssues(pool, [section({ blueprint: [{ topic: "Algebra", difficulty: 1, count: 6 }, { topic: "Logic", difficulty: 1, count: 6 }] })])).toEqual(message);
    expect(reattemptIssues(pool, [section()])).toEqual(message);
  });
});

describe("drawing a sectioned paper", () => {
  it("keeps sections in order, fixed order where shuffling is off, section marks, and no answer keys in the options", () => {
    const placed = pool.map((q, i) => ({ ...q, sectionId: i < 4 ? "first" : "second", position: 12 - i }));
    const paper = drawPaper(placed, config, { seed: paperSeed("SECTIONS"), sections: [
      section({ id: "first", title: "First", shuffle: false, marksPerQuestion: 5 }),
      section({ id: "second", title: "Second", blueprint: [{ topic: "Logic", difficulty: 1, count: 2 }] }),
    ] });
    expect(paper.map(({ sectionId }) => sectionId)).toEqual(["first", "first", "first", "first", "second", "second"]);
    expect(paper.slice(0, 4).map(({ questionId }) => questionId)).toEqual([3, 2, 1, 0].map((i) => pool[i].id)); // by position
    expect(paper.map(({ marks }) => marks)).toEqual([5, 5, 5, 5, 1, 1]);
    expect(paper.map(({ position }) => position)).toEqual([1, 2, 3, 4, 5, 6]);
    for (const row of paper) {
      expect(row.options.every((option) => Object.keys(option).sort().join() === "id,text")).toBe(true);
      expect(row.answerKey).toEqual(["a"]);
    }
  });

  it("gives a re-attempt a paper that replaces about half of the previous questions", () => {
    const first = drawPaper(pool, config, { seed: paperSeed("FIRST") });
    const previous = new Set(first.map(({ questionId }) => questionId));
    for (const key of ["R1", "R2", "R3"]) {
      const again = drawPaper(pool, config, { seed: paperSeed(key), previous });
      expect(again).toHaveLength(6);
      expect(again.filter(({ questionId }) => previous.has(questionId))).toHaveLength(3);
    }
  });
});
