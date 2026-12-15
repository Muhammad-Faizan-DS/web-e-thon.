"use client";

import { useState } from "react";
import { Feedback } from "./common";
import { request, useAction, useResource } from "./client";

/**
 * Personal AI examiner (feature #6): one question at a time on a course topic, harder after a right answer and easier
 * after a wrong one. Questions come from the free AI service when the server has a key, or from a built-in practice set
 * for numeric topics. Practice only: it never touches marks, and options carry no answer until the candidate answers.
 */
type Option = { id: string; text: string; isCorrect?: boolean; why?: string };
type Round = { id: string; topic: string; level: number; question: string; source: "live_ai" | "practice_set"; choice: string | null;
  correct: boolean | null; feedback: string | null; options: Option[]; nextLevel?: number };
type Topic = { topic: string; available: boolean; answered: number; right: number; level: number; highest: number; open: Round | null; last: Round | null };
type Overview = { ai: boolean; startLevel: number; topics: Topic[] };

const LEVEL_NAMES = ["", "Recall", "Understand", "Apply", "Analyse", "Challenge"];
const sourceLabel = { live_ai: "Live AI", practice_set: "Built-in practice set" } as const;

export function AiExaminer({ courseId }: { courseId: string }) {
  const overview = useResource<Overview>(`/api/candidate/courses/${courseId}/examiner`);
  const [topic, setTopic] = useState("");
  const [round, setRound] = useState<Round>();
  const job = useAction(overview.reload);
  const data = overview.data;
  if (data && data.topics.length === 0) return null;

  async function ask(name: string) {
    setTopic(name);
    setRound(undefined);
    const next = await job.run(async () => (await request<Round>(`/api/candidate/courses/${courseId}/examiner`, "POST", { topic: name })).data, "");
    if (next) setRound(next);
  }

  return <section className="panel ai-examiner" aria-labelledby="examiner-heading">
    <h2 id="examiner-heading">Personal AI examiner</h2>
    <p className="muted">Pick a topic and answer one question at a time. A right answer brings a harder question; a wrong one, an easier one.
      This is practice only: it is never seen as an exam and never changes a mark.
      {data && !data.ai ? " This server has no AI key, so only numeric topics have questions (from a built-in practice set)." : ""}</p>
    <Feedback error={overview.error} pending={overview.pending} />
    {data && <ul className="examiner-topics">{data.topics.map((item) => <li key={item.topic} data-active={item.topic === topic || undefined}>
      <div><strong>{item.topic}</strong>
        <span className="muted"> · Level {item.level} ({LEVEL_NAMES[item.level]}){item.answered ? ` · ${item.right} of ${item.answered} right` : ""}
          {item.highest ? ` · best: level ${item.highest}` : ""}</span></div>
      <button className={item.topic === topic ? "primary" : "ghost"} disabled={!item.available || job.busy} onClick={() => void ask(item.topic)}
        title={item.available ? undefined : "Needs the AI service"}>{item.open ? "Continue" : item.answered ? "Next question" : "Ask me a question"}</button>
    </li>)}</ul>}
    <Feedback error={job.error} pending={job.busy} />
    {round && <RoundCard key={round.id} courseId={courseId} round={round} onNext={() => void ask(round.topic)} reload={overview.reload} />}
  </section>;
}

function RoundCard({ courseId, round, onNext, reload }: { courseId: string; round: Round; onNext: () => void; reload: () => Promise<unknown> }) {
  const [current, setCurrent] = useState(round);
  const [choice, setChoice] = useState(round.choice ?? "");
  const job = useAction(reload);
  const answered = current.choice !== null;
  return <article className="coach-question" data-correct={answered ? (current.correct ? "yes" : "no") : undefined}>
    <p className="viva-q"><span className="viva-tag">{current.topic} · Level {current.level} ({LEVEL_NAMES[current.level]}) · {sourceLabel[current.source]}</span>
      {current.question}</p>
    {!answered ? <form onSubmit={(event) => {
      event.preventDefault();
      void job.run(async () => {
        setCurrent((await request<Round>(`/api/candidate/courses/${courseId}/examiner/${current.id}`, "POST", { choice })).data);
      }, "");
    }}><fieldset disabled={job.busy}>
      <legend className="muted">Choose one.</legend>
      {current.options.map((option) => <label key={option.id} className="coach-option">
        <input type="radio" name={`examiner-${current.id}`} value={option.id} checked={choice === option.id} onChange={() => setChoice(option.id)} /> {option.text}</label>)}
      <div className="actions"><button className="primary" disabled={!choice}>{job.busy ? "Checking…" : "Check my answer"}</button></div>
    </fieldset></form> : <>
      <p className="coach-verdict" role="status" aria-live="polite">{current.correct ? "Right! " : "Not quite. "}{current.feedback}
        {current.nextLevel !== undefined && ` Next question: level ${current.nextLevel} (${LEVEL_NAMES[current.nextLevel]}).`}</p>
      <ul className="coach-review">{current.options.map((option) => <li key={option.id} data-chosen={option.id === current.choice || undefined}
        data-correct={option.isCorrect || undefined}>
        <strong>{option.text}</strong>{option.isCorrect ? " (right answer)" : ""}{option.id === current.choice ? " · your choice" : ""}
        {option.why && <small>{option.why}</small>}</li>)}</ul>
      <div className="actions"><button className="primary" onClick={onNext}>Next question</button></div>
    </>}
    <Feedback error={job.error} />
  </article>;
}
