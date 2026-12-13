import { testExamsInput } from "@/lib/contracts/operations";
import { demoMode } from "@/lib/demo";
import { fail } from "@/server/errors";
import { body, route } from "@/server/http";
import { createTestExams, deleteTestExams } from "@/server/test-exams";

/** Demo mode only (SHOW_DEMO_ACCOUNTS=1 on a deployment): one test exam per scenario, each with a fresh key. */
export const POST = route(["admin"], async (request, _params, actor) => {
  if (!demoMode()) fail(403, "DEMO_MODE_OFF", "Test exams can only be created on a demo deployment (SHOW_DEMO_ACCOUNTS=1).");
  const { candidateEmail, cameraOnly } = await body(request, testExamsInput);
  return createTestExams({ candidateEmail, cameraOnly, actorId: actor.id });
}, 201);

/** Demo mode only: deletes every test exam and everything recorded on it. Exams made by hand are never touched. */
export const DELETE = route(["admin"], async (_request, _params, actor) => {
  if (!demoMode()) fail(403, "DEMO_MODE_OFF", "Test exams can only be deleted on a demo deployment (SHOW_DEMO_ACCOUNTS=1).");
  return deleteTestExams(actor.id);
});
