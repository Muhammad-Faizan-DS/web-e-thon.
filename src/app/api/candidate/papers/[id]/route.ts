import { input, route } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { candidatePaper } from "@/server/courses";

/** A released past paper; answers and marking criteria only when the examiner released them. */
export const GET = route(["candidate"], (_request, params, actor) => candidatePaper(actor.id, input(id, params.id)));
