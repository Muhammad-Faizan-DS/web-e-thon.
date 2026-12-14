import { describe, expect, it } from "vitest";
import { builtInQuestion, generatable, nextLevel, START_LEVEL } from "../ai-examiner";

describe("Personal AI examiner: built-in practice set", () => {
  it("writes four distinct options with exactly one right answer, each with a reason, at every level", () => {
    for (const topic of ["Percentages", "Linear equations", "Arithmetic operations"]) {
      for (let level = 1; level <= 5; level++) {
        for (let run = 0; run < 25; run++) {
          const built = builtInQuestion(topic, level);
          expect(built.question.length, `${topic} ${level}`).toBeGreaterThan(5);
          expect(built.options).toHaveLength(4);
          expect(new Set(built.options.map((option) => option.text)).size, `${topic} ${level}: ${JSON.stringify(built)}`).toBe(4);
          expect(new Set(built.options.map((option) => option.id)).size).toBe(4);
          expect(built.options.filter((option) => option.isCorrect)).toHaveLength(1);
          for (const option of built.options) expect(option.why.length).toBeGreaterThan(5);
        }
      }
    }
  });

  it("gives the right numeric answer", () => {
    for (let run = 0; run < 20; run++) {
      const built = builtInQuestion("Linear equations", 2);
      const [, a, total] = /Solve for x: (\d+)x = (\d+)/.exec(built.question)!;
      expect(built.options.find((option) => option.isCorrect)!.text).toBe(String(Number(total) / Number(a)));
    }
    for (let run = 0; run < 20; run++) {
      const built = builtInQuestion("Percentages", 1);
      const [, share, whole] = /What is ([\d.]+)% of (\d+)\?/.exec(built.question)!;
      expect(Number(built.options.find((option) => option.isCorrect)!.text)).toBeCloseTo(Number(share) * Number(whole) / 100);
    }
  });

  it("moves one level up after a right answer and one down after a wrong one, within 1–5", () => {
    expect(START_LEVEL).toBe(2);
    expect(nextLevel(2, true)).toBe(3);
    expect(nextLevel(2, false)).toBe(1);
    expect(nextLevel(5, true)).toBe(5);
    expect(nextLevel(1, false)).toBe(1);
  });

  it("knows which topics the practice set can cover", () => {
    expect(generatable("Linear equations")).toBe(true);
    expect(generatable("Percentages and ratios")).toBe(true);
    expect(generatable("Photosynthesis")).toBe(false);
  });
});
