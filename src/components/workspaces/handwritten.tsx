"use client";

import { useEffect, useState } from "react";
import { Feedback } from "./common";
import { request, useAction } from "./client";
import type { Copilot } from "./grading-copilot";

/**
 * Handwritten answer sheets (feature #8): photograph a candidate's handwritten answer, check the AI transcript, then ask
 * the grading copilot for a criterion-by-criterion suggestion. The suggestion appears in the copilot box below, where the
 * examiner edits and approves it like any other; nothing changes a mark before that. The photo is never stored.
 */
export type Sheet = { attemptId: string; questionId: string; suggestionId: string; transcript: string; at: string };
export type Sheets = { ai: boolean; sheets: Sheet[] };
type Reading = { transcript: string; unclear: string[]; legible: boolean; model: string | null };

const MAX_SIDE = 2_000;

/** Phone photos are large: scale to at most 2000 px and re-encode as JPEG before upload (also drops location data). */
async function shrink(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("encode")), "image/jpeg", 0.85));
  } catch { return file; }
}

export function HandwrittenSheet({ examId, attemptId, qid, copilot, sheet, ai, reload }: {
  examId: string; attemptId: string; qid: string; copilot?: Copilot; sheet?: Sheet; ai: boolean; reload: () => Promise<void>;
}) {
  const [photo, setPhoto] = useState<Blob>();
  const [preview, setPreview] = useState<string>();
  const [reading, setReading] = useState<Reading>();
  const [transcript, setTranscript] = useState("");
  const job = useAction(reload);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  const api = `/api/exams/${examId}/handwritten`;
  const ready = Boolean(copilot?.ready && copilot.enabled && ai && copilot.rubrics[qid]);

  return <details className="handwritten">
    <summary>Handwritten sheet{sheet ? " · transcript marked" : ""}</summary>
    <p className="muted">Answered on paper? Upload a photo of this answer. The AI reads the handwriting, you check the transcript, and the grading
      copilot suggests marks you then edit and approve. Cover the candidate&apos;s name and roll number first: the photo goes to the free AI service
      and is not stored here.</p>
    {!ready && <p className="muted" role="note">{!ai ? "Reading handwriting needs the AI service, which this server does not have." : !copilot?.enabled
      ? "Turn on AI marking suggestions for this exam above first." : "Add marking criteria for this question first (in the grading copilot)."}</p>}
    {sheet && <details><summary>Transcript last marked</summary><blockquote className="copilot-answer">{sheet.transcript}</blockquote></details>}
    {ready && <>
      <label>Photo of the answer<input type="file" accept="image/jpeg,image/png,image/webp" onChange={async (event) => {
        const file = event.target.files?.[0];
        setReading(undefined);
        if (!file) { setPhoto(undefined); setPreview(undefined); return; }
        const small = await shrink(file);
        setPhoto(small);
        setPreview(URL.createObjectURL(small));
      }} /></label>
      {preview && <div className="handwritten-grid">
        {/* eslint-disable-next-line @next/next/no-img-element -- a local preview of the examiner's own upload */}
        <img src={preview} alt="The uploaded answer sheet" className="handwritten-photo" />
        <div>
          {!reading ? <button type="button" className="primary" disabled={!photo || job.busy} onClick={() => void job.run(async () => {
            const form = new FormData();
            form.set("photo", photo!, "sheet.jpg");
            form.set("attemptId", attemptId);
            form.set("qid", qid);
            const read = (await request<Reading>(api + "/transcribe", "POST", form)).data;
            setReading(read);
            setTranscript(read.transcript);
          }, "")}>{job.busy ? "Reading…" : "Read the handwriting"}</button>
          : <form onSubmit={(event) => {
            event.preventDefault();
            void job.run(async () => {
              await request(api + "/suggest", "POST", { attemptId, qid, transcript });
              setReading(undefined);
              setPhoto(undefined);
              setPreview(undefined);
            }, "Suggestion ready below. Compare it with the sheet before approving.");
          }}>
            {!reading.legible && <p className="warning-text" role="alert">The AI could not read an answer in this photo. Try a sharper, closer photo, or type what you see.</p>}
            <label>Transcript (correct anything the AI misread; [?] marks words it could not read)
              <textarea rows={10} maxLength={8000} value={transcript} onChange={(event) => setTranscript(event.target.value)} /></label>
            {reading.unclear.length > 0 && <><p className="grading-label">Check these parts</p>
              <ul className="copilot-flags">{reading.unclear.map((note) => <li key={note}>{note}</li>)}</ul></>}
            <p className="muted">Read by {reading.model ?? "the AI"}. Only this checked transcript is marked.</p>
            <div className="actions"><button className="primary" disabled={job.busy || !transcript.trim()}>{job.busy ? "Working…" : "Suggest marks from this transcript"}</button></div>
          </form>}
        </div>
      </div>}
    </>}
    <Feedback error={job.error} note={job.note} />
  </details>;
}
