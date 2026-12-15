import { input, requestBytes, route } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { handwrittenTarget } from "@/lib/contracts/handwritten";
import { fail } from "@/server/errors";
import { MAX_IMAGE_BYTES, transcribeSheet } from "@/server/handwritten";

export const maxDuration = 60;

/** multipart/form-data: "photo" (JPEG, PNG or WebP of one handwritten answer), "attemptId" and "qid". The photo is not kept. */
export const POST = route(["examiner"], async (request, params, actor) => {
  const examId = input(id, params.id);
  const type = request.headers.get("content-type") ?? "";
  if (!/^multipart\/form-data/i.test(type)) fail(415, "CONTENT_TYPE_REQUIRED", "Send the photo as a form upload.");
  const form = await new Response(await requestBytes(request, MAX_IMAGE_BYTES + 100_000), { headers: { "content-type": type } }).formData()
    .catch(() => fail(400, "INVALID_FORM", "Send the photo again."));
  const { attemptId, qid } = input(handwrittenTarget, { attemptId: form.get("attemptId"), qid: form.get("qid") });
  const photo = form.get("photo");
  if (!(photo instanceof File) || !photo.size) fail(400, "PHOTO_MISSING", "Choose a photo of the answer sheet.");
  return transcribeSheet(actor.id, examId, attemptId, qid, Buffer.from(await photo.arrayBuffer()));
});
