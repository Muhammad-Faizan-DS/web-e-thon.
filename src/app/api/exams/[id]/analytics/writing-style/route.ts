import { route, input } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { writingStyleCheck } from "@/server/marking-bias";

/** Marks compared across writing styles (English, simple English, Roman Urdu). A check on the marking; never a change. */
export const GET = route(["examiner"], (_request, params, actor) => writingStyleCheck(actor.id, input(id, params.id)));
