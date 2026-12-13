import { body, input, route } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { studioDraftInput } from "@/lib/contracts/studio";
import { draftQuestions } from "@/server/exam-studio";

export const maxDuration = 60;
/** Drafts questions from a lecture (or one page of it), then runs the checker and the critic. */
export const POST = route(["examiner"], async (request, params, actor) =>
  draftQuestions(actor.id, input(id, params.id), await body(request, studioDraftInput)), 201);
