import { route, input } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { mockExam } from "@/server/mock-exam";

/** A fresh mock exam for the signed-in candidate on one of their courses (members only; released questions only). */
export const GET = route(["candidate"], (_request, params, actor) => mockExam(actor.id, input(id, params.id)));
