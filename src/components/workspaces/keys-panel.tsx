"use client";

import { useEffect, useState, type ReactNode } from "react";
import { DataTable, Feedback, Status } from "./common";
import { request, useAction, useResource } from "./client";

type KeyRow = { enrollmentId: string; candidateId: string; name: string; email: string; isExternal: boolean; section: string | null;
  enrollmentStatus: string; status: string; key: string | null; hint: string | null; failedTries: number | null; usedAt: string | null };

function download(name: string, csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}
const cell = (value: string) => /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;

/**
 * Every enrolled candidate's activation key for one exam: copy, CSV, print and regenerate.
 * Shared by the examiner's "Candidates & keys" tab and the administrator's key desk (both hit /api/exams/:id/keys).
 * `selection` renders extra actions for the ticked rows; call `done` afterwards to clear the ticks and reload.
 */
export function KeysPanel({ examId, title, published, refresh = 0, selection }: {
  examId: string; title: string; published: boolean; refresh?: number;
  selection?: (selected: string[], done: () => Promise<void>) => ReactNode;
}) {
  const api = "/api/exams/" + examId + "/keys";
  const keys = useResource<KeyRow[]>(published ? api : null);
  const { reload } = keys;
  useEffect(() => { if (refresh) void reload(); }, [refresh, reload]);
  const job = useAction(reload);
  const [selected, setSelected] = useState<string[]>([]);
  const rows = keys.data ?? [];
  const active = rows.filter((row) => row.key);
  const done = async () => { setSelected([]); await reload(); };
  const regenerate = () => void job.run(() => request(api, "POST", { enrollmentIds: selected }), "New keys issued; the old ones no longer work.");
  const exportKeys = () => download(title.replace(/[^a-z0-9]+/gi, "-") + "-keys.csv",
    "Name,Email,Activation key,Status\r\n" + rows.map((row) => [row.name, row.email, row.key ?? "", row.status].map(cell).join(",")).join("\r\n"));
  const copyKeys = () => void navigator.clipboard.writeText(active.map((row) => `${row.name}\t${row.email}\t${row.key}`).join("\n"))
    .then(() => job.run(async () => {}, "Keys copied to the clipboard."));

  return <section className="panel keys-panel"><div className="section-row"><h2>Candidates and keys</h2>
    <div className="actions no-print">
      <button disabled={!active.length} onClick={copyKeys}>Copy keys</button>
      <button disabled={!rows.length} onClick={exportKeys}>Download CSV</button>
      <button disabled={!rows.length} onClick={() => window.print()}>Print</button>
      <button disabled={!selected.length || job.busy} onClick={regenerate}>Regenerate selected</button></div></div>
    {selected.length > 0 && selection?.(selected, done)}
    <p className="muted no-print">Every invited candidate gets a personal key automatically. The key unlocks the exam and seeds that candidate&apos;s question order.</p>
    <Feedback error={job.error || keys.error} note={job.note} pending={keys.pending} />
    {!published ? <p className="empty">Publish the exam to invite candidates and issue keys.</p> :
    <DataTable headers={[
      <input key="all" type="checkbox" aria-label="Select all candidates" checked={rows.length > 0 && selected.length === rows.length}
        onChange={(event) => setSelected(event.target.checked ? rows.map((row) => row.enrollmentId) : [])} /> as unknown as string,
      "Candidate", "Activation key", "Key status"]} rows={rows.map((row) => [
      <input key="select" type="checkbox" aria-label={"Select " + row.name} checked={selected.includes(row.enrollmentId)}
        onChange={(event) => setSelected((current) => event.target.checked ? [...current, row.enrollmentId] : current.filter((value) => value !== row.enrollmentId))} />,
      <span key="name">{row.name}{row.isExternal && <span className="pill external">External</span>}<small>{row.email}{row.section ? " · " + row.section : ""}</small></span>,
      row.key ? <code key="key" className="key">{row.key}</code> : <span key="key" className="muted">{row.status === "used" ? "Used to start" : row.hint ? `…${row.hint}` : "—"}</span>,
      <span key="status"><Status value={row.status} />{row.failedTries ? <small>{row.failedTries} wrong {row.failedTries === 1 ? "try" : "tries"}</small> : null}</span>,
    ])} />}
  </section>;
}
