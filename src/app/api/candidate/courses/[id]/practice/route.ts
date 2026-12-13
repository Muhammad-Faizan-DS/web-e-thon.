import { input, route } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { coursePractice } from "@/server/courses";

/** Questions from the course's papers released with answers, for self-paced practice (nothing is marked or stored). */
export const GET = route(["candidate"], (_request, params, actor) => coursePractice(actor.id, input(id, params.id)));
