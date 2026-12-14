"use client";

import { useState } from "react";
import { Feedback } from "./common";
import { request, useAction, useResource } from "./client";

/**
 * Smart rechecking: written answers that say nearly the same thing but got clearly different marks. Suggestions only:
 * the examiner reads both and, if one mark was wrong, sets it here through the normal grade or regrade path.
 */
type Side = { attemptId: string; candidate: string; answer: string; awarded: number; feedback: string | null };
type Pair = { questionId: string; questionNumber: number; question: string; marks: number; wording: "same" | "nearly"; gap: number; higher: Side; lower: Side };
type Rechecks = { published: boolean; writtenQuestions: number; gradedAnswers: number; pairs: Pair[]; more: number };

function Choice({ examId, pair, target, to, published, onDone }: { examId: string; pair: Pair; target: Side; to: number; published: boolean; onDone: () => Promise<void> }) {
  const job = useAction(onDone);
  const [open, setOpen] = useState(false);
  const label = `Give ${target.candidate} ${to} / ${pair.marks}`;
  if (!open) return <button type="button" className="secondary" onClick={() => setOpen(true)}>{label}</button>;
  return <form className="compact recheck-form" onSubmit={(event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = { marks: to, feedback: String(form.get("feedback") ?? "") };
    void job.run(() => published
      ? request(`/api/exams/${examId}/results/regrade`, "POST", { ...body, attemptId: target.attemptId, qid: pair.questionId, reason: form.get("reason") })
      : request(`/api/answers/${target.attemptId}/${pair.questionId}/grade`, "PATCH", body), published ? "Result regraded." : "Marks saved.");
  }}>
    <label>Feedback for {target.candidate}<input name="feedback" defaultValue={target.feedback ?? ""} /></label>
    {published && <label>Regrade reason<input name="reason" required minLength={3} defaultValue="Rechecked against a near-identical answer" /></label>}
    <button className="primary" disabled={job.busy}>{label}</button>
    <button type="button" className="secondary" onClick={() => setOpen(false)}>Cancel</button>
    <Feedback error={job.error} note={job.note} />
  </form>;
}

export function MarkRechecks({ examId, onChanged }: { examId: string; onChanged: () => Promise<void> }) {
  const rechecks = useResource<Rechecks>(`/api/exams/${examId}/analytics/recheck`);
  const [hidden, setHidden] = useState<string[]>([]);
  const data = rechecks.data;
  const refresh = async () => { await Promise.all([rechecks.reload(), onChanged()]); };
  const key = (pair: Pair) => `${pair.questionId}:${pair.higher.attemptId}:${pair.lower.attemptId}`;
  const shown = data?.pairs.filter((pair) => !hidden.includes(key(pair))) ?? [];
  return <details className="panel rechecks" open={Boolean(shown.length)}>
    <summary><h3 id="recheck-heading">Recheck: similar answers, different marks{data ? ` (${shown.length})` : ""}</h3></summary>
    <p className="muted">Written answers that say nearly the same thing but were given marks a quarter or more of the question apart. One of
      the two marks may be right; read both before changing anything. Nothing changes until you choose a mark and save it.</p>
    <Feedback error={rechecks.error} pending={rechecks.pending} />
    {data && (!data.writtenQuestions ? <p className="empty">This exam has no written questions.</p>
      : !shown.length ? <p className="empty">Marks look consistent across {data.gradedAnswers} graded written answers.</p>
        : <div aria-live="polite">{shown.map((pair) => <article key={key(pair)} className="similar-pair">
          <p><strong>Q{pair.questionNumber}</strong> · {pair.wording === "same" ? "the same key words" : "nearly the same words"} · marks {pair.gap} apart</p>
          <p className="similar-question">{pair.question}</p>
          <div className="similar-answers">{[pair.higher, pair.lower].map((side) => <div key={side.attemptId} className="similar-answer">
            <h4>{side.candidate} · {side.awarded} / {pair.marks}</h4>
            <p>{side.answer}</p>
            {side.feedback && <small className="muted">Feedback: {side.feedback}</small>}
          </div>)}</div>
          <div className="actions">
            <Choice examId={examId} pair={pair} target={pair.lower} to={pair.higher.awarded} published={data.published} onDone={refresh} />
            <Choice examId={examId} pair={pair} target={pair.higher} to={pair.lower.awarded} published={data.published} onDone={refresh} />
            <button type="button" className="secondary" onClick={() => setHidden((list) => [...list, key(pair)])}>Both marks are right</button>
          </div>
        </article>)}
        {data.more > 0 && <p className="muted">{data.more} more pairs are not shown. Start with these.</p>}</div>)}
  </details>;
}
