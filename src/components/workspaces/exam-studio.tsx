"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Feedback } from "./common";
import { request, useAction, useResource } from "./client";

/** Exam Studio (PRD §24.11): lecture → page-cited drafts → checker and critic → edit → approve into the exam. */
type Option = { id: string; text: string; isCorrect: boolean };
type Criterion = { label: string; points: number; guidance: string };
type Item = { type: "single" | "multi" | "written"; text: string; options: Option[]; marks: number; difficulty: 1 | 2 | 3; topic: string;
  bloom: string; criteria: Criterion[]; modelAnswer: string; citation: { page: number; quote: string } };
type Issue = { code: string; message: string; by: "checker" | "critic"; blocking: boolean };
type Draft = { id: string; sourceId: string; item: Item; original: Item; origin: "live_ai" | "demo_replay"; model: string | null; issues: Issue[];
  critic: "live_ai" | "demo_replay" | "checker_only"; repaired: boolean; status: "draft" | "approved" | "discarded"; questionId: string | null;
  edited: boolean; passage: { start: number; end: number } | null };
type Page = { page: number; label: string; text: string };
type Source = { id: string; name: string; kind: string; demo: boolean; pages: Page[]; gaps: Array<{ page: number; label: string }> };
type Section = { id: string; title: string; allowedTypes: string[] };
type State = { ready: boolean; aiAvailable: boolean; frozen: boolean; sections: Section[]; sources: Source[]; drafts: Draft[] };
type Viewing = { sourceId: string; page: number; passage: { start: number; end: number } | null; draftId?: string };

const BLOOM = ["remember", "understand", "apply", "analyse", "evaluate", "create"];
const TYPE = { single: "Single choice", multi: "Multiple answers", written: "Written" } as const;
const ACCEPT = ".pdf,.pptx,.docx,.txt,.md";
const SAMPLE_PDF = "/samples/ds101-lecture-3-evaluating-classifiers.pdf";
const criticLabel = { live_ai: "Critic · Live AI", demo_replay: "Critic · Demo replay", checker_only: "Checker only (AI critic unavailable)" } as const;

export function ExamStudio({ examId }: { examId: string }) {
  const api = `/api/exams/${examId}/studio`;
  const state = useResource<State>(api);
  const job = useAction(state.reload);
  const [viewing, setViewing] = useState<Viewing>();
  const data = state.data;
  if (data && !data.ready) return <section className="panel"><h2>Exam Studio</h2><p className="empty">Exam Studio needs a database update. Ask the admin to run the latest migration.</p></section>;
  const source = (id: string) => data?.sources.find((entry) => entry.id === id);

  return <div className="studio">
    <section className="panel">
      <h2>Exam Studio</h2>
      <p className="muted">Turn a lecture into reviewed questions. Each draft cites the page it came from; a checker and a separate AI critic read it before you do.
        Nothing reaches the exam until you approve it.</p>
      <Feedback error={state.error || job.error} pending={state.pending} note={job.note} />
      {data?.frozen && <p className="warning-text">Questions are frozen because a candidate has started. You can still draft, but approving is blocked.</p>}
      <AddSource api={api} aiAvailable={Boolean(data?.aiAvailable)} job={job} />
    </section>
    {data?.sources.map((entry) => <SourcePanel key={entry.id} api={api} source={entry} sections={data.sections} aiAvailable={data.aiAvailable}
      drafts={data.drafts.filter((draft) => draft.sourceId === entry.id)} reload={state.reload} onView={setViewing} viewing={viewing} />)}
    {viewing && source(viewing.sourceId) && <PageViewer source={source(viewing.sourceId)!} viewing={viewing} onClose={() => setViewing(undefined)} />}
  </div>;
}

function AddSource({ api, aiAvailable, job }: { api: string; aiAvailable: boolean; job: ReturnType<typeof useAction> }) {
  const [file, setFile] = useState<File>();
  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    void job.run(async () => {
      if (!file) throw new Error("Choose a lecture file.");
      if (file.size > 4_000_000) throw new Error("Use a file under 4 MB. Upload one lecture at a time.");
      const form = new FormData();
      form.set("file", file);
      await request(api + "/sources", "POST", form);
      setFile(undefined);
      element.reset();
    }, "Lecture added. Draft questions from it below.");
  }
  return <div className="studio-add">
    <form onSubmit={upload} className="studio-upload">
      <label>Lecture file<input type="file" accept={ACCEPT} required onChange={(event) => setFile(event.target.files?.[0])} /></label>
      <button className="primary" disabled={job.busy || !file}>{job.busy ? "Reading…" : "Add lecture"}</button>
    </form>
    <p className="muted">PDF, PowerPoint, Word or text, up to 4 MB. The text is kept with this exam, page by page, so citations can be checked; the file itself is not kept.
      {aiAvailable ? " Drafting sends the text to Groq's free AI service." : " This server has no AI key: only the sample lecture can be drafted from."} Do not upload anything with student details.</p>
    <div className="actions">
      <button type="button" disabled={job.busy} onClick={() => void job.run(() => request(api + "/sources", "POST", { sample: true }), "Sample lecture added.")}>
        Use the sample lecture (Demo replay)</button>
      <a className="button" href={SAMPLE_PDF} download>Download the sample PDF</a>
    </div>
  </div>;
}

function SourcePanel({ api, source, sections, drafts, aiAvailable, reload, onView, viewing }: {
  api: string; source: Source; sections: Section[]; drafts: Draft[]; aiAvailable: boolean; reload: () => Promise<void>;
  onView: (viewing: Viewing) => void; viewing?: Viewing;
}) {
  const job = useAction(reload);
  const open = drafts.filter((draft) => draft.status === "draft");
  const approved = drafts.filter((draft) => draft.status === "approved");
  const discarded = drafts.filter((draft) => draft.status === "discarded");
  const cited = new Set(drafts.filter((draft) => draft.status !== "discarded").map((draft) => draft.item.citation.page));
  const canDraft = source.demo || aiAvailable;
  const draft = (body: object, note: string) => void job.run(() => request(api + "/drafts", "POST", { sourceId: source.id, ...body }), note);
  return <section className="panel studio-source" aria-labelledby={`source-${source.id}`}>
    <div className="section-row"><h3 id={`source-${source.id}`}>{source.name}</h3>
      {source.demo && <span className="copilot-source" data-source="demo_replay">Demo replay</span>}</div>
    <p className="muted">{source.pages.length} {source.pages.length === 1 ? "page" : "pages"}. {source.demo ? "Sample lecture: drafts and critic notes replay recorded output." : "Your lecture."}</p>
    <div className="actions">
      <button className="primary" disabled={job.busy || !canDraft} onClick={() => draft({ count: 3 }, "Drafts ready. Read the notes on each.")}>
        {job.busy ? "Drafting and checking…" : drafts.length ? "Draft 3 more" : "Draft 3 questions"}</button>
      {!canDraft && <span className="muted">AI drafting is not set up on this server.</span>}
    </div>
    <Feedback error={job.error} note={job.note} />
    <div className="studio-coverage" aria-live="polite">
      <strong>Coverage:</strong> {cited.size} of {source.pages.length} pages cited.
      <ol className="studio-pages">{source.pages.map((page) => <li key={page.page}>
        <button type="button" className="studio-page-chip" data-covered={cited.has(page.page)} aria-pressed={viewing?.sourceId === source.id && viewing.page === page.page}
          onClick={() => onView({ sourceId: source.id, page: page.page, passage: null })}>{page.label}</button></li>)}</ol>
      {source.gaps.length > 0 && <div className="studio-gap"><p><strong>Gap:</strong> no draft covers {source.gaps.map((gap) => gap.label).join(", ")}.</p>
        <div className="actions">{source.gaps.map((gap) => <button key={gap.page} type="button" disabled={job.busy || !canDraft}
          onClick={() => draft({ count: 1, page: gap.page }, `Drafted one question for ${gap.label}.`)}>Draft one for {gap.label}</button>)}</div></div>}
    </div>
    {open.length > 0 && <ol className="studio-drafts">{open.map((entry) => <li key={entry.id}>
      <DraftCard api={api} draft={entry} source={source} sections={sections} reload={reload} onView={onView} viewing={viewing} /></li>)}</ol>}
    {!drafts.length && <p className="empty">No drafts yet.</p>}
    {approved.length > 0 && <details><summary>Approved into the exam ({approved.length})</summary>
      <ul>{approved.map((entry) => <li key={entry.id}>{entry.item.text} <small className="muted">{entry.edited ? "edited before approval" : "approved as drafted"}</small></li>)}</ul>
      <Link href="?tab=questions">Open the Questions tab and the publish checklist</Link></details>}
    {discarded.length > 0 && <details><summary>Discarded ({discarded.length})</summary><ul>{discarded.map((entry) => <li key={entry.id}>{entry.item.text}</li>)}</ul></details>}
  </section>;
}

function DraftCard({ api, draft, source, sections, reload, onView, viewing }: {
  api: string; draft: Draft; source: Source; sections: Section[]; reload: () => Promise<void>; onView: (viewing: Viewing) => void; viewing?: Viewing;
}) {
  const job = useAction(reload);
  const [editing, setEditing] = useState(false);
  const [sectionId, setSectionId] = useState(sections[0]?.id ?? "");
  const [preview, setPreview] = useState<{ valid: number; errors: string[]; issues: Issue[] }>();
  const [ack, setAck] = useState(false);
  const { item } = draft;
  const blocking = draft.issues.filter((issue) => issue.blocking);
  const notes = draft.issues.filter((issue) => !issue.blocking);
  const page = source.pages[item.citation.page - 1];
  const active = viewing?.draftId === draft.id;
  const reset = () => { setPreview(undefined); setAck(false); };

  if (editing) return <DraftEditor api={api} draft={draft} pages={source.pages} onDone={async () => { setEditing(false); await reload(); }} onCancel={() => setEditing(false)} />;
  return <article className="studio-draft" aria-label={`Draft: ${item.text.slice(0, 80)}`}>
    <div className="copilot-meta">
      <span className="copilot-source" data-source={draft.origin}>{draft.origin === "live_ai" ? `Live AI${draft.model ? ` · ${draft.model}` : ""}` : "Demo replay"}</span>
      <span className="pill">{TYPE[item.type]}</span><span className="pill">{item.marks} {item.marks === 1 ? "mark" : "marks"}</span>
      <span className="pill" title="Bloom level proposed for your review">Bloom: {item.bloom}</span>
      {draft.edited && <span className="pill">Edited</span>}{draft.repaired && <span className="pill">Repaired once</span>}
    </div>
    <p className="studio-question">{item.text}</p>
    {item.type !== "written" ? <ul className="generated-options">{item.options.map((option) => <li key={option.id} data-correct={option.isCorrect}>
      {option.text}{option.isCorrect && <span className="sr-only"> (marked right)</span>}</li>)}</ul>
      : <><ol className="studio-criteria">{item.criteria.map((criterion, index) => <li key={index}><strong>{criterion.points}</strong> · {criterion.label}</li>)}</ol>
        {item.modelAnswer && <p className="muted"><strong>Model answer:</strong> {item.modelAnswer}</p>}</>}
    <p className="studio-citation">Source: <button type="button" className="studio-cite" aria-pressed={active}
      onClick={() => onView({ sourceId: source.id, page: item.citation.page, passage: draft.passage, draftId: draft.id })}>
      {page?.label ?? `Page ${item.citation.page}`}</button> <q>{item.citation.quote}</q></p>
    <div className="studio-notes" aria-live="polite">
      <p className="muted">{criticLabel[draft.critic]}{draft.critic !== "checker_only" && " · and the checker"}</p>
      {!draft.issues.length ? <p className="studio-clear">No notes from the checker or the critic.</p>
        : <ul>{[...blocking, ...notes].map((issue, index) => <li key={index} data-blocking={issue.blocking}>
          <strong>{issue.blocking ? "Must fix" : issue.by === "critic" ? "Critic" : "Checker"}:</strong> {issue.message}</li>)}</ul>}
    </div>
    <div className="studio-approve">
      <label>Add to section<select value={sectionId} onChange={(event) => { setSectionId(event.target.value); reset(); }}>
        {sections.map((section) => <option key={section.id} value={section.id}>{section.title}{section.allowedTypes.length ? ` (${section.allowedTypes.join(", ")} only)` : ""}</option>)}</select></label>
      <button type="button" disabled={job.busy} onClick={() => { reset(); setEditing(true); }}>Edit</button>
      <button type="button" disabled={job.busy || !sectionId} onClick={() => void job.run(async () => {
        setPreview((await request<{ valid: number; errors: string[]; issues: Issue[] }>(`${api}/drafts/${draft.id}/preview`, "POST", { sectionId })).data);
      }, "")}>Check and approve…</button>
      <button type="button" disabled={job.busy} onClick={() => void job.run(() => request(`${api}/drafts/${draft.id}/discard`, "POST"), "Draft discarded.")}>Discard</button>
    </div>
    {preview && <div className="import-preview" role="status">
      {preview.errors.length ? <p className="warning-text">{preview.errors.join(" ")}</p>
        : preview.issues.some((issue) => issue.blocking) ? <p className="warning-text">Fix the notes marked “Must fix” first.</p>
          : <p>Adds 1 {TYPE[item.type].toLowerCase()} question ({item.marks} {item.marks === 1 ? "mark" : "marks"}) to {sections.find((section) => section.id === sectionId)?.title}
            {item.type === "written" && ", with its criteria as rubric version 1"}.</p>}
      {!preview.errors.length && !preview.issues.some((issue) => issue.blocking) && <>
        {preview.issues.length > 0 && <label className="check"><input type="checkbox" checked={ack} onChange={(event) => setAck(event.target.checked)} />
          I have read the {preview.issues.length === 1 ? "note" : `${preview.issues.length} notes`} and want to add it anyway</label>}
        <button type="button" className="primary" disabled={job.busy || (preview.issues.length > 0 && !ack)} onClick={() => void job.run(
          () => request(`${api}/drafts/${draft.id}/approve`, "POST", { sectionId, acknowledge: ack }), "Approved and added to the exam.")}>Approve and add</button></>}
    </div>}
    <Feedback error={job.error} note={job.note} />
  </article>;
}

function DraftEditor({ api, draft, pages, onDone, onCancel }: { api: string; draft: Draft; pages: Page[]; onDone: () => Promise<void>; onCancel: () => void }) {
  const [item, setItem] = useState<Item>(() => structuredClone(draft.item));
  const job = useAction();
  const set = (patch: Partial<Item>) => setItem((current) => ({ ...current, ...patch }));
  const setOption = (index: number, patch: Partial<Option>) => set({ options: item.options.map((option, i) => i === index ? { ...option, ...patch }
    : item.type === "single" && patch.isCorrect ? { ...option, isCorrect: false } : option) });
  const setCriterion = (index: number, patch: Partial<Criterion>) => set({ criteria: item.criteria.map((criterion, i) => i === index ? { ...criterion, ...patch } : criterion) });
  const total = Math.round(item.criteria.reduce((sum, criterion) => sum + (criterion.points || 0), 0) * 100) / 100;
  return <form className="question-editor studio-editor" onSubmit={(event) => {
    event.preventDefault();
    void job.run(async () => { await request(`${api}/drafts/${draft.id}`, "PUT", item); await onDone(); }, "Saved. The checker and the critic read it again.");
  }}>
    <h4>Edit draft</h4>
    <label>Question<textarea required rows={3} maxLength={4000} value={item.text} onChange={(event) => set({ text: event.target.value })} /></label>
    <div className="generator-row">
      <label>Type<select value={item.type} onChange={(event) => {
        const type = event.target.value as Item["type"];
        set({ type, options: type === "written" ? [] : item.options.length ? item.options : ["a", "b", "c", "d"].map((id) => ({ id, text: "", isCorrect: id === "a" })),
          criteria: type === "written" && !item.criteria.length ? [{ label: "", points: item.marks, guidance: "" }] : item.criteria });
      }}>{Object.entries(TYPE).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label>Marks<input type="number" min={1} max={100} required value={item.marks} onChange={(event) => set({ marks: Number(event.target.value) })} /></label>
      <label>Difficulty<select value={item.difficulty} onChange={(event) => set({ difficulty: Number(event.target.value) as Item["difficulty"] })}>
        <option value={1}>Easy</option><option value={2}>Medium</option><option value={3}>Hard</option></select></label>
      <label>Bloom level<select value={item.bloom} onChange={(event) => set({ bloom: event.target.value })}>{BLOOM.map((level) => <option key={level}>{level}</option>)}</select></label>
    </div>
    {item.type !== "written" ? <fieldset><legend>Options (tick the right {item.type === "single" ? "one" : "ones"})</legend>
      {item.options.map((option, index) => <div className="studio-option" key={option.id}>
        <input type={item.type === "single" ? "radio" : "checkbox"} name={`right-${draft.id}`} checked={option.isCorrect} aria-label={`Option ${index + 1} is right`}
          onChange={(event) => setOption(index, { isCorrect: event.target.checked })} />
        <input required maxLength={500} value={option.text} aria-label={`Option ${index + 1}`} onChange={(event) => setOption(index, { text: event.target.value })} />
        <button type="button" disabled={item.options.length <= 2} onClick={() => set({ options: item.options.filter((_, i) => i !== index) })}>Remove</button></div>)}
      {item.options.length < 8 && <button type="button" onClick={() => set({ options: [...item.options,
        { id: "abcdefgh".split("").find((id) => !item.options.some((option) => option.id === id))!, text: "", isCorrect: false }] })}>Add option</button>}
    </fieldset> : <fieldset><legend>Marking criteria ({total} of {item.marks} marks)</legend>
      {item.criteria.map((criterion, index) => <div className="studio-option" key={index}>
        <input required minLength={3} maxLength={200} value={criterion.label} aria-label={`Criterion ${index + 1}`} onChange={(event) => setCriterion(index, { label: event.target.value })} />
        <input type="number" min={0.01} step={0.01} max={100} required value={criterion.points} aria-label={`Points for criterion ${index + 1}`}
          onChange={(event) => setCriterion(index, { points: Number(event.target.value) })} />
        <button type="button" disabled={item.criteria.length <= 1} onClick={() => set({ criteria: item.criteria.filter((_, i) => i !== index) })}>Remove</button></div>)}
      {item.criteria.length < 8 && <button type="button" onClick={() => set({ criteria: [...item.criteria, { label: "", points: 1, guidance: "" }] })}>Add criterion</button>}
      <label>Model answer<textarea rows={2} maxLength={4000} value={item.modelAnswer} onChange={(event) => set({ modelAnswer: event.target.value })} /></label>
    </fieldset>}
    <div className="generator-row">
      <label>Cited page<select value={item.citation.page} onChange={(event) => set({ citation: { ...item.citation, page: Number(event.target.value) } })}>
        {pages.map((page) => <option key={page.page} value={page.page}>{page.label}</option>)}</select></label>
      <label className="grow">Passage (copied from that page)<textarea required minLength={8} maxLength={600} rows={2} value={item.citation.quote}
        onChange={(event) => set({ citation: { ...item.citation, quote: event.target.value } })} /></label>
    </div>
    <Feedback error={job.error} />
    <div className="actions"><button className="primary" disabled={job.busy}>{job.busy ? "Saving and checking…" : "Save and check again"}</button>
      <button type="button" disabled={job.busy} onClick={onCancel}>Cancel</button></div>
  </form>;
}

/** The cited page with the passage highlighted, so the examiner can check the draft against the lecture. */
function PageViewer({ source, viewing, onClose }: { source: Source; viewing: Viewing; onClose: () => void }) {
  const page = source.pages[viewing.page - 1];
  const ref = useRef<HTMLElement>(null);
  useEffect(() => { ref.current?.focus(); ref.current?.querySelector("mark")?.scrollIntoView({ block: "center" }); }, [viewing]);
  if (!page) return null;
  const { start, end } = viewing.passage ?? { start: -1, end: -1 };
  return <aside className="panel studio-viewer" ref={ref} tabIndex={-1} aria-label={`${source.name}, ${page.label}`}>
    <div className="section-row"><h3>{page.label} · {source.name}</h3><button type="button" onClick={onClose}>Close</button></div>
    {viewing.draftId && !viewing.passage && <p className="warning-text">The cited passage is not on this page.</p>}
    <p className="studio-page-text">{start >= 0 ? <>{page.text.slice(0, start)}<mark>{page.text.slice(start, end)}</mark>{page.text.slice(end)}</> : page.text}</p>
  </aside>;
}
