import { input, route } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { candidateCourse } from "@/server/courses";

export const GET = route(["candidate"], (_request, params, actor) => candidateCourse(actor.id, input(id, params.id)));
