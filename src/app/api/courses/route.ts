import { body, route } from "@/server/http";
import { courseInput } from "@/lib/contracts/courses";
import { createCourse, examinerCourses } from "@/server/courses";

/** The examiner's course pages, plus course codes on their exams that have no page yet. */
export const GET = route(["examiner"], (_request, _params, actor) => examinerCourses(actor.id));
export const POST = route(["examiner"], async (request, _params, actor) => createCourse(actor.id, await body(request, courseInput)), 201);
