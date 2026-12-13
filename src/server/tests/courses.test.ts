import { describe, expect, it } from "vitest";
import { courseInput, releaseInput } from "@/lib/contracts/courses";
import { normalCode } from "../courses";
import { cellFor, totalOf } from "../gradebook";
import { attainment, outcomesFor } from "../clo-report";

describe("Course hub contracts", () => {
  it("normalises course codes the same way exams are matched", () => {
    expect(courseInput.parse({ code: "  ds   101 ", title: "Data Science" }).code).toBe("DS 101");
    expect(normalCode(" ds   101 ")).toBe("DS 101");
    expect(courseInput.safeParse({ code: "<b>", title: "Bad code" }).success).toBe(false);
  });

  it("rejects duplicate outcome ids, duplicate weeks and unknown outcome references", () => {
    const base = { code: "CS-1", title: "Computing", outcomes: [{ id: "CLO1", text: "Write programs." }] };
    expect(courseInput.safeParse({ ...base, weeks: [{ week: 1, topic: "Intro", outcomes: ["CLO1"] }] }).success).toBe(true);
    expect(courseInput.safeParse({ ...base, outcomes: [...base.outcomes, { id: "clo1", text: "Again." }] }).success).toBe(false);
    expect(courseInput.safeParse({ ...base, weeks: [{ week: 1, topic: "Intro" }, { week: 1, topic: "Again" }] }).success).toBe(false);
    const unknown = courseInput.safeParse({ ...base, weeks: [{ week: 2, topic: "Loops", outcomes: ["CLO9"] }] });
    expect(unknown.success).toBe(false);
    expect(unknown.error?.issues[0].message).toContain("CLO9");
  });

  it("releases questions only by default", () => {
    expect(releaseInput.parse({ examId: "00000000-0000-4000-8000-000000000000" })).toMatchObject({ includeAnswers: false, includeRubrics: false, acknowledge: false });
  });
});

describe("Course gradebook rules", () => {
  const ended = { endsAt: new Date(Date.now() - 60_000), resultsPublished: true };
  const later = { endsAt: new Date(Date.now() + 60_000), resultsPublished: false };
  it("labels each cell from the latest attempt", () => {
    expect(cellFor(ended, true, { status: "graded", scoreCents: 1250 })).toEqual({ state: "graded", score: 12.5, published: true });
    expect(cellFor(ended, true, { status: "submitted", scoreCents: null }).state).toBe("awaiting_grading");
    expect(cellFor(ended, true, { status: "auto_submitted", scoreCents: null }).state).toBe("awaiting_grading");
    expect(cellFor(ended, true, { status: "voided", scoreCents: null }).state).toBe("voided");
    expect(cellFor(ended, true, undefined).state).toBe("missed");
    expect(cellFor(later, true, undefined).state).toBe("not_yet_taken");
    expect(cellFor(later, false, undefined).state).toBe("not_enrolled");
  });
  it("adds graded exams only: an exam not graded yet is not a zero", () => {
    const exams = [{ id: "a", totalMarks: 10 }, { id: "b", totalMarks: 20 }, { id: "c", totalMarks: 30 }];
    expect(totalOf(exams, {
      a: { state: "graded", score: 7.5, published: true },
      b: { state: "awaiting_grading", score: null, published: false },
      c: { state: "graded", score: 15, published: true },
    })).toEqual({ score: 22.5, max: 40, percent: 56.3, graded: 2 });
    expect(totalOf(exams, {})).toEqual({ score: 0, max: 0, percent: null, graded: 0 });
  });
});

describe("Course materials", () => {
  const withMaterial = (url: string) => courseInput.safeParse({ code: "CS-2", title: "Computing", weeks: [{ week: 1, topic: "Intro", materials: [{ title: "Slides", url }] }] });
  it("accepts web links and defaults the type to a plain link", () => {
    const parsed = withMaterial("https://example.org/slides.pdf");
    expect(parsed.success).toBe(true);
    expect(parsed.data?.weeks[0].materials[0]).toEqual({ title: "Slides", url: "https://example.org/slides.pdf", kind: "link", note: "" });
    expect(courseInput.parse({ code: "CS-2", title: "Computing", weeks: [{ week: 1, topic: "Intro" }] }).weeks[0].materials).toEqual([]);
  });
  it("refuses the same link twice in one week", () => {
    expect(courseInput.safeParse({ code: "CS-2", title: "Computing", weeks: [{ week: 1, topic: "Intro",
      materials: [{ title: "Slides", url: "https://example.org/a" }, { title: "Again", url: "https://example.org/a" }] }] }).success).toBe(false);
  });
  it("refuses script, data and relative links", () => {
    for (const url of ["javascript:alert(1)", "JAVASCRIPT:alert(1)", "data:text/html,<b>x</b>", "/samples/a.pdf", "ftp://example.org/a", "https://"]) {
      expect(withMaterial(url).success, url).toBe(false);
    }
  });
});


describe("CLO report", () => {
  const outcomes = [{ id: "CLO1", text: "Add.", topics: ["arithmetic"] }, { id: "CLO2", text: "Explain.", topics: [] }, { id: "CLO3", text: "Unused." }];
  it("maps a question by topic or by a tag with the outcome id, ignoring case", () => {
    expect(outcomesFor({ topic: "Arithmetic", tags: [] }, outcomes)).toEqual(["CLO1"]);
    expect(outcomesFor({ topic: "Essays", tags: ["clo2"] }, outcomes)).toEqual(["CLO2"]);
    expect(outcomesFor({ topic: "Arithmetic", tags: ["CLO2"] }, outcomes)).toEqual(["CLO1", "CLO2"]);
    expect(outcomesFor({ topic: "Geometry", tags: ["week-1"] }, outcomes)).toEqual([]);
  });
  it("adds earned over available marks, leaves pending answers out and counts students meeting the threshold", () => {
    const questions = [{ examId: "e", questionId: "q1", topic: "Arithmetic", tags: [] }, { examId: "e", questionId: "q2", topic: "Essays", tags: ["CLO2"] },
      { examId: "e", questionId: "q3", topic: "Geometry", tags: [] }];
    const answers = [
      { candidateId: "a", examId: "e", questionId: "q1", earnedCents: 200, maxCents: 200 },
      { candidateId: "b", examId: "e", questionId: "q1", earnedCents: 50, maxCents: 200 },
      { candidateId: "a", examId: "e", questionId: "q2", earnedCents: 100, maxCents: 200 },
      { candidateId: "b", examId: "e", questionId: "q2", earnedCents: null, maxCents: 200 },
    ];
    const { outcomes: rows, unmapped } = attainment(outcomes, questions, answers, 60);
    expect(rows[0]).toMatchObject({ id: "CLO1", questions: 1, percent: 62.5, earned: 2.5, max: 4, students: 2, meeting: 1, meetingPercent: 50, pending: 0 });
    expect(rows[1]).toMatchObject({ id: "CLO2", percent: 50, students: 1, meeting: 0, pending: 1 });
    expect(rows[2]).toMatchObject({ id: "CLO3", questions: 0, percent: null, students: 0, meetingPercent: null });
    expect(unmapped.map((question) => question.questionId)).toEqual(["q3"]);
  });
});
