import { describe, expect, it } from "vitest";
import { base } from "./helpers";

const location = async (path: string) => {
  const response = await fetch(base + path, { redirect: "manual" });
  return { status: response.status, to: response.headers.get("location") ?? "" };
};

describe("Signed-out visits remember where they were going", () => {
  it("sends a protected page to sign-in with ?next=, and keeps the query", async () => {
    const deep = await location("/admin/users");
    expect([303, 307, 308]).toContain(deep.status);
    expect(new URL(deep.to, base).pathname + new URL(deep.to, base).search).toBe("/login?next=%2Fadmin%2Fusers");
    const withQuery = await location("/examiner/exams/123e4567-e89b-12d3-a456-426614174000?tab=monitor");
    expect(new URL(withQuery.to, base).searchParams.get("next")).toBe("/examiner/exams/123e4567-e89b-12d3-a456-426614174000?tab=monitor");
    const home = await location("/candidate");
    expect(new URL(home.to, base).searchParams.get("next")).toBe("/candidate");
  });
});
