"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Feedback, Heading, Status } from "./common";
import { request, useAction, useResource } from "./client";
import { ExamQuestions } from "./exam-questions";
import { QuestionQuality, type QualityReport } from "./question-quality";
import { TimeSimulator } from "./time-simulator";
import { AnswerLeakage } from "./answer-leakage";
import { SyllabusCheck } from "./syllabus-check";
import { ExamBuilder, type ExamDetail } from "./exam-builder";
import { AnalyticsPanel, GradingPanel, MonitorPanel } from "./exam-operations";
import { RequestsPanel } from "./administrator";
import { DisputesPanel } from "./disputes";
import { AttemptWorkspace } from "./workspace";
import { isDesktop } from "./device";
import { InvitePanel } from "./invite-picker";
import { KeysPanel } from "./keys-panel";
import { ExamStudio } from "./exam-studio";
import { ExaminerCourse, ExaminerCourses, NewCourse } from "./courses";
import { Gradebook } from "./gradebook";
import { CloReport } from "./clo-report";

const tools: Array<[string, string]> = [
  ["Questions", "questions"], ["Exam Studio", "studio"], ["Settings", "settings"], ["Candidates & keys", "candidates"],
  ["Live monitor", "monitor"], ["Grading & results", "grading"], ["Analytics", "analytics"],
];

export function Examiner({ section, examId, attemptId, tab, userId, name, courseId }: {
  section?: string; examId?: string; attemptId?: string; tab?: string; userId: string; name: string; courseId?: string;
}) {
  if (examId && attemptId) return <AttemptWorkspace key={attemptId} attemptId={attemptId} userId={userId} name={name} back={"/examiner/exams/" + examId} sandbox />;
  if (section === "requests") return <><Breadcrumb current="Re-attempt requests" /><RequestsPanel admin={false} /></>;
  if (section === "disputes") return <DisputesPanel role="examiner" />;
  if (section === "courses") return courseId === "new" ? <NewCourse code={tab} /> : courseId ? (tab === "gradebook" ? <Gradebook courseId={courseId} /> : tab === "clo" ? <CloReport courseId={courseId} /> : <ExaminerCourse key={courseId} courseId={courseId} />) : <ExaminerCourses />;
  if (examId === "new") return <ExamBuilder />;
  if (examId) return <ManageExam key={examId} examId={examId} tab={tab} userId={userId} />;
  return <><Breadcrumb current="Exam tools" /><Heading title="Exam tools" note="Open one of your exams to manage its questions and settings." /></>;
}

function Breadcrumb({ current }: { current: string }) {
  return <nav className="exam-crumbs" aria-label="Breadcrumb"><Link href="/examiner">Exams</Link><span aria-hidden="true">/</span><span aria-current="page">{current}</span></nav>;
}

function ManageExam({ examId, tab, userId }: { examId: string; tab?: string; userId: string }) {
  const path = "/examiner/exams/" + examId;
  const api = "/api/exams/" + examId;
  const detail = useResource<ExamDetail>("/api/exams?id=" + examId);
  const checklist = useResource<Checklist>(api + "/checklist");
  const refresh = async () => { await Promise.all([detail.reload(), checklist.reload()]); };
  const action = useAction(refresh);
  const router = useRouter();
  const exam = detail.data;
  const current = tools.some(([, key]) => key === tab) ? tab! : "questions";

  async function sandbox() {
    const result = await action.run(() => request<{ id: string; sessionId: string }>(api + "/attempts", "POST", { sandbox: true, deviceCheck: isDesktop() }), "Sandbox ready.");
    if (!result) return;
    sessionStorage.setItem(`secureexam:${userId}:${result.data.id}`, result.data.sessionId);
    router.push(path + "?attempt=" + result.data.id);
  }

  return <>
    <Breadcrumb current={exam?.title ?? "Manage exam"} />
    <div className="heading exam-heading">
      <div><h1>{exam?.title ?? "Manage exam"}</h1>
        {exam && <div className="exam-meta"><Status value={exam.resultsPublished ? "results_published" : exam.status} />
          {exam.course && <span>{exam.course}</span>}<span>{exam.durationMin} min</span><span>{exam.totalMarks} marks</span></div>}</div>
      {exam && <div className="actions exam-actions">
        <button disabled={action.busy || !checklist.data?.canPublish} onClick={() => void sandbox()}>Sandbox preview</button>
        {exam.status === "draft" ? <button className="primary" disabled={action.busy || !checklist.data?.canPublish}
          onClick={() => void action.run(() => request(api + "/publish", "POST"), "Exam published.")}>Publish exam</button>
          : !exam.frozenAt && <button disabled={action.busy} onClick={() => void action.run(() => request(api + "/unpublish", "POST"), "Exam returned to draft.")}>Unpublish</button>}
      </div>}
    </div>
    <Feedback error={detail.error || action.error || checklist.error} pending={detail.pending} note={action.note} />
    {exam && <>
      <nav className="exam-tabs" aria-label="Exam tools">{tools.map(([label, key]) =>
        <Link key={key} href={path + "?tab=" + key} aria-current={key === current ? "page" : undefined}>{label}</Link>)}</nav>
      {current === "questions" && <><ExamQuestions exam={exam} reload={refresh} flagged={checklist.data?.quality?.flagged} />
        <PublishChecklist checklist={checklist.data} /><QuestionQuality report={checklist.data?.quality} /><SyllabusCheck examId={examId} /><AnswerLeakage examId={examId} /><TimeSimulator examId={examId} /></>}
      {current === "studio" && <ExamStudio examId={examId} />}
      {current === "settings" && <><ExamBuilder exam={exam} reload={refresh} /><PublishChecklist checklist={checklist.data} /></>}
      {current === "candidates" && <Enrollments exam={exam} reload={detail.reload} />}
      {current === "monitor" && <MonitorPanel examId={examId} />}
      {current === "grading" && <GradingPanel exam={exam} reload={detail.reload} />}
      {current === "analytics" && <AnalyticsPanel examId={examId} />}
    </>}
  </>;
}

type Checklist = { canPublish: boolean; issues: string[]; paper?: { questions: number; marks: number; totalMarks: number };
  sections?: Array<{ title: string; poolQuestions: number; paperQuestions: number; paperMarks: number; drawsSubset: boolean }>;
  quality?: QualityReport };

function PublishChecklist({ checklist }: { checklist?: Checklist }) {
  if (!checklist) return null;
  return <section className="panel publish-checklist">
    <h2>Publish checklist</h2>
    {checklist.canPublish ? <p className="notice">Ready to publish.</p> : <ul>{checklist.issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>}
    {checklist.paper && <p>Each candidate paper: <strong>{checklist.paper.questions} questions · {checklist.paper.marks} marks</strong> (exam total {checklist.paper.totalMarks}).</p>}
    {checklist.sections?.some((section) => section.drawsSubset) && <ul className="muted">{checklist.sections.filter((section) => section.drawsSubset).map((section) =>
      <li key={section.title}>{section.title}: draws {section.paperQuestions} of {section.poolQuestions} questions per candidate, seeded by their activation key.</li>)}</ul>}
  </section>;
}

function Enrollments({ exam, reload }: { exam: ExamDetail; reload: () => Promise<void> }) {
  const api = "/api/exams/" + exam.id;
  const job = useAction(reload);
  const [refresh, setRefresh] = useState(0);
  const [reason, setReason] = useState("");
  const invited = async () => { await reload(); setRefresh((value) => value + 1); };
  const published = exam.status === "published";
  return <div className="stack">{published && <InvitePanel examId={exam.id} onInvited={invited} />}
    <Feedback error={job.error} note={job.note} />
    <div className="layout"><KeysPanel examId={exam.id} title={exam.title} published={published} refresh={refresh}
      selection={(selected, done) => <div className="compact remove-row no-print"><label>Reason for removing {selected.length} selected
        <input value={reason} onChange={(event) => setReason(event.target.value)} minLength={10} maxLength={1000} placeholder="At least 10 characters, shared with the candidate" /></label>
        <button className="danger" disabled={job.busy || reason.trim().length < 10} onClick={() => void job.run(async () => {
          for (const enrollmentId of selected) await request(api + "/enrollments/remove", "POST", { enrollmentId, reason });
          setReason(""); await done();
        }, "Removed. The candidates and administrators were notified with your reason.")}>Remove from exam</button></div>} />
    <section className="panel no-print"><h2>Accommodations</h2>
      <p className="muted">Set extra time and paste when you send invites. A camera exception can be granted here once someone is invited.</p>
      {exam.enrollments.length > 0 && <details><summary>Camera exception</summary><form onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        void job.run(() => request(api + "/camera-exception", "POST", {
          enrollmentId: data.get("id"), enabled: data.get("enabled") === "yes", reason: data.get("reason"),
        }), "Camera accommodation updated.");
      }}><label>Candidate<select name="id">{exam.enrollments.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></label>
        <label>Exception<select name="enabled"><option value="yes">Grant</option><option value="no">Remove</option></select></label>
        <label>Reason<input required minLength={3} name="reason" /></label><button disabled={job.busy}>Save exception</button></form></details>}
    </section></div></div>;
}
