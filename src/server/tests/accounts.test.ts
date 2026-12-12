import { describe, expect, it } from "vitest";
import { accountOrigin, emailDomain, isInstitutionEmail, mayAutoCreateFromSso, temporaryPassword, type OrgSettings } from "../accounts";
import { ApiError } from "../errors";

// Who counts as the institution's own (PRD §24.2): allowed domains, never public webmail.
const settings = (allowedDomains: string[], allowExternalInvites = true) =>
  ({ allowedDomains, allowExternalInvites, name: "Test", id: true, updatedAt: new Date() }) as unknown as OrgSettings;

function code(run: () => unknown) {
  try { run(); } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    return [(error as ApiError).status, (error as ApiError).code];
  }
  return null;
}

describe("institution email rules", () => {
  it("reads the domain case-insensitively from the last @", () => {
    expect(emailDomain("Ali@UMT.edu.PK")).toBe("umt.edu.pk");
    expect(emailDomain("odd@name@school.edu")).toBe("school.edu");
  });

  it("accepts allowed domains and their subdomains only", () => {
    const umt = settings(["umt.edu.pk"]);
    expect(isInstitutionEmail("a@umt.edu.pk", umt)).toBe(true);
    expect(isInstitutionEmail("a@cs.umt.edu.pk", umt)).toBe(true);
    expect(isInstitutionEmail("a@notumt.edu.pk", umt)).toBe(false); // a suffix is not a subdomain
    expect(isInstitutionEmail("a@umt.edu.pk.evil.com", umt)).toBe(false);
  });

  it("never treats public webmail as the institution's, even with no domains set", () => {
    for (const domain of ["gmail.com", "GMAIL.com", "outlook.com", "proton.me"]) {
      expect(isInstitutionEmail(`a@${domain}`, settings([]))).toBe(false);
      expect(isInstitutionEmail(`a@${domain}`, settings(["gmail.com"]))).toBe(false);
    }
    expect(isInstitutionEmail("a@anything.edu", settings([]))).toBe(true); // local development: any non-webmail domain
  });

  it("auto-creates SSO accounts only for explicitly allowed domains", () => {
    expect(mayAutoCreateFromSso("a@anything.edu", settings([]))).toBe(false);
    expect(mayAutoCreateFromSso("a@umt.edu.pk", settings(["umt.edu.pk"]))).toBe(true);
    expect(mayAutoCreateFromSso("a@gmail.com", settings(["umt.edu.pk"]))).toBe(false);
  });
});

describe("accountOrigin", () => {
  it("marks institution addresses as internal whatever the invite flag says", () => {
    expect(accountOrigin("a@umt.edu.pk", false, settings(["umt.edu.pk"]))).toEqual({ isExternal: false });
    expect(accountOrigin("a@umt.edu.pk", true, settings(["umt.edu.pk"]))).toEqual({ isExternal: false });
  });

  it("needs an explicit invite for outside addresses, and refuses them when invites are off", () => {
    expect(code(() => accountOrigin("a@gmail.com", false, settings(["umt.edu.pk"])))).toEqual([400, "EXTERNAL_INVITE_REQUIRED"]);
    expect(accountOrigin("a@gmail.com", true, settings(["umt.edu.pk"]))).toEqual({ isExternal: true });
    expect(code(() => accountOrigin("a@gmail.com", true, settings(["umt.edu.pk"], false)))).toEqual([403, "EXTERNAL_INVITES_DISABLED"]);
  });
});

describe("temporaryPassword", () => {
  it("is long, URL-safe and different every time", () => {
    const made = Array.from({ length: 50 }, temporaryPassword);
    expect(new Set(made).size).toBe(50);
    for (const value of made) expect(value).toMatch(/^[A-Za-z0-9_-]{16}$/);
  });
});
