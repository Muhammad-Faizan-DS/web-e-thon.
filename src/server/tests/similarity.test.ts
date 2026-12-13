import { describe, expect, it } from "vitest";
import { LONG_PASSAGE, segments, similarAnswers, tokenize } from "../similarity";

const QUESTION = "Explain why a hash table lookup is O(1) on average but O(n) in the worst case.";
const MODEL = "With a good hash function keys spread evenly so each bucket holds few keys, but if every key collides one bucket holds all n keys.";

// Honest answers: same topic and vocabulary, each worded independently.
const honest = [
  "Hashing sends each key to a bucket, and because the load factor is kept small a bucket rarely has more than one or two entries to check.",
  "On average the hash spreads entries out so a lookup only inspects a constant number of slots; an adversary can force collisions though.",
  "The table resizes to keep chains short, so expected work is constant. When many keys hash to the same slot, the chain becomes a list.",
  "Average lookups jump straight to the right slot. Worst case happens when the hash function is poor and everything ends up chained together.",
  "Lookups compute the index directly, which costs constant time if collisions are rare; with a terrible hash, searching degrades to linear.",
];
// A shared passage that is in neither the question nor the model answer.
const copied = "the expected chain length equals the load factor alpha which the implementation bounds by resizing at three quarters full";
const pairA = `Average case: ${copied}. Worst case is linear.`;
const pairB = `I think ${copied}, so it is constant on average but linear if keys collide.`;

describe("written-answer similarity", () => {
  it("finds a pair that shares a long unusual passage, and marks exactly that passage", () => {
    const answers = [...honest.map((text, i) => ({ id: `h${i}`, text })), { id: "a", text: pairA }, { id: "b", text: pairB }];
    const matches = similarAnswers(answers, [QUESTION, MODEL]);
    expect(matches).toHaveLength(1);
    const [match] = matches;
    expect([match.left, match.right].sort()).toEqual(["a", "b"]);
    expect(match.reason).toBe("long_passage");
    expect(match.longestPassage).toBeGreaterThanOrEqual(LONG_PASSAGE);
    const shared = (list: typeof match.leftSegments) => list.filter((segment) => segment.shared).map((segment) => segment.text.toLowerCase());
    expect(shared(match.leftSegments)).toEqual([copied]);
    expect(shared(match.rightSegments)).toEqual([copied]);
    // The segments rebuild the original text exactly.
    expect(match.leftSegments.map((segment) => segment.text).join("")).toBe(match.left === "a" ? pairA : pairB);
  });

  it("ignores wording taken from the question or the model answer", () => {
    const fromModel = [`${MODEL} That is the whole story.`, `As we learned: ${MODEL}`];
    expect(similarAnswers(fromModel.map((text, i) => ({ id: `m${i}`, text })), [QUESTION, MODEL])).toEqual([]);
    // Without the model answer to ignore, the same two answers would be listed.
    expect(similarAnswers(fromModel.map((text, i) => ({ id: `m${i}`, text })), [QUESTION])).toHaveLength(1);
  });

  it("ignores phrasing that a large part of the cohort used", () => {
    const stock = "a good hash function spreads the keys uniformly across all of the buckets in the table";
    const answers = honest.map((text, i) => ({ id: `s${i}`, text: `${text} Also ${stock}.` }));
    expect(similarAnswers(answers, [QUESTION, MODEL])).toEqual([]);
  });

  it("does not list honest answers, case or punctuation changes alone do not hide a copy, and short answers are skipped", () => {
    expect(similarAnswers(honest.map((text, i) => ({ id: `h${i}`, text })), [QUESTION, MODEL])).toEqual([]);
    const disguised = pairA.toUpperCase().replace(/ /g, "  ").replace(/\./g, "!");
    expect(similarAnswers([{ id: "a", text: pairA }, { id: "b", text: disguised }], [QUESTION])).toHaveLength(1);
    expect(similarAnswers([{ id: "a", text: "Constant on average, linear worst." }, { id: "b", text: "Constant on average, linear worst." }])).toEqual([]);
  });

  it("splits text into shared and own stretches without losing characters", () => {
    const text = "One two, three four five.";
    const tokens = tokenize(text);
    expect(tokens.map(({ word }) => word)).toEqual(["one", "two", "three", "four", "five"]);
    expect(segments(text, tokens, [false, true, true, false, false])).toEqual([
      { text: "One ", shared: false }, { text: "two, three", shared: true }, { text: " four five.", shared: false }]);
  });
});
