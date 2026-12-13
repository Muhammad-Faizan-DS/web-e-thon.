"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Feedback, Heading, formatDate } from "./common";
import { request, useAction, useResource } from "./client";

/** Typed viva (PRD §24.10): the candidate's question-by-question screen and the examiner's read-only transcript. */
type Turn = { turn: number; question: string; source: "live_ai" | "prepared"; answer: string | null; askedAt: string; answeredAt: string | null };
type CandidateViva = {
  available: boolean; canAnswer: boolean; reason: string | null; examTitle: string; question: string | null; answer: string | null;
  status: "not_started" | "open" | "completed"; maxTurns: number; turns: Turn[]; currentTurn: number | null; aiQuestions: boolean;
};

const sourceLabel = (source: Turn["source"]) => source === "live_ai" ? "AI-written question" : "Prepared question";

/** Shown after submitting (and on the dashboard): a link into the viva when one is waiting. */
export function VivaPrompt({ attemptId }: { attemptId: string }) {
  const viva = useResource<CandidateViva>(`/api/attempts/${attemptId}/viva`);
  const data = viva.data;
  if (!data || data.reason || data.status === "completed") return null;
  return <div className="viva-prompt" role="status"><div><strong>One more step: a short viva</strong>
    <p>Your examiner asked for {data.maxTurns === 1 ? "a question" : `up to ${data.maxTurns} short questions`} about your written answer. No timer.</p></div>
    <Link className="button primary" href={`/candidate/viva/${attemptId}`}>{data.status === "open" ? "Continue the viva" : "Start the viva"}</Link></div>;
}

export function VivaPanel({ attemptId }: { attemptId?: string }) {
  const viva = useResource<CandidateViva>(attemptId ? `/api/attempts/${attemptId}/viva` : null);
  const [state, setState] = useState<CandidateViva>();
  const data = state ?? viva.data;
  const job = useAction();
  const draftKey = data?.currentTurn ? `fairmark:viva:${attemptId}:${data.currentTurn}` : null;
  const [draft, setDraft] = useState("");
  // Keep an unsent reply across a refresh; the question itself is stored on the server.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setDraft(draftKey ? sessionStorage.getItem(draftKey) ?? "" : ""); }, [draftKey]);
  if (!attemptId) return <Heading title="Viva unavailable" note="Open the viva from your dashboard." />;
  const current = data?.turns.find((turn) => turn.turn === data.currentTurn);
  const answered = data?.turns.filter((turn) => turn.answer !== null) ?? [];
  return <><Heading title={data ? `Short viva · ${data.examTitle}` : "Short viva"}
    note="A few questions about your written answer, one at a time. There is no timer. Your examiner reads your replies next to your answer; the viva does not change your mark by itself."
    action={<Link href="/candidate" className="button">My exams</Link>} />
    <Feedback error={viva.error || job.error} pending={viva.pending} />
    {data && <div className="stack viva">
      {data.question && <section className="panel"><p className="grading-label">The exam question</p><p className="viva-exam-question">{data.question}</p>
        <p className="grading-label">Your written answer</p><p className="grading-answer">{data.answer}</p></section>}
      {!data.available ? <section className="panel"><p className="empty">{data.reason}</p></section> : <section className="panel" aria-labelledby="viva-heading">
        <h2 id="viva-heading">{data.status === "completed" ? "Viva complete" : data.status === "not_started" ? "Ready when you are" : `Question ${data.currentTurn} of up to ${data.maxTurns}`}</h2>
        {data.status === "not_started" && <>
          <p>You will get one question about what you wrote. After your reply there may be one more. Answer in your own words; a few sentences is plenty.</p>
          {data.aiQuestions && <p className="muted">The questions are written by an AI service (Groq) from the exam question and your answer, with your name removed. It does not mark you.</p>}
          <button className="primary" disabled={job.busy || Boolean(data.reason)} onClick={() => void job.run(async () => {
            setState((await request<CandidateViva>(`/api/attempts/${attemptId}/viva`, "POST")).data);
          }, "")}>{job.busy ? "Preparing your first question…" : "Start the viva"}</button></>}
        {answered.length > 0 && <ol className="viva-transcript">{answered.map((turn) => <li key={turn.turn}>
          <p className="viva-q"><span className="viva-tag">{sourceLabel(turn.source)}</span>{turn.question}</p>
          <p className="viva-a">{turn.answer}</p></li>)}</ol>}
        {current && data.canAnswer && <form className="viva-turn" onSubmit={(event) => {
          event.preventDefault();
          void job.run(async () => {
            const next = (await request<CandidateViva>(`/api/attempts/${attemptId}/viva/answers`, "POST", { turn: current.turn, answer: draft })).data;
            if (draftKey) sessionStorage.removeItem(draftKey);
            setState(next);
          }, "");
        }}>
          <p className="viva-current" aria-live="polite"><span className="viva-tag">{sourceLabel(current.source)}</span>{current.question}</p>
          <label htmlFor="viva-reply">Your reply</label>
          <textarea id="viva-reply" rows={5} maxLength={2000} required minLength={2} value={draft} disabled={job.busy}
            onChange={(event) => { setDraft(event.target.value); if (draftKey) sessionStorage.setItem(draftKey, event.target.value); }} />
          <div className="actions"><small className="muted">{draft.length} / 2000 · saved on this device until you send it</small>
            <button className="primary" disabled={job.busy || draft.trim().length < 2}>{job.busy ? "Sending…" : "Send reply"}</button></div>
        </form>}
        {data.status === "completed" && <p className="viva-done" role="status">Thank you. Your viva is complete and your examiner will read it with your written answer.</p>}
        {data.status === "open" && !data.canAnswer && <p className="muted">{data.reason ?? "This viva is closed."}</p>}
      </section>}
    </div>}</>;
}

// ── Examiner ─────────────────────────────────────────────────────────────────────────────────────────────────────────

type Session = { id: string; attemptId: string; questionId: string; status: "open" | "completed"; createdAt: string; completedAt: string | null;
  reviewOutcome: "consistent" | "follow_up" | null; reviewNote: string | null; reviewer: string | null; reviewedAt: string | null; turns: Turn[] };
export type ExamVivas = { ready: boolean; enabled: boolean; questionId: string | null; aiQuestions: boolean;
  writtenQuestions: Array<{ id: string; text: string }>; sessions: Session[] };

export function VivaSwitch({ examId, vivas, reload }: { examId: string; vivas?: ExamVivas; reload: () => Promise<void> }) {
  const job = useAction(reload);
  if (!vivas?.ready) return null;
  const save = (enabled: boolean, questionId: string | null) => void job.run(() => request(`/api/exams/${examId}/viva/settings`, "PUT", { enabled, questionId }),
    enabled ? "Viva is on for this exam." : "Viva is off.");
  return <div className="copilot-switch">
    <label><input type="checkbox" checked={vivas.enabled} disabled={job.busy || !vivas.writtenQuestions.length}
      onChange={(event) => save(event.target.checked, vivas.questionId)} /> Short typed viva after submission</label>
    {vivas.enabled && vivas.writtenQuestions.length > 1 && <label className="viva-question-pick">About
      <select value={vivas.questionId ?? ""} disabled={job.busy} onChange={(event) => save(true, event.target.value || null)}>
        <option value="">The written question worth the most marks</option>
        {vivas.writtenQuestions.map((question) => <option key={question.id} value={question.id}>{question.text.slice(0, 90)}</option>)}</select></label>}
    <p className="muted">Candidates who submitted get one question about their written answer, and one more when their reply leaves the idea unclear.
      {vivas.aiQuestions ? " Questions are written by Groq's free AI from the question and answer (name removed; no rubric or marks)." : " This server has no AI key, so prepared questions are used."}
      {" "}The transcript is for you to read; it never changes a mark.{!vivas.writtenQuestions.length && " This exam has no written question."}</p>
    <Feedback error={job.error} note={job.note} />
  </div>;
}

const outcomeLabel = { consistent: "Consistent with the written answer", follow_up: "Talk to the candidate in person" } as const;

/** Read-only transcript beside the written answer, plus the examiner's separate viva note. */
export function VivaTranscript({ examId, session, reload }: { examId: string; session: Session; reload: () => Promise<void> }) {
  const job = useAction(reload);
  const [editing, setEditing] = useState(!session.reviewOutcome);
  return <section className="viva-review" aria-label="Viva transcript">
    <div className="copilot-head"><h4>Viva transcript</h4>
      <span className="pill" data-status={session.status === "completed" ? "completed" : "in_progress"}>{session.status === "completed" ? "Completed" : "In progress"}</span></div>
    <p className="muted">Separate from the written mark: reading it changes nothing until you grade.</p>
    {!session.turns.length ? <p className="empty">The candidate opened the viva but has no question yet.</p>
      : <ol className="viva-transcript">{session.turns.map((turn) => <li key={turn.turn}>
        <p className="viva-q"><span className="viva-tag">Q{turn.turn} · {sourceLabel(turn.source)}</span>{turn.question}</p>
        <p className="viva-a">{turn.answer ?? <em className="muted">Not answered yet</em>}</p>
        {turn.answeredAt && <small className="muted">Answered {formatDate(turn.answeredAt)}</small>}</li>)}</ol>}
    {session.status === "completed" && (editing ? <form className="viva-note" onSubmit={(event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      void job.run(async () => {
        await request(`/api/exams/${examId}/viva/${session.id}/review`, "POST", { outcome: form.get("outcome"), note: form.get("note") ?? "" });
        setEditing(false);
      }, "Viva note saved.");
    }}><label>Viva note (kept apart from the mark)<select name="outcome" required defaultValue={session.reviewOutcome ?? ""}>
      <option value="" disabled>Choose…</option><option value="consistent">{outcomeLabel.consistent}</option><option value="follow_up">{outcomeLabel.follow_up}</option></select></label>
      <label>Note (optional)<input name="note" maxLength={1000} defaultValue={session.reviewNote ?? ""} /></label>
      <button disabled={job.busy}>Save viva note</button></form>
      : <p className="viva-recorded">Viva note: <strong>{outcomeLabel[session.reviewOutcome!]}</strong>{session.reviewNote && ` · ${session.reviewNote}`}
        {" "}<small>({session.reviewer ?? "examiner"}{session.reviewedAt && `, ${formatDate(session.reviewedAt)}`})</small>{" "}
        <button type="button" className="link" onClick={() => setEditing(true)}>Change</button></p>)}
    <Feedback error={job.error} note={job.note} />
  </section>;
}
