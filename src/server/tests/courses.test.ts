import { describe, expect, it } from "vitest";
import { courseInput, releaseInput } from "@/lib/contracts/courses";
import { normalCode } from "../courses";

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
