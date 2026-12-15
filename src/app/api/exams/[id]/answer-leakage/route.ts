import { id } from "@/lib/contracts/core";
import { input, route } from "@/server/http";
import { answerLeakage } from "@/server/answer-leakage";

/** Cross-question answer leakage (#11): read-only pairs for the Questions tab. */
export const GET = route(["examiner"], (_request, params, actor) => answerLeakage(actor.id, input(id, params.id)));
