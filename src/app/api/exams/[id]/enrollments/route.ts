import { enrollmentInput, idInput } from "@/lib/contracts/core";
import { enrollCandidates } from "@/server/enrollments";
import { examOwner } from "@/server/exam-lookup";
import { body, input, route } from "@/server/http";

/**
 * Invite candidates: picked accounts, emails, or whole class sections. Examiners invite to their own exams; administrators
 * may invite to any exam (audited as the administrator).
 */
export const POST = route(["examiner", "admin"], async (request, params, actor) => {
  const examId = input(idInput, params).id;
  const owner = actor.role === "admin" ? await examOwner(examId) : actor.id;
  return enrollCandidates(owner, examId, await body(request, enrollmentInput), actor.id);
});
