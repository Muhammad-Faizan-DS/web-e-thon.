import { id } from "@/lib/contracts/core";
import { cameraGateInput } from "@/lib/contracts/operations";
import { body, input, route } from "@/server/http";
import { attestCameraReady } from "@/server/start";

/** Pre-start camera gate: stores a short-lived server attestation so startAttempt does not trust a client boolean. */
export const POST = route(["candidate"], async (request, params, actor) =>
  attestCameraReady(actor, input(id, params.id), await body(request, cameraGateInput)));
