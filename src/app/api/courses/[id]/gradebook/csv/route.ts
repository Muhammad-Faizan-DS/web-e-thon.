import { fileResponse, input, route } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { gradebookCsv } from "@/server/gradebook";

export const GET = route(["examiner"], async (_request, params, actor) => fileResponse(await gradebookCsv(actor.id, input(id, params.id)), "gradebook.csv", "text/csv; charset=utf-8"));
