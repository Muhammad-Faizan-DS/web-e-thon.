import { describe, expect, it } from "vitest";
import { examInput, examPatch, examType, questionInput, settings } from "@/lib/contracts/core";
import { examPresets, sectionImport, sectionInput, sectionPatch, sectionReorder } from "@/lib/contracts/sections";

const id = "00000000-0000-4000-8000-000000000001";
const window = { startsAt: "2026-12-01T09:00:00Z", endsAt: "2026-12-01T11:00:00+02:00" };
const exam = { title: "Statistics midterm", ...window, durationMin: 60, totalMarks: 10, settings: {} };
const choice = (id: string, isCorrect: boolean) => ({ id, text: id.toUpperCase(), isCorrect });
const single = { type: "single", text: "2 + 2 = ?", topic: "Algebra", difficulty: 1, marks: 1, options: [choice("a", true), choice("b", false)] };
const message = (result: { success: boolean; error?: { issues: Array<{ message: string }> } }) => result.error?.issues[0]?.message;

describe("exam form (examInput)", () => {
  it("fills the defaults the builder relies on", () => {
    expect(examInput.parse(exam)).toEqual({
      ...exam, examType: "quiz", course: "", instructions: "",
      settings: { multiSelectRule: "all_or_nothing", blueprint: [], openLimit: 5, sequentialReveal: true, integrityMode: "review", cameraCheck: false, shuffleOptions: true },
    });
  });

  it("trims text and rejects blank titles, unknown fields and out-of-range numbers", () => {
    expect(examInput.parse({ ...exam, title: "  Quiz 1  ", course: " STAT 201 " })).toMatchObject({ title: "Quiz 1", course: "STAT 201" });
    for (const bad of [
      { title: "   " }, { title: "x".repeat(201) }, { course: "x".repeat(101) }, { instructions: "x".repeat(16_001) },
      { durationMin: 0 }, { durationMin: 1_441 }, { durationMin: 1.5 }, { totalMarks: 0 }, { totalMarks: 200_001 },
      { examType: "exam" }, { startsAt: "2026-12-01T09:00" }, { endsAt: "tomorrow" }, { proctor: true },
    ]) expect(examInput.safeParse({ ...exam, ...bad }).success, JSON.stringify(bad)).toBe(false);
  });

  it("a partial edit carries only the fields that were sent", () => {
    expect(examPatch.parse({ id, endsAt: window.endsAt })).toEqual({ id, endsAt: window.endsAt });
    expect(examPatch.parse({ id, title: " Renamed " })).toEqual({ id, title: "Renamed" });
    expect(examPatch.safeParse({ endsAt: window.endsAt }).success).toBe(false);
    expect(examPatch.safeParse({ id, status: "published" }).success).toBe(false);
    expect(examPatch.safeParse({ id, totalMarks: 0 }).success).toBe(false);
  });
});

describe("delivery settings", () => {
  it("accepts an unlimited open-question limit and every grading rule", () => {
    expect(settings.parse({ openLimit: null }).openLimit).toBeNull();
    for (const multiSelectRule of ["all_or_nothing", "partial", "partial_negative"]) expect(settings.parse({ multiSelectRule }).multiSelectRule).toBe(multiSelectRule);
    expect(settings.safeParse({ multiSelectRule: "best_effort" }).success).toBe(false);
    expect(settings.safeParse({ openLimit: 0 }).success).toBe(false);
    expect(settings.safeParse({ integrityMode: "lockdown" }).success).toBe(false);
  });

  it("rejects repeated blueprint cells and papers over 200 questions", () => {
    const cell = { topic: "Algebra", difficulty: 1, count: 2 };
    expect(settings.parse({ blueprint: [cell, { ...cell, difficulty: 2 }] }).blueprint).toHaveLength(2);
    expect(message(settings.safeParse({ blueprint: [cell, { ...cell, count: 5 }] }))).toBe("Use unique topic/difficulty cells and at most 200 paper questions.");
    expect(settings.safeParse({ blueprint: [{ ...cell, count: 150 }, { ...cell, topic: "Logic", count: 51 }] }).success).toBe(false);
    expect(settings.safeParse({ blueprint: [{ ...cell, difficulty: 4 }] }).success).toBe(false);
    expect(settings.safeParse({ blueprint: [{ ...cell, count: 0 }] }).success).toBe(false);
  });
});

describe("exam type presets", () => {
  it("offers one preset per exam type, in order, each valid as exam settings", () => {
    expect(examPresets.map(({ type }) => type)).toEqual(examType.options);
    for (const preset of examPresets) {
      expect(settings.safeParse(preset.settings).success, preset.type).toBe(true);
      expect(examInput.safeParse({ ...exam, examType: preset.type, durationMin: preset.durationMin, settings: preset.settings }).success, preset.type).toBe(true);
      expect(preset.settings.cameraCheck).toBe(preset.camera === "on");
    }
  });

  it("raises the stakes from practice to final", () => {
    const by = Object.fromEntries(examPresets.map((preset) => [preset.type, preset]));
    expect(by.practice.settings).toMatchObject({ integrityMode: "standard", openLimit: null, sequentialReveal: false });
    expect(by.quiz.settings.integrityMode).toBe("review");
    for (const type of ["midterm", "final"]) expect(by[type].settings).toMatchObject({ integrityMode: "strict", sequentialReveal: true, openLimit: 5 });
    expect(by.final).toMatchObject({ camera: "on", settings: { cameraCheck: true } });
    expect(examPresets.filter(({ resultsRelease }) => resultsRelease === "instant").map(({ type }) => type)).toEqual(["practice"]);
  });
});

describe("questions written in the builder", () => {
  it("matches options to the question type", () => {
    expect(questionInput.parse(single)).toMatchObject({ type: "single", options: single.options });
    expect(questionInput.parse({ ...single, type: "multi", options: [choice("a", true), choice("b", true), choice("c", false)] }).type).toBe("multi");
    expect(questionInput.parse({ ...single, type: "written", options: undefined }).options).toEqual([]);
    for (const bad of [
      { options: [choice("a", true), choice("b", true)] }, // single with two right answers
      { options: [choice("a", false), choice("b", false)] }, // no right answer
      { options: [choice("a", true)] }, // one option
      { options: [choice("a", true), choice("a", false)] }, // repeated option id
      { type: "written" }, // written questions take no options
    ]) expect(message(questionInput.safeParse({ ...single, ...bad })), JSON.stringify(bad)).toBe("Options and correct choices must match the question type.");
  });

  it("checks marks, difficulty, text and tags", () => {
    for (const bad of [{ marks: 0 }, { marks: 1_001 }, { difficulty: 4 }, { text: " " }, { topic: "" }, { tags: ["Proofs", "proofs"] }, { answer: "a" }]) {
      expect(questionInput.safeParse({ ...single, ...bad }).success, JSON.stringify(bad)).toBe(false);
    }
    expect(questionInput.parse({ ...single, tags: [" proofs "], course: "MATH-101" })).toMatchObject({ tags: ["proofs"], course: "MATH-101" });
  });
});

describe("sections", () => {
  it("a new section needs only a title", () => {
    expect(sectionInput.parse({ title: " Part 1 " })).toEqual({ title: "Part 1", instructions: "", allowedTypes: [], shuffle: true, blueprint: [], marksPerQuestion: null });
    expect(sectionInput.safeParse({ title: "" }).success).toBe(false);
    expect(sectionInput.safeParse({ title: "Part 1", position: 3 }).success).toBe(false);
    expect(message(sectionInput.safeParse({ title: "Part 1", allowedTypes: ["single", "single"] }))).toBe("Use each type once.");
    const cell = { topic: "Logic", difficulty: 2, count: 1 };
    expect(message(sectionInput.safeParse({ title: "Part 1", blueprint: [cell, cell] }))).toBe("Use unique topic/difficulty cells.");
    expect(sectionInput.safeParse({ title: "Part 1", marksPerQuestion: 0 }).success).toBe(false);
  });

  it("an edit changes only what it sends and must change something", () => {
    expect(sectionPatch.parse({ id, shuffle: false })).toEqual({ id, shuffle: false });
    expect(sectionPatch.parse({ id, marksPerQuestion: null })).toEqual({ id, marksPerQuestion: null });
    expect(message(sectionPatch.safeParse({ id }))).toBe("Choose a change.");
    expect(sectionPatch.safeParse({ title: "No id" }).success).toBe(false);
  });

  it("reordering lists each section once", () => {
    const other = "00000000-0000-4000-8000-000000000002";
    expect(sectionReorder.parse({ sectionIds: [other, id] }).sectionIds).toEqual([other, id]);
    expect(message(sectionReorder.safeParse({ sectionIds: [id, id] }))).toBe("Use each section once.");
    expect(sectionReorder.safeParse({ sectionIds: [] }).success).toBe(false);
    expect(sectionReorder.safeParse({ sectionIds: ["not-an-id"] }).success).toBe(false);
  });

  it("imports into a section default to the exam's course unless one is given", () => {
    const content = "1. 2 + 2 = ?\nA. 4\nB. 5\nAnswer: A\nTopic: Algebra";
    expect(sectionImport.parse({ format: "text", content })).not.toHaveProperty("course");
    expect(sectionImport.parse({ format: "text", content, course: "MATH-101", tags: ["week 1"] })).toMatchObject({ course: "MATH-101", tags: ["week 1"] });
    expect(sectionImport.safeParse({ format: "text", content, sectionId: id }).success).toBe(false);
  });
});
