import { fileResponse, input, route } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { cloCsv, parseThreshold } from "@/server/clo-report";

export const GET = route(["examiner"], async (request, params, actor) => fileResponse(
  await cloCsv(actor.id, input(id, params.id), parseThreshold(new URL(request.url).searchParams.get("threshold"))), "clo-report.csv", "text/csv; charset=utf-8"));
