import { route } from "@/server/http";
import { candidateCourses } from "@/server/courses";

/** Courses the candidate belongs to (enrolled in one of the course's exams). */
export const GET = route(["candidate"], (_request, _params, actor) => candidateCourses(actor.id));
