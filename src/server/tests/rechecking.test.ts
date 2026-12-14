import { describe, expect, it } from "vitest";
import { contentWords, inconsistentMarks, sameMeaning } from "../rechecking";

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

  it("lists pairs only when the mark gap is at least a quarter of the question, widest gap first", () => {
    const pairs = inconsistentMarks([
      { id: "a", text: A, cents: 400 }, { id: "b", text: B, cents: 100 }, { id: "c", text: C, cents: 100 },
      { id: "d", text: A.replace("glucose", "sugar"), cents: 300 }, { id: "e", text: B, cents: 350 },
    ], 4);
    expect(pairs.map(({ left, right, gapCents }) => [left.id, right.id, gapCents])).toEqual([
      ["a", "b", 300], ["e", "b", 250], ["d", "b", 200], ["a", "d", 100],
    ]);
  });

  it("ignores gaps below the threshold", () => {
    expect(inconsistentMarks([{ id: "a", text: A, cents: 400 }, { id: "b", text: B, cents: 350 }], 4)).toEqual([]);
  });
});
