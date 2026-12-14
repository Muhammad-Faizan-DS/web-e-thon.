import { describe, expect, it } from "vitest";
import { connectDatabase } from "@/server/database";
import { seedCopilotDemo } from "@/server/copilot-demo";
import { base, databaseUrl, db, expectCode, identities, login, request, serverLogs } from "./helpers";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);

async function upload(cookie: string, path: string, fields: Record<string, string>, photo: { bytes: Uint8Array<ArrayBuffer>; name: string } | null) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  if (photo) form.set("photo", new File([photo.bytes], photo.name));
  const response = await fetch(base + path, { method: "POST", headers: { cookie }, body: form });
  return { status: response.status, ...(await response.json()) };
}

describe("Handwritten answer sheets", () => {
  it("keeps sheets to the exam owner, needs AI marking on and a key, and never marks without the AI", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const seeded = connectDatabase(databaseUrl);
    // Its own copy of the copilot demo (another examiner, renamed at once) so no other test file shares its state.
    const exam = await seeded.db.transaction((tx) => seedCopilotDemo(tx, identities.examiner2, [identities.candidate, identities.candidate2]));
    await seeded.pool.end();
    await db.query("update exams set title = $1 where id = $2", [`Handwritten sheets ${Date.now()}`, exam.id]);
    const examiner = await login("examiner2");
    const other = await login("examiner");
    const candidate = await login("candidate");
    const api = `/api/exams/${exam.id}/handwritten`;

    const state = await request(api, { cookie: examiner });
    expect(state, JSON.stringify(state)).toMatchObject({ status: 200, data: { sheets: [] } });
    expectCode(await request(api, { cookie: other }), 403, "FORBIDDEN");
    expectCode(await request(api, { cookie: candidate }), 403, "FORBIDDEN");

    const qid = Object.keys((await request(`/api/exams/${exam.id}/copilot`, { cookie: examiner })).data.rubrics)[0];
    const attemptId = (await request(`/api/exams/${exam.id}/grading`, { cookie: examiner })).data.attempts[0].id as string;
    const photo = { bytes: JPEG, name: "sheet.jpg" };
    const transcribe = (cookie: string, fields: Record<string, string> = { attemptId, qid }, file: typeof photo | null = photo) =>
      upload(cookie, api + "/transcribe", fields, file);
    const suggest = (cookie: string, data: object = { attemptId, qid, transcript: "8/10 = 80%. The test finds most of the sick people." }) =>
      request(api + "/suggest", { cookie, method: "POST", data });

    // Shape and ownership.
    expectCode(await request(api + "/transcribe", { cookie: examiner, method: "POST", data: { attemptId, qid } }), 415, "CONTENT_TYPE_REQUIRED");
    expectCode(await transcribe(examiner, { attemptId: "nope", qid }), 400, "VALIDATION_ERROR");
    expectCode(await transcribe(examiner, { attemptId, qid }, null), 400, "PHOTO_MISSING");
    expectCode(await transcribe(other), 403, "FORBIDDEN");
    expectCode(await transcribe(candidate), 403, "FORBIDDEN");
    expectCode(await suggest(other), 403, "FORBIDDEN");
    expectCode(await suggest(examiner, { attemptId, qid, transcript: "" }), 400, "VALIDATION_ERROR");

    // AI marking is off: nothing is read or marked, and a sheet is never replayed from the demo.
    expectCode(await transcribe(examiner), 409, "COPILOT_OFF");
    expectCode(await suggest(examiner), 409, "COPILOT_OFF");
    expect((await request(`/api/exams/${exam.id}/copilot/settings`, { cookie: examiner, method: "PUT", data: { gradingEnabled: true } })).status).toBe(200);
    if (!state.data.ai) {
      expectCode(await transcribe(examiner), 503, "COPILOT_NO_KEY");
      expectCode(await suggest(examiner), 503, "COPILOT_NO_KEY");
    }
    // Not a picture: refused by its bytes, whatever its name.
    if (state.data.ai) expectCode(await transcribe(examiner, { attemptId, qid }, { bytes: new TextEncoder().encode("hello") as Uint8Array<ArrayBuffer>, name: "x.jpg" }), 415, "IMAGE_TYPE");

    // No mark changed and no suggestion was made.
    const copilot = await request(`/api/exams/${exam.id}/copilot`, { cookie: examiner });
    expect(copilot.data.suggestions).toEqual([]);
    expect((await request(api, { cookie: examiner })).data.sheets).toEqual([]);
  });
});
