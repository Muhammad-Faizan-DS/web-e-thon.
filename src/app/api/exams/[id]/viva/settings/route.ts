import { route, body, input } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { vivaSettingsInput } from "@/lib/contracts/viva";
import { setVivaSettings } from "@/server/viva";

export const PUT = route(["examiner"], async (request, params, actor) =>
  setVivaSettings(actor.id, input(id, params.id), await body(request, vivaSettingsInput)));
