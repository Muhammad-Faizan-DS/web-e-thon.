import { createHash } from "node:crypto";
import { and, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { loginThrottle } from "../../db/schema";
import { database } from "./database";

/**
 * Sign-in brute-force protection, kept in PostgreSQL so it holds across serverless instances (no Redis, PRD §2).
 * Each failed sign-in counts against the account and against the client IP. Too many failures inside the window
 * lock that key for LOCK_MS; a successful sign-in clears the account counter (never the IP one).
 */
export const WINDOW_MS = 15 * 60_000;
export const LOCK_MS = 15 * 60_000;
export const ACCOUNT_LIMIT = 10;
export const IP_LIMIT = 100;

type Kind = "email" | "ip";
type Key = { kind: Kind; hash: string };

const digest = (kind: Kind, value: string) => createHash("sha256").update(`${kind}:${value}`).digest("hex");

/**
 * Client IP from the platform's proxy headers. On Vercel these are set by the edge and cannot be forged by the client;
 * behind another host, make sure the proxy overwrites them. Returns null when unknown (only the account key applies).
 */
export function clientIp(headers: Headers) {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || headers.get("x-real-ip")?.trim();
  return ip && ip.length <= 64 ? ip : null;
}

export function throttleKeys(email: string, ip: string | null): Key[] {
  const keys: Key[] = [{ kind: "email", hash: digest("email", email.trim().toLowerCase()) }];
  if (ip) keys.push({ kind: "ip", hash: digest("ip", ip) });
  return keys;
}

/** Seconds until the caller may try again, or 0 when no key is locked. */
export async function lockedFor(keys: Key[], now = new Date()) {
  const rows = await database().select({ lockedUntil: loginThrottle.lockedUntil }).from(loginThrottle)
    .where(inArray(loginThrottle.key, keys.map(({ hash }) => hash)));
  const until = Math.max(0, ...rows.map(({ lockedUntil }) => lockedUntil?.getTime() ?? 0));
  return until > now.getTime() ? Math.ceil((until - now.getTime()) / 1_000) : 0;
}

/** Counts one failure per key in a single atomic upsert each; a key crossing its limit is locked. */
export async function recordFailure(keys: Key[], now = new Date()) {
  const windowStart = new Date(now.getTime() - WINDOW_MS);
  const lockUntil = new Date(now.getTime() + LOCK_MS);
  for (const { kind, hash } of keys) {
    const limit = kind === "email" ? ACCOUNT_LIMIT : IP_LIMIT;
    // A window that has passed (or a lock that expired) starts over at one failure.
    const stale = sql`(${loginThrottle.windowStartedAt} < ${windowStart} or (${loginThrottle.lockedUntil} is not null and ${loginThrottle.lockedUntil} <= ${now}))`;
    const failures = sql`case when ${stale} then 1 else ${loginThrottle.failures} + 1 end`;
    await database().insert(loginThrottle).values({ key: hash, failures: 1, windowStartedAt: now, lockedUntil: null })
      .onConflictDoUpdate({ target: loginThrottle.key, set: {
        failures,
        windowStartedAt: sql`case when ${stale} then ${now} else ${loginThrottle.windowStartedAt} end`,
        lockedUntil: sql`case when ${failures} >= ${limit} then ${lockUntil}
          when ${stale} then null else ${loginThrottle.lockedUntil} end`,
      } });
  }
}

/** A correct password resets the account counter so earlier typos do not linger. */
export async function clearAccount(email: string) {
  const [account] = throttleKeys(email, null);
  await database().delete(loginThrottle).where(eq(loginThrottle.key, account.hash));
}

/** Drops rows whose window and lock have both passed (called by the daily cron sweep). */
export async function pruneThrottle(now = new Date()) {
  const rows = await database().delete(loginThrottle).where(and(
    lt(loginThrottle.windowStartedAt, new Date(now.getTime() - WINDOW_MS)),
    or(isNull(loginThrottle.lockedUntil), lt(loginThrottle.lockedUntil, now)),
  )).returning({ key: loginThrottle.key });
  return rows.length;
}
