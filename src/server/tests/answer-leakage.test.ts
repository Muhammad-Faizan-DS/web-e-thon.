import { describe, expect, it } from "vitest";
import { containsPhrase, findAnswerLeakage, modelKeyTerms, type LeakQuestion } from "../answer-leakage";

const q = (partial: Partial<LeakQuestion> & Pick<LeakQuestion, "id" | "number" | "text">): LeakQuestion => ({
  type: "single", options: [], modelAnswer: "", ...partial,
});

describe("containsPhrase", () => {
  it("matches whole phrases with word boundaries", () => {
    expect(containsPhrase("The mitochondria produce ATP.", "mitochondria")).toBe(true);
    expect(containsPhrase("The mitochondria produce ATP.", "chondria")).toBe(false);
    expect(containsPhrase("Pick Network layer.", "Network")).toBe(true);
    expect(containsPhrase("short", "abcdefgh")).toBe(false);
  });
});

describe("findAnswerLeakage", () => {
  it("flags when a correct option text appears in another question's stem", () => {
    const items = [
      q({ id: "1", number: 1, text: "Which organelle releases energy?",
        options: [{ text: "Mitochondria", isCorrect: true }, { text: "Ribosome", isCorrect: false }] }),
      q({ id: "2", number: 2, text: "Explain how mitochondria support cellular respiration.", type: "written" }),
    ];
    const pairs = findAnswerLeakage(items);
    expect(pairs).toEqual([expect.objectContaining({
      sourceId: "1", targetId: "2", kind: "option", leaked: "Mitochondria",
    })]);
  });

  it("flags model-answer key terms clustered in another stem", () => {
    const items = [
      q({ id: "a", number: 1, text: "Calculate average speed for the journey.", type: "written",
        modelAnswer: "Average speed equals distance divided by duration: 120 km in 2 hours is 60 km/h." }),
      q({ id: "b", number: 2, text: "In the lab write-up, state that average speed equals distance divided by duration.", type: "written" }),
    ];
    expect(modelKeyTerms(items[0].modelAnswer).length).toBeGreaterThanOrEqual(2);
    expect(findAnswerLeakage(items)).toEqual([expect.objectContaining({
      sourceId: "a", targetId: "b", kind: "model_terms",
    })]);
  });

  it("ignores the source's own stem echoing its option", () => {
    const items = [
      q({ id: "1", number: 1, text: "Mitochondria release energy. What else do they do?",
        options: [{ text: "Mitochondria", isCorrect: true }, { text: "Nucleus", isCorrect: false }] }),
      q({ id: "2", number: 2, text: "Name a membrane-bound organelle.",
        options: [{ text: "Vacuole", isCorrect: true }, { text: "Cell wall", isCorrect: false }] }),
    ];
    expect(findAnswerLeakage(items)).toEqual([]);
  });
});
