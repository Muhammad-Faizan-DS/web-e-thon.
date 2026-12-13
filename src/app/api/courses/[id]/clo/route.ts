import { input, route } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { cloReport, parseThreshold } from "@/server/clo-report";

/** Attainment per course learning outcome from graded answers (?threshold=1..100, default 50). */
export const GET = route(["examiner"], (request, params, actor) =>
  cloReport(actor.id, input(id, params.id), parseThreshold(new URL(request.url).searchParams.get("threshold"))));
