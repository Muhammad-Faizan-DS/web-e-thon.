"use client";

import { useState } from "react";
import { DataTable, Feedback } from "./common";
import { request, useAction, useResource } from "./client";

/**
 * Marking by writing style: do answers in English, simple English and Roman Urdu get different marks for the same
 * content? A check on the marking, never on candidates. Nothing changes until the examiner saves a mark.
 */
type Style = "english" | "simple_english" | "roman_urdu";
type Side = { attemptId: string; candidate: string; answer: string; style: Style; awarded: number; feedback: string | null };
type Match = { questionId: string; questionNumber: number; question: string; marks: number; gap: number; lower: Side; higher: Side };
type Report = { published: boolean; questions: Array<{ questionId: string; number: number; text: string; marks: number;
  rows: Array<{ style: Style; answers: number; average: number | null }>; trailing: Style[] }>; matches: Match[]; more: number };

const styleName: Record<Style, string> = { english: "English", simple_english: "Simple English", roman_urdu: "Roman Urdu" };

function MatchCard({ examId, match, published, onDone, onHide }: { examId: string; match: Match; published: boolean; onDone: () => Promise<void>; onHide: () => void }) {
  const job = useAction(onDone);
  const [reason, setReason] = useState(`Same content as a ${styleName[match.higher.style]} answer marked ${match.higher.awarded}`);
  return <article className="similar-pair">
    <p><strong>Q{match.questionNumber}</strong> · same subject terms, marks {match.gap} apart</p>
    <div className="similar-answers">{[match.higher, match.lower].map((side) => <div key={side.attemptId} className="similar-answer">
      <h4>{side.candidate} · {styleName[side.style]} · {side.awarded} / {match.marks}</h4><p>{side.answer}</p></div>)}</div>
    <form className="compact recheck-form" onSubmit={(event) => {
      event.preventDefault();
      const body = { marks: match.higher.awarded, feedback: match.lower.feedback ?? "" };
      void job.run(() => published
        ? request(`/api/exams/${examId}/results/regrade`, "POST", { ...body, attemptId: match.lower.attemptId, qid: match.questionId, reason })
        : request(`/api/answers/${match.lower.attemptId}/${match.questionId}/grade`, "PATCH", body), "Mark saved.");
    }}>
      {published && <label>Regrade reason<input required minLength={3} value={reason} onChange={(event) => setReason(event.target.value)} /></label>}
      <button className="primary" disabled={job.busy}>Give {match.lower.candidate} {match.higher.awarded} / {match.marks}</button>
      <button type="button" className="secondary" onClick={onHide}>The marks are right</button>
    </form>
    <Feedback error={job.error} note={job.note} />
  </article>;
}

export function WritingStyleCheck({ examId, onChanged }: { examId: string; onChanged: () => Promise<void> }) {
  const report = useResource<Report>(`/api/exams/${examId}/analytics/writing-style`);
  const [hidden, setHidden] = useState<string[]>([]);
  const data = report.data;
  const refresh = async () => { await Promise.all([report.reload(), onChanged()]); };
  const key = (match: Match) => `${match.questionId}:${match.lower.attemptId}`;
  const shown = data?.matches.filter((match) => !hidden.includes(key(match))) ?? [];
  const styled = data?.questions.filter((question) => question.rows.filter((row) => row.answers).length > 1) ?? [];
  return <details className="panel rechecks" open={Boolean(shown.length || styled.some((question) => question.trailing.length))}>
    <summary><h3>Marking by writing style{data ? ` (${shown.length})` : ""}</h3></summary>
    <p className="muted">Answers written in English, in simple English and in Roman Urdu, compared on each written question. Answers that use the
      same subject terms as a better-marked answer in another style are listed to read again. This checks the marking, not the candidates; nothing
      changes until you save a mark.</p>
    <Feedback error={report.error} pending={report.pending} />
    {data && (!data.questions.length ? <p className="empty">This exam has no written questions.</p> : <>
      {styled.length > 0 ? <DataTable headers={["Question", "English", "Simple English", "Roman Urdu", "Note"]} rows={styled.map((question) => [
        `Q${question.number}`,
        ...question.rows.map((row) => row.answers ? `${row.average}% avg · ${row.answers} answer${row.answers === 1 ? "" : "s"}` : "—"),
        question.trailing.length ? <span key="note" className="warn-text">{question.trailing.map((style) => styleName[style]).join(", ")} marked lower on average</span> : "—",
      ])} /> : <p className="empty">Every graded written answer is in the same writing style, so there is nothing to compare.</p>}
      {shown.length > 0 && <div aria-live="polite">{shown.map((match) => <MatchCard key={key(match)} examId={examId} match={match} published={data.published}
        onDone={refresh} onHide={() => setHidden((list) => [...list, key(match)])} />)}
        {data.more > 0 && <p className="muted">{data.more} more are not shown.</p>}</div>}
    </>)}
  </details>;
}
