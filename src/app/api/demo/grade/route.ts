import { z } from "zod";
import { demoGradeInput } from "@/lib/contracts/demo";
import { ApiError, fail } from "@/server/errors";
import { body } from "@/server/http";
import { clientIp } from "@/server/login-throttle";
import { gradeDemo } from "@/server/public-demo";

/**
 * Public demo grading (PRD §24.16). Deliberately open: no account, a fictional exam, nothing stored. Same-site only, and
 * fresh AI grading is rate-limited per visitor.
 */
export async function POST(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  try {
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) fail(403, "FORBIDDEN_ORIGIN", "Send changes from the same site.");
    const { item, answer } = await body(request, demoGradeInput);
    const data = await gradeDemo(item, answer, clientIp(request.headers) ?? "unknown");
    return Response.json({ data }, { headers });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return Response.json({ error: { code: "VALIDATION_ERROR", message: error.issues[0]?.message ?? "Check the request fields.",
        fieldErrors: error.flatten().fieldErrors } }, { status: 400, headers });
    }
    if (error instanceof ApiError) return Response.json({ error: { code: error.code, message: error.message } }, { status: error.status, headers });
    console.error("Demo grading failed:", error instanceof Error ? error.name : "UnknownError");
    return Response.json({ error: { code: "INTERNAL_ERROR", message: "The request could not be completed." } }, { status: 500, headers });
  }
}
