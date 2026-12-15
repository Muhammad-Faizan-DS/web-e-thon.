import { describe, expect, it } from "vitest";
import { percentile, ruleOfThumb, timeVerdict } from "../time-simulator";

describe("exam time simulator", () => {
  it("interpolates percentiles", () => {
    expect(percentile([2, 2.4, 3, 3, 4, 6], 0.5)).toBe(3);
    expect(percentile([2, 2.4, 3, 3, 4, 6], 0.8)).toBe(4);
    expect(percentile([10, 20], 0.25)).toBe(12.5);
    expect(percentile([], 0.5)).toBeNull();
  });

  it("says whether the paper fits, is tight or is too long", () => {
    expect([timeVerdict(40, 55, 60), timeVerdict(40, 70, 60), timeVerdict(65, 80, 60)]).toEqual(["fits", "tight", "too_long"]);
  });

  it("falls back to a rule of thumb per question type", () => {
    expect(ruleOfThumb([{ type: "single", marks: 1 }, { type: "multi", marks: 2 }, { type: "written", marks: 5 }])).toBe(12.5);
  });
});
