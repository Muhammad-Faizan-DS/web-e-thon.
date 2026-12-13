import { z } from "zod";
import { body, input, route } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { previewApproval } from "@/server/exam-studio";

/** Import preview: what approving into this section would add, and the notes still open. Nothing is saved. */
export const POST = route(["examiner"], async (request, params, actor) => {
  const { sectionId } = await body(request, z.object({ sectionId: id }).strict());
  return previewApproval(actor.id, input(id, params.id), input(id, params.did), sectionId);
});
