"use client";

import { DataTable, Feedback, formatDate } from "./common";
import { request, useAction, useResource } from "./client";
import type { ExamDetail } from "./exam-builder";
import { CopilotBox, CopilotSwitch, type Copilot } from "./grading-copilot";
import { VivaSwitch, VivaTranscript, type ExamVivas } from "./viva";
import { CoachSwitch, type ExamCoach } from "./coach";
import { AgreementPanel } from "./copilot-agreement";
import { ClassInsights } from "./examiner-insights";
import { WrittenSimilarity } from "./similarity";
import { MarkRechecks } from "./rechecking";
import { ResultVerification } from "./result-verification";
import { WritingStyleCheck } from "./writing-style";
import { CarriedForward } from "./follow-through";
import { QuestionCorrections } from "./corrections";
import { HandwrittenSheet, type Sheets } from "./handwritten";
import { VerticalGrading } from "./vertical-grading";
import { GradingConsistency } from "./grading-consistency";

export { MonitorPanel } from "./live-monitor";

type Grading = {
  published: boolean; windowEnded: boolean;
  blockers: { ungraded: number; unreviewed: number; inProgress: number; pendingRequests: number };
  attempts: Array<{ id: string; candidate: string; score: number | null; questions: Array<{
    qid: string; position: number; type: string; text: string; marks: number; response: string | string[] | null; awarded: number | null;
    feedback: string | null; editTimeline?: Array<{ at: string; chars: number }>; blockedPastes: Array<{ at: string; type?: string; meta?: { chars?: number } }>;
  }> }>;
};
export function GradingPanel({ exam, reload }: { exam: ExamDetail; reload: () => Promise<void> }) {
  const api = "/api/exams/" + exam.id;
  const grade = useResource<Grading>(api + "/grading");
  const copilot = useResource<Copilot>(api + "/copilot");
  const vivas = useResource<ExamVivas>(api + "/viva");
  const coach = useResource<ExamCoach>(api + "/coach");
  const sheets = useResource<Sheets>(api + "/handwritten");
  const job = useAction(async () => { await Promise.all([grade.reload(), copilot.reload(), reload()]); });
  const afterCopilot = async () => { await Promise.all([grade.reload(), copilot.reload(), sheets.reload(), reload()]); };
  const data = grade.data;
  return <section className="panel"><div className="section-row"><h2>Grading and results</h2>
    <button className="primary" disabled={job.busy || data?.published || !data?.windowEnded || Object.values(data.blockers).some(Boolean)}
      onClick={() => void job.run(() => request(api + "/results/publish", "POST"), "Results published.")}>Publish results</button></div>
    <Feedback error={grade.error || job.error} pending={grade.pending} note={job.note} />
    {data && <><p className="muted">{data.published ? "Results are published." : data.windowEnded ? "Exam window closed." : "Results can be published after the exam window closes."}</p>
      <p>{data.blockers.ungraded} written to grade · {data.blockers.unreviewed} incidents to review · {data.blockers.inProgress} active · {data.blockers.pendingRequests} requests pending</p>
      {data.attempts.length > 0 && <ResultVerification key={data.attempts.map((attempt) => `${attempt.id}:${attempt.score}:${attempt.questions.map((row) => row.awarded).join(",")}`).join("|") + data.published}
        examId={exam.id} />}
      <CopilotSwitch examId={exam.id} copilot={copilot.data} reload={copilot.reload} />
      <VivaSwitch examId={exam.id} vivas={vivas.data} reload={vivas.reload} />
      <CoachSwitch examId={exam.id} coach={coach.data} reload={coach.reload} />
      {data.attempts.length > 0 && <QuestionCorrections examId={exam.id} onApplied={afterCopilot} />}
      {data.attempts.length > 0 && <MarkRechecks examId={exam.id} onChanged={afterCopilot} />}
      {data.attempts.length > 0 && <WritingStyleCheck examId={exam.id} onChanged={afterCopilot} />}
      {data.attempts.length > 0 && <CarriedForward examId={exam.id} onChanged={afterCopilot} />}
      {data.attempts.length > 0 && <GradingConsistency examId={exam.id} />}
      {data.attempts.length > 0 && <VerticalGrading attempts={data.attempts} published={data.published} busy={job.busy}
        onGrade={(attemptId, qid, body) => void job.run(() => data.published
          ? request(api + "/results/regrade", "POST", { ...body, attemptId, qid, reason: body.reason })
          : request(`/api/answers/${attemptId}/${qid}/grade`, "PATCH", body), data.published ? "Result regraded." : "Marks saved.")} />}
      {!data.attempts.length && <p className="empty">No candidate submissions yet.</p>}
      {data.attempts.map((attempt) => <details key={attempt.id}><summary>{attempt.candidate} · {attempt.score === null ? "Grading pending" : `${attempt.score} / ${exam.totalMarks}`}</summary>
        {attempt.questions.map((item) => <article className="panel" key={item.qid}>
          <p className="grading-label">Question {item.position}</p><h3>{item.text}</h3>
          <p className="grading-label">Student&apos;s answer</p>
          <p className="grading-answer">{Array.isArray(item.response) ? item.response.join(", ") : item.response ?? "Unanswered"}</p>
          <p className="grading-awarded">Written mark: {item.awarded ?? "pending"} / {item.marks}</p>
          {(() => {
            const session = vivas.data?.sessions.find((row) => row.attemptId === attempt.id && row.questionId === item.qid);
            return session && <VivaTranscript examId={exam.id} session={session} reload={vivas.reload} />;
          })()}
          {item.type === "written" && <details><summary>Answer activity</summary>
            <DataTable headers={["Time", "Characters", "Activity"]} rows={[...(item.editTimeline ?? []).map((line) => [formatDate(line.at), line.chars, "Saved"]),
              ...item.blockedPastes.map((line) => [formatDate(line.at), line.meta?.chars ?? "—", line.type === "text_inserted" ? "Large insert without paste" : "Paste blocked"])]} /></details>}
          {item.type === "written" && (() => {
            // When the latest suggestion came from a handwritten sheet, its evidence points into the checked transcript.
            const sheet = sheets.data?.sheets.find((row) => row.attemptId === attempt.id && row.questionId === item.qid);
            const latest = copilot.data?.suggestions.find((row) => row.attemptId === attempt.id && row.questionId === item.qid);
            const answer = sheet && latest?.id === sheet.suggestionId ? sheet.transcript : typeof item.response === "string" ? item.response : "";
            return <>
              {answer.trim() && copilot.data?.ready && <CopilotBox examId={exam.id} attemptId={attempt.id} qid={item.qid} marks={item.marks} answer={answer}
                published={data.published} copilot={copilot.data} reload={afterCopilot} />}
              {sheets.data && <HandwrittenSheet examId={exam.id} attemptId={attempt.id} qid={item.qid} copilot={copilot.data} sheet={sheet}
                ai={sheets.data.ai} reload={afterCopilot} />}
            </>;
          })()}
          {(data.published || item.type === "written") && <form className="compact" onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const body = { marks: Number(form.get("marks")), feedback: form.get("feedback") };
            void job.run(() => data.published
              ? request(api + "/results/regrade", "POST", { ...body, attemptId: attempt.id, qid: item.qid, reason: form.get("reason") })
              : request(`/api/answers/${attempt.id}/${item.qid}/grade`, "PATCH", body), data.published ? "Result regraded." : "Marks saved.");
          }}><label>Marks<input required name="marks" type="number" step=".01" min="0" max={item.marks} defaultValue={item.awarded ?? ""} /></label>
            <label>Feedback<input name="feedback" defaultValue={item.feedback ?? ""} /></label>
            {data.published && <label>Regrade reason<input name="reason" required minLength={3} /></label>}<button disabled={job.busy}>{data.published ? "Regrade" : "Save marks by hand"}</button></form>}
        </article>)}
      </details>)}</>}
  </section>;
}

type Histogram = Array<{ from: number; to: number; count: number }>;
type Summary = { count: number; mean: number | null; median: number | null; min: number | null; max: number | null; passRate: number | null; published: boolean; distribution: Histogram };
type Stats = Array<{ qid: string; text: string; facility: number | null; discrimination: number | null; skipped: number | null; mostChosenWrong: string | null; flags: string[] }>;
type Fairness = { simulations: number; naive: { distribution: Histogram }; blueprint: { distribution: Histogram }; basis?: string };
type Pair = { candidates: string[]; matchingWrongAnswers: number; questionsCompared: number; label: string };

function Histogram({ bins, label }: { bins: Histogram; label: string }) {
  const max = Math.max(1, ...bins.map(({ count }) => count));
  return <div className="charts" aria-label={label}>{bins.map((bin) => <div key={bin.from}><span>{bin.from}–{bin.to}%</span>
    <meter min={0} max={max} value={bin.count} aria-label={`${bin.from} to ${bin.to} percent`} /><span>{bin.count}</span></div>)}</div>;
}

export function AnalyticsPanel({ examId }: { examId: string }) {
  const api = "/api/exams/" + examId;
  const summary = useResource<Summary>(api + "/analytics");
  const items = useResource<Stats>(api + "/analytics/items");
  const fairness = useResource<Fairness>(api + "/analytics/fairness");
  const collusion = useResource<Pair[]>(api + "/analytics/collusion");
  const data = summary.data;
  return <div className="stack"><Feedback error={summary.error || items.error || fairness.error || collusion.error} pending={summary.pending} />
    <section className="panel"><div className="section-row"><h2>Exam analytics</h2><div className="actions">
      <a className="button" href={api + "/report/pdf"}>Summary PDF</a>{data?.published && <a className="button" href={api + "/analytics/export/moodle.csv"}>Moodle CSV</a>}</div></div>
      {data && <><p>{data.count} graded · Mean {data.mean ?? "—"} · Median {data.median ?? "—"} · Range {data.min ?? "—"}–{data.max ?? "—"} · Pass rate {data.passRate === null ? "—" : Math.round(data.passRate * 100) + "%"}</p>
        <Histogram bins={data.distribution} label="Score distribution" /></>}
    </section>
    <section className="panel"><h2>Item analysis</h2><DataTable headers={["Question", "Facility", "Discrimination", "Skipped", "Most-used wrong choice", "Review"]} rows={(items.data ?? []).map((row) => [
      row.text, row.facility ?? "—", row.discrimination ?? "—", row.skipped === null ? "—" : Math.round(row.skipped * 100) + "%",
      row.mostChosenWrong ?? "—", <span key="flags" className={row.flags.includes("Check answer key") ? "danger" : ""}>{row.flags.join(", ") || "—"}</span>,
    ])} /></section>
    <ClassInsights examId={examId} />
    <AgreementPanel examId={examId} />
    <section className="panel"><h2>Paper fairness</h2>{fairness.data?.simulations ? <>
      <p>{fairness.data.simulations} simulations · {fairness.data.basis}</p><div className="grid">
        <div><h3>Blueprint sampling</h3><Histogram bins={fairness.data.blueprint.distribution} label="Blueprint difficulty" /></div>
        <div><h3>Naive random sampling</h3><Histogram bins={fairness.data.naive.distribution} label="Naive difficulty" /></div></div></> : <p className="empty">A valid blueprint and question pool are required.</p>}</section>
    <section className="panel"><h2>Answer-sharing review</h2><DataTable headers={["Candidates", "Matching wrong answers", "Compared", "Signal"]} rows={(collusion.data ?? []).map((row) => [
      row.candidates.join(" and "), row.matchingWrongAnswers, row.questionsCompared, row.label,
    ])} /></section>
    <WrittenSimilarity examId={examId} />
  </div>;
}
