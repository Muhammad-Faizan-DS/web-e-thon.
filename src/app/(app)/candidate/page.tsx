import Link from "next/link";
import { ArrowRight, Award, CalendarClock, CircleCheckBig, PlayCircle, Settings } from "lucide-react";
import { Status } from "@/components/workspaces/common";
import { requireUser } from "@/components/dashboard/guard";
import { DashboardHero, DashboardShell, StatGrid, ToolLinks } from "@/components/dashboard/shell";
import { DateChip, LocalTime } from "@/components/fun/local-time";
import { moodFor, ScoreRing } from "@/components/fun/result-mood";
import { candidateResults } from "@/server/grading";
import { candidateExams } from "@/server/start";
import { candidateVivas } from "@/server/viva";

export const dynamic = "force-dynamic";
export const metadata = { title: "Candidate" };

type ExamRow = { id: string; title: string; startsAt: Date; endsAt: Date; accessStatus: string; attemptStatus: string | null; examType: string; courseId: string | null };
/** Practice exams of a course with a course page live under My courses (study hub), so this page lists graded exams. */
const studyOnly = (exam: ExamRow) => exam.examType === "practice" && Boolean(exam.courseId);

function ExamCard({ exam, tone, when, href, cta }: { exam: ExamRow; tone: string; when: string; href: string; cta: string }) {
  return <li className={`exam-card tone-${tone}`}>
    <DateChip value={exam.startsAt.toISOString()} />
    <div className="exam-card-body">
      <strong>{exam.title}</strong>
      <small>{when} · <LocalTime value={exam.startsAt.toISOString()} options={{ timeStyle: "short" }} /> – <LocalTime value={exam.endsAt.toISOString()} options={{ dateStyle: "medium", timeStyle: "short" }} /></small>
    </div>
    <Status value={exam.attemptStatus === "in_progress" ? "in_progress" : exam.attemptStatus ?? exam.accessStatus} />
    <Link className="button exam-card-cta" href={href}>{cta}<ArrowRight aria-hidden="true" size={15} /></Link>
  </li>;
}

export default async function CandidateDashboard() {
  const user = await requireUser("candidate", "/candidate");
  const [buckets, results, vivas] = await Promise.all([candidateExams(user.id), candidateResults(user.id), candidateVivas(user.id)]);
  const all = buckets as Record<"available" | "upcoming" | "completed", ExamRow[]>;
  const moved = [...all.available, ...all.upcoming].filter(studyOnly);
  const available = all.available.filter((exam) => !studyOnly(exam));
  const upcoming = all.upcoming.filter((exam) => !studyOnly(exam));
  const completed = all.completed.filter((exam) => !studyOnly(exam));
  const next = available.find((exam) => exam.attemptStatus === "in_progress") ?? available[0];
  const latest = results[0];
  const scored = results.filter((result) => result.percentage !== null);
  const average = scored.length ? Math.round(scored.reduce((sum, result) => sum + (result.percentage ?? 0), 0) / scored.length) : null;
  const mood = latest ? moodFor(latest.percentage) : null;

  const line = available.length
    ? <>You have <strong>{available.length} exam{available.length === 1 ? "" : "s"}</strong> open right now. Deep breath, you&apos;ve prepared for this.</>
    : upcoming.length ? <>Nothing open right now. Next up: <strong>{upcoming[0].title}</strong>.</>
      : <>You&apos;re all caught up. Enjoy the calm!</>;

  return <DashboardShell user={user}>
    <DashboardHero name={user.name} sticker="backpack" line={line}
      action={next && <Link className="button hero-cta" href={`/candidate/exams/${next.id}`}>
        {next.attemptStatus === "in_progress" ? "Resume" : "Open"} {next.title}<ArrowRight aria-hidden="true" size={16} /></Link>} />
    <StatGrid items={[
      { label: "Open now", value: available.length, icon: PlayCircle, tone: "mint", hint: available.length ? "Ready when you are" : "Nothing open" },
      { label: "Upcoming", value: upcoming.length, icon: CalendarClock, tone: "sky" },
      { label: "Completed", value: completed.length, icon: CircleCheckBig, tone: "lilac" },
      { label: "Results", value: results.length, icon: Award, tone: "sun", hint: average === null ? undefined : `Average ${average}%` },
    ]} />
    <div className="layout"><div className="stack">
      {vivas.length > 0 && <section className="panel viva-waiting tone-sun"><h2>{vivas.some((viva) => viva.kind === "inquiry") ? "Your examiner has a question" : "Short viva waiting"}</h2>
        <p>Your examiner asked a question or two about a written answer. No timer; answer in your own words.</p>
        <ul className="exam-cards">{vivas.map((viva) => <li key={viva.sessionId ?? viva.attemptId} className="exam-card tone-sun"><div className="exam-card-body"><strong>{viva.title}</strong>
          <small>{viva.kind === "inquiry" ? (viva.started ? "Question from your examiner: carry on where you left off" : "Question from your examiner while reviewing your exam")
            : viva.started ? "Started: carry on where you left off" : "Not started yet"}</small></div>
          <Link className="button exam-card-cta" href={viva.href}>{viva.kind === "inquiry" ? (viva.started ? "Continue" : "Answer") : viva.started ? "Continue" : "Start"}<ArrowRight aria-hidden="true" size={15} /></Link></li>)}</ul>
      </section>}
      <section className="panel"><h2>My exams</h2>
        {moved.length > 0 && <p className="muted study-moved">{moved.length === 1 ? "1 practice exam is" : `${moved.length} practice exams are`} waiting in{" "}
          <Link href={moved.every((exam) => exam.courseId === moved[0].courseId) ? `/candidate/courses/${moved[0].courseId}` : "/candidate/courses"}>My courses</Link>,
          with your practice packs and past papers.</p>}
        {available.length + upcoming.length === 0 ? <p className="empty">No open or upcoming exams. New ones appear here as soon as an examiner invites you.</p>
          : <ul className="exam-cards">
            {available.map((exam) => <ExamCard key={exam.id} exam={exam} tone="mint" when="Open now" href={`/candidate/exams/${exam.id}`}
              cta={exam.attemptStatus === "in_progress" ? "Resume" : "Open"} />)}
            {upcoming.map((exam) => <ExamCard key={exam.id} exam={exam} tone="sky" when="Upcoming" href={`/candidate/exams/${exam.id}`} cta="Details" />)}
          </ul>}
      </section>
      <section className="panel"><h2>Completed</h2>
        {completed.length === 0 ? <p className="empty">Finished exams will collect here.</p>
          : <ul className="exam-cards">{completed.map((exam) => <ExamCard key={exam.id} exam={exam} tone="lilac" when="Closed"
            href={exam.attemptStatus === "graded" ? "/candidate/results" : `/candidate/exams/${exam.id}`} cta={exam.attemptStatus === "graded" ? "Result" : "Details"} />)}</ul>}
      </section>
    </div>
    <div className="stack">
      {latest && mood && <section className={`panel latest-result tone-${mood.tone}`}>
        <h2>Latest result</h2>
        <div className="latest-result-body">
          <ScoreRing percentage={latest.percentage} tone={mood.tone} size={108} />
          <div><strong>{latest.title}</strong><p>{mood.headlines[0]}</p>
            <Link href="/candidate/results">See the breakdown <ArrowRight aria-hidden="true" size={14} /></Link></div>
        </div>
      </section>}
      <ToolLinks links={[
        { href: "/candidate/results", label: "Results", note: "Scores, feedback, PDF and QR check", icon: Award, tone: "sun" },
        { href: "/candidate/settings", label: "Workspace settings", note: "Text size, theme and layout", icon: Settings, tone: "lilac" },
      ]} />
    </div></div>
  </DashboardShell>;
}
