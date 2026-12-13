"use client";

import Link from "next/link";
import { useState } from "react";
import { Feedback, Heading } from "./common";
import { request, useAction, useResource } from "./client";

/** Learning coach (PRD §24.13): "Explain this mark" and "Try another question" on a published result. */
type Step = { kind: "marks" | "feedback" | "source" | "explanation"; label: string };
type Explanation = { criterion: string | null; text: string; keyIdea: string; steps: Step[]; source: "live_ai" | "demo_replay" | "marked_result"; createdAt: string };
type Option = { id: string; text: string; isCorrect?: boolean; why?: string };
type Practice = { id: string; criterion: string | null; question: string; source: "live_ai" | "demo_replay"; choice: string | null;
  correct: boolean | null; feedback: string | null; options: Option[] };
type Criterion = { key: string; label: string; points: number; max: number };
type CoachQuestion = { position: number; type: string; text: string; marks: number; awarded: number | null; missed: boolean; feedback: string | null;
  answer: string; criteria: Criterion[] | null; source: { name: string; label: string; passage: string } | null; demo: boolean;
  explanations: Explanation[]; practice: Practice[] };
type Coach = { examTitle: string; ai: boolean; available: boolean; reason: string | null; score: number | null; questions: CoachQuestion[] };

const sourceLabel = { live_ai: "Live AI", demo_replay: "Demo replay", marked_result: "From your marked result" } as const;

export function CoachPanel({ attemptId }: { attemptId?: string }) {
  const coach = useResource<Coach>(attemptId ? `/api/attempts/${attemptId}/coach` : null);
  const [state, setState] = useState<Coach>();
  const data = state ?? coach.data;
  if (!attemptId) return <Heading title="Learning coach unavailable" note="Open the coach from My results." />;
  const missed = data?.questions.filter((question) => question.missed) ?? [];
  return <><Heading title={data ? `Learning coach · ${data.examTitle}` : "Learning coach"}
    note="Understand the marks you lost and practise the idea with a fresh question. Practice never changes your mark."
    action={<Link href="/candidate/results" className="button">My results</Link>} />
    <Feedback error={coach.error} pending={coach.pending} />
    {data && (!data.available ? <section className="panel"><p className="empty">{data.reason}</p></section>
      : !missed.length ? <section className="panel"><p className="empty">You earned every mark on this exam, so there is nothing to explain. Well done!</p></section>
        : <div className="stack coach">{missed.map((question) =>
          <CoachQuestionCard key={question.position} attemptId={attemptId} question={question} ai={data.ai} onChange={setState} />)}</div>)}
  </>;
}

function CoachQuestionCard({ attemptId, question, ai, onChange }: { attemptId: string; question: CoachQuestion; ai: boolean; onChange: (next: Coach) => void }) {
  const job = useAction();
  const [working, setWorking] = useState("");
  const latest = question.explanations.at(-1);
  const open = question.practice.find((row) => row.choice === null);
  const call = (path: string, body: unknown, label: string) => {
    setWorking(label);
    void job.run(async () => { onChange((await request<Coach>(`/api/attempts/${attemptId}/coach/${path}`, "POST", body)).data); }, "")
      .finally(() => setWorking(""));
  };
  const explain = (criterion?: string) => call("explain", { position: question.position, ...(criterion ? { criterion } : {}) }, "Preparing your explanation…");
  const practise = () => call("practice", { position: question.position, ...(latest?.criterion ? { criterion: latest.criterion } : {}) }, "Preparing a new question…");
  const explained = (criterion: string | null) => question.explanations.find((row) => row.criterion === criterion);
  const canPractise = question.demo || ai;
  return <section className="panel coach-card" id={`q${question.position}`} aria-labelledby={`coach-q${question.position}`}>
    <div className="section-row"><h2 id={`coach-q${question.position}`}>Question {question.position}</h2>
      <span className="pill">{question.awarded ?? 0} / {question.marks} marks</span></div>
    <p className="viva-exam-question">{question.text}</p>
    <p className="grading-label">{question.type === "written" ? "Your answer" : "Your choice"}</p>
    <p className="grading-answer">{question.answer || "No answer"}</p>
    {question.feedback && <><p className="grading-label">Your examiner&apos;s feedback</p><p>{question.feedback}</p></>}

    {question.criteria ? <><p className="grading-label">How this answer was marked</p>
      <ul className="coach-criteria">{question.criteria.map((row) => <li key={row.key} data-missed={row.points < row.max || undefined}>
        <span>{row.label}</span><strong>{row.points} / {row.max}</strong>
        {row.points < row.max && !explained(row.key) && <button disabled={job.busy} onClick={() => explain(row.key)}>Explain this mark</button>}
      </li>)}</ul></>
      : !explained(null) && <div className="actions"><button className="primary" disabled={job.busy} onClick={() => explain()}>Explain this mark</button></div>}

    {question.explanations.map((row) => <ExplanationView key={row.criterion ?? ""} explanation={row} question={question} />)}

    <div className="coach-practice" aria-live="polite">
      {question.practice.filter((row) => row.choice !== null).map((row, index) => <PracticeView key={row.id} practice={row} index={index + 1} />)}
      {open && <PracticeForm key={open.id} attemptId={attemptId} practice={open} index={question.practice.length} onChange={onChange} />}
      {!open && (canPractise
        ? <div className="actions"><button className={latest ? "primary" : undefined} disabled={job.busy} onClick={practise}>
          {question.practice.length ? "Try another question" : "Try a practice question"}</button></div>
        : <p className="muted">Practice questions need the AI service, which this server does not have. Re-read the passage and your feedback instead.</p>)}
    </div>
    {working && <p className="muted" role="status">{working}</p>}
    <Feedback error={job.error} />
  </section>;
}

function ExplanationView({ explanation, question }: { explanation: Explanation; question: CoachQuestion }) {
  const criterion = question.criteria?.find((row) => row.key === explanation.criterion);
  return <article className="coach-explanation" aria-label={criterion ? `Explanation for ${criterion.label}` : "Explanation"}>
    <div className="copilot-head"><h3>{criterion ? `Why you lost marks on “${criterion.label}”` : "Why you lost marks"}</h3>
      <span className="pill" data-source={explanation.source}>{sourceLabel[explanation.source]}</span></div>
    <ol className="coach-steps">{explanation.steps.map((step) => <li key={step.label}>{step.label}</li>)}</ol>
    <p>{explanation.text}</p>
    {explanation.keyIdea && <p className="coach-idea"><strong>The idea to practise:</strong> {explanation.keyIdea}</p>}
    {question.source && <blockquote className="coach-source"><p>{question.source.passage}</p>
      <footer>{question.source.name}, {question.source.label}</footer></blockquote>}
  </article>;
}

function PracticeForm({ attemptId, practice, index, onChange }: { attemptId: string; practice: Practice; index: number; onChange: (next: Coach) => void }) {
  const job = useAction();
  const [choice, setChoice] = useState("");
  return <form className="coach-question" onSubmit={(event) => {
    event.preventDefault();
    void job.run(async () => { onChange((await request<Coach>(`/api/attempts/${attemptId}/coach/practice/${practice.id}`, "POST", { choice })).data); }, "");
  }}><fieldset disabled={job.busy}>
    <legend><span className="viva-tag">Practice {index} · {sourceLabel[practice.source]}</span>{practice.question}</legend>
    {practice.options.map((option) => <label key={option.id} className="coach-option">
      <input type="radio" name={`practice-${practice.id}`} value={option.id} checked={choice === option.id} onChange={() => setChoice(option.id)} /> {option.text}</label>)}
    <div className="actions"><button className="primary" disabled={!choice}>{job.busy ? "Checking…" : "Check my answer"}</button></div>
  </fieldset><Feedback error={job.error} /></form>;
}

function PracticeView({ practice, index }: { practice: Practice; index: number }) {
  return <article className="coach-question" data-correct={practice.correct ? "yes" : "no"}>
    <p className="viva-q"><span className="viva-tag">Practice {index} · {sourceLabel[practice.source]}</span>{practice.question}</p>
    <p className="coach-verdict" role="status">{practice.correct ? "Right! " : "Not quite. "}{practice.feedback}</p>
    <ul className="coach-review">{practice.options.map((option) => <li key={option.id} data-chosen={option.id === practice.choice || undefined}
      data-correct={option.isCorrect || undefined}>
      <strong>{option.text}</strong>{option.isCorrect ? " (right answer)" : ""}{option.id === practice.choice ? " · your choice" : ""}
      <small>{option.why}</small></li>)}</ul>
  </article>;
}

// ── Examiner ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export type ExamCoach = { ready: boolean; enabled: boolean; ai: boolean; published: boolean;
  usage: { explanations: number; practice: number; answered: number; correct: number } };

export function CoachSwitch({ examId, coach, reload }: { examId: string; coach?: ExamCoach; reload: () => Promise<void> }) {
  const job = useAction(reload);
  if (!coach?.ready) return null;
  return <div className="copilot-switch">
    <label><input type="checkbox" checked={coach.enabled} disabled={job.busy}
      onChange={(event) => void job.run(() => request(`/api/exams/${examId}/coach`, "PUT", { enabled: event.target.checked }),
        event.target.checked ? "Learning coach is on for this exam." : "Learning coach is off.")} /> Learning coach on published results</label>
    <p className="muted">Once results are published, candidates can ask why they lost marks on a question and practise with new questions.
      The coach uses only their released marks, your approved feedback and the lecture passage; it never shows the answer key and never changes a mark.
      {coach.ai ? " Explanations and practice questions come from Groq's free AI (name removed)." : " This server has no AI key: candidates see their marked result and passage, and practice works only on the demo exam."}</p>
    {coach.enabled && <p className="muted">So far: {coach.usage.explanations} explanations opened · {coach.usage.answered} of {coach.usage.practice} practice questions answered
      ({coach.usage.correct} right).</p>}
    <Feedback error={job.error} note={job.note} />
  </div>;
}
