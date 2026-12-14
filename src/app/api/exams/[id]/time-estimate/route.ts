import { route, input } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { simulateTime } from "@/server/time-simulator";

/** Exam time simulator: can candidates finish this paper in the time allowed? Advice only. */
export const GET = route(["examiner"], (_request, params, actor) => simulateTime(actor.id, input(id, params.id)));
