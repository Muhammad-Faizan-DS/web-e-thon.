import { idInput } from "@/lib/contracts/core";
import { examOwner } from "@/server/exam-lookup";
import { listRoster } from "@/server/enrollments";
import { input, route } from "@/server/http";

/** Pre-registered candidates for the invite picker: class sections with counts, and who is already invited. */
export const GET = route(["examiner", "admin"], async (_request, params, actor) => {
  const examId = input(idInput, params).id;
  return listRoster(actor.role === "admin" ? await examOwner(examId) : actor.id, examId);
});
