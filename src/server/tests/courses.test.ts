import { describe, expect, it } from "vitest";
import { courseInput, releaseInput } from "@/lib/contracts/courses";
import { normalCode } from "../courses";
import { cellFor, totalOf } from "../gradebook";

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
