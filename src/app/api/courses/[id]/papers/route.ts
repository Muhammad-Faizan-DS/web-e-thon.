import { body, input, route } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { releaseInput } from "@/lib/contracts/courses";
import { releasePaper } from "@/server/courses";

/** Releases an exam's paper on the course page (only after its results are published). */
export const POST = route(["examiner"], async (request, params, actor) => releasePaper(actor.id, input(id, params.id), await body(request, releaseInput)));
