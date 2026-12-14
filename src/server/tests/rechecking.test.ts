import { describe, expect, it } from "vitest";
import { contentWords, inconsistentMarks, sameMeaning, usualMark } from "../rechecking";

const A = "Photosynthesis turns light energy into chemical energy stored as glucose in the chloroplast.";
const B = "In the chloroplast, photosynthesis turns light energy into chemical energy, stored as glucose.";
const C = "Plants breathe out oxygen at night and absorb carbon dioxide through their roots.";

describe("smart rechecking", () => {
  it("treats answers with the same content words as the same, whatever the order and common words", () => {
    expect(sameMeaning(contentWords(A), contentWords(B))).toBe("same");
    expect(sameMeaning(contentWords(A), contentWords(C))).toBeNull();
    expect(sameMeaning(contentWords(A), contentWords(A.replace("glucose", "sugar")))).toBe("nearly");
  });

  it("only compares very short answers when their words match exactly", () => {
    expect(sameMeaning(contentWords("Mitochondria"), contentWords("mitochondria."))).toBe("same");
    expect(sameMeaning(contentWords("red blue green"), contentWords("red blue yellow"))).toBeNull();
  });

  it("lists each group of answers saying the same thing once, when its marks are spread a quarter of the question or more", () => {
    const groups = inconsistentMarks([
      { id: "a", text: A, cents: 400 }, { id: "b", text: B, cents: 100 }, { id: "c", text: C, cents: 100 },
      { id: "d", text: A.replace("glucose", "sugar"), cents: 300 }, { id: "e", text: B, cents: 350 },
      { id: "f", text: C, cents: 100 }, { id: "g", text: "Mitochondria", cents: 200 }, { id: "h", text: "mitochondria.", cents: 100 },
    ], 4);
    expect(groups.map(({ answers, wording, spreadCents }) => [answers.map(({ id }) => id), wording, spreadCents])).toEqual([
      [["a", "e", "d", "b"], "nearly", 300],
      [["g", "h"], "same", 100],
    ]);
  });

  it("leaves out groups whose marks are close", () => {
    expect(inconsistentMarks([{ id: "a", text: A, cents: 400 }, { id: "b", text: B, cents: 350 }], 4)).toEqual([]);
  });

  it("finds the mark most of a group was given", () => {
    expect(usualMark([{ id: "a", text: "", cents: 300 }, { id: "b", text: "", cents: 100 }, { id: "c", text: "", cents: 100 }])).toBe(100);
    expect(usualMark([{ id: "a", text: "", cents: 300 }, { id: "b", text: "", cents: 100 }])).toBe(300);
  });
});

describe("smart rechecking groups", () => {
  it("does not chain answers that differ from the group's first answer", () => {
    const base = "alpha beta gamma delta epsilon zeta eta theta";
    const step = "beta gamma delta epsilon zeta eta theta iota";
    const far = "gamma delta epsilon zeta eta theta iota kappa";
    // base~step and step~far are close (7 of 9 words shared), base~far is not (6 of 10).
    const groups = inconsistentMarks([{ id: "a", text: base, cents: 400 }, { id: "b", text: step, cents: 100 }, { id: "c", text: far, cents: 400 }], 4);
    expect(groups.map(({ answers }) => answers.map(({ id }) => id))).toEqual([["a", "b"]]);
  });
});
