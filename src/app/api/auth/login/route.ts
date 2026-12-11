import { z } from "zod";
import { signIn } from "@/server/auth";
import { clientIp, lockedFor, throttleKeys } from "@/server/login-throttle";
import { meDto, unauthenticated, userIdByEmail } from "@/server/frontend-auth";

const credentials = z.object({ email: z.string().trim().email().max(254), password: z.string().min(1).max(72) });

/**
 * JSON sign-in for the frontend app. Delegates to the same Auth.js credentials provider as the portal
 * (bcrypt check, active accounts only), which sets the httpOnly session cookie, then returns the user.
 */
export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    return Response.json({ error: { code: "FORBIDDEN", message: "Send sign-in from the same site." } }, { status: 403 });
  }
  const parsed = credentials.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: { code: "VALIDATION", message: "Enter a valid email and password." } }, { status: 400 });
  // Tell a locked-out user how long to wait (the credentials check below refuses them either way).
  const retryAfter = await lockedFor(throttleKeys(parsed.data.email, clientIp(request.headers)));
  if (retryAfter) {
    const minutes = Math.ceil(retryAfter / 60);
    return Response.json({ error: { code: "TOO_MANY_ATTEMPTS",
      message: `Too many failed sign-in attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}, or ask an administrator to reset your password.` } },
    { status: 429, headers: { "Retry-After": String(retryAfter), "Cache-Control": "no-store" } });
  }
  try {
    await signIn("credentials", { email: parsed.data.email, password: parsed.data.password, redirect: false });
  } catch {
    return unauthenticated("That email and password don't match an active account.");
  }
  const id = await userIdByEmail(parsed.data.email);
  const me = id ? await meDto(id) : null;
  return me ? Response.json(me, { headers: { "Cache-Control": "no-store" } }) : unauthenticated();
}
