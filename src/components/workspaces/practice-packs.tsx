"use client";

import { useState, type FormEvent } from "react";
import { Feedback, formatDate } from "./common";
import { request, useAction, useResource } from "./client";

/**
 * Practice packs (study hub): the course owner picks multiple-choice questions from the course bank for students to drill
 * in Course practice. Questions also in a graded exam whose results are not out are held back from students until they are.
 */
type BankQuestion = { id: string; text: string; topic: string; type: "single" | "multi"; marks: number; held: boolean };
type Pack = { id: string; title: string; note: string; questionIds: string[]; visible: number; held: number; updatedAt: string };
type PacksData = { packs: Pack[]; bank: BankQuestion[] };

export function PracticePacks({ courseId, code }: { courseId: string; code: string }) {
  const data = useResource<PacksData>(`/api/courses/${courseId}/packs`);
  const action = useAction(data.reload);
  const [editing, setEditing] = useState<Pack | "new" | null>(null);
  const packs = data.data?.packs ?? [];
  const bank = data.data?.bank ?? [];

  function remove(pack: Pack) {
    if (!window.confirm(`Delete the practice pack "${pack.title}"? Students stop seeing it.`)) return;
    void action.run(() => request(`/api/courses/${courseId}/packs/${pack.id}`, "DELETE"), "Practice pack deleted.");
  }

  return <section className="panel" aria-labelledby="packs-heading">
    <div className="section-row"><h2 id="packs-heading">Practice packs</h2>
      {editing === null && bank.length > 0 && <button onClick={() => setEditing("new")}>New practice pack</button>}</div>
    <p className="muted">Pick multiple-choice questions from your {code} bank for students to drill with instant answers. Nothing is marked.
      A question that is also in a graded exam whose results are not out stays hidden from students until they are.</p>
    <Feedback error={data.error || action.error} pending={data.pending} note={action.note} />
    {data.data && bank.length === 0 && <p className="empty">No multiple-choice questions with the course code {code} yet. Questions you add to this course&apos;s exams appear here.</p>}
    {editing !== null && <PackEditor key={editing === "new" ? "new" : editing.id} courseId={courseId} bank={bank} pack={editing === "new" ? undefined : editing}
      onDone={async () => { setEditing(null); await data.reload(); }} onCancel={() => setEditing(null)} />}
    {editing === null && packs.length > 0 && <ul className="course-papers">{packs.map((pack) => <li key={pack.id}>
      <strong>{pack.title}</strong>
      <span className="muted">{pack.visible} of {pack.questionIds.length} question{pack.questionIds.length === 1 ? "" : "s"} visible to students · updated {formatDate(pack.updatedAt)}</span>
      {pack.held > 0 && <p className="course-warning">{pack.held} held back until the results of an exam that uses {pack.held === 1 ? "it" : "them"} are published.</p>}
      {pack.note && <p className="muted">{pack.note}</p>}
      <div className="actions"><button className="ghost" onClick={() => setEditing(pack)}>Edit</button>
        <button className="ghost" disabled={action.busy} onClick={() => remove(pack)}>Delete</button></div></li>)}</ul>}
  </section>;
}

function PackEditor({ courseId, bank, pack, onDone, onCancel }: { courseId: string; bank: BankQuestion[]; pack?: Pack;
  onDone: () => Promise<void>; onCancel: () => void }) {
  const action = useAction(onDone);
  const [chosen, setChosen] = useState<string[]>(pack?.questionIds.filter((id) => bank.some((question) => question.id === id)) ?? []);
  const [topic, setTopic] = useState("");
  const topics = [...new Set(bank.map((question) => question.topic))].sort();
  const shown = bank.filter((question) => !topic || question.topic === topic);

  function toggle(id: string) {
    setChosen((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const data = { title: String(form.get("title") ?? ""), note: String(form.get("note") ?? ""), questionIds: chosen };
    void action.run(() => pack ? request(`/api/courses/${courseId}/packs/${pack.id}`, "PUT", data) : request(`/api/courses/${courseId}/packs`, "POST", data),
      pack ? "Practice pack saved." : "Practice pack created.");
  }

  return <form className="pack-editor" onSubmit={save}>
    <div className="grid two"><label>Title<input name="title" required minLength={2} maxLength={120} defaultValue={pack?.title ?? ""} placeholder="Week 3 · Probability basics" /></label>
      <label>Note for students<input name="note" maxLength={500} defaultValue={pack?.note ?? ""} placeholder="Optional" /></label></div>
    <fieldset className="pack-questions"><legend>Questions ({chosen.length} chosen, up to 100)</legend>
      {topics.length > 1 && <label>Topic<select value={topic} onChange={(event) => setTopic(event.target.value)}>
        <option value="">All topics</option>{topics.map((name) => <option key={name} value={name}>{name}</option>)}</select></label>}
      <div className="actions"><button type="button" className="ghost" onClick={() => setChosen((current) => [...new Set([...current, ...shown.map((question) => question.id)])].slice(0, 100))}>
        Choose all shown</button>
        <button type="button" className="ghost" onClick={() => setChosen((current) => current.filter((id) => !shown.some((question) => question.id === id)))}>Clear shown</button></div>
      <ul className="pack-bank">{shown.map((question) => <li key={question.id}><label>
        <input type="checkbox" checked={chosen.includes(question.id)} onChange={() => toggle(question.id)} disabled={!chosen.includes(question.id) && chosen.length >= 100} />
        <span><span className="clamp">{question.text}</span>
          <small className="muted">{question.topic} · {question.type === "multi" ? "several answers" : "one answer"} · {question.marks} mark{question.marks === 1 ? "" : "s"}
            {question.held ? " · held back until results are out" : ""}</small></span></label></li>)}</ul>
    </fieldset>
    <Feedback error={action.error} />
    <div className="actions"><button className="primary" disabled={action.busy || chosen.length === 0}>{pack ? "Save pack" : "Create pack"}</button>
      <button type="button" onClick={onCancel}>Cancel</button></div>
  </form>;
}
