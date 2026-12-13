import { body, input, route } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { courseInput } from "@/lib/contracts/courses";
import { examinerCourse, updateCourse } from "@/server/courses";

export const GET = route(["examiner"], (_request, params, actor) => examinerCourse(actor.id, input(id, params.id)));
export const PUT = route(["examiner"], async (request, params, actor) => updateCourse(actor.id, input(id, params.id), await body(request, courseInput)));
