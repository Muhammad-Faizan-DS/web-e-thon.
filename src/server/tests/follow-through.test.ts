import { describe, expect, it } from "vitest";
import { carriedNumbers, numbers, suggestedLinks } from "../follow-through";

describe("mistakes carried forward", () => {
  it("normalises numbers", () => {
    expect([...numbers("Total 1,200 kg, then 3.50 and -2")]).toEqual(["1200", "3.5", "-2"]);
  });

  it("finds the candidate's own earlier result reused later, ignoring numbers the questions and model answer give", () => {
    const earlier = { question: "A car travels 120 km in 2 hours. Find its speed.", model: "Speed = 120 / 2 = 60 km/h", answer: "120 / 2 = 50 km/h" };
    expect(carriedNumbers(earlier, { question: "Using your speed, how far does it go in 3 hours?", answer: "50 × 3 = 150 km" })).toEqual(["50"]);
    // Their right answer, or a fresh wrong number, is not a carried mistake.
    expect(carriedNumbers({ ...earlier, answer: "120 / 2 = 60" }, { question: "In 3 hours?", answer: "60 × 3 = 180" })).toEqual([]);
    expect(carriedNumbers(earlier, { question: "In 3 hours?", answer: "about 170 km" })).toEqual([]);
    // A number the later question itself gives does not count.
    expect(carriedNumbers(earlier, { question: "Assume 50 km/h. In 3 hours?", answer: "50 × 3 = 150" })).toEqual([]);
  });

  it("suggests linking a written question whose wording builds on the previous one", () => {
    expect(suggestedLinks([
      { id: "a", number: 1, text: "Find the speed.", type: "written" },
      { id: "m", number: 2, text: "Pick one.", type: "single" },
      { id: "b", number: 3, text: "Hence find the distance in 3 hours.", type: "written" },
      { id: "c", number: 4, text: "Explain inertia.", type: "written" },
    ])).toEqual([{ questionId: "b", dependsOnId: "a" }]);
  });
});
