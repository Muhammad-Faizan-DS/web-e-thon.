"use client";

import { Feedback, formatDate } from "./common";
import { useResource } from "./client";

type Drift = { earlyMean: number; lateMean: number; gap: number; earlyCount: number; lateCount: number };
type Question = {
  questionId: string; number: number; text: string; marks: number; drift: Drift;
  sample: Array<{ candidate: string; awarded: number; at: string }>;
};
type Report = { questions: Question[]; gradedAnswers: number };

const fmt = (value: number) => (Math.round(value * 100) / 100).toString();

/** Early-vs-late mark drift on the same written question. Suggestion only. */
export function GradingConsistency({ examId }: { examId: string }) {
  const report = useResource<Report>(`/api/exams/${examId}/analytics/consistency`);
  const items = report.data?.questions ?? [];
  return <details className="panel rechecks" open={items.length > 0}>
    <summary><h3>Marking consistency{report.data ? ` (${items.length} to check)` : ""}</h3></summary>
    <p className="muted">Compares marks given early in your grading order with marks given later on the same written question.
      A clear drift is a prompt to re-read — nothing is changed automatically.</p>
    <Feedback error={report.error} pending={report.pending} />
    {report.data && (items.length === 0
      ? <p className="empty">No early/late drift found across {report.data.gradedAnswers} graded written answers.</p>
      : <div aria-live="polite">{items.map((item) => <article key={item.questionId} className="similar-pair">
        <p><strong>Q{item.number}</strong> · early mean {fmt(item.drift.earlyMean)} ({item.drift.earlyCount}) → late mean {fmt(item.drift.lateMean)} ({item.drift.lateCount}) · gap {fmt(item.drift.gap)} of {item.marks}</p>
        <p className="similar-question">{item.text}</p>
        <ul>{item.sample.map((row) => <li key={`${row.candidate}-${row.at}`}>{row.candidate}: {row.awarded} · {formatDate(row.at)}</li>)}</ul>
      </article>)}</div>)}
  </details>;
}
