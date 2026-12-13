import { input, route } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { previewPaper } from "@/server/courses";

/** The paper as students would see it with the given options (?answers=1&rubrics=1). */
export const GET = route(["examiner"], (request, params, actor) => {
  const query = new URL(request.url).searchParams;
  return previewPaper(actor.id, input(id, params.id), input(id, params.examId), { answers: query.get("answers") === "1", rubrics: query.get("rubrics") === "1" });
});
