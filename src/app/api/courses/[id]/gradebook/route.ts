import { input, route } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { courseGradebook } from "@/server/gradebook";

/** Every student's marks across the course's exams (the course's examiner only). */
export const GET = route(["examiner"], (_request, params, actor) => courseGradebook(actor.id, input(id, params.id)));
