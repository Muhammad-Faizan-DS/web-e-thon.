/**
 * Where to send someone after sign-in (?next=). Only a path on this site is accepted: "//host", "/\host", backslashes,
 * control characters (a browser strips tabs and newlines, turning "/\t/host" into "//host") and anything that resolves
 * to another origin are refused, as are /login itself and API routes. Returns the cleaned path, or null.
 */
const BASE = "https://fairmark.invalid";

export function safeNext(value: string | null | undefined): string | null {
  if (!value || value.length > 2_000 || !value.startsWith("/") || value.startsWith("//")) return null;
  if (/[\\\u0000-\u001f\u007f]/.test(value)) return null;
  let url: URL;
  try { url = new URL(value, BASE); } catch { return null; }
  if (url.origin !== BASE || url.pathname === "/login" || url.pathname.startsWith("/api/")) return null;
  return url.pathname + url.search + url.hash;
}

/** The sign-in page, remembering where the visitor was going when that is a safe path worth returning to. */
export function loginPath(next?: string | null) {
  const safe = safeNext(next);
  return safe && safe !== "/" ? `/login?next=${encodeURIComponent(safe)}` : "/login";
}
