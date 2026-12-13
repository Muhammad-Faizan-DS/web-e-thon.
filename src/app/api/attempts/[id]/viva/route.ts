import { route, input } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { candidateViva, startViva } from "@/server/viva";

export const maxDuration = 60;
export const GET = route(["candidate"], (_request, params, actor) => candidateViva(actor.id, input(id, params.id)));
/** Opens the viva and asks the first question; repeating it returns the stored question. */
export const POST = route(["candidate"], (_request, params, actor) => startViva(actor.id, input(id, params.id)));
