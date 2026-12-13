"use client";

import { Fragment, useState } from "react";
import { DataTable, Feedback } from "./common";
import { useResource } from "./client";

/** AI marking agreement (PRD §24.12): the examiner's decisions against the copilot's suggestions, always with denominators. */
type Row = { suggestionId: string; candidate: string; position: number; question: string; model: string | null; suggested: number; final: number;
  difference: number; changedCriteria: string[]; currentMark: number | null; decider: string | null;
  criteria: Array<{ criterionId: string; label: string; max: number; suggested: number; final: number | null; reason: string }> };
type Summary = { answers: number; decided: number; unchanged: number; edited: number; raised: number; lowered: number; sameTotalDifferentCriteria: number;
  meanAbsoluteDifference: number | null; meanSignedDifference: number | null; referrals: number; referralNotes: Array<{ candidate: string; position: number; note: string }>;
  flaggedAtCreation: number; pending: number; changedLater: number; smallSample: boolean;
  criteria: Array<{ criterionId: string; label: string; max: number; decisions: number; changed: number; meanAbsoluteDifference: number | null }>; rows: Row[] };
type Agreement = { ready: boolean; live: Summary; demo: Summary };

const of = (part: number, whole: number) => `${part} of ${whole}`;
const signed = (value: number) => (value > 0 ? "+" : "") + value;

export function AgreementPanel({ examId }: { examId: string }) {
  const agreement = useResource<Agreement>(`/api/exams/${examId}/copilot/agreement`);
  const [source, setSource] = useState<"live" | "demo">("live");
  const [open, setOpen] = useState<string>();
  const data = agreement.data;
  if (data && !data.ready) return null;
  const summary = data?.[source];
  return <section className="panel agreement" aria-labelledby="agreement-heading">
    <h2 id="agreement-heading">AI marking agreement</h2>
    <p className="muted">How your approved marks compare with the grading copilot&apos;s suggestions on this exam. This is agreement with you, not accuracy:
      a suggestion you approved unchanged can still be wrong.</p>
    <Feedback error={agreement.error} pending={agreement.pending} />
    <div className="generator-source" role="group" aria-label="Suggestions from">
      {([["live", "Live AI"], ["demo", "Demo replay"]] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={source === value}
        onClick={() => setSource(value)}>{label}{data ? ` (${data[value].answers})` : ""}</button>)}
    </div>
    {summary && (!summary.answers ? <p className="empty">{source === "live" ? "No live AI suggestions on this exam yet. Turn on AI marking suggestions in Grading and press Suggest marks."
      : "No demo replays on this exam."}</p> : <>
      {source === "demo" && <p className="warning-text">Demo replays are recorded replies for the fictional demo answers. They show the workflow, not the model&apos;s quality.</p>}
      {summary.smallSample && <p className="warning-text">Only {summary.decided} decided {summary.decided === 1 ? "answer" : "answers"}: too few to describe a pattern. Read each row instead.</p>}
      <dl className="agreement-facts">
        <div><dt>Approved unchanged</dt><dd>{of(summary.unchanged, summary.decided)}</dd></div>
        <div><dt>Edited before approval</dt><dd>{of(summary.edited, summary.decided)}<small>{summary.raised} raised · {summary.lowered} lowered{summary.sameTotalDifferentCriteria ? ` · ${summary.sameTotalDifferentCriteria} same total, points moved` : ""}</small></dd></div>
        <div><dt>Average difference</dt><dd>{summary.meanAbsoluteDifference ?? "—"}<small>{summary.meanSignedDifference === null ? "marks per answer" : `marks per answer (on average ${signed(summary.meanSignedDifference)})`}</small></dd></div>
        <div><dt>Sent to Needs review</dt><dd>{of(summary.referrals, summary.answers)}<small>{summary.flaggedAtCreation} flagged by the copilot itself</small></dd></div>
        <div><dt>Not decided yet</dt><dd>{of(summary.pending, summary.answers)}</dd></div>
        {summary.changedLater > 0 && <div><dt>Mark changed after approval</dt><dd>{of(summary.changedLater, summary.decided)}</dd></div>}
      </dl>
      {summary.criteria.length > 0 && <><h3>By criterion</h3><DataTable headers={["Criterion", "Decisions", "Points changed", "Average change"]}
        rows={summary.criteria.map((criterion) => [`${criterion.criterionId} · ${criterion.label} (max ${criterion.max})`, criterion.decisions,
          of(criterion.changed, criterion.decisions), criterion.meanAbsoluteDifference ?? "—"])} /></>}
      {summary.rows.length > 0 && <><h3>Each decision</h3>
        <div className="table-scroll"><table><thead><tr><th scope="col">Candidate</th><th scope="col">Question</th><th scope="col">Suggested</th><th scope="col">Approved</th>
          <th scope="col">Difference</th><th scope="col"><span className="sr-only">Details</span></th></tr></thead>
          <tbody>{summary.rows.map((row) => <Fragment key={row.suggestionId}>
            <tr><td>{row.candidate}</td><td>Q{row.position}</td><td>{row.suggested}</td><td>{row.final}{row.currentMark !== null && <small className="muted"> (now {row.currentMark})</small>}</td>
              <td>{row.difference === 0 ? (row.changedCriteria.length ? "0, points moved" : "None") : signed(row.difference)}</td>
              <td><button type="button" aria-expanded={open === row.suggestionId} onClick={() => setOpen(open === row.suggestionId ? undefined : row.suggestionId)}>
                {open === row.suggestionId ? "Hide" : "Show"} criteria</button></td></tr>
            {open === row.suggestionId && <tr><td colSpan={6}><ul className="agreement-criteria">{row.criteria.map((criterion) =>
              <li key={criterion.criterionId} data-changed={criterion.final !== criterion.suggested}><strong>{criterion.criterionId} · {criterion.label}</strong>:
                suggested {criterion.suggested}/{criterion.max}, approved {criterion.final ?? "—"}/{criterion.max}<br /><small className="muted">Copilot&apos;s reason: {criterion.reason}</small></li>)}</ul></td></tr>}
          </Fragment>)}</tbody></table></div></>}
      {summary.referralNotes.length > 0 && <><h3>Needs review</h3><ul>{summary.referralNotes.map((note, index) =>
        <li key={index}>{note.candidate}, Q{note.position}{note.note && `: ${note.note}`}</li>)}</ul></>}
    </>)}
  </section>;
}
