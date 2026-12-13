import { input, route } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { withdrawPaper } from "@/server/courses";

export const DELETE = route(["examiner"], (_request, params, actor) => withdrawPaper(actor.id, input(id, params.id), input(id, params.examId)));
