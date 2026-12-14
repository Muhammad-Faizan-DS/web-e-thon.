import { describe, expect, it } from "vitest";
import { correctedCents } from "@/server/corrections";

const single = (response: string | null, key = ["a"]) => ({ type: "single" as const, marks: 2, key, response });
const multi = (response: string[] | null, key = ["a", "b"]) => ({ type: "multi" as const, marks: 4, key, response });

describe("correctedCents: the mark an answer would get under a question correction", () => {
  it("accept_also gives full marks to the newly accepted option and keeps the old key right", () => {
    expect(correctedCents(single("c"), "accept_also", ["c"], "partial")).toBe(200);
    expect(correctedCents(single("a"), "accept_also", ["c"], "partial")).toBe(200);
    expect(correctedCents(single("b"), "accept_also", ["c"], "partial")).toBe(0);
    expect(correctedCents(single(null), "accept_also", ["c"], "partial")).toBe(0);
  });
  it("replace_key marks against the new key, which can lower the old key's mark", () => {
    expect(correctedCents(single("c"), "replace_key", ["c"], "partial")).toBe(200);
    expect(correctedCents(single("a"), "replace_key", ["c"], "partial")).toBe(0);
  });
  it("replace_key on a multi-answer question follows the exam's multi-select rule", () => {
    expect(correctedCents(multi(["a", "c"]), "replace_key", ["a", "c"], "all_or_nothing")).toBe(400);
    expect(correctedCents(multi(["a"]), "replace_key", ["a", "c"], "all_or_nothing")).toBe(0);
    expect(correctedCents(multi(["a"]), "replace_key", ["a", "c"], "partial")).toBe(200);
  });
  it("full_marks gives everyone the question's marks, answered or not", () => {
    expect(correctedCents(single(null), "full_marks", [], "partial")).toBe(200);
    expect(correctedCents(multi(["d"]), "full_marks", [], "partial")).toBe(400);
  });
});
