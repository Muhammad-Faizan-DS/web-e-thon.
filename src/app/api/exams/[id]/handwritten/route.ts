import { route, input } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { sheetTranscripts } from "@/server/handwritten";

/** The checked transcripts of handwritten answers already marked in this exam (owner only). */
export const GET = route(["examiner"], (_request, params, actor) => sheetTranscripts(actor.id, input(id, params.id)));
