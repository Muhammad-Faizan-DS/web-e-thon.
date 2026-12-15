"use client";

import { useEffect, useRef, useState } from "react";
import { Feedback } from "./common";
import { useResource } from "./client";

/**
 * Course practice (PRD §24.13): self-paced revision from the course's papers released with answers. Checking happens in
 * the browser because every answer here was already released to the student; nothing is sent, marked or stored on the
 * server. Progress per topic is kept on this device only.
 */
type Option = { id: string; text: string; isCorrect?: boolean };
type Question = {
  id: string; paperId: string; paper: string; topic: string; alsoIn?: string[]; type: "single" | "multi" | "written"; text: string; marks: number; options: Option[];
  rubric?: { criteria: Array<{ label: string; points: number; guidance?: string }>; modelAnswer: string | null };
};
type PracticeData = { course: { id: string; code: string; title: string }; papers: Array<{ id: string; title: string; questions: number }>;
  topics: Array<{ name: string; count: number }>; questions: Question[] };
type Tally = Record<string, { seen: number; right: number }>;
type Outcome = { chosen: string[]; right: boolean };

const SIZES = [5, 10, 20] as const;
const storageKey = (courseId: string) => `fairmark:practice:${courseId}`;
function readTally(courseId: string): Tally {
  try { return JSON.parse(localStorage.getItem(storageKey(courseId)) ?? "{}") as Tally; } catch { return {}; }
}
function shuffle<T>(items: T[]) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [copy[i], copy[j]] = [copy[j], copy[i]]; }
  return copy;
}
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((value) => b.includes(value));

export function CoursePractice({ courseId, paperId }: { courseId: string; paperId?: string }) {
  const practice = useResource<PracticeData>(`/api/candidate/courses/${courseId}/practice`);
  const data = practice.data;
  return <section className="panel practice" aria-labelledby="practice-heading" id="practice">
    <h2 id="practice-heading">Practice</h2>
    <Feedback error={practice.error} pending={practice.pending} />
    {data && (data.questions.length === 0
      ? <p className="empty">Nothing to practise yet. Practice uses your teacher&apos;s practice packs and past papers released with answers.</p>
      : <PracticeSession key={paperId ?? "all"} courseId={courseId} data={data} initialPaper={paperId} />)}
  </section>;
}

function PracticeSession({ courseId, data, initialPaper }: { courseId: string; data: PracticeData; initialPaper?: string }) {
  const known = initialPaper && data.papers.some((paper) => paper.id === initialPaper) ? initialPaper : "";
  const [paper, setPaper] = useState(known);
  const [topics, setTopics] = useState<string[]>([]);
  const [size, setSize] = useState<number>(10);
  const [queue, setQueue] = useState<Question[]>([]);
  const [index, setIndex] = useState(0);
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  const [tally, setTally] = useState<Tally>(() => readTally(courseId));
  const inSource = (question: Question) => !paper || question.paperId === paper || Boolean(question.alsoIn?.includes(paper));
  const pool = data.questions.filter((question) => inSource(question) && (!topics.length || topics.includes(question.topic)));
  const available = [...new Set(data.questions.filter(inSource).map((question) => question.topic))].sort();

  function start(questions: Question[]) {
    setQueue(shuffle(questions).map((question) => ({ ...question, options: shuffle(question.options) })));
    setIndex(0);
    setOutcomes({});
  }
  function record(question: Question, outcome: Outcome) {
    setOutcomes((current) => ({ ...current, [question.id]: outcome }));
    const next = { ...tally, [question.topic]: { seen: (tally[question.topic]?.seen ?? 0) + 1, right: (tally[question.topic]?.right ?? 0) + (outcome.right ? 1 : 0) } };
    setTally(next);
    try { localStorage.setItem(storageKey(courseId), JSON.stringify(next)); } catch { /* private mode: progress is just not kept */ }
  }

  if (queue.length && index < queue.length) {
    return <PracticeQuestion key={queue[index].id + index} question={queue[index]} number={index + 1} total={queue.length} outcome={outcomes[queue[index].id]}
      onAnswer={(outcome) => record(queue[index], outcome)} onNext={() => setIndex(index + 1)} onStop={() => setQueue([])} />;
  }
  if (queue.length) {
    const missed = queue.filter((question) => !outcomes[question.id]?.right);
    const right = queue.length - missed.length;
    const byTopic = [...new Set(queue.map((question) => question.topic))].map((name) => {
      const items = queue.filter((question) => question.topic === name);
      return { name, right: items.filter((question) => outcomes[question.id]?.right).length, total: items.length };
    });
    return <div className="practice-summary" role="status">
      <p className="practice-score"><strong>{right} of {queue.length}</strong> right{right === queue.length ? ". Every one." : "."}</p>
      <ul className="practice-topics">{byTopic.map((topic) => <li key={topic.name}><span>{topic.name}</span><span>{topic.right} / {topic.total}</span></li>)}</ul>
      <p className="muted">Practice is not marked and is not sent to your examiner.</p>
      <div className="actions">
        {missed.length > 0 && <button className="primary" onClick={() => start(missed)}>Practise the {missed.length} you missed</button>}
        <button onClick={() => setQueue([])}>New practice set</button>
      </div>
    </div>;
  }

  const seen = Object.entries(tally).filter(([name]) => data.topics.some((topic) => topic.name === name));
  return <div className="practice-setup">
    <p className="muted">Questions from your teacher&apos;s practice packs and past papers released with answers. Check each answer as you go; nothing is marked or sent to your examiner.</p>
    <div className="practice-row">
      <label>Paper or pack<select value={paper} onChange={(event) => { setPaper(event.target.value); setTopics([]); }}>
        <option value="">Everything ({data.questions.length} questions)</option>
        {data.papers.map((item) => <option key={item.id} value={item.id}>{item.title} ({item.questions})</option>)}
      </select></label>
      <fieldset className="practice-sizes"><legend>Questions</legend>{SIZES.map((value) => <label key={value} className="check">
        <input type="radio" name="practice-size" checked={size === value} onChange={() => setSize(value)} />{value}</label>)}
        <label className="check"><input type="radio" name="practice-size" checked={size === 0} onChange={() => setSize(0)} />All</label></fieldset>
    </div>
    {available.length > 1 && <fieldset className="practice-topic-pick"><legend>Topics <span className="muted">(none ticked = all)</span></legend>
      {available.map((name) => <label key={name} className="check"><input type="checkbox" checked={topics.includes(name)}
        onChange={(event) => setTopics(event.target.checked ? [...topics, name] : topics.filter((value) => value !== name))} />{name}</label>)}</fieldset>}
    <div className="actions"><button className="primary" disabled={!pool.length}
      onClick={() => start(shuffle(pool).slice(0, size || pool.length))}>Start practice ({size ? Math.min(size, pool.length) : pool.length} question{(size ? Math.min(size, pool.length) : pool.length) === 1 ? "" : "s"})</button></div>
    {seen.length > 0 && <details className="practice-progress"><summary>Your practice on this device</summary>
      <ul className="practice-topics">{seen.sort(([a], [b]) => a.localeCompare(b)).map(([name, value]) => <li key={name}><span>{name}</span>
        <span>{value.right} right of {value.seen} tried</span></li>)}</ul>
      <button className="ghost" onClick={() => { localStorage.removeItem(storageKey(courseId)); setTally({}); }}>Clear</button></details>}
  </div>;
}

function PracticeQuestion({ question, number, total, outcome, onAnswer, onNext, onStop }: {
  question: Question; number: number; total: number; outcome?: Outcome; onAnswer: (outcome: Outcome) => void; onNext: () => void; onStop: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [revealed, setRevealed] = useState(false);
  useEffect(() => { heading.current?.focus(); }, []);
  const correct = question.options.filter((option) => option.isCorrect).map((option) => option.id);
  const letter = (id: string) => String.fromCharCode(65 + question.options.findIndex((option) => option.id === id));
  const last = number === total;

  return <div className="practice-question">
    <div className="practice-meta"><span>Question {number} of {total}</span><span className="pill">{question.topic}</span><span className="muted">{question.paper}</span></div>
    <h3 ref={heading} tabIndex={-1} className="practice-text">{question.text}</h3>
    {question.type !== "written" ? <form onSubmit={(event) => { event.preventDefault(); if (!outcome && chosen.length) onAnswer({ chosen, right: sameSet(chosen, correct) }); }}>
      <fieldset className="practice-options" disabled={Boolean(outcome)}>
        <legend className="muted">{question.type === "multi" ? "Select all that apply." : "Choose one."}</legend>
        {question.options.map((option) => {
          const state = !outcome ? undefined : option.isCorrect ? "right" : outcome.chosen.includes(option.id) ? "wrong" : undefined;
          return <label key={option.id} className="practice-option" data-state={state}>
            <input type={question.type === "multi" ? "checkbox" : "radio"} name={`practice-${question.id}`} checked={chosen.includes(option.id)}
              onChange={(event) => setChosen(question.type === "multi" ? (event.target.checked ? [...chosen, option.id] : chosen.filter((id) => id !== option.id)) : [option.id])} />
            <span className="paper-letter">{letter(option.id)}</span><span>{option.text}</span>
            {state === "right" && <span className="paper-key">Right answer</span>}{state === "wrong" && <span className="practice-wrong">Your choice</span>}
          </label>;
        })}
      </fieldset>
      <p className="practice-verdict" aria-live="polite">{outcome ? outcome.right ? "Right."
        : `Not quite. The right ${correct.length === 1 ? "answer is" : "answers are"} ${correct.map(letter).join(", ")}.` : ""}</p>
      {!outcome && <div className="actions"><button className="primary" disabled={!chosen.length}>Check answer</button>
        <button type="button" className="ghost" onClick={onStop}>Stop</button></div>}
    </form> : <div>
      <label htmlFor={`practice-draft-${question.id}`}>Your answer <span className="muted">(stays in this tab; not sent anywhere)</span></label>
      <textarea id={`practice-draft-${question.id}`} rows={5} value={draft} disabled={revealed} onChange={(event) => setDraft(event.target.value)} />
      {!revealed ? <div className="actions"><button className="primary" onClick={() => setRevealed(true)}>Compare with the model answer</button>
        <button className="ghost" onClick={onStop}>Stop</button></div>
        : <div className="paper-rubric" aria-live="polite">
          {question.rubric?.modelAnswer && <><p className="grading-label">Model answer</p><p className="paper-model">{question.rubric.modelAnswer}</p></>}
          {question.rubric && question.rubric.criteria.length > 0 && <><p className="grading-label">Marking criteria</p>
            <ul>{question.rubric.criteria.map((criterion) => <li key={criterion.label}><strong>{criterion.label}</strong> · {criterion.points} mark{criterion.points === 1 ? "" : "s"}
              {criterion.guidance && <span className="muted"> — {criterion.guidance}</span>}</li>)}</ul></>}
          {!outcome && <div className="actions" role="group" aria-label="How did you do?"><span>How did you do?</span>
            <button onClick={() => onAnswer({ chosen: [], right: true })}>I covered it</button>
            <button onClick={() => onAnswer({ chosen: [], right: false })}>Not yet</button></div>}
        </div>}
    </div>}
    {outcome && <div className="actions"><button className="primary" onClick={onNext} autoFocus>{last ? "See how you did" : "Next question"}</button></div>}
  </div>;
}
