"use client";

import { DataTable, Feedback } from "./common";
import { useResource } from "./client";

/** Result verification before publication: missing marks, calculation errors, paper totals and unusual changes. Reads only. */
type Finding = { attemptId: string | null; candidate: string; detail: string };
type Check = { id: string; label: string; level: "problem" | "warning" | "info"; findings: Finding[] };
type Verification = { published: boolean; papers: number; checks: Check[]; problems: number; warnings: number };

const levelText: Record<Check["level"], string> = { problem: "Fix before publishing", warning: "Worth a look", info: "For information" };

export function ResultVerification({ examId }: { examId: string }) {
  const check = useResource<Verification>(`/api/exams/${examId}/results/verify`);
  const data = check.data;
  const flagged = data?.checks.filter((item) => item.findings.length) ?? [];
  return <details className="panel rechecks" open={Boolean(data && (data.problems || data.warnings))}>
    <summary><h3>Result verification{data ? data.problems + data.warnings ? ` (${data.problems} to fix, ${data.warnings} to check)` : " · all clear" : ""}</h3></summary>
    <p className="muted">Checks every submitted paper for missing marks, totals that do not add up, papers whose questions add up to a different total than
      the exam, and unusual mark changes in the audit log. It reads only; it changes nothing.</p>
    <Feedback error={check.error} pending={check.pending} />
    {data && <div aria-live="polite">
      <ul className="verification-list">{data.checks.map((item) => <li key={item.id}>
        <span className={item.findings.length && item.level !== "info" ? "warn-text" : "ok-text"}>{item.findings.length ? "●" : "✓"}</span>{" "}
        {item.label}: {item.findings.length ? `${item.findings.length} · ${levelText[item.level]}` : "none"}</li>)}</ul>
      {flagged.map((item) => <details key={item.id}><summary>{item.label} ({item.findings.length})</summary>
        <DataTable headers={["Candidate", "What was found"]} rows={item.findings.map((finding) => [finding.candidate, finding.detail])} /></details>)}
      {!data.papers && <p className="empty">No submitted papers yet.</p>}
    </div>}
  </details>;
}
