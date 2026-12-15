"use client";

import { useState } from "react";
import { DataTable, Feedback } from "./common";
import { request, useAction, useResource } from "./client";

/**
 * Smart rechecking: groups of written answers that say nearly the same thing but got clearly different marks.
 * Suggestions only: the examiner reads the group and, if some marks were wrong, sets the ticked answers to one mark
 * through the normal grade or regrade path. Nothing changes until they press the button.
 */
type Answer = { attemptId: string; candidate: string; answer: string; awarded: number; feedback: string | null };
type Group = { questionId: string; questionNumber: number; question: string; marks: number; wording: "same" | "nearly"; spread: number; usual: number; answers: Answer[] };
type Rechecks = { published: boolean; writtenQuestions: number; gradedAnswers: number; groups: Group[]; more: number };

function GroupCard({ examId, group, published, onDone, onHide }: { examId: string; group: Group; published: boolean; onDone: () => Promise<void>; onHide: () => void }) {
  const job = useAction(onDone);
  const marks = [...new Set(group.answers.map(({ awarded }) => awarded))].sort((a, b) => b - a);
  const [target, setTarget] = useState(group.usual);
  // Raises start ticked; lowers start unticked, so a lower mark is always chosen on purpose.
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const ticked = (answer: Answer) => answer.awarded !== target && (overrides[answer.attemptId] ?? answer.awarded < target);
  const chosen = group.answers.filter(ticked);
  const [reason, setReason] = useState("Rechecked against answers that say the same thing");
  return <article className="similar-pair">
    <p><strong>Q{group.questionNumber}</strong> · {group.answers.length} answers say {group.wording === "same" ? "the same thing" : "nearly the same thing"} ·
      marks from {group.answers[group.answers.length - 1].awarded} to {group.answers[0].awarded} / {group.marks}</p>
    <p className="similar-question">{group.question}</p>
    <DataTable headers={["Change", "Candidate", "Answer", "Mark now"]} rows={group.answers.map((answer) => [
      <input key="tick" type="checkbox" aria-label={`Set ${answer.candidate} to ${target}`} disabled={answer.awarded === target}
        checked={ticked(answer)} onChange={(event) => setOverrides((current) => ({ ...current, [answer.attemptId]: event.target.checked }))} />,
      answer.candidate,
      <span key="answer" title={answer.answer}>{answer.answer.length > 160 ? answer.answer.slice(0, 160) + "…" : answer.answer}</span>,
      `${answer.awarded} / ${group.marks}`,
    ])} />
    <form className="compact recheck-form" onSubmit={(event) => {
      event.preventDefault();
      void job.run(async () => {
        for (const answer of chosen) {
          const body = { marks: target, feedback: answer.feedback ?? "" };
          await (published
            ? request(`/api/exams/${examId}/results/regrade`, "POST", { ...body, attemptId: answer.attemptId, qid: group.questionId, reason })
            : request(`/api/answers/${answer.attemptId}/${group.questionId}/grade`, "PATCH", body));
        }
      }, `${chosen.length} mark${chosen.length === 1 ? "" : "s"} saved.`);
    }}>
      <label>Set ticked answers to<select value={target} onChange={(event) => { setTarget(Number(event.target.value)); setOverrides({}); }}>
        {marks.map((value) => <option key={value} value={value}>{value} / {group.marks}{value === group.usual ? " (most given)" : ""}</option>)}</select></label>
      {published && <label>Regrade reason<input required minLength={3} value={reason} onChange={(event) => setReason(event.target.value)} /></label>}
      <button className="primary" disabled={job.busy || !chosen.length}>Set {chosen.length} mark{chosen.length === 1 ? "" : "s"} to {target}</button>
      <button type="button" className="secondary" onClick={onHide}>These marks are right</button>
    </form>
    <Feedback error={job.error} note={job.note} />
  </article>;
}

export function MarkRechecks({ examId, onChanged }: { examId: string; onChanged: () => Promise<void> }) {
  const rechecks = useResource<Rechecks>(`/api/exams/${examId}/analytics/recheck`);
  const [hidden, setHidden] = useState<string[]>([]);
  const data = rechecks.data;
  const refresh = async () => { await Promise.all([rechecks.reload(), onChanged()]); };
  const key = (group: Group) => `${group.questionId}:${group.answers.map(({ attemptId }) => attemptId).sort().join(",")}`;
  const shown = data?.groups.filter((group) => !hidden.includes(key(group))) ?? [];
  return <details className="panel rechecks" open={Boolean(shown.length)}>
    <summary><h3 id="recheck-heading">Recheck: similar answers, different marks{data ? ` (${shown.length})` : ""}</h3></summary>
    <p className="muted">Groups of written answers that say nearly the same thing but were given marks a quarter or more of the question apart.
      Read the group, pick the right mark and tick the answers to change (raises start ticked, lowers do not). Nothing changes until you save.</p>
    <Feedback error={rechecks.error} pending={rechecks.pending} />
    {data && (!data.writtenQuestions ? <p className="empty">This exam has no written questions.</p>
      : !shown.length ? <p className="empty">Marks look consistent across {data.gradedAnswers} graded written answers.</p>
        : <div aria-live="polite">{shown.map((group) => <GroupCard key={key(group)} examId={examId} group={group} published={data.published}
          onDone={refresh} onHide={() => setHidden((list) => [...list, key(group)])} />)}
        {data.more > 0 && <p className="muted">{data.more} more groups are not shown. Start with these.</p>}</div>)}
  </details>;
}
