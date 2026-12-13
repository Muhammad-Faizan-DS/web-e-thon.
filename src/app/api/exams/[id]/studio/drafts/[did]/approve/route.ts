import { body, input, route } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { studioApproveInput } from "@/lib/contracts/studio";
import { approveDraft } from "@/server/exam-studio";

/** Adds the draft to a section through the normal import; written drafts get their criteria as rubric version 1. */
export const POST = route(["examiner"], async (request, params, actor) =>
  approveDraft(actor.id, input(id, params.id), input(id, params.did), await body(request, studioApproveInput)));
