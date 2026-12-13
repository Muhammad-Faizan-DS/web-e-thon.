import { route, input, body } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { coachSettingsInput } from "@/lib/contracts/coach";
import { examCoach, setCoach } from "@/server/coach";

/** The exam's learning-coach switch and usage counts (owner examiner only). */
export const GET = route(["examiner"], (_request, params, actor) => examCoach(actor.id, input(id, params.id)));
export const PUT = route(["examiner"], async (request, params, actor) => {
  const { enabled } = await body(request, coachSettingsInput);
  return setCoach(actor.id, input(id, params.id), enabled);
});
