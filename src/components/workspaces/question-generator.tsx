"use client";

import { useState, type FormEvent } from "react";
import { Feedback } from "./common";
import { request, useAction } from "./client";
import type { QualityReport } from "./question-quality";

type Generated = { row: number; question: { text: string; topic: string; difficulty: 1 | 2 | 3; marks: number; type: "single";
  options: Array<{ id: string; text: string; isCorrect: boolean }> } };
type Preview = { valid: Generated[]; errors: Array<{ row: number; message: string }>; quality: QualityReport };

/**
 * Topic → multiple-choice questions with AI (PRD §24.7). The examiner reviews every question with its right answer and the
 * question checker's notes, unticks what they do not want, then adds the rest through the normal import. Nothing is
 * saved until then.
 */
export function QuestionGenerator({ endpoint, onImported, onCancel }: {
  endpoint: string; onImported: (count: number) => Promise<void>; onCancel: () => void;
}) {
  const [form, setForm] = useState({ topic: "", level: "", notes: "", count: 10, difficulty: 2 });
  const [preview, setPreview] = useState<Preview>();
  const [dropped, setDropped] = useState<number[]>([]);
  const job = useAction();
  const set = (patch: Partial<typeof form>) => setForm((current) => ({ ...current, ...patch }));
  const kept = preview?.valid.filter(({ row }) => !dropped.includes(row)) ?? [];
  const flags = new Map(preview?.quality.flagged.map(({ questionId, issues }) => [Number(questionId), issues]) ?? []);

  function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void job.run(async () => {
      const result = await request<Preview>(endpoint + "/generate", "POST", form);
      setPreview(result.data);
      // Questions the checker flags start unticked: the examiner opts in after reading them.
      setDropped(result.data.quality.flagged.map(({ questionId }) => Number(questionId)));
    }, "Check every question and its answer before adding.");
  }

  function add() {
    void job.run(async () => {
      const result = await request<{ imported: number }>(endpoint + "/import", "POST",
        { format: "json", content: JSON.stringify(kept.map(({ question }) => question)), commit: true });
      await onImported(result.data.imported);
    });
  }

  return <form className="question-editor question-generator" onSubmit={generate}>
    <h3>Generate questions with AI</h3>
    <Feedback error={job.error} note={preview ? job.note : undefined} />
    <label>Topic<input required minLength={3} maxLength={300} value={form.topic} placeholder="e.g. Overfitting and regularisation in machine learning"
      onChange={(event) => set({ topic: event.target.value })} /></label>
    <div className="generator-row">
      <label>Students<input maxLength={120} value={form.level} placeholder="e.g. 2nd-year BS Computer Science" onChange={(event) => set({ level: event.target.value })} /></label>
      <label>Questions<select value={form.count} onChange={(event) => set({ count: Number(event.target.value) })}>
        {[5, 10, 15, 20].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
      <label>Difficulty<select value={form.difficulty} onChange={(event) => set({ difficulty: Number(event.target.value) })}>
        <option value={1}>Easy</option><option value={2}>Medium</option><option value={3}>Hard</option></select></label>
    </div>
    <label>Notes for the AI <span className="muted">(optional)</span><textarea rows={2} maxLength={1000} value={form.notes}
      placeholder="e.g. Focus on L1 vs L2. Use examples from healthcare data." onChange={(event) => set({ notes: event.target.value })} /></label>
    <p className="muted">Only the topic, students and notes above are sent to Groq&apos;s AI service. AI can be wrong: check every answer before adding.</p>

    {preview && <div className="import-preview" aria-live="polite">
      <strong>{preview.valid.length} generated · {kept.length} ticked to add{preview.errors.length ? ` · ${preview.errors.length} skipped` : ""}</strong>
      {preview.quality.flagged.length > 0 && <p className="muted">The question checker flagged {preview.quality.flagged.length}. They start unticked: fix them after adding, or leave them out.</p>}
      {preview.errors.length > 0 && <ul className="import-issues">{preview.errors.map((row) => <li key={row.row}>Question {row.row}: {row.message}</li>)}</ul>}
      <ol className="generated-list">{preview.valid.map(({ row, question }) => <li key={row}>
        <label className="check"><input type="checkbox" checked={!dropped.includes(row)}
          onChange={(event) => setDropped((list) => event.target.checked ? list.filter((value) => value !== row) : [...list, row])} />
          <span><strong>{question.text}</strong></span></label>
        <ul className="generated-options">{question.options.map((option) => <li key={option.id} data-correct={option.isCorrect}>
          {option.text}{option.isCorrect && <span className="sr-only"> (right answer)</span>}</li>)}</ul>
        {flags.get(row)?.map((issue) => <small key={issue} className="quality-flag">Check: {issue}</small>)}
      </li>)}</ol>
    </div>}

    <div className="actions">
      <button className={preview ? undefined : "primary"} disabled={job.busy}>{job.busy ? "Working…" : preview ? "Generate again" : "Generate questions"}</button>
      {preview && kept.length > 0 && <button type="button" className="primary" disabled={job.busy} onClick={add}>
        Add {kept.length} {kept.length === 1 ? "question" : "questions"}</button>}
      <button type="button" disabled={job.busy} onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}
