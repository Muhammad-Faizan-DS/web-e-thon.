import { route, input } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { syllabusCheck } from "@/server/syllabus-check";

/** Each question compared with what was taught (course page and Exam Studio lecture files). A prompt to check, never a block. */
export const GET = route(["examiner"], (_request, params, actor) => syllabusCheck(actor.id, input(id, params.id)));
