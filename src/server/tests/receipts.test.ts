import { describe, expect, it } from "vitest";
import { fingerprint, receiptCode } from "../receipts";

const at = new Date("2026-12-01T10:30:00Z");
const saved = new Date("2026-12-01T10:29:10Z");
const rows = [
  { qid: "q2", position: 2, type: "written" as const, response: "My answer", seq: 3, savedAt: saved },
  { qid: "q1", position: 1, type: "single" as const, response: "a", seq: 1, savedAt: saved },
  { qid: "q3", position: 3, type: "multi" as const, response: null, seq: null, savedAt: null },
];

describe("submission receipt fingerprint", () => {
  it("is stable, in paper order, and counts what was answered", () => {
    const one = fingerprint("attempt-1", at, rows);
    expect(one.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(fingerprint("attempt-1", at, [...rows].reverse()).digest).toBe(one.digest);
    expect(one.items.map(({ position }) => position)).toEqual([1, 2, 3]);
    expect(one).toMatchObject({ answered: 2, total: 3 });
  });

  it("changes with the answer, its revision, its save time, the attempt and the submission time", () => {
    const base = fingerprint("attempt-1", at, rows).digest;
    const changed = (patch: Partial<(typeof rows)[number]>) => fingerprint("attempt-1", at, [{ ...rows[0], ...patch }, rows[1], rows[2]]).digest;
    for (const patch of [{ response: "My answer." }, { seq: 4 }, { savedAt: new Date(saved.getTime() + 1_000) }]) expect(changed(patch)).not.toBe(base);
    expect(fingerprint("attempt-2", at, rows).digest).not.toBe(base);
    expect(fingerprint("attempt-1", new Date(at.getTime() + 1_000), rows).digest).not.toBe(base);
  });

  it("treats every kind of blank as blank, so a row added later only to hold a mark changes nothing", () => {
    const base = fingerprint("attempt-1", at, rows).digest;
    for (const blank of [{ response: null, seq: 0, savedAt: new Date() }, { response: "", seq: 5, savedAt: saved }, { response: [], seq: 2, savedAt: saved }]) {
      expect(fingerprint("attempt-1", at, [rows[0], rows[1], { ...rows[2], ...blank }]).digest).toBe(base);
    }
  });

  it("formats a short Crockford base-32 code from the fingerprint", () => {
    const { digest } = fingerprint("attempt-1", at, rows);
    expect(receiptCode(digest)).toMatch(/^FM-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(receiptCode("0".repeat(64))).toBe("FM-0000-0000-0000");
    expect(receiptCode("f".repeat(64))).toBe("FM-ZZZZ-ZZZZ-ZZZZ");
  });
});
