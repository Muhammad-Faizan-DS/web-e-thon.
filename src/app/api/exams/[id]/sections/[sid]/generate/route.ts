import { z } from "zod";
import { body, input, route } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { checkQuality } from "@/server/question-quality";
import { generateInput, generatorAvailable, previewGenerated } from "@/server/question-generator";

/** Whether AI generation is switched on (GROQ_API_KEY set), so the screen can show or hide the option. */
export const GET = route(["examiner"], async () => ({ available: generatorAvailable() }));

/** Generates a preview of questions on a topic; nothing is saved. The question checker runs on the result. */
export const POST = route(["examiner"], async (request, params, actor) => {
  const { id: examId, sid } = input(z.object({ id, sid: id }), params);
  const preview = await previewGenerated(actor.id, examId, sid, await body(request, generateInput));
  const quality = checkQuality(preview.valid.map(({ row, question }) => ({ id: String(row), ...question })));
  return { ...preview, quality };
});
