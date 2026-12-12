import { idInput, keysInput } from "@/lib/contracts/core";
import { issueKeys, listKeys } from "@/server/exams";
import { body, input, route } from "@/server/http";

/** Every enrolled candidate with their current key (display form), status, failed tries and use time. Owner examiner or administrator. */
export const GET = route(["examiner", "admin"], (_request, params, actor) => listKeys(actor, input(idInput, params).id));
/** Regenerates keys for the given enrollments (revokes the old ones). Owner examiner or administrator. */
export const POST = route(["examiner", "admin"], async (request, params, actor) =>
  issueKeys(actor, input(idInput, params).id, (await body(request, keysInput)).enrollmentIds), 201);
