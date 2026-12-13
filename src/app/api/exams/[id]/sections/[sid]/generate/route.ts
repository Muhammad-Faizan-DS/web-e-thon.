import { z } from "zod";
import { body, input, requestBytes, route } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { fail } from "@/server/errors";
import { checkQuality } from "@/server/question-quality";
import { generateInput, generatorAvailable, materialInput, previewGenerated } from "@/server/question-generator";
import { maxMaterialBytes } from "@/server/source-material";

/** Whether AI generation is switched on (GROQ_API_KEY set), so the screen can show or hide the option. */
export const GET = route(["examiner"], async () => ({ available: generatorAvailable() }));

/**
 * Generates a preview of questions, nothing is saved. JSON: from a topic. multipart/form-data: from teaching material,
 * with a "file" (PDF, PPTX, DOCX, TXT) and the settings as a JSON "options" field. The question checker runs on the result.
 */
export const POST = route(["examiner"], async (request, params, actor) => {
  const { id: examId, sid } = input(z.object({ id, sid: id }), params);
  const type = request.headers.get("content-type") ?? "";
  let preview;
  if (/^multipart\/form-data/i.test(type)) {
    const form = await new Response(await requestBytes(request, maxMaterialBytes + 100_000), { headers: { "content-type": type } }).formData()
      .catch(() => fail(400, "INVALID_FORM", "Send the file again."));
    const file = form.get("file");
    if (!(file instanceof File) || !file.size) fail(400, "MATERIAL_MISSING", "Choose a file to generate questions from.");
    if (file.size > maxMaterialBytes) fail(413, "BODY_TOO_LARGE", "Use a file under 4 MB. Split a big deck or export it without pictures.");
    let options: unknown;
    try { options = JSON.parse(String(form.get("options") ?? "{}")); } catch { fail(400, "INVALID_JSON", "Send valid settings."); }
    preview = await previewGenerated(actor.id, examId, sid, input(materialInput, options), fetch,
      { name: file.name.slice(0, 200), bytes: Buffer.from(await file.arrayBuffer()) });
  } else {
    preview = await previewGenerated(actor.id, examId, sid, await body(request, generateInput));
  }
  const quality = checkQuality(preview.valid.map(({ row, question }) => ({ id: String(row), ...question })));
  return { ...preview, quality };
});
