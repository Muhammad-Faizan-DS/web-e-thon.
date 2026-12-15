import { describe, expect, it } from "vitest";
import { deadline, rulesPending, type AttemptSettings } from "../start";
import type { ExamSettings } from "@/lib/contracts/core";

const base: ExamSettings = {
  multiSelectRule: "all_or_nothing",
  blueprint: [],
  openLimit: 5,
  sequentialReveal: true,
  integrityMode: "review",
  cameraCheck: false,
  shuffleOptions: true,
};

describe("rulesPending / deadline helpers (PRD §5 step 12)", () => {
  it("treats awaitingRules as the rules-screen gate", () => {
    expect(rulesPending(base)).toBe(false);
    expect(rulesPending({ ...base, awaitingRules: true } as AttemptSettings)).toBe(true);
    expect(rulesPending({ ...base, awaitingRules: false } as AttemptSettings)).toBe(false);
  });

  it("caps the personal deadline at the exam window end", () => {
    const started = new Date("2026-01-01T10:00:00.000Z");
    const ends = new Date("2026-01-01T10:20:00.000Z");
    expect(deadline(started, ends, 60, 1).toISOString()).toBe(ends.toISOString());
    expect(deadline(started, ends, 10, 1).toISOString()).toBe("2026-01-01T10:10:00.000Z");
    expect(deadline(started, ends, 10, 1.5).toISOString()).toBe("2026-01-01T10:15:00.000Z");
  });
});
