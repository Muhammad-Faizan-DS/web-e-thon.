import Link from "next/link";
import { CalendarClock, FilePen, Inbox, Plus, Radio } from "lucide-react";
import { inOrder } from "@/server/database";
import { ExamDirectory, type ExamListRow } from "@/components/backend-preview/exam-directory";
import { requireUser } from "@/components/dashboard/guard";
import { DashboardHero, DashboardShell, StatGrid } from "@/components/dashboard/shell";
import { listExams } from "@/server/exams";
import { listRequests } from "@/server/requests";

export const dynamic = "force-dynamic";
export const metadata = { title: "Exams" };

export default async function ExaminerDashboard() {
  const user = await requireUser("examiner");
  const [exams, requests] = await inOrder([listExams(user.id), listRequests(user)]);
  const now = new Date();
  const rows: ExamListRow[] = exams.map((exam) => ({
    id: exam.id, title: exam.title, course: exam.course, examType: exam.examType,
    startsAt: exam.startsAt.toISOString(), endsAt: exam.endsAt.toISOString(), durationMin: exam.durationMin,
    status: exam.resultsPublished ? "results_published" : exam.status === "draft" ? "draft" : now < exam.startsAt ? "scheduled" : now < exam.endsAt ? "open" : "closed",
  }));
  const count = (status: ExamListRow["status"]) => rows.filter((row) => row.status === status).length;
  const pending = requests.filter((item) => item.status === "pending_examiner").length;
  const live = count("open");
  const line = live ? <><strong>{live} exam{live === 1 ? " is" : "s are"} live</strong> right now — the monitor is one click away.</>
    : count("scheduled") ? <>Nothing live yet. <strong>{count("scheduled")}</strong> scheduled and ready to go.</>
      : <>A clean slate. Build your next paper in a few minutes.</>;

  return <DashboardShell user={user}><div className="exam-directory">
    <DashboardHero name={user.name} sticker="clipboard" line={line}
      action={<Link className="button hero-cta" href="/examiner/exams/new"><Plus aria-hidden="true" size={16} />Create exam</Link>} />
    <StatGrid items={[
      { label: "Live now", value: live, icon: Radio, tone: "mint", hint: live ? "Candidates are writing" : "Quiet for now" },
      { label: "Scheduled", value: count("scheduled"), icon: CalendarClock, tone: "sky" },
      { label: "Drafts", value: count("draft"), icon: FilePen, tone: "sun" },
      { label: "Requests to review", value: pending, icon: Inbox, tone: pending ? "coral" : "lilac", hint: pending ? "Waiting on you" : "All clear" },
    ]} />
    <ExamDirectory exams={rows} requestsLink={<Link className="exam-requests-link" href="/examiner/requests">
      Re-attempt requests{pending ? ` (${pending} pending)` : ""}</Link>} />
  </div></DashboardShell>;
}
