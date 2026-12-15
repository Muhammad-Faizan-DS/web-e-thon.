import { describe, expect, it } from "vitest";
import { unusualChanges, type Change } from "../result-verification";

const at = (minute: number) => new Date(Date.UTC(2026, 11, 14, 10, minute));
const change = (questionId: string, minute: number, before: number | null, after: number, attemptId = "a"): Change =>
  ({ attemptId, questionId, at: at(minute), before, after, action: "answer_graded" });
const marks = new Map([["q1", 4], ["q2", 10]]);

describe("unusual mark changes", () => {
  it("ignores first marks and small corrections", () => {
    expect(unusualChanges([change("q1", 1, null, 400), change("q1", 2, 400, 300), change("q2", 1, null, 0)], marks, null)).toEqual([]);
  });

  it("flags a change of half the question or more", () => {
    expect(unusualChanges([change("q1", 1, null, 400), change("q1", 2, 400, 100)], marks, null))
      .toEqual([{ attemptId: "a", questionId: "q1", reason: "big_change", detail: "changed from 4 to 1" }]);
  });

  it("flags an answer changed three or more times", () => {
    const found = unusualChanges([change("q2", 1, null, 500), change("q2", 2, 500, 600), change("q2", 3, 600, 500), change("q2", 4, 500, 600)], marks, null);
    expect(found.map(({ reason, detail }) => [reason, detail])).toEqual([["many_changes", "changed 3 times after the first mark"]]);
  });

  it("flags a mark lowered after publication, not one raised", () => {
    const found = unusualChanges([change("q2", 1, null, 800), change("q2", 30, 800, 700), change("q1", 1, null, 100), change("q1", 31, 100, 200)], marks, at(20));
    expect(found.map(({ questionId, reason }) => [questionId, reason])).toEqual([["q2", "lowered_after_publication"]]);
  });
});
