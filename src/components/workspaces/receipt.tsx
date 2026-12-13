"use client";

import Link from "next/link";
import { Feedback, Heading, formatDate } from "./common";
import { useResource } from "./client";

/** The submission receipt: exactly what counted, signed by the server when the exam was submitted. */
type Receipt = {
  code: string; exam: string; candidate: string; issuedAt: string; startedAt: string; deadlineAt: string; submittedAt: string | null;
  submittedBy: "candidate" | "time_limit"; timeCreditSec: number; offlineSec: number; answered: number; total: number;
  questions: Array<{ number: number; type: string; answered: boolean; revision: number; savedAt: string | null }>;
  fingerprint: string; check: { intact: boolean; signed: boolean; checkedAt: string };
};

const typeLabel: Record<string, string> = { single: "Single choice", multi: "Multiple choice", written: "Written" };
const minutes = (seconds: number) => seconds < 60 ? `${seconds} s` : `${Math.round(seconds / 60)} min`;

/** A short line with the receipt code, for the "Submitted" screen. Renders nothing until a receipt exists. */
export function ReceiptLink({ attemptId }: { attemptId: string }) {
  const receipt = useResource<Receipt>(`/api/attempts/${attemptId}/receipt`);
  if (!receipt.data) return null;
  return <p className="receipt-line" role="status">Receipt <strong className="receipt-code">{receipt.data.code}</strong> · {receipt.data.answered} of {receipt.data.total} answered
    {" "}<Link href={`/candidate/receipts/${attemptId}`}>View receipt</Link></p>;
}

export function ReceiptPanel({ attemptId, back = "/candidate" }: { attemptId?: string; back?: string }) {
  const receipt = useResource<Receipt>(attemptId ? `/api/attempts/${attemptId}/receipt` : null);
  const data = receipt.data;
  if (!attemptId) return <Heading title="Receipt unavailable" note="Open a receipt from one of your submitted exams." />;
  return <><Heading title={data ? `Submission receipt · ${data.exam}` : "Submission receipt"}
    note="Exactly what the server received when your exam closed. It was fingerprinted and signed at that moment, so anyone can see if it changes later."
    action={<div className="actions"><button type="button" onClick={() => window.print()}>Print or save as PDF</button><Link href={back} className="button">Back</Link></div>} />
    <Feedback error={receipt.error} pending={receipt.pending} />
    {data && <div className="stack receipt">
      <section className="panel receipt-card" aria-labelledby="receipt-code">
        <div className="receipt-top">
          <div><p className="eyebrow">Receipt</p><p id="receipt-code" className="receipt-code big">{data.code}</p></div>
          <p className={`receipt-check ${data.check.intact ? "ok" : "changed"}`} role="status">{data.check.intact
            ? <>Your answers are exactly as submitted.<small>Checked {formatDate(data.check.checkedAt)}</small></>
            : <>These answers no longer match what was submitted.<small>Raise a dispute from your dashboard and quote this receipt code.</small></>}</p>
        </div>
        <dl className="facts">
          <div><dt>Candidate</dt><dd>{data.candidate}</dd></div>
          <div><dt>Exam</dt><dd>{data.exam}</dd></div>
          <div><dt>Submitted</dt><dd>{data.submittedAt ? formatDate(data.submittedAt) : "—"}<small>{data.submittedBy === "candidate" ? "By you" : "Automatically, when the time ran out"}</small></dd></div>
          <div><dt>Answered</dt><dd>{data.answered} of {data.total} questions</dd></div>
          <div><dt>Started</dt><dd>{formatDate(data.startedAt)}</dd></div>
          <div><dt>Time allowed until</dt><dd>{formatDate(data.deadlineAt)}{data.timeCreditSec > 0 && <small>Includes {minutes(data.timeCreditSec)} added for you</small>}</dd></div>
          <div><dt>Offline time measured</dt><dd>{data.offlineSec ? minutes(data.offlineSec) : "None"}<small>Measured by the server from missed heartbeats</small></dd></div>
          <div><dt>Receipt issued</dt><dd>{formatDate(data.issuedAt)}</dd></div>
        </dl>
      </section>
      <section className="panel"><h2>What counted</h2>
        <p className="muted">The last answer the server saved for each question. Marks are added beside these answers during grading; they never change them.</p>
        <ol className="receipt-items">{data.questions.map((item) => <li key={item.number} data-answered={item.answered}>
          <span className="receipt-q">Q{item.number}</span><span>{typeLabel[item.type] ?? item.type}</span>
          <span>{item.answered ? <>Answered · revision {item.revision}{item.savedAt && <small>saved {new Date(item.savedAt).toLocaleTimeString()}</small>}</> : "Left blank"}</span>
        </li>)}</ol>
      </section>
      <section className="panel"><h2>How to check it</h2>
        <p>The fingerprint below is a SHA-256 of every question, your final answer to it, its revision number and when it was saved. The server signed
          it with its own key when your exam closed. Each time this page opens, the server recomputes the fingerprint from the stored answers and compares.</p>
        <p className="receipt-fingerprint"><span className="muted">Fingerprint</span> <code>{data.fingerprint}</code></p>
      </section>
    </div>}</>;
}
