"use client";

import { Fragment, useState } from "react";
import { Feedback, formatDate } from "./common";
import { request, useAction } from "./client";

/** Grading copilot (PRD §24.9): marking criteria, AI marking suggestions and the examiner's decision, beside one written answer. */
type Criterion = { id: string; label: string; points: number; guidance: string };
export type Rubric = { id: string; version: number; criteria: Criterion[]; modelAnswer: string; total: number };
type Evidence = { start: number; end: number; text: string };
export type Suggestion = {
  id: string; attemptId: string; questionId: string; rubricId: string; source: "live_ai" | "demo_replay"; model: string | null;
  criteria: Array<{ criterionId: string; label: string; max: number; points: number; reason: string; evidence: Evidence[] }>;
  flags: string[]; feedback: string; status: "draft" | "needs_review" | "approved"; createdAt: string; total: number; stale: boolean;
  final: Array<{ criterionId: string; points: number }> | null; reviewNote: string | null; decider: string | null; decidedAt: string | null;
};
export type Copilot = { ready: boolean; enabled: boolean; liveAvailable: boolean; rubrics: Record<string, Rubric>; suggestions: Suggestion[] };

export function CopilotSwitch({ examId, copilot, reload }: { examId: string; copilot?: Copilot; reload: () => Promise<void> }) {
  const job = useAction(reload);
  if (!copilot) return null;
  if (!copilot.ready) return <p className="notice">Marking criteria and AI suggestions need a database update. Ask the admin to run the latest migration.</p>;
  return <div className="copilot-switch">
    <label><input type="checkbox" checked={copilot.enabled} disabled={job.busy}
      onChange={(event) => void job.run(() => request(`/api/exams/${examId}/copilot/settings`, "PUT", { gradingEnabled: event.target.checked }),
        event.target.checked ? "AI marking suggestions are on for this exam." : "AI marking suggestions are off.")} /> AI marking suggestions for this exam</label>
    <p className="muted">When on, a written answer is sent to Groq&apos;s free AI service only when you press Suggest marks, with the candidate&apos;s name, emails and
      phone numbers removed. A suggestion is a draft: no mark changes until you approve it.{!copilot.liveAvailable && " This server has no AI key, so only the demo answers can be replayed."}</p>
    <Feedback error={job.error} note={job.note} />
  </div>;
}

function RubricEditor({ examId, qid, marks, rubric, done }: { examId: string; qid: string; marks: number; rubric?: Rubric; done: () => Promise<void> }) {
  const [rows, setRows] = useState<Array<Omit<Criterion, "id"> & { id?: string }>>(rubric?.criteria ?? [{ label: "", points: marks, guidance: "" }]);
  const [modelAnswer, setModelAnswer] = useState(rubric?.modelAnswer ?? "");
  const job = useAction(done);
  const total = Math.round(rows.reduce((sum, row) => sum + (Number(row.points) || 0), 0) * 100) / 100;
  const set = (index: number, patch: Partial<Criterion>) => setRows((all) => all.map((row, i) => i === index ? { ...row, ...patch } : row));
  return <form className="rubric-editor" onSubmit={(event) => {
    event.preventDefault();
    void job.run(() => request(`/api/exams/${examId}/copilot/rubrics/${qid}`, "PUT", { criteria: rows.map((row) => ({ ...row, points: Number(row.points) })), modelAnswer }),
      "Marking criteria saved.");
  }}>
    <h4>Marking criteria{rubric && ` · version ${rubric.version}`}</h4>
    {rows.map((row, index) => <fieldset key={index} className="rubric-row"><legend className="sr-only">Criterion {index + 1}</legend>
      <label>Criterion {index + 1}<input required minLength={3} maxLength={200} value={row.label} onChange={(event) => set(index, { label: event.target.value })} /></label>
      <label>Points<input required type="number" min={0.25} step={0.25} max={marks} value={row.points} onChange={(event) => set(index, { points: Number(event.target.value) })} /></label>
      <label className="rubric-guidance">Guidance for markers<input maxLength={1000} value={row.guidance} onChange={(event) => set(index, { guidance: event.target.value })} /></label>
      {rows.length > 1 && <button type="button" className="link" onClick={() => setRows((all) => all.filter((_, i) => i !== index))}>Remove</button>}
    </fieldset>)}
    {rows.length < 8 && <button type="button" onClick={() => setRows((all) => [...all, { label: "", points: 1, guidance: "" }])}>Add criterion</button>}
    <label>Model answer (optional)<textarea rows={3} maxLength={4000} value={modelAnswer} onChange={(event) => setModelAnswer(event.target.value)} /></label>
    <p className={total === marks ? "muted" : "warning-text"} aria-live="polite">Criteria total {total} of {marks} marks{total !== marks && " — they must add up exactly"}.</p>
    <p className="muted">Saving makes a new version; suggestions made with an older version are marked out of date.</p>
    <button className="primary" disabled={job.busy || total !== marks}>Save criteria</button>
    <Feedback error={job.error} note={job.note} />
  </form>;
}

/** The answer with the chosen criterion's quoted evidence marked. */
function HighlightedAnswer({ text, spans }: { text: string; spans: Evidence[] }) {
  const sorted = [...spans].sort((a, b) => a.start - b.start).filter((span, i, all) => i === 0 || span.start >= all[i - 1].end);
  const parts = [];
  let at = 0;
  for (const span of sorted) {
    if (span.start > at) parts.push(<Fragment key={"t" + at}>{text.slice(at, span.start)}</Fragment>);
    parts.push(<mark key={"m" + span.start}>{text.slice(span.start, span.end)}</mark>);
    at = span.end;
  }
  parts.push(<Fragment key="end">{text.slice(at)}</Fragment>);
  return <blockquote className="copilot-answer" aria-label="Candidate answer">{parts}</blockquote>;
}

const sourceLabel = (suggestion: Suggestion) => suggestion.source === "live_ai" ? `Live AI${suggestion.model ? " · " + suggestion.model : ""}` : "Demo replay";

export function CopilotBox({ examId, attemptId, qid, marks, answer, published, copilot, reload }: {
  examId: string; attemptId: string; qid: string; marks: number; answer: string; published: boolean; copilot: Copilot; reload: () => Promise<void>;
}) {
  const rubric = copilot.rubrics[qid];
  const suggestion = copilot.suggestions.find((item) => item.attemptId === attemptId && item.questionId === qid);
  const [editingRubric, setEditingRubric] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [editing, setEditing] = useState(false);
  const [points, setPoints] = useState<Record<string, number>>({});
  const [feedback, setFeedback] = useState<string>();
  const [reviewing, setReviewing] = useState(false);
  const job = useAction(reload);
  const api = `/api/exams/${examId}/copilot`;
  const decided = suggestion?.status === "approved";
  const valueOf = (row: Suggestion["criteria"][number]) => points[row.criterionId] ?? (decided ? suggestion?.final?.find((item) => item.criterionId === row.criterionId)?.points : undefined) ?? row.points;
  const chosen = suggestion?.criteria.find((row) => row.criterionId === selected);
  const total = suggestion ? Math.round(suggestion.criteria.reduce((sum, row) => sum + valueOf(row), 0) * 100) / 100 : 0;
  const reset = () => { setPoints({}); setFeedback(undefined); setEditing(false); setReviewing(false); setSelected(undefined); };

  if (editingRubric) {
    return <div className="copilot"><RubricEditor examId={examId} qid={qid} marks={marks} rubric={rubric} done={async () => { setEditingRubric(false); await reload(); }} />
      <button type="button" className="link" onClick={() => setEditingRubric(false)}>Cancel</button></div>;
  }
  return <div className="copilot">
    <div className="copilot-head">
      <h4>Grading copilot</h4>
      {rubric ? <button type="button" className="link" onClick={() => setEditingRubric(true)}>Edit criteria (v{rubric.version})</button>
        : <button type="button" onClick={() => setEditingRubric(true)}>Add marking criteria</button>}
      <button type="button" className="primary" disabled={!rubric || job.busy}
        onClick={() => void job.run(async () => { reset(); await request(api + "/suggestions", "POST", { attemptId, qid }); }, "Suggestion ready. Check it before approving.")}>
        {job.busy ? "Working…" : suggestion ? "Suggest again" : "Suggest marks"}</button>
    </div>
    {!rubric && <p className="muted">Add marking criteria first: suggestions are made criterion by criterion.</p>}
    <Feedback error={job.error} note={job.note} />
    {suggestion && <section className="copilot-suggestion" aria-label="Marking suggestion">
      <p className="copilot-meta"><span className="copilot-source" data-source={suggestion.source}>{sourceLabel(suggestion)}</span>
        <span className="pill" data-status={suggestion.status}>{suggestion.status === "needs_review" ? "Needs review" : suggestion.status === "approved" ? "Approved" : "Draft"}</span>
        <span>Suggested {suggestion.total} / {marks}</span></p>
      {suggestion.stale && !decided && <p className="warning-text" role="alert">The marking criteria changed after this suggestion. Ask for a new one before approving.</p>}
      {suggestion.flags.length > 0 && <ul className="copilot-flags">{suggestion.flags.map((flag) => <li key={flag}>{flag}</li>)}</ul>}
      {suggestion.reviewNote && suggestion.status === "needs_review" && <p className="muted">Review note: {suggestion.reviewNote}</p>}
      <p className="grading-label">Evidence in the student&apos;s answer</p>
      <HighlightedAnswer text={answer} spans={chosen?.evidence ?? []} />
      <p className="muted" id={`hint-${suggestion.id}`}>Choose a criterion to mark its evidence in the answer.</p>
      <ol className="copilot-criteria" aria-describedby={`hint-${suggestion.id}`}>{suggestion.criteria.map((row) => <li key={row.criterionId}>
        <button type="button" aria-pressed={selected === row.criterionId} onClick={() => setSelected(selected === row.criterionId ? undefined : row.criterionId)}>
          <span className="copilot-criterion-label">{row.label}</span>
          <strong className="copilot-points">{valueOf(row)} / {row.max}</strong>
          <span className="copilot-reason">{row.reason}</span>
          {row.evidence.length ? <span className="copilot-evidence">{row.evidence.map((item) => <q key={item.start}>{item.text}</q>)}</span>
            : <span className="copilot-evidence muted">No quoted evidence</span>}
        </button>
        {editing && <label className="copilot-edit">Points for “{row.label}”<input type="number" min={0} max={row.max} step={0.25} value={valueOf(row)}
          onChange={(event) => setPoints((all) => ({ ...all, [row.criterionId]: Math.min(row.max, Math.max(0, Number(event.target.value))) }))} /></label>}
      </li>)}</ol>
      {decided ? <p className="copilot-decision" role="status">Approved {total} / {marks} by {suggestion.decider ?? "an examiner"}{suggestion.decidedAt && ` on ${formatDate(suggestion.decidedAt)}`}
        {suggestion.final?.some((item) => item.points !== suggestion.criteria.find((row) => row.criterionId === item.criterionId)?.points) ? " · edited from the suggestion" : " · as suggested"}.
        The decision is in the audit log.</p>
        : <form className="copilot-actions" onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          void job.run(async () => {
            await request(`${api}/suggestions/${suggestion.id}/approve`, "POST", {
              criteria: suggestion.criteria.map((row) => ({ criterionId: row.criterionId, points: valueOf(row) })),
              feedback: feedback ?? suggestion.feedback, ...(published && { reason: String(form.get("reason") ?? "") }) });
            reset();
          }, `Approved ${total} / ${marks}.`);
        }}>
          <label>Feedback to the candidate<textarea rows={3} maxLength={2000} value={feedback ?? suggestion.feedback} onChange={(event) => setFeedback(event.target.value)} /></label>
          {published && <label>Regrade reason<input name="reason" required minLength={3} /></label>}
          <div className="actions">
            <button type="button" disabled={job.busy} onClick={() => setReviewing((open) => !open)}>Needs review</button>
            <button type="button" aria-pressed={editing} disabled={job.busy} onClick={() => setEditing((open) => !open)}>{editing ? "Done editing" : "Edit"}</button>
            <button className="primary" disabled={job.busy || suggestion.stale}>Approve {total} / {marks}</button>
          </div>
        </form>}
      {reviewing && !decided && <form className="compact" onSubmit={(event) => {
        event.preventDefault();
        const note = String(new FormData(event.currentTarget).get("note") ?? "");
        void job.run(async () => { await request(`${api}/suggestions/${suggestion.id}/review`, "POST", { note }); setReviewing(false); }, "Marked as needing review.");
      }}><label>What needs checking?<input name="note" required minLength={3} maxLength={1000} /></label><button disabled={job.busy}>Save note</button></form>}
    </section>}
  </div>;
}
