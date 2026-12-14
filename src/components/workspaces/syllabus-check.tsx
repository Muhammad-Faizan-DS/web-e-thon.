"use client";

import { Feedback } from "./common";
import { useResource } from "./client";

/** Out-of-syllabus detector: each question compared with what was taught. A prompt to check, never a block. */
type Verdict = "taught" | "partly" | "not_found";
type Checked = { questionId: string; number: number; text: string; topic: string; verdict: Verdict; topicTaught: boolean;
  found: number; terms: number; missing: string[]; foundIn: string[] };
type Report = { basis: { course: { code: string; title: string; weeks: number } | null; lectureFiles: string[]; parts: number };
  questions: Checked[]; notFound: number; partly: number };

const label: Record<Verdict, string> = { taught: "Taught", partly: "Partly found", not_found: "Not found in what was taught" };

export function SyllabusCheck({ examId }: { examId: string }) {
  const report = useResource<Report>(`/api/exams/${examId}/syllabus-check`);
  const data = report.data;
  const flagged = data?.questions.filter(({ verdict }) => verdict !== "taught") ?? [];
  return <details className="panel rechecks" open={flagged.length > 0}>
    <summary><h3>Out-of-syllabus check{data && data.basis.parts ? ` (${flagged.length} to check)` : ""}</h3></summary>
    <p className="muted">Each question is compared with what was taught: the course page for this exam&apos;s course code and the lecture files in
      Exam Studio. A question is highlighted when its topic was not taught and most of its key terms appear nowhere in that material.
      It may still be fair (taught in class, or a prerequisite); you decide.</p>
    <Feedback error={report.error} pending={report.pending} />
    {data && (!data.basis.parts
      ? <p className="empty">Nothing to compare with yet. Add the weeks you taught on the course page, or upload lecture files in Exam Studio.</p>
      : <>
        <p>Compared with {[data.basis.course && `${data.basis.course.code} course page (${data.basis.course.weeks} weeks)`,
          data.basis.lectureFiles.length > 0 && `${data.basis.lectureFiles.length} lecture file${data.basis.lectureFiles.length === 1 ? "" : "s"}`]
          .filter(Boolean).join(" and ")}. {data.questions.length - flagged.length} of {data.questions.length} questions look taught.</p>
        {!flagged.length ? <p className="empty">Every question matches what was taught.</p>
          : <div aria-live="polite">{flagged.map((item) => <article key={item.questionId} className="similar-pair">
            <p><strong>Q{item.number}</strong> · {item.topic} · <span className={item.verdict === "not_found" ? "warn-text" : ""}>{label[item.verdict]}</span></p>
            <p className="similar-question">{item.text}</p>
            <p>{item.found} of {item.terms} key terms found{item.foundIn.length > 0 && <> (in {item.foundIn.join(", ")})</>}.
              {item.missing.length > 0 && <> Not found: {item.missing.join(", ")}.</>}</p>
          </article>)}</div>}
      </>)}
  </details>;
}
