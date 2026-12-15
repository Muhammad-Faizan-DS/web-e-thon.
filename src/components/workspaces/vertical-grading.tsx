"use client";

import { useState } from "react";

type Question = {
  qid: string; position: number; type: string; text: string; marks: number;
  response: string | string[] | null; awarded: number | null; feedback: string | null;
};
type Attempt = { id: string; candidate: string; score: number | null; questions: Question[] };

/**
 * Thin "grade the same question across the cohort" view over existing grading data.
 * No new API — pick a question, see every candidate's answer in one list.
 */
export function VerticalGrading({ attempts, published, busy, onGrade }: {
  attempts: Attempt[];
  published: boolean;
  busy: boolean;
  onGrade: (attemptId: string, qid: string, body: { marks: number; feedback: string; reason?: string }) => void;
}) {
  const catalogue = new Map<string, { position: number; text: string; marks: number; type: string }>();
  for (const attempt of attempts) for (const question of attempt.questions) {
    if (!catalogue.has(question.qid)) catalogue.set(question.qid, question);
  }
  const options = [...catalogue.entries()].sort((a, b) => a[1].position - b[1].position);
  const [qid, setQid] = useState(options[0]?.[0] ?? "");
  const selected = qid ? catalogue.get(qid) : undefined;
  const rows = attempts.map((attempt) => {
    const question = attempt.questions.find((row) => row.qid === qid);
    return question ? { attemptId: attempt.id, candidate: attempt.candidate, question } : null;
  }).filter(Boolean) as Array<{ attemptId: string; candidate: string; question: Question }>;

  if (!options.length) return null;
  return <details className="panel rechecks" open>
    <summary><h3>Grade by question</h3></summary>
    <p className="muted">Mark the same question across every candidate before moving on. Useful for written papers and for spotting
      inconsistent marks.</p>
    <label>Question<select value={qid} onChange={(event) => setQid(event.target.value)}>
      {options.map(([id, question]) => <option key={id} value={id}>Q{question.position}: {question.text.slice(0, 80)}</option>)}
    </select></label>
    {selected && <p className="similar-question">Q{selected.position} · {selected.marks} marks · {selected.text}</p>}
    <div aria-live="polite">{rows.map(({ attemptId, candidate, question }) => <article key={attemptId} className="similar-pair">
      <p><strong>{candidate}</strong> · {question.awarded === null ? "pending" : `${question.awarded} / ${question.marks}`}</p>
      <p className="grading-answer">{Array.isArray(question.response) ? question.response.join(", ") : question.response ?? "Unanswered"}</p>
      {(published || question.type === "written") && <form className="compact recheck-form" onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        onGrade(attemptId, question.qid, {
          marks: Number(form.get("marks")), feedback: String(form.get("feedback") ?? ""),
          ...(published ? { reason: String(form.get("reason") ?? "") } : {}),
        });
      }}>
        <label>Marks<input required name="marks" type="number" step=".01" min="0" max={question.marks} defaultValue={question.awarded ?? ""} /></label>
        <label>Feedback<input name="feedback" defaultValue={question.feedback ?? ""} /></label>
        {published && <label>Regrade reason<input name="reason" required minLength={3} /></label>}
        <button disabled={busy}>{published ? "Regrade" : "Save marks"}</button>
      </form>}
    </article>)}</div>
  </details>;
}
