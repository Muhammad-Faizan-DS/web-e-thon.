import { describe, expect, it } from "vitest";
import { summarize, type AgreementInput } from "../copilot-agreement";

const criteria = [
  { criterionId: "c1", label: "Calculates", max: 1, points: 1, reason: "Right number.", evidence: [] },
  { criterionId: "c2", label: "Explains", max: 1, points: 0, reason: "Describes recall.", evidence: [] },
];
let n = 0;
const row = (patch: Partial<AgreementInput>): AgreementInput => ({ id: `s${++n}`, attemptId: `a${n}`, questionId: "q1", candidate: `Student ${n}`, position: 1,
  question: "Q", source: "live_ai", model: "m", status: "approved", flags: [], criteria, final: [{ criterionId: "c1", points: 1 }, { criterionId: "c2", points: 0 }],
  reviewNote: null, decider: "Examiner", createdAt: new Date(1_000 * n), decidedAt: new Date(1_000 * n + 500), currentCents: 100, ...patch });

describe("AI marking agreement", () => {
  it("counts unchanged and edited decisions with their direction, differences and criteria", () => {
    const result = summarize([
      row({}),
      row({ final: [{ criterionId: "c1", points: 1 }, { criterionId: "c2", points: 0.5 }], currentCents: 150 }),
      row({ final: [{ criterionId: "c1", points: 0 }, { criterionId: "c2", points: 0 }], currentCents: 0 }),
      row({ final: [{ criterionId: "c1", points: 0 }, { criterionId: "c2", points: 1 }], currentCents: 200 }),
    ]);
    expect(result).toMatchObject({ answers: 4, decided: 4, unchanged: 1, edited: 3, raised: 1, lowered: 1, sameTotalDifferentCriteria: 1,
      meanAbsoluteDifference: 0.38, meanSignedDifference: -0.13, changedLater: 1, smallSample: true });
    expect(result.criteria).toEqual([
      expect.objectContaining({ criterionId: "c1", decisions: 4, changed: 2, meanAbsoluteDifference: 0.5 }),
      expect.objectContaining({ criterionId: "c2", decisions: 4, changed: 2, meanAbsoluteDifference: 0.38 }),
    ]);
    expect(result.rows.find((item) => item.currentMark !== null)).toMatchObject({ final: 1, currentMark: 2 });
    expect(result.rows[1].criteria[1]).toMatchObject({ suggested: 0, final: 0.5, reason: "Describes recall." });
  });

  it("uses the latest decision per answer, and counts referrals and pending drafts apart", () => {
    const result = summarize([
      row({ attemptId: "x", status: "approved", decidedAt: new Date(10_000) }),
      row({ attemptId: "x", status: "draft", final: null, decidedAt: null, createdAt: new Date(20_000) }),
      row({ attemptId: "y", status: "needs_review", final: null, reviewNote: "Check wording", flags: ["Asks the marker for full marks"] }),
      row({ attemptId: "z", status: "draft", final: null, decidedAt: null }),
    ]);
    expect(result).toMatchObject({ answers: 3, decided: 1, unchanged: 1, referrals: 1, flaggedAtCreation: 1, pending: 1,
      referralNotes: [{ note: "Check wording" }] });
  });

  it("returns empty counts, not errors, with no suggestions", () => {
    expect(summarize([])).toMatchObject({ answers: 0, decided: 0, meanAbsoluteDifference: null, criteria: [], rows: [], smallSample: true });
  });
});
