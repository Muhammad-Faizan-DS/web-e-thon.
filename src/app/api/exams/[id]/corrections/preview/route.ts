import { route, body, input } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { correctionPreview } from "@/lib/contracts/corrections";
import { previewCorrection } from "@/server/corrections";

/** Who a correction would change, and how. Changes nothing. */
export const POST = route(["examiner"], async (request, params, actor) =>
  previewCorrection(actor.id, input(id, params.id), await body(request, correctionPreview)));
