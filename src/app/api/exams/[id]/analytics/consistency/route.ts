import { id } from "@/lib/contracts/core";
import { input, route } from "@/server/http";
import { gradingConsistency } from "@/server/grading-consistency";

/** Examiner consistency (#15): early vs late mark drift on written questions. Signals only. */
export const GET = route(["examiner"], (_request, params, actor) => gradingConsistency(actor.id, input(id, params.id)));
