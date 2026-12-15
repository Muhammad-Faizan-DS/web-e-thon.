import { describe, expect, it } from "vitest";
import { sameTerms, styleMismatches, styleSummary, subjectTerms, writingStyle, type Styled } from "../marking-bias";

const ENGLISH = "Photosynthesis converts light energy into chemical energy, which is stored as glucose inside the chloroplast.";
const ROMAN = "Photosynthesis mein light energy chemical energy mein convert hoti hai aur glucose chloroplast ke andar banta hai.";
const SIMPLE = "Plants use light to make food. The food is glucose. It is made in the chloroplast.";
const OFF = "Plants breathe out oxygen at night and take carbon dioxide in through their roots.";

describe("writing style", () => {
  it("tells English, simple English and Roman Urdu apart", () => {
    expect([ENGLISH, ROMAN, SIMPLE].map(writingStyle)).toEqual(["english", "roman_urdu", "simple_english"]);
    expect(writingStyle("Yeh process chloroplast mein hota hai kyunke wahan chlorophyll hai.")).toBe("roman_urdu");
  });

  it("compares the subject terms across languages", () => {
    expect(sameTerms(subjectTerms(ENGLISH), subjectTerms(ROMAN))).toBe(true);
    expect(sameTerms(subjectTerms(ENGLISH), subjectTerms(OFF))).toBe(false);
  });

  it("lists each lower-marked answer once against the best-marked match in another style", () => {
    const answers: Styled[] = [
      { id: "e1", text: ENGLISH, cents: 400, style: "english" }, { id: "e2", text: ENGLISH, cents: 300, style: "english" },
      { id: "r1", text: ROMAN, cents: 100, style: "roman_urdu" }, { id: "r2", text: ROMAN, cents: 350, style: "roman_urdu" },
      { id: "o", text: OFF, cents: 0, style: "english" },
    ];
    expect(styleMismatches(answers, 4).map(({ lower, higher, gapCents }) => [lower.id, higher.id, gapCents])).toEqual([["r1", "e1", 300]]);
  });

  it("notes a style whose average trails another by 20 points or more", () => {
    const make = (style: Styled["style"], cents: number[]) => cents.map((value, i) => ({ id: style + i, text: "", cents: value, style }));
    const summary = styleSummary([...make("english", [400, 300, 400]), ...make("roman_urdu", [200, 200, 300]), ...make("simple_english", [400])], 4);
    expect(summary.rows).toEqual([{ style: "english", answers: 3, average: 92 }, { style: "simple_english", answers: 1, average: 100 },
      { style: "roman_urdu", answers: 3, average: 58 }]);
    expect(summary.trailing).toEqual(["roman_urdu"]);
  });
});
