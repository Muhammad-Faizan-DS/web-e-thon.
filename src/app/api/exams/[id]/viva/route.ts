import { route, input } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { examVivas } from "@/server/viva";

export const GET = route(["examiner"], (_request, params, actor) => examVivas(actor.id, input(id, params.id)));
