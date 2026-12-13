import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { base, createDraft, expectCode, login, request, serverLogs } from "./helpers";

type Issue = { code: string; by: string; blocking: boolean };
type Draft = { id: string; status: string; origin: string; critic: string; issues: Issue[]; passage: object | null; questionId: string | null;
  item: { type: string; text: string; options: Array<{ id: string; text: string; isCorrect: boolean }>; citation: { page: number; quote: string } } };

async function upload(cookie: string, path: string, name: string, bytes: Uint8Array<ArrayBuffer> | string) {
  const form = new FormData();
  form.set("file", new File([bytes], name));
  const response = await fetch(base + path, { method: "POST", headers: { cookie }, body: form });
  return { status: response.status, ...(await response.json()) };
}

describe("Exam Studio: lecture → cited drafts → critic → edit → approve (PRD §24.11)", () => {
  it("replays the sample, catches the ambiguous option, and adds the corrected question through the normal import", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const examiner = await login("examiner");
    const other = await login("examiner2");
    const candidate = await login("candidate");
    const draft = await createDraft(examiner, { title: "Studio exam", totalMarks: 10, settings: { integrityMode: "standard" } });
    const api = draft.exam + "/studio";

    expect(await request(api, { cookie: examiner })).toMatchObject({ status: 200, data: { ready: true, aiAvailable: false, sources: [], drafts: [] } });
    expectCode(await request(api, { cookie: other }), 403, "FORBIDDEN");
    expectCode(await request(api, { cookie: candidate }), 403, "FORBIDDEN");
    expectCode(await request(api + "/sources", { cookie: other, method: "POST", data: { sample: true } }), 403, "FORBIDDEN");

    // The sample PDF is recognised as the sample; another file is kept page by page but needs a key to draft from.
    const pdf = await upload(examiner, api + "/sources", "lecture3.pdf", new Uint8Array(readFileSync("public/samples/ds101-lecture-3-evaluating-classifiers.pdf")));
    expect(pdf, JSON.stringify(pdf)).toMatchObject({ status: 201, data: { pages: 4, demo: true } });
    const notes = await upload(examiner, api + "/sources", "notes.txt", "Gradient descent moves the weights a small step against the gradient of the loss. ".repeat(6));
    expect(notes).toMatchObject({ status: 201, data: { demo: false } });
    expectCode(await upload(examiner, api + "/sources", "old.ppt", "x"), 415, "MATERIAL_OLD_FORMAT");
    expectCode(await request(api + "/drafts", { cookie: examiner, method: "POST", data: { sourceId: notes.data.id } }), 503, "STUDIO_NO_KEY");

    const sourceId = pdf.data.id as string;
    expectCode(await request(api + "/drafts", { cookie: other, method: "POST", data: { sourceId } }), 403, "FORBIDDEN");
    const drafted = await request(api + "/drafts", { cookie: examiner, method: "POST", data: { sourceId, count: 3 } });
    expect(drafted).toMatchObject({ status: 201, data: { origin: "demo_replay", failed: [] } });
    expect(drafted.data.drafted).toHaveLength(3);
    const state = async () => (await request(api, { cookie: examiner })).data as { drafts: Draft[]; sources: Array<{ id: string; gaps: Array<{ page: number }>; pages: Array<{ text: string }> }> };
    let current = await state();
    const [ambiguous, written, multi] = current.drafts.filter((row) => row.status === "draft");
    expect(ambiguous).toMatchObject({ origin: "demo_replay", critic: "demo_replay", passage: expect.any(Object), item: { type: "single", citation: { page: 2 } } });
    expect(ambiguous.issues).toEqual([expect.objectContaining({ code: "multiple_correct", by: "critic", blocking: false })]);
    expect(written.issues).toEqual([]);
    expect(current.sources.find((source) => source.id === sourceId)!.gaps.map((gap) => gap.page)).toEqual([1, 3]);

    const approve = (id: string, data: object) => request(`${api}/drafts/${id}/approve`, { cookie: examiner, method: "POST", data: { sectionId: draft.sectionId, ...data } });
    expectCode(await approve(ambiguous.id, {}), 409, "DRAFT_NEEDS_ACK");
    expectCode(await request(`${api}/drafts/${ambiguous.id}/approve`, { cookie: other, method: "POST", data: { sectionId: draft.sectionId } }), 403, "FORBIDDEN");

    // A broken citation blocks approval, even when the examiner acknowledges the notes.
    const edit = (item: object) => request(`${api}/drafts/${ambiguous.id}`, { cookie: examiner, method: "PUT", data: item });
    const broken = await edit({ ...ambiguous.item, citation: { page: 3, quote: ambiguous.item.citation.quote } });
    expect(broken.data.issues).toEqual(expect.arrayContaining([expect.objectContaining({ code: "CITATION_NOT_FOUND", blocking: true })]));
    expectCode(await approve(ambiguous.id, { acknowledge: true }), 409, "DRAFT_BLOCKED");
    expectCode(await edit({ ...ambiguous.item, bloom: "memorise" }), 400, "VALIDATION_ERROR");

    // The teacher rewords the second option: the critic's note clears.
    const fixed = { ...ambiguous.item, options: ambiguous.item.options.map((option) => option.id === "b" ? { ...option, text: "It caught 8 of the 20 fraud orders" } : option) };
    expect(await edit(fixed)).toMatchObject({ status: 200, data: { issues: [], critic: "demo_replay" } });
    const preview = await request(`${api}/drafts/${ambiguous.id}/preview`, { cookie: examiner, method: "POST", data: { sectionId: draft.sectionId } });
    expect(preview).toMatchObject({ status: 200, data: { valid: 1, errors: [], issues: [] } });
    const approved = await approve(ambiguous.id, {});
    expect(approved).toMatchObject({ status: 200, data: { edited: true, questionId: expect.any(String) } });
    expectCode(await approve(ambiguous.id, {}), 409, "DRAFT_DECIDED");
    const questions = await request(draft.questions, { cookie: examiner });
    expect(JSON.stringify(questions.data)).toContain("It caught 8 of the 20 fraud orders");

    // The written draft brings its criteria along as rubric version 1.
    const second = await approve(written.id, {});
    expect(second).toMatchObject({ status: 200, data: { edited: false } });
    const copilot = await request(draft.exam + "/copilot", { cookie: examiner });
    expect(copilot.data.rubrics[second.data.questionId]).toMatchObject({ version: 1, total: 2 });

    // Fill the coverage gap on page 3; discarding the page-4 draft opens a gap there.
    expect(await request(api + "/drafts", { cookie: examiner, method: "POST", data: { sourceId, page: 3 } })).toMatchObject({ status: 201, data: { origin: "demo_replay" } });
    expect(await request(`${api}/drafts/${multi.id}/discard`, { cookie: examiner, method: "POST" })).toMatchObject({ status: 200 });
    expectCode(await request(`${api}/drafts/${multi.id}/discard`, { cookie: examiner, method: "POST" }), 409, "DRAFT_DECIDED");
    current = await state();
    expect(current.sources.find((source) => source.id === sourceId)!.gaps.map((gap) => gap.page)).toEqual([1, 4]);
    expectCode(await request(api + "/drafts", { cookie: examiner, method: "POST", data: { sourceId, page: 2 } }), 409, "SAMPLE_NO_GAP_DRAFT");

    const log = (await request("/api/audit", { cookie: await login("admin") })).data as Array<{ action: string; after: { edited?: boolean } }>;
    for (const action of ["studio_source_added", "studio_drafted", "studio_draft_edited", "studio_draft_approved", "studio_draft_discarded"]) {
      expect(log.some((row) => row.action === action), action).toBe(true);
    }
    expect(log.find((row) => row.action === "studio_draft_approved" && row.after.edited === true)).toBeDefined();
  });
});
