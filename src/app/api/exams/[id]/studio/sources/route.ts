import { z } from "zod";
import { body, input, requestBytes, route } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { fail } from "@/server/errors";
import { addSource } from "@/server/exam-studio";
import { maxMaterialBytes } from "@/server/source-material";

/**
 * Adds a lecture. multipart/form-data with a "file" (PDF, PPTX, DOCX, TXT): its text is kept page by page, the file is not.
 * JSON {"sample": true}: the fictional sample lecture, whose drafts replay recorded output.
 */
export const POST = route(["examiner"], async (request, params, actor) => {
  const examId = input(id, params.id);
  const type = request.headers.get("content-type") ?? "";
  if (!/^multipart\/form-data/i.test(type)) {
    await body(request, z.object({ sample: z.literal(true) }).strict());
    return addSource(actor.id, examId, { sample: true });
  }
  const form = await new Response(await requestBytes(request, maxMaterialBytes + 100_000), { headers: { "content-type": type } }).formData()
    .catch(() => fail(400, "INVALID_FORM", "Send the file again."));
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) fail(400, "MATERIAL_MISSING", "Choose a lecture file.");
  if (file.size > maxMaterialBytes) fail(413, "BODY_TOO_LARGE", "Use a file under 4 MB. Upload one lecture at a time.");
  return addSource(actor.id, examId, { name: file.name.slice(0, 200), bytes: Buffer.from(await file.arrayBuffer()) });
}, 201);
