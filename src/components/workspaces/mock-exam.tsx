"use client";

import { useEffect, useRef, useState } from "react";
import { Feedback } from "./common";
import { request, useAction } from "./client";

/**
 * Personal exam simulator (feature #9): a timed mock exam in the pattern of the teacher's newest released paper, drawn from
 * released questions on the syllabus and leaning on the candidate's weak topics. Checked here, in the browser, when the
 * candidate finishes: every answer shown was already released. Nothing is sent, marked or stored on the server.
 */
type Option = { id: string; text: string; isCorrect?: boolean };
type Question = { id: string; paper: string; topic: string; type: "single" | "multi" | "written"; text: string; marks: number; options: Option[];
  rubric?: { criteria: Array<{ label: string; points: number; guidance?: string }>; modelAnswer: string | null }; reason: string };
type Weak = { topic: string; percent: number; marks: number };
type Mock = { course: { id: string; code: string; title: string }; weak: Weak[] } & ({ ready: false; reason: string } | {
  ready: true; pattern: { title: string; questions: number; totalMarks: number; durationMin: number }; durationMin: number; totalMarks: number;
  offSyllabus: number; questions: Question[] });
type Last = { at: string; earned: number; objective: number; written: number };

const lastKey = (courseId: string) => `fairmark:mock:${courseId}`;
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((value) => b.includes(value));
function readLast(courseId: string): Last | undefined {
  try { const saved = typeof localStorage === "undefined" ? null : localStorage.getItem(lastKey(courseId)); return saved ? JSON.parse(saved) as Last : undefined; }
  catch { return undefined; }
}
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

export function MockExam({ courseId }: { courseId: string }) {
  const [mock, setMock] = useState<Mock>();
  const [phase, setPhase] = useState<"plan" | "running" | "done">("plan");
  const [chosen, setChosen] = useState<Record<string, string[]>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [left, setLeft] = useState(0);
  const [last, setLast] = useState<Last | undefined>(() => readLast(courseId));
  const job = useAction();
  const top = useRef<HTMLHeadingElement>(null);


  const ready = mock?.ready ? mock : undefined;
  const objective = ready?.questions.filter((question) => question.type !== "written") ?? [];
  const earned = objective.filter((question) => sameSet(chosen[question.id] ?? [], question.options.filter((option) => option.isCorrect).map((option) => option.id)))
    .reduce((sum, question) => sum + question.marks, 0);
  const objectiveMarks = objective.reduce((sum, question) => sum + question.marks, 0);

  function finish() {
    if (!ready) return;
    setPhase("done");
    const result = { at: new Date().toISOString(), earned, objective: objectiveMarks, written: ready.totalMarks - objectiveMarks };
    setLast(result);
    try { localStorage.setItem(lastKey(courseId), JSON.stringify(result)); } catch { /* private mode */ }
    window.setTimeout(() => top.current?.focus(), 0);
  }

  const finishRef = useRef(finish);
  useEffect(() => { finishRef.current = finish; });
  useEffect(() => {
    if (phase !== "running") return;
    const deadline = Date.now() + left * 1000;
    const timer = window.setInterval(() => {
      const remaining = Math.max(0, Math.round((deadline - Date.now()) / 1000));
      setLeft(remaining);
      if (remaining === 0) finishRef.current();
    }, 1000);
    return () => window.clearInterval(timer);
  }, [phase]); // eslint-disable-line react-hooks/exhaustive-deps -- the deadline is fixed when the mock starts

  async function build() {
    const next = await job.run(async () => (await request<Mock>(`/api/candidate/courses/${courseId}/mock-exam`)).data, "");
    if (next) { setMock(next); setPhase("plan"); setChosen({}); setDrafts({}); }
  }

  return <section className="panel mock-exam" aria-labelledby="mock-heading">
    <h2 id="mock-heading" ref={top} tabIndex={-1}>Mock exam</h2>
    {phase === "plan" && <>
      <p className="muted">A timed practice paper made for you: the pattern of your teacher&apos;s latest released paper, questions from past papers
        on your syllabus, and more questions on the topics where your marks were lowest. It is checked on this device when you finish; nothing is
        sent to your teacher or marked.</p>
      {last && <p className="muted">Your last mock: {last.earned} of {last.objective} multiple-choice marks{last.written ? `, plus ${last.written} written marks to check yourself` : ""}
        {" "}({new Date(last.at).toLocaleDateString()}).</p>}
      <div className="actions"><button className={mock ? "ghost" : "primary"} disabled={job.busy} onClick={() => void build()}>
        {job.busy ? "Building…" : mock ? "Build a different mock" : "Build my mock exam"}</button></div>
      <Feedback error={job.error} />
      {mock && !mock.ready && <p className="empty">{mock.reason}</p>}
      {ready && <div className="mock-plan">
        <ul className="practice-topics">
          <li><span>Pattern</span><span>{ready.pattern.title} ({ready.pattern.questions} questions, {ready.pattern.durationMin} min)</span></li>
          <li><span>Your mock</span><span>{ready.questions.length} questions · {ready.totalMarks} marks · {ready.durationMin} min</span></li>
          <li><span>Weak areas</span><span>{ready.weak.length ? ready.weak.map((row) => `${row.topic} (${row.percent}%)`).join(", ") : "None yet: no low marks on record"}</span></li>
        </ul>
        {ready.offSyllabus > 0 && <p className="muted">{ready.offSyllabus} released question{ready.offSyllabus === 1 ? " is" : "s are"} on topics outside the weekly plan and left out.</p>}
        <div className="actions"><button className="primary" onClick={() => { setLeft(ready.durationMin * 60); setPhase("running"); window.setTimeout(() => top.current?.focus(), 0); }}>
          Start the {ready.durationMin}-minute mock</button></div>
      </div>}
    </>}

    {ready && phase !== "plan" && <>
      {phase === "running" ? <p className="mock-timer" role="timer" aria-live={left === 300 || left === 60 ? "assertive" : "off"}>
        Time left: <strong>{clock(left)}</strong>{left <= 60 && " · last minute"}</p>
        : <div className="practice-summary" role="status">
          <p className="practice-score"><strong>{earned} of {objectiveMarks}</strong> multiple-choice marks.
            {ready.totalMarks > objectiveMarks && ` Check your ${ready.totalMarks - objectiveMarks} written marks against the model answers below.`}</p>
          <ul className="practice-topics">{[...new Set(objective.map((question) => question.topic))].map((topic) => {
            const items = objective.filter((question) => question.topic === topic);
            const got = items.filter((question) => sameSet(chosen[question.id] ?? [], question.options.filter((option) => option.isCorrect).map((option) => option.id))).length;
            return <li key={topic}><span>{topic}</span><span>{got} / {items.length}</span></li>;
          })}</ul>
          <div className="actions"><button className="primary" onClick={() => void build()}>Build another mock</button></div>
        </div>}
      <ol className="mock-questions">{ready.questions.map((question, index) => {
        const answer = chosen[question.id] ?? [];
        const right = question.options.filter((option) => option.isCorrect).map((option) => option.id);
        return <li key={question.id} className="practice-question">
          <div className="practice-meta"><span>Question {index + 1} · {question.marks} mark{question.marks === 1 ? "" : "s"}</span><span className="pill">{question.topic}</span>
            {phase === "done" && <span className="muted">{question.reason} · from {question.paper}</span>}</div>
          <h3 className="practice-text">{question.text}</h3>
          {question.type !== "written" ? <fieldset className="practice-options" disabled={phase === "done"}>
            <legend className="muted">{question.type === "multi" ? "Select all that apply." : "Choose one."}</legend>
            {question.options.map((option) => {
              const state = phase !== "done" ? undefined : option.isCorrect ? "right" : answer.includes(option.id) ? "wrong" : undefined;
              return <label key={option.id} className="practice-option" data-state={state}>
                <input type={question.type === "multi" ? "checkbox" : "radio"} name={`mock-${question.id}`} checked={answer.includes(option.id)}
                  onChange={(event) => setChosen((all) => ({ ...all, [question.id]: question.type === "multi"
                    ? (event.target.checked ? [...answer, option.id] : answer.filter((id) => id !== option.id)) : [option.id] }))} />
                <span>{option.text}</span>
                {state === "right" && <span className="paper-key">Right answer</span>}{state === "wrong" && <span className="practice-wrong">Your choice</span>}
              </label>;
            })}
            {phase === "done" && <p className="practice-verdict">{sameSet(answer, right) ? "Right." : answer.length ? "Not quite." : "Not answered."}</p>}
          </fieldset> : <div>
            <label htmlFor={`mock-draft-${question.id}`}>Your answer <span className="muted">(stays on this device)</span></label>
            <textarea id={`mock-draft-${question.id}`} rows={5} value={drafts[question.id] ?? ""} disabled={phase === "done"}
              onChange={(event) => setDrafts((all) => ({ ...all, [question.id]: event.target.value }))} />
            {phase === "done" && question.rubric && <div className="practice-model">
              {question.rubric.modelAnswer && <p><strong>Model answer:</strong> {question.rubric.modelAnswer}</p>}
              <ul>{question.rubric.criteria.map((criterion) => <li key={criterion.label}>{criterion.label} ({criterion.points}){criterion.guidance ? ` · ${criterion.guidance}` : ""}</li>)}</ul>
            </div>}
          </div>}
        </li>;
      })}</ol>
      {phase === "running" && <div className="actions"><button className="primary" onClick={finish}>Finish and check</button>
        <button className="ghost" onClick={() => setPhase("plan")}>Stop without checking</button></div>}
    </>}
  </section>;
}
