"use client";

import { useState } from "react";
import { Feedback, formatDate } from "./common";
import { request, useAction, useResource } from "./client";

/** Examiner tools (PRD §24.14): the integrity briefing on an attempt's timeline, and class insights in analytics. */

type Claim = { kind: "observation" | "possibility"; text: string; originalText: string; eventIds: string[] };
type LogEvent = { id: string; ref: string; type: string; label: string; elapsed: string; question: number | null };
type Briefing = {
  ready: boolean; ai: boolean; canEdit: boolean; events: LogEvent[]; context: string[];
  briefing: null | { claims: Claim[]; source: "live_ai" | "demo_replay" | "event_log"; note: string | null; createdAt: string;
    reviewer: string | null; reviewedAt: string | null; stale: boolean };
};
const briefingSource = { live_ai: "Live AI", demo_replay: "Demo replay", event_log: "From the event log" } as const;

/** Scrolls to an event in the timeline below, opening its incident, and briefly highlights it. */
function openEvent(id: string) {
  const element = document.getElementById(`event-${id}`);
  if (!element) return false;
  element.closest("details")?.setAttribute("open", "");
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  element.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
  element.focus({ preventScroll: true });
  element.classList.remove("event-flash");
  void element.offsetWidth;
  element.classList.add("event-flash");
  return true;
}

export function IntegrityBriefing({ attemptId, readOnly }: { attemptId: string; readOnly: boolean }) {
  const resource = useResource<Briefing>(`/api/attempts/${attemptId}/briefing`);
  const [state, setState] = useState<Briefing>();
  const data = state ?? resource.data;
  const job = useAction();
  const [editing, setEditing] = useState(false);
  const [missing, setMissing] = useState("");
  if (!data) return <Feedback error={resource.error} />;
  if (!data.ready || !data.events.length) return null;
  const byId = new Map(data.events.map((event) => [event.id, event]));
  const brief = data.briefing;
  const draft = () => void job.run(async () => {
    setState((await request<Briefing>(`/api/attempts/${attemptId}/briefing`, "POST")).data);
    setEditing(false);
  }, "");
  const cite = (claim: Claim) => <span className="cite-list">{claim.eventIds.map((id) => {
    const event = byId.get(id);
    return <button key={id} type="button" className="cite" aria-label={event ? `Open event ${event.ref}: ${event.label} at ${event.elapsed}` : "Open event"}
      title={event ? `${event.label} · ${event.elapsed}${event.question ? ` · Q${event.question}` : ""}` : undefined}
      onClick={() => setMissing(openEvent(id) ? "" : `Event ${event?.ref ?? ""} is not in the timeline below.`)}>{event?.ref ?? "event"}</button>;
  })}</span>;
  const canEdit = data.canEdit && !readOnly;
  return <section className="briefing" aria-labelledby={`briefing-${attemptId}`}>
    <div className="copilot-head"><h3 id={`briefing-${attemptId}`}>Integrity briefing</h3>
      {brief && <span className="pill" data-source={brief.source}>{briefingSource[brief.source]}</span>}</div>
    <p className="muted">A summary of what was logged, with each point linked to its event. It is not a ruling: review each incident below.</p>
    {!brief ? (canEdit ? <button className="primary" disabled={job.busy} onClick={draft}>{job.busy ? "Reading the log…" : "Prepare integrity briefing"}</button>
      : <p className="empty">No briefing has been prepared for this attempt.</p>)
      : editing ? <BriefingEditor attemptId={attemptId} brief={brief} onSaved={(next) => { setState(next); setEditing(false); }} onCancel={() => setEditing(false)} />
        : <>
          {brief.stale && <p className="warning-text" role="status">New events were logged after this briefing.{" "}
            {canEdit && <button type="button" className="link" disabled={job.busy} onClick={draft}>Prepare it again</button>}</p>}
          <h4>What was logged</h4>
          <ul className="briefing-claims">{brief.claims.filter((claim) => claim.kind === "observation").map((claim, index) =>
            <li key={index}><span>{claim.text}</span>{cite(claim)}</li>)}</ul>
          {brief.claims.some((claim) => claim.kind === "possibility") && <><h4>Possible explanations <small className="muted">(possibilities, not findings)</small></h4>
            <ul className="briefing-claims possibilities">{brief.claims.filter((claim) => claim.kind === "possibility").map((claim, index) =>
              <li key={index}><span className="viva-tag">Possibility</span><span>{claim.text}</span>{cite(claim)}</li>)}</ul></>}
          {data.context.length > 0 && <><h4>Connection log</h4><ul className="briefing-context">{data.context.map((line) => <li key={line}>{line}</li>)}</ul></>}
          {brief.note && <p className="viva-recorded">Examiner note: {brief.note}</p>}
          <p className="muted"><small>Prepared {formatDate(brief.createdAt)}{brief.reviewedAt && ` · reviewed by ${brief.reviewer ?? "examiner"}, ${formatDate(brief.reviewedAt)}`}</small>
            {canEdit && <>{" "}<button type="button" className="link" onClick={() => setEditing(true)}>Edit wording or add a note</button></>}</p>
        </>}
    {missing && <p className="muted" role="status">{missing}</p>}
    <Feedback error={job.error} />
  </section>;
}

function BriefingEditor({ attemptId, brief, onSaved, onCancel }: { attemptId: string; brief: NonNullable<Briefing["briefing"]>;
  onSaved: (next: Briefing) => void; onCancel: () => void }) {
  const job = useAction();
  return <form className="briefing-edit" onSubmit={(event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void job.run(async () => {
      onSaved((await request<Briefing>(`/api/attempts/${attemptId}/briefing`, "PUT", {
        texts: brief.claims.map((_claim, index) => String(form.get(`claim-${index}`) ?? "")), note: String(form.get("note") ?? "") })).data);
    }, "");
  }}>
    {brief.claims.map((claim, index) => <label key={index}>{claim.kind === "possibility" ? "Possibility" : "Observation"} {index + 1}
      <textarea name={`claim-${index}`} rows={2} required minLength={3} maxLength={400} defaultValue={claim.text} />
      {claim.text !== claim.originalText && <small className="muted">Originally: {claim.originalText}</small>}</label>)}
    <label>Examiner note (optional)<textarea name="note" rows={2} maxLength={1000} defaultValue={brief.note ?? ""} /></label>
    <div className="actions"><button className="primary" disabled={job.busy}>{job.busy ? "Saving…" : "Save briefing"}</button>
      <button type="button" onClick={onCancel} disabled={job.busy}>Cancel</button></div>
    <Feedback error={job.error} />
  </form>;
}

// ── Class insights ───────────────────────────────────────────────────────────────────────────────────────────────────

type Recap = { recap: string; exercise: { question: string; answer: string }; source: "live_ai" | "demo_replay" | "counts_only";
  createdAt: string; editedAt: string | null; stale: boolean };
type Finding = {
  key: string; kind: "wrong_option" | "lost_criterion"; position: number; questionText: string; detail: string; correct: string[];
  count: number; total: number; breakdown: Array<{ label: string; count: number; correct: boolean }>;
  examples: Array<{ student: string; answer: string | null }>; recap: Recap | null;
};
type Insights = { ready: boolean; ai: boolean; cohort: number; minimum: number; notes: string[]; findings: Finding[] };
const recapSource = { live_ai: "Live AI", demo_replay: "Demo replay", counts_only: "Outline from the counts" } as const;

export function ClassInsights({ examId }: { examId: string }) {
  const resource = useResource<Insights>(`/api/exams/${examId}/insights`);
  const [state, setState] = useState<Insights>();
  const data = state ?? resource.data;
  return <section className="panel insights" aria-labelledby="insights-heading">
    <h2 id="insights-heading">Class insights</h2>
    <Feedback error={resource.error} pending={resource.pending} />
    {data && <>
      <p className="muted">Counted by the server from {data.cohort} graded {data.cohort === 1 ? "attempt" : "attempts"}. Students are shown anonymously; nothing here changes a mark.</p>
      {data.cohort < data.minimum ? <p className="empty">Class insights appear once at least {data.minimum} attempts are graded.</p>
        : !data.findings.length ? <p className="empty">No wrong answer or lost criterion was shared by at least a quarter of the class.</p>
          : <ol className="insight-list">{data.findings.map((finding) =>
            <FindingCard key={finding.key} examId={examId} finding={finding} ready={data.ready} onChange={setState} />)}</ol>}
      {data.notes.map((note) => <p key={note} className="muted"><small>{note}</small></p>)}
    </>}
  </section>;
}

function FindingCard({ examId, finding, ready, onChange }: { examId: string; finding: Finding; ready: boolean; onChange: (next: Insights) => void }) {
  const job = useAction();
  const [editing, setEditing] = useState(false);
  const api = `/api/exams/${examId}/insights`;
  const draft = () => void job.run(async () => { onChange((await request<Insights>(api, "POST", { finding: finding.key })).data); }, "");
  const what = finding.kind === "wrong_option" ? <>chose “{finding.detail}”</> : <>lost “{finding.detail}”</>;
  return <li><details>
    <summary><strong className="insight-count">{finding.count} of {finding.total}</strong> {what} on question {finding.position}</summary>
    <div className="insight-body">
      <p className="grading-label">Question {finding.position}</p><p>{finding.questionText}</p>
      <p className="grading-label">{finding.kind === "wrong_option" ? "How the class answered" : "Answers that lost each criterion"}</p>
      <ul className="insight-breakdown">{finding.breakdown.map((row) => <li key={row.label} data-current={row.label === finding.detail || undefined}>
        <span>{row.label}{finding.kind === "wrong_option" && row.correct ? " (right answer)" : ""}</span>
        <strong>{row.count} of {finding.total}</strong></li>)}</ul>
      <p className="grading-label">{finding.kind === "wrong_option" ? "Who chose it" : finding.examples.length < finding.count
        ? `Anonymous examples (${finding.examples.length} of ${finding.count})` : "Anonymous examples"}</p>
      {finding.kind === "wrong_option" ? <p>{finding.examples.map((example) => example.student).join(", ")}</p>
        : <ul className="insight-examples">{finding.examples.map((example) => <li key={example.student}><small>{example.student}</small>
          <blockquote>{example.answer || "No answer"}</blockquote></li>)}</ul>}
      {!finding.recap ? (ready && <button className="primary" disabled={job.busy} onClick={draft}>{job.busy ? "Drafting…" : "Draft a teaching recap"}</button>)
        : editing ? <RecapEditor api={api} finding={finding} onSaved={(next) => { onChange(next); setEditing(false); }} onCancel={() => setEditing(false)} />
          : <article className="insight-recap" aria-label="Teaching recap">
            <div className="copilot-head"><h4>Ten-minute recap</h4><span className="pill" data-source={finding.recap.source}>{recapSource[finding.recap.source]}</span></div>
            {finding.recap.stale && <p className="warning-text" role="status">The counts changed since this was drafted.{" "}
              <button type="button" className="link" disabled={job.busy} onClick={draft}>Draft it again</button></p>}
            <p>{finding.recap.recap}</p>
            <h4>Short exercise</h4><p>{finding.recap.exercise.question}</p>
            <details><summary>Show the answer</summary><p>{finding.recap.exercise.answer}</p></details>
            <p className="muted"><small>{finding.recap.editedAt ? `Edited ${formatDate(finding.recap.editedAt)}` : `Drafted ${formatDate(finding.recap.createdAt)}`}</small>{" "}
              <button type="button" className="link" onClick={() => setEditing(true)}>Edit</button></p>
          </article>}
      <Feedback error={job.error} />
    </div>
  </details></li>;
}

function RecapEditor({ api, finding, onSaved, onCancel }: { api: string; finding: Finding; onSaved: (next: Insights) => void; onCancel: () => void }) {
  const job = useAction();
  return <form className="briefing-edit" onSubmit={(event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void job.run(async () => {
      onSaved((await request<Insights>(api, "PUT", { finding: finding.key, recap: form.get("recap"),
        exercise: { question: form.get("question"), answer: form.get("answer") } })).data);
    }, "");
  }}>
    <label>Recap<textarea name="recap" rows={5} required minLength={20} maxLength={1500} defaultValue={finding.recap?.recap} /></label>
    <label>Exercise<textarea name="question" rows={3} required minLength={10} maxLength={600} defaultValue={finding.recap?.exercise.question} /></label>
    <label>Answer<textarea name="answer" rows={3} required minLength={5} maxLength={800} defaultValue={finding.recap?.exercise.answer} /></label>
    <div className="actions"><button className="primary" disabled={job.busy}>{job.busy ? "Saving…" : "Save recap"}</button>
      <button type="button" onClick={onCancel} disabled={job.busy}>Cancel</button></div>
    <Feedback error={job.error} />
  </form>;
}
