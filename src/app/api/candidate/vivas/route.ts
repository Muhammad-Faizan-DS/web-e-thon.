import { route } from "@/server/http";
import { candidateVivas } from "@/server/viva";

export const GET = route(["candidate"], (_request, _params, actor) => candidateVivas(actor.id));
