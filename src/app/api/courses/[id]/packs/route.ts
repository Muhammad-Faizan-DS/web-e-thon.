import { body, input, route } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { practicePackInput } from "@/lib/contracts/courses";
import { createPack, examinerPacks } from "@/server/practice-packs";

/** The course's practice packs and its question bank (owner only). */
export const GET = route(["examiner"], (_request, params, actor) => examinerPacks(actor.id, input(id, params.id)));
/** Makes a practice pack from the course bank. */
export const POST = route(["examiner"], async (request, params, actor) => createPack(actor.id, input(id, params.id), await body(request, practicePackInput)), 201);
