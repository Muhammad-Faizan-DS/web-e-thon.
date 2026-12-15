"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { BookOpen, FileText, Link2, PlayCircle, Presentation } from "lucide-react";
import { Feedback, Heading, Status, formatDate } from "./common";
import { RequestError, request, useAction, useResource } from "./client";
import { CoursePractice } from "./course-practice";
import { AiExaminer } from "./ai-examiner";
import { MockExam } from "./mock-exam";
import { PracticePacks } from "./practice-packs";
import { courseInput } from "@/lib/contracts/courses";
import { MyGrades } from "./gradebook";
import { MyOutcomes } from "./clo-report";

/** Course hub (PRD §24.13): course pages (syllabus, outcomes, weekly plan) and past papers. */
type Outcome = { id: string; text: string; topics?: string[] };
type MaterialKind = "slides" | "reading" | "video" | "notes" | "link";
type Material = { title: string; url: string; kind: MaterialKind; note: string };
type Week = { week: number; topic: string; notes: string; outcomes: string[]; materials?: Material[] };
const KINDS: Array<[MaterialKind, string]> = [["slides", "Slides"], ["reading", "Reading"], ["video", "Video"], ["notes", "Notes"], ["link", "Link"]];
const kindIcon: Record<MaterialKind, typeof Link2> = { slides: Presentation, reading: BookOpen, video: PlayCircle, notes: FileText, link: Link2 };
type CourseFields = { code: string; title: string; description: string; term: string; outcomes: Outcome[]; weeks: Week[] };
type PaperQuestion = {
  number: number; section: string; type: "single" | "multi" | "written"; text: string; marks: number; topic?: string;
  options: Array<{ id: string; text: string; isCorrect?: boolean }>;
  rubric?: { criteria: Array<{ label: string; points: number; guidance?: string }>; modelAnswer: string | null };
};

function Crumbs({ root, items }: { root: [string, string]; items: Array<[string, string?]> }) {
  return <nav className="exam-crumbs" aria-label="Breadcrumb"><Link href={root[1]}>{root[0]}</Link>
    {items.map(([label, href]) => <span key={label} className="course-crumb"><span aria-hidden="true">/</span>
      {href ? <Link href={href}>{label}</Link> : <span aria-current="page">{label}</span>}</span>)}</nav>;
}

/** Which materials the student has ticked off, on this device only. */
function useDoneMaterials(courseId?: string) {
  const key = courseId ? `fairmark:materials:${courseId}` : null;
  const [done, setDone] = useState<string[]>(() => {
    if (!key) return [];
    try { return JSON.parse(localStorage.getItem(key) ?? "[]") as string[]; } catch { return []; }
  });
  const toggle = (id: string, value: boolean) => {
    const next = value ? [...new Set([...done, id])] : done.filter((item) => item !== id);
    setDone(next);
    try { if (key) localStorage.setItem(key, JSON.stringify(next)); } catch { /* private mode: not kept */ }
  };
  return { done, toggle };
}

function Materials({ week, items, track }: { week: number; items: Material[]; track?: ReturnType<typeof useDoneMaterials> }) {
  return <ul className="course-materials" aria-label={`Week ${week} materials`}>{items.map((item) => {
    const Icon = kindIcon[item.kind] ?? Link2;
    const id = `${week}|${item.url}`;
    const done = track?.done.includes(id);
    return <li key={id} data-done={done ? "true" : undefined}>
      {track && <input type="checkbox" checked={done} aria-label={`Mark "${item.title}" as done`} onChange={(event) => track.toggle(id, event.target.checked)} />}
      <span className="course-material-icon" data-kind={item.kind}><Icon aria-hidden="true" size={15} /></span>
      <span><a href={item.url} target="_blank" rel="noopener noreferrer">{item.title}<span className="sr-only"> (opens in a new tab)</span></a>
        <span className="course-material-meta">{KINDS.find(([kind]) => kind === item.kind)?.[1]} · {(() => { try { return new URL(item.url).hostname.replace(/^www\./, ""); } catch { return ""; } })()}</span>
        {item.note && <span className="muted course-material-note">{item.note}</span>}</span>
    </li>;
  })}</ul>;
}

function Syllabus({ course, trackId }: { course: CourseFields; trackId?: string }) {
  const weeks = [...course.weeks].sort((a, b) => a.week - b.week);
  const track = useDoneMaterials(trackId);
  const all = weeks.flatMap((item) => (item.materials ?? []).map((material) => `${item.week}|${material.url}`));
  const doneCount = all.filter((id) => track.done.includes(id)).length;
  return <div className="stack">
    {course.description && <section className="panel"><h2>About this course</h2><p className="course-description">{course.description}</p></section>}
    <section className="panel" aria-labelledby="clo-heading"><h2 id="clo-heading">Course learning outcomes</h2>
      {course.outcomes.length ? <ul className="course-outcomes">{course.outcomes.map((item) => <li key={item.id}>
        <span className="course-clo">{item.id}</span><span>{item.text}</span></li>)}</ul> : <p className="empty">No learning outcomes listed yet.</p>}
    </section>
    <section className="panel" aria-labelledby="weeks-heading"><h2 id="weeks-heading">Weekly plan</h2>
      {trackId && all.length > 0 && <p className="muted course-materials-progress" aria-live="polite">{doneCount} of {all.length} material{all.length === 1 ? "" : "s"} done (kept on this device)</p>}
      {weeks.length ? <ol className="course-weeks">{weeks.map((item) => <li key={item.week}>
        <span className="course-week-no">Week {item.week}</span>
        <div><strong>{item.topic}</strong>{item.notes && <p className="muted">{item.notes}</p>}
          {item.outcomes.length > 0 && <p className="course-week-clos">{item.outcomes.map((id) => <span key={id} className="course-clo">{id}</span>)}</p>}
          {(item.materials?.length ?? 0) > 0 && <Materials week={item.week} items={item.materials!} track={trackId ? track : undefined} />}</div>
      </li>)}</ol> : <p className="empty">No weekly plan yet.</p>}
    </section>
  </div>;
}

/** The questions of a paper; answers and criteria appear only when present in the data (the server decides). */
export function PaperQuestions({ questions }: { questions: PaperQuestion[] }) {
  if (!questions.length) return <p className="empty">This paper has no questions.</p>;
  return <ol className="paper-questions">{questions.map((question, index) => {
    const heading = index === 0 || questions[index - 1].section !== question.section ? question.section : null;
    const showsKey = question.options.some((option) => option.isCorrect !== undefined);
    return <li key={question.number} className="paper-question">
      {heading && <h3 className="paper-section">{heading}</h3>}
      <div className="paper-q-head"><span className="paper-q-no">Q{question.number}.</span><p>{question.text}</p>
        <span className="paper-marks">{question.marks} mark{question.marks === 1 ? "" : "s"}</span></div>
      {question.type !== "written" && <>
        {question.type === "multi" && <p className="muted paper-hint">Select all that apply.</p>}
        <ul className="paper-options">{question.options.map((option, index) => <li key={option.id} data-correct={option.isCorrect ? "true" : undefined}>
          <span className="paper-letter">{String.fromCharCode(65 + index)}</span>{option.text}
          {option.isCorrect && <span className="paper-key">Correct</span>}</li>)}</ul>
        {showsKey && !question.options.some((option) => option.isCorrect) && <p className="muted">No option is marked correct.</p>}
      </>}
      {question.type === "written" && !question.rubric && <div className="paper-lines" aria-hidden="true" />}
      {question.rubric && <div className="paper-rubric"><p className="grading-label">Marking criteria</p>
        <ul>{question.rubric.criteria.map((criterion) => <li key={criterion.label}><strong>{criterion.label}</strong> · {criterion.points} mark{criterion.points === 1 ? "" : "s"}
          {criterion.guidance && <span className="muted"> — {criterion.guidance}</span>}</li>)}</ul>
        {question.rubric.modelAnswer && <><p className="grading-label">Model answer</p><p className="paper-model">{question.rubric.modelAnswer}</p></>}
      </div>}
    </li>;
  })}</ol>;
}

// ── Examiner ─────────────────────────────────────────────────────────────────────────────────────────────────────────

type CourseRow = { id: string; code: string; title: string; term: string; outcomes: number; weeks: number; exams: number; papers: number };

export function ExaminerCourses() {
  const list = useResource<{ ready: boolean; courses: CourseRow[]; suggested: string[] }>("/api/courses");
  const data = list.data;
  return <><Heading title="Courses" note="A page per course: syllabus, learning outcomes, weekly plan, and past papers you release after results are out. Students see the courses they sit exams in."
    action={<Link className="button primary" href="/examiner/courses/new">New course page</Link>} />
    <Feedback error={list.error} pending={list.pending} />
    {data && !data.ready && <section className="panel"><p className="empty">Course pages need a database update. Ask the admin to run the latest migration.</p></section>}
    {data?.ready && <div className="stack">
      {data.suggested.length > 0 && <section className="panel course-suggest" aria-labelledby="suggest-heading"><h2 id="suggest-heading">From your exams</h2>
        <p className="muted">These course codes are on your exams but have no page yet. A page links them automatically by code.</p>
        <div className="actions">{data.suggested.map((code) => <Link key={code} className="button" href={`/examiner/courses/new?code=${encodeURIComponent(code)}`}>Start {code}</Link>)}</div>
      </section>}
      {data.courses.length === 0 ? <section className="panel"><p className="empty">No course pages yet. Start one from a course code above, or create a new one.</p></section>
        : <div className="course-grid">{data.courses.map((course) => <Link key={course.id} className="panel course-card" href={`/examiner/courses/${course.id}`}>
          <span className="course-code">{course.code}</span><strong>{course.title}</strong>{course.term && <span className="muted">{course.term}</span>}
          <span className="course-facts">{course.exams} exam{course.exams === 1 ? "" : "s"} · {course.papers} past paper{course.papers === 1 ? "" : "s"} · {course.outcomes} CLO{course.outcomes === 1 ? "" : "s"} · {course.weeks} week{course.weeks === 1 ? "" : "s"}</span>
        </Link>)}</div>}
    </div>}</>;
}

const blank = (code = ""): CourseFields => ({ code, title: "", description: "", term: "", outcomes: [{ id: "CLO1", text: "" }], weeks: [{ week: 1, topic: "", notes: "", outcomes: [] }] });

export function CourseEditor({ courseId, initial, onSaved }: { courseId?: string; initial?: CourseFields; onSaved?: () => void | Promise<void> }) {
  const router = useRouter();
  const [form, setForm] = useState<CourseFields>(() => initial ? structuredClone(initial) : blank());
  const job = useAction();
  const set = <K extends keyof CourseFields>(key: K, value: CourseFields[K]) => setForm((current) => ({ ...current, [key]: value }));
  // Topics found on the course's exam questions, offered for mapping questions to outcomes (CLO report).
  const examTopics = useResource<{ topics: Array<{ name: string; questions: number }> }>(courseId ? `/api/courses/${courseId}/clo` : null).data?.topics ?? [];
  const setTopics = (index: number, topics: string[]) => set("outcomes", form.outcomes.map((row, at) => at === index ? { ...row, topics } : row));
  const ids = form.outcomes.map((item) => item.id.trim()).filter(Boolean);

  function save(event: FormEvent) {
    event.preventDefault();
    // Only the editable fields: the page record from the server also carries its id, owner and timestamps.
    const payload = { code: form.code, title: form.title, description: form.description, term: form.term, outcomes: form.outcomes.filter((item) => item.id.trim() || item.text.trim())
      .map((item) => ({ id: item.id, text: item.text, topics: [...new Set((item.topics ?? []).map((topic) => topic.trim()).filter(Boolean))] })),
      weeks: form.weeks.filter((item) => item.topic.trim()).map((item) => ({ week: item.week, topic: item.topic, notes: item.notes,
        outcomes: item.outcomes.filter((id) => ids.includes(id)),
        materials: (item.materials ?? []).filter((material) => material.title.trim() || material.url.trim()) })) };
    void job.run(async () => {
      // Same contract as the server, so the examiner sees the exact problem (e.g. a link listed twice) rather than a generic error.
      const checked = courseInput.safeParse(payload);
      if (!checked.success) {
        const issue = checked.error.issues[0];
        throw new Error(issue.path[0] === "code" ? "Use letters, digits, spaces, dots, dashes or slashes in the course code." : issue.message);
      }
      const saved = (await request<{ id: string }>(courseId ? `/api/courses/${courseId}` : "/api/courses", courseId ? "PUT" : "POST", payload)).data;
      if (onSaved) await onSaved(); else router.push(`/examiner/courses/${saved.id}`);
    }, "Course page saved.");
  }

  return <form className="stack course-editor" onSubmit={save}>
    <section className="panel"><h2>Course</h2>
      <div className="course-form-row">
        <label>Course code<input required minLength={2} maxLength={40} value={form.code} onChange={(event) => set("code", event.target.value)} placeholder="DS-101" />
          <small className="muted">Exams with this course code belong to this page.</small></label>
        <label>Title<input required minLength={3} maxLength={200} value={form.title} onChange={(event) => set("title", event.target.value)} placeholder="Data Science Fundamentals" /></label>
        <label>Term<input maxLength={60} value={form.term} onChange={(event) => set("term", event.target.value)} placeholder="Fall 2026" /></label>
      </div>
      <label>Description<textarea rows={4} maxLength={4000} value={form.description} onChange={(event) => set("description", event.target.value)} /></label>
    </section>
    <section className="panel"><h2>Course learning outcomes</h2>
      {form.outcomes.map((item, index) => <div className="course-row" key={index}>
        <label className="course-id-field">Id<input maxLength={12} value={item.id} onChange={(event) => set("outcomes", form.outcomes.map((row, at) => at === index ? { ...row, id: event.target.value } : row))} /></label>
        <label className="course-grow">Outcome<input maxLength={500} value={item.text} placeholder="Students can …"
          onChange={(event) => set("outcomes", form.outcomes.map((row, at) => at === index ? { ...row, text: event.target.value } : row))} /></label>
        <button type="button" className="ghost" aria-label={`Remove outcome ${item.id || index + 1}`} onClick={() => set("outcomes", form.outcomes.filter((_, at) => at !== index))}>Remove</button>
        <label className="course-topics-field">Question topics it assesses <span className="muted">(comma-separated; questions tagged “{item.id || "CLO1"}” count too)</span>
          <input maxLength={2000} value={(item.topics ?? []).join(", ")} placeholder="e.g. Algebra, Linear equations"
            onChange={(event) => setTopics(index, event.target.value.split(",").map((topic) => topic.replace(/^\s+/, "")))} /></label>
        {examTopics.length > 0 && <div className="course-topic-chips" role="group" aria-label={`Add an exam topic to ${item.id || "this outcome"}`}>
          {examTopics.filter((topic) => !(item.topics ?? []).some((value) => value.trim().toLowerCase() === topic.name.toLowerCase())).map((topic) =>
            <button type="button" key={topic.name} className="ghost course-topic-chip"
              onClick={() => setTopics(index, [...(item.topics ?? []).map((value) => value.trim()).filter(Boolean), topic.name])}>+ {topic.name} <span className="muted">({topic.questions})</span></button>)}</div>}
      </div>)}
      <button type="button" disabled={form.outcomes.length >= 20} onClick={() => set("outcomes", [...form.outcomes, { id: `CLO${form.outcomes.length + 1}`, text: "", topics: [] }])}>Add outcome</button>
    </section>
    <section className="panel"><h2>Weekly plan</h2>
      {form.weeks.map((item, index) => <fieldset className="course-week-edit" key={index}><legend>Week {item.week}</legend>
        <div className="course-row">
          <label className="course-id-field">Week<input type="number" min={1} max={30} value={item.week}
            onChange={(event) => set("weeks", form.weeks.map((row, at) => at === index ? { ...row, week: Number(event.target.value) } : row))} /></label>
          <label className="course-grow">Topic<input maxLength={200} value={item.topic}
            onChange={(event) => set("weeks", form.weeks.map((row, at) => at === index ? { ...row, topic: event.target.value } : row))} /></label>
          <button type="button" className="ghost" aria-label={`Remove week ${item.week}`} onClick={() => set("weeks", form.weeks.filter((_, at) => at !== index))}>Remove</button>
        </div>
        <label>Notes<input maxLength={1000} value={item.notes} placeholder="Readings, lab, quiz…"
          onChange={(event) => set("weeks", form.weeks.map((row, at) => at === index ? { ...row, notes: event.target.value } : row))} /></label>
        {ids.length > 0 && <div className="course-checks" role="group" aria-label={`Outcomes covered in week ${item.week}`}>{ids.map((id) => <label key={id} className="check">
          <input type="checkbox" checked={item.outcomes.includes(id)} onChange={(event) => set("weeks", form.weeks.map((row, at) => at !== index ? row
            : { ...row, outcomes: event.target.checked ? [...row.outcomes, id] : row.outcomes.filter((value) => value !== id) }))} />{id}</label>)}</div>}
        <MaterialsEditor week={item.week} items={item.materials ?? []}
          onChange={(materials) => set("weeks", form.weeks.map((row, at) => at === index ? { ...row, materials } : row))} />
      </fieldset>)}
      <button type="button" disabled={form.weeks.length >= 30} onClick={() => set("weeks", [...form.weeks,
        { week: Math.min(30, Math.max(0, ...form.weeks.map((row) => row.week)) + 1), topic: "", notes: "", outcomes: [], materials: [] }])}>Add week</button>
    </section>
    <Feedback error={job.error} note={job.note} />
    <div className="actions"><button className="primary" disabled={job.busy}>{job.busy ? "Saving…" : courseId ? "Save changes" : "Create course page"}</button></div>
  </form>;
}

function MaterialsEditor({ week, items, onChange }: { week: number; items: Material[]; onChange: (items: Material[]) => void }) {
  const update = (index: number, patch: Partial<Material>) => onChange(items.map((item, at) => at === index ? { ...item, ...patch } : item));
  return <div className="course-materials-edit">
    {items.length > 0 && <p className="grading-label">Materials</p>}
    {items.map((item, index) => <div className="course-material-row" key={index} role="group" aria-label={`Week ${week} material ${index + 1}`}>
      <label className="course-kind-field">Type<select value={item.kind} onChange={(event) => update(index, { kind: event.target.value as MaterialKind })}>
        {KINDS.map(([kind, name]) => <option key={kind} value={kind}>{name}</option>)}</select></label>
      <label className="course-grow">Title<input maxLength={200} value={item.title} onChange={(event) => update(index, { title: event.target.value })} placeholder="Lecture 3 slides" /></label>
      <label className="course-grow">Link<input type="url" maxLength={2000} value={item.url} pattern="https?://.+" title="A full web address starting with https://" required={Boolean(item.title.trim())} onChange={(event) => update(index, { url: event.target.value })} placeholder="https://" /></label>
      <label className="course-grow">Note (optional)<input maxLength={500} value={item.note} onChange={(event) => update(index, { note: event.target.value })} placeholder="Read pages 10–24" /></label>
      <button type="button" className="ghost" aria-label={`Remove material ${item.title || index + 1}`} onClick={() => onChange(items.filter((_, at) => at !== index))}>Remove</button>
    </div>)}
    <button type="button" className="ghost" disabled={items.length >= 15} onClick={() => onChange([...items, { title: "", url: "", kind: "slides", note: "" }])}>Add material</button>
  </div>;
}

export function NewCourse({ code }: { code?: string }) {
  return <><Crumbs root={["Courses", "/examiner/courses"]} items={[["New course page"]]} />
    <Heading title="New course page" note="Students enrolled in any of your exams with this course code see the page." />
    <CourseEditor initial={blank(code ?? "")} /></>;
}

type ExaminerExam = {
  id: string; title: string; status: string; examType: string; startsAt: string; endsAt: string; resultsPublished: boolean; totalMarks: number;
  paper: { id: string; includeAnswers: boolean; includeRubrics: boolean; hasCriteria: boolean; note: string; releasedAt: string; otherCourse: boolean } | null;
  inUse: Array<{ id: string; title: string; status: string }>;
};
type ExaminerCourseData = { course: CourseFields & { id: string }; exams: ExaminerExam[]; students: number };

export function ExaminerCourse({ courseId }: { courseId: string }) {
  const page = useResource<ExaminerCourseData>(`/api/courses/${courseId}`);
  const [editing, setEditing] = useState(false);
  const data = page.data;
  return <><Crumbs root={["Courses", "/examiner/courses"]} items={[[data?.course.code ?? "Course"]]} />
    <Heading title={data ? `${data.course.code} · ${data.course.title}` : "Course"} note={data ? [data.course.term, `${data.students} student${data.students === 1 ? "" : "s"}`].filter(Boolean).join(" · ") : undefined}
      action={data && <div className="actions"><Link className="button" href={`/examiner/courses/${courseId}/gradebook`}>Gradebook</Link>
        <Link className="button" href={`/examiner/courses/${courseId}/clo`}>CLO report</Link>
        <button onClick={() => setEditing(!editing)}>{editing ? "Close editor" : "Edit page"}</button></div>} />
    <Feedback error={page.error} pending={page.pending} />
    {data && (editing ? <CourseEditor key={data.course.id} courseId={data.course.id} initial={data.course} onSaved={async () => { await page.reload(); setEditing(false); }} />
      : <div className="stack"><Syllabus course={data.course} />
        <section className="panel" aria-labelledby="papers-heading"><h2 id="papers-heading">Exams and past papers</h2>
          <p className="muted">A paper can be released once its results are published. Answers and marking criteria are only included when you tick them.</p>
          {data.exams.length === 0 ? <p className="empty">No exams use the code {data.course.code} yet. Set it as the course on an exam to list it here.</p>
            : <ul className="course-exams">{data.exams.map((exam) => <PaperRow key={exam.id + (exam.paper?.releasedAt ?? "")} courseId={courseId} exam={exam} reload={page.reload} />)}</ul>}
        </section>
        <PracticePacks courseId={courseId} code={data.course.code} /></div>)}</>;
}

function PaperRow({ courseId, exam, reload }: { courseId: string; exam: ExaminerExam; reload: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [answers, setAnswers] = useState(exam.paper?.includeAnswers ?? false);
  const [rubrics, setRubrics] = useState(exam.paper?.includeRubrics ?? false);
  const [note, setNote] = useState(exam.paper?.note ?? "");
  const [acknowledge, setAcknowledge] = useState(false);
  const [preview, setPreview] = useState<PaperQuestion[]>();
  const job = useAction(reload);
  const label = `${exam.title}`;
  const release = () => job.run(async () => {
    try { await request(`/api/courses/${courseId}/papers`, "POST", { examId: exam.id, includeAnswers: answers, includeRubrics: rubrics, note, acknowledge }); }
    catch (error) { if (error instanceof RequestError && error.code === "PAPER_QUESTIONS_IN_USE") setOpen(true); throw error; }
    setOpen(false);
  }, exam.paper ? "Paper updated." : "Paper released to students.");
  return <li className="course-exam">
    <div className="course-exam-head"><div><strong>{exam.title}</strong>
      <span className="muted"> · {exam.examType} · {formatDate(exam.startsAt)} · {exam.totalMarks} marks</span></div>
      <span className="course-exam-state">{exam.paper ? <Status value="released" /> : exam.resultsPublished ? <Status value="results_published" /> : <Status value={exam.status === "draft" ? "draft" : "results_pending"} />}</span>
    </div>
    {!exam.resultsPublished ? <p className="muted">Publish this exam&apos;s results before releasing its paper.</p> : <>
      {exam.paper && <p className="muted">Released {formatDate(exam.paper.releasedAt)} · {exam.paper.includeAnswers ? "with answers" : "questions only"}{exam.paper.hasCriteria ? " · with marking criteria" : exam.paper.includeRubrics ? " · marking criteria ticked, but none are set on this exam" : ""}
        {exam.paper.otherCourse ? " · on another course page" : ""}</p>}
      {exam.inUse.length > 0 && <p className="course-warning" role="note">Some questions are also in {exam.inUse.map((item) => `“${item.title}”`).join(", ")}, whose results are not out. Releasing shows them early.</p>}
      <div className="actions">
        <button aria-expanded={open} onClick={() => { setOpen(!open); setPreview(undefined); }}>{exam.paper ? "Change release" : "Release as past paper"}</button>
        {exam.paper && <button className="ghost" disabled={job.busy} onClick={() => void job.run(() => request(`/api/courses/${courseId}/papers/${exam.id}`, "DELETE"), "Paper withdrawn.")}>Withdraw</button>}
      </div>
      {open && <div className="course-release" role="group" aria-label={`Release options for ${label}`}>
        <label className="check"><input type="checkbox" checked={answers} onChange={(event) => { setAnswers(event.target.checked); setPreview(undefined); }} />Include the right answers</label>
        <label className="check"><input type="checkbox" checked={rubrics} onChange={(event) => { setRubrics(event.target.checked); setPreview(undefined); }} />Include marking criteria and model answers (written questions)</label>
        <label>Note to students (optional)<input maxLength={1000} value={note} onChange={(event) => setNote(event.target.value)} placeholder="e.g. Question 3 is no longer on the syllabus." /></label>
        {exam.inUse.length > 0 && <label className="check"><input type="checkbox" checked={acknowledge} onChange={(event) => setAcknowledge(event.target.checked)} />I understand some questions will be visible before those exams&apos; results are out</label>}
        <div className="actions">
          <button type="button" disabled={job.busy} onClick={() => void job.run(async () => {
            setPreview((await request<{ questions: PaperQuestion[] }>(`/api/courses/${courseId}/papers/${exam.id}/preview?answers=${answers ? 1 : 0}&rubrics=${rubrics ? 1 : 0}`)).data.questions);
          }, "")}>Preview as students see it</button>
          <button className="primary" type="button" disabled={job.busy || (exam.inUse.length > 0 && !acknowledge)} onClick={() => void release()}>{job.busy ? "Saving…" : exam.paper ? "Save release" : "Release paper"}</button>
        </div>
        {preview && <div className="course-preview"><p className="grading-label">Preview</p><PaperQuestions questions={preview} /></div>}
      </div>}
    </>}
    <Feedback error={job.error} note={job.note} />
  </li>;
}

// ── Candidate ────────────────────────────────────────────────────────────────────────────────────────────────────────

type CandidateCourseRow = { id: string; code: string; title: string; term: string; teacher: string; papers: number };

export function CandidateCourses() {
  const list = useResource<CandidateCourseRow[]>("/api/candidate/courses");
  return <><Heading title="My courses" note="Slides and readings, practice packs, practice exams and past papers for the courses you sit exams in." />
    <Feedback error={list.error} pending={list.pending} />
    {list.data?.length === 0 && <section className="panel"><p className="empty">No course pages yet. They appear here when your examiner publishes one for a course you have an exam in.</p></section>}
    {list.data && list.data.length > 0 && <div className="course-grid">{list.data.map((course) => <Link key={course.id} className="panel course-card" href={`/candidate/courses/${course.id}`}>
      <span className="course-code">{course.code}</span><strong>{course.title}</strong>
      <span className="muted">{[course.teacher, course.term].filter(Boolean).join(" · ")}</span>
      <span className="course-facts">{course.papers} past paper{course.papers === 1 ? "" : "s"}</span></Link>)}</div>}</>;
}

type CandidateCourseData = {
  course: CourseFields & { id: string; teacher: string };
  exams: Array<{ id: string; title: string; examType: string; startsAt: string; endsAt: string; resultsPublished: boolean }>;
  papers: Array<{ id: string; title: string; examType: string | null; date: string | null; totalMarks: number | null; includeAnswers: boolean; includeRubrics: boolean; hasCriteria: boolean; note: string; releasedAt: string; sat: boolean }>;
  packs?: Array<{ id: string; title: string; note: string; questions: number }>;
};

/** Study hub: the teacher's practice packs and practice exams, ahead of the graded material. */
function StudyPractice({ packs, exams, onPractise }: { packs: NonNullable<CandidateCourseData["packs"]>; exams: CandidateCourseData["exams"];
  onPractise: (packId: string) => void }) {
  if (!packs.length && !exams.length) return null;
  return <section className="panel" aria-labelledby="study-heading"><h2 id="study-heading">Practise</h2>
    <p className="muted">Nothing here counts towards your marks.</p>
    {packs.length > 0 && <ul className="course-papers">{packs.map((pack) => <li key={pack.id}>
      <strong>{pack.title}</strong>
      <span className="muted">Practice pack · {pack.questions} question{pack.questions === 1 ? "" : "s"}</span>
      {pack.note && <p className="muted">{pack.note}</p>}
      <button className="ghost course-practise" onClick={() => onPractise(pack.id)}>Practise this pack</button></li>)}</ul>}
    {exams.length > 0 && <ul className="course-papers">{exams.map((exam) => <li key={exam.id}>
      <Link href={`/candidate/exams/${exam.id}`}><strong>{exam.title}</strong></Link>
      <span className="muted">Practice exam · opens {formatDate(exam.startsAt)} · closes {formatDate(exam.endsAt)}</span></li>)}</ul>}
  </section>;
}

export function CandidateCourse({ courseId }: { courseId?: string }) {
  const page = useResource<CandidateCourseData>(courseId ? `/api/candidate/courses/${courseId}` : null);
  const [practicePaper, setPracticePaper] = useState<string>();
  const data = page.data;
  function practise(sourceId: string) {
    setPracticePaper(sourceId);
    document.getElementById("practice")?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }
  return <><Crumbs root={["My courses", "/candidate/courses"]} items={[[data?.course.code ?? "Course"]]} />
    <Heading title={data ? `${data.course.code} · ${data.course.title}` : "Course"} note={data ? [data.course.teacher, data.course.term].filter(Boolean).join(" · ") : undefined} />
    <Feedback error={page.error} pending={page.pending} />
    {data && <div className="stack">
      <StudyPractice packs={data.packs ?? []} exams={data.exams.filter((exam) => exam.examType === "practice")} onPractise={practise} />
      <section className="panel" aria-labelledby="past-heading"><h2 id="past-heading">Past papers</h2>
        {data.papers.length === 0 ? <p className="empty">No past papers released yet.</p> : <ul className="course-papers">{data.papers.map((paper) => <li key={paper.id}>
          <Link href={`/candidate/papers/${paper.id}`}><strong>{paper.title}</strong></Link>
          <span className="muted">{[paper.examType, paper.date && formatDate(paper.date), paper.totalMarks && `${paper.totalMarks} marks`].filter(Boolean).join(" · ")}</span>
          <span className="course-tags">{paper.includeAnswers ? <span className="pill">Answers</span> : <span className="pill">Questions only</span>}
            {paper.hasCriteria && <span className="pill">Marking criteria</span>}{paper.sat && <span className="pill">You sat this</span>}</span>
          {paper.note && <p className="muted">{paper.note}</p>}
          {paper.includeAnswers && <button className="ghost course-practise" onClick={() => practise(paper.id)}>Practise this paper</button>}</li>)}</ul>}
      </section>
      {courseId && <CoursePractice courseId={courseId} paperId={practicePaper} />}
      {courseId && <AiExaminer courseId={courseId} />}
      {courseId && <MockExam courseId={courseId} />}
      {courseId && <MyGrades courseId={courseId} />}
      {courseId && data.course.outcomes.length > 0 && <MyOutcomes courseId={courseId} />}
      <Syllabus course={data.course} trackId={data.course.id} />
      <section className="panel" aria-labelledby="my-exams-heading"><h2 id="my-exams-heading">Your exams in this course</h2>
        {data.exams.every((exam) => exam.examType === "practice") ? <p className="empty">No graded exams yet.</p>
          : <ul className="course-papers">{data.exams.filter((exam) => exam.examType !== "practice").map((exam) => <li key={exam.id}>
          <Link href={`/candidate/exams/${exam.id}`}><strong>{exam.title}</strong></Link>
          <span className="muted">{exam.examType} · {formatDate(exam.startsAt)}{exam.resultsPublished ? " · results published" : ""}</span></li>)}</ul>}
      </section>
    </div>}</>;
}

type PaperData = {
  course: { id: string; code: string; title: string };
  paper: { id: string; title: string; examType: string; date: string; durationMin: number; totalMarks: number; instructions: string; note: string; includeAnswers: boolean; includeRubrics: boolean; hasCriteria: boolean; releasedAt: string };
  questions: PaperQuestion[];
};

export function PastPaper({ paperId }: { paperId?: string }) {
  const page = useResource<PaperData>(paperId ? `/api/candidate/papers/${paperId}` : null);
  const data = page.data;
  return <><Crumbs root={["My courses", "/candidate/courses"]} items={data ? [[data.course.code, `/candidate/courses/${data.course.id}`], [data.paper.title]] : [["Past paper"]]} />
    <Heading title={data ? data.paper.title : "Past paper"} note={data ? `${data.course.code} · ${data.course.title}` : undefined}
      action={data && <button className="no-print" onClick={() => window.print()}>Print</button>} />
    <Feedback error={page.error} pending={page.pending} />
    {data && <article className="panel past-paper">
      <header className="paper-header"><p><strong>{data.course.code}</strong> · {data.paper.examType} · {formatDate(data.paper.date)}</p>
        <p>Time: {data.paper.durationMin} minutes · Total: {data.paper.totalMarks} marks</p>
        <p className="muted">{data.paper.includeAnswers ? "Released with answers" : "Questions only"}{data.paper.hasCriteria ? " and marking criteria" : ""} · released {formatDate(data.paper.releasedAt)}</p>
        {data.paper.instructions && <p className="paper-instructions">{data.paper.instructions}</p>}
        {data.paper.note && <p className="course-warning">{data.paper.note}</p>}
        <p className="muted paper-pool-note">Some exams draw a different subset of questions for each student; this paper lists the whole question pool.</p>
      </header>
      <PaperQuestions questions={data.questions} />
    </article>}</>;
}
