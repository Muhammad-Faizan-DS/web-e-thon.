import { describe, expect, it } from "vitest";
import { COMPARE_PAIRS, HANDWRITTEN } from "@/lib/demo-exam";
import { expectCode, request } from "./helpers";

describe("Public demo endpoint (PRD §24.16)", () => {
  it("works without an account, labels its results and refuses what it cannot mark", async () => {
    const mcq = await request("/api/demo/grade", { method: "POST", data: { item: "q1", answer: "a" } });
    expect(mcq.status).toBe(200);
    expect(mcq.data).toMatchObject({ source: "auto", total: 2, max: 2 });

    const pair = COMPARE_PAIRS[1];
    const [left, right] = await Promise.all([pair.left.text, pair.right.text].map((answer) =>
      request("/api/demo/grade", { method: "POST", data: { item: "q3a", answer } })));
    expect([left.data.total, right.data.total]).toEqual([1, 1]);
    expect(left.data.source).toBe("demo_replay");
    expect(right.data.criteria[0].evidence).toBeTruthy();

    const corrected = await request("/api/demo/grade", { method: "POST", data: { item: "q4", answer: HANDWRITTEN.corrected } });
    expect(corrected.data).toMatchObject({ source: "demo_replay", total: 5 });

    // A fresh answer with no AI key: no prepared mark, a pointer to samples or manual review instead.
    expectCode(await request("/api/demo/grade", { method: "POST", data: { item: "q3", answer: "My own words about precision." } }), 503, "DEMO_AI_OFF");
    expectCode(await request("/api/demo/grade", { method: "POST", data: { item: "q3", answer: "   " } }), 400, "VALIDATION_ERROR");
    expectCode(await request("/api/demo/grade", { method: "POST", data: { item: "q9", answer: "x" } }), 400, "VALIDATION_ERROR");
    expectCode(await request("/api/demo/grade", { method: "POST", data: { item: "q1", answer: "a", extra: 1 } }), 400, "VALIDATION_ERROR");
    expectCode(await request("/api/demo/grade", { method: "POST", data: { item: "q1", answer: "a" }, headers: { origin: "https://elsewhere.example" } }), 403, "FORBIDDEN_ORIGIN");
  });
});
