import Link from "next/link";
import { ArrowRight, BookOpenCheck, GraduationCap, Inbox, KeyRound, MonitorDot, ScrollText, UserCog, Users } from "lucide-react";
import { inOrder } from "@/server/database";
import { Status } from "@/components/workspaces/common";
import { requireUser } from "@/components/dashboard/guard";
import { DashboardHero, DashboardShell, StatGrid, ToolLinks } from "@/components/dashboard/shell";
import { DateChip, LocalTime } from "@/components/fun/local-time";
import { listAccounts } from "@/server/admin";
import { listExams } from "@/server/exams";
import { listRequests } from "@/server/requests";

export const dynamic = "force-dynamic";
export const metadata = { title: "Administrator" };

export default async function AdminDashboard() {
  const user = await requireUser("admin");
  const [accounts, exams, requests] = await inOrder([listAccounts(), listExams(), listRequests(user)]);
  const count = (role: string) => accounts.filter((account) => account.role === role && account.active).length;
  const toDecide = requests.filter((item) => item.status === "pending_admin").length;
  const now = new Date();
  const live = exams.filter((exam) => exam.status === "published" && exam.startsAt <= now && now < exam.endsAt).length;
  const line = toDecide ? <><strong>{toDecide} re-attempt request{toDecide === 1 ? "" : "s"}</strong> waiting for your decision.</>
    : live ? <><strong>{live} exam{live === 1 ? " is" : "s are"} live</strong> and everything is running smoothly.</>
      : <>All quiet. Every request is decided and nothing needs you right now.</>;

  return <DashboardShell user={user}>
    <DashboardHero name={user.name} sticker="shield" line={line}
      action={<Link className="button hero-cta" href={toDecide ? "/admin/requests" : "/admin/exams"}>{toDecide ? "Review requests" : "Exam oversight"}<ArrowRight aria-hidden="true" size={16} /></Link>} />
    <StatGrid items={[
      { label: "Active examiners", value: count("examiner"), icon: UserCog, tone: "coral" },
      { label: "Active candidates", value: count("candidate"), icon: GraduationCap, tone: "sky" },
      { label: "Exams", value: exams.length, icon: BookOpenCheck, tone: "mint", hint: `${exams.filter((exam) => exam.status === "published").length} published · ${live} live` },
      { label: "Requests to decide", value: toDecide, icon: Inbox, tone: toDecide ? "sun" : "lilac", hint: toDecide ? "Needs you" : "All clear" },
    ]} />
    <div className="layout">
      <section className="panel"><div className="section-row"><h2>All exams</h2><Link href="/admin/exams" className="exam-requests-link">Open oversight</Link></div>
        {exams.length === 0 ? <p className="empty">No exams yet.</p> : <ul className="exam-cards">{exams.slice(0, 8).map((exam) => {
          const status = exam.resultsPublished ? "results_published" : exam.status;
          const tone = exam.resultsPublished ? "pink" : exam.status === "draft" ? "sun" : now < exam.startsAt ? "sky" : now < exam.endsAt ? "mint" : "lilac";
          return <li key={exam.id} className={`exam-card tone-${tone}`}>
            <DateChip value={exam.startsAt.toISOString()} />
            <div className="exam-card-body"><Link className="exam-card-title" href={`/admin/exams/${exam.id}`}>{exam.title}</Link>
              <small>Closes <LocalTime value={exam.endsAt.toISOString()} /></small></div>
            <Status value={status} />
          </li>;
        })}</ul>}
      </section>
      <ToolLinks links={[
        { href: "/admin/users", label: "Users", note: "Create, import, change role, deactivate", icon: Users, tone: "sky" },
        { href: "/admin/exams", label: "Exam oversight", note: "Live monitor across examiners", icon: MonitorDot, tone: "mint" },
        { href: "/admin/keys", label: "Activation keys", note: "Copy, print or regenerate keys for any exam", icon: KeyRound, tone: "lilac" },
        { href: "/admin/requests", label: "Re-attempt requests", note: "Approve or reject, unblock", icon: Inbox, tone: "sun" },
        { href: "/admin/audit", label: "Audit log", note: "Every privileged action", icon: ScrollText, tone: "pink" },
      ]} />
    </div>
  </DashboardShell>;
}
