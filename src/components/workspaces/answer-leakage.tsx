"use client";

import { Feedback } from "./common";
import { useResource } from "./client";

type LeakPair = {
  sourceId: string; sourceNumber: number; sourceText: string;
  targetId: string; targetNumber: number; targetText: string;
  leaked: string; kind: "option" | "model_terms";
};
type Report = { pairs: LeakPair[]; questions: number };

const kindLabel = { option: "Correct option appears elsewhere", model_terms: "Model-answer terms appear elsewhere" };

/** Cross-question answer leakage: a prompt to check, never a block. */
export function AnswerLeakage({ examId }: { examId: string }) {
  const report = useResource<Report>(`/api/exams/${examId}/answer-leakage`);
  const pairs = report.data?.pairs ?? [];
  return <details className="panel rechecks" open={pairs.length > 0}>
    <summary><h3>Answer leakage{report.data ? ` (${pairs.length} to check)` : ""}</h3></summary>
    <p className="muted">Looks for cases where one question&apos;s correct option text or model-answer key terms show up in
      another question&apos;s stem or options — so a student could answer one item by reading another. You decide whether to
      rewrite; this never blocks publishing.</p>
    <Feedback error={report.error} pending={report.pending} />
    {report.data && (pairs.length === 0
      ? <p className="empty">No cross-question answer giveaways found in {report.data.questions} questions.</p>
      : <div aria-live="polite">{pairs.map((pair) => <article key={`${pair.sourceId}-${pair.targetId}-${pair.kind}-${pair.leaked}`} className="similar-pair">
        <p><strong>Q{pair.sourceNumber}</strong> → given away by <strong>Q{pair.targetNumber}</strong> · {kindLabel[pair.kind]}</p>
        <p className="similar-question">Source: {pair.sourceText}</p>
        <p className="similar-question">Elsewhere: {pair.targetText}</p>
        <p>Leaked material: <span className="warn-text">{pair.leaked}</span></p>
      </article>)}</div>)}
  </details>;
}
