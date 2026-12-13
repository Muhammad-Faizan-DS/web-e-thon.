import { redirect } from "next/navigation";
import type { Role } from "@/lib/contracts/core";
import { demoMode } from "@/lib/demo";
import { Administrator } from "@/components/workspaces/administrator";
import { Candidate } from "@/components/workspaces/candidate";
import { Examiner } from "@/components/workspaces/examiner";
import { requireUser } from "./guard";
import { DashboardShell } from "./shell";

export type RoleViewSearch = { attempt?: string; tab?: string; code?: string };

/**
 * Deeper pages of each role area, e.g. /admin/users, /examiner/exams/:id or /candidate/results.
 * The role's own dashboard is its page.tsx; everything below it is served from here.
 */
export async function RoleView({ role, view, search }: { role: Role; view: string[]; search: RoleViewSearch }) {
  const query = new URLSearchParams(Object.entries(search).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  const path = `/${role}/${view.map(encodeURIComponent).join("/")}${query.size ? `?${query}` : ""}`;
  const user = await requireUser(role, path);
  const { attempt, tab } = search;
  const section = view[0];
  if (role === "examiner" && section === "questions") redirect("/examiner");
  const examId = section === "exams" ? view[1] : undefined;

  // An open attempt (sitting it, or an examiner's sandbox preview) gets the whole screen, no dashboard chrome.
  if (attempt && examId) {
    return <main id="workspace" className="workspace exam-focus">
      {user.role === "examiner"
        ? <Examiner section={section} examId={examId} attemptId={attempt} tab={tab} userId={user.id} name={user.name} />
        : <Candidate section={section} examId={examId} attemptId={attempt} userId={user.id} name={user.name} />}
    </main>;
  }
  return <DashboardShell user={user}>
    {user.role === "examiner" ? <Examiner section={section} examId={examId} attemptId={attempt} tab={section === "courses" ? view[2] ?? search.code : tab} userId={user.id} name={user.name}
      courseId={section === "courses" ? view[1] : undefined} />
      : user.role === "admin" ? <Administrator section={section} examId={examId} userId={user.id} demo={demoMode()} />
        : <Candidate section={section} examId={examId} attemptId={section === "viva" || section === "questions" || section === "receipts" || section === "coach" || section === "courses" || section === "papers" ? view[1] : attempt} userId={user.id} name={user.name} />}
  </DashboardShell>;
}
