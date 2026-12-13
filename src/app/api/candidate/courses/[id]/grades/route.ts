import { input, route } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { candidateGrades } from "@/server/gradebook";

/** The candidate's own marks in the course: published results only. */
export const GET = route(["candidate"], (_request, params, actor) => candidateGrades(actor.id, input(id, params.id)));
