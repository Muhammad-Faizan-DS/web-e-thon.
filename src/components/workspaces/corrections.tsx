"use client";

import { useState } from "react";
import { DataTable, Feedback, formatDate } from "./common";
import { request, useAction, useResource } from "./client";

/**
 * One appeal fixes everyone's marks. The examiner records a correction to a multiple-choice question once; Fairmark
 * lists every candidate it would change. Raised marks start ticked, lowered ones do not; nothing changes until the
 * examiner applies the ticked list with a reason.
 */
type Kind = "accept_also" | "replace_key" | "full_marks";
type Overview = {
  published: boolean;
  questions: Array<{ id: string; position: number; text: string; type: "single" | "multi"; marks: number; options: Array<{ id: string; text: string; right: boolean }> }>;
  appeals: Array<{ id: string; subject: string; status: string; candidate: string; createdAt: string }>;
  history: Array<{ id: string; questionId: string; kind: Kind; reason: string; applied: number; raised: number; lowered: number; createdAt: string }>;
};
type Preview = {
  label: string; marks: number; raise: number; lower: number; same: number;
  candidates: Array<{ attemptId: string; candidate: string; response: string[]; current: number; proposed: number; change: "raise" | "lower" | "same"; setByHand: boolean; zeroed: boolean }>;
};

const kinds: Array<[Kind, string, string]> = [
  ["accept_also", "Also accept another option", "Two answers are defensible; both get the marks."],
  ["replace_key", "The key was wrong", "Mark everyone against the right option(s) instead."],
  ["full_marks", "Give everyone full marks", "The question was faulty: no right answer, ambiguous or not taught."],
];

export function QuestionCorrections({ examId, onApplied }: { examId: string; onApplied: () => Promise<unknown> }) {
  const api = `/api/exams/${examId}/corrections`;
  const overview = useResource<Overview>(api);
  const job = useAction(async () => { await Promise.all([overview.reload(), onApplied()]); });
  const [questionId, setQuestionId] = useState("");
  const [kind, setKind] = useState<Kind>("accept_also");
  const [options, setOptions] = useState<string[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const data = overview.data;
  const question = data?.questions.find(({ id }) => id === questionId);
  const reset = () => { setPreview(null); setTicked(new Set()); };
  if (!data) return <Feedback error={overview.error} pending={overview.pending} />;
  if (!data.questions.length) return null;

  const optionChoices = question && kind !== "full_marks" ? question.options.filter((option) => kind === "replace_key" || !option.right) : [];
  const toggle = (id: string) => {
    reset();
    setOptions((current) => question?.type === "single" && kind === "replace_key" ? [id] : current.includes(id) ? current.filter((value) => value !== id) : [...current, id]);
  };
  const run = () => job.run(async () => {
    const { data: result } = await request<Preview>(api + "/preview", "POST", { questionId, kind, options });
    setPreview(result);
    setTicked(new Set(result.candidates.filter(({ change }) => change === "raise").map(({ attemptId }) => attemptId)));
  }, "");
  const changing = preview?.candidates.filter(({ change }) => change !== "same") ?? [];

  return <details className="panel corrections" open={Boolean(data.appeals.length)}>
    <summary><h3>Correct a question for everyone</h3></summary>
    <p className="muted">When an appeal shows a multiple-choice question was marked against the wrong key, correct it once here.
      Fairmark lists every candidate it would change. Nothing changes until you apply the ticked list, and each change is recorded with your reason.</p>
    <Feedback error={job.error} note={job.note} />
    <div className="correction-form">
      <label>Question<select value={questionId} onChange={(event) => { setQuestionId(event.target.value); setOptions([]); reset(); }}>
        <option value="">Choose a question</option>
        {data.questions.map((item) => <option key={item.id} value={item.id}>Q{item.position} · {item.text.slice(0, 90)}</option>)}</select></label>
      {question && <fieldset><legend>What was wrong</legend>
        {kinds.filter(([value]) => value !== "accept_also" || question.type === "single").map(([value, label, hint]) =>
          <label className="check" key={value}><input type="radio" name="correction-kind" checked={kind === value}
            onChange={() => { setKind(value); setOptions([]); reset(); }} /><span>{label}<small className="muted"> {hint}</small></span></label>)}
      </fieldset>}
      {question && kind !== "full_marks" && <fieldset><legend>{kind === "accept_also" ? "Also accept" : "The right option" + (question.type === "multi" ? "s" : "")}</legend>
        {optionChoices.map((option) => <label className="check" key={option.id}>
          <input type={question.type === "single" && kind === "replace_key" ? "radio" : "checkbox"} name="correction-option"
            checked={options.includes(option.id)} onChange={() => toggle(option.id)} />
          <span>{option.text}{option.right && <small className="muted"> (key now)</small>}</span></label>)}
      </fieldset>}
      {question && <button disabled={job.busy || (kind !== "full_marks" && !options.length)} onClick={() => void run()}>See who it changes</button>}
    </div>

    {preview && <section aria-live="polite" className="correction-preview">
      <p><strong>{preview.raise}</strong> would go up · <strong>{preview.lower}</strong> would go down · {preview.same} unchanged.
        {preview.lower > 0 && " Lowered marks are not ticked: tick them only if you mean to."}</p>
      {changing.length ? <DataTable headers={["Apply", "Candidate", "Their answer", "Mark now", "Would be"]} rows={changing.map((row) => [
        <input key="tick" type="checkbox" aria-label={`Apply to ${row.candidate}`} checked={ticked.has(row.attemptId)} onChange={() => setTicked((current) => {
          const next = new Set(current); if (next.has(row.attemptId)) next.delete(row.attemptId); else next.add(row.attemptId); return next;
        })} />,
        row.candidate, row.response.join(", ") || "Unanswered",
        <span key="now">{row.current} / {preview.marks}{row.setByHand && <small className="muted"> set by hand</small>}</span>,
        <strong key="new" className={row.change === "lower" ? "warn-text" : "ok-text"}>{row.proposed} / {preview.marks}</strong>,
      ])} /> : <p className="empty">This correction would not change anyone&apos;s mark.</p>}
      {changing.length > 0 && <form className="compact" onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        void job.run(async () => {
          const { data: result } = await request<{ applied: number }>(api, "POST", { questionId, kind, options, reason: form.get("reason"),
            attemptIds: [...ticked], disputeId: form.get("disputeId") || undefined, resolveDispute: form.has("resolve") });
          reset(); setQuestionId("");
          return result;
        }, "Correction applied. Each candidate whose mark changed has been told why.");
      }}>
        <label>Reason (shown to each candidate whose mark changes)<input name="reason" required minLength={10} maxLength={1000}
          placeholder="e.g. Option C is also correct: the question did not say the data was sorted." /></label>
        {data.appeals.length > 0 && <label>Appeal that raised it<select name="disputeId" defaultValue={data.appeals[0].id}>
          <option value="">None</option>{data.appeals.map((appeal) => <option key={appeal.id} value={appeal.id}>{appeal.subject} · {appeal.candidate}</option>)}</select></label>}
        {data.appeals.length > 0 && <label className="check"><input type="checkbox" name="resolve" defaultChecked /><span>Mark that appeal resolved and tell the candidate</span></label>}
        <button className="primary" disabled={job.busy || !ticked.size}>Apply to {ticked.size} candidate{ticked.size === 1 ? "" : "s"}</button>
      </form>}
    </section>}

    {data.history.length > 0 && <><h4>Corrections made</h4>
      <DataTable headers={["When", "Question", "Correction", "Changed", "Reason"]} rows={data.history.map((item) => [
        formatDate(item.createdAt), `Q${data.questions.find(({ id }) => id === item.questionId)?.position ?? "?"}`,
        kinds.find(([value]) => value === item.kind)?.[1] ?? item.kind, `${item.applied} (${item.raised} up, ${item.lowered} down)`, item.reason,
      ])} /></>}
  </details>;
}
