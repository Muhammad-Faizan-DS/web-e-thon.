"use client";

import { DataTable, Feedback } from "./common";
import { useResource } from "./client";

/** Exam time simulator: projects real attempts' pace onto this paper. Advice for the examiner; changes nothing. */
type Estimate = { allowed: number; totalMarks: number; questions: number; basis: "attempts" | "rule_of_thumb"; attempts: number;
  practiceAttempts: number; ranOutOfTime: number; typical: number | null; slow: number | null; verdict: "fits" | "tight" | "too_long" | null;
  slowest: Array<{ questionId: string; number: number; text: string; minutes: number; answers: number }> };

const verdictText = { fits: "Fits: slower candidates should finish in time.", tight: "Tight: a typical candidate finishes, slower candidates may not.",
  too_long: "Too long: a typical candidate is unlikely to finish." };

export function TimeSimulator({ examId }: { examId: string }) {
  const estimate = useResource<Estimate>(`/api/exams/${examId}/time-estimate`);
  const data = estimate.data;
  return <details className="panel rechecks" open={data?.verdict === "tight" || data?.verdict === "too_long"}>
    <summary><h3>Exam time simulator{data?.verdict ? ` · ${data.verdict === "fits" ? "fits" : data.verdict === "tight" ? "tight" : "too long"}` : ""}</h3></summary>
    <p className="muted">Estimates how long this paper takes from how fast candidates really worked on these questions before (practice attempts and
      earlier exams), as minutes per mark. With little history it uses a rule of thumb instead. Advice only.</p>
    <Feedback error={estimate.error} pending={estimate.pending} />
    {data && (!data.questions ? <p className="empty">Add questions to estimate the time.</p> : <div aria-live="polite">
      <p><strong className={data.verdict === "fits" ? "ok-text" : "warn-text"}>{data.verdict && verdictText[data.verdict]}</strong></p>
      <p>Time allowed: {data.allowed} min · typical candidate: about {data.typical} min · slower candidates (1 in 5): about {data.slow} min.</p>
      <p className="muted">{data.basis === "attempts"
        ? `Based on ${data.attempts} attempts (${data.practiceAttempts} practice) that included these questions; ${data.ranOutOfTime} of them ran out of time.`
        : `Only ${data.attempts} earlier attempt${data.attempts === 1 ? "" : "s"} included these questions, so this uses a rule of thumb: 1 min per single-choice question, 1.5 per multiple-choice, 2 per written mark, and half as long again for slower candidates.`}</p>
      {data.slowest.length > 0 && <><h4>Questions that took longest</h4>
        <DataTable headers={["Question", "Typical minutes", "Answers timed"]} rows={data.slowest.map((row) => [`Q${row.number} · ${row.text.slice(0, 80)}`, row.minutes, row.answers])} />
        <p className="muted">Time from opening a question to the last save of its answer; candidates may move between questions, so treat these as rough.</p></>}
    </div>)}
  </details>;
}
