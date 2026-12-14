"use client";

import { useState } from "react";
import { Feedback } from "./common";
import { request, useAction, useResource } from "./client";

/**
 * Mistakes carried forward (double punishment prevention). The examiner links follow-on questions; candidates who lost
 * marks on both, and whose own earlier result reappears in the later answer, are listed for method marks. Suggestions
 * only: a mark changes when the examiner saves one here, through the usual grade or regrade path.
 */
type Question = { id: string; number: number; text: string; marks: number };
type Link = { id: string; questionId: string; dependsOnId: string; question: number; dependsOn: number };
type Case = { linkId: string; attemptId: string; candidate: string; carried: string[];
  earlier: { questionId: string; number: number; question: string; answer: string; awarded: number; marks: number; model: string | null };
  later: { questionId: string; number: number; question: string; answer: string; awarded: number | null; marks: number; feedback: string | null } };
type FollowThrough = { published: boolean; questions: Question[]; links: Link[]; suggested: Array<Omit<Link, "id">>; cases: Case[]; more: number };

/** The answer with the carried numbers marked. */
function Marked({ text, values }: { text: string; values: string[] }) {
  const parts = text.split(/(-?\d[\d,]*(?:\.\d+)?)/g);
  return <p>{parts.map((part, index) => {
    const value = /\d/.test(part) ? String(Number(part.replace(/,/g, ""))) : null;
    return value !== null && values.includes(value) ? <mark key={index}>{part}</mark> : <span key={index}>{part}</span>;
  })}</p>;
}

function MethodMarks({ examId, item, published, onDone }: { examId: string; item: Case; published: boolean; onDone: () => Promise<void> }) {
  const job = useAction(onDone);
  return <form className="compact recheck-form" onSubmit={(event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = { marks: Number(form.get("marks")), feedback: String(form.get("feedback") ?? "") };
    void job.run(() => published
      ? request(`/api/exams/${examId}/results/regrade`, "POST", { ...body, attemptId: item.attemptId, qid: item.later.questionId, reason: form.get("reason") })
      : request(`/api/answers/${item.attemptId}/${item.later.questionId}/grade`, "PATCH", body), "Method marks saved.");
  }}>
    <label>Marks for Q{item.later.number}<input required name="marks" type="number" step=".01" min="0" max={item.later.marks} defaultValue={item.later.awarded ?? ""} /></label>
    <label>Feedback<input name="feedback" defaultValue={item.later.feedback || `Error carried forward from Q${item.earlier.number}: method marks for correct working with your earlier result.`} /></label>
    {published && <label>Regrade reason<input name="reason" required minLength={3} defaultValue={`Error carried forward from Q${item.earlier.number}`} /></label>}
    <button className="primary" disabled={job.busy}>Save method marks</button>
    <Feedback error={job.error} note={job.note} />
  </form>;
}

export function CarriedForward({ examId, onChanged }: { examId: string; onChanged: () => Promise<void> }) {
  const api = `/api/exams/${examId}/follow-through`;
  const data = useResource<FollowThrough>(api);
  const [hidden, setHidden] = useState<string[]>([]);
  const refresh = async () => { await Promise.all([data.reload(), onChanged()]); };
  const job = useAction(data.reload);
  const value = data.data;
  if (value && value.questions.length < 2) return null;
  const key = (item: Case) => `${item.linkId}:${item.attemptId}`;
  const shown = value?.cases.filter((item) => !hidden.includes(key(item))) ?? [];
  const link = (questionId: string, dependsOnId: string) => job.run(() => request(api, "POST", { questionId, dependsOnId }), "Questions linked.");
  return <details className="panel rechecks" open={Boolean(shown.length)}>
    <summary><h3>Mistakes carried forward{value ? ` (${shown.length})` : ""}</h3></summary>
    <p className="muted">When a question uses the result of an earlier one, one slip can cost marks twice. Link those questions, and candidates who
      lost marks on both but reused their own earlier result are listed here, with that result <mark>marked</mark>. Read the working before giving
      method marks; nothing changes until you save a mark.</p>
    <Feedback error={data.error || job.error} pending={data.pending} note={job.note} />
    {value && <>
      <form className="compact" onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        void link(String(form.get("questionId")), String(form.get("dependsOnId")));
      }}>
        <label>Question<select name="questionId" required>{value.questions.slice(1).map((question) =>
          <option key={question.id} value={question.id}>Q{question.number} · {question.text.slice(0, 60)}</option>)}</select></label>
        <label>uses the result of<select name="dependsOnId" required>{value.questions.slice(0, -1).map((question) =>
          <option key={question.id} value={question.id}>Q{question.number} · {question.text.slice(0, 60)}</option>)}</select></label>
        <button disabled={job.busy}>Link questions</button>
      </form>
      {value.suggested.length > 0 && <p>Their wording suggests: {value.suggested.map((item) =>
        <button key={item.questionId + item.dependsOnId} type="button" className="secondary" disabled={job.busy}
          onClick={() => void link(item.questionId, item.dependsOnId)}>Q{item.question} uses Q{item.dependsOn}</button>)}</p>}
      {value.links.length > 0 && <ul>{value.links.map((item) => <li key={item.id}>Q{item.question} uses the result of Q{item.dependsOn}{" "}
        <button type="button" className="secondary" disabled={job.busy}
          onClick={() => void job.run(() => request(api, "DELETE", { linkId: item.id }), "Link removed.")}>Remove</button></li>)}</ul>}
      {!value.links.length ? <p className="empty">No follow-on questions linked yet.</p>
        : !shown.length ? <p className="empty">No candidate appears to have carried an earlier mistake into a linked question.</p>
          : <div aria-live="polite">{shown.map((item) => <article key={key(item)} className="similar-pair">
            <p><strong>{item.candidate}</strong> · Q{item.earlier.number} {item.earlier.awarded} / {item.earlier.marks} · Q{item.later.number}{" "}
              {item.later.awarded ?? "not graded"} / {item.later.marks} · reused {item.carried.join(", ")}</p>
            <div className="similar-answers">
              <div className="similar-answer"><h4>Q{item.earlier.number} · their answer</h4><Marked text={item.earlier.answer} values={item.carried} />
                {item.earlier.model && <small className="muted">Model answer: {item.earlier.model}</small>}</div>
              <div className="similar-answer"><h4>Q{item.later.number} · their answer</h4><Marked text={item.later.answer} values={item.carried} /></div>
            </div>
            <MethodMarks examId={examId} item={item} published={value.published} onDone={refresh} />
            <button type="button" className="secondary" onClick={() => setHidden((list) => [...list, key(item)])}>No method marks due</button>
          </article>)}
          {value.more > 0 && <p className="muted">{value.more} more cases are not shown.</p>}</div>}
    </>}
  </details>;
}
