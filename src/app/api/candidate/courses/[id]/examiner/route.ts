import { route, body, input } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { examinerStart } from "@/lib/contracts/ai-examiner";
import { examinerOverview, examinerQuestion } from "@/server/ai-examiner";

/** Personal AI examiner on the candidate's own course: their practice per topic, and the next question on a topic. */
export const GET = route(["candidate"], (_request, params, actor) => examinerOverview(actor.id, input(id, params.id)));
export const POST = route(["candidate"], async (request, params, actor) =>
  examinerQuestion(actor.id, input(id, params.id), (await body(request, examinerStart)).topic));
