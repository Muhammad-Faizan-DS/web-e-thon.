import { describe, expect, it } from "vitest";
import { loginPath, safeNext } from "@/lib/safe-next";

describe("Sign-in return path (?next=)", () => {
  it("keeps paths on this site", () => {
    expect(safeNext("/admin/users")).toBe("/admin/users");
    expect(safeNext("/examiner/exams/abc?tab=monitor#top")).toBe("/examiner/exams/abc?tab=monitor#top");
    expect(safeNext("/candidate/../admin")).toBe("/admin");
  });

  it("refuses every way out to another site", () => {
    for (const value of ["//evil.test/x", "/\\evil.test/x", "/\\/evil.test", "\\\\evil.test", "/\t/evil.test", "/\n/evil.test",
      "https://evil.test", "evil.test", "javascript:alert(1)", "/%09/evil.test".replace("%09", "\t"), "", null, undefined, "/" + "a".repeat(2_001)]) {
      expect(safeNext(value), String(value)).toBeNull();
    }
  });

  it("does not return to sign-in itself or to an API route", () => {
    expect(safeNext("/login")).toBeNull();
    expect(safeNext("/login?next=/admin")).toBeNull();
    expect(safeNext("/api/auth/me")).toBeNull();
  });

  it("builds the sign-in link only with a safe path", () => {
    expect(loginPath("/examiner/exams/1?tab=keys")).toBe("/login?next=%2Fexaminer%2Fexams%2F1%3Ftab%3Dkeys");
    expect(loginPath("/\\evil.test")).toBe("/login");
    expect(loginPath("/")).toBe("/login");
    expect(loginPath()).toBe("/login");
  });
});
