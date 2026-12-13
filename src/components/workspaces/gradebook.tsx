"use client";

import Link from "next/link";
import { useState } from "react";
import { Feedback, Heading, formatDate } from "./common";
import { useResource } from "./client";

/** Course gradebook (PRD §24.13): the examiner's class table and the student's own marks. */
type CellState = "graded" | "awaiting_grading" | "in_progress" | "voided" | "missed" | "not_yet_taken" | "not_enrolled" | "results_pending";
type Cell = { state: CellState; score: number | null; published: boolean };
type Total = { score: number; max: number; percent: number | null; graded: number };
type BookExam = { id: string; title: string; examType: string; startsAt: string; totalMarks: number; resultsPublished: boolean;
  enrolled: number; graded: number; awaiting: number; meanPercent: number | null };
type Book = { course: { id: string; code: string; title: string }; exams: BookExam[]; sections: string[];
  rows: Array<{ candidateId: string; name: string; email: string; section: string | null; cells: Record<string, Cell>; total: Total }> };

const label: Record<CellState, string> = { graded: "", awaiting_grading: "Awaiting grading", in_progress: "In progress", voided: "Voided",
  missed: "Missed", not_yet_taken: "Not yet taken", not_enrolled: "—", results_pending: "Results not published yet" };
const pct = (value: number | null) => value === null ? "—" : `${value}%`;
const marks = (value: number) => Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0$/, "");

export function Gradebook({ courseId }: { courseId: string }) {
  const book = useResource<Book>(`/api/courses/${courseId}/gradebook`);
  const [section, setSection] = useState("");
  const [query, setQuery] = useState("");
  const data = book.data;
  const rows = data?.rows.filter((row) => (!section || row.section === section)
    && (!query || `${row.name} ${row.email}`.toLowerCase().includes(query.trim().toLowerCase()))) ?? [];
  return <>
    <nav className="exam-crumbs" aria-label="Breadcrumb"><Link href="/examiner/courses">Courses</Link><span aria-hidden="true">/</span>
      <Link href={`/examiner/courses/${courseId}`}>{data?.course.code ?? "Course"}</Link><span aria-hidden="true">/</span><span aria-current="page">Gradebook</span></nav>
    <Heading title={data ? `${data.course.code} gradebook` : "Gradebook"}
      note="Every student's mark in each exam of this course. Marks so far add the graded exams only; an exam not graded yet is not counted as zero."
      action={data && data.rows.length > 0 && <a className="button" href={`/api/courses/${courseId}/gradebook/csv`} download>Download CSV</a>} />
    <Feedback error={book.error} pending={book.pending} />
    {data && (data.exams.length === 0 ? <section className="panel"><p className="empty">No published exams use the code {data.course.code} yet. Practice exams are not listed.</p></section>
      : <section className="panel gradebook">
        <div className="gradebook-tools">
          <label>Find a student<input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name or email" /></label>
          {data.sections.length > 0 && <label>Class section<select value={section} onChange={(event) => setSection(event.target.value)}>
            <option value="">All sections</option>{data.sections.map((name) => <option key={name}>{name}</option>)}</select></label>}
          <p className="muted" aria-live="polite">{rows.length} of {data.rows.length} student{data.rows.length === 1 ? "" : "s"}</p>
        </div>
        <div className="table-scroll gradebook-scroll"><table>
          <caption className="sr-only">Marks by student and exam</caption>
          <thead><tr><th scope="col">Student</th>
            {data.exams.map((exam) => <th scope="col" key={exam.id}><Link href={`/examiner/exams/${exam.id}`}>{exam.title}</Link>
              <span className="gradebook-sub">{exam.examType} · /{exam.totalMarks}{exam.resultsPublished ? "" : " · not published"}</span></th>)}
            <th scope="col">Marks so far</th></tr></thead>
          <tbody>{rows.map((row) => <tr key={row.candidateId}>
            <th scope="row"><span className="gradebook-name">{row.name}</span><span className="gradebook-sub">{row.email}{row.section ? ` · ${row.section}` : ""}</span></th>
            {data.exams.map((exam) => {
              const cell = row.cells[exam.id];
              return <td key={exam.id} data-state={cell.state}>{cell.state === "graded" && cell.score !== null
                ? <><strong>{marks(cell.score)}</strong><span className="gradebook-sub">{pct(Math.round(cell.score / exam.totalMarks * 1000) / 10)}</span></>
                : <span className="gradebook-state">{label[cell.state]}</span>}</td>;
            })}
            <td className="gradebook-total">{row.total.graded ? <><strong>{marks(row.total.score)} / {row.total.max}</strong><span className="gradebook-sub">{pct(row.total.percent)} · {row.total.graded} exam{row.total.graded === 1 ? "" : "s"}</span></> : "—"}</td>
          </tr>)}</tbody>
          <tfoot><tr><th scope="row">Class average</th>
            {data.exams.map((exam) => <td key={exam.id}><strong>{pct(exam.meanPercent)}</strong>
              <span className="gradebook-sub">{exam.graded} of {exam.enrolled} graded{exam.awaiting ? ` · ${exam.awaiting} waiting` : ""}</span></td>)}
            <td /></tr></tfoot>
        </table></div>
      </section>)}</>;
}

type MyGrades = { exams: Array<{ id: string; title: string; examType: string; startsAt: string; totalMarks: number; state: CellState; score: number | null; percent: number | null }>; total: Total };

export function MyGrades({ courseId }: { courseId: string }) {
  const grades = useResource<MyGrades>(`/api/candidate/courses/${courseId}/grades`);
  const data = grades.data;
  return <section className="panel" aria-labelledby="grades-heading"><h2 id="grades-heading">Your marks</h2>
    <Feedback error={grades.error} pending={grades.pending} />
    {data && (data.exams.length === 0 ? <p className="empty">No graded exams in this course yet.</p> : <>
      {data.total.graded > 0 && <p className="grades-total"><strong>{marks(data.total.score)} / {data.total.max}</strong> so far ({pct(data.total.percent)})
        <span className="muted"> · across {data.total.graded} exam{data.total.graded === 1 ? "" : "s"} with published results</span></p>}
      <ul className="course-papers">{data.exams.map((exam) => <li key={exam.id}>
        <span className="grades-row"><strong>{exam.title}</strong>
          <span>{exam.score !== null ? <><strong>{marks(exam.score)} / {exam.totalMarks}</strong> <span className="muted">({pct(exam.percent)})</span></> : <span className="muted">{label[exam.state]}</span>}</span></span>
        <span className="muted">{exam.examType} · {formatDate(exam.startsAt)}</span></li>)}</ul>
      <p className="muted">Only results your examiner has published are shown. <Link href="/candidate/results">Full results and feedback</Link></p>
    </>)}
  </section>;
}
