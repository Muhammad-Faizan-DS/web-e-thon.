import { describe, expect, it } from "vitest";
import { DRIFT, earlyLateDrift } from "../grading-consistency";

describe("earlyLateDrift", () => {
  it("flags a clear early-vs-late mean gap", () => {
    const marks = [
      { awarded: 4, at: 1 }, { awarded: 4, at: 2 },
      { awarded: 1, at: 3 }, { awarded: 1, at: 4 },
    ];
    expect(earlyLateDrift(marks, 4)).toEqual({
      earlyMean: 4, lateMean: 1, gap: 3, earlyCount: 2, lateCount: 2,
    });
    expect(3).toBeGreaterThanOrEqual(4 * DRIFT);
  });

  it("stays quiet for small drift or thin samples", () => {
    expect(earlyLateDrift([{ awarded: 2, at: 1 }, { awarded: 2, at: 2 }, { awarded: 2.5, at: 3 }, { awarded: 2.5, at: 4 }], 4)).toBeNull();
    expect(earlyLateDrift([{ awarded: 4, at: 1 }, { awarded: 1, at: 2 }], 4)).toBeNull();
  });
});
