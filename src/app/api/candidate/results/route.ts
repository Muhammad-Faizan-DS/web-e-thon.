import { route } from "@/server/http";
import { candidateResults } from "@/server/grading";
import { coachEnabledExams } from "@/server/coach";
import { withVerification } from "@/server/reports";

/** Own visible results only (BR-13), each with question text, percentage, verify code, verify URL and QR image,
 *  and whether the examiner turned on the learning coach for it (PRD §24.14). */
export const GET = route(["candidate"], async (request, _params, actor) => {
  const results = await candidateResults(actor.id);
  const coach = await coachEnabledExams(results.map((result) => result.examId));
  return withVerification(results.map((result) => ({ ...result, coach: coach.has(result.examId) })), request.url);
});
