import { route, input } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { attemptReceipt } from "@/server/receipts";

/** The submission receipt, with a fresh check that the answers are unchanged: for the candidate, their examiner or an admin. */
export const GET = route(["candidate", "examiner", "admin"], (_request, params, actor) => attemptReceipt(actor, input(id, params.id)));
