import { route, input } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { studioState } from "@/server/exam-studio";

/** Exam Studio (PRD §24.11): the exam's lectures (page text), drafts with their notes, and coverage gaps. */
export const GET = route(["examiner"], (_request, params, actor) => studioState(actor.id, input(id, params.id)));
