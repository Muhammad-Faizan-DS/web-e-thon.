"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowRight, Clock } from "lucide-react";
import type { ExamType } from "@/lib/contracts/core";
import { DateChip, LocalTime } from "@/components/fun/local-time";
import { Status } from "./common";

export type ExamListRow = {
  id: string; title: string; course: string; examType: ExamType; startsAt: string; endsAt: string; durationMin: number;
  status: "draft" | "scheduled" | "open" | "closed" | "results_published";
};
const filters = [["all", "All"], ["open", "Live"], ["scheduled", "Scheduled"], ["draft", "Drafts"],
  ["closed", "Closed"], ["results_published", "Results out"]] as const;
const toneOf: Record<ExamListRow["status"], string> = { open: "mint", scheduled: "sky", draft: "sun", closed: "lilac", results_published: "pink" };

export function ExamDirectory({ exams, requestsLink }: { exams: ExamListRow[]; requestsLink?: React.ReactNode }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<string>("all");
  const visible = exams.filter((exam) => (status === "all" || exam.status === status) &&
    `${exam.title} ${exam.course}`.toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="panel">
    <div className="section-row"><h2>All exams</h2>{requestsLink}</div>
    <div className="directory-controls">
      <div className="filter-pills" role="group" aria-label="Filter by status">
        {filters.map(([value, label]) => {
          const n = value === "all" ? exams.length : exams.filter((exam) => exam.status === value).length;
          return <button key={value} type="button" aria-pressed={status === value} className={value === "all" ? undefined : `tone-${toneOf[value]}`}
            onClick={() => setStatus(value)}>{label}<span className="count">{n}</span></button>;
        })}
      </div>
      <label className="directory-search"><span className="sr-only">Search exams</span>
        <input type="search" value={query} placeholder="Search title or course…" onChange={(event) => setQuery(event.target.value)} /></label>
    </div>
    {visible.length ? <ul className="exam-cards">{visible.map((exam) => <li key={exam.id} className={`exam-card tone-${toneOf[exam.status]}`}>
      <DateChip value={exam.startsAt} />
      <div className="exam-card-body">
        <Link href={"/examiner/exams/" + exam.id + "?tab=questions"} className="exam-card-title">{exam.title}</Link>
        <small>{exam.course ? exam.course + " · " : ""}<span className="capitalize">{exam.examType}</span> · <LocalTime value={exam.startsAt} options={{ timeStyle: "short" }} />
          {" – "}<LocalTime value={exam.endsAt} options={{ dateStyle: "medium", timeStyle: "short" }} /></small>
      </div>
      <span className="duration-chip"><Clock aria-hidden="true" size={13} />{exam.durationMin} min</span>
      <Status value={exam.status} />
      <Link className="button exam-card-cta" href={"/examiner/exams/" + exam.id + (exam.status === "open" ? "?tab=monitor" : "?tab=questions")}>
        {exam.status === "open" ? "Monitor" : "Open"}<ArrowRight aria-hidden="true" size={15} /></Link>
    </li>)}</ul> : <p className="empty">{exams.length ? "No exams match these filters." : "Create your first exam to start adding questions."}</p>}
  </section>;
}
