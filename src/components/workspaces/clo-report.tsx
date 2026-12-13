"use client";

import Link from "next/link";
import { useState } from "react";
import { Feedback, Heading } from "./common";
import { useResource } from "./client";

/** CLO report (PRD §24.13): attainment per course learning outcome, for the examiner and for the student's own results. */
type Outcome = {
  id: string; text: string; topics: string[]; questions: number; exams: string[]; percent: number | null; earned: number; max: number; pending: number;
  students: number; meeting: number; meetingPercent: number | null; byExam: Array<{ examId: string; percent: number | null; answers: number }>;
};
type Report = {
  course: { id: string; code: string; title: string }; threshold: number;
  exams: Array<{ id: string; title: string; examType: string; resultsPublished: boolean }>;
  outcomes: Outcome[]; unmapped: { questions: number; topics: string[] }; topics: Array<{ name: string; questions: number; outcomes: string[] }>;
  students: Array<{ id: string; name: string; email: string; section: string | null; outcomes: Record<string, number | null> }>;
};

const THRESHOLDS = [40, 50, 60, 70] as const;
const pct = (value: number | null) => value === null ? "—" : `${value}%`;

function Bar({ value, label }: { value: number | null; label: string }) {
  return <span className="clo-bar" role="img" aria-label={`${label}: ${pct(value)}`}><span style={{ width: `${Math.max(0, Math.min(100, value ?? 0))}%` }} /></span>;
}

export function CloReport({ courseId }: { courseId: string }) {
  const [threshold, setThreshold] = useState(50);
  const report = useResource<Report>(`/api/courses/${courseId}/clo?threshold=${threshold}`);
  const data = report.data;
  const examTitle = (id: string) => data?.exams.find((exam) => exam.id === id)?.title ?? "Exam";
  const mappedAny = data?.outcomes.some((outcome) => outcome.questions > 0);
  return <>
    <nav className="exam-crumbs" aria-label="Breadcrumb"><Link href="/examiner/courses">Courses</Link><span aria-hidden="true">/</span>
      <Link href={`/examiner/courses/${courseId}`}>{data?.course.code ?? "Course"}</Link><span aria-hidden="true">/</span><span aria-current="page">CLO report</span></nav>
    <Heading title={data ? `${data.course.code} CLO report` : "CLO report"}
      note="How well each course learning outcome was attained, from graded answers. Includes exams whose results are not published yet; written answers still waiting for a mark are left out, not counted as zero."
      action={data && data.students.length > 0 && <a className="button" href={`/api/courses/${courseId}/clo/csv?threshold=${threshold}`} download>Download CSV</a>} />
    <Feedback error={report.error} pending={report.pending && !data} />
    {data && <div className="stack">
      {data.outcomes.length === 0 ? <section className="panel"><p className="empty">This course page has no learning outcomes yet. <Link href={`/examiner/courses/${courseId}`}>Add them on the course page</Link>.</p></section> : <>
        {!mappedAny && <section className="panel course-warning" role="note">No exam questions are mapped to an outcome yet. On the course page, choose <strong>Edit page</strong> and add the question topics each outcome assesses (or tag questions with the outcome id, e.g. “CLO1”).</section>}
        <section className="panel clo-controls"><label>A student meets an outcome at
          <select value={threshold} onChange={(event) => setThreshold(Number(event.target.value))}>{THRESHOLDS.map((value) => <option key={value} value={value}>{value}% or more</option>)}</select></label>
          <p className="muted">{data.students.length} student{data.students.length === 1 ? "" : "s"} with graded work · {data.exams.length} exam{data.exams.length === 1 ? "" : "s"}</p></section>
        <ul className="clo-list">{data.outcomes.map((outcome) => <li key={outcome.id} className="panel clo-card">
          <div className="clo-head"><span className="course-clo">{outcome.id}</span><p>{outcome.text}</p></div>
          {outcome.questions === 0 ? <p className="muted">Not assessed yet: no exam question is mapped to this outcome.</p> : <>
            <div className="clo-figures">
              <div><span className="clo-label">Attainment</span><strong className="clo-big">{pct(outcome.percent)}</strong><Bar value={outcome.percent} label={`${outcome.id} attainment`} />
                <span className="muted">{outcome.earned} of {outcome.max} marks</span></div>
              <div><span className="clo-label">Students at {data.threshold}% or more</span><strong className="clo-big">{pct(outcome.meetingPercent)}</strong>
                <Bar value={outcome.meetingPercent} label={`${outcome.id} students meeting the threshold`} /><span className="muted">{outcome.meeting} of {outcome.students}</span></div>
            </div>
            <p className="muted clo-meta">{outcome.questions} question{outcome.questions === 1 ? "" : "s"} in {outcome.exams.length} exam{outcome.exams.length === 1 ? "" : "s"}
              {outcome.topics.length > 0 && <> · topics: {outcome.topics.join(", ")}</>}{outcome.pending > 0 && <> · {outcome.pending} written answer{outcome.pending === 1 ? "" : "s"} waiting for a mark</>}</p>
            {outcome.byExam.length > 1 && <ul className="clo-exams">{outcome.byExam.map((part) => <li key={part.examId}><span>{examTitle(part.examId)}</span><span>{part.answers ? pct(part.percent) : <span className="muted">no graded answers yet</span>}</span></li>)}</ul>}
          </>}
        </li>)}</ul>
        {data.unmapped.questions > 0 && <section className="panel" role="note"><h2>Not mapped to any outcome</h2>
          <p>{data.unmapped.questions} question{data.unmapped.questions === 1 ? "" : "s"} on this course&apos;s exams {data.unmapped.questions === 1 ? "is" : "are"} not counted in any outcome.
            Topics: {data.unmapped.topics.join(", ")}. <Link href={`/examiner/courses/${courseId}`}>Map them on the course page</Link>.</p></section>}
        {data.students.length > 0 && mappedAny && <details className="panel clo-students"><summary>Each student by outcome</summary>
          <div className="table-scroll"><table><thead><tr><th scope="col">Student</th>{data.outcomes.map((outcome) => <th scope="col" key={outcome.id}>{outcome.id}</th>)}</tr></thead>
            <tbody>{data.students.map((student) => <tr key={student.id}><th scope="row">{student.name}<span className="gradebook-sub">{student.section ?? student.email}</span></th>
              {data.outcomes.map((outcome) => { const value = student.outcomes[outcome.id];
                return <td key={outcome.id} data-below={value !== null && value < data.threshold ? "true" : undefined}>{pct(value)}</td>; })}</tr>)}</tbody></table></div>
        </details>}
      </>}
    </div>}</>;
}

type Mine = { outcomes: Array<{ id: string; text: string; percent: number | null; earned: number; max: number; pending: number }> };

export function MyOutcomes({ courseId }: { courseId: string }) {
  const mine = useResource<Mine>(`/api/candidate/courses/${courseId}/clo`);
  const assessed = mine.data?.outcomes.filter((outcome) => outcome.max > 0) ?? [];
  return <section className="panel" aria-labelledby="my-clo-heading"><h2 id="my-clo-heading">Your progress by learning outcome</h2>
    <Feedback error={mine.error} pending={mine.pending} />
    {mine.data && (assessed.length === 0 ? <p className="empty">Nothing to show yet. This appears once results that assess the course outcomes are published.</p> : <>
      <ul className="clo-mine">{mine.data.outcomes.map((outcome) => <li key={outcome.id}>
        <span className="course-clo">{outcome.id}</span><span className="clo-mine-text">{outcome.text}</span>
        {outcome.max > 0 ? <><Bar value={outcome.percent} label={`${outcome.id}`} /><strong>{pct(outcome.percent)}</strong></> : <span className="muted">Not assessed yet</span>}
      </li>)}</ul>
      <p className="muted">From your published results only: the marks you earned on questions that assess each outcome.</p>
    </>)}
  </section>;
}
