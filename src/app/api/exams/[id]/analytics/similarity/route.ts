import { route, input } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { writtenSimilarity } from "@/server/similarity";

/** Written answers that read alike, for the examiner who owns the exam. Evidence to read; never a score. */
export const GET = route(["examiner"], (_request, params, actor) => writtenSimilarity(actor.id, input(id, params.id)));
